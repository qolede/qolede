// 【追加 0.592】MicroStation の DGN V8 を読み、図形のモデルに直す。器は OLE 複合文書、中身は zlib の頁。
/*! DGN V8 の 3D は XY へ投影する。形式の決まりは ezdgn (https://github.com/monozukuri-ai/ezdgn、MIT、(c) 2026 neka-nat) の文書 docs/v8 とソースで確かめ、コードは写さずに書いた。 */
// 複合文書の部品は office-core にもあるが、CAD の読み取りは Office を読まない決まりなので、読むだけの小さなものを持つ。
// 【変更 0.9421】複合文書・zlib の展開・頁の切り分け・レベルの表・共有セルの定義・モデルの見出しと目次・要素の座標 (共有セルの変換・寸法・
//   タグ・楕円・メッシュ・塗りの輪) は rust/kernels (dgn.rs の dgn8_read) に移した (作者の依頼「DGN V7/V8 の処理を Rust/WebAssembly に
//   安全に移す」、2026-12-18)。部品は手順の並びを返し、ここ (DgnReplay を継いだ DgnV8Reader) が図形・属性・文字・知らせ・モデルの紙を作る。
//   名前 (共有セルの定義と配置) は文字にして比べる決まりなので、部品は名前のバイト列をここへ渡して番号をもらう (setNameHook)。
//   0.9420 までの TypeScript をそのまま写した (tests/unit/ref/dgn-v8-ts.ts に凍結し、tests/unit/wasm-kernels-9421.test.ts が比べる)。
//   形式の注釈 (寸法の型 33・タグの型 37・塗りの属性 0x0041・隠した要素など) は dgn.rs と凍結した版にある。
import { FormatError, UserError } from '../common/errors';
import { CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES, CFB_DIFAT_SECTORS, DGN_INFINITE_LINE, CFB_TREE_DEPTH, W2D_EXPANDED_BYTES } from '../common/limits';
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHeader, CadLayer, CadLine, CadText, EntityProperties, ParseWarn, PaperLayout, Point2D } from './model';
import { dgnDefaultColors, DGN_LW_BASE_MM, DGN_LW_PX_PER_MM, DGN_OP, DgnReplay, DgnV7Reader, dgnBoxes, dgnBoxesUnion, dgnError, dgnUnits, dgnWeightMm, tightenDgnArcs } from './dgn-v7';
import { decodeShortText } from '../common/text-encoding';   // 【追加 0.2501】
import { trimEndChars } from '../common/text-clip';
import { setNameHook, takeResult, withKernels, type KernelsExports } from '../common/kernels';   // 【追加 0.9421】

/* 8 ビットの文字は UTF-8 → cp932 → Windows-1252 の順に試す。日本語の図面を優先する */
export function decodeDgn8Text(raw: Uint8Array) {
  const clean = (s: string) => trimEndChars(s, '\0');   // 【変更 0.5241】正規表現は途中の長い 0 の並びで字数の 2 乗
  if (raw[0] === 0xff && raw[1] === 0xfd) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  if (raw[0] === 0xff && raw[1] === 0xfe && raw[2] === 1 && raw[3] === 0) raw = raw.subarray(4);
  else if (raw[0] === 0xff && raw[1] === 0xfe) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  else if (raw[0] === 0xfe && raw[1] === 0xff) return clean(new TextDecoder('utf-16be').decode(raw.subarray(2)));
  // 【変更 0.2501】UTF-8・Shift_JIS は common/text-encoding の decodeShortText (短い Shift_JIS の半角カナを UTF-8 の欧文字と読まない。P7)
  const t = decodeShortText(raw);
  if (t !== null) return clean(t);
  return clean(new TextDecoder('windows-1252').decode(raw));
}

// 【追加 0.1114】要素の属性の語 (0x28) の印 (cadkit の FORMAT_NOTES の Property word)。
//   0x0080: 隠した要素 (MicroStation は描かず、DXF にも書き出さない)。0x8000: 穴 (形・複合形・楕円だけ。セルの中の塗った形を抜く)
// レベルの表の印 (0x28)。0x00200000: 表示する。0x40000000: 凍結 (0x00400000 の印刷するは写さない。下の画層の所)
const LEVEL_SHOWN = 0x00200000, LEVEL_FROZEN = 0x40000000;

const LINE_TYPES: Record<string, number[]> = {
  DGN_1: [0.5, -1.5], DGN_2: [4, -2], DGN_3: [8, -2], DGN_4: [4, -1.5, 0.5, -1.5], DGN_5: [2, -1.5],
  DGN_6: [4, -1.5, 0.5, -1.5, 0.5, -1.5], DGN_7: [8, -2, 3, -2]
};
/* 【追加 0.3232】測った長さ (マスター単位) を、小数 4 桁までで書く (末尾の 0 は落とす) */
function fmtDimValue(v: number) {
  return Number.isFinite(v) ? String(Number(v.toFixed(4))) : '';
}

/*
 * 【追加 0.593】実物に、長さ 7,800 万単位ほどの線がある (無限に伸ばした補助線)。これを範囲に入れると図面が点になる。
 * ほかの図形の広がりの 1000 倍より長い線だけ外す。それより短い離れた図形は、ファイルにあるとおりに描く。
 */
export function dropInfiniteLines(ents: CadEntity[], bb: Float64Array = dgnBoxes(ents)): { ents: CadEntity[]; bb: Float64Array } {
  // 【変更 0.9501】図形の広がり (範囲の幅と高さの大きいほう) は 1 度だけ求める。0.9491 までは広がりの並びのほか、長い線かを見るたびに
  //   (線でない図形も) 範囲を求め直し、補助線のある図面ではすべての図形の範囲を 3 回求めていた (曲線は頂点を作り直す)
  // 【変更 0.9531】範囲は呼んだ側の bb (dgnBoxes) を使い、残した図形の範囲の並びも返す (円弧の直し・用紙の範囲で使い回す)
  const n = ents.length, size = new Float64Array(n);
  for (let i = 0; i < n; i++) size[i] = Math.max(bb[i * 4 + 2] - bb[i * 4], bb[i * 4 + 3] - bb[i * 4 + 1]);   // Bounds2D の width・height と同じ
  // 図形 i が長さ limit を超える線か
  const isLong = (i: number, limit: number) => ents[i] instanceof CadLine && size[i] > limit;
  let top = -Infinity, finite = 0;
  for (const v of size) if (Number.isFinite(v)) { finite++; if (v > top) top = v; }
  if (finite < 2 || !(top > DGN_INFINITE_LINE)) return { ents, bb };
  let lim = DGN_INFINITE_LINE;
  let restN = 0;
  for (let i = 0; i < n; i++) if (!isLong(i, lim)) restN++;
  if (!restN) return { ents, bb };
  const bd = dgnBoxesUnion(bb, i => !isLong(i, DGN_INFINITE_LINE));
  lim = Math.max(lim, 1000 * Math.max(bd.width(), bd.height()));
  const kept: CadEntity[] = [], kb: number[] = [];
  for (let i = 0; i < n; i++) if (!isLong(i, lim)) { kept.push(ents[i]); kb.push(bb[i * 4], bb[i * 4 + 1], bb[i * 4 + 2], bb[i * 4 + 3]); }
  if (kept.length < n) ParseWarn.skip('DGN V8', new Error('無限に伸びた補助線 ' + (n - kept.length) + ' 本は描いていません'));
  return { ents: kept, bb: kept.length < n ? Float64Array.from(kb) : bb };
}

interface Level { name: string; flags: number | null; }   // レベル 1 つ

/*
 * 名前の付いた線種の区切り (長さ, 線なら真) を、描画の模様 (線, -隙間, …) にする。続く同じ種類はまとめ、隙間で始まるものは
 * 後ろへ回す。線だけ・隙間だけになるものは null (実線)
 */
export function dgnDashPattern(segs: [number, boolean][]): number[] | null {
  const runs: [number, boolean][] = [];
  for (const [len, on] of segs) {
    const last = runs[runs.length - 1];
    if (last && last[1] === on) last[0] += len; else runs.push([len, on]);
  }
  if (runs.length > 1 && runs[0][1] === runs[runs.length - 1][1]) runs[0][0] += (runs.pop() as [number, boolean])[0];
  if (runs.length < 2) return null;
  if (!runs[0][1]) runs.push(runs.shift() as [number, boolean]);
  return runs.map(([len, on]) => on ? len : -len);
}

// DGN V8 を読む。【変更 0.9421】部品 (dgn8_read) の手順を、モデルごとに図形にして 1 枚ずつのシートにする
class DgnV8Reader extends DgnReplay {
  colors = dgnDefaultColors();
  cache = new Map<string, EntityProperties>();
  levels = new Map<number, Level>();
  used = new Set<string>();
  extColors: ([number, number, number] | null)[] = [];
  namedTypes = new Map<number, string>();   // 線種の番号 → 模様の名前
  lineTypes = new Map<string, number[]>(Object.entries(LINE_TYPES));
  lineStyles: { name: string; scale: number }[] = [];
  defNames: string[] = [];
  sheets: { name: string; ents: CadEntity[]; unit: number; bounds: Bounds2D }[] = [];
  model: { name: string; scale: number; tags: number } | null = null;
  shared = 0; dims = 0; hidden = 0; badTags = 0;
  dim = '';

  static parse(buffer: ArrayBuffer) { return new DgnV8Reader().read(new Uint8Array(buffer)); }   // DGN V8 を読んで図面にする

  read(u8: Uint8Array) {   // 部品で読み、レイヤ・ブロック・図形を作る
    const ids = new Map<string, number>();
    const { st, t, pool } = withKernels((k: KernelsExports, put) => {
      // 名前は文字にして比べる (同じ文字になる別のバイト列は同じ名前)。空の名前は -1 (名前が無いのと同じ)
      setNameHook((ptr, len) => {
        const name = decodeDgn8Text(new Uint8Array(k.memory.buffer, ptr, len).slice());
        if (!name) return -1;
        let id = ids.get(name);
        if (id === undefined) { id = this.defNames.length; this.defNames.push(name); ids.set(name, id); }
        return id;
      });
      try {
        const d = put(u8);
        const prm = new Float64Array([W2D_EXPANDED_BYTES, CFB_DIFAT_SECTORS, CFB_TREE_DEPTH, CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES]);
        const pp = put(new Uint8Array(prm.buffer));
        const st = k.dgn8_read(d.ptr, d.len, pp.ptr, prm.length) >>> 0;
        const t = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
        k.f64_free();
        return { st, t, pool: takeResult(k) };
      } finally { setNameHook(null); }
    });
    this.run(t, pool);
    if (st) throw dgnError(st);
    const { shared, dims, badTags, hidden, sheets, levels, used } = this;
    if (shared) ParseWarn.skip('DGN V8', new Error('定義が見つからない共有セルの配置 ' + shared + ' 件は描いていません'));
    if (dims) ParseWarn.skip('DGN V8', new Error('寸法の要素 ' + dims + ' 件は描いていません'));
    if (badTags) ParseWarn.skip('DGN V8', new Error('値を読めなかったタグ ' + badTags + ' 件は描いていません'));
    if (hidden) ParseWarn.skip('DGN V8', new Error('隠した要素 ' + hidden + ' 件は描いていません (MicroStation でも表示されない要素)'));
    if (!sheets.length) throw new UserError('この DGN から図形を読めませんでした。');
    // 【変更 0.1114】レベルの表示・凍結・印刷の印を画層に写す (0.1113 までは全部表示)。印の無い表 (古い書き手) は表示のまま。
    //   使う画層がすべて隠れるときは、図面が空に見えるので全部表示にして知らせる
    const byName = new Map<string, Level>();
    for (const lv of Array.from(levels.values())) if (lv.name && !byName.has(lv.name)) byName.set(lv.name, lv);
    const shownOf = (n: string) => { const f = byName.get(n)?.flags; return !f || ((f & LEVEL_SHOWN) !== 0 && (f & LEVEL_FROZEN) === 0); };   // 0 は印の無い表とみなす
    const names2 = Array.from(used).sort();
    const allHidden = names2.length > 0 && names2.every(n => !shownOf(n));
    const off = names2.filter(n => !shownOf(n));
    if (allHidden) ParseWarn.skip('DGN V8', new Error('すべてのレベルが非表示になっていたので、全部表示しています'));
    else if (off.length) ParseWarn.skip('DGN V8', new Error('非表示のレベル ' + off.length + ' 個 (' + off.slice(0, 5).join('、') + (off.length > 5 ? ' ほか' : '') + ') は隠しています。画層の一覧で表示できます'));
    const layers: Record<string, CadLayer> = {};
    for (const n of names2) {
      // 印刷しない印 (0x00400000 が無い) は写さない。Qolédé の画層の plottable が偽だと画面にも出さないが、MicroStation は画面には出す
      layers[n] = new CadLayer(n, CadColor.byIndex(7), allHidden || shownOf(n), true);
    }
    let layouts: PaperLayout[] = [], entities: CadEntity[] = [];
    if (sheets.length === 1) entities = sheets[0].ents;
    else layouts = sheets.map(s => {
      const b = s.bounds;   // 【変更 0.9531】読んだときに求めた範囲 (0.9521 までは図形の範囲をここと下の span で 2 回求め直した)
      const fb = new Bounds2D(b.minX, b.minY, b.maxX, b.maxY);
      return new PaperLayout(s.ents, fb, fb, [], 0, 0, 0, s.name);
    });
    const doc = new CadDocument(new CadHeader({}), layers, {}, entities, layouts, Object.fromEntries(this.lineTypes));
    let span = 0;
    for (const s of sheets) { const b = s.bounds; span = Math.max(span, b.width(), b.height()); }
    (doc.header() as CadHeader).variables = { $DGNVERSION: this.dim, $MMPERUNIT: span > 0 && Number.isFinite(span) ? 841 / span : 1, $LWPXPERMM: DGN_LW_PX_PER_MM, $LWPXBASEMM: DGN_LW_BASE_MM };
    return doc;
  }

  props(lv: number, color: number, style: number, weight: number) {   // レイヤ・色・線種・太さから属性を作る (同じ組み合わせは使い回す)
    const level = this.levels.get(lv);
    const name = level?.name ? level.name : 'Lv' + lv;
    const key = name + '|' + color + '|' + style + '|' + weight;
    let p = this.cache.get(key);
    if (!p) {
      // 255 を超える色は拡張の色の表 (番号 ÷ 256 が 1 始まりの順番)
      const c = color < 256 ? this.colors[color] : color < 0xfffffffe ? this.extColors[(color >>> 8) - 1] : null;
      const named = style < 0 ? this.lineStyles[-style - 1] : null;
      p = EntityProperties.of(name, c ? new CadColor(CadColor.RGB, c[0], c[1], c[2]) : CadColor.byIndex(7), named ? named.name : style > 0 ? 'DGN_' + style : '', dgnWeightMm(weight));
      if (named && named.scale !== 1) p.ltScale = named.scale;   // 模様の長さは UOR の単位。図面の単位にする尺度と要素の線種の尺度
      this.cache.set(key, p);
      this.used.add(name);
    }
    return p;
  }
  decode(raw: Uint8Array) { return decodeDgn8Text(raw); }   // 文字のバイト列を字にする
  textDeg(rot: number) { return rot * 180 / Math.PI; }   // 文字の角度 (V8 はラジアンなので度に直す)
  frameLabel(kind: number, a: number, _b: number, name: Uint8Array | null) {   // 読めなかった組の呼び名
    switch (kind) {
      case 3: return 'DGN V8 型 ' + a;
      case 4: return 'DGN V8 共有セル ' + this.defNames[a];
      case 5: case 6: return 'DGN V8 ' + dgnUnits(name as Uint8Array);
      default: return 'DGN V8 モデルの目次';
    }
  }
  storage = '';
  // モデルの区切りが来たら、そのモデルの読み取りを始める
  override onBegin(f: { kind: number; label: string }) {
    if (f.kind !== 6) return;
    this.storage = f.label.slice('DGN V8 '.length);
    this.model = null;
    this.out = [];
    this.fillTarget = null;
    this.cache = new Map();   // 属性はモデルごとに作り直す (0.9420 までのモデルごとの読み手と同じ)
  }
  extra(op: number, dead: boolean) {   // V8 だけの記録を読む
    const n = () => this.n();   // 並びの次の数
    switch (op) {
      case DGN_OP.COLORS: {
        const c: [number, number, number][] = [];
        for (let k = 0; k < 256; k++) c.push([n(), n(), n()]);
        if (!dead) this.colors = c;
        return;
      }
      case DGN_OP.EXTCOLORS: {
        const c: ([number, number, number] | null)[] = [];
        for (let k = n(); k > 0; k--) { const r = n(), g = n(), b = n(); c.push(r < 0 ? null : [r, g, b]); }
        if (!dead) this.extColors = c;
        return;
      }
      case DGN_OP.LTDEF: {
        const id = n(), raw = this.bytes(), segs: [number, boolean][] = [];
        for (let k = n(); k > 0; k--) segs.push([n(), n() === 1]);
        const pattern = dgnDashPattern(segs);
        if (!pattern) return;
        const base = new TextDecoder('utf-16le').decode(raw).trim() || 'DGN ' + id;
        let name = base;
        // 描画は Continuous・ByBlock を実線とみなす。同じ名前で模様の違う線種には番号を付ける
        for (let i = 2; /^(continuous|byblock)$/i.test(name) || (this.lineTypes.has(name) && String(this.lineTypes.get(name)) !== String(pattern)); i++) name = base + ' (' + i + ')';
        this.lineTypes.set(name, pattern);
        this.namedTypes.set(id, name);
        return;
      }
      case DGN_OP.LSTYLE: {
        // 捨てる組の中でも覚える (部品は通し番号を 1 度しか送らない)
        const i = n(), id = n(), scale = n();
        this.lineStyles[i] = { name: this.namedTypes.get(id) || '', scale };
        return;
      }
      case DGN_OP.TAG: {
        const type = n(), raw = this.bytes(), len = n(), num = n(), px = n(), py = n(), h = n(), rot = n(), wf = n(), ha = n(), va = n(), hasAt = n(), p = this.raw4();
        if (dead) return;
        let str = '';
        if (type === 1) str = decodeDgn8Text(raw);
        else if (type === 3 && len >= 4) str = String(num);
        else if (type === 4 && len >= 8) str = Number.isFinite(num) ? String(Number(num.toPrecision(12))) : '';   // 実数の端数の誤差 (0.30000000000000004 など) を落とす
        if (!str.trim()) return;
        if (!(h > 0) || !Number.isFinite(h)) { (this.model as { tags: number }).tags++; return; }
        const at = hasAt ? new Point2D(px, py) : null;
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(rot)) { (this.model as { tags: number }).tags++; return; }
        const t = new CadText(new Point2D(px, py), h, str, rot * 180 / Math.PI, wf, '', ha, va, at, false, this.props(...p));
        t.literal = true;
        this.out.push(t);
        return;
      }
      case DGN_OP.DIMTEXT: {
        const cx = n(), cy = n(), up: [number, number] = [n(), n()], ang = n(), th = n(), gap = n(), lifted = n() === 1, meas = n();
        const runsRaw: Uint8Array[] = [], tailRaw: Uint8Array[] = [];
        for (let k = n(); k > 0; k--) runsRaw.push(this.bytes());
        for (let k = n(); k > 0; k--) tailRaw.push(this.bytes());
        const pq = this.raw4();
        if (dead) return;
        const props = this.props(...pq);
        const { upper, lower } = dimTexts(runsRaw, tailRaw);
        const top = upper ?? (lower === null ? fmtDimValue(meas) : '');
        const put = (str: string, off: number) => {   // 文字を 1 行、上の向きに off だけずらして置く
          const t = str.trim();
          if (!t) return;
          const p = new Point2D(cx + up[0] * off, cy + up[1] * off);
          const e = new CadText(p, th, t, ang * 180 / Math.PI, 1, '', 1, 2, p, false, props);
          e.literal = true;
          this.out.push(e);
        };
        const lines = lower ?? [];
        // 文字の中心が寸法線から離してあれば (値 2 が 0 でない)、上の文字はそこ、下の文字はその下に。
        // 寸法線の上にあれば、上の文字は寸法線の上 (すき間 + 高さの半分)、下の文字は寸法線の下 (DXF の書き出しと同じ並び)
        const first = lifted ? 0 : gap + th / 2, below = lifted ? -th * 1.5 : -(gap + th / 2);
        put(top, first);
        lines.forEach((l, i) => put(l, below - i * th * 1.5));
        return;
      }
      case DGN_OP.LEVEL: {
        const id = n(), o = n(), l = n(), flags = n();
        if (dead) return;
        this.levels.set(id, { name: l < 0 ? '' : decodeDgn8Text(this.pool.subarray(o, o + l)) || '', flags });
        return;
      }
      case DGN_OP.MODEL: {
        const o = n(), l = n(), scale = n();
        if (dead) return;
        this.model = { name: l < 0 ? '' : dgnUnits(this.pool.subarray(o, o + l)), scale, tags: 0 };
        return;
      }
      case DGN_OP.MODEL_OK: {
        const s = n(), d = n(), h = n(), tg = n();
        if (dead) return;
        const m = this.model as { name: string; scale: number; tags: number };
        this.shared += s; this.dims += d; this.hidden += h; this.badTags += tg + m.tags;
        const st = this.storage;
        if (this.out.length) {
          // 【変更 0.9531】図形の範囲は 1 度だけ求め、補助線の除き・円弧の直し・用紙の範囲で使い回す
          const d = dropInfiniteLines(this.out);
          const ents = tightenDgnArcs(d.ents, d.bb);
          this.sheets.push({ name: m.name || st.slice(st.lastIndexOf('#')), ents, unit: m.scale, bounds: dgnBoxesUnion(d.bb) });
        }
        return;
      }
      case DGN_OP.INFO8: { const d = n(); if (!dead) this.dim = d === 1 ? 'V8 2D' : d === 2 ? 'V8 3D (XY へ投影)' : ''; return; }
      default: throw new Error('DGN V8 の手順が分かりません: ' + op);
    }
  }
  extraSkip(op: number) {   // V8 だけの記録を読み飛ばす
    const n = () => this.t[this.i++];   // 並びの次の数
    const by = () => { this.i += 2; };   // 文字の場所の組 (2 つ) を読み飛ばす
    switch (op) {
      case DGN_OP.TAG: this.i += 1 + 2 + 10 + 4; return;
      case DGN_OP.DIMTEXT: { this.i += 9; for (let k = n(); k > 0; k--) by(); for (let k = n(); k > 0; k--) by(); this.i += 4; return; }
      case DGN_OP.LEVEL: this.i += 4; return;
      case DGN_OP.MODEL: this.i += 3; return;
      case DGN_OP.MODEL_OK: this.i += 4; return;
      case DGN_OP.INFO8: this.i += 1; return;
      case DGN_OP.COLORS: this.i += 768; return;
      case DGN_OP.EXTCOLORS: { const k = n(); this.i += 3 * k; return; }
      case DGN_OP.LTDEF: { this.i += 3; const k = n(); this.i += 2 * k; return; }
      case DGN_OP.LSTYLE: this.i += 3; return;
    }
  }
}

/*
 * 【追加 0.3232】寸法の文字。上 = 属性 0x56de の種類 5 の切れ端 (+70 から NUL まで) をつないだもの、
 * 下 = 本体の末尾 (点と向きの表の後ろ、属性の前) の文字列。切れ端が無いときは本体の 1 つ目が上、2 つ目以降が下。
 * 【変更 0.9421】切れ目を探すのは rust/kernels (dgn.rs の dimension)。ここは文字にしてつなぐ
 */
function dimTexts(runsRaw: Uint8Array[], tailRaw: Uint8Array[]): { upper: string | null; lower: string[] | null } {
  const runs = runsRaw.map(r => decodeDgn8Text(r).replace(/ $/, ''));
  const tail = tailRaw.map(r => decodeDgn8Text(r));
  const joined = runs.join('').replace(/\s+/g, ' ').trim();
  if (joined) return { upper: joined, lower: tail.length ? tail : null };
  if (tail.length) return { upper: tail[0], lower: tail.length > 1 ? tail.slice(1) : null };
  return { upper: null, lower: null };
}

/* 入口。先頭のバイトで V7 2D・3D・V8 を見分ける */
export class DgnReader {
  static kind(u8: Uint8Array): 'V7 2D' | 'V7 3D' | 'V8' | '' {   // 頭のバイトから DGN の版を見分ける (DGN でなければ空)
    if (u8.length >= 4 && (u8[0] === 0x08 || u8[0] === 0xc8) && u8[1] === 0x09 && u8[2] === 0xfe && u8[3] === 0x02) return u8[0] === 0x08 ? 'V7 2D' : 'V7 3D';
    if (u8.length >= 8 && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) return 'V8';
    return '';
  }
  static async parse(buffer: ArrayBuffer, _fileName: string | null = null) {   // 版に合う読み手で DGN を読む
    const kind = DgnReader.kind(new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength)));
    if (kind === 'V8') return DgnV8Reader.parse(buffer);   // 【追加 0.592】
    if (!kind) throw new FormatError('DGN の形ではありません。');
    return DgnV7Reader.parse(buffer);
  }
}
