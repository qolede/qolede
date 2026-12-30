// 【追加 0.9901】0.9851 の TypeScript の JWW の読み取りを凍結したもの (wasm-kernels-9901.test.ts が新しい版と比べる)。import の置き場と、
// 部品のテープを使わない (前の TypeScript だけで読む)・Shift_JIS をブラウザと同じ表 (sjis-whatwg) で読む所のほかはそのまま。
import { addOrigin, dropThin, originSheet } from './jww-pages-12481';   // 【追加 0.12481】
import { jwwSpecialLayout } from './jww-special-ts';   // 【追加 0.3401】
import { jwwHasEmbed, jwwImageTrim } from './jww-image-ts';   // 【追加 0.3405】埋め込み文字・【追加 0.3404】画像のトリミング (【変更 0.10021】凍結した控え)
import { FormatError, UserError } from '../../../src/common/errors';   // 【追加 0.567】
import { JWW_IMAGE_ENTRIES, JWW_PEN_WIDTH_MAX } from '../../../src/common/limits';   // 【追加 0.1031】【変更 0.1034】
import { Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEntity, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, PaperLayout, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import type { SxfRaster } from '../../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../../src/cad-engine/common/post-process';
import { SxfAnnot } from './sxf-10971/sxf-annot';   // 【変更 0.10973】src の SxfAnnot は部品に移した   // 【追加 0.4101】点の矢印・点マーカー
import { SxfConstants } from '../../../src/cad-engine/sxf/constants';   // 【追加 0.758】SXF の拡張線色の標準 16 色
import { colorrefHex } from '../../../src/common/color';   // 【追加 0.1951】
import { Jww25dBuilder, type Jww25dLabel } from '../../../src/cad-engine/jww/solid25d';   // 【追加 0.4303】2.5D の立体の線
import { trimEndChars } from '../../../src/common/text/clip';
import { sjisDecode } from './sjis-whatwg';   // 試験用: ブラウザと同じ Shift_JIS
/** 【追加 0.1031】版 700 の同梱画像 1 つ (名前は書かれたまま。.gz で終わるものは圧縮した中身) */
export interface JwwImage { name: string; data: Uint8Array }
// =================================================================================================
/**
 * JWW (Jw_cad) のファイルを読む低い段の読み手。
 * JWW はリトルエンディアンで、MFC の CArchive の書き方で並ぶ。
 * 文字は Shift_JIS (先に UTF-8 として正しいかを見る)。
 */
/** 【追加 0.758】JWW の見出しにある色の表 (#rrggbb)。screen は画面表示色 0〜9、ext は SXF の拡張線色 0〜256 (Ver4.20 以降)。
 *  width100 は「線幅を 1/100mm 単位とする」の設定 (線描画の最大幅が負の値)。このとき図形ごとの線幅は 1/100 mm */
export interface JwwColors { screen: string[]; ext: string[] | null; width100?: boolean; widthDiv?: number; }
/** 【追加 0.1032】ANSI の文字列が UTF-8 らしいかの証拠 (ezjww の EncodingEvidence と同じ数え方) */
export interface JwwTextEvidence {
  nonAscii: number;    // 0x80 以上のバイトを含む文字列
  utf8Valid: number;   // そのうち UTF-8 として正しいもの (終わりで切れた文字は許す)
  seq: number;         // 正しいものの中の、複数バイトの文字の数
  anomalies: number;   // CP932 で読むと置き換え文字・C1 制御文字・私用領域の文字になったもの (UTF-8 の続きのバイトがそうなる)
}
/** UTF-8 として正しい先頭の長さ。全体が正しければ全長、終わりの 1 文字だけが切れていればその前まで、ほかは -1 (Rust の from_utf8 と同じ厳しさ) */
export function utf8Prefix(b: Uint8Array): number {
  let i = 0;
  while (i < b.length) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    let n: number, lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) n = 1;
    else if (c >= 0xE0 && c <= 0xEF) { n = 2; if (c === 0xE0) lo = 0xA0; else if (c === 0xED) hi = 0x9F; }
    else if (c >= 0xF0 && c <= 0xF4) { n = 3; if (c === 0xF0) lo = 0x90; else if (c === 0xF4) hi = 0x8F; }
    else return -1;
    for (let k = 1; k <= n; k++) {
      if (i + k >= b.length) return i > 0 ? i : -1;   // 終わりで切れた (先頭から切れているものは UTF-8 とみなさない)
      const x = b[i + k];
      if (k === 1 ? (x < lo || x > hi) : (x < 0x80 || x > 0xBF)) return -1;
    }
    i += n + 1;
  }
  return b.length;
}
/** CP932 で読んだ 1 つの文字列から証拠を集める */
// 【追加 0.13271】第 1 バイトの値は次のバイトが正しくなくても 2 バイトで 1 字 (「・」)、単独の 80 は全角の空白
function jwSjis(b: Uint8Array): string {
  const strict = new TextDecoder('shift_jis', { fatal: true });
  let out = '';
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (((c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc)) && i + 1 < b.length) {
      try { out += strict.decode(b.subarray(i, i + 2)); } catch { out += '\u30fb'; }
      i++;
    } else out += c === 0x80 ? '\u3000' : sjisDecode(b.subarray(i, i + 1));
  }
  return out;
}
function observeText(ev: JwwTextEvidence, b: Uint8Array, cp932: string) {
  if (!b.some(x => x >= 0x80)) return;
  ev.nonAscii++;
  const n = utf8Prefix(b);
  if (n >= 0) {
    ev.utf8Valid++;
    for (let i = 0; i < n; i++) if (b[i] >= 0xC2 && b[i] <= 0xF4) ev.seq++;
  }
  if (/[\u0080-\u009F\uE000-\uF8FF\uFFFD]/.test(cp932)) ev.anomalies++;
}
/** すべての非 ASCII の文字列が UTF-8 として正しく、偶然とは言えない数 (複数バイトの文字 3 つ以上か、CP932 で読めない所がある) なら UTF-8 */
export function prefersUtf8(ev: JwwTextEvidence) {
  return ev.nonAscii > 0 && ev.utf8Valid === ev.nonAscii && (ev.seq >= 3 || ev.anomalies > 0);
}
const trimNul = (s: string) => trimEndChars(s, '\0');   // 【変更 0.5241】/\0+$/ は途中の長い 0 の並びで字数の 2 乗になった (common/text-clip)
/** 【追加 0.1033】見出しから読んだもの (JwwReader.readHeader) */
export interface JwwHeaderInfo {
  colors: JwwColors | null; layerNames: string[]; groupNames: string[]; end: number; ev: JwwTextEvidence;
  // 【追加 0.1034】線色 0〜9・100〜356 のプリンタ出力の線幅 (mm。0 は分からない)、線種の形 (番号 → 用紙の mm。正 = 線、負 = 空き)、SXF 対応線種の名前
  penMm?: number[]; penExtMm?: number[]; lineTypes: Record<number, number[]>; lineTypeNames: Record<number, string>;
  order?: JwwDrawOrder;   // 【追加 0.1231】描く順の設定 (読めたときだけ)
  textBg?: { mode: number; pad: number };   // 【追加 0.1232】文字の背景 (2 輪郭・3 範囲を背景色で描く。pad は範囲の増寸法 mm)
  views?: Array<{ scale: number; x: number; y: number; g?: number }>;
  randomLines?: Array<{ pattern: number; wide: number; pitch: number }>;   // 【追加 0.1233】ランダム線 1〜5 の形・画面の振幅・ピッチ (ドット)   // 【追加 0.1233】保存時の表示・範囲記憶・マークジャンプ (倍率と中心。用紙の mm)
  pointMm?: number[]; pointExtMm?: number[];   // 【追加 0.1232】線色ごとの実点の半径 (mm)。実点を指定半径で描く図面だけ
  // 【追加 0.3402】印刷の設定 (見出しの 11 個の値の 6・10・11 番目): カラー印刷、表示のみレイヤのグレー出力、表示のみレイヤを出力しない。
  //   printColors はプリンタ出力色 (0 背景・1〜8 線色・9 グレー)、screenGray は画面のグレー (表示のみレイヤ)。並びが合って読めたときだけ
  print?: { color: boolean; gray: boolean; noDispOnly: boolean; printColors: string[] };
  d25mm?: boolean;   // 【追加 0.4303】2.5D の計算単位が mm (0 以外)。false は m
}
/** 【追加 0.1231】Jw_cad の描く順の設定。first: 0 先に描かない・1 画像とソリッドを先に・2 ソリッドだけ先に。solidOrder: その中の順 (見出しの十位)。textLast: 文字を最後に */
interface JwwDrawOrder { first: number; solidOrder: number; textLast: boolean }
/** 【追加 0.1034】見出しの線種 1 つ (ビットの形・単位のドット数・画面のピッチ・プリンタのピッチ) */
export interface JwwLinePattern { pattern: number; unit: number; pitch: number; printerPitch: number }
/** 【追加 0.6961】部品が先に読んだ所の鍵 (位置 × 8 + 種類。1 BYTE・2 WORD・3 DWORD・4 実数) と値 */
interface JwwTape { keys: Uint32Array; vals: Float64Array }
const EMPTY_VALS = new Float64Array(0);
/** 【追加 0.6961】部品を使うか (試験で切り替える)。last は最後の読みで部品を使ったか ('kernel'・'ts')、missed はテープの途中で読みが食い違った回数 (試験で見る) */
export const jwwKernelTuning = { kernel: true, last: '', missed: 0 };
/**
 * 【追加 0.6961】部品 (rust/kernels/src/jww.rs) に JWW を読み進めさせ、読んだ値のテープを返す (mode 0 = 見出し、1 = start から図形 count 個・部分図・画像)。
 * 部品が使えなければ null (TypeScript がファイルから読む)
 */
function jwwTape(_buffer: ArrayBuffer, _mode: number, _start: number, _version: number, _count: number): JwwTape | null { jwwKernelTuning.last = 'ts'; return null; }
function jwwFirstClass(_buffer: ArrayBuffer): number | null { return null; }
// =================================================================================================
/** 【追加 0.9641】JWW の図形を読む途中の例外を控える。ファイルの終わりを越えて読もうとした (切れた JWW) ときは「途中で切れている」と知らせる
 *  (ParseWarn.cut。状態の欄に出る)。0.9621 までは「範囲の外を読もうとしました (途中で切れているか、壊れています)」だけだった */
function jwwSkip(where: string, e: unknown, reader: JwwBinaryReader) {
  if (e instanceof RangeError && reader.position() + 8 >= reader.view.byteLength) ParseWarn.cut(where, new Error('ファイルが途中で切れている (読めた所までを表示)'));
  else ParseWarn.skip(where, e);
}
export class JwwBinaryReader { // mathacad/reader/jww/JwwBinaryReader.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare view: DataView<any>;
  declare pos: number;
  declare colors?: JwwColors | null;   // 【追加 0.758】見出しの色の表 (読めなければ null。図形の色を決めるときに使う)
  declare enc: 'cp932' | 'utf-8';   // 【追加 0.1032】ANSI の文字列を読む文字コード (図面ごとに決める。JwwReader.parse)
  declare ev: JwwTextEvidence;      // 【追加 0.1032】cp932 で読む間に集める、UTF-8 らしさの証拠
  declare layerKeys: string[];      // 【追加 0.1033】レイヤの名前 (グループ × 16 + レイヤ)。JwwReader.layerKeys
  declare layerGroupOf: Map<string, number>;   // 【追加 0.1033】レイヤの名前 → グループの番号
  declare hdr?: JwwHeaderInfo;      // 【追加 0.1034】見出しから読んだもの (線色の線幅・線種)
  declare lastFlag?: number;        // 【追加 0.1263】直前に読んだ図形の属性のフラグ (CData の m_sFlg。文字の 0x20 は縦字)
  declare d25?: Jww25dLabel[];      // 【追加 0.4303】2.5D の文字 (フラグ 0x8000) の始点と中身 (図形の一覧の分だけ。JwwReader.readBody)
  declare tape: Uint32Array | null;   // 【追加 0.6961】rust/kernels (jww.rs) が先に読んだ所の鍵 (位置 × 8 + 種類) の並び。合わなくなったら null (以後はファイルから読む)
  declare tapeVals: Float64Array;      // 【追加 0.6961】その値
  declare ti: number;                  // 【追加 0.6961】テープの次の組の番号
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer, enc: 'cp932' | 'utf-8' = 'cp932') {
    this.view = new DataView(buffer);
    this.pos = 0;
    this.enc = enc;
    this.ev = { nonAscii: 0, utf8Valid: 0, seq: 0, anomalies: 0 };
    this.layerKeys = [];
    this.layerGroupOf = new Map();
    this.tape = null;
    this.tapeVals = EMPTY_VALS;
    this.ti = 0;
  }
  /** 【追加 0.6961】部品 (rust/kernels の jww_tape) が先に読んだ値を使う。null ならファイルから読む */
  useTape(t: JwwTape | null) {
    this.tape = t ? t.keys : null;
    this.tapeVals = t ? t.vals : EMPTY_VALS;
    this.ti = 0;
  }
  /** 【追加 0.6961】テープが今の読みに合わない (i が終わりより前なら食い違い。部品の読みと TypeScript の読みが違う所) */
  dropTape(i: number) {
    if (this.tape && i < this.tape.length) jwwKernelTuning.missed++;
    this.tape = null;
  }
  /** 【追加 0.1033】図形のレイヤの名前。見出しの名前が無ければ 16 進の番号だけ (0.1032 までは G0-L1 の形) */
  layerKey(g: number, l: number) {
    const k = g < 16 && l < 16 ? this.layerKeys[g * 16 + l] || (g.toString(16).toUpperCase() + '-' + l.toString(16).toUpperCase())
      : g.toString(16).toUpperCase() + '-' + l.toString(16).toUpperCase();
    if (!this.layerGroupOf.has(k)) this.layerGroupOf.set(k, g);
    return k;
  }
  // -------------------------------------------------------------------------------------------------
  position() {
    return this.pos;
  }
  // -------------------------------------------------------------------------------------------------
  setPosition(pos: number) {
    this.pos = pos;
  }
  // -------------------------------------------------------------------------------------------------
  remaining() {
    return this.view.byteLength - this.pos;
  }
  // -------------------------------------------------------------------------------------------------
  readByte() {
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.6961】テープの次の組が今の位置と種類 (1 BYTE・2 WORD・3 DWORD・4 実数) に合えばその値を使う (部品が同じ所を同じに読んだ値)。
  //   合わなければテープをやめてファイルから読む (どこで食い違っても値は同じ。ファイルの終わりの例外もこれまでどおり)
  readUByte() {
    const t = this.tape;
    if (t) {
      const i = this.ti;
      if (t[i] === this.pos * 8 + 1) { this.ti = i + 1; this.pos += 1; return this.tapeVals[i]; }
      this.dropTape(i);
    }
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }
  // -------------------------------------------------------------------------------------------------
  readWord() {
    const t = this.tape;
    if (t) {
      const i = this.ti;
      if (t[i] === this.pos * 8 + 2) { this.ti = i + 1; this.pos += 2; return this.tapeVals[i]; }
      this.dropTape(i);
    }
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  // -------------------------------------------------------------------------------------------------
  readDword() {
    const t = this.tape;
    if (t) {
      const i = this.ti;
      if (t[i] === this.pos * 8 + 3) { this.ti = i + 1; this.pos += 4; return this.tapeVals[i]; }
      this.dropTape(i);
    }
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  // -------------------------------------------------------------------------------------------------
  readDouble() {
    const t = this.tape;
    if (t) {
      const i = this.ti;
      if (t[i] === this.pos * 8 + 4) { this.ti = i + 1; this.pos += 8; return this.tapeVals[i]; }
      this.dropTape(i);
    }
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 位置を動かさずに、決まった位置の実数を読む
   */
  peekDouble(position: number) {
    return this.view.getFloat64(position, true);
  }
  /** 【追加 0.964】位置を変えずに DWORD を読む */
  /** 【追加 0.1033】 */
  peekWord(position: number) {
    return this.view.getUint16(position, true);
  }
  peekDword(position: number) {
    return this.view.getUint32(position, true);
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * そのままのバイトを読む
   */
  readBytes(len: number) {
    if (len < 0 || this.pos + len > this.view.byteLength) throw new FormatError("JWW の記録がファイルの終わりを越えています (途中で切れています)");   // 【変更 0.1301】0.1282 までは英語の「EOF」
    const arr = new Uint8Array(this.view.buffer, this.view.byteOffset + this.pos, len);
    this.pos += len;
    return arr;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * MFC の CString を読む: 頭が長さのバイト、または 0xFF の印と WORD の長さ。
   * Shift_JIS で読む (取り違えたファイルのために、先に UTF-8 として正しいかを見る)
   */
  reread = false;   // 【追加 0.13681】直前の文字列を UTF-8 に読み直した
  readCString(system = false) {
    // 【変更 0.759】長さは MFC の AfxReadStringLength の規則で読む: BYTE (0xFF 未満ならそれが長さ)、0xFF なら WORD、
    // WORD が 0xFFFE なら Unicode の印で、続けて長さを最初から (BYTE → WORD) 読み直す。WORD が 0xFFFF なら DWORD が長さ。
    // 0.758 までは Unicode の印のあとの長さを必ず 1 バイトで読み、ANSI の 0xFFFF を長さとしていたので、255 文字以上の
    // Unicode の文字列と 65,535 バイト以上の文字列で、続くデータの読み位置がずれていた (0.701 と 0.720 のレビュー)。
    // 【重大バグ修正 (以前)】0xFF の後の WORD が 0xFFFE のときは長さではなく Unicode の印。「長さ 65534」と誤読すると以降が破綻する。
    let unicode = false;
    let len = this.readUByte();
    if (len === 0xFF) {
      let word = this.readWord();
      if (word === 0xFFFE) {
        unicode = true;
        len = this.readUByte();
        word = len === 0xFF ? this.readWord() : -1;
      }
      if (word >= 0) len = word === 0xFFFF ? this.readDword() >>> 0 : word;
    }
    if (len === 0) return "";
    const byteLen = unicode ? len * 2 : len;
    if (byteLen > this.remaining()) throw new FormatError("JWW の文字列の長さがファイルの残りを超えています: " + byteLen);
    // 【変更 0.1032】終わりの NUL は除く (固定の長さの領域から写した名前。ezjww と同じ)
    if (unicode) return trimNul(new TextDecoder('utf-16le').decode(this.readBytes(byteLen)));
    const bytes = this.readBytes(len);
    // 【変更 0.1032】ANSI の文字列は、図面ごとに 1 つの文字コードで読む (ezjww と同じ)。普通は CP932 (Shift_JIS)。
    //   Wine の UTF-8 の環境で動かした Jw_cad は、打ち込んだ文字列を UTF-8 で書く。それは JwwReader.parse が、CP932 で読む間に
    //   集めた証拠 (ev) から見分けて、UTF-8 で読み直す。0.1031 までは文字列ごとに「UTF-8 として正しければ UTF-8」としたので、
    //   UTF-8 にもなる Shift_JIS の文字列 (半角カナの「ﾒｰ」、第 2 水準の漢字の一部) を化かし、途中で切れた UTF-8 の名前は Shift_JIS で化けた。
    //   system は Jw_cad が自分の表から写す文字列 (書体名など)。Wine でも CP932 のままなので、証拠にせず、UTF-8 として正しいときだけ UTF-8 で読む
    if (this.enc === 'utf-8' && (!system || utf8Prefix(bytes) === bytes.length)) {
      const n = utf8Prefix(bytes);
      return trimNul(new TextDecoder('utf-8').decode(n > 0 ? bytes.subarray(0, n) : bytes));   // 終わりで切れた文字は捨てる
    }
    const text = sjisDecode(bytes);
    if (!system) observeText(this.ev, bytes, text);
    // 【追加 0.13681】混じった UTF-8 の文字列は UTF-8 で読む (jww.rs の mixed_utf8 と同じ)
    if (!system && this.view.byteLength >= 8 && this.view.getUint32(0, true) === 0x4477774a && this.view.getUint32(4, true) === 0x2e617461 && bytes.some(x => x >= 0x80)) {
      try {
        const u = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (/[\u3000-\u30ff\u4e00-\u9fff\uff00-\uff9f]/.test(u)) { this.reread = true; return trimNul(u); }
      } catch { /* UTF-8 ではない */ }
    }
    return trimNul(jwSjis(bytes));   // 【変更 0.13271】正しくないバイトは Jw_cad の数え方で返す (見分けの証拠は前のとおり)
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 0xFF 0xFF の後に正しいクラス名が続く所を前へ探す。
   * 0xFF 0xFF の印の位置を返す。見つからなければ -1
   */
  findMfcClassTag(className: string) {
    const nameBytes = new TextEncoder().encode(className);
    const limit = this.view.byteLength - 6 - nameBytes.length;
    for (let i = this.pos; i < limit; i++) {
      if (this.view.getUint8(i) === 0xFF && this.view.getUint8(i + 1) === 0xFF) {
        const nameLen = this.view.getUint16(i + 4, true);
        if (nameLen === nameBytes.length) {
          let match = true;
          for (let j = 0; j < nameLen; j++) {
            if (this.view.getUint8(i + 6 + j) !== nameBytes[j]) {
              match = false;
              break;
            }
          }
          if (match) return i;
        }
      }
    }
    return -1;
  }
}
// =================================================================================================
export class MfcClassTracker {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare mapCount: number;
  declare classAtIndex: Record<number, string>;
  // -------------------------------------------------------------------------------------------------
  constructor() {
    this.mapCount = 1;
    this.classAtIndex = {};
  }
  // DWG のクラス表/オブジェクト表を、読み進めた順に数えながら覚える。
  //
  // DWG はオブジェクトの型を「表の何番目か」で持つため、出てきた順に
  // 番号を振らないと型が引けない。registerObject は名前を持たない
  // エントリで、番号だけ進めれば足りる。
  registerClass(name: string) {
    this.classAtIndex[this.mapCount++] = name;
  }
  registerObject() {
    this.mapCount++;
  }
  classAtIndexStr(index: number) {
    return this.classAtIndex[index];
  }
}
// =================================================================================================
/**
 * JWW (Jw_cad) の 2 進のファイルの読み手。
 * <p>
 * JWW は MFC の CArchive の書き方で、図形の並びは種類の混ざった CObArray。
 * 図形の種類は MFC のクラスの印で見分け、すでに出たクラスの参照は
 * 共通の表の番号 (順に数える数ではない) で指す。
 * <p>
 * 読む図形: CDataSen (線)、CDataEnko (円弧・円・楕円)、
 * CDataTen (点)、CDataMoji (文字)、CDataSolid (塗り)、
 * CDataBlock (ブロックの参照)、CDataSunpou (寸法 → 線と文字)。
 * <p>
 * 参考: <a href="https://www.jwcad.net/jwdatafmt.txt">JWW のデータの形</a>
 */
export class JwwReader { // mathacad/reader/jww/JwwReader.java
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、最初の2行を書き換え
  static async parse(buffer: ArrayBuffer, providedFileName: string | null = null) {
    // 【追加 0.1032】まず CP932 で読み、文字列がどれも UTF-8 らしければ UTF-8 で読み直す (ezjww と同じ。読み直しで失敗したら CP932 の結果)。
    //   文字列の長さは文字コードによらないので、2 回目も同じ所を読む。読み飛ばしの記録は 2 回目の分だけにする
    // 【追加 0.1035】先頭が JwsData. なら Jw_cad の図形登録のファイル (JWS)
    const isJws = buffer.byteLength >= 8 && String.fromCharCode(...new Uint8Array(buffer, 0, 8)) === 'JwsData.';
    const read = (enc: 'cp932' | 'utf-8') => (isJws ? JwwReader.parseJwsAs(buffer, enc) : JwwReader.parseAs(buffer, providedFileName, enc));
    const warn = ParseWarn.snapshot();
    const first = await read('cp932');
    if (!prefersUtf8(first.ev)) return first.doc;
    const after1 = ParseWarn.snapshot();
    Object.assign(ParseWarn, { count: warn.count, samples: warn.samples, solids: warn.solids });
    try {
      const again = await read('utf-8');
      again.doc.header().variables["$JWWTEXTENC"] = 'UTF-8';
      return again.doc;
    } catch {
      Object.assign(ParseWarn, { count: after1.count, samples: after1.samples, solids: after1.solids });
      return first.doc;
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1035】Jw_cad の図形登録のファイル (JWS、先頭 JwsData.)。ezjww の JWS_FORMAT.md と jws/parser.rs のとおり、
   * 452 バイトの決まった見出し (200 から版、204 から挿入の基準点、220 から 16 グループの縮尺、420 から範囲) のあとに、
   * JWW と同じ図形の一覧と部分図の一覧が続く。版 351・420・600・700。Jw_cad 10.02 の旧形式の保存は見出しが 600 で図形のクラスの版が 700 なので、
   * クラスの版が 351〜700 のどれかで見出しと違えば、クラスの版で読む。座標は用紙の mm のまま (基準点を引かない。ezjww と同じ)。
   * 用紙・レイヤ名・色の表は持たないので、既定の色と線種で、用紙に並べずに描く
   */
  static async parseJwsAs(buffer: ArrayBuffer, enc: 'cp932' | 'utf-8') {
    if (buffer.byteLength < 452) throw new FormatError('JWS: 見出し (452 バイト) の途中で終わっています');
    const reader = new JwwBinaryReader(buffer, enc);
    reader.setPosition(200);
    const hv = reader.readDword();
    if (![351, 420, 600, 700].includes(hv)) throw new UserError('この版の JWS (図形登録のファイル) は読めません: ' + hv);
    const ox = reader.readDouble(), oy = reader.readDouble();
    const scales: number[] = [];
    for (let g = 0; g < 16; g++) scales.push(reader.readDouble());
    // 図形の一覧の最初のクラスの版 (件数のあとの FF FF・版・名前の長さ・CData…)
    let version = hv;
    {
      let at = 452;
      if (reader.peekWord(at) === 0xFFFF) at += 4;
      at += 2;
      if (at + 6 <= buffer.byteLength && reader.peekWord(at) === 0xFFFF) {
        const sch = reader.peekWord(at + 2);
        if ([351, 420, 600, 700].includes(sch)) version = sch;
      }
    }
    reader.setPosition(452);
    const count = JwwReader.readCount(reader);
    const { entities, blocks, rasters, layers } = JwwReader.readBody(reader, version, count, new Set(), false);
    const header = new CadHeader({ "$JWSVERSION": String(hv), "$JWWVERSION": String(hv) });
    const doc = new CadDocument(header, layers, blocks, entities, [], JwwReader.jwwLineTypes());
    if (rasters.length) doc._sxfRasters = rasters;
    const used = new Set<number>();
    for (const e of entities) { const g = reader.layerGroupOf.get(e._props.layerName); if (g !== undefined) used.add(g); }
    doc._jww = {
      paper: '',
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: '', scale: scales[g] > 0 && Number.isFinite(scales[g]) ? scales[g] : 1 })),
      symbol: { x: ox, y: oy }
    };
    return { doc, ev: reader.ev };
  }
  // -------------------------------------------------------------------------------------------------
  static async parseAs(buffer: ArrayBuffer, _providedFileName: string | null, enc: 'cp932' | 'utf-8') {
    const reader = new JwwBinaryReader(buffer, enc);
    const hdr = JwwReader.readHeader(buffer, enc);   // 【変更 0.1033】色の表 (0.758) に、レイヤ名・グループ名・見出しの終わり (版 700) を足した
    reader.colors = hdr.colors;
    reader.hdr = hdr;
    for (const k of ['nonAscii', 'utf8Valid', 'seq', 'anomalies'] as const) reader.ev[k] += hdr.ev[k];   // レイヤ名も文字コードの証拠にする (ezjww と同じ)
    reader.layerKeys = JwwReader.layerKeys(hdr.layerNames, hdr.groupNames);
    const magic = String.fromCharCode(...reader.readBytes(8));
    if (magic !== 'JwwData.') throw new FormatError("JWW ファイルではありません (頭が JwwData. ではない)");   // 【変更 0.1301】0.1282 までは英語
    const version = reader.readDword();
    if (version < 200) throw new UserError("JWW の版が古すぎて読めません (版 2.00 より前)");   // 【変更 0.1301】0.1282 までは英語
    const memo = reader.readCString();
    const paperSizeCode = reader.readDword();
    const writeGroup = reader.readDword(); // m_nWriteGLay
    const groupScales: number[] = [];
    const basePos = reader.position();
    // 【追加 0.964】レイヤグループ・レイヤの状態 (0 非表示・1 表示のみ・2 編集可・3 書込)。グループごとに 148 バイト
    // (m_anGLay・m_anWriteLay・縮尺・m_anGLayProtect・16 × (m_aanLay・保護))。0.963 までは縮尺だけを読み、非表示のレイヤも
    // 描いた (0.963 のレビュー C-2)。書込みレイヤは jw_cad でも隠せないので、状態が 0 でも表示にする
    const hidden = new Set<string>();
    const dispOnly: string[] = [];   // 【追加 0.3402】表示のみ (状態 1) のグループ・レイヤ (書込みレイヤと隠すものを除く)
    for (let g = 0; g < 16; g++) {
      try {
        const s = reader.peekDouble(basePos + g * 148 + 8);
        groupScales.push(s > 0 && s < 1000000 && !Number.isNaN(s) ? s : 1.0);
      } catch {
        groupScales.push(1.0);
      }
      try {
        const gState = reader.peekDword(basePos + g * 148), writeLay = reader.peekDword(basePos + g * 148 + 4);
        for (let l = 0; l < 16; l++) {
          const lState = reader.peekDword(basePos + g * 148 + 20 + l * 8);
          const isWrite = g === writeGroup && l === writeLay;
          if ((gState === 0 && g !== writeGroup) || (lState === 0 && !isWrite)) hidden.add(reader.layerKey(g, l));
          else if (!isWrite && ((gState === 1 && g !== writeGroup) || lState === 1)) dispOnly.push(reader.layerKey(g, l));
        }
      } catch (e) {
        ParseWarn.skip('JwwReader.layerState', e);   // 見出しの短い JWW はレイヤの状態を読まない (全部表示)
      }
    }
    reader.setPosition(basePos + 16 * 148);
    // 【変更 0.6961】図形のクラスの印を探すのは部品 (rust/kernels の jww_first_class)。使えなければこれまでの TypeScript
    let entityStart = jwwFirstClass(buffer);
    if (entityStart === null) {
      entityStart = -1;
      for (const cn of ["CDataSen", "CDataMoji", "CDataEnko", "CDataTen", "CDataBlock", "CDataSolid", "CDataSunpou"]) {
        reader.setPosition(0);
        const pos = reader.findMfcClassTag(cn);
        if (pos > 0 && (entityStart === -1 || pos < entityStart)) entityStart = pos;
      }
    }
    // 【追加 0.1033】版 700 で見出しを終わりまで読めたら、そこが図形の一覧 (ezjww と同じ)。件数のあとが新しいクラスの印 (FF FF) か、
    //   件数が 0 のときだけ使う。図形の無い図面はクラスの印を探しても見つからないか、部分図の中の印を見つけてしまう。
    //   0.1032 までは「図形の始まりが見つからない」で開けなかった。合わないときは今までどおり印を探す
    //   見出しの終わりより前にクラスの印があれば、見出しの並びが合っていない (見出しの後ろの方を書かない他の CAD の図面) ので使わない
    let entityCount = -1;
    if (hdr.end > 0 && hdr.end + 2 <= reader.view.byteLength && (entityStart < 0 || entityStart >= hdr.end + 2)) {
      reader.setPosition(hdr.end);
      const n = JwwReader.readCount(reader);
      const classNext = () => reader.remaining() >= 2 && reader.peekWord(reader.position()) === 0xFFFF;
      if (n > 0 && classNext()) entityCount = n;
      else if (n === 0 && reader.remaining() >= 2) {
        // 件数 0 なら、続く部分図の件数も確かめる (0 か、そのあとが新しいクラスの印)
        const at = reader.position(), m = JwwReader.readCount(reader);
        if (m === 0 || classNext()) entityCount = 0;
        reader.setPosition(at);
      }
    }
    if (entityCount < 0) {
      if (entityStart < 0) throw new FormatError("JWW の図形の記録の始まりが見つかりません");   // 【変更 0.1301】0.1282 までは英語
      entityCount = JwwReader.readMfcCount(reader, entityStart);
    }
    const body = JwwReader.readBody(reader, version, entityCount, hidden, true);
    let entities = body.entities;
    const { blocks, rasters, layers } = body;
    const overlaps = JwwReader.overlappingTexts(entities, hidden);   // 【追加 0.4302】用紙に並べる前に数える
    // 【追加 0.4303】2.5D の高さ・奥行の文字から立体の線を作る (用紙に並べる前の位置で)
    let d25 = null;
    try { d25 = Jww25dBuilder.build(entities, body.d25, reader.layerGroupOf, groupScales, hdr.d25mm ? 1 : 1000); } catch (e) { ParseWarn.skip('Jww25dBuilder.build', e); }
    const paper = JwwReader.paperSize(paperSizeCode);
    const paperW = paper ? paper.w : 0,
      paperH = paper ? paper.h : 0;
    let paperLayouts: PaperLayout[] = [];
    if (paperW > 0 && paperH > 0 && entities.length > 0) {
      paperLayouts = JwwReader.createPageLayouts(entities, paperW, paperH, hidden);
      // 【修正 0.475】用紙が 1 枚もできなかったときは、図形をモデル空間に残す。0.474 までは用紙 0 枚・図形 0 件になり、
      // 何も描かれなかった (中身が用紙の 1.1 倍を超え、仕切り線が無く、どの升目も用紙の 1 割に届かないとき)
      if (paperLayouts.length) entities = []; // 図形はすべて用紙に振り分けた
    }
    const header = new CadHeader({
      "$JWWVERSION": String(version),
      "$MEMO": memo,
      "$PAPERSIZE": String(paperSizeCode)
    });
    const doc = new CadDocument(header, layers, blocks, entities, paperLayouts, JwwReader.jwwLineTypes(hdr.lineTypes));
    // 【追加 0.1033】属性の欄に出す、用紙とレイヤグループ (名前・縮尺。図形のあるグループだけ)
    const used = new Set<number>();
    const mark = (list: CadEntity[]) => { for (const e of list) { const g = reader.layerGroupOf.get(e._props.layerName); if (g !== undefined) used.add(g); } };
    mark(doc.entities());
    for (const pl of paperLayouts) mark(pl.entitiesArr);
    // 【追加 0.3405】埋め込み文字の %SS に使う、文字のあるレイヤグループの縮尺
    const embedScale = (list: CadEntity[]) => {
      for (const e of list) if (e instanceof CadText && e.jwwEmbed !== undefined) {
        const g = reader.layerGroupOf.get(e._props.layerName);
        e.jwwEmbed = g !== undefined && groupScales[g] > 0 ? groupScales[g] : 1;
      }
    };
    embedScale(doc.entities());
    for (const pl of paperLayouts) embedScale(pl.entitiesArr);
    for (const k of Object.keys(blocks)) embedScale(blocks[k].entities());
    doc._jww = {
      paper: paper ? paper.name : '',
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: (hdr.groupNames[g] || '').trim(), scale: groupScales[g] }))
    };
    if (hdr.order && (hdr.order.first === 1 || hdr.order.first === 2 || hdr.order.textLast)) doc._jww.order = hdr.order;
    if (hdr.textBg) doc._jww.textBg = hdr.textBg;
    if (hdr.randomLines) doc._jww.randomLines = hdr.randomLines;   // 【追加 0.1233】
    // 【追加 0.3402】表示のみレイヤと印刷の設定 (描く側の cad-renderer の jwwVisibility が使う)
    const screenGray = hdr.colors?.screen?.[9] || JwwReader.JWW_SCREEN_COLORS[9];
    if (dispOnly.length) doc._jww.dispOnly = { layers: dispOnly, screenGray, printGray: (hdr.print?.printColors[9]) || '#c0c0c0', gray: !!hdr.print?.gray, noPrint: !!hdr.print?.noDispOnly };
    // 【追加 0.1233】保存時の表示・範囲記憶・マークジャンプのうち、既定 (倍率 1・中心 0,0 = 用紙の全体) でないもの。用紙 1 枚の図面だけ
    if (hdr.views && paper && paperLayouts.length <= 1) {
      const marks = JwwReader.viewMarks(hdr.views, paper.w, paper.h);
      if (marks.length) doc._jww.marks = marks;
    }   // 【追加 0.1232】文字の背景   // 【追加 0.1231】描く順 (描く側の cad-renderer が使う。変えるときだけ)
    if (overlaps.count) doc._jww.overlaps = overlaps;
    if (d25) doc._jww.d25 = d25;   // 【追加 0.4303】
    if (rasters.length) doc._sxfRasters = rasters;   // 【追加 0.1031】SXF のラスタと同じ経路で描く (app の formats/cad/sxf-raster)
    return { doc, ev: reader.ev };
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1031】版 700 の同梱画像の一覧 (jwdatafmt.txt の「同梱画像ファイルの個数」から)。DWORD の個数、
   * 1 つごとに CString のファイル名・DWORD の大きさ・中身。名前が .gz で終わるものは圧縮してある (展開は表示する側)。
   * 個数がありえない (1 万を超える) ときと、途中で切れたときは、読めた分だけ返す (図面そのものは読めている)
   */
  static readImageList(reader: JwwBinaryReader): JwwImage[] {
    const out: JwwImage[] = [];
    try {
      if (reader.remaining() < 4) return out;
      const n = reader.readDword() >>> 0;
      if (n > JWW_IMAGE_ENTRIES) throw new FormatError('JWW: 同梱画像の個数がありえません: ' + n);
      for (let i = 0; i < n; i++) {
        const name = reader.readCString();
        const size = reader.readDword() >>> 0;
        out.push({ name, data: reader.readBytes(size).slice() });   // 図面の全体を Worker から渡さないよう写す
      }
    } catch (e) {
      ParseWarn.skip('JwwReader.readImageList', e);
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1031】同梱画像の名前を、画像を置く文字の名前と比べる形にする (フォルダ・.gz を除き、大文字小文字を問わない) */
  static imageKey(name: string) {
    const base = name.split(/[\\/]/).pop() || name;
    return base.replace(/\.gz$/i, '').toLowerCase();
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1031】画像を置く文字「^@BM<ファイル>,<幅>,<高さ>[,切り抜き・透過などの値]」を、画像の範囲の枠 (閉じた折線) に替える。
   * 幅と高さは用紙の mm、文字の始点が画像の左下で、文字の角度で回す (Jw_cad の画像編集。4〜6 番目はトリミング (0.3404 から使う)、その後ろの値は使わない)。
   * ファイルが「%temp%」で始まるものは図面に同梱した画像 (同じ名前か .gz を付けた名前)、ほかは図面と同じフォルダから探す。
   * 枠は SXF のラスタと同じに青くし、画像を描けたら枠の代わりに画像を描く。ほかの「^@」で始まる文字は Jw_cad の指示なので描かない。
   * 0.1030 までは、どれも文字のまま描いていた
   */
  static placeImages(entities: CadEntity[], blocks: Record<string, CadBlock>, images: JwwImage[]): SxfRaster[] {
    const rasters: SxfRaster[] = [];
    const byName = new Map<string, JwwImage>();
    for (const im of images) if (!byName.has(JwwReader.imageKey(im.name))) byName.set(JwwReader.imageKey(im.name), im);
    const done = new Set<CadEntity[]>();
    // 図形の並びの中の画像の文字 (^@ で始まる) を、置き場所の画像にする (同じ並びは 1 度だけ)
    const fix = (list: CadEntity[]) => {
      if (done.has(list)) return;   // 同じ部分図を 2 つの名前で登録しているので、1 回だけ直す
      done.add(list);
      let drop = 0;
      for (let i = 0; i < list.length; i++) {   // 図面の順に番号を付ける
        const e = list[i];
        if (!(e instanceof CadText) || !e.text().startsWith('^@')) continue;
        const ref = JwwReader.parseImageText(e.text());
        if (!ref) { drop++; continue; }
        const p0 = e.position(), r = e.rotation() * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        const at = (u: number, v: number) => new CadPolyline.Vertex(new Point2D(p0.x + u * c - v * s, p0.y + u * s + v * c));
        // 左下・左上・右上・右下 (描く側は第 2 点を画像の左上、第 3 点を右上、第 1 点を左下とする)
        const props = e.properties();   // 文字ごとに作った属性なので、そのまま枠に使う
        props.lineTypeName = '';
        props.rasterIdx = rasters.length;
        props.rasterColor = props.color;   // SXF のラスタと同じ青 (sxf-sfc の markRasterBlue。描けた画像は枠の代わりに描く)
        props.color = CadColor.of('#0000FF');
        delete props.jwwScreenColor;
        list[i] = new CadPolyline([at(0, 0), at(0, ref.height), at(ref.width, ref.height), at(ref.width, 0)], true, props);
        const embedded = /^%temp%/i.test(ref.path);
        const file = (embedded ? ref.path.slice(6) : ref.path).split(/[\\/]/).pop() || null;
        const r0: SxfRaster = { figId: '', name: ref.path, file };
        // 【追加 0.3404】トリミング (4〜6 番目の値 = 左・下・幅、どれも画像の幅に対する割合)。描くときに画像のその部分だけを範囲に描く
        const trim = jwwImageTrim(ref);
        if (trim) r0.crop = trim;
        if (embedded) {
          r0.embedded = true;
          const im = file ? byName.get(JwwReader.imageKey(file)) : undefined;
          if (im) { r0.data = im.data; r0.packed = /\.gz$/i.test(im.name); }
        }
        rasters.push(r0);
      }
      if (drop) {   // 描かない「^@」の文字を除く (同じ配列のまま。部分図は 2 つの名前で同じ配列を持つ)
        let k = 0;
        for (const e of list) if (!(e instanceof CadText && e.text().startsWith('^@'))) list[k++] = e;
        list.length = k;
      }
    };
    fix(entities);
    for (const k of Object.keys(blocks)) fix(blocks[k].entities());
    return rasters;
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1031】「^@BM<ファイル>,<幅>,<高さ>[,...]」を読む。画像でない「^@」の文字・幅か高さが数でないもの・0 のものは null */
  static parseImageText(text: string): { path: string; width: number; height: number; extra: string[] } | null {
    if (!text.startsWith('^@BM')) return null;
    const parts = text.slice(4).split(',');
    if (parts.length < 3) return null;
    // 【変更 0.12451】名前の中の「,」
    const num = (x: string) => x.trim() === '' || Number.isFinite(Number(x.trim()));
    const at = parts.findIndex((x, k) => k >= 1 && k < parts.length - 1 && x.trim() !== '' && parts.slice(k).every(num));
    if (at > 1) parts.splice(0, at, parts.slice(0, at).join(','));
    const path = parts[0], width = Number(parts[1].trim()), height = Number(parts[2].trim());
    if (!path || parts[1].trim() === '' || parts[2].trim() === '' || !Number.isFinite(width) || !Number.isFinite(height) || width === 0 || height === 0) return null;   // 大きさ 0 は描けない
    return { path, width, height, extra: parts.slice(3).map(x => x.trim()) };
  }
  // -------------------------------------------------------------------------------------------------
  // 【バグ修正 0.131】要素数を WORD 1 個としてしか読んでいなかった。
  //
  // JWW の図形一覧は MFC の CObArray として直列化されており、その要素数は
  // CArchive::WriteCount が次の 2 通りで書く:
  //     0xFFFF 未満 … WORD 1 個
  //     0xFFFF 以上 … WORD 0xFFFF に続けて DWORD
  // 以前は entityStart-2 の WORD を無条件に件数として読んでいたため、
  // 65,535 件以上の図面では「DWORD の上位ワード」を件数と誤読していた。
  // 例えば 100,000 件 (0x000186A0) なら 1 と読まれ、図形が 1 個だけ
  // 読まれた時点で終わる = 実質ほぼ真っ白になる。
  //
  // ややこしいのは、拡張形式かどうかを目印の 0xFFFF だけでは判定しきれない点。
  // 通常形式でも「件数の 6 バイト手前がたまたま FF FF」というファイルはありえて、
  // そのとき DWORD として読むと上位に本来の件数が乗るため、値の大小だけでは
  // 区別できない (件数 12 なら 12<<16 = 786,432 という、それらしい値になる)。
  // そこで、残りのファイル長から見て有り得ない件数なら拡張形式ではないと
  // みなす。1 要素は最小のもの (CDataTen) でも 35 バイト前後を占めるので、
  // 「残りバイト数 ÷ 16」を超える件数は物理的にありえない。
  // この判定に外れた場合は従来と 1 バイトも変わらない読み方に落ちる。
  static readMfcCount(reader: JwwBinaryReader, tagPos: number) {
    if (tagPos >= 6) {
      reader.setPosition(tagPos);
      const restBytes = reader.remaining();
      reader.setPosition(tagPos - 6);
      const escape = reader.readWord();          // 拡張形式なら 0xFFFF
      const wide = reader.readDword() >>> 0;     // 続く DWORD が真の件数
      if (escape === 0xFFFF && wide >= 0xFFFF && wide <= restBytes / 16) return wide;
      // 【追加 0.1232】FF FF の後に 65535 より小さい件数を DWORD で書いた図面 (jwwkit の観察で手元の 2,939 件のうち 47 件。他の CAD の書き出しとみられる)。
      //   WORD として読むと DWORD の上の 2 バイト (0) になり、図形が 0 個になっていた (版 700 で見出しを終わりまで読める図面は 0.1033 から読めていた)。
      //   クラスの印の直前の件数が 0 になることは無いので、0 のときだけ DWORD の値を使う
      if (escape === 0xFFFF && wide > 0 && wide < 0xFFFF && wide <= restBytes / 16 && (wide >>> 16) === 0) {
        reader.setPosition(tagPos - 2);
        if (reader.readWord() === 0) return wide;
      }
    }
    reader.setPosition(tagPos - 2);
    return reader.readWord();
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * MFC のクラスの印を読み、クラス名を返す。
   * 新しいクラスの登録 (0xFFFF) と、すでに出たクラスの参照 (0x8xxx) の両方を扱う
   */
  static readMfcClassTag(reader: JwwBinaryReader, mfc: MfcClassTracker): string {
    // 【変更 0.1030】戻り値は 3 通り: クラスの名前、空の文字列 (空のオブジェクト。MFC の wNullTag = 0、他の CAD が書く 0x8000)、
    //   例外 (既出のオブジェクトへの参照、覚えていないクラスの番号)。ezjww (MIT) の read_object_tag と同じ扱い。
    //   0.1029 までは空のオブジェクトも番号を 1 つ進め (呼び出し側でもう 1 つ)、覚えていないクラスの番号は undefined を返して
    //   読み続けたので、その後のクラスの番号がずれ、読み位置もずれたまま図形を読んでいた。
    const tag = reader.readWord();
    if (tag === 0xFFFF) {
      reader.readWord();
      const nameLen = reader.readWord();
      const className = String.fromCharCode(...reader.readBytes(nameLen));
      mfc.registerClass(className);
      mfc.registerObject();
      return className;
    }
    // 【修正 0.858】MFC は、通し番号が 0x7FFF 以上になると WORD 0x7FFF に続けて DWORD で書く (最上位ビットが立っていればクラスの番号)。
    //   0.857 までは 0x7FFF を「クラスなし」と読んで DWORD を残し、図形が約 3 万個を超えた図面で、その後に初めて出た種類の
    //   2 個目から読み位置がずれた (2 つ目以降のブロック定義が全部無くなる)。0.802 のレビューの C2。
    const big = tag === 0x7FFF ? reader.readDword() >>> 0 : (((tag & 0x8000) << 16) | (tag & 0x7FFF)) >>> 0;
    if ((big & 0x80000000) !== 0) {
      const pid = big & 0x7FFFFFFF;
      if (pid === 0) return '';
      const className = mfc.classAtIndexStr(pid);
      if (!className) throw new FormatError('JWW: 覚えていないクラスの番号 ' + pid);
      mfc.registerObject();
      return className;
    }
    if (big === 0) return '';
    throw new FormatError('JWW: 既に読んだオブジェクトへの参照 ' + big + ' (Jw_cad は書かない)');
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.604】jw_cad の線種の番号 → 線種の名前 (コードレビュー_0602 の R1)。
  //   1 実線、2〜4 点線 1〜3、5・6 一点鎖 1・2、7・8 二点鎖 1・2、9 補助線種、11〜15 ランダム線 1〜5、16〜19 倍長線種 6〜9、30 以上 SXF の拡張線種。
  //   0.603 までは線種を線色 (WORD) の上位バイトから読んでいて、番号はいつも 0 (実線) だった。表も 0 始まりの別の並びだった。
  //   形は jw_cad の既定の形に近い長さ (用紙の mm) にした。図面の見出しにある形 (m_alLType) はまだ読まない。
  //   ランダム線 (波線) は描けないので実線、SXF の拡張線種は形の定義を読まないので実線のまま。
  static JWW_LT_NAMES: Record<number, string> = {
    2: "JWW_DOT1", 3: "JWW_DOT2", 4: "JWW_DOT3", 5: "JWW_CHAIN1", 6: "JWW_CHAIN2", 7: "JWW_CHAIN3", 8: "JWW_CHAIN4", 9: "JWW_AUX",
    16: "JWW_W6", 17: "JWW_W7", 18: "JWW_W8", 19: "JWW_W9"
  };
  /**
   * 【追加 0.1034】見出しの線種のビットの形を、用紙の mm の線と空きにする (ezjww の LineTypePattern.runs・printed_segments_mm と同じ)。
   * 下位 unit ビットが 1 回分で、1 が線、0 が空き。線の始まりから数え、一番長い線を先頭にする (一点鎖線を「長い線・空き・短い線・空き」と読む)。
   * 1 ビットはプリンタのピッチ ÷ 32 mm。実線・空きだけ・ピッチ 0 は空の配列
   */
  static patternMm(x: JwwLinePattern): number[] {
    const unit = x.unit;
    if (!(unit >= 1 && unit <= 32) || !(x.printerPitch > 0)) return [];
    const bit = (i: number) => ((x.pattern >>> (i % unit)) & 1) === 1;
    let start = -1;
    for (let i = 0; i < unit; i++) if (bit(i) && !bit(i + unit - 1)) { start = i; break; }
    if (start < 0) return [];
    const runs: number[] = [];
    let cur = true, len = 0;
    for (let k = 0; k < unit; k++) {
      const v = bit(start + k);
      if (v === cur) len++;
      else { runs.push(len); cur = v; len = 1; }
    }
    runs.push(len);
    let longest = 0;
    for (let i = 0; i < runs.length; i += 2) if (runs[i] > runs[longest]) longest = i;   // 同じ長さなら前の方
    const rot = runs.slice(longest).concat(runs.slice(0, longest));
    const mm = x.printerPitch / 32;
    return rot.map((r, i) => (i % 2 ? -r : r) * mm);
  }
  /** 【追加 0.1034】線種の番号から名前 (図形の lineTypeName と、線種の表のキー)。SXF 対応線種 30〜62 は見出しに形があるものだけ */
  static lineTypeName(n: number, hdrTypes?: Record<number, number[]>) {
    if (Object.hasOwn(JwwReader.JWW_LT_NAMES, n)) return JwwReader.JWW_LT_NAMES[n];
    if (n >= 30 && n <= 62 && hdrTypes && hdrTypes[n]) return 'JWW_SXF' + (n - 30);
    return '';
  }
  /** 線種の形 (用紙の mm。正 = 線、負 = 空き)。【変更 0.1034】見出しに線種の設定があれば、それで置き換える */
  static jwwLineTypes(hdrTypes: Record<number, number[]> = {}) {
    const t: Record<string, number[]> = {
      "JWW_DOT1": [1.0, -0.7],                       // 点線1 (細かい)
      "JWW_DOT2": [2.0, -1.0],                       // 点線2
      "JWW_DOT3": [4.0, -1.5],                       // 点線3 (粗い)
      "JWW_CHAIN1": [6.0, -1.0, 0.5, -1.0],          // 一点鎖1
      "JWW_CHAIN2": [10.0, -1.5, 1.0, -1.5],         // 一点鎖2
      "JWW_CHAIN3": [6.0, -1.0, 0.5, -1.0, 0.5, -1.0],   // 二点鎖1
      "JWW_CHAIN4": [10.0, -1.5, 1.0, -1.5, 1.0, -1.5],  // 二点鎖2
      "JWW_AUX": [0.5, -1.0]                         // 補助線種
    };
    // 倍長線種 6〜9 は一点鎖2・二点鎖1・二点鎖2・補助線種の 2 倍の長さ
    t["JWW_W6"] = t["JWW_CHAIN2"].map(v => v * 2);
    t["JWW_W7"] = t["JWW_CHAIN3"].map(v => v * 2);
    t["JWW_W8"] = t["JWW_CHAIN4"].map(v => v * 2);
    t["JWW_W9"] = t["JWW_AUX"].map(v => v * 2);
    for (const k of Object.keys(hdrTypes)) {
      const n = Number(k), name = JwwReader.lineTypeName(n, hdrTypes);
      if (name && hdrTypes[n].length >= 2) t[name] = hdrTypes[n];
    }
    return t;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.758】線色 0〜9 の既定の描き方 (印刷向け。白い地で読みやすい) と、jw_cad の画面表示色の既定値 (見出しが読めない図面に使う。
  // 見本の .jww は版 2.30〜7.00 のすべてがこの値)。0 は背景色
  static JWW_PRINT_COLORS = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
  static JWW_SCREEN_COLORS = ["#ffffff", "#00c0c0", "#000000", "#00c000", "#c0c000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#c0c0c0"];
  /** 線色 0〜9 の既定の線の太さ (mm)。見出しに線色ごとの線幅が無いときに使う。【変更 0.1481】readCDataBase の中の表を外に出し、JWC (jwc.ts) も使う */
  static JWW_PEN_MM = [0.13, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 0.40, 0.13];
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.1035】図形の一覧・部分図の一覧・同梱画像と、部分図の展開・レイヤ。0.1034 までは parse の中。JWS (図形登録のファイル) と共通にした
   */
  static readBody(reader: JwwBinaryReader, version: number, entityCount: number, hidden: Set<string>, withImages: boolean) {
    const mfc = new MfcClassTracker();
    reader.useTape(jwwTape(reader.view.buffer as ArrayBuffer, 1, reader.position(), version, entityCount));   // 【追加 0.6961】図形・部分図・画像の一覧は部品が先に読む
    let entities: CadEntity[] = [];
    const blocks: Record<string, CadBlock> = {};
    let listDone = true;   // 【追加 0.1031】図形の一覧を終わりまで読めたか (読めなければ後ろの部分図・画像の場所が分からない)
    reader.d25 = undefined;
    for (let i = 0; i < entityCount; i++) {
      // 【修正 0.185】途中で切れたファイルでは、ここで例外になり全部の図形を失っていた。読めた分で止める。
      let className;
      try { className = JwwReader.readMfcClassTag(reader, mfc); } catch (e) { jwwSkip("JwwReader.readMfcClassTag", e, reader); listDone = false; break; }
      if (!className) continue;   // 【変更 0.1030】空のオブジェクトは番号を使わない (0.1029 までは 1 つ進めていた)
      try {
        JwwReader.parseEntityInto(reader, className, version, entities);
      } catch (e) {
        jwwSkip("JwwReader.parseEntityInto", e, reader);   // 【追加 0.858】途中で打ち切ったことを記録する (0.857 までは黙って止めた)
        listDone = false;
        break;
      }
    }
    // 【追加 0.4303】2.5D の文字は図形の一覧の分だけ (部分図の中の文字は部分図の中の位置なので使わない)
    const d25 = reader.d25 || [];
    reader.d25 = undefined;
    // 【重大バグ修正】jw_cadは印刷設定等のアプリケーション内部設定を、
    // CDataMoji(テキスト)エンティティとしてy=-1000という固定の特殊座標に
    // 埋め込んで保存することがある(実データで確認: 「Printer_Orientation = 0」
    // 「View_Direct2d = 0」等)。これは可視の図面内容ではなく、jw_cad自身も
    // 画面上には表示しない。以前はこれをそのまま図面エンティティとして扱って
    // いたため、図面全体のバウンディングボックス計算がy=-1000まで異常に拡大され、
    // 本来1ページに収まるはずの図面が「複数ページへの分割が必要」と誤判定され、
    // かつ分割後の各ページが最小カバレッジ閾値を満たせず全ページが棄却される
    // (=画面が真っ白になる)という致命的なバグを引き起こしていた。
    entities = entities.filter(e => !(e instanceof CadText && e.position().y === -1000 && /^[A-Za-z][A-Za-z0-9_]*\s*=\s*-?[\d.]+$/.test(e.text())));
    const blocksDone = JwwReader.parseBlockDefinitions(reader, mfc, blocks, version);
    // 【追加 0.1031】画像。版 700 からは部分図の後ろに同梱の画像ファイルが続く。画像を置く「^@BM」の文字は枠に替え、本体は表示のときに描く
    const images = version >= 700 && listDone && blocksDone && withImages ? JwwReader.readImageList(reader) : [];
    reader.useTape(null);
    const rasters = JwwReader.placeImages(entities, blocks, images);
    JwwReader.applyTextHeightCorrection(entities, blocks);
    const expanded = [];
    const toRemove = new Set();
    const expand = DocumentPostProcessor.expandBudget();   // 【変更 0.439】図面全体で数える
    // すべての CadInsert (寸法ブロック・一般ブロック含む) を1回のループで展開する
    // 【追加 0.1234】Jw_cad は裏返して置いた部分図の文字を裏返さない (向きだけ裏返す)。展開のあいだだけその扱いにする
    DocumentPostProcessor._textUnmirrored = true;
    try {
      for (const e of entities) {
        if (e instanceof CadInsert) {
          const b = blocks[e.blockName()];
          if (b) {
            for (const x of expand(e, b, blocks)) expanded.push(x);   // 【修正 0.185】
            toRemove.add(e);
          }
        }
      }
    } finally {
      DocumentPostProcessor._textUnmirrored = false;
    }
    entities = entities.filter(e => !toRemove.has(e)).concat(expanded);
    // 【修正 0.872】寸法の文字の重複除去は呼ばない。JWW に寸法ブロックは無く (寸法データは文字を 1 つだけ持つ)、0.871 までは面積表の同じ値の行などを消していた
    // (見本の mensekihyo.jww で 48 個のうち 4 個。0.848 のレビュー C3)
    const layers: Record<string, CadLayer> = {
      "0": CadLayer.defaultLayer()
    };
    for (const e of entities) {
      const ln = e._props.layerName;
      if (!layers[ln]) layers[ln] = new CadLayer(ln, CadColor.byIndex(7), !hidden.has(ln), true);
    }
    return { entities, blocks, rasters, layers, d25 };
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4302】同じ位置に置かれた違う文字 (消し忘れの文字の上に新しい文字を書いた所。soul の jww-reader の罠 6)。
   * Jw_cad の画面では後から書いた文字が上に重なり、人には見分けにくい。どちらが正しいかは決められないので、属性の欄で知らせるだけにする。
   * 同じレイヤで、位置 (始点、用紙の mm) と角度が同じで、中身 (前後の空白を除く) が違う文字の組を数える。隠すレイヤの文字・空の文字は数えない。
   * 中身まで同じ二重書き (他の CAD から写した図面に多い) は見た目が変わらないので数えない。
   * 違うレイヤの同じ位置は数えない (レイヤを切り替えて見せる図面がある。ezjww の見本 Test5.jww はレイヤごとに違う文字を同じ位置に置く)
   */
  static overlappingTexts(entities: CadEntity[], hidden: Set<string>): { count: number; samples: string[][] } {
    const at = new Map<string, Set<string>>();
    for (const e of entities) {
      if (!(e instanceof CadText) || hidden.has(e._props.layerName)) continue;
      const t = e.text().trim();
      if (!t) continue;
      const p = e.position();
      const key = e._props.layerName + '|' + Math.round(p.x * 1000) + ',' + Math.round(p.y * 1000) + ',' + Math.round((e.rotation() || 0) * 1000);
      let set = at.get(key);
      if (!set) at.set(key, set = new Set());
      set.add(t);
    }
    const samples: string[][] = [];
    let count = 0;
    for (const set of at.values()) {
      if (set.size < 2) continue;
      count++;
      if (samples.length < 5) samples.push([...set].slice(0, 3));
    }
    return { count, samples };
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1033】用紙の大きさのコード。0〜4 は A0〜A4、8〜11 は 2A〜5A (どれも横長。zumen の jww.md と同じ)。
   * 5〜7 と 12 以上 (10m・50m・100m など) は用紙の大きさが無いものとして、今までどおり用紙に並べない。0.1032 までは 0〜4 だけ
   */
  static paperSize(code: number): { w: number; h: number; name: string } | null {
    const t: Record<number, [number, number, string]> = {
      0: [1189, 841, 'A0'], 1: [841, 594, 'A1'], 2: [594, 420, 'A2'], 3: [420, 297, 'A3'], 4: [297, 210, 'A4'],
      8: [1682, 1189, '2A'], 9: [2378, 1682, '3A'], 10: [3364, 2378, '4A'], 11: [4756, 3364, '5A']
    };
    const v = t[code];
    return v ? { w: v[0], h: v[1], name: v[2] } : null;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1033】レイヤの名前 (図形の layerName と、レイヤの一覧に出る名前)。Jw_cad の画面と同じ 16 進の「グループ-レイヤ」に、
   * 見出しのレイヤ名とグループ名を付ける (例「0-1 外形線 (平面)」)。名前の無いものは番号だけ。0.1032 までは「G0-L1」で名前を出さなかった
   */
  static layerKeys(layerNames: string[], groupNames: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let g = 0; g < 16; g++) for (let l = 0; l < 16; l++) {
      const ln = (layerNames[g * 16 + l] || '').trim(), gn = (groupNames[g] || '').trim();
      let k = g.toString(16).toUpperCase() + '-' + l.toString(16).toUpperCase() + (ln ? ' ' + ln : '') + (gn ? ' (' + gn + ')' : '');
      if (seen.has(k)) k += ' #' + (g * 16 + l);   // 起こらないはず (番号が先頭にあるので)
      seen.add(k);
      out.push(k);
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.1033】見出しを読む (0.758〜0.1032 は readHeaderColors で色の表だけ)。色の表に加えて、レイヤ名 256・グループ名 16 と、
   * 版 700 では見出しの終わりの位置 (ezjww の header_end_v700 と同じ並び。図形の無い図面で図形の一覧を見つけるのに使う)。
   * 読めない所があれば、そこまでに読めたものを返す。
   * 【追加 0.758 の説明】jwdatafmt.txt の見出しの並びのとおり先頭から順に読み、画面表示色 (色番号 0〜9) と、Ver4.20 以降は
   * SXF 対応拡張線色の画面表示色 (0〜256) を取る。図形の読み (途中を飛ばして図形の始まりを探す) とは別の読み手で読むので、
   * ここが失敗しても図形は今までどおり読める。色の値 (COLORREF = 0x00BBGGRR) が色として有り得ないときは色の表を null (既定の色を使う)
   */
  static readHeader(buffer: ArrayBuffer, enc: 'cp932' | 'utf-8' = 'cp932'): JwwHeaderInfo {
    const info: JwwHeaderInfo = { colors: null, layerNames: [], groupNames: [], end: -1, ev: { nonAscii: 0, utf8Valid: 0, seq: 0, anomalies: 0 }, lineTypes: {}, lineTypeNames: {} };
    try {
      const r = new JwwBinaryReader(buffer, enc);
      r.useTape(jwwTape(buffer, 0, 0, 0, 0));   // 【追加 0.6961】
      r.setPosition(8);
      const ver = r.readDword();
      r.readCString(true);                              // ファイルメモ (図形の一覧の側で読み、証拠に数える)
      r.readDword(); r.readDword();                     // 図面サイズ、書込レイヤグループ
      r.setPosition(r.position() + 16 * 148);           // レイヤグループ・レイヤ状態
      for (let i = 0; i < 14 + 5 + 1; i++) r.readDword();   // ダミー 14、寸法関係の設定 5、ダミー 1
      const maxDraw = r.readDword();                     // 線描画の最大幅 (負の値は線幅の単位が mm の分数)
      const width100 = maxDraw < 0;
      // 【追加 0.7432】線幅の単位。-1〜-100 は「1/N mm」(N = 値の大きさ。Jw_cad の設定の欄「線幅の単位 (1/Nmm:-1〜-100)」に
      // 入れた値がそのまま書かれる)、ほかの負の値 (「線幅を 1/100mm 単位とする」で書かれる -201〜-300・-401〜-500 など) は 1/100 mm。
      // 0.7431 までは負ならすべて 1/100 mm にしていた (jwwkit の Jw_cad 10.03.6 で確かめた見本: -13 の図面は線幅を 1/13 mm で持つ)
      const widthDiv = maxDraw < 0 ? (maxDraw >= -100 ? -maxDraw : 100) : 0;
      r.readDouble(); r.readDouble(); r.readDouble();   // プリンタ出力範囲の原点、倍率
      r.readDword(); r.readDword();                     // プリンタ 90° 回転など、目盛設定モード
      for (let i = 0; i < 5; i++) r.readDouble();       // 目盛の最小間隔・間隔 X Y・基準点 X Y
      const names: string[] = [];
      for (let i = 0; i < 16 * 16 + 16; i++) names.push(r.readCString());   // レイヤ名、レイヤグループ名
      // 名前と文字コードの証拠は、続く画面表示色が色として読めたとき (並びが合っていたとき) だけ使う。見出しの短い図面で図形の所を名前と読まない
      r.readDouble(); r.readDouble(); r.readDword(); r.readDouble();   // 日影計算の条件
      if (ver >= 300) { r.readDouble(); r.readDouble(); }   // 天空図の条件
      info.d25mm = r.readDword() !== 0;                 // 2.5D の計算単位 (0 以外は mm)。【変更 0.4303】立体の線 (jww-25d) に使う
      // 【変更 0.1233】保存時の画面倍率と原点、範囲記憶倍率と基準点、マークジャンプ (倍率・原点 X Y・版 3.00 からレイヤグループ) を覚える
      const views: Array<{ scale: number; x: number; y: number; g?: number }> = [];
      for (let i = 0; i < 2; i++) views.push({ scale: r.readDouble(), x: r.readDouble(), y: r.readDouble() });
      if (ver >= 300) for (let n = 0; n < 8; n++) views.push({ scale: r.readDouble(), x: r.readDouble(), y: r.readDouble(), g: r.readDword() });
      else for (let n = 0; n < 4; n++) views.push({ scale: r.readDouble(), x: r.readDouble(), y: r.readDouble() });   // マークジャンプ
      info.views = views;
      let mojiBG = 0, mojiPad = 0;
      if (ver >= 300) { r.readDouble(); r.readDouble(); r.readDouble(); r.readDword(); r.readDouble(); r.readDouble(); mojiPad = r.readDouble(); mojiBG = r.readDword(); }   // 文字の描画状態 (【変更 0.1231】最後の値は文字を最後に描くか・文字の背景)
      for (let i = 0; i < 11; i++) r.readDouble();      // 複線間隔 10、両側複線の留線出
      const hex = colorrefHex;   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
      const ok = (c: number) => c >>> 0 <= 0xFFFFFF;
      const screen: string[] = [];
      for (let n = 0; n <= 9; n++) {
        const c = r.readDword(); r.readDword();         // 画面表示色、線幅
        if (!ok(c)) return info;
        screen.push(hex(c));
      }
      let ext: string[] | null = null;
      info.colors = { screen, ext, width100, widthDiv };
      info.layerNames = names.slice(0, 256);
      info.groupNames = names.slice(256);
      info.ev = r.ev;
      // 【追加 0.1034】プリンタ出力の線幅 (線色 0〜9) と線種 2〜9・ランダム線 11〜15・倍長線種 16〜19 (ezjww の parse_display_settings と同じ。版 3.00 から)
      let pens: number[] | null = null, dpi = 0;
      const flags: number[] = [];
      const pattern = () => ({ pattern: r.readDword() >>> 0, unit: r.readDword(), pitch: r.readDword(), printerPitch: r.readDword() });
      // 【変更 0.1232】版 3.00 より前の図面でも読む (jwdatafmt.txt・JwwExchange とも版の条件が無い。jwwkit が版 2.30 の図面で確かめた並びとも合う)。
      //   0.1231 までは版 3.00 からとしていたので、古い図面の線色ごとの線幅と線種の形を使っていなかった。並びのずれは線種の形の確かめで見る
      const tenMm: number[] = [];
      {
        pens = [];
        const prt: string[] = [];
        for (let n = 0; n <= 9; n++) { const c = r.readDword(); pens.push(r.readDword()); tenMm.push(r.readDouble()); prt.push(ok(c) ? hex(c) : ''); }   // プリンタ出力色、線幅、実点の半径
        const std: JwwLinePattern[] = [], dbl: JwwLinePattern[] = [];
        for (let i = 0; i < 8; i++) std.push(pattern());
        const rand: Array<{ pattern: number; wide: number; pitch: number; prtWide: number; prtPitch: number }> = [];
        for (let i = 0; i < 5; i++) rand.push({ pattern: r.readDword() >>> 0, wide: r.readDword(), pitch: r.readDword(), prtWide: r.readDword(), prtPitch: r.readDword() });   // ランダム線 (形・振幅・ピッチ・プリンタの振幅・ピッチ)
        for (let i = 0; i < 4; i++) dbl.push(pattern());
        const plausible = [...std, ...dbl].every(x => x.unit >= 1 && x.unit <= 32);   // 並びがずれた見出しはでたらめな数になる (ezjww の is_plausible)
        if (!plausible) pens = null;
        if (plausible) {
          std.forEach((x, i) => { info.lineTypes[2 + i] = JwwReader.patternMm(x); });
          dbl.forEach((x, i) => { info.lineTypes[16 + i] = JwwReader.patternMm(x); });
          // 【追加 0.1233】ランダム線 1〜5 (線種 11〜15) の形と画面の振幅・ピッチ (ドット)。でたらめな値は使わない (実線のまま)
          if (rand.every(x => x.wide >= 0 && x.wide <= 50 && x.pitch >= 1 && x.pitch <= 200)) info.randomLines = rand.map(x => ({ pattern: x.pattern, wide: x.wide, pitch: x.pitch }));
        }
        // 実点の描画〜表示のみレイヤの指定 11 個。最後は版 6.00 から、ドットの線幅の dpi (10 台なら 300、20 台なら 600)。【変更 0.1231】版 4.20 より前も読む (jwdatafmt.txt では版の条件が無い)
        for (let i = 0; i < 11; i++) flags.push(r.readDword());
        // 【追加 0.3402】カラー印刷 (6 番目)・表示のみレイヤのグレー出力 (10 番目)・表示のみレイヤを出力しない (11 番目の一位。十位は dpi)
        if (plausible) info.print = { color: flags[5] === 1, gray: flags[9] === 1, noDispOnly: (flags[10] >>> 0) % 10 === 1, printColors: prt };
        // 【追加 0.1231】描く順 (JwwExchange・jwdatafmt.txt の見出しの並びのとおり)。3 番目の値 (BitMap・ソリッドを最初に描画) の一位が
        //   1 なら画像とソリッド、2 ならソリッドだけを先に描き、十位がその中の順 (0 レイヤ順・3 レイヤ逆順、+1 色順・+2 色逆順、6 印刷の設定順)。
        //   文字の描画状態の十位が 1 なら文字 (寸法・部分図の中の文字も) を最後に描く。並びが合っていない見出し (線種の形がでたらめ) では使わない
        if (plausible && flags[2] >>> 0 < 100 && mojiBG >>> 0 < 100) {
          info.order = { first: flags[2] % 10, solidOrder: Math.floor(flags[2] / 10), textLast: Math.floor(mojiBG / 10) % 10 === 1 };
          // 【追加 0.1232】文字の描画状態の一位: 2 文字の輪郭を背景色で描く・3 文字列の範囲を背景色で描く (増寸法 mm。版 4.05 から)
          const bg = mojiBG % 10;
          if ((bg === 2 || bg === 3) && Number.isFinite(mojiPad) && mojiPad >= 0 && mojiPad < 100) info.textBg = { mode: bg, pad: mojiPad };
          // 【追加 0.1232】2 番目の値 (実点をプリンタ出力時、指定半径で書く) が 0 でなければ、線色ごとの実点の半径 (mm) で点を描く
          if (flags[1] && tenMm.every(v => Number.isFinite(v) && v >= 0 && v <= 100)) info.pointMm = tenMm;
        }
      }
      if (ver >= 420) {
        dpi = flags[10] >= 10 && flags[10] <= 19 ? 300 : flags[10] >= 20 && flags[10] <= 29 ? 600 : 0;
        for (let i = 0; i < 5; i++) r.readDword();      // 作図時間、2.5D の視点の設定と水平角 (Ver2.23 以降)
        for (let i = 0; i < 5 + 4; i++) r.readDouble();   // 2.5D の視点 (Ver2.23 以降)、長さ・矩形・半径の最終値 (Ver2.25 以降)
        r.readDword(); r.readDword();                   // ソリッドの任意色 (Ver2.30 以降)
        ext = [];
        for (let n = 0; n <= 256; n++) {
          const c = r.readDword(); r.readDword();       // SXF 対応拡張線色の画面表示色、線幅
          if (!ok(c)) { ext = null; break; }
          ext.push(hex(c));
        }
        info.colors.ext = ext;
      }
      // 【追加 0.1034】線色ごとのプリンタ出力の線幅 (mm)。1/100mm 単位の図面はそのまま、ドットの図面は記録した dpi で換算する。
      //   dpi の分からない図面 (版 6.00 より前) は、今までの線色ごとの既定の太さのまま (ezjww の printer_width_mm と同じ)
      const toMm = (w: number) => (w > 0 && w <= JWW_PEN_WIDTH_MAX ? (width100 ? w / widthDiv : dpi ? w * 25.4 / dpi : 0) : 0);
      if (pens) info.penMm = pens.map(toMm);
      if (ver >= 420 && ext) {
        const skip = (n: number) => { if (n > r.remaining()) throw new FormatError('JWW の記録がファイルの終わりを越えています (途中で切れています)'); r.setPosition(r.position() + n); };
        // SXF 対応拡張線色の名前、プリンタ出力色・線幅・点半径 (線色 100〜356)
        const extW: number[] = [];
        const extTen: number[] = [];
        for (let n = 0; n <= 256; n++) { r.readCString(true); r.readDword(); extW.push(r.readDword()); extTen.push(r.readDouble()); }
        if (info.pointMm && extTen.every(v => Number.isFinite(v) && v >= 0 && v <= 100)) info.pointExtMm = extTen;   // 【追加 0.1232】
        // SXF 対応線種 30〜62 のパターン、名前・区切りの数・長さ (用紙の mm) 10 個
        const sxfP: JwwLinePattern[] = [];
        for (let n = 0; n < 33; n++) sxfP.push(pattern());
        const sxf: Array<{ name: string; mm: number[] }> = [];
        for (let n = 0; n < 33; n++) {
          const name = r.readCString(true), segs = r.readDword();
          const len: number[] = [];
          for (let i = 0; i < 10; i++) len.push(r.readDouble());
          if (segs > 10 || len.some(v => !Number.isFinite(v) || v < 0)) { sxf.push({ name, mm: [] }); continue; }   // 【変更 0.12451】その欄だけ形なしに
          sxf.push({ name, mm: len.slice(0, segs) });
        }
        info.penExtMm = extW.map(toMm);
        sxf.forEach((x, n) => {
          const seg = x.mm.length >= 2 ? x.mm : (sxfP[n].unit >= 1 && sxfP[n].unit <= 32 ? JwwReader.patternMm(sxfP[n]).map(Math.abs) : []);
          if (seg.length >= 2 && seg.some(v => v > 0)) info.lineTypes[30 + n] = seg.map((v, i) => (i % 2 ? -v : v));
          if (x.name) info.lineTypeNames[30 + n] = x.name;
        });
        {   // 【変更 0.12451】版 4.20 から
          skip(10 * 28 + 32 + 16 + 4 + 48);            // 文字の大きさの既定 10 種、文字の位置の整理など
          info.end = r.position();
        }
      }
    } catch (e) {
      ParseWarn.skip("JwwReader.readHeader", e);
    }
    return info;
  }
  // -------------------------------------------------------------------------------------------------
  static readCDataBase(reader: JwwBinaryReader, version: number, isText = false) {
    reader.readDword();   // 曲線属性番号 (使わない。読み進めるだけ)
    // 【修正 0.604】jwdatafmt.txt の CData::Serialize のとおり BYTE 線種・WORD 線色 で読む (コードレビュー_0602 の R1)。
    // 0.603 までは「属性・色・線種」の 3 バイトと読み、線種は線色の上位バイト (いつも 0) になって、破線もすべて実線で描いていた。
    // 点 (CDataTen) では線種の BYTE が 100 のとき印つき。その判定に使うので penAttr にも線種の BYTE を入れる。
    // 線色 100 以上は SXF の拡張線色 (番号 - 100)。
    const lineStyle = reader.readUByte(),
      colorNum = reader.readWord();
    const penAttr = lineStyle;
    const width = version >= 351 ? reader.readWord() : 0;
    const layerNum = reader.readWord(),
      layerGroupNum = reader.readWord();
    // 【変更 0.1263】属性のフラグ。文字では 0x20 が縦字 (Jw_cad 9 で「縦字」に印を付けて書いた見本で確かめた。書体名には「@」が付かない)
    reader.lastFlag = reader.readWord();
    const pen = colorNum >= 100 ? colorNum - 100 : colorNum;
    let lwMm = JwwReader.JWW_PEN_MM[pen] || 0.18;
    // 【追加 0.1034】見出しの線色ごとのプリンタ出力の線幅 (1/100mm 単位か、記録した dpi のドット)。Jw_cad は図形の線幅が 0 なら線色の線幅で印刷する。
    //   0.1033 までは見出しを見ずに、線色ごとの決まった太さ (上の表) にしていた
    const hp = reader.hdr ? (colorNum >= 100 ? reader.hdr.penExtMm?.[colorNum - 100] : reader.hdr.penMm?.[colorNum]) : 0;
    if (hp && hp > 0) lwMm = hp;
    // 【追加 0.758】図形ごとの線幅 (線色幅 WORD)。見出しが「線幅を 1/100mm 単位とする」の図面で 0 でないときだけ、値 ÷ 100 mm を使う
    // (0 は線色ごとの幅)。1/100mm 単位でない図面での値の意味は仕様から読み取れないので使わない。文字ではこの WORD は寸法値設定の印
    if (!isText && width > 0 && reader.colors && reader.colors.width100) lwMm = width / (reader.colors.widthDiv || 100);   // 【変更 0.7432】1/N mm
    const lineType = JwwReader.lineTypeName(lineStyle, reader.hdr?.lineTypes);   // 【変更 0.1034】SXF 対応線種 30〜62 も (見出しに形があるもの)
    // 【変更 0.758】線色 0〜9 は今までどおり印刷向けの色 (1〜7 は黒、8 は灰、9 は薄灰) にし、jw_cad の画面の色を jwwScreenColor に持つ
    // (設定で切り替える)。線色 100 以上の SXF の拡張線色は、見出しの拡張線色の表 (無ければ SXF の標準 16 色) から引く。
    // 0.670 までは番号から 100 を引いて 0〜9 の表に当てていたので、SXF の赤も黒になり、白 (8) と牡丹 (9) は灰になっていた。
    let color: string;
    let screen: string | null = null;
    if (colorNum >= 100) {
      const ext = reader.colors && reader.colors.ext;
      color = (ext && ext[pen]) || SxfConstants.colorByIndex(pen);
    } else {
      color = JwwReader.JWW_PRINT_COLORS[pen] || "#000000";
      // 【追加 0.3402】「カラー印刷」の図面は、線色 1〜8 の印刷向けの色を見出しのプリンタ出力色にする (Jw_cad がその色で印刷する)。
      //   0.3401 までは、どの図面も黒 (8・9 は灰)
      const pc = reader.hdr?.print;
      if (pc && pc.color && pen >= 1 && pen <= 8 && pc.printColors[pen]) color = pc.printColors[pen];
      screen = ((reader.colors && reader.colors.screen) || JwwReader.JWW_SCREEN_COLORS)[pen] || null;
    }
    // jw_cad にも ByLayer は無いので明示色として保持する
    const props = EntityProperties.of(reader.layerKey(layerGroupNum, layerNum), CadColor.fromHex(color, CadColor.RGB), lineType, lwMm);
    if (screen && screen !== color) props.jwwScreenColor = CadColor.fromHex(screen, CadColor.RGB);
    props.penAttr = penAttr;
    props.penNumber = colorNum;   // 【変更 0.758】ファイルの線色番号のまま (ソリッドの任意色 10 の判定に使う。拡張線色 110 を 10 と取り違えない)
    return props;
  }
  // -------------------------------------------------------------------------------------------------
  static parseEntityInto(reader: JwwBinaryReader, className: string, version: number, entities: CadEntity[]) {
    if (className === "CDataSunpou") {
      JwwReader.readCDataBase(reader, version);
      entities.push(JwwReader.parseCDataSen(reader, version));
      const text = JwwReader.parseCDataMoji(reader, version);
      if (text.text()) entities.push(text);
      // 【追加 0.602】Ver4.20 以降の寸法データは、文字のあとに続きがある (jwdatafmt.txt の CDataSunpou::Serialize)。
      // SXF のモード (WORD)、補助線 1・2 (線)、矢印の点 1・2 と基準点 1・2 (点)。
      // 以前は読まずに止めていたので、SXF 形式の寸法が入った図面では最初の寸法で読みがずれていた。
      if (version >= 420) {
        reader.readWord();   // m_bSxfMode
        for (let i = 0; i < 2; i++) {
          const ho = JwwReader.parseCDataSen(reader, version);
          if (ho.start().x !== ho.end().x || ho.start().y !== ho.end().y) entities.push(ho);
        }
        // 【変更 0.604】点 4 つのうち前の 2 つは矢印 (線種 100 の印つきの点)。ほかの印つきの点と同じに点として描く (コードレビュー_0602 の R2)。
        // 後ろの 2 つ (基準点) は位置合わせのため読むだけで描かない
        for (let i = 0; i < 4; i++) {
          const t = JwwReader.parseCDataTen(reader, version);
          if (i < 2 && t && (Array.isArray(t) || t.properties().penAttr === 100)) { if (Array.isArray(t)) entities.push(...t); else entities.push(t); }   // 【変更 0.4101】矢印は形で   // 【変更 0.872】印つきの点だけ (実点を返すようにしたので、ここは今までと同じものに限る)
        }
      }
    } else {
      const e = JwwReader.parseEntity(reader, className, version);
      if (Array.isArray(e)) entities.push(...e);   // 【追加 0.4101】点の矢印・点マーカー (形の図形がいくつか)
      else if (e) entities.push(e);
    }
  }
  // -------------------------------------------------------------------------------------------------
  static parseEntity(reader: JwwBinaryReader, className: string, version: number) {
    if (className === "CDataSen") return JwwReader.parseCDataSen(reader, version);
    if (className === "CDataMoji") return JwwReader.parseCDataMoji(reader, version);
    if (className === "CDataEnko") return JwwReader.parseCDataEnko(reader, version);
    if (className === "CDataBlock") return JwwReader.parseCDataBlock(reader, version);
    if (className === "CDataTen") return JwwReader.parseCDataTen(reader, version);
    if (className === "CDataSolid") return JwwReader.parseCDataSolid(reader, version);
    throw new FormatError("JWW の知らない図形の種類です: " + className);   // 【変更 0.1301】0.1282 までは英語
  }
  // -------------------------------------------------------------------------------------------------
  static parseCDataSen(reader: JwwBinaryReader, version: number) {
    const p = JwwReader.readCDataBase(reader, version);
    return new CadLine(new Point2D(reader.readDouble(), reader.readDouble()), new Point2D(reader.readDouble(), reader.readDouble()), p);
  }
  // -------------------------------------------------------------------------------------------------
  static parseCDataMoji(reader: JwwBinaryReader, version: number) {
    const p = JwwReader.readCDataBase(reader, version, true);
    const flag = reader.lastFlag ?? 0;
    p.lineTypeName = '';   // 【追加 0.604】文字の線種の BYTE は基点の位置 (線種ではない)
    const sx = reader.readDouble(),
      sy = reader.readDouble(),
      ex = reader.readDouble(),
      ey = reader.readDouble();
    const kind = reader.readDword();   // 文字種 (1〜10。斜体・太字は 10000・20000 を足す)
    const sizeX = reader.readDouble(),
      sizeY = reader.readDouble();
    const spacing = reader.readDouble();   // 文字間隔
    const rot = reader.readDouble(); // 度 (CDataEnko・CDataBlock はラジアン)
    let fontName = reader.readCString(true);   // 【変更 0.1032】書体名は Jw_cad の表から写す文字列 (Wine でも CP932)
    reader.reread = false;
    const text = reader.readCString();
    const reread = reader.reread;
    // 【追加 0.1263】縦字 (属性のフラグの 0x20。書体名の頭の「@」も縦字として扱う)。0.1262 までは縦字も横書きで描いていた
    const vert = (flag & 0x20) !== 0 || fontName.startsWith('@');
    if (fontName.startsWith('@')) fontName = fontName.slice(1);
    // JWW の CDataMoji は文字の大きさを (sizeX, sizeY) = (幅, 高さ) で持つ。
    // 高さは sizeY をそのまま使う (LibreCAD と同じ)。
    // 【変更 0.1030】Jw_cad 10.03 から、文字の大きさにマイナスを入れられる (横がマイナスなら左右、縦がマイナスなら上下に裏返した文字)。
    //   大きさは絶対値で組み、裏返しは DXF の文字と同じ印 (mirror: 2 左右・4 上下。始点を軸に裏返す) で描く。
    //   0.1029 までは、縦がマイナスだと横の絶対値を高さにし、横がマイナスだと幅の比を 1 にして、裏返さずに描いていた。
    const mirror = (sizeX < 0 ? 2 : 0) | (sizeY < 0 ? 4 : 0);
    const ax = Math.abs(sizeX);
    let h = Math.abs(sizeY);
    if (!(h > 0)) h = ax;
    if (!(h > 0)) h = 2.5;
    const t = Object.assign(new CadText(new Point2D(sx, sy), h, text, rot, 1.0, fontName, 0, 0, new Point2D(sx, sy), p), { literal: true });   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
    t.jwwCell = true;   // 【追加 0.3403】始点は字の枠の下の端
    if (jwwHasEmbed(text)) t.jwwEmbed = 1;   // 【追加 0.3405】埋め込み文字 (縮尺は読み終えてからレイヤグループの縮尺にする)
    if (mirror) t.mirror = mirror;
    if (flag & 0x8000) (reader.d25 ||= []).push({ layer: p.layerName, x: sx, y: sy, text });   // 【追加 0.4303】2.5D の高さ・奥行の文字
    // 【追加 0.1232】斜体・太字 (jwdatafmt.txt の CDataMoji::Serialize の例のとおり、斜体 +10000・太字 +20000。説明の文は逆に書いてあるが、
    //   例のコードの方に合わせた。0.1231 までは描き分けなかった)。斜体は 15° 傾ける
    const style = Math.floor((kind >>> 0) / 10000);
    if (style >= 1 && style <= 3) {
      if (style & 1) t.oblique = 15;
      if (style & 2) t.bold = true;
    }
    // 【追加 0.1234】末尾を「・」で埋めた文字 (均等割付) は、「・」を除いた字を始点から終点までに割り付ける (DXF のフィット と同じ描き方)。
    //   jww-tools (MIT) が Jw_cad 自身の DXF 出力と同じにしている扱い。残りが空白だけ・始点と終点が同じなら今までどおり
    const fit = vert || reread ? null : JwwReader.evenSpread(text);
    if (fit !== null && (ex !== sx || ey !== sy)) {
      t.txt = fit;
      t.ha = 5;
      t.alignPt = new Point2D(ex, ey);
      t.wf = ax > 0 && ax / h > 0.1 && ax / h < 10 ? ax / h : 1;
      return t;
    }
    if (!vert) JwwReader.applySpecial(t, JwwReader.penPalette(reader));   // 【追加 0.3401】特殊文字 (^u など)。【変更 0.3404】^$n の色は図面の線色
    JwwReader.applyTextPitch(t, ax, h, spacing, Math.hypot(ex - sx, ey - sy));
    if (vert) JwwReader.toVertical(t, ax, h);
    return t;
  }
  // 【追加 0.1263】Jw_cad の縦字を、描画の縦書き (isVert。字を上から下へ積む) に直す。Jw_cad の縦字は、文字の角度の向きへ字を送り、
  //   全角の字は角度 + 90° を上にして立てる (角度 -90° = 垂直で、ふつうの縦書き)。字の枠は横書きと同じで、始点から角度の向きに
  //   文字列の長さ、角度 + 90° の向きに字の幅。描画の縦書きは角度 0° で下へ積むので、角度に 90° を足し、始点を枠の上の左にして積む。
  //   半角の字は寝かせて (右へ 90° 回して) 半分の送りで描く (halfSp。Jw_cad の画面と同じ)
  static toVertical(t: CadText, sizeX: number, h: number) {
    const unit = sizeX > 0 ? sizeX : h;
    t.isVert = true;
    t.rot = t.rot + 90;
    t.ha = 0;
    t.va = 3;
    // 縦書きは字を下へ積むので、横の伸び (wf) は字送りに掛けず、文字列の長さ・字間を図面の長さに戻す (字は高さ h の正方の枠で描く)
    if (Number.isFinite(t.fitW) && t.fitW > 0) t.fitW *= t.wf;
    if (Number.isFinite(t.fitSp) && t.fitSp > 0) t.fitSp *= t.wf;
    t.wf = 1;
    t.halfSp = true;
    if (!(Number.isFinite(t.fitW) && t.fitW > 0)) {
      const full = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x100 && !/[\uFF61-\uFF9F]/.test(ch);
      t.fitW = Array.from(t.text()).reduce((a, ch) => a + (full(ch) ? 1 : 0.5) * unit, 0);
    }
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.3401】Jw_cad の特殊文字 (^u 上付き・^d 下付き・^o 重ね文字・末尾の ^1〜^9 など、jww-special.ts) を描く字の並びに直す。
   *  文字は印を除いたもの (探す・調べるもこの文字) にし、字の並びを jwwGlyphs に持たせる。横書きの文字だけ (縦字では Jw_cad も効かせない) */
  static applySpecial(t: CadText, pal?: { print: string[]; screen: string[] }) {
    if (t.txt.startsWith('^@')) return;   // 画像などの Jw_cad への指示 (placeImages)
    const lay = jwwSpecialLayout(t.txt);
    if (!lay) return;
    t.txt = lay.plain;
    t.jwwGlyphs = lay.glyphs;
    // 【追加 0.3404】^$1〜^$9 の文字色を、線色の印刷向けの色・Jw_cad の画面の色にする (図形の線色と同じ決め方。readCDataBase)
    const print = pal?.print || JwwReader.JWW_PRINT_COLORS, screen = pal?.screen || JwwReader.JWW_SCREEN_COLORS;
    for (const g of lay.glyphs) if (g.st?.pen) { g.st.c = print[g.st.pen] || '#000000'; g.st.cs = screen[g.st.pen] || g.st.c; }
  }
  /** 【追加 0.3404】線色 0〜9 の印刷向けの色 (カラー印刷ならプリンタ出力色) と画面の色 (見出しの画面の色。readCDataBase と同じ) */
  static penPalette(reader: JwwBinaryReader): { print: string[]; screen: string[] } {
    const print = JwwReader.JWW_PRINT_COLORS.slice();
    const pc = reader.hdr?.print;
    if (pc && pc.color) for (let n = 1; n <= 8; n++) if (pc.printColors[n]) print[n] = pc.printColors[n];
    return { print, screen: (reader.colors && reader.colors.screen) || JwwReader.JWW_SCREEN_COLORS };
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1234】均等割付の文字 (末尾が「・」の並び) なら「・」を除いた文字列、そうでなければ null (残りが空白だけのときも null) */
  static evenSpread(text: string): string | null {
    const m = /^(.*?)・+$/s.exec(text);
    if (!m || !m[1] || /^[ 　]*$/.test(m[1])) return null;
    return m[1];
  }
  /**
   * 【追加 0.616】文字の幅と字間。jw_cad は全角を横のサイズ、半角をその半分で送り、字間も半角のあとは半分にする。
   * 見本の文字 1,646 個のうち 1,595 個は、この送りの合計が始点から終点までの長さにちょうど合う。
   * 描画の等幅組み (SXF と同じ fitW・fitSp) に渡す。等幅組みは全角の幅を文字の高さとして組むので、
   * 横と縦の比を幅の係数 wf にし、長さと字間は wf で割っておく (描画で wf 倍に縮めるため)。
   * 長さは終点までの距離を使う (送りの合計と少し違う文字 ― Shift_JIS で 2 バイトの「×」や特殊文字 ― も終点に揃う)。
   */
  static applyTextPitch(t: CadText, sizeX: number, h: number, spacing: number, endDist: number) {
    const wf = sizeX > 0 && sizeX / h > 0.1 && sizeX / h < 10 ? sizeX / h : 1;
    t.wf = wf;
    const s = Array.from(t.text());
    if (s.length < 2 && !(spacing > 0)) return;   // 1 文字で字間も無いなら、組む必要がない
    let len = endDist;
    if (!(len > 0)) {
      // 終点が始点と同じとき (古い版など) は、送りの合計から決める
      const full = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x100 && !/[\uFF61-\uFF9F]/.test(ch);
      len = s.reduce((a, ch, i) => a + (full(ch) ? 1 : 0.5) * (sizeX + (i < s.length - 1 ? spacing : 0)), 0);
    }
    if (!(len > 0)) return;
    t.fitW = len / wf;
    if (spacing > 0) t.fitSp = spacing / wf;
    t.halfSp = true;
  }
  // -------------------------------------------------------------------------------------------------
  static parseCDataEnko(reader: JwwBinaryReader, version: number) {
    const p = JwwReader.readCDataBase(reader, version);
    const cx = reader.readDouble(),
      cy = reader.readDouble(),
      r = reader.readDouble();
    const sa = reader.readDouble(), // ラジアン (倍率は掛けない)
      arc = reader.readDouble(), // 開きの角度 (ラジアン、倍率は掛けない)
      rot = reader.readDouble(), // 傾き (ラジアン、倍率は掛けない)
      ecc = reader.readDouble(); // 扁平率 (倍率は掛けない)
    const full = reader.readDword();
    return JwwReader.enkoOutline(cx, cy, r, sa, arc, rot, ecc, full !== 0, p);
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.605】円・円弧・楕円の外形。円弧データと、外形だけで描く円のソリッドで使う (角度は弧度)
  static enkoOutline(cx: number, cy: number, r: number, sa: number, arc: number, rot: number, ecc: number, isFull: boolean, p: EntityProperties) {
    // 円か楕円の全周
    if (isFull) {
      if (Math.abs(ecc - 1.0) < 1e-6) {
        return new CadCircle(new Point2D(cx, cy), r, p);
      } else {
        // 楕円: 長軸は傾きの向き
        return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, 0, 2 * Math.PI, p);
      }
    } else {
      // 円弧か楕円の弧
      if (Math.abs(ecc - 1.0) < 1e-6) {
        // mathacad同様、負の角度になり得るケースに備えて剰余を二重に取る
        const norm = (deg: number) => (((deg % 360) + 360) % 360);
        let startDeg = norm((sa + rot) * 180 / Math.PI);
        let endDeg = norm((sa + arc + rot) * 180 / Math.PI);
        // 【重大バグ修正】arc(掃引角)は負値(時計回り)を取り得るが、start/endを
        // 独立に[0,360)へ正規化するとこの符号(方向)情報が失われ、負のarcを持つ
        // 円弧が常に補角側(本来と逆側、270°等)で描画されていた。SFC(arc_featureの
        // ps[7])・P21(TRIMMED_CURVEのsense_agreement)で見つかったのと同じ
        // 「方向情報の欠落」パターン。arcが負の場合は開始・終了をスワップすることで
        // 正しい掃引方向にする(実データ171件全てで180°超スイープが解消することを確認済み)。
        if (arc < 0) {
          const tmp = startDeg;
          startDeg = endDeg;
          endDeg = tmp;
        }
        return new CadArc(new Point2D(cx, cy), r, startDeg, endDeg, p);
      } else {
        // 【修正 0.209】負の開き角は始まりと終わりを入れ替える (円弧と同じ。逆側を描いていた)
        return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, arc < 0 ? sa + arc : sa, arc < 0 ? sa : sa + arc, p);
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  static parseCDataBlock(reader: JwwBinaryReader, version: number) {
    // 【重大修正】以前は bNum(double,8B)+dword+dword+insertPt(2×double)+scaleX+scaleY+rot で
    // 計56バイト読んでいたが、mathacadの実構造は rx,ry,sx,sy,rotation(5×double)+blockIndex(dword)
    // の計44バイト。ズレたままだとこのエンティティ以降の解析位置が全てずれ、
    // ファイル内に一つでもブロック挿入(CDataBlock)があると以降の図形が全て壊れる。
    const p = JwwReader.readCDataBase(reader, version);
    p.lineTypeName = '';   // 【追加 0.604】部品の線種は部品の中の図形が持つ
    const rx = reader.readDouble(),
      ry = reader.readDouble(); // block insertion point (基点)
    const sx = reader.readDouble(),
      sy = reader.readDouble(); // ブロックの倍率 (座標ではない)
    const rot = reader.readDouble(); // ラジアン
    const blockIndex = reader.readDword();
    return new CadInsert("BLOCK_" + blockIndex, new Point2D(rx, ry), sx, sy, rot * 180 / Math.PI, p);
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * Parses CDataTen (point data). Returns null for 仮点 (m_bKariten != 0, 印刷されない作図用の点).
   * Returns CadPoint for 実点 and for explicit point markers (penAttr==100).
   */
  static parseCDataTen(reader: JwwBinaryReader, version: number) {
    const p = JwwReader.readCDataBase(reader, version);
    const px = reader.readDouble(),
      py = reader.readDouble();
    const kariten = reader.readDword(); // 仮点の印 (m_bKariten。0 でなければ仮点)
    // 【重大修正】判定はisTemp(直後に読んだ無関係なDWORD)ではなく、CDataBase由来のpenAttrで行う。
    // mathacad: if (base.penAttr() == 100) のみ追加3フィールド(markerCode/rotation/scale)が存在する。
    // 【追加 0.1232】実点を指定半径で描く図面は、線色ごとの実点の半径 (mm) を持たせる
    if (reader.hdr?.pointMm) {
      const n = p.penNumber, mm = n >= 100 ? reader.hdr.pointExtMm?.[n - 100] : reader.hdr.pointMm[n];
      if (mm && mm > 0) p.pointMm = mm;
    }
    if (p.penAttr === 100) {
      const code = reader.readDword() | 0;   // 点コード (m_nCode)
      const rad = reader.readDouble();       // 表示角 (m_radKaitenKaku、ラジアン)
      const scale = reader.readDouble();     // 表示倍率 (m_dBairitsu)
      if (kariten !== 0) return null;   // 【追加 0.4101】仮点は印つきでも描かない
      return JwwReader.tenMarker(code, px, py, rad, scale, p);
    }
    // 【修正 0.872】仮点でない点 (実点) は描く。実点は印刷される図形で、寸法線の端・測点・基準点に使う。0.871 までは「通常の点は補助要素」として
    // 仮点かどうかを見ずに全部捨てていた (見本の 見本の平面例.jww で寸法線の端の 10 個。jw_cad が書いた同じ図面の SFC・DXF には点がある。0.848 のレビュー C10)。
    // 仮点 (印刷されない作図用の点) は今までどおり描かない
    if (kariten === 0) return new CadPoint(new Point2D(px, py), p);
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4101】点コードの付いた点 (矢印・点マーカー)。コードは SXF の矢印 (1〜11) と点マーカー (−1〜−7 = SXF の 1〜7) と同じ
   * (外部変形の書き出しの pt の cod の表。AFsoft の解説による) ので、SXF と同じ形 (SxfAnnot) で描く。表示角は矢印の先の向き・
   * マーカーの回転、表示倍率は大きさの倍率 (0 は 1)。0.4062 までは、どれも点として描いていた (SXF 形式の寸法の矢印も)。
   * 知らないコード・0 は今までどおり点
   */
  static tenMarker(code: number, x: number, y: number, rad: number, scale: number, p: EntityProperties): CadEntity | CadEntity[] {
    const a = Number.isFinite(rad) ? rad : 0;
    let out: CadEntity[] = [];
    if (code >= 1 && code <= 11) out = SxfAnnot.arrow(code, x, y, Math.cos(a), Math.sin(a), scale, p);
    else if (code <= -1 && code >= -7) out = SxfAnnot.marker(-code, x, y, a * 180 / Math.PI, scale, p);
    if (!out.length) return new CadPoint(new Point2D(x, y), p);
    // 形の属性は SXF の記号の属性 (実線・置き場所つき) なので、JWW の線色の番号と画面の色を写す (設定の「Jw_cad の画面の色」で描くため)
    for (const e of out) {
      const q = e.properties();
      if (q === p) continue;
      q.penNumber = p.penNumber;
      if (p.jwwScreenColor) q.jwwScreenColor = p.jwwScreenColor;
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  static parseCDataSolid(reader: JwwBinaryReader, version: number) {
    const p = JwwReader.readCDataBase(reader, version);
    // 【重大バグ修正】ファイルのバイト順を p1,p4,p2,p3 とラベル付けしていたが、
    // これは共通のCadSolid描画ロジック(p1→p2→p4→p3の対角順、SXF/DXF由来)と
    // 噛み合わず、JWW由来のハッチング(CDataSolid)が蝶ネクタイ状に自己交差して
    // 描画される原因になっていた。実データで検証したところ、ファイルは単純に
    // 四角形の頂点を順番(隣接順)に格納しており、p1,p2,p4,p3とラベル付けすることで
    // 共通描画ロジック(p1→p2→p4→p3)がそのまま正しい非交差の四角形を描くようになる。
    const p1x = reader.readDouble(),
      p1y = reader.readDouble(),
      p2x = reader.readDouble(),
      p2y = reader.readDouble();
    const p4x = reader.readDouble(),
      p4y = reader.readDouble(),
      p3x = reader.readDouble(),
      p3y = reader.readDouble();
    // mathacadは pen==10 のRGB(DWORD)を読み捨てるだけで独自色には使わない。
    // 独自色を適用すると他箇所と色表現(hex文字列)が食い違い、白黒補正等が効かなくなる。
    if (p.penNumber === 10) {
      // 【変更 0.758】任意色の RGB (COLORREF)。既定の描き方では今までどおり使わず、jw_cad の画面の色にしたときに使う
      const c = reader.readDword();
      if (c >>> 0 <= 0xFFFFFF) p.jwwScreenColor = CadColor.fromHex(colorrefHex(c), CadColor.RGB);   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
    }
    // 【追加 0.605】線種 (m_nPenStyle、ここでは penAttr) が 101 以上は円のソリッド (jwdatafmt.txt「円のソリッド」)。
    // 四角形として読んでいたので、中心・半径などを角の座標とみなした形の崩れた四角形を描いていた。
    if (p.penAttr >= 101) return JwwReader.circleSolid(p1x, p1y, p2x, p2y, p4x, p4y, p3x, p3y, p);
    // 【変更 0.3402】角はファイルの順に結ぶ (辺が交わる蝶ネクタイ形は 2 つの三角形に塗れる)。Jw_cad 10.02.1 がそう塗ることを cad2d-ir (MIT) が
    //   確かめている。0.1232〜0.3401 は ezjww の DXF への変換をまねて中心のまわりの角度の順に並べ直していたが、矢じりのような凹んだ形が
    //   別の (数倍の面積の) 形になる誤りだった
    const q = [new Point2D(p1x, p1y), new Point2D(p2x, p2y), new Point2D(p4x, p4y), new Point2D(p3x, p3y)];
    // 【追加 0.1234】角が 2 点に重なった (面積の無い) ソリッドは、その色の線で描く (jww-tools (MIT) が Jw_cad の描き方として扱う)。0.1233 までは何も描かなかった
    const v: Point2D[] = [];
    for (const c of q) if (!v.length || c.x !== v[v.length - 1].x || c.y !== v[v.length - 1].y) v.push(c);
    if (v.length > 1 && v[0].x === v[v.length - 1].x && v[0].y === v[v.length - 1].y) v.pop();
    if (v.length === 2) return new CadLine(v[0], v[1], p);
    return new CadSolid(q[0], q[1], q[3], q[2], p);
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1233】見出しの保存時の表示 (0)・範囲記憶 (1)・マークジャンプ (2〜) を、寄せる範囲 (図面の座標 = 用紙の mm、中心が原点) にする。
   * Jw_cad の画面倍率 1 は用紙の全体が画面に入る大きさなので、範囲は用紙の大きさ ÷ 倍率で、中心は記録した原点。
   * 既定 (倍率 1・原点 0,0) と、でたらめな値は外す
   */
  static viewMarks(views: Array<{ scale: number; x: number; y: number }>, paperW: number, paperH: number) {
    const out: Array<{ label: string; box: [number, number, number, number] }> = [];
    views.forEach((v, i) => {
      if (!(v.scale > 0.001 && v.scale < 1e6) || !Number.isFinite(v.x) || !Number.isFinite(v.y) || Math.abs(v.x) > 1e7 || Math.abs(v.y) > 1e7) return;
      if (Math.abs(v.scale - 1) < 1e-9 && v.x === 0 && v.y === 0) return;
      const hw = paperW / v.scale / 2, hh = paperH / v.scale / 2;
      out.push({ label: i === 0 ? '保存時の表示' : i === 1 ? '範囲記憶' : 'マーク ' + (i - 1), box: [v.x - hw, v.y - hh, v.x + hw, v.y + hh] });
    });
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.605】円のソリッド。値は読んだ順に 中心 X・Y、半径、扁平率、傾き角、開始角、円弧角、種類 (角度は弧度)。
   * 塗りつぶし (CadHatch) の多角形にする。角度は円弧データと同じく傾き角 + 開始角から、円弧角の向き (負は時計回り) に取る。
   *   線種 101: 種類 100 は全円、0 は扇形、5 は弓形、-1 は外側円弧 (円弧と両端の接線で囲む所。円弧角は 90° 以下)
   *   線種 105・106: 円環。種類の欄が内側の円の半径。106 の楕円は外と内の差を長軸と短軸で同じにする。全円かは円弧角で決まる
   *   線種 111 (円周) と仕様に無い線種: 塗り方が分からないので、外形の線だけ描く
   */
  static circleSolid(cx: number, cy: number, r: number, ecc: number, rot: number, sa: number, arc: number, kind: number, p: EntityProperties): CadEntity {
    const style = p.penAttr;
    const full = (style === 101 && kind === 100) || Math.abs(arc) >= 2 * Math.PI - 1e-9;
    if (!(r > 0) || !(ecc > 0) || (style !== 101 && style !== 105 && style !== 106)) {
      return JwwReader.enkoOutline(cx, cy, r, sa, arc, rot, ecc, style === 111 ? kind === 100 : full, p);
    }
    const cos = Math.cos(rot), sin = Math.sin(rot);
    // 楕円の上の点 (k 倍した位置まで出せる。外側円弧の角に使う)
    const at = (rx: number, ry: number, t: number, k = 1) => {
      const x = rx * k * Math.cos(t), y = ry * k * Math.sin(t);
      return new Point2D(cx + x * cos - y * sin, cy + x * sin + y * cos);
    };
    const sweep = full ? 2 * Math.PI : arc;
    const n = Math.max(8, Math.ceil(Math.abs(sweep) / (2 * Math.PI) * 128));
    const curve = (rx: number, ry: number) => {
      const pts: Point2D[] = [];
      for (let i = 0; i <= n; i++) if (!(full && i === n)) pts.push(at(rx, ry, sa + sweep * i / n));
      return pts;
    };
    const outer = curve(r, r * ecc);
    let loops: Point2D[][];
    if (style === 105 || style === 106) {
      const ri = kind, riy = style === 106 ? r * ecc - (r - ri) : ri * ecc;
      const inner = ri > 0 && riy > 0 ? curve(ri, riy) : [];
      if (full) loops = inner.length ? [outer, inner] : [outer];
      else loops = [outer.concat(inner.length ? inner.reverse() : [new Point2D(cx, cy)])];
    } else if (full || kind === 5) {
      loops = [outer];
    } else if (kind === -1 && Math.cos(sweep / 2) > 1e-6) {
      loops = [outer.concat([at(r, r * ecc, sa + sweep / 2, 1 / Math.cos(sweep / 2))])];
    } else {
      loops = [[new Point2D(cx, cy)].concat(outer)];   // 扇形 (仕様に無い種類もここ)
    }
    return Object.assign(new CadHatch(loops, CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p), { opaque: true });
  }
  // -------------------------------------------------------------------------------------------------
  // ---- ブロックの定義 (CDataList) ----
  /** 【変更 0.1031】終わりまで読めたら true を返す (後ろに続く同梱画像を読むかどうか) */
  static parseBlockDefinitions(reader: JwwBinaryReader, mfc: MfcClassTracker, blocks: Record<string, CadBlock>, version: number): boolean {
    if (reader.remaining() < 2) return false;
    // 【変更 0.1030】件数は MFC の ReadCount (WORD。0xFFFF なら続く DWORD)。部分図の中の図形の件数も同じ。
    //   0.1029 までは WORD だけを読み、10,000 件を超えたら部分図を全部捨てていた (ezjww の issue #17 と同じ不具合)。
    //   件数で先に場所を取らず、読めた分だけ足す。壊れた件数でもファイルの終わりで止まる。
    //   空のオブジェクトの印は飛ばす (0.1029 までは そこで止めていた)。
    try {
      const bCnt = JwwReader.readCount(reader);
      // ezjww 0.6 より前の書き方 (件数を DWORD で書いた) も読む: 件数の後ろが 00 00 FF FF なら上位の WORD を飛ばす
      if (bCnt > 0 && bCnt < 0xFFFF && reader.remaining() >= 4 && reader.peekDword(reader.position()) === 0xFFFF0000) reader.setPosition(reader.position() + 2);
      for (let i = 0; i < bCnt; i++) {
        const cls = JwwReader.readMfcClassTag(reader, mfc);
        if (cls === '') continue;
        if (cls !== "CDataList") return false;
        JwwReader.readCDataBase(reader, version);
        const bNum = reader.readDword();
        reader.readDword();   // 参照されているか
        if (reader.readDword() === 0x8000000A) { reader.readDword(); reader.readDword(); }   // 作った時刻 (CTime)。【変更 0.12451】64 ビットの時刻
        const bName = reader.readCString(),
          nCnt = JwwReader.readCount(reader);
        const bEnts: CadEntity[] = [];
        let done = true;
        for (let j = 0; j < nCnt; j++) {
          const nCls = JwwReader.readMfcClassTag(reader, mfc);
          if (!nCls) continue;
          try {
            JwwReader.parseEntityInto(reader, nCls, version, bEnts);
          } catch (e) {
            jwwSkip("JwwReader.blockEntity", e, reader);
            done = false;
            break;
          }
        }
        const name = bName || "BLOCK_" + bNum;
        blocks[name] = new CadBlock(name, new Point2D(0, 0), bEnts);
        // "BLOCK_X" での登録も常に行う（Javaの元コードに準拠）
        if (name !== "BLOCK_" + bNum) {
          blocks["BLOCK_" + bNum] = new CadBlock("BLOCK_" + bNum, new Point2D(0, 0), bEnts);
        }
        if (!done) return false;
      }
      return true;
    } catch (e) {
      jwwSkip("JwwReader.parseBlockDefinitions", e, reader);   // 【変更 0.1030】読めた部分図は残す (console.warn だけだった)
      return false;
    }
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1030】MFC の CArchive::ReadCount。WORD の件数、0xFFFF なら続く DWORD が件数 */
  static readCount(reader: JwwBinaryReader) {
    const w = reader.readWord();
    return w === 0xFFFF ? reader.readDword() >>> 0 : w;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 文字をブロックの定義の縮尺 (用紙の mm の高さの半分など) で持つ JWW の、
   * 文字の高さを見分けて直す。
   * <p>
   * JWW には、すべての図形 (じかに置いた文字も) を縮めた縮尺で持ち、
   * CadInsert をそろった倍率で置いてブロックの中身を用紙の大きさに
   * 戻すものがある。じかに置いた文字はこの INSERT で広がらないので、
   * 同じ倍率をじかに掛ける。
   * <p>
   * 見分け方: 図形の並びの寸法でない CadInsert がすべて同じ yScale (>1) なら、
   * その倍率を図形の並びの CadText の高さに掛ける。
   * (下のとおり、ブロックの中の文字には掛けない)
   */
  static applyTextHeightCorrection(entities: CadEntity[], blocks: Record<string, CadBlock>) {
    // 寸法でない INSERT の yScale を集める
    let unanScale = 0,
      unan = true,
      count = 0,
      hasText = false;
    for (const e of entities) {
      if (e instanceof CadInsert) {
        const b = blocks[e.blockName()];
        if (b && !JwwReader.isDimensionLikeBlock(b)) {
          const ys = Math.abs(e.sy);
          count++;
          if (unanScale === 0) unanScale = ys;
          else if (Math.abs(unanScale - ys) > 0.001) {
            unan = false;
            break;
          }
          // 倍率のある INSERT が、文字を含むブロックを参照しているか
          if (Math.abs(ys - 1.0) > 0.001 && !hasText)
            if (b.entities().some((be: CadEntity) => be instanceof CadText)) hasText = true;
        }
      }
    }
    // 寸法でない INSERT がいくつか (2 つ以上) あり、
    // そろって 1 より大きい倍率のときだけ直す
    if (!unan || count < 2 || unanScale <= 1.001) return;
    // じかに置いた文字の高さをその倍率だけ大きくする (縮めた縮尺で持っているので)。
    // ブロックの中の文字はここでは掛けない。描くときに INSERT の
    // yScale が掛かり、自然に用紙の mm の大きさになる。
    for (let i = 0; i < entities.length; i++) {
      if (entities[i] instanceof CadText) {
        const t = entities[i] as CadText;
        // 【修正 0.131】以前は引数 10 個で呼んでおり、縦書きフラグ(isVert)が
        // 常に false へ戻り、文字列長(fitW)・字間(fitSp)も落ちていた。
        // 0.117 で replaceEntityProps() に入れたのと同じ手当てを揃える。
        // fitW/fitSp は文字高と同じ「用紙上の長さ」なので、文字高に掛けるのと
        // 同じ倍率で拡大する(掛けないと等幅組版だけ縮小前の寸法で行われる)。
        // 現状の JWW 経路はこの 3 つを一度も設定しないため、この変更で
        // 挙動が変わるファイルは無い(引数 10 個でも props は正しく渡っており、
        // 属性が消えていたわけではない)。
        const nt = new CadText(t.pos, t.h * unanScale, t.txt, t.rot, t.wf, t.style,
          t.ha, t.va, t.alignPt, !!t.isVert, t._props);
        if (Number.isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW * unanScale;
        if (Number.isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp * unanScale;
        if (t.literal) nt.literal = true;   // 【追加 0.475】
        if (t.jwwCell) nt.jwwCell = true;   // 【追加 0.13271】
        if (t.halfSp) nt.halfSp = true;   // 【追加 0.616】
        if (t.mirror) nt.mirror = t.mirror;   // 【追加 0.1030】裏返した文字
        if (t.jwwGlyphs) nt.jwwGlyphs = t.jwwGlyphs;   // 【追加 0.14371】本体と同じ直し (写しに特殊文字・太字・斜体を残す)
        if (t.jwwEmbed !== undefined) nt.jwwEmbed = t.jwwEmbed;
        if (t.bold) nt.bold = true;
        if (t.oblique) nt.oblique = t.oblique;
        entities[i] = nt;
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  static isDimensionLikeBlock(block: CadBlock) {
    if (block.entities().length > 15) return false;
    let hT = false,
      hL = false,
      hC = false;
    for (const e of block.entities()) {
      if (e instanceof CadText) hT = true;
      if (e instanceof CadLine) hL = true;
      if (e instanceof CadCircle || e instanceof CadArc) hC = true;
    }
    return hT && hL && !hC;
  }
  // -------------------------------------------------------------------------------------------------
  // ---- 用紙のレイアウトを作る ----
  /**
   * 縦の仕切り線を見つけて用紙の境目を決め、用紙のレイアウトを作る。
   * 仕切り線が無ければ決まった升目に分ける。
   */
  static createPageLayouts(entities: CadEntity[], paperW: number, paperH: number, hidden?: Set<string>) {
    // 【変更 0.12481】用紙の割り付けの新しい決まり (jww-pages-12481.ts)。隠したレイヤの図形は分け方を決めるのに使わない
    const lays = JwwReader.splitPages(entities, paperW, paperH, hidden);
    if (originSheet(entities.filter(e => !hidden?.has(e._props.layerName)), paperW, paperH, () => lays)) {
      const f = new Bounds2D(-paperW / 2, -paperH / 2, paperW / 2, paperH / 2);
      return [new PaperLayout(entities, f, f, [], paperW, paperH, 0)];
    }
    return lays;
  }
  static splitPages(entities: CadEntity[], paperW: number, paperH: number, hidden?: Set<string>) {
    const some = entities.some(e => !hidden?.has(e._props.layerName)), shown = entities.filter(e => !hidden?.has(e._props.layerName));
    // 【変更 0.9521】図形の範囲は 1 度だけ求めて並びに持ち、用紙ごとの振り分けで使い回す。0.9511 までは升目・仕切りごとに
    //   図形の bounds() を作り直し、決まった升目 (最大 400) では 図形の数 × 升目の数 だけ範囲を作っていた
    const bb = JwwReader.boxes(entities);
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let k = 0; k < bb.length; k += 4) {
      if (some && hidden?.has(entities[k / 4]._props.layerName)) continue;
      if (bb[k] < minX) minX = bb[k];
      if (bb[k + 2] > maxX) maxX = bb[k + 2];
      if (bb[k + 1] < minY) minY = bb[k + 1];
      if (bb[k + 3] > maxY) maxY = bb[k + 3];
    }
    // 中身が 1 枚の用紙に収まれば、中央に置いた 1 枚のレイアウトを返す
    if (maxX - minX <= paperW * 1.1 && maxY - minY <= paperH * 1.1) {
      const cx = (minX + maxX) / 2,
        cy = (minY + maxY) / 2;
      const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
      return [new PaperLayout(entities, fb, fb, [], paperW, paperH, 0)];
    }
    const sep = JwwReader.detectPageSeparators(shown, paperW);
    const lays = sep ? JwwReader.createPagesFromSeparators(entities, paperW, paperH, sep, bb, shown)
      : dropThin(JwwReader.createPagesWithFixedGrid(entities, paperW, paperH, minX, maxX, minY, maxY, bb), e => !hidden?.has(e._props.layerName), entities, paperW, paperH);
    return JwwReader.assignLeftovers(entities, addOrigin(lays, e => !hidden?.has(e._props.layerName), entities, paperW, paperH), bb);
  }
  /** 【追加 0.9521】図形ごとの範囲 [minX, minY, maxX, maxY] を並べたもの (図形の順) */
  static boxes(entities: CadEntity[]) {
    const bb = new Float64Array(entities.length * 4);
    for (let i = 0; i < entities.length; i++) {
      const b = entities[i].bounds();
      bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    }
    return bb;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】どの用紙にも入らなかった図形を、いちばん近い用紙に足す (図形を消さない)。
   * 0.7430 までは用紙を作ると残りの図形を捨てていた (仕切りの外・升目の 1 割に届かない所の図形が描かれなかった。
   * OSS の見本で 9 万 4 千個のうち 8 万個、Jw_cad 付属の見本でも 2 個)。用紙ごとの並びは元の順 (描く順) のまま
   */
  static assignLeftovers(entities: CadEntity[], lays: PaperLayout[], bb = JwwReader.boxes(entities)) {
    if (!lays.length) return lays;
    const used = new Set<CadEntity>();
    for (const l of lays) for (const e of l.entitiesArr) used.add(e);
    if (used.size === entities.length) return lays;
    const extra: CadEntity[][] = lays.map(() => []);
    for (let n = 0; n < entities.length; n++) {
      const e = entities[n];
      if (used.has(e)) continue;
      const cx = (bb[n * 4] + bb[n * 4 + 2]) / 2,
        cy = (bb[n * 4 + 1] + bb[n * 4 + 3]) / 2;
      let best = 0,
        bestD = Infinity;
      for (let i = 0; i < lays.length; i++) {
        const f = lays[i].frameBds!;
        const dx = Math.max(f.minX - cx, 0, cx - f.maxX),
          dy = Math.max(f.minY - cy, 0, cy - f.maxY),
          dd = dx * dx + dy * dy;
        if (dd < bestD) { bestD = dd; best = i; }   // NaN の座標は最初の用紙へ
      }
      extra[best].push(e);
    }
    const order = new Map<CadEntity, number>();
    entities.forEach((e, i) => order.set(e, i));
    lays.forEach((l, i) => {
      if (!extra[i].length) return;
      const all = l.entitiesArr.concat(extra[i]);
      all.sort((a, b) => order.get(a)! - order.get(b)!);
      l.entitiesArr = all;
    });
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 用紙の境目を決める縦の仕切り線を探す。
   * 分ける位置 (外の端と、内側の仕切り線の中点) と、枠線の Y の範囲を返す。
   * 仕切り線が足りなければ null
   */
  static detectPageSeparators(entities: CadEntity[], paperW: number) {
    let maxVSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy > maxVSpan) maxVSpan = dy;
      }
    }
    if (maxVSpan < 100) return null;
    const minYSpan = maxVSpan * 0.9;
    let xPos = [],
      fMinY = Infinity,
      fMaxY = -Infinity;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy >= minYSpan) {
          xPos.push((e.startPt.x + e.endPt.x) / 2);
          const yMin = Math.min(e.startPt.y, e.endPt.y),
            yMax = Math.max(e.startPt.y, e.endPt.y);
          if (yMin < fMinY) fMinY = yMin;
          if (yMax > fMaxY) fMaxY = yMax;
        }
      }
    }
    if (xPos.length < 3) return null;
    xPos.sort((a, b) => a - b);
    let clusters = [
      [xPos[0]]
    ];
    for (let i = 1; i < xPos.length; i++) {
      const x = xPos[i],
        cur = clusters[clusters.length - 1];
      if (x - cur[cur.length - 1] <= 15.0) cur.push(x);
      else clusters.push([x]);
    }
    const merged = [
      [...clusters[0]]
    ];
    for (let i = 1; i < clusters.length; i++) {
      const cur = clusters[i],
        prev = merged[merged.length - 1];
      if (cur[0] - prev[prev.length - 1] < paperW * 0.25) { for (const x of cur) prev.push(x); }   // 【修正 0.5361】push(...cur) は縦線が 12 万本を超えるまとまりで RangeError (図面ごと開けなかった)
      else merged.push([...cur]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    return {
      splits,
      fMinY,
      fMaxY
    };
  }
  // -------------------------------------------------------------------------------------------------
  static createPagesFromSeparators(entities: CadEntity[], paperW: number, paperH: number, sep: NonNullable<ReturnType<typeof JwwReader.detectPageSeparators>>, bb = JwwReader.boxes(entities), shown = entities) {
    // 【追加 0.7431】用紙が縦にも並ぶ (横の枠線が用紙の高さおきにある) ときは、行ごとに分ける。
    // 0.7430 までは真ん中の 1 行だけを用紙にし、ほかの行の図形を捨てていた
    const rows = JwwReader.detectRowSeparators(shown, paperW, paperH);
    if (rows) return JwwReader.createPagesFromGrid(entities, paperW, paperH, sep.splits, rows, bb);
    const cy = (sep.fMinY + sep.fMaxY) / 2,
      yMin = cy - paperH / 2,
      yMax = cy + paperH / 2;
    const lays = [];
    for (let i = 0; i < sep.splits.length - 1; i++) {
      const sC = (sep.splits[i] + sep.splits[i + 1]) / 2;
      const xMin = sC - paperW / 2,
        xMax = sC + paperW / 2;
      const pEnts = entities.filter((_e, n) => {
        const ecx = (bb[n * 4] + bb[n * 4 + 2]) / 2;
        return ecx >= sep.splits[i] && ecx <= sep.splits[i + 1] && bb[n * 4 + 3] >= yMin && bb[n * 4 + 1] <= yMax;
      });
      if (pEnts.length) lays.push(new PaperLayout(pEnts, new Bounds2D(xMin, yMin, xMax, yMax), new Bounds2D(xMin, yMin, xMax, yMax), [], paperW, paperH, 0));
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】用紙の行の境目を決める横の枠線を探す (縦の仕切りと同じ決まり)。
   * 長い横線の Y を寄せ、間が用紙の高さの 0.6〜1.4 倍で 2 行以上あれば、分ける Y (下から) を返す。無ければ null
   */
  static detectRowSeparators(entities: CadEntity[], paperW: number, paperH: number) {
    let maxHSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx > maxHSpan) maxHSpan = dx;
      }
    }
    if (maxHSpan < paperW * 0.5) return null;
    const minXSpan = maxHSpan * 0.9;
    const yPos: number[] = [];
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx >= minXSpan) yPos.push((e.startPt.y + e.endPt.y) / 2);
      }
    }
    if (yPos.length < 3) return null;
    yPos.sort((a, b) => a - b);
    const merged: number[][] = [[yPos[0]]];
    for (let i = 1; i < yPos.length; i++) {
      const y = yPos[i],
        cur = merged[merged.length - 1];
      if (y - cur[cur.length - 1] < paperH * 0.25) cur.push(y);
      else merged.push([y]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    for (let j = 0; j < splits.length - 1; j++) {
      const h = splits[j + 1] - splits[j];
      if (!(h >= paperH * 0.6 && h <= paperH * 1.4)) return null;
    }
    return splits;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】縦と横の仕切りで分けた升目ごとに用紙を作る (上の行から、左から)。図形は中心の入る升目へ
   */
  static createPagesFromGrid(entities: CadEntity[], paperW: number, paperH: number, xs: number[], ys: number[], bb = JwwReader.boxes(entities)) {
    const nx = xs.length - 1,
      ny = ys.length - 1;
    const cells: CadEntity[][] = Array.from({ length: nx * ny }, () => []);
    const at: number[][] = Array.from({ length: nx * ny }, () => []);   // 【追加 0.9521】升目の図形の番号 (範囲の並びを引く)
    const find = (v: number, s: number[]) => {
      if (!(v >= s[0] && v <= s[s.length - 1])) return -1;
      let k = 0;
      while (k < s.length - 2 && v > s[k + 1]) k++;
      return k;
    };
    for (let n = 0; n < entities.length; n++) {
      const i = find((bb[n * 4] + bb[n * 4 + 2]) / 2, xs),
        j = find((bb[n * 4 + 1] + bb[n * 4 + 3]) / 2, ys);
      if (i >= 0 && j >= 0) { cells[j * nx + i].push(entities[n]); at[j * nx + i].push(n); }
    }
    // 用紙は升目の中の図形の範囲 (升目で切った所) の中央に置く。範囲が用紙の 1 割に届かない升目は用紙にしない
    // (はみ出した線の端だけの升目。その図形は後で近い用紙に足す)
    const lays = [];
    for (let j = ny - 1; j >= 0; j--) {
      for (let i = 0; i < nx; i++) {
        const pEnts = cells[j * nx + i];
        if (!pEnts.length) continue;
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
        for (const n of at[j * nx + i]) {
          x1 = Math.min(x1, Math.max(bb[n * 4], xs[i])); x2 = Math.max(x2, Math.min(bb[n * 4 + 2], xs[i + 1]));
          y1 = Math.min(y1, Math.max(bb[n * 4 + 1], ys[j])); y2 = Math.max(y2, Math.min(bb[n * 4 + 3], ys[j + 1]));
        }
        if (!((x2 - x1) * (y2 - y1) >= paperW * paperH * 0.10)) continue;
        const cx = (x1 + x2) / 2,
          cy = (y1 + y2) / 2;
        const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
        lays.push(new PaperLayout(pEnts, fb, fb, [], paperW, paperH, 0));
      }
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 予備: 決まった升目に用紙を並べ、中身が十分に入った升目だけ使う
   */
  static createPagesWithFixedGrid(entities: CadEntity[], paperW: number, paperH: number, minX: number, maxX: number, minY: number, maxY: number, bb = JwwReader.boxes(entities)) {
    const iMin = Math.floor((minX + paperW / 2) / paperW),
      iMax = Math.floor((maxX + paperW / 2 - 0.001) / paperW);
    const jMin = Math.floor((minY + paperH / 2) / paperH),
      jMax = Math.floor((maxY + paperH / 2 - 0.001) / paperH);
    const lays = [];
    // 【追加 0.475】升目が多すぎるとき (遠く離れた図形が 1 つあるなど) は割り付けない (呼び出し側がモデル空間に残す)。
    // 0.474 までは升目の数 (離れた距離の 2 乗) × 図形の数だけ調べ、(1e6, 1e6) の線 1 本で 1 分を超えた
    if (!((iMax - iMin + 1) * (jMax - jMin + 1) <= 400)) return [];
    // 【追加 0.6961】升目の番号が 2^53 を超える遠い図形 (座標が 1e18 mm を超える壊れた値) では i++ で番号が変わらず止まっていた。番号は安全な整数 (2^53 未満) だけ
    if (![iMin, iMax, jMin, jMax].every(Number.isSafeInteger)) return [];
    for (let j = jMax; j >= jMin; j--) {
      for (let i = iMin; i <= iMax; i++) {
        const pMinX = i * paperW - paperW / 2,
          pMinY = j * paperH - paperH / 2,
          pMaxX = pMinX + paperW,
          pMaxY = pMinY + paperH;
        const pEnts: CadEntity[] = [], pAt: number[] = [];
        for (let n = 0; n < entities.length; n++) {
          if (bb[n * 4 + 2] >= pMinX && bb[n * 4] <= pMaxX && bb[n * 4 + 3] >= pMinY && bb[n * 4 + 1] <= pMaxY) { pEnts.push(entities[n]); pAt.push(n); }
        }
        if (pEnts.length) {
          let emx = Infinity,
            eMx = -Infinity,
            emy = Infinity,
            eMy = -Infinity;
          for (const n of pAt) {
            const cx1 = Math.max(bb[n * 4], pMinX),
              cy1 = Math.max(bb[n * 4 + 1], pMinY),
              cx2 = Math.min(bb[n * 4 + 2], pMaxX),
              cy2 = Math.min(bb[n * 4 + 3], pMaxY);
            if (cx1 <= cx2 && cy1 <= cy2) {
              if (cx1 < emx) emx = cx1;
              if (cx2 > eMx) eMx = cx2;
              if (cy1 < emy) emy = cy1;
              if (cy2 > eMy) eMy = cy2;
            }
          }
          if (((eMx - emx) * (eMy - emy)) / (paperW * paperH) >= 0.10) {
            lays.push(new PaperLayout(pEnts, new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), [], paperW, paperH, 0));
          }
        }
      }
    }
    return lays;
  }
}
