// 【凍結 0.10989】0.10988 の src/cad-engine/dwf.ts (XML・XPS の読みが TS だった版)。wasm-kernels-10989 で今の DwfReader と比べる
// 【追加 0.586】DWF 6 (ZIP の中の W2D)・旧 DWF と裸の W2D・DWFx (OPC と XPS の FixedPage) を読み、図形のモデルに直す。
// 2D だけ。3D の DWF は案内を出す。決まりは ezdwf (https://github.com/monozukuri-ai/ezdwf、MIT、(c) 2026 neka-nat) で確かめ、コードは写さずに書いた。
import { FormatError, UserError } from '../../../../src/common/errors';
import { CAD_EXPAND_DOC_ENTITIES, DWF_IMAGE_TOTAL_BYTES, W2D_EXPANDED_BYTES } from '../../../../src/common/limits';   // 【追加 0.825】【変更 0.948】W2D_EXPANDED_BYTES
import { ZipReader, type ZipEntry } from '../../../../src/common/archive/zip';
import { decodeXmlBytes } from '../../../../src/common/text/encoding';   // 【追加 0.1514】
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHatch, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, ParseWarn, PaperLayout, Point2D } from '../../../../src/cad-engine/common/model';
import type { SxfRaster } from '../../../../src/cad-engine/common/model';
import { dwfImageBytes } from '../../../../src/cad-engine/dwf/image';   // 【追加 0.1091】
import type { DwfImageOut } from '../../../../src/cad-engine/dwf/image';
import { cadEllipseEntity } from '../../../../src/cad-engine/common/curves';   // 【変更 0.1010】0.1009 までは dgn-v7
import { decodeW2d, type W2dShape, type W2dStyle } from '../../../../src/cad-engine/dwf/w2d';

const LINE_TYPES: Record<string, number[]> = { DWF_DASH: [4, -2], DWF_DOT: [0.5, -1.5], DWF_DASHDOT: [6, -1.5, 0.5, -1.5] };
const TAU_DEG = 360, FULL_TURN = 0x10000;   // W2D の角度の 1 周
const isWhite = (c: number[] | null) => !!c && c[0] >= 250 && c[1] >= 250 && c[2] >= 250;

// ---- 小さな XML の読み手 (Worker には DOMParser が無い) --------------------------------------------
export interface XmlTag { name: string; attrs: Record<string, string>; open: boolean; close: boolean; }
// 【変更 0.604】0x10FFFF を超える数値参照 (&#99999999;) は元の文字のまま残す。fromCodePoint が投げて XML 全体を読めなかった (コードレビュー_0602 の X1)
const unescapeXml = (s: string) => !s.includes('&') ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole: string, e: string) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" :
    xmlCodePoint(e, whole));
function xmlCodePoint(e: string, whole: string) {
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
}
// 【変更 0.857】要素名に「<」を含めない。0.802 までは含めたので、「<」が続くだけの壊れた XML で、各「<」から末尾まで読んで戻るのを繰り返し、
// 4 万字で 5 秒かかった (文字数の 2 乗。0.802 のレビューの C10)
export function* xmlTags(s: string): Generator<XmlTag> {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<(\/?)([^\s/<>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const m of s.matchAll(re)) {
    if (!m[2]) continue;
    const attrs: Record<string, string> = {};
    if (m[3]) {
      for (const a of m[3].matchAll(attrRe)) {
        const v = unescapeXml(a[2] ?? a[3]);
        attrs[a[1]] = v;   // x:Key はこの形で引く
        // 実物の manifest は dwf:role・dwf:href と接頭辞を付ける。接頭辞なしでも引けるようにする
        const c = a[1].indexOf(':');
        if (c > 0 && a[1].slice(0, c) !== 'xmlns') attrs[a[1].slice(c + 1)] ??= v;
      }
    }
    const local = m[2].slice(m[2].indexOf(':') + 1);
    yield { name: local, attrs, open: !m[1], close: !!m[1] || !!m[4] };
  }
}
// 【変更 0.1514】XML は common/text-encoding の decodeXmlBytes で読む (EPUB と共通)。0.1513 までは BOM だけを見て、宣言の encoding を見なかった
// 【変更 0.1563】decodeXml の別名をやめ、decodeXmlBytes をそのまま使う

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
  poly(xy: number[], closed: boolean, props: EntityProperties) {
    const v = [];
    for (let i = 0; i + 1 < xy.length; i += 2) if (Number.isFinite(xy[i]) && Number.isFinite(xy[i + 1])) v.push(new CadPolyline.Vertex(new Point2D(xy[i], xy[i + 1])));
    if (v.length >= 2) this.entities.push(new CadPolyline(v, closed, props));
  }
  fill(loops: number[][], props: EntityProperties) {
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
  text(x: number, y: number, h: number, str: string, rot: number, wf: number, props: EntityProperties) {
    if (!str || !(h > 0)) return;
    const t = new CadText(new Point2D(x, y), h, str, rot, wf > 0 ? wf : 1, '', 0, 0, null, false, props);
    t.literal = true;
    this.entities.push(t);
  }
}

// 3 次ベジエ曲線の並び (始点 + 制御点 2 つと終点の組の繰り返し) を、1 区間 16 本の折れ線の点にする
function bezierSample(p: number[]) {
  const out = [p[0], p[1]];
  for (let i = 0; i + 7 < p.length; i += 6) {
    for (let k = 1; k <= 16; k++) {
      const t = k / 16, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      out.push(a * p[i] + b * p[i + 2] + c * p[i + 4] + d * p[i + 6], a * p[i + 1] + b * p[i + 3] + c * p[i + 5] + d * p[i + 7]);
    }
  }
  return out;
}

/** W2D の形を、変換 (a b c d e f: x' = a x + c y + e) をかけて図形にする */
export function shapesToEntities(   // 【変更 0.812】試験から使うので export
  shapes: W2dShape[], m: number[], b: Builder) {
  const [ma, mb, mc, md, me, mf] = m;
  const nominal = Math.sqrt(Math.abs(ma * md - mb * mc));
  // tr は座標の並び (x, y, x, y …) を行列 m で写す。vec は向き (平行移動なし) だけを写す。
  // propsOf は W2D の書式 (レイヤ・色・線種・太さ) を図形の属性にする (太さは行列の倍率を掛ける)
  const tr = (p: number[]) => { const o = new Array(p.length); for (let i = 0; i + 1 < p.length; i += 2) { o[i] = ma * p[i] + mc * p[i + 1] + me; o[i + 1] = mb * p[i] + md * p[i + 1] + mf; } return o; };
  const vec = (x: number, y: number) => [ma * x + mc * y, mb * x + md * y];
  const propsOf = (s: W2dStyle) => b.props(s.layer, s.color, s.pattern, Math.abs(s.weight) * nominal);
  // 【追加 0.9491】書式は変わるまで同じ物を分け合う (dwf-w2d の set が変わるたびに作り直す)。続く形が同じ書式なら属性を引き直さない。
  //   0.8601 までは形ごとに鍵の文字 (画層・色・模様・太さ) を作って表を引き、1 MB の DWF (24 万の形) で読みの半分以上がその文字とごみ集めだった
  let lastStyle: W2dStyle | null = null, lastProps: EntityProperties | null = null;
  for (const s of shapes) {
    if (s.s !== lastStyle) { lastStyle = s.s; lastProps = propsOf(s.s); }
    const props = lastProps!;
    switch (s.k) {
      case 'line': {   // 【変更 0.9491】写した座標の並びを作らずに直に写す (線は形の 9 割ほどを占める)
        const p = s.p;
        b.entities.push(new CadLine(new Point2D(ma * p[0] + mc * p[1] + me, mb * p[0] + md * p[1] + mf), new Point2D(ma * p[2] + mc * p[3] + me, mb * p[2] + md * p[3] + mf), props));
        break;
      }
      case 'lines': {   // 【追加 0.9541】同じ書式で続く線 (4 つずつ)
        const p = s.p;
        for (let i = 0; i + 3 < p.length; i += 4) b.entities.push(new CadLine(new Point2D(ma * p[i] + mc * p[i + 1] + me, mb * p[i] + md * p[i + 1] + mf), new Point2D(ma * p[i + 2] + mc * p[i + 3] + me, mb * p[i + 2] + md * p[i + 3] + mf), props));
        break;
      }
      case 'poly': b.poly(tr(s.p), false, props); break;
      case 'bez': b.poly(bezierSample(tr(s.p)), false, props); break;
      case 'fill': if (!isWhite(s.s.color)) b.fill(s.loops.map(tr), props); break;
      case 'mark': { const p = tr(s.p); for (let i = 0; i + 1 < p.length; i += 2) b.entities.push(new CadPoint(new Point2D(p[i], p[i + 1]), props)); break; }
      case 'tri': {
        if (isWhite(s.s.color)) break;
        const p = tr(s.p);
        for (let i = 0; i + 5 < p.length; i += 2) b.entities.push(new CadSolid(new Point2D(p[i], p[i + 1]), new Point2D(p[i + 2], p[i + 3]), new Point2D(p[i + 4], p[i + 5]), null, props));
        break;
      }
      case 'ell': {
        const t = s.tilt * TAU_DEG / 65536 * Math.PI / 180, c = tr(s.c);
        const u = vec(s.a * Math.cos(t), s.a * Math.sin(t)), v = vec(-s.b * Math.sin(t), s.b * Math.cos(t));
        const full = s.start === s.end || s.end - s.start >= FULL_TURN;
        let sweep = (s.end - s.start) * TAU_DEG / 65536;
        if (sweep < 0) sweep += TAU_DEG;
        const e = cadEllipseEntity({ c: [c[0], c[1]], ux: u[0], uy: u[1], vx: v[0], vy: v[1], start: full ? 0 : s.start * TAU_DEG / 65536, sweep: full ? TAU_DEG : sweep }, props);
        if (e) b.entities.push(e);
        break;
      }
      case 'image': {   // 【追加 0.1091】画像の上が論理座標の上 (W2D は Y が上向き)
        const [x0, y0, x1, y1] = s.p;
        try { b.image(tr([x0, y0, x0, y1, x1, y1, x1, y0]), dwfImageBytes(s.format, s.cols, s.rows, s.map, s.data), s.s.layer); }
        catch (e) { b.shared.undrawn++; ParseWarn.skip('DWF の画像 (' + s.format + ')', e); }
        break;
      }
      case 'text': {
        const p = tr(s.p), r = s.s.fontRot * Math.PI / 180;
        const dir = vec(Math.cos(r), Math.sin(r));
        const up = vec(-Math.sin(r), Math.cos(r));
        const h = s.s.fontH ? Math.abs(s.s.fontH) * Math.hypot(up[0], up[1]) : s.h * nominal;
        // 【変更 0.812】X と Y の倍率が違う変換では、字の横の倍率 (基準の向きの長さ) と縦の倍率 (上の向きの長さ) の比を幅係数に掛ける。
        // 0.766 までは元の幅係数のままで、X だけ 2 倍のリソースでは字が線と挿入位置に付いてこず、Y だけ 2 倍では字が横にも 2 倍になった
        // (0.740 のレビューの DWF 非一様変換の文字幅)。等方の変換では比が 1 なので今までどおり
        const dl = Math.hypot(dir[0], dir[1]), ul = Math.hypot(up[0], up[1]);
        const wf = s.s.fontWidth * (dl > 0 && ul > 0 ? dl / ul : 1);
        b.text(p[0], p[1], h, s.text, Math.atan2(dir[1], dir[0]) * 180 / Math.PI, wf, props);
        break;
      }
    }
  }
}

// 形の並び全体の範囲 [左, 下, 右, 上]。形が無ければ null
function shapesBounds(shapes: W2dShape[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p: number[]) => { for (let i = 0; i + 1 < p.length; i += 2) { if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i]; if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1]; } };
  for (const s of shapes) {
    if (s.k === 'fill') s.loops.forEach(add);
    else if (s.k === 'ell') { const r = Math.max(s.a, s.b); add([s.c[0] - r, s.c[1] - r, s.c[0] + r, s.c[1] + r]); }
    else add(s.p);
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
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
class Archive {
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
  async read(name: string) {
    const e = this.map.get(name.replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase());
    if (!e) throw new FormatError('書庫の中にありません: ' + name);
    // 【修正 0.948】書庫の中の 1 件は W2D の展開と同じ上限まで (0.946 までは ZIP の 1 GB だけだった)
    return ZipReader.extract(this.buffer, e, 0, W2D_EXPANDED_BYTES);
  }
  /** 【追加 0.9591】図形の流れ (W2D) は、中身が壊れている・切れているときも頭から展開できた所までを読む (知らせを残す)。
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
  names() { return Array.from(this.map.keys()); }
}
interface Res { href: string; role: string; mime: string; transform: number[] | null; }
const resOf = (a: Record<string, string>): Res => ({
  href: a.href, role: (a.role || '').toLowerCase(), mime: (a.mime || '').toLowerCase(),
  transform: a.transform ? a.transform.trim().split(/[\s,]+/).map(Number) : null
});
// W2D の描画の流れの部品か (manifest の役割が 2D の描画、または種類が W2D で書き込み (markup) でないもの)
const isW2d = (r: Res) => r.role === '2d streaming graphics' || (r.mime === 'application/x-w2d' && !r.role.includes('markup'));

// DWF 6 の包み (ZIP) を読む: manifest.xml の節 (シート) ごとに W2D の描画の流れを図形にし、用紙の大きさのレイアウトにする
async function readPackage(buffer: ArrayBuffer, version: string) {
  const ar = new Archive(buffer);
  interface Sheet { name: string; order: number; w: number; h: number; unit: string; res: Res[]; }
  const sheets: Sheet[] = [];
  if (ar.has('manifest.xml')) {
    const secs: { name: string; title: string; res: Res[] }[] = [];
    let cur: { name: string; title: string; res: Res[] } | null = null;
    // 【修正 0.9591】目録・シートの説明 (XML) が展開できないときは、知らせて W2D の名前から・シートの既定で読む (0.9581 までは全体が開けなかった)
    let man: Uint8Array | null = null;
    try { man = await ar.read('manifest.xml'); } catch (e) { if (!(e instanceof FormatError)) throw e; ParseWarn.skip('DWF manifest.xml', e); }
    for (const t of man ? xmlTags(decodeXmlBytes(man)) : []) {
      if (t.name === 'Section') {
        if (t.open) { cur = { name: t.attrs.name || '', title: t.attrs.title || '', res: [] }; secs.push(cur); }
        if (t.close) cur = null;
      } else if (t.open && cur && t.name.endsWith('Resource') && t.attrs.href) cur.res.push(resOf(t.attrs));
    }
    for (const sec of secs) {
      if (!sec.res.some(isW2d)) continue;
      const sh: Sheet = { name: sec.title || sec.name, order: Infinity, w: 0, h: 0, unit: 'mm', res: sec.res };
      const desc = sec.res.find(r => r.role === 'descriptor');
      let dx: Uint8Array | null = null;
      if (desc && ar.has(desc.href)) {
        try { dx = await ar.read(desc.href); } catch (e) { if (!(e instanceof FormatError)) throw e; ParseWarn.skip('DWF ' + desc.href, e); }
      }
      if (dx) {
        const res: Res[] = [];
        for (const t of xmlTags(decodeXmlBytes(dx))) {
          if (!t.open) continue;
          if (t.name === 'Page') { if (Number.isFinite(Number(t.attrs.plotOrder)) && t.attrs.plotOrder) sh.order = Number(t.attrs.plotOrder); if (t.attrs.name) sh.name = t.attrs.name; }
          else if (t.name === 'Paper') { sh.w = Number(t.attrs.width) || 0; sh.h = Number(t.attrs.height) || 0; sh.unit = (t.attrs.units || 'mm').toLowerCase(); }
          else if (t.name.endsWith('Resource') && t.attrs.href) res.push(resOf(t.attrs));
        }
        if (res.some(isW2d)) sh.res = res;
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
    for (const n of w2ds) sheets.push({ name: n, order: 0, w: 0, h: 0, unit: 'mm', res: [{ href: n, role: '2d streaming graphics', mime: 'application/x-w2d', transform: null }] });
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
    const unit = /^in/.test(sh.unit) ? 25.4 : 1;
    const paperW = sh.w * unit, paperH = sh.h * unit;
    const decoded: { shapes: W2dShape[]; m: number[] }[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of sh.res.filter(isW2d)) {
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
type Mat = [number, number, number, number, number, number];   // XPS の並び: x' = m11 x + m21 y + dx
const mul = (a: Mat, b: Mat): Mat => [   // a を先にかけてから b
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const parseMat = (s: string | undefined): Mat | null => {
  if (!s) return null;
  const v = s.trim().split(/[\s,]+/).map(Number);
  return v.length === 6 && v.every(isFinite) ? v as Mat : null;
};
/** XPS の色 #AARRGGBB・#RRGGBB。r, g, b, a を返す */
export function xpsColor(s: string | undefined): number[] | null {
  if (!s) return null;
  const m = /^#([0-9a-fA-F]{6,8})$/.exec(s.trim());
  if (m) {
    const h = m[1], has = h.length === 8, n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return has ? [n(2), n(4), n(6), n(0)] : [n(0), n(2), n(4), 255];
  }
  const sc = /^sc#\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s]+([\d.]+))?/.exec(s.trim());
  if (sc) {
    // sc# の色は scRGB (明るさに比例する値) なので、ガンマ 2.2 で 0〜255 に直す。4 つあれば頭が不透明度
    const g = (v: string) => Math.round(Math.min(1, Number(v) ** (1 / 2.2)) * 255);
    return sc[4] ? [g(sc[2]), g(sc[3]), g(sc[4]), Math.round(Number(sc[1]) * 255)] : [g(sc[1]), g(sc[2]), g(sc[3]), 255];
  }
  return null;
}
// SVG・XPS の楕円弧 (始点・半径・傾き・大きい弧か・向き・終点) を中心の形に直し、点の並びにして out に足す
function arcSample(x0: number, y0: number, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, x1: number, y1: number, out: number[]) {
  if (x0 === x1 && y0 === y1) return;
  if (!(rx > 0 && ry > 0)) { out.push(x1, y1); return; }
  const r = rotDeg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
  const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2, xp = cs * dx + sn * dy, yp = -sn * dx + cs * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  const q = Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / (den || 1))) * (large === sweep ? -1 : 1);
  const cxp = q * rx * yp / ry, cyp = -q * ry * xp / rx;
  const cx = cs * cxp - sn * cyp + (x0 + x1) / 2, cy = sn * cxp + cs * cyp + (y0 + y1) / 2;
  const a0 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx), a1 = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx);
  let d = a1 - a0;
  if (sweep && d < 0) d += Math.PI * 2;
  if (!sweep && d > 0) d -= Math.PI * 2;
  const n = Math.max(4, Math.ceil(Math.abs(d) / (Math.PI * 2) * 96));
  for (let i = 1; i <= n; i++) {
    const t = a0 + d * i / n, X = rx * Math.cos(t), Y = ry * Math.sin(t);
    out.push(cs * X - sn * Y + cx, sn * X + cs * Y + cy);
  }
}
interface Fig { pts: number[]; closed: boolean; noFill?: boolean; }   // 【変更 0.858】noFill = PathFigure の IsFilled="false" (塗りに入れない輪郭)
/** XPS の Path の略記 (M L H V C Q S A Z) を、折線の並びにする */
export function parseXpsData(d: string): Fig[] {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const figs: Fig[] = [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cur: Fig | null = null, cmd = '', lcx = 0, lcy = 0, lastCurve = false;
  const num = () => Number(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const begin = () => { cur = { pts: [x, y], closed: false }; figs.push(cur); };
  const fig = () => { if (!cur) begin(); return cur as Fig; };
  const cubic = (a: number, b: number, c: number, e: number, f: number, g: number) => {
    const o = fig().pts, x0 = x, y0 = y;
    for (let k = 1; k <= 16; k++) {
      const t = k / 16, u = 1 - t, A = u * u * u, B = 3 * u * u * t, C = 3 * u * t * t, D = t * t * t;
      o.push(A * x0 + B * a + C * c + D * f, A * y0 + B * b + C * e + D * g);
    }
    x = f; y = g; lcx = c; lcy = e;
  };
  while (i < toks.length) {
    if (!isNum()) cmd = toks[i++];
    const rel = cmd >= 'a';
    const ox = rel ? x : 0, oy = rel ? y : 0;
    const C = cmd.toUpperCase();
    if (C === 'F') { i++; continue; }
    // 【修正 0.760】Z の後ろに数字が続く壊れた Data (「Z 5」) で、トークンを進めず cmd も変えないため無限ループになった。cmd を空にして、次の数字は「知らない命令」として Path ごとに飛ばす
    if (C === 'Z') { if (cur) { (cur as Fig).closed = true; x = sx; y = sy; cur = null; } lastCurve = false; cmd = ''; continue; }
    if (!isNum()) throw new FormatError('XPS の Path の Data が読めない: ' + cmd);
    if (C === 'M') { x = ox + num(); y = oy + num(); sx = x; sy = y; begin(); cmd = rel ? 'l' : 'L'; lastCurve = false; continue; }
    if (C === 'L') { x = ox + num(); y = oy + num(); fig().pts.push(x, y); lastCurve = false; continue; }
    if (C === 'H') { x = ox + num(); fig().pts.push(x, y); lastCurve = false; continue; }
    if (C === 'V') { y = oy + num(); fig().pts.push(x, y); lastCurve = false; continue; }
    if (C === 'C') { const a = ox + num(), b = oy + num(), c = ox + num(), e = oy + num(), f = ox + num(), g = oy + num(); cubic(a, b, c, e, f, g); lastCurve = true; continue; }
    if (C === 'S') { const a = lastCurve ? 2 * x - lcx : x, b = lastCurve ? 2 * y - lcy : y, c = ox + num(), e = oy + num(), f = ox + num(), g = oy + num(); cubic(a, b, c, e, f, g); lastCurve = true; continue; }
    if (C === 'Q') {
      const a = ox + num(), b = oy + num(), f = ox + num(), g = oy + num();
      cubic(x + 2 / 3 * (a - x), y + 2 / 3 * (b - y), f + 2 / 3 * (a - f), g + 2 / 3 * (b - g), f, g); lastCurve = false; continue;
    }
    if (C === 'A') {
      const rx = num(), ry = num(), rot = num(), la = num() !== 0, sw = num() !== 0, f = ox + num(), g = oy + num();
      arcSample(x, y, rx, ry, rot, la, sw, f, g, fig().pts); x = f; y = g; lastCurve = false; continue;
    }
    throw new FormatError('XPS の Path の Data の知らない命令: ' + cmd);
  }
  return figs;
}
// 空白・カンマで区切った数の並びを読む
const nums = (s: string | undefined) => (s || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

interface PagePart { name: string; widthPx: number; heightPx: number; }
/** 【追加 0.1091】ページの中の画像 1 つ: ImageSource と、紙の上の範囲の 4 隅 (左下・左上・右上・右下) */
interface XpsImageRef { src: string; corners: number[] }
interface ImgBrush { src: string; vp: number[]; m: Mat | null }
// DWFx の 1 ページ (XPS の FixedPage) の Path・Glyphs・Canvas を読み、図形にして b に足す (色・形・変換は資源の辞書から引く)
function drawFixedPage(xml: string, b: Builder, warn: { images: number; glyphsNoText: number; refFigs: number; capped: boolean }, imgs: XpsImageRef[] = []): PagePart {
  const brushes = new Map<string, number[] | null>(), geoms = new Map<string, Fig[]>(), mats = new Map<string, Mat>();
  const imgBrushes = new Map<string, ImgBrush>();
  let brush: ImgBrush | null = null;   // 読んでいる途中の ImageBrush (中の ImageBrush.Transform を受ける)
  // key は "{StaticResource 名前}" の名前を取り出す (なければ '')。brushOf はその名前の塗り、または色の書き方を塗りにする
  const key = (v: string | undefined) => { const m = v && /^\{StaticResource\s+([^}\s]+)\s*\}$/.exec(v.trim()); return m ? m[1] : ''; };
  const brushOf = (v: string | undefined) => { const k = key(v); return k ? brushes.get(k) ?? null : xpsColor(v); };
  const k = 25.4 / 96;
  const page: PagePart = { name: '', widthPx: 0, heightPx: 0 };
  let base: Mat = [k, 0, 0, -k, 0, 0];
  const canvases: Mat[] = [];
  const stack: string[] = [];
  let inRes = 0;
  let path: { fill: number[] | null; stroke: number[] | null; thick: number; dash: boolean; figs: Fig[]; m: Mat | null; img?: ImgBrush } | null = null;
  let glyph: { a: Record<string, string>; m: Mat | null; fill: number[] | null } | null = null;
  let figure: Fig | null = null, geomKey = '', geomFigs: Fig[] | null = null, geomM: Mat | null = null;
  let segX = 0, segY = 0;
  // 今の座標の行列 (入れ子の Canvas の一番内側。無ければ用紙の行列)
  const top = () => canvases[canvases.length - 1] || base;

  const addFigures = (s: string | undefined) => { if (s && geomFigs) for (const f of parseXpsData(s)) geomFigs.push(f); };   // 【変更 0.604】push(...配列) をやめた (W2)
  // 読んでいる途中の Path を図形にして出す
  const flushPath = () => {
    const p = path;
    path = null;
    if (!p || !p.figs.length) return;
    const m = p.m ? mul(p.m, top()) : top();
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const conv = (a: number[]) => { const o = new Array(a.length); for (let i = 0; i + 1 < a.length; i += 2) { o[i] = m[0] * a[i] + m[2] * a[i + 1] + m[4]; o[i + 1] = m[1] * a[i] + m[3] * a[i + 1] + m[5]; } return o; };
    // 【追加 0.1091】画像の塗り: Viewport (Path の座標、x y 幅 高さ) を、ブラシの変換・Path の変換で紙へ移した 4 隅。画像の上は Viewport の上 (XPS は Y が下向き)
    if (p.img) {
      const v = p.img.vp, bm = p.img.m;
      if (v.length === 4 && v.every(isFinite) && v[2] > 0 && v[3] > 0) {
        let c = [v[0], v[1] + v[3], v[0], v[1], v[0] + v[2], v[1], v[0] + v[2], v[1] + v[3]];
        if (bm) c = c.map((_, i) => i % 2 ? bm[1] * c[i - 1] + bm[3] * c[i] + bm[5] : bm[0] * c[i] + bm[2] * c[i + 1] + bm[4]);
        imgs.push({ src: p.img.src, corners: conv(c) });
      } else warn.images++;
    }
    const loops = p.figs.map(f => conv(f.pts));
    // 【修正 0.858】IsFilled="false" の PathFigure は塗りに入れない (XPS の決まり。線だけの輪郭)。0.857 までは塗りのある Path の中の
    //   「線だけ」の図形も塗っていて、無い面が出た (0.701 のレビュー 701-013)。
    const fillLoops = p.figs.some(f => f.noFill) ? loops.filter((_, i) => !p.figs[i].noFill) : loops;
    if (p.fill && p.fill[3] > 0 && !isWhite(p.fill) && fillLoops.length) b.fill(fillLoops, b.props('0', p.fill, '', 0));
    if (p.stroke && p.stroke[3] > 0) {
      const props = b.props('0', p.stroke, p.dash ? 'DWF_DASH' : '', p.thick * scale);
      loops.forEach((l, i) => b.poly(l, p.figs[i].closed, props));
    }
  };
  const flushGlyph = () => {
    const g = glyph;
    glyph = null;
    if (!g) return;
    let str = g.a.UnicodeString || '';
    if (str.startsWith('{}')) str = str.slice(2);
    if (!str) { if (g.a.Indices) warn.glyphsNoText++; return; }
    if (!g.fill || g.fill[3] === 0) return;
    const m = g.m ? mul(g.m, top()) : top();
    const ox = Number(g.a.OriginX) || 0, oy = Number(g.a.OriginY) || 0, em = Number(g.a.FontRenderingEmSize) || 0;
    const X = m[0] * ox + m[2] * oy + m[4], Y = m[1] * ox + m[3] * oy + m[5];
    const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
    b.text(X, Y, em * sy, str, Math.atan2(m[1], m[0]) * 180 / Math.PI, sy > 0 ? sx / sy : 1, b.props('0', g.fill, '', 0));
  };

  for (const t of xmlTags(xml)) {
    if (t.open) {
      const parent = stack[stack.length - 1] || '', a = t.attrs;
      switch (t.name) {
        case 'FixedPage': {
          page.widthPx = Number(a.Width) || 0; page.heightPx = Number(a.Height) || 0; page.name = a.Name || '';
          base = [k, 0, 0, -k, 0, page.heightPx * k];
          break;
        }
        case 'Canvas': { const m = parseMat(a.RenderTransform) || (key(a.RenderTransform) ? mats.get(key(a.RenderTransform)) : null); canvases.push(m ? mul(m, top()) : top()); break; }
        case 'ResourceDictionary': inRes++; break;
        case 'SolidColorBrush': {
          const c = xpsColor(a.Color);
          if (a['x:Key']) brushes.set(a['x:Key'], c);
          if (parent === 'Path.Fill' && path) path.fill = c;
          if (parent === 'Path.Stroke' && path) path.stroke = c;
          if (parent === 'Glyphs.Fill' && glyph) glyph.fill = c;
          break;
        }
        case 'ImageBrush': {   // 【変更 0.1091】0.1090 までは数えるだけ
          // 画像の一部 (Viewbox の始まりが 0,0 でない) を切り抜いて貼るものは、丸ごと貼ると位置がずれるので描かずに数える
          const vb = nums(a.Viewbox), cropped = vb.length === 4 && (vb[0] !== 0 || vb[1] !== 0);
          brush = a.ImageSource && !/^\{/.test(a.ImageSource.trim()) && !cropped ? { src: a.ImageSource.trim(), vp: nums(a.Viewport), m: parseMat(a.Transform) } : null;
          if (a['x:Key']) { brushes.set(a['x:Key'], null); if (brush) imgBrushes.set(a['x:Key'], brush); }
          else if (parent === 'Path.Fill') { if (brush && path) path.img = brush; else warn.images++; }
          break;
        }
        case 'VisualBrush':
          if (a['x:Key']) brushes.set(a['x:Key'], null);
          else if (parent === 'Path.Fill') warn.images++;
          break;
        case 'GradientStop': {   // 塗りは最初の色で代える
          const c = xpsColor(a.Color), gp = stack[stack.length - 3];
          if (path && gp === 'Path.Fill' && !path.fill) path.fill = c;
          if (path && gp === 'Path.Stroke' && !path.stroke) path.stroke = c;
          break;
        }
        case 'MatrixTransform': {
          const m = parseMat(a.Matrix);
          if (m && a['x:Key']) mats.set(a['x:Key'], m);
          else if (m && parent === 'Canvas.RenderTransform') canvases[canvases.length - 1] = mul(m, canvases[canvases.length - 2] || base);
          else if (m && parent === 'Path.RenderTransform' && path) path.m = m;
          else if (m && parent === 'Glyphs.RenderTransform' && glyph) glyph.m = m;
          else if (m && parent === 'PathGeometry.Transform') geomM = m;
          else if (m && parent === 'ImageBrush.Transform' && brush) brush.m = m;   // 【追加 0.1091】
          break;
        }
        case 'Path': {
          path = {
            fill: brushOf(a.Fill), stroke: brushOf(a.Stroke), thick: Number(a.StrokeThickness) || 1, dash: !!a.StrokeDashArray,
            figs: [], m: parseMat(a.RenderTransform) || (key(a.RenderTransform) ? mats.get(key(a.RenderTransform)) ?? null : null)
          };
          { const ib = imgBrushes.get(key(a.Fill)); if (ib) path.img = ib; }   // 【追加 0.1091】辞書の画像の塗り
          if (a.Opacity !== undefined && Number(a.Opacity) === 0) { path.fill = null; path.stroke = null; path.img = undefined; }
          try {
            // 【変更 0.825】同じ形 ({StaticResource}) を多数の Path が参照すると、形の数 × Path の数だけ図形を作った。ページの中で参照から作る形の数を
            // CAD_EXPAND_DOC_ENTITIES までにする
            if (key(a.Data)) {
              const g = geoms.get(key(a.Data)) || [];
              if (warn.refFigs + g.length > CAD_EXPAND_DOC_ENTITIES) { warn.capped = true; path.figs = []; }
              else { warn.refFigs += g.length; path.figs = g; }
            }
            else if (a.Data) path.figs = parseXpsData(a.Data);
          } catch (e) { ParseWarn.skip('XPS Path', e); }
          break;
        }
        case 'Glyphs': glyph = { a, m: parseMat(a.RenderTransform), fill: brushOf(a.Fill) }; break;
        case 'PathGeometry': {
          geomKey = a['x:Key'] || ''; geomFigs = []; geomM = parseMat(a.Transform);
          try { addFigures(a.Figures); } catch (e) { ParseWarn.skip('XPS PathGeometry', e); }
          break;
        }
        case 'PathFigure': {
          const s = nums(a.StartPoint);
          figure = { pts: [s[0] || 0, s[1] || 0], closed: a.IsClosed === 'true', noFill: a.IsFilled === 'false' || undefined };
          segX = figure.pts[0]; segY = figure.pts[1];
          if (geomFigs) geomFigs.push(figure);
          break;
        }
        case 'PolyLineSegment': if (figure) { const v = nums(a.Points); for (const x of v) figure.pts.push(x); if (v.length > 1) { segX = v[v.length - 2]; segY = v[v.length - 1]; } } break;   // 【変更 0.604】push(...v) は点が 20 万個で投げた (W2)
        case 'PolyBezierSegment': if (figure) {
          const v = nums(a.Points);
          for (let i = 0; i + 5 < v.length; i += 6) {
            const s = bezierSample([segX, segY, v[i], v[i + 1], v[i + 2], v[i + 3], v[i + 4], v[i + 5]]);
            figure.pts.push(...s.slice(2));
            segX = v[i + 4]; segY = v[i + 5];
          }
        } break;
        case 'PolyQuadraticBezierSegment': if (figure) {
          const v = nums(a.Points);
          for (let i = 0; i + 3 < v.length; i += 4) {
            const [qx, qy, ex, ey] = [v[i], v[i + 1], v[i + 2], v[i + 3]];
            const s = bezierSample([segX, segY, segX + 2 / 3 * (qx - segX), segY + 2 / 3 * (qy - segY), ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey), ex, ey]);
            figure.pts.push(...s.slice(2));
            segX = ex; segY = ey;
          }
        } break;
        case 'ArcSegment': if (figure) {
          const pt = nums(a.Point), sz = nums(a.Size);
          arcSample(segX, segY, sz[0], sz[1], Number(a.RotationAngle) || 0, a.IsLargeArc === 'true', a.SweepDirection === 'Clockwise', pt[0], pt[1], figure.pts);
          segX = pt[0]; segY = pt[1];
        } break;
      }
      if (!t.close) stack.push(t.name);
    }
    if (t.close) {
      if (t.open === false) stack.pop();
      switch (t.name) {
        case 'Canvas': canvases.pop(); break;
        case 'ResourceDictionary': inRes--; break;
        case 'PathFigure': figure = null; break;
        case 'PathGeometry': {
          const figs = geomFigs || [];
          if (geomM) { const m = geomM; for (const f of figs) for (let i = 0; i + 1 < f.pts.length; i += 2) { const x = f.pts[i], y = f.pts[i + 1]; f.pts[i] = m[0] * x + m[2] * y + m[4]; f.pts[i + 1] = m[1] * x + m[3] * y + m[5]; } }
          if (geomKey) geoms.set(geomKey, figs);
          else if (path) for (const f of figs) path.figs.push(f);   // 【変更 0.604】W2
          geomFigs = null; geomKey = ''; geomM = null;
          break;
        }
        case 'Path': flushPath(); break;
        case 'Glyphs': flushGlyph(); break;
      }
    }
  }
  void inRes;
  return page;
}

// DWFx (XPS の包み) を読む: 包みの関係を辿ってページの並びを決め、ページごとに drawFixedPage で図形にする
async function readDwfx(buffer: ArrayBuffer) {
  const ar = new Archive(buffer);
  const names = ar.names();
  const resolve = (from: string, target: string) => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = from.split('/').slice(0, -1);
    for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg); }
    return parts.join('/');
  };
  // 順番は FixedDocumentSequence → FixedDocument → PageContent。無ければ名前の順
  const pages: string[] = [];
  for (const seq of names.filter(n => n.endsWith('.fdseq'))) {
    for (const t of xmlTags(decodeXmlBytes(await ar.read(seq)))) {
      if (t.name !== 'DocumentReference' || !t.open || !t.attrs.Source) continue;
      const doc = resolve(seq, t.attrs.Source);
      if (!ar.has(doc)) continue;
      for (const u of xmlTags(decodeXmlBytes(await ar.read(doc)))) {
        if (u.name === 'PageContent' && u.open && u.attrs.Source) pages.push(resolve(doc, u.attrs.Source));
      }
    }
  }
  const found = pages.filter(p => ar.has(p));
  if (!found.length) found.push(...names.filter(n => n.endsWith('.fpage')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  if (!found.length) {
    if (names.some(n => n.endsWith('.w2d'))) return readPackage(buffer, 'x');
    throw new UserError('この DWFx には 2D の図面がありません。');
  }
  const shared = new Builder(), layouts: PaperLayout[] = [], warn = { images: 0, glyphsNoText: 0, refFigs: 0, capped: false };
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
export class DwfReader {
  /** 先頭のバイトで見分ける。拡張子は当てにしない */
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
