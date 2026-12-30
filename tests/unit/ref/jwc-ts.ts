// =================================================================================================
// 【凍結 0.1600】0.1481〜0.1599 の TypeScript の JWC の読み取り。tests/unit/wasm-kernels-1600.test.ts が rust/kernels/src/jwc.rs と比べる答え。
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
// =================================================================================================
import { FormatError, UserError } from '../../../src/common/errors';
import { JWC_RECORDS, JWC_TEXT_BYTES, JWC_TEXT_POOL_BYTES } from '../../../src/common/limits';
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHeader, CadLayer, CadLine, CadPoint, CadText, EntityProperties, PaperLayout, Point2D } from '../../../src/cad-engine/common/model';
import { JwwReader } from '../../../src/cad-engine/jww/reader';
import { checkSkips } from './jwc-9902-ts';   // 【追加 0.6211】【変更 0.9942】本体の jwc.ts から消したので控えから
import { SJIS_WHATWG } from './sjis-whatwg';   // 【試験用】

const FAMILY = 'jw_cad(c)data';
const FIXED_SIGNATURE = 'jw_cad(c)data.......a.f.m...............';
const VARIANT_AT = 22, VARIANT2_AT = 24;
const NAMES_SIZE = 2304;
const SCALES_AT = 1797, PRESETS_AT = 1709;

/** 署名の 22 バイト目で決まる見出しの作り (ezjww の JwcHeaderProfile) */
export type JwcProfile = 'fixed2421_csv32_v1' | 'fixed2389_u16scale_v1';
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
  | { kind: 'point'; x: number; y: number; layer: Layer; color: number; flags: number };
/** 用紙の mm に直した図形 (ezjww の normalize_jwc_document の paper_millimeters と同じ値。角度は度) */
export type JwcShape =
  | { kind: 'line' | 'point' | 'temp' | 'text' | 'arc'; group: number; layer: number; color: number; style: number } & (
    | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
    | { kind: 'point' | 'temp'; x: number; y: number }
    | { kind: 'arc'; cx: number; cy: number; r: number; flatness: number; start: number; sweep: number; tilt: number; full: boolean }
    | { kind: 'text'; x1: number; y1: number; x2: number; y2: number; sizeX: number; sizeY: number; spacing: number; angle: number; content: string });

// ---- 読み誤りの知らせ (ezjww の JwcError と同じ分け方: 作りが違う = 対応していない、値が壊れている = 壊れている) ----
const unsupported = (at: number, field: string, why: string) => new UserError('対応していない作りの JWC です (' + field + '、' + at + ' バイト目: ' + why + ')');
const invalid = (at: number, field: string, why: string) => new FormatError('JWC の記録が壊れています (' + field + '、' + at + ' バイト目: ' + why + ')');
const eof = (at: number, field: string) => new FormatError('JWC が途中で終わっています (' + field + '、' + at + ' バイト目)');

class Bytes {
  view: DataView;
  constructor(readonly u8: Uint8Array) { this.view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
  need(at: number, n: number, field: string) { if (at < 0 || at + n > this.u8.length) throw eof(at, field); }
  u8at(at: number, field: string) { this.need(at, 1, field); return this.u8[at]; }
  u16(at: number, field: string) { this.need(at, 2, field); return this.view.getUint16(at, true); }
  u32(at: number, field: string) { this.need(at, 4, field); return this.view.getUint32(at, true); }
  f32(at: number, field: string) {
    this.need(at, 4, field);
    const v = this.view.getFloat32(at, true);
    if (!isFinite(v)) throw invalid(at, field, '数が有限でない');
    return v;
  }
  /** CP932 (WHATWG の Shift_JIS。ezjww の encoding_rs と同じ表) で読む。BOM のようなバイトでも文字コードを変えない */
  cp932(at: number, n: number, field: string) { this.need(at, n, field); return sjis.decode(this.u8.subarray(at, at + n)); }
  /** 決まった幅の名前。NUL があればそこまで、無ければ幅いっぱい (NUL のあとは DOS の初期化していないメモリ) */
  name(at: number, width: number, field: string) {
    this.need(at, width, field);
    const raw = this.u8.subarray(at, at + width);
    const n = raw.indexOf(0);
    return this.cp932(at, n < 0 ? width : n, field);
  }
}
const sjis = SJIS_WHATWG;   // 【変更 0.9942】【試験用】ブラウザと同じ字 (比べる相手の jwc-9902-ts.ts と同じ)

/** CSV の 1 つの欄 (前後の空白を除いた文字と、ファイルの中の位置) */
interface Field { text: string; at: number }
const RUST_FLOAT = /^[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|inf|infinity|nan)$/i;
function fieldInt(f: Field, name: string) {
  if (!/^\d+$/.test(f.text)) throw invalid(f.at, name, '0 以上の整数でない');
  const v = Number(f.text);
  if (v > 0xFFFFFFFF) throw unsupported(f.at, name, '整数が大きすぎる');
  return v;
}
function fieldNum(f: Field, name: string) {
  if (!RUST_FLOAT.test(f.text)) throw invalid(f.at, name, '数でない');
  const v = Number(f.text.replace(/^([+-]?)inf(inity)?$/i, '$1Infinity'));
  if (!isFinite(v)) throw invalid(f.at, name, '数が有限でない');
  return v;
}
/** 見出しの 199 バイトの CSV。NUL (無ければ区画の終わり) までが中身で、そのあとは NUL か空白だけ。中身は表示できる ASCII だけ */
function csv(b: Bytes, start: number, min: number): Field[] {
  b.need(start, 199, 'header.csv');
  const data = b.u8.subarray(start, start + 199);
  let end = data.indexOf(0);
  if (end < 0) end = data.length;
  for (let i = end; i < data.length; i++) if (data[i] !== 0 && data[i] !== 0x20) throw unsupported(start + i, 'header.csv', 'CSV の後ろの埋め方が違う');
  for (let i = 0; i < end; i++) if (data[i] < 0x20 || data[i] > 0x7E) throw invalid(start + i, 'header.csv', 'CSV に表示できない文字がある');
  const text = String.fromCharCode(...data.subarray(0, end));
  const out: Field[] = [];
  let at = start;
  for (const raw of text.split(',')) {
    const lead = raw.length - raw.trimStart().length;
    out.push({ text: raw.trim(), at: at + lead });
    at += raw.length + 1;
  }
  if (out.length < min) throw unsupported(start, 'header.csv', '欄が ' + min + ' より少ない (' + out.length + ')');
  return out;
}
/** 文字列の置き場の番地 "SSSS:OOOO" (DOS の far ポインタ。16 進。区切りの前は 5 桁まで、後ろは 4 桁まで) を segment × 65536 + offset に */
function farPointer(f: Field, name: string) {
  const m = /^([0-9A-Fa-f]{1,5}):([0-9A-Fa-f]{1,4})$/.exec(f.text);
  if (!m) throw unsupported(f.at, name, '置き場の番地の書き方が違う');
  return parseInt(m[1], 16) * 65536 + parseInt(m[2], 16);
}
function layerState(b: Bytes, profile: JwcProfile, index: number): JwcLayerState {
  const editAt = SCALES_AT + (profile === 'fixed2389_u16scale_v1' ? 32 : 64) + index;
  const edit = b.u8at(editAt, 'layer.edit'), visible = b.u8at(editAt + 272, 'layer.visible');
  return { editable: (edit & 1) !== 0, visible: (visible & 1) !== 0, protected: (edit & 2) !== 0 };
}
function signatureProfile(b: Bytes): JwcProfile {
  b.need(0, FIXED_SIGNATURE.length, 'signature');
  for (let i = 0; i < FIXED_SIGNATURE.length; i++) {
    if (i !== VARIANT_AT && i !== VARIANT2_AT && b.u8[i] !== FIXED_SIGNATURE.charCodeAt(i)) throw unsupported(i, 'signature', '知らない署名');
  }
  const v = String.fromCharCode(b.u8[VARIANT_AT]), v2 = String.fromCharCode(b.u8[VARIANT2_AT]);
  if (v === 'f' && v2 === 'm') return 'fixed2421_csv32_v1';
  if (v === '.' && (v2 === 'm' || v2 === 'f')) return 'fixed2389_u16scale_v1';
  throw unsupported(v === 'f' || v === '.' ? VARIANT2_AT : VARIANT_AT, 'signature', '知らない署名');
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
    const b = new Bytes(u8);
    for (let i = 0; i < Math.min(u8.length, FAMILY.length); i++) {
      if (u8[i] !== FAMILY.charCodeAt(i)) throw new FormatError('DOS 版 Jw_cad の JWC 形式として見分けられませんでした (先頭が "jw_cad(c)data" ではありません)。');
    }
    const profile = signatureProfile(b);
    const u16Scales = profile === 'fixed2389_u16scale_v1';
    const headerSize = u16Scales ? 2389 : 2421;
    b.need(0, headerSize, 'header');
    const fields = csv(b, 200, 12);
    csv(b, 400, 0);   // 設定 (使わない。作りだけ確かめる)
    const storage = csv(b, 600, 2);
    const poolStartFull = farPointer(storage[0], 'header.string_pool_start');
    const poolEndFull = farPointer(storage[1], 'header.string_pool_end');
    const poolLength = poolEndFull - poolStartFull;
    if (poolLength < 0) throw unsupported(storage[1].at, 'header.string_pool_end', '置き場の終わりが始まりより前');
    if (poolLength > JWC_TEXT_POOL_BYTES) throw unsupported(storage[1].at, 'header.string_pool_end', '文字列の置き場が大きすぎる');
    const poolStart = poolStartFull % 0x100000000;   // 文字の番地は 32 ビットなので、番地の下の 32 ビットを繰り返す
    const c: number[] = [];
    let total = 0;
    for (let i = 0; i < 5; i++) {
      c.push(fieldInt(fields[i], 'header.entity_count'));
      total += c[i];
      if (total > JWC_RECORDS) throw unsupported(fields[i].at, 'header.entity_count', '図形の数が多すぎる');
    }
    if (c[4] > 100) throw unsupported(fields[4].at, 'header.temporary_points', '仮点が 100 を超える');
    const counts = { lines: c[0], arcs: c[1], texts: c[2], points: c[3], temps: c[4] };
    const paper = fieldInt(fields[11], 'header.paper');
    if (!((paper >= 0 && paper <= 4) || (paper >= 8 && paper <= 14))) throw unsupported(fields[11].at, 'header.paper', '知らない用紙のコード');
    const extent = fields.length > 30 ? fieldNum(fields[30], 'header.coordinate_extent') : 518;
    const write = fieldInt(fields[10], 'header.write_selection');
    if (write > 255) throw unsupported(fields[10].at, 'header.write_selection', '書込みレイヤの値が大きすぎる');
    // 記録の並び (ezjww の validate_layout)。名前の区画でちょうどファイルが終わる
    let at = headerSize;
    const linesAt = at; at += counts.lines * 22;
    const arcsAt = at; at += counts.arcs * 32;
    const textsAt = at; at += counts.texts * 24;
    const poolAt = at; at += poolLength;
    const pointsAt = at; at += counts.points * 12;
    const namesAt = at; at += NAMES_SIZE;
    if (u8.length < at) throw eof(u8.length, 'file');
    if (u8.length > at) throw unsupported(at, 'file', 'ファイルの終わりに説明の付かないバイトがある');
    // 文字の番地は普通「置き場の far ポインタ + 置き場の中の位置」。置き場の位置だけを書く DOS のソフトもある (最初の文字の番地が 0)
    const referenceBase = counts.texts === 0 ? poolStart : (b.u32(textsAt + 16, 'text.string_reference') === 0 && poolStart !== 0 ? 0 : poolStart);
    let cursor = 0;
    for (let i = 0; i < counts.texts; i++) {
      const refAt = textsAt + 24 * i + 16;
      const rel = (b.u32(refAt, 'text.string_reference') - referenceBase) >>> 0;
      if (rel >= poolLength || rel < cursor) throw invalid(refAt, 'text.string_reference', '文字の番地が範囲の外か、重なっている');
      if (rel !== cursor) throw unsupported(refAt, 'text.string_reference', '文字列の置き場に説明の付かない隙間がある');
      const searchEnd = Math.min(poolLength, cursor + JWC_TEXT_BYTES + 1);
      const n = u8.subarray(poolAt + cursor, poolAt + searchEnd).indexOf(0);
      if (n < 0) {
        if (searchEnd - cursor > JWC_TEXT_BYTES) throw unsupported(poolAt + cursor, 'text.content', '文字が ' + JWC_TEXT_BYTES + ' バイトを超える');
        throw invalid(poolAt + cursor, 'text.content', '文字列の置き場の中に終わりの NUL が無い');
      }
      cursor += n + 1;
    }
    // 文字列のあとに NUL だけを置いた置き場は受け取る (文字は無い)。ほかのバイトは説明が付かない
    for (let i = cursor; i < poolLength; i++) if (u8[poolAt + i] !== 0) throw unsupported(poolAt + i, 'string_pool', '文字列の置き場にどの文字も指さないバイトがある');
    const groups: JwcGroup[] = [];
    const editAt = SCALES_AT + (u16Scales ? 32 : 64), writeAt = editAt + 272 * 2;
    for (let g = 0; g < 16; g++) {
      let scale: number;
      if (u16Scales) {
        scale = b.u16(SCALES_AT + 2 * g, 'header.group.scale');
        if (scale === 0) scale = 1;   // 0 は 1 にする (ezjww の JWC_GROUP_SCALE_DEFAULTED)
      } else {
        scale = b.f32(SCALES_AT + 4 * g, 'header.group.scale');
        if (scale <= 0) throw invalid(SCALES_AT + 4 * g, 'header.group.scale', '縮尺が正でない');
      }
      const layers = [];
      for (let l = 0; l < 16; l++) layers.push({ state: layerState(b, profile, 16 + 16 * g + l), name: b.name(namesAt + 8 * (16 * g + l), 8, 'header.layer.name') });
      groups.push({ state: layerState(b, profile, g), scale, writeLayer: u8[writeAt + g] & 15, name: b.name(namesAt + 2048 + 16 * g, 16, 'header.layer_group.name'), layers });
    }
    const presets: JwcPreset[] = [];
    for (let i = 0; i < 11; i++) {
      presets.push({
        color: b.u16(PRESETS_AT + 2 * i, 'header.text_preset.color'), width: b.u16(PRESETS_AT + 22 + 2 * i, 'header.text_preset.width'),
        height: b.u16(PRESETS_AT + 44 + 2 * i, 'header.text_preset.height'), spacing: b.u16(PRESETS_AT + 66 + 2 * i, 'header.text_preset.spacing')
      });
    }
    // 仮点は 1 番から数の分だけ (0 番と数より後ろは使わない。DOS の初期化していないメモリのことがある)
    const temps = [];
    for (let i = 1; i <= counts.temps; i++) {
      const packed = u8[1608 + i];
      temps.push({ index: i, x: b.f32(800 + i * 4, 'header.temporary_points.x'), y: b.f32(1204 + i * 4, 'header.temporary_points.y'), group: packed >> 4, layer: packed & 15 });
    }
    return {
      profile, headerSize, counts, paper, extent, writeGroup: write >> 4, writeLayer: write & 15, groups, presets, temps,
      linesAt, arcsAt, textsAt, poolAt, poolLength, pointsAt, namesAt, referenceBase
    };
  },
  // -------------------------------------------------------------------------------------------------
  /** 図形の記録 (ezjww の parse_jwc_document)。並びは 仮点・線・円弧・文字・点 (ファイルの中の順) */
  readRecords(u8: Uint8Array, h: JwcHeader): JwcRecord[] {
    const b = new Bytes(u8);
    const out: JwcRecord[] = [];
    const lay = (v: number): Layer => ({ group: v >> 4, layer: v & 15 });
    // 【追加 0.6211】線色が 1〜9 の外の記録は飛ばした印にする (rust/kernels/src/jwc.rs の skip_bad_color と同じ。凍結した 0.1599 からの変更)
    const skipBad = (at: number) => { const v = b.u8at(at, 'entity.pen_color'); if (v >= 1 && v <= 9) return false; out.push({ kind: 'skip', at, color: v } as unknown as JwcRecord); return true; };
    const color = (v: number, at: number) => { if (!(v >= 1 && v <= 9)) throw unsupported(at, 'entity.pen_color', '知らない線色の番号 ' + v); };
    const stroke = (at: number): Stroke => {
      b.need(at, 6, 'entity.attributes');
      const style = u8[at];
      // 線種は JWW と同じ番号 (1〜9)。ezjww は下位 4 ビットを線種、上位 4 ビットを属性とし、0 は実線で描く。
      // 【ezjww と違う所】11〜15 (JWW のランダム線 1〜5) も受け取る。ezjww はここで読むのをやめるが、作者の見本 curve.jwc は
      //   線種 11〜18 を順に使った図面 (JWW の番号ならランダム線 1〜5 と倍長線種 6〜8) で、Test6.jwc も円弧に 12 がある。jwcStyle を見る
      if ((style & 0x0F) > 9 && !(style >= 11 && style <= 15)) throw unsupported(at, 'entity.pen_style', '知らない線種 ' + style);
      color(u8[at + 1], at + 1);
      return { style, color: u8[at + 1], ...lay(u8[at + 2]), flags: b.u16(at + 4, 'entity.flags') };
    };
    const xy = (at: number, field: string) => [b.f32(at, field), b.f32(at + 4, field)];
    // 角度は度 × 65536 の符号付き。[0, 360) の外のこともある (閉じた曲線の 360、原点をまたぐ円弧の 360 超え、負の始まり)
    const angle = (at: number) => (b.u32(at, 'arc.angle') | 0) / 65536;
    const wrap = (v: number) => { const w = ((v % 360) + 360) % 360; return w >= 360 ? 0 : w; };
    for (const t of h.temps) out.push({ kind: 'temp', x: t.x, y: t.y, layer: { group: t.group, layer: t.layer } });
    for (let i = 0; i < h.counts.lines; i++) {
      const at = h.linesAt + i * 22;
      if (skipBad(at + 17)) continue;
      const [x1, y1] = xy(at, 'line.start'), [x2, y2] = xy(at + 8, 'line.end');
      out.push({ kind: 'line', x1, y1, x2, y2, stroke: stroke(at + 16) });
    }
    for (let i = 0; i < h.counts.arcs; i++) {
      const at = h.arcsAt + i * 32;
      if (skipBad(at + 27)) continue;
      const [cx, cy] = xy(at, 'arc.center');
      const r = b.f32(at + 8, 'arc.radius');
      if (!(r > 0)) throw invalid(at + 8, 'arc.radius', '半径が正でない');
      const fl = b.u16(at + 12, 'arc.flatness');
      if (fl === 0) throw invalid(at + 12, 'arc.flatness', '扁平率が 0');
      const s0 = angle(at + 14), e0 = angle(at + 18), t0 = angle(at + 22);
      // 終わりが始まりからちょうど 1 回り (1/65536 度の 2 つ分まで) なら、Jw_cad が描く閉じた曲線
      const closed = Math.abs(Math.abs(e0 - s0) - 360) <= 2 / 65536;
      const start = wrap(s0), end = closed ? start : wrap(e0);
      out.push({ kind: 'arc', cx, cy, r, flatness: fl / 10000, start, end, tilt: wrap(t0), full: start === end, stroke: stroke(at + 26) });
    }
    for (let i = 0; i < h.counts.texts; i++) {
      const at = h.textsAt + i * 24;
      const [x1, y1] = xy(at, 'text.start'), [x2, y2] = xy(at + 8, 'text.end');
      const preset = b.u8at(at + 20, 'text.preset');
      if (preset > 10) throw unsupported(at + 20, 'text.preset', '知らない文字の大きさの番号');
      color(h.presets[preset].color, PRESETS_AT + preset * 2);
      const rel = (b.u32(at + 16, 'text.string_reference') - h.referenceBase) >>> 0;
      const sAt = h.poolAt + rel;
      const n = u8.subarray(sAt, sAt + Math.min(h.poolLength - rel, JWC_TEXT_BYTES + 1)).indexOf(0);
      if (n < 0) throw invalid(sAt, 'text.content', '終わりの NUL が無い');
      // 基線は文字の長さなので、空の文字は長さ 0 の基線。実物にあり、何も描かない。片方だけは説明が付かない
      const zero = x1 === x2 && y1 === y2;
      // 【変更 0.6211】長さ 0 の基線に文字があるものも読む
      if (!zero && n === 0) throw unsupported(sAt, 'text.content', '空の文字に基線がある');
      out.push({ kind: 'text', x1, y1, x2, y2, layer: lay(b.u8at(at + 21, 'text.layer')), preset, content: b.cp932(sAt, n, 'text.content'), bytes: n });
    }
    for (let i = 0; i < h.counts.points; i++) {
      const at = h.pointsAt + i * 12;
      if (skipBad(at + 9)) continue;
      const [x, y] = xy(at, 'point.position');
      b.need(at + 8, 4, 'point.attributes');
      color(u8[at + 9], at + 9);
      out.push({ kind: 'point', x, y, layer: lay(u8[at + 8]), color: u8[at + 9], flags: b.u16(at + 10, 'point.flags') });
    }
    checkSkips(out as never);   // 【追加 0.6211】
    return out;
  },
  // -------------------------------------------------------------------------------------------------
  /** 用紙の mm に直す (ezjww の normalize_jwc_document の paper_millimeters。空の文字は除く) */
  normalize(h: JwcHeader, records: JwcRecord[]): JwcShape[] {
    const extent = h.extent;
    if (!(isFinite(extent) && extent > 0)) throw unsupported(200, 'header.coordinate_extent', '用紙の幅の単位が正でない');
    const sheet = JwwReader.paperSize(h.paper) || PAPER_LARGE[h.paper];
    const W = sheet.w, H = sheet.h, k = W / extent;
    const px = (x: number) => x * k - W / 2, py = (y: number) => y * k - H / 2;
    const out: JwcShape[] = [];
    for (const r of records) {
      if (r.kind === 'line') {
        out.push({ kind: 'line', group: r.stroke.group, layer: r.stroke.layer, color: r.stroke.color, style: jwcStyle(r.stroke.style), x1: px(r.x1), y1: py(r.y1), x2: px(r.x2), y2: py(r.y2) });
      } else if (r.kind === 'arc') {
        // 扁平率が 1 を超えるなら、記録の半径は短い方の軸。90° 回した枠で長い軸を半径にする (同じ楕円。角度は -90°)
        let { r: rad, flatness, start, end, tilt } = r;
        const m360 = (v: number) => ((v % 360) + 360) % 360;
        if (flatness > 1) { rad *= flatness; flatness = 1 / flatness; start = m360(start - 90); end = m360(end - 90); tilt = m360(tilt + 90); }
        // 始まり・終わりの角度は傾けた枠の中で測る。円弧は傾きを始まりに足して傾き 0 にする (ezjww が実物の端点のつながりで確かめた)
        let s = start, t = tilt;
        if (flatness === 1) { s = m360(start + tilt); t = 0; }
        out.push({ kind: 'arc', group: r.stroke.group, layer: r.stroke.layer, color: r.stroke.color, style: jwcStyle(r.stroke.style), cx: px(r.cx), cy: py(r.cy), r: rad * k, flatness, start: s, sweep: r.full ? 360 : m360(end - start), tilt: t, full: r.full });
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
          const w = 2 * Math.hypot(x2 - x1, y2 - y1) / r.bytes;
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
          JwwReader.applyTextPitch(t, s.sizeX, s.sizeY, s.spacing, lines.length === 1 ? Math.hypot(s.x2 - s.x1, s.y2 - s.y1) : 0);
          entities.push(t);
        });
      }
      // 仮点 (temp) は描かない
    }
    // レイヤ: グループかレイヤが非表示なら隠す。書込みレイヤは隠さない (JWW と同じ)
    const layers: Record<string, CadLayer> = { "0": CadLayer.defaultLayer() };
    for (const e of entities) {
      const ln = e._props.layerName;
      if (layers[ln]) continue;
      const at = keys.indexOf(ln), g = at >> 4, l = at & 15;
      const isWrite = g === h.writeGroup && l === h.writeLayer;
      const shown = isWrite || (h.groups[g].state.visible && h.groups[g].layers[l].state.visible);
      layers[ln] = new CadLayer(ln, CadColor.byIndex(7), shown, true);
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
