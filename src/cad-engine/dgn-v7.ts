// 【追加 0.585】MicroStation の DGN V7 (ISFF) を読み、図形のモデル (model) に直す。
// 形式の決まりは ezdgn (https://github.com/monozukuri-ai/ezdgn、MIT、(c) 2026 neka-nat) の Rust のソースと文書で確かめた。
// コードは写さず、ここで書き直した。3D はすべて XY へ投影して読む。
//   ・座標は 32 ビットの中端 (16 ビットの語を入れ替えた並び)、実数は VAX の D 浮動小数。
//   ・セルの部品・複合の部品は、見出しの後ろに設計座標 (展開済み) で並ぶ。だから見出しは読み飛ばし、部品を普通の図形として描く。
//   ・共有セル (型 34 の定義・型 35 の配置) だけは部品が原点からの相対なので、配置ごとに変換して描く。
import { FormatError } from '../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';   // 【追加 0.760】
import { Bounds2D, CadArc, CadColor, CadDocument, CadEntity, CadHatch, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from './model';
import { cadCurvePoints, cadEllipseEntity, cadEllipsePoints } from './cad-curves';   // 【変更 0.1010】0.1009 まではこのファイルにあった

/** レコード 1 件。bytes は 4 バイトの見出しを含む */
interface DgnRecord { off: number; level: number; type: number; deleted: boolean; component: boolean; bytes: Uint8Array; }
/** 平面の 1 次変換と平行移動 (共有セルの配置) */
interface DgnXf { ox: number; oy: number; a: number; b: number; c: number; d: number; }
type Xy = [number, number];

const TCB = 9, CELL = 2, LINE = 3, LINE_STRING = 4, GROUP_DATA = 5, SHAPE = 6, TEXT_NODE = 7, CURVE = 11, COMPLEX_CHAIN = 12, COMPLEX_SHAPE = 14,
  ELLIPSE = 15, ARC = 16, TEXT = 17, BS_POLE = 21, BS_KNOT = 26, BS_CURVE = 27, BS_WEIGHT = 28, DIMENSION = 33, SC_DEF = 34, SC_INST = 35;
const ANGLE_UNIT = 360000;     // 角度の 1 度
const INT_UNIT = 2147483647;   // B スプラインの節点・重みの 1
// 色表が無いファイルの色 (MicroStation の V7 の既定の 256 色。値は ezdgn の表と同じ)
function defaultColors(): Xy3[] {
  const c: Xy3[] = [[255, 255, 255], [0, 0, 255], [0, 255, 0], [255, 0, 0], [255, 255, 0], [255, 0, 255], [255, 127, 0], [0, 255, 255],
    [64, 64, 64], [192, 192, 192], [254, 0, 96], [160, 224, 0], [0, 254, 160], [128, 0, 160], [176, 176, 176]];
  for (let v = 240; v >= 30; v -= 15) {
    const band: Xy3[] = [[0, v, v], [v, v, v], [0, 0, v], [0, v, 0], [v, 0, 0], [v, v, 0], [v, 0, v], [v, Math.floor(v / 3) + 42, 0]];
    c.push(...band, ...band);
  }
  c[c.length - 1] = [192, 192, 192];
  c.push([28, 0, 100]);
  return c;
}
const DEFAULT_COLORS = defaultColors();
type Xy3 = [number, number, number];
// 線種 1〜7 (0 は実線)。長さは CadRenderer の線種の単位 (JWW と同じ)
const LINE_TYPES: Record<string, number[]> = {
  DGN_1: [0.5, -1.5], DGN_2: [4, -2], DGN_3: [8, -2], DGN_4: [4, -1.5, 0.5, -1.5], DGN_5: [2, -1.5],
  DGN_6: [4, -1.5, 0.5, -1.5, 0.5, -1.5], DGN_7: [8, -2, 3, -2]
};

export function dgnReadI32(b: Uint8Array, o: number) { return (b[o + 2] | (b[o + 3] << 8) | (b[o] << 16) | (b[o + 1] << 24)) | 0; }
function dgnReadU16(b: Uint8Array, o: number) { return b[o] | (b[o + 1] << 8); }
/** VAX D 浮動小数を IEEE に直す */
export function dgnReadVax(b: Uint8Array, o: number) {
  const hi0 = (b[o + 2] | (b[o + 3] << 8) | (b[o] << 16) | (b[o + 1] << 24)) >>> 0;
  const lo0 = (b[o + 6] | (b[o + 7] << 8) | (b[o + 4] << 16) | (b[o + 5] << 24)) >>> 0;
  const exp = (hi0 >>> 23) & 0xff;
  if (exp === 0) return 0;
  const sign = hi0 & 0x80000000 ? -1 : 1;
  // 仮数は VAX の 55 ビット (hi の下 23 + lo の 32)。値 = 0.1fff... × 2^(exp-128)
  const frac = (hi0 & 0x7fffff) * 4294967296 + lo0;
  return sign * (1 + frac / 36028797018963968) * 2 ** (exp - 129);
}

/**
 * 【追加 0.596、変更 0.599】太さの段階 0〜31 を mm にする (印刷はこの mm)。段階の幅はファイルに無く MicroStation 側の設定なので、一定の割合で増やす。
 * 画面は段階 0 が 1 画素、1 段で 0.25 画素ずつ太くする (拡大しても変わらない)。mm の 1 段 0.09 が画面の 0.25 画素に当たる。
 */
const DGN_WEIGHT_BASE_MM = 0.18, DGN_WEIGHT_STEP_MM = 0.09;
// 太さの段階 w を mm に
export const dgnWeightMm = (w: number) => DGN_WEIGHT_BASE_MM + DGN_WEIGHT_STEP_MM * w;
export const DGN_LW_BASE_MM = DGN_WEIGHT_BASE_MM;
export const DGN_LW_PX_PER_MM = 0.25 / DGN_WEIGHT_STEP_MM;

// 型 11 の曲線の点 (cadCurvePoints) は 0.1010 で cad-engine/cad-curves.ts へ移した
export const dgnDefaultColors = () => DEFAULT_COLORS;

// 楕円・円弧の図形 (CadEllipseGeom・cadEllipsePoints・cadEllipseEntity) は 0.1010 で cad-engine/cad-curves.ts へ移した

/**
 * 【追加 0.593】CadArc の範囲は円全体で数える。半径の大きな短い円弧があると、全体を出したときに図面が小さくなる (実物 06944)。
 * 円弧の本当の広がりで図面の範囲を求め、そこからはみ出す円弧だけ折線に直す。
 * 【注 0.1362】CadArc.bounds が円弧の通る範囲だけになったので、今はほとんど折線にならない (残しておく)。
 */
export function tightenDgnArcs(ents: CadEntity[], bb: Float64Array = dgnBoxes(ents)) {
  // 【変更 0.8651】円弧の点は並びを作らずにたどる (折線に直すときだけ並べる)。図形の範囲は bb (dgnBoxes) を使い、
  //   折線に直した円弧の所は bb を書き直す (呼んだ側が直した後の範囲として使い回せる)。0.8641 までは円弧ごとに点の並びを作り、
  //   ほかの図形の範囲も図面全体の範囲と別に求め直していた
  const each = (a: CadArc, f: (x: number, y: number) => void) => {
    const c = a.center(), r = a.radius(), n = Math.max(4, Math.ceil((a.endAngle() - a.startAngle()) / 360 * 128));
    for (let i = 0; i <= n; i++) { const t = (a.startAngle() + (a.endAngle() - a.startAngle()) * i / n) * Math.PI / 180; f(c.x + r * Math.cos(t), c.y + r * Math.sin(t)); }
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } };
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (e instanceof CadArc) each(e, add);
    else { add(bb[i * 4], bb[i * 4 + 1]); add(bb[i * 4 + 2], bb[i * 4 + 3]); }
  }
  const m = Math.max(x1 - x0, y1 - y0) * 0.25;   // 普通の円弧は描き方を変えない
  return ents.map((e, i) => {
    if (!(e instanceof CadArc)) return e;
    if (bb[i * 4] >= x0 - m && bb[i * 4 + 1] >= y0 - m && bb[i * 4 + 2] <= x1 + m && bb[i * 4 + 3] <= y1 + m) return e;
    const vs: CadPolyline['verticesArr'] = [];
    each(e, (x, y) => { vs.push(new CadPolyline.Vertex(new Point2D(x, y))); });
    const pl = new CadPolyline(vs, false, e.properties());
    const b = pl.bounds();
    bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    return pl;
  });
}

/** 【追加 0.8651】図形ごとの範囲 [minX, minY, maxX, maxY] を並べたもの (図形の順) */
export function dgnBoxes(ents: CadEntity[]) {
  const bb = new Float64Array(ents.length * 4);
  for (let i = 0; i < ents.length; i++) {
    const b = ents[i].bounds();
    bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
  }
  return bb;
}

/** 【追加 0.8651】dgnBoxes の範囲を合わせたもの。CadDocument.bounds と同じ決まり (数でない範囲は除き、何も無ければ 0,0 の点)。keep で図形を選ぶ */
export function dgnBoxesUnion(bb: Float64Array, keep: (i: number) => boolean = () => true) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
  for (let i = 0; i * 4 < bb.length; i++) {
    const a = bb[i * 4], b = bb[i * 4 + 1], c = bb[i * 4 + 2], d = bb[i * 4 + 3];
    if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d)) || !keep(i)) continue;
    if (!any) { any = true; x0 = a; y0 = b; x1 = c; y1 = d; continue; }
    x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);   // Bounds2D.expand と同じ (-0 も)
  }
  return any ? new Bounds2D(x0, y0, x1, y1) : new Bounds2D(0, 0, 0, 0);
}

// DGN V7 の読み取り。read が記録を頭から読み、要素ごとの関数 (line・shape・text など) が図形にして out に足す
export class DgnV7Reader {
  declare b: Uint8Array;
  declare three: boolean;
  declare stride: number;
  declare scale: number;
  declare origin: Xy;
  declare colors: Xy3[];
  declare out: CadEntity[];
  declare levels: Set<number>;
  declare propsCache: Map<number, EntityProperties>;

  /** レコードに切る。途中で壊れていたら読めた分で止める */
  static scan(b: Uint8Array) {
    const records: DgnRecord[] = [];
    const push = (off: number, bytes: Uint8Array) => records.push({
      off, bytes, level: bytes[0] & 0x3f, component: (bytes[0] & 0x80) !== 0, type: bytes[1] & 0x7f, deleted: (bytes[1] & 0x80) !== 0
    });
    const three = b[0] === 0xc8;
    let p = 0;
    while (p + 2 <= b.length) {
      if (b[p] === 0xff && b[p + 1] === 0xff) break;   // 終わりの印。後ろは余り
      if (p + 4 > b.length) { ParseWarn.skip('DGN', new Error('レコードの見出しが途中で切れている: ' + p)); break; }
      const len = (dgnReadU16(b, p + 2) + 2) * 2;
      if (p + len > b.length) { ParseWarn.skip('DGN', new Error('レコードが途中で切れている: ' + p)); break; }
      const rec = b.subarray(p, p + len);
      const nested = DgnV7Reader.nestedTextNode(rec, three);
      if (nested) {
        // 文字列を文字ノードのレコードの中に持つ書き手がある。ノードと文字を別々のレコードに分ける
        push(p, rec.subarray(0, nested));
        let q = nested;
        while (q < len) { const n = (dgnReadU16(rec, q + 2) + 2) * 2; push(p + q, rec.subarray(q, q + n)); q += n; }
      } else push(p, rec);
      p += len;
    }
    return records;
  }

  /** 文字ノードの中に文字列のレコードが入っているなら、ノードの見出しの長さを返す。形が完全に合うときだけ */
  static nestedTextNode(rec: Uint8Array, three: boolean) {
    if ((rec[1] & 0x7f) !== TEXT_NODE) return 0;
    const head = three ? 86 : 70;
    if (rec.length < head + 36) return 0;
    const total = dgnReadU16(rec, 36), want = dgnReadU16(rec, 38);
    if (want === 0 || 38 + total * 2 !== rec.length) return 0;
    let q = head, n = 0;
    while (q < rec.length) {
      if (q + 4 > rec.length) return 0;
      const len = (dgnReadU16(rec, q + 2) + 2) * 2;
      if ((rec[q + 1] & 0x7f) !== TEXT || !(rec[q] & 0x80) || len < 36 || q + len > rec.length) return 0;
      q += len; n++;
    }
    return n === want ? head : 0;
  }

  static parse(buffer: ArrayBuffer) { return new DgnV7Reader().read(new Uint8Array(buffer)); }

  // 記録の並びを読み、先頭の設定 (TCB) で単位と原点を決め、色表・共有セルの定義を先に集めてから要素を図形にする。最後に図面 (CadDocument) にして返す
  read(b: Uint8Array) {
    this.b = b;
    this.three = b[0] === 0xc8;
    this.stride = this.three ? 12 : 8;
    this.out = [];
    this.levels = new Set();
    this.propsCache = new Map();
    this.colors = DEFAULT_COLORS;
    const records = DgnV7Reader.scan(b);
    if (!records.length || records[0].type !== TCB) throw new FormatError('DGN の先頭の設定 (TCB) がありません。');
    const unit = this.readSettings(records[0].bytes);
    // 色表は描く前に読む (ファイルの後ろにあることが多い)
    for (const r of records) {
      if (!r.deleted && r.type === GROUP_DATA && r.level === 1 && r.bytes.length >= 806) this.readColors(r.bytes);
    }
    const defs = this.collectSharedCells(records);
    let unsupportedDim = 0;
    for (let i = 1; i < records.length; i++) {
      const r = records[i];
      if (r.deleted) continue;
      try {
        if (r.type === SC_DEF) { i = defs.endIndex.get(i) ?? i; continue; }
        if (r.type === COMPLEX_SHAPE) { this.fillComplexShape(records, i, null); continue; }
        if (r.type === BS_CURVE) { i = this.bsplineCurve(records, i, null); continue; }
        // 【追加 0.760】共有セルの配置を数えきれないほど並べた細工で、図形が際限なく増えた (DGN V8 は CAD_EXPAND_DOC_ENTITIES で止めている)。V7 も同じ上限にする
        if (r.type === SC_INST) { if (this.out.length <= CAD_EXPAND_DOC_ENTITIES) this.sharedCellInstance(r, defs.map); continue; }
        if (r.type === DIMENSION) { unsupportedDim++; continue; }
        this.element(r, null);
      } catch (e) { ParseWarn.skip('DGN 型 ' + r.type + ' (' + r.off + ')', e); }
    }
    if (unsupportedDim) ParseWarn.skip('DGN', new Error('寸法の要素 (型 33) ' + unsupportedDim + ' 件は描いていません'));
    const layers: Record<string, CadLayer> = {};
    for (const lv of Array.from(this.levels).sort((x, y) => x - y)) {
      const name = DgnV7Reader.levelName(lv);
      layers[name] = new CadLayer(name, CadColor.byIndex(7), true, true);
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, tightenDgnArcs(this.out), [], LINE_TYPES);
    // 線幅は mm。DGN の座標はマスター単位 (m のことも mm のこともある) なので、図面の広がりを A1 の紙に当てて換算する
    const bd = doc.bounds(), span = Math.max(bd.width(), bd.height());
    (doc.header() as CadHeader).variables = {
      $DGNVERSION: this.three ? 'V7 3D (XY へ投影)' : 'V7 2D',
      $DGNMASTERUNIT: unit,
      $MMPERUNIT: span > 0 && Number.isFinite(span) ? 841 / span : 1,
      $LWPXPERMM: DGN_LW_PX_PER_MM,
      $LWPXBASEMM: DGN_LW_BASE_MM
    };
    return doc;
  }

  static levelName(lv: number) { return 'Lv' + String(lv).padStart(2, '0'); }

  // 先頭の設定 (TCB) から、マスター単位あたりの座標の数 (換算の倍率) と全体の原点を読む。返すのはマスター単位の名前 (2 字)
  readSettings(t: Uint8Array) {
    this.scale = 1;
    this.origin = [0, 0];
    if (t.length < 1264) { ParseWarn.skip('DGN', new Error('TCB が短いので単位を読めない')); return ''; }
    const su = dgnReadI32(t, 1112) >>> 0, uor = dgnReadI32(t, 1116) >>> 0;
    if (su > 0 && uor > 0) this.scale = 1 / (su * uor);
    this.origin = [dgnReadVax(t, 1240) * this.scale, dgnReadVax(t, 1248) * this.scale];
    return String.fromCharCode(t[1120], t[1121]).replace(/[^\x20-\x7e]/g, '').trim();
  }

  readColors(r: Uint8Array) {
    const c: Xy3[] = new Array(256);
    c[255] = [r[38], r[39], r[40]];
    for (let i = 0; i < 255; i++) { const o = 41 + i * 3; c[i] = [r[o], r[o + 1], r[o + 2]]; }
    this.colors = c;
  }

  /** 共有セルの定義を集める。名前 → 部品のレコード。endIndex は定義の最後の部品の番号 */
  collectSharedCells(records: DgnRecord[]) {
    const map = new Map<string, DgnRecord[]>(), endIndex = new Map<number, number>();
    if (this.three) return { map, endIndex };   // 3D の共有セルの形は未確認
    for (let i = 1; i < records.length; i++) {
      const r = records[i];
      if (r.type !== SC_DEF || r.deleted || r.bytes.length < 164) continue;
      const end = r.off + 38 + dgnReadU16(r.bytes, 36) * 2;
      const name = DgnV7Reader.sharedCellName(r.bytes);
      const parts: DgnRecord[] = [];
      let j = i + 1;
      for (; j < records.length && records[j].off < end; j++) parts.push(records[j]);
      if (j < records.length ? records[j].off !== end : end !== this.b.length && end < records[records.length - 1].off) continue;   // 長さがレコードの境に落ちないものは信用しない
      if (name) map.set(name, parts);
      endIndex.set(i, j - 1);
      i = j - 1;
    }
    return { map, endIndex };
  }

  static sharedCellName(b: Uint8Array) {
    let s = '';
    for (let i = 164; i < Math.min(b.length, 180) && b[i]; i++) s += String.fromCharCode(b[i]);
    return s;
  }

  // 共有セルの配置 (型 35) 1 つを描く: 定義 (型 34) の部品を、配置の回転・倍率の行列と原点で動かして描く (2D だけ)
  sharedCellInstance(r: DgnRecord, defs: Map<string, DgnRecord[]>) {
    if (this.three) throw new Error('3D の共有セルは未対応');
    if (r.bytes.length < 164) throw new Error('短い');
    const parts = defs.get(DgnV7Reader.sharedCellName(r.bytes));
    if (!parts) throw new Error('定義が無い: ' + DgnV7Reader.sharedCellName(r.bytes));
    const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset, r.bytes.byteLength);
    const m = [76, 84, 92, 100].map(o => dgnReadVax(r.bytes, o));
    if (m.some(v => !Number.isFinite(v) || Math.abs(v) > 1e12)) throw new Error('変換の行列が壊れている');
    const o = this.master(dv.getInt32(148, true), dv.getInt32(152, true), null);
    const xf: DgnXf = { ox: o[0], oy: o[1], a: m[0], b: m[1], c: m[2], d: m[3] };
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.deleted) continue;
      if (p.type === COMPLEX_SHAPE) this.fillComplexShape(parts, i, xf);
      else if (p.type === BS_CURVE) i = this.bsplineCurve(parts, i, xf);
      else this.element(p, xf);
    }
  }

  // ---- 座標 --------------------------------------------------------------------------------------
  /** UOR の点をマスター単位へ。共有セルの部品は原点からの相対なので全体の原点を引かない */
  master(x: number, y: number, xf: DgnXf | null): Xy {
    if (!xf) return [x * this.scale - this.origin[0], y * this.scale - this.origin[1]];
    const lx = x * this.scale, ly = y * this.scale;
    return [xf.ox + xf.a * lx + xf.b * ly, xf.oy + xf.c * lx + xf.d * ly];
  }
  /** 属性の領域の始まり。無ければ -1 */
  static attrOffset(b: Uint8Array) {
    if (!(dgnReadU16(b, 32) & 0x0800)) return -1;
    const o = 32 + dgnReadU16(b, 30) * 2;
    return o >= 36 && o < b.length ? o : -1;
  }
  /** 属性を順に見る。fn が真を返したら止める */
  static eachLinkage(b: Uint8Array, fn: (type: number, raw: Uint8Array) => boolean | void) {
    let p = DgnV7Reader.attrOffset(b);
    if (p < 0) return;
    while (p + 4 <= b.length) {
      let size;
      if (b[p] === 0 && (b[p + 1] === 0 || b[p + 1] === 0x80)) size = 8;    // データベースの結び付け
      else if (b[p + 1] & 0x10) size = b[p] * 2 + 2;
      else return;
      if (size < 4 || p + size > b.length) return;
      if (fn(size === 8 && !(b[p + 1] & 0x10) ? 0 : dgnReadU16(b, p + 2), b.subarray(p, p + size))) return;
      p += size;
    }
  }
  /** 高い精度の補正 (型 0x51A9。1 UOR より細かい部分)。2D だけ */
  deltas(b: Uint8Array) {
    let out: Int16Array | null = null;
    if (this.three) return out;
    DgnV7Reader.eachLinkage(b, (type, raw) => {
      if (type !== 0x51a9 || raw.length < 8) return false;
      const words = dgnReadU16(raw, 4);
      if (words * 2 > raw.length - 8 || words % 2) return false;
      const a = new Int16Array(words);
      for (let i = 0; i < words; i++) a[i] = dgnReadU16(raw, 8 + i * 2) << 16 >> 16;
      out = a;
      return true;
    });
    return out as Int16Array | null;
  }
  /** 頂点の並びを読む */
  verts(r: DgnRecord, xf: DgnXf | null): Xy[] {
    const b = r.bytes, n = dgnReadU16(b, 36);
    const end = DgnV7Reader.attrOffset(b);
    if (38 + n * this.stride > (end >= 0 ? end : b.length)) throw new Error('頂点が足りない');
    const d = this.deltas(b), pts: Xy[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const o = 38 + i * this.stride;
      let x = dgnReadI32(b, o), y = dgnReadI32(b, o + 4);
      if (d && d.length >= (i + 1) * 2) { x += d[i * 2] / 32767; y += d[i * 2 + 1] / 32767; }
      pts[i] = this.master(x, y, xf);
    }
    return pts;
  }

  // ---- 属性 --------------------------------------------------------------------------------------
  props(r: DgnRecord, colorOverride = -1) {
    const b = r.bytes, sym = dgnReadU16(b, 34);
    const color = colorOverride >= 0 ? colorOverride : sym >> 8, style = sym & 7, weight = (sym >> 3) & 31;
    const key = (r.level << 16) | (color << 8) | (weight << 3) | style;
    let p = this.propsCache.get(key);
    if (!p) {
      const c = this.colors[color];
      p = EntityProperties.of(DgnV7Reader.levelName(r.level), new CadColor(CadColor.RGB, c[0], c[1], c[2]), style ? 'DGN_' + style : '', dgnWeightMm(weight));
      this.propsCache.set(key, p);
      this.levels.add(r.level);
    }
    return p;
  }
  // 要素に付いた塗りの色 (連結データの 0x0041) の色番号。無ければ -1
  fillColor(b: Uint8Array) {
    let c = -1;
    DgnV7Reader.eachLinkage(b, (type, raw) => {
      if (type === 0x0041 && raw.length >= 9) { c = raw[8]; return true; }
      return false;
    });
    return c;
  }

  // ---- 図形 --------------------------------------------------------------------------------------
  polyline(pts: Xy[], closed: boolean, props: EntityProperties) {
    const clean = pts.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (clean.length < 2) return;
    this.out.push(new CadPolyline(clean.map(p => new CadPolyline.Vertex(new Point2D(p[0], p[1]))), closed, props));
  }

  // 要素 1 つを型ごとの関数に振り分ける。xf は共有セルの配置の変換 (無ければ null)
  element(r: DgnRecord, xf: DgnXf | null) {
    if (r.bytes.length < 36) return;
    switch (r.type) {
      case LINE: return this.line(r, xf);
      case LINE_STRING: case BS_POLE: if (r.type === LINE_STRING) this.polyline(this.verts(r, xf), false, this.props(r)); return;
      case SHAPE: return this.shape(r, xf);
      case CURVE: return this.curve(r, xf);
      case ELLIPSE: case ARC: return this.ellipseArc(r, xf);
      case TEXT: return this.text(r, xf);
      // 見出しだけのもの: 部品は後ろのレコードにある
      case CELL: case TEXT_NODE: case COMPLEX_CHAIN: return;
      default: return;
    }
  }

  // 線 (型 3)。始点と終点が同じなら点にする
  line(r: DgnRecord, xf: DgnXf | null) {
    const b = r.bytes;
    if (b.length < 36 + 2 * this.stride) throw new Error('短い');
    const d = this.deltas(b), s = this.stride;
    // 端点の高い精度の補正 (1 UOR より細かい部分。無ければ 0)
    const dx = (i: number) => d && d.length >= (i + 1) * 2 ? d[i * 2] / 32767 : 0, dy = (i: number) => d && d.length >= (i + 1) * 2 ? d[i * 2 + 1] / 32767 : 0;
    const p = this.master(dgnReadI32(b, 36) + dx(0), dgnReadI32(b, 40) + dy(0), xf);
    const q = this.master(dgnReadI32(b, 36 + s) + dx(1), dgnReadI32(b, 40 + s) + dy(1), xf);
    const props = this.props(r);
    // 始点と終点が同じ線は DGN の「点」
    if (p[0] === q[0] && p[1] === q[1]) this.out.push(new CadPoint(new Point2D(p[0], p[1]), props));
    else this.out.push(new CadLine(new Point2D(p[0], p[1]), new Point2D(q[0], q[1]), props));
  }

  // 形 (型 6、閉じた多角形)。塗りの色があり穴 (H ビット) でなければ塗りも描く
  shape(r: DgnRecord, xf: DgnXf | null) {
    const pts = this.verts(r, xf);
    const fill = this.fillColor(r.bytes);
    // H ビットが立つ形は穴 (塗らない)
    if (fill >= 0 && !(dgnReadU16(r.bytes, 32) & 0x8000)) this.out.push(new CadHatch([pts.map(p => new Point2D(p[0], p[1]))], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, this.props(r, fill)));
    this.polyline(pts, true, this.props(r));
  }

  curve(r: DgnRecord, xf: DgnXf | null) {
    this.polyline(cadCurvePoints(this.verts(r, xf)), false, this.props(r));
  }

  /** 楕円・円弧の幾何: 中心 c、t=0 の方向 u (主軸)、t=90° の方向 v (副軸)、t は度の始めと掃引 */
  ellipseGeom(r: DgnRecord, xf: DgnXf | null) {
    const b = r.bytes, isArc = r.type === ARC, base = isArc ? 44 : 36;
    if (b.length < (this.three ? (isArc ? 100 : 92) : (isArc ? 80 : 72))) throw new Error('短い');
    const prim = dgnReadVax(b, base) * this.scale, sec = dgnReadVax(b, base + 8) * this.scale;
    let ux, uy, vx, vy, cOff;
    if (this.three) {
      const ax = DgnV7Reader.quatAxes(b, base + 16);
      ux = prim * ax[0]; uy = prim * ax[1]; vx = sec * ax[2]; vy = sec * ax[3];
      cOff = base + 32;
    } else {
      const rot = dgnReadI32(b, base + 16) / ANGLE_UNIT * Math.PI / 180;
      ux = prim * Math.cos(rot); uy = prim * Math.sin(rot); vx = -sec * Math.sin(rot); vy = sec * Math.cos(rot);
      cOff = base + 20;
    }
    const c = this.master(dgnReadVax(b, cOff), dgnReadVax(b, cOff + 8), xf);
    if (xf) {
      const nu: Xy = [xf.a * ux + xf.b * uy, xf.c * ux + xf.d * uy], nv: Xy = [xf.a * vx + xf.b * vy, xf.c * vx + xf.d * vy];
      ux = nu[0]; uy = nu[1]; vx = nv[0]; vy = nv[1];
    }
    let start = 0, sweep = 360;
    if (isArc) {
      start = dgnReadI32(b, 36) / ANGLE_UNIT;
      const se = dgnReadI32(b, 40) >>> 0, mag = (se & 0x7fffffff) / ANGLE_UNIT;
      sweep = mag === 0 ? 360 : (se & 0x80000000 ? -mag : mag);
    }
    return { c, ux, uy, vx, vy, start, sweep };
  }

  /** 3D の向きの四元数から、X 軸・Y 軸の XY 成分を返す */
  static quatAxes(b: Uint8Array, o: number): [number, number, number, number] {
    let w = dgnReadI32(b, o), x = dgnReadI32(b, o + 4), y = dgnReadI32(b, o + 8), z = dgnReadI32(b, o + 12);
    const n = Math.hypot(w, x, y, z);
    if (!(n > 2147.483648)) return [1, 0, 0, 1];   // 向きの指定なし
    w /= n; x /= n; y /= n; z /= n;
    return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z)];
  }

  ellipseArc(r: DgnRecord, xf: DgnXf | null) {
    const e = cadEllipseEntity(this.ellipseGeom(r, xf), this.props(r));
    if (e) this.out.push(e);
  }

  // 文字 (型 17)。高さと幅の比は文字の大きさの値から、角度は 2D は数で、3D は向きの四元数から読む
  text(r: DgnRecord, xf: DgnXf | null) {
    const b = r.bytes, off = this.three ? 76 : 60;
    if (b.length < off) throw new Error('短い');
    const n = b[off - 2];
    if (off + n > b.length) throw new Error('文字が足りない');
    const str = DgnV7Reader.decodeText(b.subarray(off, off + n));
    if (!str) return;
    const lm = dgnReadI32(b, 38), hm = dgnReadI32(b, 42);
    let h = hm * this.scale * 6 / 1000;
    let rot, o;
    if (this.three) {
      const ax = DgnV7Reader.quatAxes(b, 46);
      rot = Math.atan2(ax[1], ax[0]) * 180 / Math.PI;
      o = this.master(dgnReadI32(b, 62), dgnReadI32(b, 66), xf);
    } else {
      rot = dgnReadI32(b, 46) / ANGLE_UNIT;
      o = this.master(dgnReadI32(b, 50), dgnReadI32(b, 54), xf);
    }
    if (xf) {
      h *= Math.hypot(xf.c, xf.d) || 1;
      rot += Math.atan2(xf.c, xf.a) * 180 / Math.PI;
    }
    if (!(h > 0)) return;
    // 文字の要素の原点は文字枠の左下 (配置の指定は編集のときのもの)
    const t = new CadText(new Point2D(o[0], o[1]), h, str, rot, hm > 0 && lm > 0 ? lm / hm : 1, '', 0, 0, null, false, this.props(r));
    t.literal = true;
    this.out.push(t);
  }

  /** 文字。ff fd で始まれば 16 ビット (UTF-16LE)、ほかは日本語の DGN の習慣で cp932 */
  static decodeText(raw: Uint8Array) {
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfd) return new TextDecoder('utf-16le').decode(raw.subarray(2)).replace(/\0+$/, '');
    return new TextDecoder('shift_jis').decode(raw).replace(/\0+$/, '');
  }

  // ---- 複合の形の塗り ------------------------------------------------------------------------------
  /** 複合の形。部品は後ろのレコードで普通に描かれるので、ここでは塗りだけ足す */
  fillComplexShape(records: DgnRecord[], i: number, xf: DgnXf | null) {
    const h = records[i], fill = this.fillColor(h.bytes);
    if (fill < 0 || (dgnReadU16(h.bytes, 32) & 0x8000)) return;
    const loop: Point2D[] = [], want = dgnReadU16(h.bytes, 38);
    for (let j = i + 1, n = 0; j < records.length && n < want && records[j].component; j++, n++) {
      const c = records[j];
      if (c.type === LINE_STRING || c.type === SHAPE || c.type === CURVE) for (const p of this.verts(c, xf)) loop.push(new Point2D(p[0], p[1]));
      else if (c.type === LINE) {
        const s = this.stride;
        for (const o of [36, 36 + s]) { const p = this.master(dgnReadI32(c.bytes, o), dgnReadI32(c.bytes, o + 4), xf); loop.push(new Point2D(p[0], p[1])); }
      } else if (c.type === ARC) for (const p of cadEllipsePoints(this.ellipseGeom(c, xf))) loop.push(new Point2D(p[0], p[1]));
    }
    if (loop.length >= 3) this.out.push(new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, this.props(h, fill)));
  }

  // ---- B スプライン ------------------------------------------------------------------------------
  /** 型 27 の見出しと、続く節点 (26)・極 (21)・重み (28) を読んで折線で描く。最後に読んだレコードの番号を返す */
  bsplineCurve(records: DgnRecord[], i: number, xf: DgnXf | null) {
    const h = records[i], b = h.bytes;
    if (b.length < 46) throw new Error('短い');
    const order = (b[40] & 0x0f) + 2, propsBits = b[40] & 0xf0, numPoles = dgnReadU16(b, 42);
    let knots: number[] = [], poles: Xy[] = [], weights: number[] = [];
    let j = i + 1;
    for (; j < records.length; j++) {
      const c = records[j];
      if (c.type === BS_KNOT) knots = DgnV7Reader.scalars(c.bytes);
      else if (c.type === BS_POLE) poles = this.verts(c, xf);
      else if (c.type === BS_WEIGHT) weights = DgnV7Reader.scalars(c.bytes);
      else break;
    }
    if (poles.length !== numPoles || numPoles < 2) throw new Error('B スプラインの極の数が合わない');
    const closed = (propsBits & 0x80) !== 0, rational = (propsBits & 0x40) !== 0 && weights.length === poles.length;
    const props = this.props(h);
    if (propsBits & 0x20 || !(propsBits & 0x10)) this.polyline(poles, closed, props);   // 制御多角形の表示 (曲線の表示の印が無いものも)
    if (propsBits & 0x10) this.polyline(DgnV7Reader.evalBspline(poles, rational ? weights : null, Math.min(order, poles.length), knots, closed), closed, props);
    return j - 1;
  }
  static scalars(b: Uint8Array) {
    const end = DgnV7Reader.attrOffset(b) >= 0 ? DgnV7Reader.attrOffset(b) : b.length, out: number[] = [];
    for (let o = 36; o + 4 <= end; o += 4) out.push(dgnReadI32(b, o) / INT_UNIT);
    return out;
  }
  /** de Boor の算法。knots は内側の節点だけ (無ければ等間隔) */
  static evalBspline(poles: Xy[], weights: number[] | null, order: number, inner: number[], closed: boolean): Xy[] {
    const deg = order - 1;
    let P = poles.map((p, i) => { const w = weights ? weights[i] : 1; return [p[0] * w, p[1] * w, w]; });
    let T: number[];
    if (closed) {
      const n = poles.length;
      const base = inner.length === n - 1 ? [0, ...inner, 1] : Array.from({ length: n + 1 }, (_, i) => i / n);
      T = [];
      for (let i = -deg; i <= n + deg; i++) {
        const q = Math.floor(i / n), m = i - q * n;
        T.push(base[m] + q);
      }
      P = P.concat(P.slice(0, deg));
    } else {
      const n = poles.length, mid = n - order;
      const interior = inner.length === mid ? inner : Array.from({ length: mid }, (_, i) => (i + 1) / (mid + 1));
      T = [...new Array(order).fill(0), ...interior, ...new Array(order).fill(1)];
    }
    const lo = T[deg], hi = T[P.length];
    const steps = Math.min(4000, Math.max(16, poles.length * 16)), out: Xy[] = [];
    for (let s = 0; s <= steps; s++) {
      const u = lo + (hi - lo) * s / steps;
      let k = deg;
      while (k < P.length - 1 && u >= T[k + 1]) k++;
      const d = [];
      for (let i = 0; i <= deg; i++) d.push(P[k - deg + i].slice());
      for (let r = 1; r <= deg; r++) {
        for (let i = deg; i >= r; i--) {
          const l = T[k - deg + i], den = T[k + 1 + i - r] - l, a = den > 0 ? (u - l) / den : 0;
          for (let c = 0; c < 3; c++) d[i][c] = (1 - a) * d[i - 1][c] + a * d[i][c];
        }
      }
      out.push([d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]);
    }
    return out;
  }
}
