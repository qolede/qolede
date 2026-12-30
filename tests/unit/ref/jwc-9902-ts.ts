// 【追加 0.9941】0.9902 の src/cad-engine/jwc.ts を凍結したもの (文字の形は 0.9851 の JWW の読み手の applySpecial・applyTextPitch)。wasm-kernels-9901.test.ts が新しい版と比べる。
// =================================================================================================
// 【追加 0.1481】DOS 版 Jw_cad の図面 (JWC、先頭 "jw_cad(c)data") の読み取り。
//   0.190〜0.1480 は同梱の ezjww (MIT、Rust → WASM) で DXF の文字列に直し、それを DxfReader で読んでいた。
//   0.1481 から、ezjww 0.7.14 の JWC の部分 (crates/ezjww-core/src/jwc/ の header・layout・reader・parser・normalize、
//   docs/JWC_FORMAT.md) をこの TypeScript に移し、DXF を通さずに JWW と同じ図形 (線の色・線種・太さ・レイヤ名) に直す。
//   ezjww は試験の答え合わせに使う (tests/unit/jwc-1481.test.ts。図形の数・座標・文字を比べる)。
//   ezjww: Copyright (c) k-tanaka and contributors、MIT License (https://github.com/monozukuri-ai/ezjww)。
//
// 作り (JWC_FORMAT.md):
//   ・先頭 40 バイトの署名。22 バイト目が 'f' なら見出し 2,421 バイト (グループの縮尺が f32 × 16)、'.' なら 2,389 バイト (u16 × 16)。
//   ・見出しの 200・400・600 バイト目から 199 バイトずつの CSV (図形の数・用紙・書込みレイヤ、設定、文字列の置き場の番地)。
//     800 から仮点の X (f32 × 101)、1204 から Y、1608 からレイヤ (1 バイト × 101)。1709 から文字の大きさの表 (色・幅・高さ・間隔 × 11)。
//     1797 からグループの縮尺、続いて編集の状態 272 バイト・表示の状態 272 バイト・書込みレイヤ 16 バイト。
//   ・見出しのあとに 線 22 バイト × n、円・円弧 32 バイト × n、文字 24 バイト × n、文字列の置き場、点 12 バイト × n、名前 2,304 バイト
//     (レイヤ名 8 バイト × 256、グループ名 16 バイト × 16)。ここでちょうどファイルが終わる。
//   ・座標は用紙の幅を 518 (CSV の 30 番目。678 のことも) とする単位。用紙の mm で、用紙の真ん中を原点にする (ezjww の paper_millimeters)。
//
// ezjww と変えた所 (JWW と同じ描き方にするため):
//   ・線色は JWW と同じ (印刷向けの色と、⚙ で切り替える Jw_cad の画面の色)。ezjww は DXF の色番号 132・18・92… に置き換えていた。
//   ・線種 4〜9 は JWW の既定の形 (ezjww も仮の形)。2・3 は ezjww が Jw_cad の DXF 出力で確かめた形 (1.25 mm・2.5 mm の破線)。
//   ・仮点は描かない (Jw_cad は印刷しない。JWW の仮点と同じ)。ezjww は DXF の点にしていた。
//   ・書込みレイヤは非表示でも描く (JWW と同じ。Jw_cad は書込みレイヤを隠せない)。
//   ・改行 (CR LF) を含む文字は行ごとに分けて描く。ezjww は DXF の TEXT に \P と書き、DxfReader は改行しなかった。
//     行の間隔は記録に無いので、字の高さの 1.5 倍にした (見本に改行のある文字が無く、確かめていない)。
//
// 【変更 0.1600】見出しと記録の読み取り (作りの確かめ・断る理由) は rust/kernels (WebAssembly) の jwc_read で行う (作者の方針「速さが
//   同程度なら WebAssembly」)。0.1599 までの TypeScript をそのまま写し、結果・断る理由とその順は同じ (試験 tests/unit/wasm-kernels-1600.test.ts が
//   tests/unit/ref/jwc-ts.ts と比べる)。文字 (CP932) の読み・用紙の mm に直す所・図面にする所はこれまでどおり TypeScript。
// =================================================================================================
import { FormatError, UserError } from '../../../src/common/errors';
import { JWC_RECORDS, JWC_TEXT_BYTES, JWC_TEXT_POOL_BYTES } from '../../../src/common/limits';
import { takeResult, withKernels } from '../../../src/common/wasm/kernels';
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHeader, CadLayer, CadLine, CadPoint, CadText, EntityProperties, PaperLayout, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import { JwwReader } from './jww-9851-ts';
import { SJIS_WHATWG } from './sjis-whatwg';   // 【試験用】

const FAMILY = 'jw_cad(c)data';

/** 署名の 22 バイト目で決まる見出しの作り (ezjww の JwcHeaderProfile) */
export type JwcProfile = 'fixed2421_csv32_v1' | 'fixed2389_u16scale_v1' | 'jwk_sym_v1';   // 【変更 0.4521】jwk_sym_v1 = DOS 版の図形のファイル (JWK、jwk.ts)
export interface JwcLayerState { editable: boolean; visible: boolean; protected: boolean }
interface JwcGroup { state: JwcLayerState; scale: number; writeLayer: number; name: string; layers: Array<{ state: JwcLayerState; name: string }> }
interface JwcPreset { color: number; width: number; height: number; spacing: number }   // 幅・高さ・間隔は 0.1 mm
export interface JwcHeader {
  profile: JwcProfile;
  headerSize: number;
  counts: { lines: number; arcs: number; texts: number; points: number; temps: number };
  paper: number;          // 用紙のコード (0〜4 = A0〜A4、8〜11 = 2A〜5A、12〜14 = 10m・50m・100m)
  extent: number;         // 用紙の幅の座標の単位 (普通は 518)
  writeGroup: number;
  writeLayer: number;
  groups: JwcGroup[];
  presets: JwcPreset[];   // 0 は自由な大きさ (文字ごとの大きさを持たない)
  temps: Array<{ index: number; x: number; y: number; group: number; layer: number }>;
  linesAt: number; arcsAt: number; textsAt: number; poolAt: number; poolLength: number; pointsAt: number; namesAt: number;
  referenceBase: number;  // 文字の番地を置き場の中の位置にするとき引く値 (置き場の先頭の far ポインタか 0)
}
interface Layer { group: number; layer: number }
interface Stroke extends Layer { style: number; color: number; flags: number }
/** 読み取った記録 (座標はファイルの単位のまま。ezjww の JwcEntityData) */
export type JwcRecord =
  | { kind: 'temp'; x: number; y: number; layer: Layer }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: Stroke }
  | { kind: 'arc'; cx: number; cy: number; r: number; flatness: number; start: number; end: number; tilt: number; full: boolean; stroke: Stroke }
  | { kind: 'text'; x1: number; y1: number; x2: number; y2: number; layer: Layer; preset: number; content: string; bytes: number }
  | { kind: 'point'; x: number; y: number; layer: Layer; color: number; flags: number }
  | { kind: 'skip'; at: number; color: number };   // 【追加 0.6211】線色が 1〜9 の外で飛ばした記録 (at = 線色のバイトの位置)
/** 用紙の mm に直した図形 (ezjww の normalize_jwc_document の paper_millimeters と同じ値。角度は度) */
export type JwcShape =
  | { kind: 'line' | 'point' | 'temp' | 'text' | 'arc'; group: number; layer: number; color: number; style: number } & (
    | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
    | { kind: 'point' | 'temp'; x: number; y: number }
    | { kind: 'arc'; cx: number; cy: number; r: number; flatness: number; start: number; sweep: number; tilt: number; full: boolean }
    | { kind: 'text'; x1: number; y1: number; x2: number; y2: number; sizeX: number; sizeY: number; spacing: number; angle: number; content: string });

// 対応していない作りのときの知らせ (欄の名前・位置・理由)
const unsupported = (at: number, field: string, why: string) => new UserError('対応していない作りの JWC です (' + field + '、' + at + ' バイト目: ' + why + ')');
const sjis = SJIS_WHATWG;   // 【試験用】ブラウザと同じ字 (Node の TextDecoder は表に無い組・0x80 などが違う。部品の jsutil.rs は WHATWG)
const PROFILES: JwcProfile[] = ['fixed2421_csv32_v1', 'fixed2389_u16scale_v1'];

/** 部品 (rust/kernels/src/cad/jww/jwc.rs の jwc_read) で読む。stage 0 = 見出しだけ、1 = 見出しと記録。読めなければ UserError・FormatError */
function readKernel(u8: Uint8Array, stage: 0 | 1): { h: JwcHeader; v: Float64Array; at: number } {
  const [st, r] = withKernels((k, put) => {
    const d = put(u8);
    const s = k.jwc_read(d.ptr, d.len, stage, JWC_TEXT_POOL_BYTES, JWC_RECORDS, JWC_TEXT_BYTES);
    return [s, takeResult(k)] as const;
  });
  if (st !== 0) { const msg = new TextDecoder().decode(r); throw st === 1 ? new UserError(msg) : new FormatError(msg); }
  const v = new Float64Array(r.buffer, r.byteOffset, r.byteLength / 8);   // takeResult の写しは 0 から始まる (8 の倍数の境界)
  let at = 0;
  const next = () => v[at++];
  const name = () => { const a = next(), n = next(); return sjis.decode(u8.subarray(a, a + n)); };
  const state = (): JwcLayerState => ({ editable: next() !== 0, visible: next() !== 0, protected: next() !== 0 });
  const profile = PROFILES[next()], headerSize = next();
  const counts = { lines: next(), arcs: next(), texts: next(), points: next(), temps: next() };
  const paper = next(), extent = next(), writeGroup = next(), writeLayer = next();
  const linesAt = next(), arcsAt = next(), textsAt = next(), poolAt = next(), poolLength = next(), pointsAt = next(), namesAt = next(), referenceBase = next();
  const groups: JwcGroup[] = [];
  for (let g = 0; g < 16; g++) {
    const gs = state(), scale = next(), wl = next(), gname = name();
    const layers = [];
    for (let l = 0; l < 16; l++) { const s = state(); layers.push({ state: s, name: name() }); }
    groups.push({ state: gs, scale, writeLayer: wl, name: gname, layers });
  }
  const presets: JwcPreset[] = [];
  for (let i = 0; i < 11; i++) presets.push({ color: next(), width: next(), height: next(), spacing: next() });
  const temps = [];
  for (let i = 0; i < counts.temps; i++) temps.push({ index: next(), x: next(), y: next(), group: next(), layer: next() });
  const h: JwcHeader = {
    profile, headerSize, counts, paper, extent, writeGroup, writeLayer, groups, presets, temps,
    linesAt, arcsAt, textsAt, poolAt, poolLength, pointsAt, namesAt, referenceBase
  };
  return { h, v, at };
}

/**
 * 【追加 0.6211】線色が 1〜9 の外の記録は、1 つ 2 つなら壊れた記録として飛ばす (作者の見本: 座標もでたらめな記録が 1 つだけあった)。
 *   多いときは作りの違う JWC なので、0.6171 までどおり読めないことにする (最初のものの位置で)
 */
export function checkSkips(out: { kind: string; at?: number; color?: number }[]) {
  const bad = out.filter(r => r.kind === 'skip');
  if (bad.length > Math.max(8, (out.length - bad.length) / 100)) throw unsupported(bad[0].at!, 'entity.pen_color', '知らない線色の番号 ' + bad[0].color);
}

export const JwcReader = {
  /** 先頭が "jw_cad(c)data" か (読める作りかどうかは問わない) */
  isJwc(u8: Uint8Array) {
    if (u8.length < FAMILY.length) return false;
    for (let i = 0; i < FAMILY.length; i++) if (u8[i] !== FAMILY.charCodeAt(i)) return false;
    return true;
  },
  // -------------------------------------------------------------------------------------------------
  /** 見出しと、図形の記録の並び (ezjww の parse_jwc_header と validate_layout)。作りが合わなければ例外 */
  readHeader(u8: Uint8Array): JwcHeader {
    return readKernel(u8, 0).h;
  },
  // -------------------------------------------------------------------------------------------------
  /** 図形の記録 (ezjww の parse_jwc_document)。並びは 仮点・線・円弧・文字・点 (ファイルの中の順)。h は同じ u8 の readHeader */
  readRecords(u8: Uint8Array, _h: JwcHeader): JwcRecord[] {
    const k = readKernel(u8, 1), h = k.h, v = k.v;
    let at = k.at;   // 見出しのあとから記録
    const next = () => v[at++];
    const out: JwcRecord[] = [];
    const stroke = (): Stroke => ({ style: next(), color: next(), group: next(), layer: next(), flags: next() });
    for (const t of h.temps) out.push({ kind: 'temp', x: t.x, y: t.y, layer: { group: t.group, layer: t.layer } });
    while (at < v.length) {
      const kind = next();
      if (kind === 1) { const x1 = next(), y1 = next(), x2 = next(), y2 = next(); out.push({ kind: 'line', x1, y1, x2, y2, stroke: stroke() }); }
      else if (kind === 2) {
        const cx = next(), cy = next(), r = next(), flatness = next(), start = next(), end = next(), tilt = next(), full = next() !== 0;
        out.push({ kind: 'arc', cx, cy, r, flatness, start, end, tilt, full, stroke: stroke() });
      } else if (kind === 3) {
        const x1 = next(), y1 = next(), x2 = next(), y2 = next(), group = next(), layer = next(), preset = next(), sAt = next(), n = next();
        out.push({ kind: 'text', x1, y1, x2, y2, layer: { group, layer }, preset, content: sjis.decode(u8.subarray(sAt, sAt + n)), bytes: n });
      } else if (kind === 5) {
        const sAt = next(), color = next();
        out.push({ kind: 'skip', at: sAt, color });
      } else {
        const x = next(), y = next(), group = next(), layer = next(), color = next(), flags = next();
        out.push({ kind: 'point', x, y, layer: { group, layer }, color, flags });
      }
    }
    checkSkips(out);
    return out;
  },
  // -------------------------------------------------------------------------------------------------
  /** 用紙の mm に直す (ezjww の normalize_jwc_document の paper_millimeters。空の文字は除く) */
  normalize(h: JwcHeader, records: JwcRecord[]): JwcShape[] {
    const extent = h.extent;
    if (!(Number.isFinite(extent) && extent > 0)) throw unsupported(200, 'header.coordinate_extent', '用紙の幅の単位が正でない');
    const sheet = JwwReader.paperSize(h.paper) || PAPER_LARGE[h.paper];
    const W = sheet.w, H = sheet.h, k = W / extent;
    // 図の座標を用紙の中心を原点にした位置にする
    const px = (x: number) => x * k - W / 2, py = (y: number) => y * k - H / 2;
    const out: JwcShape[] = [];
    for (const r of records) {
      if (r.kind === 'skip') { ParseWarn.skip('JWC ' + r.at + ' バイト目', new Error('線色の番号が ' + r.color + ' の壊れた記録を描かない')); continue; }   // 【追加 0.6211】
      if (r.kind === 'line') {
        out.push({ kind: 'line', group: r.stroke.group, layer: r.stroke.layer, color: r.stroke.color, style: jwcStyle(r.stroke.style), x1: px(r.x1), y1: py(r.y1), x2: px(r.x2), y2: py(r.y2) });
      } else if (r.kind === 'arc') {
        out.push(JwcReader.arcShape(r, px, py, k));
      } else if (r.kind === 'point' || r.kind === 'temp') {
        out.push({ kind: r.kind, group: r.layer.group, layer: r.layer.layer, color: r.kind === 'point' ? r.color : 2, style: 1, x: px(r.x), y: py(r.y) });
      } else {
        if (r.bytes === 0) continue;   // 空の文字 (長さ 0 の基線) は何も描かない
        const p = h.presets[r.preset];
        let sizeX: number, sizeY: number, spacing: number;
        const x1 = px(r.x1), y1 = py(r.y1), x2 = px(r.x2), y2 = py(r.y2);
        if (r.preset === 0) {
          // 自由な大きさ: 文字ごとの大きさは無い。基線は字の幅の合計 (半角は全角の半分) なので、幅は 基線の長さ × 2 ÷ バイト数。
          // 高さは表の 0 番の縦横の比、無ければ幅と同じ。間隔は 0
          // 【変更 0.6211】長さ 0 の基線 (0.6211 から読む) は幅が出ないので、大きさが 0 の表と同じ 2.0 mm にする
          const w = 2 * Math.hypot(x2 - x1, y2 - y1) / r.bytes || 2;
          sizeX = w; sizeY = w * (p.width && p.height ? p.height / p.width : 1); spacing = 0;
        } else {
          // 大きさが 0 の表は 2.0 mm にする (ezjww と同じ)
          const ok = p.width !== 0 && p.height !== 0;
          sizeX = (ok ? p.width : 20) / 10; sizeY = (ok ? p.height : 20) / 10; spacing = p.spacing / 10;
        }
        out.push({ kind: 'text', group: r.layer.group, layer: r.layer.layer, color: p.color, style: 1, x1, y1, x2, y2, sizeX, sizeY, spacing, angle: Math.atan2(r.y2 - r.y1, r.x2 - r.x1) * 180 / Math.PI, content: r.content });
      }
    }
    return out;
  },
  // -------------------------------------------------------------------------------------------------
  /**
   * 円・円弧の記録を描く形にする。px・py は座標の直し方、k は長さの倍率。
   * 【変更 0.4521】normalize の中から出した (DOS 版の図形のファイル JWK、jwk.ts も同じ記録の形なので使う)
   */
  arcShape(r: Extract<JwcRecord, { kind: 'arc' }>, px: (x: number) => number, py: (y: number) => number, k: number): JwcShape {
    // 扁平率が 1 を超えるなら、記録の半径は短い方の軸。90° 回した枠で長い軸を半径にする (同じ楕円。角度は -90°)
    let { r: rad, flatness, start, end, tilt } = r;
    // 角度を 0〜360 度に
    const m360 = (v: number) => ((v % 360) + 360) % 360;
    if (flatness > 1) { rad *= flatness; flatness = 1 / flatness; start = m360(start - 90); end = m360(end - 90); tilt = m360(tilt + 90); }
    // 始まり・終わりの角度は傾けた枠の中で測る。円弧は傾きを始まりに足して傾き 0 にする (ezjww が実物の端点のつながりで確かめた)
    let s = start, t = tilt;
    if (flatness === 1) { s = m360(start + tilt); t = 0; }
    return { kind: 'arc', group: r.stroke.group, layer: r.stroke.layer, color: r.stroke.color, style: jwcStyle(r.stroke.style), cx: px(r.cx), cy: py(r.cy), r: rad * k, flatness, start: s, sweep: r.full ? 360 : m360(end - start), tilt: t, full: r.full };
  },
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.4521】線の記録の線種のバイトを描く線種の番号にする (jwcStyle。JWK も同じ) */
  style(b: number) { return jwcStyle(b); },
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4301】拡張子が jww・jws のファイルを図面にする。中身が DOS 版の JWC (先頭 jw_cad(c)data) なら JWC として読み、
   * それ以外は JwwReader (JWW・JWS) に渡す。拡張子が .jww で中身が JWC のファイルがある (soul の jww-reader の実装メモ 6)
   */
  async parseJww(buffer: ArrayBuffer, fileName: string | null = null): Promise<CadDocument> {
    const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, FAMILY.length));
    return JwcReader.isJwc(head) ? JwcReader.parse(buffer, fileName) : JwwReader.parse(buffer, fileName);
  },
  // -------------------------------------------------------------------------------------------------
  /** JWC を図面にする。中身が JWW (先頭 JwwData.) なら JWW として読む (拡張子が jwc の JWW) */
  async parse(buffer: ArrayBuffer, fileName: string | null = null): Promise<CadDocument> {
    const u8 = new Uint8Array(buffer);
    if (u8.length >= 8 && String.fromCharCode(...u8.subarray(0, 8)) === 'JwwData.') return JwwReader.parse(buffer, fileName);
    const h = JwcReader.readHeader(u8);
    const shapes = JwcReader.normalize(h, JwcReader.readRecords(u8, h));
    return JwcReader.toDocument(h, shapes);
  },
  // -------------------------------------------------------------------------------------------------
  /** JWW と同じ図形・レイヤ・線種にする (jww.ts の readCDataBase・parseCDataMoji・enkoOutline と同じ描き方) */
  toDocument(h: JwcHeader, shapes: JwcShape[]): CadDocument {
    const keys = JwwReader.layerKeys(h.groups.flatMap(g => g.layers.map(l => l.name)), h.groups.map(g => g.name));
    const key = (g: number, l: number) => keys[g * 16 + l];
    // 線種 2・3 は ezjww が Jw_cad の DXF 出力で確かめた形 (用紙の mm)。4〜9 は JWW の既定の形
    const lineTypes: Record<number, number[]> = { 2: [1.25, -1.25], 3: [2.5, -2.5] };
    const props = (s: JwcShape, withType: boolean) => {
      const p = EntityProperties.of(key(s.group, s.layer), CadColor.fromHex(JwwReader.JWW_PRINT_COLORS[s.color] || '#000000', CadColor.RGB),
        withType ? JwwReader.lineTypeName(s.style, lineTypes) : '', JwwReader.JWW_PEN_MM[s.color] || 0.18);
      const screen = JwwReader.JWW_SCREEN_COLORS[s.color];
      if (screen && screen !== JwwReader.JWW_PRINT_COLORS[s.color]) p.jwwScreenColor = CadColor.fromHex(screen, CadColor.RGB);
      p.penAttr = s.style;
      p.penNumber = s.color;
      return p;
    };
    const entities: CadEntity[] = [];
    for (const s of shapes) {
      if (s.kind === 'line') entities.push(new CadLine(new Point2D(s.x1, s.y1), new Point2D(s.x2, s.y2), props(s, true)));
      else if (s.kind === 'point') entities.push(new CadPoint(new Point2D(s.x, s.y), props(s, false)));
      else if (s.kind === 'arc') {
        const d = Math.PI / 180;
        entities.push(JwwReader.enkoOutline(s.cx, s.cy, s.r, s.start * d, s.sweep * d, s.tilt * d, s.flatness, s.full, props(s, true)));
      } else if (s.kind === 'text') {
        const lines = s.content.split(/\r\n|\r|\n/);
        const rad = s.angle * Math.PI / 180, pitch = s.sizeY * 1.5;
        lines.forEach((line, i) => {
          if (!line) return;
          const p = props(s, false);
          const x = s.x1 + Math.sin(rad) * pitch * i, y = s.y1 - Math.cos(rad) * pitch * i;   // 2 行目からは基線の下へ
          const t = Object.assign(new CadText(new Point2D(x, y), s.sizeY, line, s.angle, 1.0, '', 0, 0, new Point2D(x, y), p), { literal: true });
          t.jwwCell = true;   // 【追加 0.3403】始点は字の枠の下の端 (JWW と同じ)
          if (lines.length === 1) JwwReader.applySpecial(t);   // 【追加 0.3401】特殊文字 (JWW と同じ。Jw_cad 10 で JWC に保存した図面にもある)
          JwwReader.applyTextPitch(t, s.sizeX, s.sizeY, s.spacing, lines.length === 1 ? Math.hypot(s.x2 - s.x1, s.y2 - s.y1) : 0);
          entities.push(t);
        });
      }
      // 仮点 (temp) は描かない
    }
    // 【追加 0.3402】画像を置く文字「^@BM…」は、JWW と同じく画像の範囲の枠に替える (JWC は画像の中身を持たないので枠だけ)。
    //   0.3401 までは書いたままの文字で描いていた (作者の見本 shadow.jwc に 2 つ)
    const rasters = JwwReader.placeImages(entities, {}, []);
    // レイヤ: グループかレイヤが非表示なら隠す。書込みレイヤは隠さない (JWW と同じ)
    const layers: Record<string, CadLayer> = { "0": CadLayer.defaultLayer() };
    const dispOnly: string[] = [];   // 【追加 0.3402】表示のみ (表示するが編集しない) のグループ・レイヤ
    for (const e of entities) {
      const ln = e._props.layerName;
      if (layers[ln]) continue;
      const at = keys.indexOf(ln), g = at >> 4, l = at & 15;
      const isWrite = g === h.writeGroup && l === h.writeLayer;
      const shown = isWrite || (h.groups[g].state.visible && h.groups[g].layers[l].state.visible);
      layers[ln] = new CadLayer(ln, CadColor.byIndex(7), shown, true);
      if (shown && !isWrite && !(h.groups[g].state.editable && h.groups[g].layers[l].state.editable)) dispOnly.push(ln);
    }
    // 用紙: 座標は用紙の真ん中が原点なので、用紙 1 枚の枠がそのまま決まる。10m・50m・100m は用紙に並べない (JWW と同じ)
    const sheet = JwwReader.paperSize(h.paper);
    let model = entities, paperLayouts: PaperLayout[] = [];
    if (sheet && entities.length) {
      const fb = new Bounds2D(-sheet.w / 2, -sheet.h / 2, sheet.w / 2, sheet.h / 2);
      paperLayouts = [new PaperLayout(entities, fb, fb, [], sheet.w, sheet.h, 0)];
      model = [];
    }
    const header = new CadHeader({ "$JWCPROFILE": h.profile, "$PAPERSIZE": String(h.paper) });
    const doc = new CadDocument(header, layers, {}, model, paperLayouts, JwwReader.jwwLineTypes(lineTypes));
    const used = new Set<number>();
    for (const s of shapes) if (s.kind !== 'temp') used.add(s.group);
    doc._jww = {
      paper: sheet ? sheet.name : (PAPER_LARGE[h.paper]?.name || ''),
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: h.groups[g].name.trim(), scale: h.groups[g].scale }))
    };
    // 【追加 0.3402】表示のみレイヤは Jw_cad の画面の色でグレーに描く (JWC の見出しに印刷のグレー出力の設定は無いので、印刷向けの色ではそのまま)
    if (dispOnly.length) doc._jww.dispOnly = { layers: dispOnly, screenGray: JwwReader.JWW_SCREEN_COLORS[9], printGray: '#c0c0c0', gray: false, noPrint: false };
    if (rasters.length) doc._sxfRasters = rasters;
    return doc;
  }
};
/**
 * 【ezjww と違う所】記録の線種のバイトを、描く線種の番号 (JWW と同じ番号) にする。
 *   1〜9 はそのまま。11〜15 (ランダム線 1〜5) は形の設定が JWC に無いので実線 (11〜15 のまま返し、JwwReader.lineTypeName が実線にする)。
 *   16〜19 は JWW の倍長線種 6〜9 (curve.jwc が 16〜18 を 11〜15 に続けて使っている)。ezjww は 16〜19 を「属性 0x10 + 線種 0〜3」と読む。
 *   ほかは ezjww と同じく下位 4 ビット (0 は実線)
 */
function jwcStyle(b: number) {
  if (b >= 1 && b <= 9) return b;
  if (b >= 11 && b <= 19) return b;
  return (b & 0x0F) || 1;
}
/** 用紙のコード 12〜14 (Jw_cad の用紙の表。用紙に並べない大きさ) */
const PAPER_LARGE: Record<number, { w: number; h: number; name: string }> = {
  12: { w: 10000, h: 7071, name: '10m' }, 13: { w: 50000, h: 35355, name: '50m' }, 14: { w: 100000, h: 70711, name: '100m' }
};
