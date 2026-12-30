// 【追加 0.586】DWF 6 (ZIP の中の W2D)・旧 DWF と裸の W2D・DWFx (OPC と XPS の FixedPage) を読み、図形のモデルに直す。
/*! DWF は 2D だけ。3D の DWF は案内を出す。決まりは ezdwf (https://github.com/monozukuri-ai/ezdwf、MIT、(c) 2026 neka-nat) で確かめ、コードは写さずに書いた。 */
import { FormatError, UserError } from '../../common/errors';
import { CAD_EXPAND_DOC_ENTITIES, DWF_IMAGE_TOTAL_BYTES, W2D_EXPANDED_BYTES } from '../../common/limits';   // 【追加 0.825】【変更 0.948】W2D_EXPANDED_BYTES
import { ZipReader, type ZipEntry } from '../../common/archive/zip';
import { decodeXmlBytes } from '../../common/text/encoding';   // 【追加 0.1514】
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHatch, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, ParseWarn, PaperLayout, Point2D } from '../common/model';
import type { SxfRaster } from '../common/model';
import { dwfImageBytes } from './image';   // 【追加 0.1091】
import type { DwfImageOut } from './image';
import { takeF64, takeResult, u16String, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.10989】
import { cadEllipseEntity } from '../common/curves';   // 【変更 0.1010】0.1009 までは dgn-v7
import { decodeW2d, type W2dShape, type W2dStyle } from './w2d';

const LINE_TYPES: Record<string, number[]> = { DWF_DASH: [4, -2], DWF_DOT: [0.5, -1.5], DWF_DASHDOT: [6, -1.5, 0.5, -1.5] };
const isWhite = (c: number[] | null) => !!c && c[0] >= 250 && c[1] >= 250 && c[2] >= 250;   // ほとんど白の色か

// ---- XML の読み (計算の部品) ---------------------------------------------------------------------
// 【変更 0.10989】manifest・シートの説明・XPS の並びの XML と、DWFx のページ (XPS の FixedPage) の読みは計算の部品 (rust/kernels の dwf/xml.rs の
//   dwf_xml・dwfx_page) に移した。TS は書庫の出し入れと図形作りだけ。0.10988 までの TS (xmlTags・parseXpsData・xpsColor・arcSample・drawFixedPage) は
//   tests/unit/ref/dwf-10989/dwf.ts
// 【変更 0.1514】XML は common/text-encoding の decodeXmlBytes で読む (EPUB と共通)
/* 資源 1 つ: [href, 変換 (16 個の有限の数) か null, W2D の描画の流れか, シートの説明か] */
type ResJson = [string, number[] | null, 0 | 1, 0 | 1];
/* XML を部品で読む (mode 0 manifest・1 シートの説明・2 .fdseq の DocumentReference・3 .fdoc の PageContent)。結果は JSON */
function dwfXml<T>(bytes: Uint8Array, mode: number): T {
  const s = decodeXmlBytes(bytes);
  return withKernels((k, put) => {
    const p = put(utf16Bytes(s));
    k.dwf_xml(p.ptr, s.length, mode);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as T;
  });
}

// ---- 図形を作る ----------------------------------------------------------------------------------
export class Builder {   // 【変更 0.812】試験から使うので export
  entities: CadEntity[] = [];
  layerNames = new Set<string>();
  cache = new Map<string, EntityProperties>();
  // 画層・色・線の模様・太さの組の図形の属性 (同じ組は使い回す)。色が無ければ背景の反対の色 (ACI 7)
  props(layer: string, color: number[] | null, pattern: string, weightMm: number) {
    const key = layer + '|' + (color ? color.slice(0, 3).join(',') : '') + '|' + pattern + '|' + weightMm.toFixed(3);
    let p = this.cache.get(key);
    if (!p) {
      this.layerNames.add(layer);
      // 色の指定が無いものは背景の反対の色 (ACI 7)
      const c = color ? new CadColor(CadColor.RGB, color[0], color[1], color[2]) : CadColor.byIndex(7);
      p = EntityProperties.of(layer, c, pattern, weightMm > 0 ? weightMm : 0.13);
      this.cache.set(key, p);
    }
    return p;
  }
  poly(xy: ArrayLike<number>, closed: boolean, props: EntityProperties) {   // 点の並びを折れ線にして足す
    const v = [];
    for (let i = 0; i + 1 < xy.length; i += 2) if (Number.isFinite(xy[i]) && Number.isFinite(xy[i + 1])) v.push(new CadPolyline.Vertex(new Point2D(xy[i], xy[i + 1])));
    if (v.length >= 2) this.entities.push(new CadPolyline(v, closed, props));
  }
  fill(loops: number[][], props: EntityProperties) {   // 輪の並びを塗りにして足す
    const out = loops.map(l => { const o: Point2D[] = []; for (let i = 0; i + 1 < l.length; i += 2) o.push(new Point2D(l[i], l[i + 1])); return o; }).filter(l => l.length >= 3);
    if (out.length) this.entities.push(new CadHatch(out, CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props));
  }
  // 【追加 0.1091】画像。SXF のラスタ・JWW の画像と同じに、範囲の枠 (閉じた折線、左下・左上・右上・右下) と中身 (CadDocument._sxfRasters) にする。
  // 描くのは本体の formats/cad/sxf-raster (読めたものを枠の代わりに描く。読めなければ青い枠のまま)。rasters・imageBytes・undrawn はページをまたいで分け合う
  shared = { rasters: [] as SxfRaster[], imageBytes: 0, undrawn: 0 };
  // 画像 1 枚を、四隅の座標と中身 (PNG など) のラスタとして控え、その範囲の枠の図形を足す。座標が壊れているか画像の合計が上限を超えたら描かない
  image(corners: number[], img: DwfImageOut, layer: string) {
    if (corners.length < 8 || !corners.every(isFinite)) { this.shared.undrawn++; return; }
    if (this.shared.imageBytes + img.bytes.length > DWF_IMAGE_TOTAL_BYTES) { this.shared.undrawn++; return; }
    this.shared.imageBytes += img.bytes.length;
    this.layerNames.add(layer);
    const props = EntityProperties.of(layer, CadColor.of('#0000FF'), '', 0.13);
    props.rasterIdx = this.shared.rasters.length;
    // 白黒 (TIFF) の点の色。黒は背景の反対の色 (ACI 7) にして、暗い背景でも見えるようにする
    const ink = img.ink;
    props.rasterColor = !ink || (ink[0] < 16 && ink[1] < 16 && ink[2] < 16) ? CadColor.byIndex(7) : new CadColor(CadColor.RGB, ink[0], ink[1], ink[2]);
    const n = this.shared.rasters.length + 1;
    this.shared.rasters.push({ figId: '', name: 'DWF の画像 ' + n, file: 'DWF の画像 ' + n, embedded: true, data: img.bytes });
    this.poly(corners, true, props);
  }
  text(x: number, y: number, h: number, str: string, rot: number, wf: number, props: EntityProperties) {   // 文字を足す
    if (!str || !(h > 0)) return;
    const t = new CadText(new Point2D(x, y), h, str, rot, wf > 0 ? wf : 1, '', 0, 0, null, false, props);
    t.literal = true;
    this.entities.push(t);
  }
}

// 【変更 0.11260】形 (W2dShape) を紙の座標の図形の記録にする計算 (変換・ベジエの分割・楕円と文字の向きと倍率) と、形全体の範囲は
//   rust/kernels の w2d_emit.rs。ここは形を数の並びに写し、返った記録から図形の物を作るだけ (0.11259 までの TypeScript は tests/unit/ref/dwf-11260-ts.ts)
const SHAPE_KIND: Record<string, number> = { line: 1, lines: 2, poly: 3, bez: 4, mark: 5, tri: 6, fill: 7, ell: 8, image: 9, text: 10 };
interface PackedShapes { g: number[]; styles: W2dStyle[]; styleAt: Map<W2dStyle, number>; head: number }   // 図形を数の並びにまとめたもの (部品に渡す)
const packed = new WeakMap<W2dShape[], PackedShapes>();
/* 形の並びを数の並び (rust 側の入力。先頭の 7 つは変換の場所) にする。同じ並びには 1 度だけ作る */
function packShapes(shapes: W2dShape[]): PackedShapes {
  let r = packed.get(shapes);
  if (r) return r;
  const styleAt = new Map<W2dStyle, number>(), styles: W2dStyle[] = [], body: number[] = [];
  for (const s of shapes) {
    let si = styleAt.get(s.s);
    if (si === undefined) { si = styles.length; styles.push(s.s); styleAt.set(s.s, si); }
    body.push(SHAPE_KIND[s.k], si);
    switch (s.k) {
      case 'fill': body.push(s.loops.length); for (const l of s.loops) { body.push(l.length); for (let i = 0; i < l.length; i++) body.push(l[i]); } break;
      case 'ell': body.push(s.c[0], s.c[1], s.a, s.b, s.start, s.end, s.tilt); break;
      case 'image': body.push(s.p[0], s.p[1], s.p[2], s.p[3]); break;
      case 'text': body.push(s.p[0], s.p[1], s.h); break;
      default: { const p = s.p; body.push(p.length); for (let i = 0; i < p.length; i++) body.push(p[i]); }
    }
  }
  const g: number[] = [0, 0, 0, 0, 0, 0, styles.length];
  for (const t of styles) g.push(isWhite(t.color) ? 1 : 0, t.weight, t.fontH, t.fontRot, t.fontWidth);
  const head = g.length;
  for (let i = 0; i < body.length; i++) g.push(body[i]);
  r = { g, styles, styleAt, head };
  packed.set(shapes, r);
  return r;
}
const callKernel = (g: number[], call: (k: Parameters<Parameters<typeof withKernels>[0]>[0], ptr: number, n: number) => void) =>   // 部品を呼ぶ (引数の数の並びを渡す)
  withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(g).buffer)); call(k, q.ptr, g.length); return takeF64(k); });

/* W2D の形を、変換 (a b c d e f: x' = a x + c y + e) をかけて図形にする */
export function shapesToEntities(   // 【変更 0.812】試験から使うので export
  shapes: W2dShape[], m: number[], b: Builder) {
  const pk = packShapes(shapes);
  pk.g[0] = m[0]; pk.g[1] = m[1]; pk.g[2] = m[2]; pk.g[3] = m[3]; pk.g[4] = m[4]; pk.g[5] = m[5];
  const f = callKernel(pk.g, (k, ptr, n) => k.w2d_emit(ptr, n));
  let lastProps: EntityProperties | null = null;
  for (let p = 0; p < f.length;) {
    const kind = f[p++];
    switch (kind) {
      case 1: { const s = pk.styles[f[p]]; lastProps = b.props(s.layer, s.color, s.pattern, f[p + 1]); p += 2; break; }
      case 10: b.entities.push(new CadLine(new Point2D(f[p], f[p + 1]), new Point2D(f[p + 2], f[p + 3]), lastProps!)); p += 4; break;
      case 11: { const n = f[p++]; b.poly(f.subarray(p, p + n), false, lastProps!); p += n; break; }
      case 12: {
        const loops: number[][] = [];
        for (let nl = f[p++]; nl > 0; nl--) { const n = f[p++]; loops.push(Array.from(f.subarray(p, p + n))); p += n; }
        b.fill(loops, lastProps!);
        break;
      }
      case 13: b.entities.push(new CadPoint(new Point2D(f[p], f[p + 1]), lastProps!)); p += 2; break;
      case 14: b.entities.push(new CadSolid(new Point2D(f[p], f[p + 1]), new Point2D(f[p + 2], f[p + 3]), new Point2D(f[p + 4], f[p + 5]), null, lastProps!)); p += 6; break;
      case 15: {
        const e = cadEllipseEntity({ c: [f[p], f[p + 1]], ux: f[p + 2], uy: f[p + 3], vx: f[p + 4], vy: f[p + 5], start: f[p + 6], sweep: f[p + 7] }, lastProps!);
        if (e) b.entities.push(e);
        p += 8;
        break;
      }
      case 16: {   // 【追加 0.1091】画像の上が論理座標の上 (W2D は Y が上向き)
        const s = shapes[f[p]] as Extract<W2dShape, { k: 'image' }>;
        try { b.image(Array.from(f.subarray(p + 1, p + 9)), dwfImageBytes(s.format, s.cols, s.rows, s.map, s.data), s.s.layer); }
        catch (e) { b.shared.undrawn++; ParseWarn.skip('DWF の画像 (' + s.format + ')', e); }
        p += 9;
        break;
      }
      case 17: b.text(f[p], f[p + 1], f[p + 2], (shapes[f[p + 5]] as Extract<W2dShape, { k: 'text' }>).text, f[p + 3], f[p + 4], lastProps!); p += 6; break;
      default: throw new Error('w2d_emit の並びが正しくない (' + kind + ')');
    }
  }
}

// 形の並び全体の範囲 [左, 下, 右, 上]。形が無ければ null
export function shapesBounds(shapes: W2dShape[]) {
  const f = callKernel(packShapes(shapes).g, (k, ptr, n) => k.w2d_bounds(ptr, n));
  return f[0] === 1 ? [f[1], f[2], f[3], f[4]] : null;
}

// 集めた図形・画層・レイアウトで図面にし、描けなかった画像の数を知らせる
function finish(b: Builder, layouts: PaperLayout[], vars: Record<string, any>) {
  const layers: Record<string, CadLayer> = {};
  for (const n of b.layerNames) layers[n] = new CadLayer(n, CadColor.byIndex(7), true, true);
  const doc = new CadDocument(new CadHeader(vars), layers, {}, b.entities, layouts, LINE_TYPES);
  if (b.shared.rasters.length) doc._sxfRasters = b.shared.rasters;   // 【追加 0.1091】画像の中身
  warnImages(b.shared.undrawn);
  return doc;
}
// 【変更 0.1091】描けない画像 (形の分からないもの・中身の合わないもの) の数。0.1090 までは画像をすべて数えた
const warnImages = (n: number) => { if (n) ParseWarn.skip('DWF', new Error('画像 ' + n + ' 件は描いていません')); };

// ---- 旧 DWF・裸の W2D ----------------------------------------------------------------------------
function readStream(u: Uint8Array, kind: string) {
  const r = decodeW2d(u);
  const b = new Builder();
  b.shared.undrawn += r.images;
  // 紙の情報が無い。原点から遠い図面は、遠い軸だけ 0 へ寄せる
  const bd = shapesBounds(r.shapes), FAR = 2 ** 30;
  const sx = bd && (bd[0] >= FAR || bd[2] <= -FAR) ? -bd[0] : 0, sy = bd && (bd[1] >= FAR || bd[3] <= -FAR) ? -bd[1] : 0;
  shapesToEntities(r.shapes, [1, 0, 0, 1, sx, sy], b);
  const span = bd ? Math.max(bd[2] - bd[0], bd[3] - bd[1]) : 0;
  // 線の太さは論理座標の値のまま入っている。mm ではなく図面の単位なので、$MMPERUNIT で 1 にして A1 へ当てない
  return finish(b, [], { $DWFVERSION: kind + ' ' + r.version, $MMPERUNIT: span > 0 ? 841 / span : 1 });
}

// ---- DWF 6 ---------------------------------------------------------------------------------------
class Archive {   // DWF の書庫 (名前 → 中身)
  map = new Map<string, ZipEntry>();
  buffer: ArrayBuffer;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  cut = false;   // 【追加 0.9591】後ろが欠けた書庫を頭からたどって拾った
  constructor(buffer: ArrayBuffer) {
    this.buffer = buffer;
    let list;
    // 【追加 0.9591】後ろが欠けた (終端レコードの無い) DWF は、頭から拾えた中身で読む (書庫の終わりで切れた最後の 1 件も、読めた所まで)。
    //   0.9581 までは「ZIP 書庫として読めませんでした」で何も出せなかった。DWF の中では図形 (W2D) がほぼ全体を占め、切れるのはたいていそこ
    try { list = ZipReader.listEntries(buffer); } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      list = ZipReader.salvageEntries(buffer, true);
      if (!list.length) throw e;
      this.cut = true;
    }
    for (const e of list) this.map.set(e.name.replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase(), e);
  }
  has(name: string) { return this.map.has(name.replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase()); }
  async read(name: string) {   // 書庫の中のファイルを読む
    const e = this.map.get(name.replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase());
    if (!e) throw new FormatError('書庫の中にありません: ' + name);
    // 【修正 0.948】書庫の中の 1 件は W2D の展開と同じ上限まで (0.946 までは ZIP の 1 GB だけだった)
    return ZipReader.extract(this.buffer, e, 0, W2D_EXPANDED_BYTES);
  }
  /* 【追加 0.9591】図形の流れ (W2D) は、中身が壊れている・切れているときも頭から展開できた所までを読む (知らせを残す)。
   *  W2D の読みは途中で読めない記録があればそこまでの図形を残す。0.9581 までは圧縮の 1 バイトが壊れただけでもシート全体が出なかった */
  async readStream(name: string) {
    const e = this.map.get(name.replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase());
    if (!e) throw new FormatError('書庫の中にありません: ' + name);
    if (!e.partial) {
      try { return await ZipReader.extract(this.buffer, e, 0, W2D_EXPANDED_BYTES); } catch (err) {
        if (!(err instanceof FormatError)) throw err;
        const got = await ZipReader.extractPrefix(this.buffer, e, W2D_EXPANDED_BYTES);
        if (!got.length) throw err;
        ParseWarn.skip('DWF ' + name, new Error('中身が壊れているので、展開できた所 (' + got.length.toLocaleString('ja-JP') + ' バイト) までの図形を出しました: ' + err.message));
        return got;
      }
    }
    const got = await ZipReader.extractPrefix(this.buffer, e, W2D_EXPANDED_BYTES);
    if (!got.length) throw new FormatError('ZIP 書庫が途中で切れていて展開できません (' + name + ')。');
    ParseWarn.cut('DWF ' + name, new Error('ファイルの後ろが欠けているので、残っていた所 (' + got.length.toLocaleString('ja-JP') + ' バイト) までの図形を出しました'));
    return got;
  }
  names() { return Array.from(this.map.keys()); }   // 書庫の中の名前の並び
}
interface Res { href: string; transform: number[] | null; w2d: boolean; desc: boolean; }   // 用紙の資源 1 つ
const resOf = (r: ResJson): Res => ({ href: r[0], transform: r[1], w2d: r[2] === 1, desc: r[3] === 1 });   // 部品の返した資源の情報を物にする

// DWF 6 の包み (ZIP) を読む: manifest.xml の節 (シート) ごとに W2D の描画の流れを図形にし、用紙の大きさのレイアウトにする
async function readPackage(buffer: ArrayBuffer, version: string) {
  const ar = new Archive(buffer);
  interface Sheet { name: string; order: number; w: number; h: number; inch: boolean; res: Res[]; }   // 用紙 1 枚
  const sheets: Sheet[] = [];
  if (ar.has('manifest.xml')) {
    // 【修正 0.9591】目録・シートの説明 (XML) が展開できないときは、知らせて W2D の名前から・シートの既定で読む (0.9581 までは全体が開けなかった)
    let man: Uint8Array | null = null;
    try { man = await ar.read('manifest.xml'); } catch (e) { if (!(e instanceof FormatError)) throw e; ParseWarn.skip('DWF manifest.xml', e); }
    const secs = man ? dwfXml<[string, string, ResJson[]][]>(man, 0) : [];
    for (const [secName, secTitle, secRes] of secs) {
      const res0 = secRes.map(resOf);
      if (!res0.some(r => r.w2d)) continue;
      const sh: Sheet = { name: secTitle || secName, order: Infinity, w: 0, h: 0, inch: false, res: res0 };
      const desc = res0.find(r => r.desc);
      let dx: Uint8Array | null = null;
      if (desc && ar.has(desc.href)) {
        try { dx = await ar.read(desc.href); } catch (e) { if (!(e instanceof FormatError)) throw e; ParseWarn.skip('DWF ' + desc.href, e); }
      }
      if (dx) {
        // [順番 | null, 名前 | null, 幅, 高さ, インチか, 資源…] (Page の plotOrder・name、Paper の width・height・units)
        const [order, name, w, h, inch, rj] = dwfXml<[number | null, string | null, number, number, 0 | 1, ResJson[]]>(dx, 1);
        if (order !== null) sh.order = order;
        if (name !== null) sh.name = name;
        sh.w = w; sh.h = h; sh.inch = inch === 1;
        const res = rj.map(resOf);
        if (res.some(r => r.w2d)) sh.res = res;
      }
      sheets.push(sh);
    }
  }
  if (!sheets.length) {
    const w2ds = ar.names().filter(n => n.endsWith('.w2d'));
    if (!w2ds.length) {
      if (ar.names().some(n => /\.(hsf|w3d)$/.test(n))) throw new UserError('この DWF は 3D です。3D の DWF の表示はありません。');
      throw new UserError('この DWF には 2D の図面がありません。');
    }
    for (const n of w2ds) sheets.push({ name: n, order: 0, w: 0, h: 0, inch: false, res: [{ href: n, transform: null, w2d: true, desc: false }] });
  }
  sheets.sort((a, b) => a.order === b.order ? 0 : a.order < b.order ? -1 : 1);   // 順番の無いシートは後ろに、書庫の順で
  const b = new Builder(), layouts: PaperLayout[] = [];
  // 【追加 0.825】同じ W2D を指すシートは 1 回だけ解読する。図形の合計は CAD_EXPAND_DOC_ENTITIES (200 万) まで。0.824 までは、マニフェストの
  // Section が同じ W2D を何度も指すと、そのたびに展開・解読して図形を作り、数 MB の細工した DWF で数億個の図形になりえた
  const w2dCache = new Map<string, ReturnType<typeof decodeW2d>>();
  let total = 0, capped = false;
  for (const sh of sheets) {
    if (total > CAD_EXPAND_DOC_ENTITIES) { capped = true; break; }
    // 座標は紙の mm に揃える (モデルの用紙は mm で持つ)
    const unit = sh.inch ? 25.4 : 1;
    const paperW = sh.w * unit, paperH = sh.h * unit;
    const decoded: { shapes: W2dShape[]; m: number[] }[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of sh.res.filter(r => r.w2d)) {
      try {
        let out = w2dCache.get(r.href);
        if (!out) { out = decodeW2d(await ar.readStream(r.href)); w2dCache.set(r.href, out); b.shared.undrawn += out.images; }
        // DWF の 4x4 は列優先
        const t = r.transform && r.transform.length === 16 && r.transform.every(isFinite) ? r.transform : null;
        const m = t ? [t[0] * unit, t[1] * unit, t[4] * unit, t[5] * unit, t[12] * unit, t[13] * unit] : [unit, 0, 0, unit, 0, 0];
        decoded.push({ shapes: out.shapes, m });
        const bd = shapesBounds(out.shapes);
        if (bd) for (const [x, y] of [[bd[0], bd[1]], [bd[0], bd[3]], [bd[2], bd[1]], [bd[2], bd[3]]]) {
          const X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5];
          x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
        }
      } catch (e) { ParseWarn.skip('DWF ' + r.href, e); }
    }
    // 紙の外に丸ごと出ている図面は、形を保ったまま紙の中央へ戻す (AutoCAD の出力に実例があると ezdwf に記録がある)
    const shift = (lo: number, hi: number, size: number) => size > 0 && (hi < 0 || lo > size) ? (size - lo - hi) / 2 : 0;
    const sx = paperW ? shift(x0, x1, paperW) : 0, sy = paperH ? shift(y0, y1, paperH) : 0;
    const pageB = new Builder();
    pageB.cache = b.cache; pageB.layerNames = b.layerNames; pageB.shared = b.shared;
    for (const d of decoded) shapesToEntities(d.shapes, [d.m[0], d.m[1], d.m[2], d.m[3], d.m[4] + sx, d.m[5] + sy], pageB);
    const fb = paperW > 0 && paperH > 0 ? new Bounds2D(0, 0, paperW, paperH) : (x0 <= x1 ? new Bounds2D(x0, y0, x1, y1) : new Bounds2D(0, 0, 1, 1));
    layouts.push(new PaperLayout(pageB.entities, fb, fb, [], paperW || fb.width(), paperH || fb.height(), 0, sh.name, { units: 1, margins: [0, 0, 0, 0] }));
    total += pageB.entities.length;
  }
  if (capped) ParseWarn.skip('DWF 図形の総数', new Error('図形が ' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ' 個を超えたので、残りのシートは読みませんでした'));
  if (!layouts.some(l => l.entities().length)) throw new UserError('この DWF の図面から図形を読めませんでした。');
  return finish(b, layouts, { $DWFVERSION: 'DWF ' + version, $MMPERUNIT: 1 });
}

// ---- DWFx (XPS) ----------------------------------------------------------------------------------
// 【追加 0.1091】ページの中の画像 1 つ: ImageSource と、紙の上の範囲の 4 隅 (左下・左上・右上・右下)
interface XpsImageRef { src: string; corners: number[] }
interface PageWarn { images: number; glyphsNoText: number; refFigs: number; capped: boolean }   // DWFx のページの知らせの数え
/* DWFx の 1 ページ (XPS の FixedPage) を部品で描く手順にし、図形にして b に足す。画像は imgs に (中身は書庫から呼ぶ側が読む)。
 *  手順: 1 塗り [r,g,b,a, 輪の数, (長さ, 点…)…]・2 線 [r,g,b,a, 破線, 太さ, 閉じ, 長さ, 点…]・3 字 [x, y, 高さ, 文字, 角度, 幅係数, r,g,b,a]・
 *  4 画像 [ImageSource, 4 隅]・5 知らせ [0 Path / 1 PathGeometry, 文] (文字は (位置, 長さ)) */
function drawFixedPage(xml: string, b: Builder, warn: PageWarn, imgs: XpsImageRef[]) {
  const [f, str] = withKernels((k, put) => {
    const p = put(utf16Bytes(xml));
    k.dwfx_page(p.ptr, xml.length, warn.refFigs, CAD_EXPAND_DOC_ENTITIES);
    const f = takeF64(k), r = takeResult(k);
    return [f, u16String(new Uint16Array(r.buffer, r.byteOffset, r.length >> 1))] as const;
  });
  const text = (i: number) => str.slice(f[i], f[i] + f[i + 1]);   // i 番目に書いた範囲の文字
  warn.refFigs = f[4];
  if (f[5]) warn.capped = true;
  warn.images += f[6]; warn.glyphsNoText += f[7];
  let i = 11;
  for (let op = 0, n = f[8]; op < n; op++) {
    const kind = f[i++];
    if (kind === 1) {
      const c = [f[i], f[i + 1], f[i + 2], f[i + 3]], loops: number[][] = [];
      i += 4;
      for (let l = 0, nl = f[i++]; l < nl; l++) { const len = f[i++]; loops.push(Array.from(f.subarray(i, i + len))); i += len; }
      b.fill(loops, b.props('0', c, '', 0));
    } else if (kind === 2) {
      const c = [f[i], f[i + 1], f[i + 2], f[i + 3]], dash = f[i + 4], w = f[i + 5], closed = f[i + 6] === 1, len = f[i + 7];
      i += 8;
      b.poly(f.subarray(i, i + len), closed, b.props('0', c, dash ? 'DWF_DASH' : '', w));
      i += len;
    } else if (kind === 3) {
      const x = f[i], y = f[i + 1], h = f[i + 2], s = text(i + 3), rot = f[i + 5], wf = f[i + 6], c = [f[i + 7], f[i + 8], f[i + 9], f[i + 10]];
      i += 11;
      b.text(x, y, h, s, rot, wf, b.props('0', c, '', 0));
    } else if (kind === 4) {
      imgs.push({ src: text(i), corners: Array.from(f.subarray(i + 2, i + 10)) });
      i += 10;
    } else {   // 5: 読めない Path・PathGeometry の Data
      ParseWarn.skip(f[i] ? 'XPS PathGeometry' : 'XPS Path', new FormatError(text(i + 1)));
      i += 3;
    }
  }
  return { name: text(2), widthPx: f[0], heightPx: f[1] };
}

// DWFx (XPS の包み) を読む: 包みの関係を辿ってページの並びを決め、ページごとに drawFixedPage で図形にする
async function readDwfx(buffer: ArrayBuffer) {
  const ar = new Archive(buffer);
  const names = ar.names();
  const resolve = (from: string, target: string) => {   // 部品の中の相対のパスを、書庫の中のパスにする
    if (target.startsWith('/')) return target.slice(1);
    const parts = from.split('/').slice(0, -1);
    for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg); }
    return parts.join('/');
  };
  // 順番は FixedDocumentSequence → FixedDocument → PageContent。無ければ名前の順
  const pages: string[] = [];
  for (const seq of names.filter(n => n.endsWith('.fdseq'))) {
    for (const src of dwfXml<string[]>(await ar.read(seq), 2)) {
      const doc = resolve(seq, src);
      if (!ar.has(doc)) continue;
      for (const pc of dwfXml<string[]>(await ar.read(doc), 3)) pages.push(resolve(doc, pc));
    }
  }
  const found = pages.filter(p => ar.has(p));
  if (!found.length) found.push(...names.filter(n => n.endsWith('.fpage')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  if (!found.length) {
    if (names.some(n => n.endsWith('.w2d'))) return readPackage(buffer, 'x');
    throw new UserError('この DWFx には 2D の図面がありません。');
  }
  const shared = new Builder(), layouts: PaperLayout[] = [], warn: PageWarn = { images: 0, glyphsNoText: 0, refFigs: 0, capped: false };
  let total = 0;   // 【追加 0.825】図形の合計 (ページをまたいで CAD_EXPAND_DOC_ENTITIES まで)
  for (const f of found) {
    if (total > CAD_EXPAND_DOC_ENTITIES) { warn.capped = true; break; }
    const b = new Builder();
    b.cache = shared.cache; b.layerNames = shared.layerNames; b.shared = shared.shared;
    try {
      const imgs: XpsImageRef[] = [];
      const pg = drawFixedPage(decodeXmlBytes(await ar.read(f)), b, warn, imgs);
      // 【追加 0.1091】画像の中身は書庫の中の部品 (PNG・JPEG・TIFF。HD Photo は本ビューワでは読めないので青い枠のまま)
      for (const im of imgs) {
        const name = resolve(f, im.src);
        try {
          if (!ar.has(name)) throw new FormatError('書庫の中にありません: ' + im.src);
          b.image(im.corners, { bytes: await ar.read(name), ink: null }, '0');
        } catch (e) { shared.shared.undrawn++; ParseWarn.skip('DWFx の画像', e); }
      }
      const w = pg.widthPx * 25.4 / 96, h = pg.heightPx * 25.4 / 96;
      const fb = new Bounds2D(0, 0, w || 1, h || 1);
      layouts.push(new PaperLayout(b.entities, fb, fb, [], w, h, 0, pg.name, { units: 1, margins: [0, 0, 0, 0] }));
      total += b.entities.length;
    } catch (e) { ParseWarn.skip('DWFx ' + f, e); }
  }
  if (warn.capped) ParseWarn.skip('DWFx 図形の総数', new Error('図形が ' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ' 個を超えたので、残りは読みませんでした'));
  shared.shared.undrawn += warn.images;
  if (warn.glyphsNoText) ParseWarn.skip('DWFx', new Error('文字コードの無い文字 ' + warn.glyphsNoText + ' 件は描いていません'));
  if (!layouts.length) throw new FormatError('DWFx のページを読めませんでした。');
  return finish(shared, layouts, { $DWFVERSION: 'DWFx', $MMPERUNIT: 1 });
}

// ---- 入口 ----------------------------------------------------------------------------------------
export class DwfReader {   // DWF・DWFx・W2D の読み手
  /* 先頭のバイトで見分ける。拡張子は当てにしない */
  static kind(u8: Uint8Array): { kind: 'package' | 'legacy' | 'w2d' | 'dwfx' | ''; version: string } {
    const head = String.fromCharCode(...u8.subarray(0, 12));
    const m = /^\((DWF|W2D) V(\d\d)\.(\d\d)\)?/.exec(head);
    if (m) {
      const v = m[2] + '.' + m[3];
      if (m[1] === 'W2D') return { kind: 'w2d', version: v };
      return { kind: Number(m[2]) >= 6 ? 'package' : 'legacy', version: v };
    }
    if (u8[0] === 0x50 && u8[1] === 0x4b) return { kind: 'dwfx', version: '' };
    return { kind: '', version: '' };
  }
  // DWF・DWFx を読む: 頭の印で形 (DWF 6 の包み・古い単体の W2D・DWFx) を見分けて、それぞれの読み方に渡す
  static async parse(buffer: ArrayBuffer, _fileName: string | null = null) {
    const u8 = new Uint8Array(buffer);
    const k = DwfReader.kind(u8);
    if (k.kind === 'package') {
      if (u8[12] === 0x50 && u8[13] === 0x4b) {
        // 実物 (AutoCAD 2005) の ZIP の位置は見出しの 12 バイトを含めて数える。見出しを除いて数える書き手も受ける
        let whole: ZipEntry[] = [];
        try { whole = ZipReader.listEntries(buffer); } catch { /* 除いて数える形を試す */ }
        return readPackage(whole.length ? buffer : buffer.slice(12), k.version);
      }
      return readStream(u8, 'DWF');   // V06 でも ZIP でなければ流れとして読む
    }
    if (k.kind === 'legacy') return readStream(u8, 'DWF');
    if (k.kind === 'w2d') return readStream(u8, 'W2D');
    if (k.kind === 'dwfx') return readDwfx(buffer);
    throw new FormatError('DWF の形ではありません。');
  }
}
