// 【凍結 0.9828】0.9827 までの src/office-core/doc.ts をそのまま写したもの (import の場所と docSprms・readTap の export だけ直した)。0.9828 から書式の指定 (sprm) の
// 読みは rust/kernels/src/office/word/sprm.rs。tests/unit/wasm-kernels-9828.test.ts が readDoc の結果が同じになるかを比べるために残す。
import { DOC_TABLE_CELLS, METAFILE_WMF_WRAP_BYTES } from '../../../src/common/limits';
import { OfficeError, TABLE_CELLS_MSG, fontStack, imagePlaceholder, mediaFromBytes, toHex } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';
import { ignored } from '../../../src/common/ignore';   // 【追加 0.3528】   // 【変更 0.1674】0.1673 までは office-core/prelude
import { takeResult, withKernels } from '../../../src/common/wasm/kernels';   // 【追加 0.9826】本文の並びと書式の表は rust/kernels/src/doc.rs
import { UTF16 } from '../../../src/office-core/excel/reader';
import { TWIPS_PER_PT, twPx } from '../../../src/office-core/common/units';
import { dibToBmp } from './dib-ts';
import { drawShape } from '../../../src/office-core/word/rtf-shape';
import { metafileSvgSized as metafileSvg } from '../../../src/office-core/common/metafile';
import { docArtBlips, readDocShapes } from './doc-art-ts';   // 【追加 0.3533】浮動する図・図形
import { fmtListNum, mapSymbol } from '../../../src/office-core/ooxml/docx';   // 【追加 0.3524】記号の文字 (0.3529 番号の書式)   // 【追加 0.3522】Word 6.0 / 95 の WMF の図
import type { Cfb } from '../../../src/office-core/common/cfb';
import { decryptDocCfb } from '../../../src/office-core/word/crypt';   // 【追加 0.8512】暗号化された .doc
import { charsetCodepage, codepageDecoder } from '../../../src/office-core/common/ansi-codepage';   // 【追加 0.1084】Word 6.0 / 95 の文字
import type { DocShape } from '../../../src/office-core/word/rtf-shape';
import type { OfficeUrls } from '../../../src/office-core/common/prelude';
// 【変更 0.442】DOC と RTF が分け合う型 (DocModel など) は word-model.ts へ、dibToBmp は dib.ts へ移した
import type { DocChp, DocPap, DocSect, DocItem, DocPara, DocBrc, DocTapCell, DocTap, DocBlock, DocModel, DocImg } from '../../../src/office-core/word/model';
import { yieldToMain } from '../../../src/common/yield-main';   // 【追加 0.3756】K9
// 【追加 0.326】型。書式の指定 (sprm) 1 つ (p は値の位置、len は値の長さ)
interface DocSprm { sprm: number; p: number; len: number; }
/** ピース表の 1 つ (文字の位置 cs〜ce がファイルの fc にある。comp は 1 文字 1 バイト) */
interface DocPiece { cs: number; ce: number; fc: number; comp: boolean; }
/** FKP の 1 区切り (ファイルの位置 f0〜f1 に、書式 s〜e が当たる。istd は段落のスタイル) */
interface DocFkpRun { f0: number; f1: number; s: number; e: number; istd: number; }
/** スタイル (pap・chp は表の流れの中の書式の位置 [始め, 終わり]) */
interface DocStyle { sti: number; stk: number; base: number; name: string; pap: number[] | null; chp: number[] | null; }
/** 取り出した図 (url が無ければ表示できない形式) */
type DocMedia = { url?: string | null; kind: string; meta?: DocMeta };
/** 【追加 0.3528】OfficeArt の EMF・WMF (中身・圧縮 (0 は Deflate)・展開後の大きさ・幅と高さ 0.01 mm)。描く前に展開して SVG にする */
type DocMeta = { data: Uint8Array; comp: number; size: number; wHmm: number; hHmm: number };
interface DocPage { el: HTMLElement; body: HTMLElement; fresh: boolean; si: number; first: boolean; }   // 【追加 0.3531】si・first: セクションとその先頭のページか
type DocRenderPara = (para: DocPara, target: () => HTMLElement, allowPage: boolean) => boolean;
// -------------------------------------------------------------------------------------------------
// Word 97-2003 文書 (.doc / .dot) を読む
//
// 本文の文字は「ピース表」(どの文字がファイルのどこにあるか) から取り出し、
// 文字の書式 (CHPX)・段落の書式 (PAPX)・スタイル (STSH) を重ねて描く。
// 表は「セルの終わり」(0x07) と「行の終わり」の印から組み直す。
// 行内の画像は Data の流れの中の PNG / JPEG / BMP を取り出す。
// ヘッダー・フッター、浮動する図 (図形・テキストボックスの位置)、
// 箇条書きの自動番号は再現しない (テキストボックスの文字は末尾にまとめて出す)。
// -------------------------------------------------------------------------------------------------
const DOC_ICO = [null, '#000000', '#0000FF', '#00FFFF', '#00FF00', '#FF00FF', '#FF0000', '#FFFF00', '#FFFFFF',
  '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#C0C0C0'];
// 【追加 0.3532】網掛け (Shd・Shd80) を CSS の色に。模様 (ipat) 0 は背景の色、1 は前景の色 (塗りつぶし)、2〜13 は前景の濃さ (5〜90%) を背景に混ぜる
// 【追加 0.13231】自動の色の字は、地が濃ければ白
function autoColor(bg: string): '#fff' | '#000' {
  const v = parseInt(bg.slice(1), 16);
  return ((v >> 16 & 255) * 299 + (v >> 8 & 255) * 587 + (v & 255) * 114) / 1000 < 60 ? '#fff' : '#000';
}
const SHD_PCT = [0, 100, 5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90];
// 【追加 0.13191】模様の番号 0x23〜0x3D の濃さ (%)
const SHD_PCT_NEW = [2.5, 7.5, 12.5, 15, 17.5, 22.5, 27.5, 32.5, 35, 37.5, 42.5, 45, 47.5, 52.5, 55, 57.5, 62.5, 65, 67.5, 72.5, 77.5, 82.5, 85, 87.5, 92.5, 95, 97.5];
const shdPct = (ipat: number): number | undefined => ipat >= 35 ? SHD_PCT_NEW[ipat - 35] : SHD_PCT[ipat];
// 網掛けの前景の色・背景の色・模様の番号から、塗る色を混ぜる (模様の濃さの割合で)。読めない模様なら null
function shdMix(fore: number[] | null, back: number[] | null, ipat: number): string | null {
  if (ipat === 0) return back ? toHex(back[0], back[1], back[2]) : null;
  const pct = shdPct(ipat);
  if (pct === undefined) return null;
  const f = fore || [0, 0, 0], b = back || [255, 255, 255];
  // 前景と背景の色を、網の濃さ pct (%) の割合で混ぜる
  const m = (k: number) => Math.round(b[k] + (f[k] - b[k]) * pct / 100);
  return toHex(m(0), m(1), m(2));
}
function shdCss(cvFore: number, cvBack: number, ipat: number): string | null {
  // COLORREF の上位バイトが 0xFF は「自動」(色の指定なし)
  const rgb = (cv: number) => (cv >>> 24) === 0xFF ? null : [cv & 0xFF, (cv >> 8) & 0xFF, (cv >> 16) & 0xFF];
  return shdMix(rgb(cvFore), rgb(cvBack), ipat);
}
function shd80Css(v: number): string | null {
  // Word 97 より前の網かけ (SHD80)。色は 16 色の表の番号、模様は 6 ビット
  const rgb = (ico: number) => { const c = DOC_ICO[ico]; return c ? [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)) : null; };
  return shdMix(rgb(v & 0x1F), rgb((v >> 5) & 0x1F), (v >> 10) & 0x3F);
}

// Word 97 からの書式の変更の並び (sprm と値) を取り出す。値の長さは sprm の上 3 ビットで決まる (6 は長さの付いた値)
export function* docSprms(u8: Uint8Array, p: number, end: number): Generator<DocSprm> {
  while (p + 2 <= end) {
    const sprm = u8[p] | (u8[p + 1] << 8);
    p += 2;
    let len;
    switch (sprm >> 13) {
      case 0: case 1: len = 1; break;
      case 2: case 4: case 5: len = 2; break;
      case 3: len = 4; break;
      case 7: len = 3; break;
      default:
        if (sprm === 0xD608 || sprm === 0xD606) { len = ((u8[p] | (u8[p + 1] << 8)) - 1); p += 2; }
        else { len = u8[p]; p += 1; if (sprm === 0xC615 && len === 255) { const del = u8[p]!, add = u8[p + 1 + del * 4]; len = add === undefined ? -1 : 2 + del * 4 + add * 3; } }
    }
    if (len < 0 || p + len > end) return;
    yield { sprm, p, len };
    p += len;
  }
}

// 【追加 0.1084】Word 6.0 / 95 の書式の指定 (sprm) は 1 バイトの番号。長さ (-1 は次の 1 バイトが長さ、-2 は次の 2 バイト) と、
// 同じ意味の Word 97 の番号 (今までの書式の処理に渡す。0 は読まない)。番号と長さは Word 6.0 / 95 のファイル形式の資料による
const W6_SPRM: Record<number, [number, number]> = {
  2: [2, 0], 3: [-1, 0], 4: [1, 0], 5: [1, 0x2403], 6: [1, 0], 7: [1, 0], 8: [1, 0], 9: [1, 0x2407], 10: [1, 0], 11: [1, 0], 12: [-1, 0xC63E],
  13: [1, 0x25FF], 14: [1, 0], 15: [-1, 0xC60D], 16: [2, 0x840E], 17: [2, 0x840F], 18: [2, 0], 19: [2, 0x8411], 20: [4, 0x6412], 21: [2, 0xA413],
  22: [2, 0xA414], 23: [-1, 0xC615], 24: [1, 0x2416], 25: [1, 0x2417], 26: [2, 0], 27: [2, 0], 28: [2, 0], 29: [1, 0], 30: [2, 0], 31: [2, 0],
  32: [2, 0], 33: [2, 0], 34: [2, 0], 35: [2, 0], 36: [2, 0], 37: [1, 0], 38: [2, 0], 39: [2, 0], 40: [2, 0], 41: [2, 0], 42: [2, 0],
  43: [2, 0], 44: [1, 0], 45: [2, 0], 46: [2, 0], 47: [2, 0], 48: [2, 0], 49: [2, 0], 50: [1, 0], 51: [1, 0], 52: [-1, 0],
  65: [1, 0x0800], 66: [1, 0], 67: [1, 0], 68: [-1, 0x6A03], 69: [2, 0], 70: [4, 0], 71: [1, 0], 72: [2, 0], 73: [3, 0], 74: [-1, 0x6A09], 75: [1, 0],
  80: [2, 0x4A30], 81: [-1, 0], 82: [-1, 0], 83: [0, 0], 85: [1, 0x0835], 86: [1, 0x0836], 87: [1, 0x0837], 88: [1, 0x0838], 89: [1, 0x0839],   // 【追加 0.13011】部品と同じに足した
  90: [1, 0x083A], 91: [1, 0x083B], 92: [1, 0x083C], 93: [2, 0x4A4F], 94: [1, 0x2A3E], 95: [3, 0], 96: [2, 0], 97: [2, 0], 98: [1, 0x2A42],
  99: [2, 0x4A43], 100: [1, 0], 101: [2, 0], 102: [1, 0], 103: [-1, 0], 104: [1, 0x2A48], 105: [-1, 0], 106: [-1, 0], 107: [2, 0],
  108: [-1, 0], 109: [2, 0], 110: [2, 0], 117: [1, 0x0855], 118: [1, 0], 119: [1, 0], 120: [12, 0], 121: [2, 0], 122: [2, 0], 123: [2, 0],
  124: [2, 0], 131: [1, 0], 132: [1, 0], 133: [-1, 0], 136: [3, 0], 137: [3, 0], 138: [1, 0], 139: [1, 0], 140: [2, 0], 141: [2, 0],
  142: [1, 0x3009], 143: [1, 0x300A], 144: [2, 0x500B], 145: [2, 0], 146: [1, 0], 147: [1, 0], 148: [2, 0], 149: [2, 0], 150: [1, 0], 151: [1, 0],
  152: [1, 0], 153: [1, 0x3014], 154: [2, 0], 155: [2, 0], 156: [2, 0xB017], 157: [2, 0xB018], 158: [1, 0], 159: [1, 0], 160: [2, 0], 161: [2, 0],
  162: [1, 0], 164: [2, 0xB01F], 165: [2, 0xB020], 166: [2, 0xB021], 167: [2, 0xB022], 168: [2, 0x9023], 169: [2, 0x9024], 170: [2, 0],
  171: [2, 0], 182: [2, 0], 183: [2, 0], 184: [2, 0], 185: [1, 0], 186: [1, 0], 187: [12, 0x25FE], 188: [-2, 0], 189: [2, 0x9407], 190: [-2, 0xD608],
  191: [-1, 0xD609], 192: [4, 0], 193: [5, 0], 194: [4, 0], 195: [2, 0], 196: [4, 0], 197: [2, 0], 198: [2, 0], 199: [5, 0], 200: [4, 0],
};
/** 【追加 0.1084】Word 6.0 / 95 の書式の指定を、Word 97 の番号に直して並べる。知らない番号に出会ったら、そこで読むのをやめる
 * (長さが分からないので先へ進めない)。書体 (93) は欧文と和文の両方に当てる */
export function* docSprms6(u8: Uint8Array, p: number, end: number, table: Record<number, [number, number]> = W6_SPRM): Generator<DocSprm> {
  while (p < end) {
    const t = table[u8[p]];
    if (!t) return;
    p += 1;
    let len = t[0];
    if (len === -1) { len = u8[p]; p += 1; }
    else if (len === -2) { len = (u8[p] | (u8[p + 1] << 8)) - 1; p += 2; }
    if (len < 0 || p + len > end) return;
    if (t[1] === 0x6A03) { if (len >= 4) yield { sprm: t[1], p, len: 4 }; }   // 図の位置 (Word 6 は長さの付いた形)
    else if (t[1]) {
      yield { sprm: t[1], p, len };
      if (t[1] === 0x4A4F && table === W6_SPRM) yield { sprm: 0x4A50, p, len };   // 欧文の Word 6.0 / 95 は書体 1 つ (CJK は 112 が和文)
    }
    p += len;
  }
}
// 【追加 0.3530】日本語・韓国語・中国語の Word 95 (識別子 0xA697〜0xA699) は、111〜113 が書体の番号 (2 バイト: 欧文・和文・その他) で、
// 114〜116 も 2 バイト (LibreOffice の Word 95 の CJK の読み方と同じ。POI の見本 Bug51944.doc の本文が LibreOffice と同じになる)
const W6_SPRM_CJK: Record<number, [number, number]> = { ...W6_SPRM, 111: [2, 0x4A4F], 112: [2, 0x4A50], 113: [2, 0], 114: [2, 0], 115: [2, 0], 116: [2, 0] };
export function* docSprms6Cjk(u8: Uint8Array, p: number, end: number): Generator<DocSprm> { yield* docSprms6(u8, p, end, W6_SPRM_CJK); }
/** 【追加 0.1084】バイト列を、1 バイトを 1 文字 (0〜255) にした文字列にする (コードページで読む前の形) */
export function byteText(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x8000)));
  return s;
}
/** 【追加 0.1084】1 バイトの文字 (0〜255 の文字コード) を並べた文字列を、コードページで読んだ文字列にする (256 以上の字はそのまま) */
export function decodeByteText(s: string, dec: TextDecoder): string {
  let out = '', buf: number[] = [];
  const flush = () => { if (buf.length) { out += dec.decode(new Uint8Array(buf)); buf = []; } };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xFF) { flush(); out += s[i]; } else buf.push(c);
  }
  flush();
  return out;
}
// 【追加 0.1084】Word 6.0 / 95 の文書の文字のコードページ (FIB の言語、無ければ書体の文字セット。どちらも分からなければ 1252)
export function word6Codepage(lid: number, charsets: number[]): number {
  const byLid: Record<number, number> = { 0x0411: 932, 0x0404: 950, 0x0C04: 950, 0x0804: 936, 0x0412: 949 };
  if (byLid[lid]) return byLid[lid];
  for (const c of charsets) if (c !== 0 && c !== 1 && c !== 2) { const cp = charsetCodepage(c); if (cp) return cp; }
  return 1252;
}

// Word 97-2003 (と 6.0・95) の文書を読む: FIB → 文字の位置の表 → 段落・文字の書式 → 表・節・脚注・図を段落の並び (DocModel) にする
// 【追加 0.9826】本文の並び (ピース表)・本文の文字・書式の表 (FKP) を rust/kernels/src/doc.rs で読む。
// 表の外を読もうとしたら、0.9825 までの DataView と同じく RangeError
export function docLayout(wd: Uint8Array, tbl: Uint8Array, w6: boolean, ext6: boolean, complex: boolean, fcMin: number, fcMac: number,
  clx: { fc: number; lcb: number }, chp: { fc: number; lcb: number }, pap: { fc: number; lcb: number }, extText: (u8: Uint8Array) => string) {
  return withKernels((k, put) => {
    const w = put(wd), t = w6 ? w : put(tbl);
    const mode = (w6 ? 1 : 0) | (ext6 ? 2 : 0) | (w6 && !complex ? 4 : 0);
    const rc = k.doc_layout(w.ptr, w.len, t.ptr, w6 ? 0 : t.len, mode, clx.fc, clx.lcb, fcMin, fcMac, chp.fc, chp.lcb, pap.fc, pap.lcb);
    if (rc === 1) throw new OfficeError('Word 文書の本文の位置を読めませんでした。');
    if (rc !== 0) throw new RangeError('Word 文書の表の外を読もうとしました');
    const raw = takeResult(k);
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    const pieces: DocPiece[] = [];
    let i = 3;
    for (let n = 0; n < v[0]; n++, i += 4) pieces.push({ cs: v[i], ce: v[i + 1], fc: v[i + 2], comp: v[i + 3] === 1 });
    const runs = (cnt: number) => { const out: DocFkpRun[] = []; for (let n = 0; n < cnt; n++, i += 5) out.push({ f0: v[i], f1: v[i + 1], s: v[i + 2], e: v[i + 3], istd: v[i + 4] }); return out; };
    const chpx = runs(v[1]), papx = runs(v[2]);
    // 本文の文字は Rust が UTF-16 にしてある (対にならないサロゲートは U+FFFD にしてあるので、TextDecoder で読んでも変わらない)。
    // 日本語版などの Word 95 の 2 バイトの単位は、ピースごとに区切らずに読む (1 単位 = 1 字なので区切っても同じ)
    const allText = ext6 ? extText(raw) : UTF16.decode(raw);
    return { pieces, allText, chpx, papx };
  });
}

export function readDoc(cfb0: Cfb, password?: string): DocModel {   // 【変更 0.8512】password: 暗号化された文書を解くパスワード
  let cfb = cfb0;
  let wd = cfb.stream('WordDocument');
  if (!wd) throw new OfficeError('Word 文書として読めませんでした (WordDocument が見つかりません)。');
  let dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const wIdent = dv.getUint16(0, true);   // 【変更 0.1084】Word 6.0 / 95 は 0xA5DC
  // 【変更 0.3530】日本語・韓国語・中国語の Word 95 (0xA697〜0xA699) も読む。0.3529 までは「読めませんでした」と断っていた
  const cjk95 = wIdent >= 0xA697 && wIdent <= 0xA699;
  if (wIdent !== 0xA5EC && wIdent !== 0xA5DC && !cjk95) throw new OfficeError('Word 97-2003 形式の文書として読めませんでした。');
  const nFib = dv.getUint16(2, true);
  // 【変更 0.1084】Word 6.0 (nFib 101) と Word 95 (104) も読む。0.1083 までは断っていた。FIB の並び (文字数と各表の位置) は Word 97 と
  // 同じ順で、置き場が固定 (文字数 0x34〜、表の位置 0x58〜)。表の流れは無く、WordDocument の中にある。文字はコードページの 1 バイト・2 バイト。
  // 書式の指定は 1 バイトの番号 (docSprms6)。Word 2.0 以前 (nFib 100 未満) は断る
  if (nFib < 100) throw new OfficeError('Word 2.0 以前の形式の文書には対応していません。');
  const w6 = nFib < 0xC1;
  let flags = dv.getUint16(10, true);
  // 【変更 0.8512】暗号化された文書 (RC4・RC4 CryptoAPI) は、パスワードがあれば解いて読む (doc-crypt.ts)。無ければ・合わなければ
  // OfficePasswordError (画面の側が合言葉を聞いて開き直す)。0.8511 までは断っていた。Word 6.0 / 95 の暗号化は断る
  if (flags & 0x0100) {
    if (w6) throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');
    cfb = decryptDocCfb(cfb, wd, password);
    wd = cfb.stream('WordDocument')!;
    dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    flags = dv.getUint16(10, true);
  }
  const tbl = w6 ? wd : cfb.stream(flags & 0x0200 ? '1Table' : '0Table');
  if (!tbl) throw new OfficeError('Word 文書として読めませんでした (表の流れが見つかりません)。');
  const tdv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
  const data = w6 ? wd : cfb.stream('Data');   // Word 6.0 / 95 の図は WordDocument の中にある
  const sprms = w6 ? (cjk95 ? docSprms6Cjk : docSprms6) : docSprms;
  const csw = w6 ? 0 : dv.getUint16(32, true);
  const lw = 34 + csw * 2 + 2;
  const cslw = w6 ? 0 : dv.getUint16(lw - 2, true);
  const ccp = w6 ? (i: number) => dv.getInt32(0x34 + i * 4, true)
    : (i: number) => dv.getInt32(lw + 12 + i * 4, true);   // 0:本文 1:脚注 2:ヘッダー 3:マクロ 4:コメント 5:文末脚注 6:テキストボックス 7:ヘッダー内テキストボックス
  const fl = w6 ? 0x58 : lw + cslw * 4 + 2;
  const pair = (i: number) => ({ fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) });
  // 【追加 0.1084】Word 6.0 / 95 の書体の表 (全体の大きさ 2 バイトの後に、長さ 1 バイト・文字セット (4 バイト目)・名前 (6 バイト目から NUL まで))
  const ffn6: { chs: number; name: Uint8Array }[] = [];
  if (w6) {
    const ff = pair(15);
    const end = Math.min(wd.length, ff.fc + Math.min(ff.lcb, dv.getUint16(ff.fc, true) || ff.lcb));
    for (let q = ff.fc + 2; q + 6 < end;) {
      const len = wd[q] + 1;
      let z = q + 6;
      while (z < Math.min(end, q + len) && wd[z]) z++;
      ffn6.push({ chs: wd[q + 4], name: wd.slice(q + 6, z) });
      q += len;
    }
  }
  // 【追加 0.3530】E5: 日本語版などの Word 95 は本文を UTF-16 で持つことがある (fExtChar)
  const ext6 = w6 && !!(flags & 0x1000);
  const cp6n = w6 ? word6Codepage(dv.getUint16(6, true), ffn6.map(f => f.chs)) : 1252;
  const cp6 = w6 ? codepageDecoder(cp6n) : null;   // 書体の名前など
  const dec6 = ext6 ? null : cp6;   // 本文
  // 【追加 0.3530】fExtChar の文字は 2 バイトの単位で、0x3000 以上は 2 バイト文字 (上位・下位の順のコードページの文字)、
  // それより下は下位の 1 バイトが書体のコードページの文字 (LibreOffice の ww8par.cxx と同じ読み方)
  const cjkDec = ext6 ? codepageDecoder(cp6n !== 1252 ? cp6n : wIdent === 0xA699 ? 949 : wIdent === 0xA698 ? 950 : 932) : null;
  const extText = (u8: Uint8Array) => {
    let out = '';
    for (let i = 0; i + 1 < u8.length; i += 2) {
      const u = u8[i] | u8[i + 1] << 8;
      out += u >= 0x3000 ? (cjkDec!.decode(new Uint8Array([u >> 8, u & 0xFF]))[0] ?? '?') : String.fromCharCode(u & 0xFF);
    }
    return out;
  };

  // ---- ピース表・本文・FKP (書式の表) ----
  // 【変更 0.9826】読むのは rust/kernels/src/doc.rs の doc_layout (0.9825 までの TypeScript は tests/unit/ref/doc-layout-ts.ts)。
  // 日本語版などの Word 95 の 2 バイトの単位 (fExtChar) だけは、ここでコードページで読む (extText)
  const { pieces, allText, chpx, papx } = docLayout(wd, tbl, w6, ext6, !!(flags & 0x0004), w6 ? dv.getUint32(0x18, true) : 0, w6 ? dv.getUint32(0x1C, true) : 0, pair(33), pair(12), pair(13), extText);
  const pieceAt = (cp: number) => {
    let lo = 0, hi = pieces.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pieces[m].cs <= cp) lo = m; else hi = m - 1; }
    return pieces[lo];
  };
  // 文字位置 (CP) からファイルの位置 (FC) を出す。圧縮した断片は 1 字 1 バイト、そうでなければ 2 バイト
  const fcOf = (cp: number) => { const pc = pieceAt(cp); return pc.fc + (cp - pc.cs) * (pc.comp ? 1 : 2); };
  const runAt = (runs: DocFkpRun[], fc: number) => {
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (runs[m].f1 <= fc) lo = m + 1; else if (runs[m].f0 > fc) hi = m - 1; else return runs[m];
    }
    return null;
  };

  // ---- 書体名 ----
  const fonts: string[] = [];
  const ff = pair(15);
  if (w6) for (const f of ffn6) fonts.push(cp6!.decode(f.name));   // 【追加 0.1084】
  else if (ff.lcb > 4) {
    let q = ff.fc;
    const cnt = tdv.getUint16(q, true);
    q += 4;
    for (let i = 0; i < cnt && q < ff.fc + ff.lcb; i++) {
      const len = tbl[q] + 1;
      let s = '';
      for (let k = q + 40; k + 1 < q + len; k += 2) { const c = tdv.getUint16(k, true); if (!c) break; s += String.fromCharCode(c); }
      fonts.push(s);
      q += len;
    }
  }

  // ---- スタイル ----
  const styles: (DocStyle | null)[] = [];
  let defFonts = [0, 0, 0];
  const st = pair(1);
  if (st.lcb > 4) {
    const cbStshi = tdv.getUint16(st.fc, true);
    const cstd = tdv.getUint16(st.fc + 2, true), cbBase = tdv.getUint16(st.fc + 4, true);
    if (w6 && cbStshi >= 14) { const f = tdv.getUint16(st.fc + 2 + 12, true); defFonts = [f, f, f]; }   // 【追加 0.1084】Word 6.0 / 95 は書体 1 つ
    else if (cbStshi >= 18) defFonts = [tdv.getUint16(st.fc + 2 + 12, true), tdv.getUint16(st.fc + 2 + 14, true), tdv.getUint16(st.fc + 2 + 16, true)];
    let q = st.fc + 2 + cbStshi;
    for (let i = 0; i < cstd && q + 2 <= st.fc + st.lcb; i++) {
      const cb = tdv.getUint16(q, true);
      const s0 = q + 2;
      q = s0 + cb;
      if (!cb) { styles.push(null); continue; }
      try {
        const w0 = tdv.getUint16(s0, true), w1 = tdv.getUint16(s0 + 2, true), w2 = tdv.getUint16(s0 + 4, true);
        const sti = w0 & 0x0FFF, stk = w1 & 0x000F, base = w1 >> 4, cupx = w2 & 0x000F;
        let r = s0 + cbBase;
        let name = '';
        if (w6) {
          // 【追加 0.1084】Word 6.0 / 95 の名前は長さ 1 バイト + コードページの文字 + NUL。後ろの UPX は偶数の位置から
          const cch = tbl[r];
          name = cp6!.decode(tbl.subarray(r + 1, r + 1 + cch));
          r += 1 + cch + 1;
          if ((r - s0) & 1) r++;
        } else {
          const cch = tdv.getUint16(r, true);
          for (let k = 0; k < cch; k++) name += String.fromCharCode(tdv.getUint16(r + 2 + k * 2, true));
          r += 2 + cch * 2 + 2;
        }
        const upx = [];
        for (let k = 0; k < cupx && r + 2 <= q; k++) {
          const cbu = tdv.getUint16(r, true);
          upx.push([r + 2, r + 2 + cbu]);
          r += 2 + cbu + (cbu & 1);
        }
        const sty: DocStyle = { sti, stk, base, name, pap: null, chp: null };
        if (stk === 1) { if (upx[0]) sty.pap = [upx[0][0] + 2, upx[0][1]]; if (upx[1]) sty.chp = upx[1]; }
        else if (stk === 2) { if (upx[0]) sty.chp = upx[0]; }
        styles.push(sty);
      } catch { styles.push(null); }
    }
  }
  // ---- 【追加 0.3529】箇条書き・段落番号の表 (PlfLst・PlfLfo。[MS-DOC] 2.9.147・2.9.131) ----
  // 0.3528 までは読まず、箇条書きの印・段落番号 (1. ・①・ア など) が出なかった
  type DocLvl = { start: number; nfc: number; follow: number; xst: string; font: string | null; papx: [number, number] | null };
  const lists = new Map<number, DocLvl[]>();   // lsid → 段ごとの書式
  const lfoLsid: number[] = [];                 // LFO の番号 (0 から) → lsid
  if (!w6) {
    try {
      const pl = pair(73), pf = pair(74);
      if (pl.lcb >= 2 && pl.fc + pl.lcb <= tbl.length) {
        const cLst = tdv.getUint16(pl.fc, true);
        let q = pl.fc + 2 + cLst * 28;
        const end = tbl.length;   // 段の書式 (LVL) は PlfLst の範囲の外、すぐ後ろに並ぶ
        for (let i = 0; i < cLst && q < end && pl.fc + 2 + i * 28 + 28 <= end; i++) {
          const o = pl.fc + 2 + i * 28;
          const lsid = tdv.getInt32(o, true), simple = !!(tbl[o + 26] & 1);
          const lvls: DocLvl[] = [];
          for (let k = 0; k < (simple ? 1 : 9) && q + 28 <= end; k++) {
            const start = tdv.getInt32(q, true), nfc = tbl[q + 4], follow = tbl[q + 15];
            const cbChpx = tbl[q + 24], cbPapx = tbl[q + 25];
            const papx: [number, number] = [q + 28, q + 28 + cbPapx];
            const cs = q + 28 + cbPapx, ce = cs + cbChpx;
            let font: string | null = null;
            for (const x of sprms(tbl, cs, ce)) if (x.sprm === 0x4A4F || x.sprm === 0x4A51) font = fonts[tdv.getUint16(x.p, true)] || font;
            const cch = tdv.getUint16(ce, true);
            let xst = '';
            for (let c = 0; c < cch && ce + 2 + c * 2 + 2 <= end; c++) xst += String.fromCharCode(tdv.getUint16(ce + 2 + c * 2, true));
            lvls.push({ start, nfc, follow, xst, font, papx: cbPapx ? papx : null });
            q = ce + 2 + cch * 2;
          }
          lists.set(lsid, lvls);
        }
      }
      if (pf.lcb >= 4 && pf.fc + pf.lcb <= tbl.length) {
        const n = Math.min(tdv.getUint32(pf.fc, true), Math.floor((pf.lcb - 4) / 16));
        for (let i = 0; i < n; i++) lfoLsid.push(tdv.getInt32(pf.fc + 4 + i * 16, true));
      }
    } catch (e) { ignored('箇条書きの表が読めなければ番号を出さない', e); }
  }
  // 番号の数え: lsid ごとに 9 段
  const listCount = new Map<number, number[]>();
  const NFC = ['decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter', 'ordinal', 'decimal', 'decimal', 'decimal', 'decimal',
    'ideographDigital', 'japaneseCounting', 'aiueo', 'iroha', 'decimalFullWidth', 'decimal', 'japaneseLegal', 'japaneseDigitalTenThousand',
    'decimalEnclosedCircle', 'decimalFullWidth2', 'aiueoFullWidth', 'irohaFullWidth', 'decimalZero', 'bullet', 'decimal', 'decimal',
    'decimalEnclosedFullstop', 'decimalEnclosedParen', 'decimalEnclosedCircleChinese', 'ideographEnclosedCircle', 'ideographTraditional',
    'ideographZodiac', 'ideographZodiacTraditional'];
  const listLabel = (P: DocPap): { text: string; lvl: DocLvl } | null => {
    if (!P.ilfo || P.ilfo < 1 || P.ilfo > lfoLsid.length) return null;
    const lsid = lfoLsid[P.ilfo - 1], lvls = lists.get(lsid);
    if (!lvls || !lvls.length) return null;
    const ilvl = Math.min(Math.max(0, P.ilvl || 0), lvls.length - 1);
    const lvl = lvls[ilvl];
    let cnt = listCount.get(lsid);
    if (!cnt) listCount.set(lsid, cnt = lvls.map(l => l.start - 1));
    cnt[ilvl]++;
    for (let k = ilvl + 1; k < cnt.length; k++) cnt[k] = lvls[k].start - 1;
    let text = '';
    for (const ch of lvl.xst) {
      const c = ch.charCodeAt(0);
      if (c < 9) { const l = lvls[c] || lvl; text += l.nfc === 23 ? '' : fmtListNum(Math.max(0, cnt[c] ?? 0), NFC[l.nfc] || (l.nfc === 255 ? 'none' : 'decimal')); }
      else if (c >= 0xF000 && c <= 0xF0FF) text += mapSymbol(lvl.font || 'Symbol', c);
      else text += ch;
    }
    if (lvl.nfc === 23 && /^[\uF000-\uF0FF]?$/.test(lvl.xst) && !text) text = '•';
    return { text, lvl };
  };

  const chain = (istd: number) => {
    const out: DocStyle[] = [];
    for (let g = 0; g < 16 && istd !== 0x0FFF; g++) { const st = styles[istd]; if (!st) break; out.unshift(st); istd = st.base; }
    return out;
  };

  // ---- 書式を当てる ----
  const baseR: DocChp = { b: false, i: false, u: 0, strike: false, sz: 20, color: null, hl: null, va: 0, vanish: false,
    fA: fonts[defFonts[0]] || null, fE: fonts[defFonts[1]] || null, spec: false, pic: null, istdC: 0 };
  // 文字の書式の切り替え (太字など) の値。0 は切、1 は入、0x80 はスタイルのまま、それ以外 (0x81) はスタイルの逆
  const toggle = (v: number, cur: boolean) => v === 0 ? false : (v === 1 ? true : (v === 0x80 ? cur : !cur));
  // 文字の書式の変更の並び (sprm) を R に当てる (CHPX・スタイルの両方で使う)
  const applyChp = (R: DocChp, s: number, e: number, buf: Uint8Array, bdv: DataView) => {
    for (const x of sprms(buf, s, e)) {
      const o = x.p;
      switch (x.sprm) {
        case 0x0835: R.b = toggle(buf[o], R.b); break;
        case 0x0836: R.i = toggle(buf[o], R.i); break;
        case 0x0837: R.strike = toggle(buf[o], R.strike); break;
        case 0x083C: R.vanish = toggle(buf[o], R.vanish); break;
        case 0x0854: case 0x0858: R.emboss = toggle(buf[o], !!R.emboss); break;   // 【追加 0.13011】
        case 0x0839: R.shadow = toggle(buf[o], !!R.shadow); break;
        case 0x0838: R.outline = toggle(buf[o], !!R.outline); break;
        case 0x083A: R.smallCaps = toggle(buf[o], !!R.smallCaps); break;
        case 0x083B: R.caps = toggle(buf[o], !!R.caps); break;
        case 0x0800: R.del = toggle(buf[o], !!R.del); break;   // 【追加 0.3527】変更履歴の削除
        case 0x2A3E: R.u = buf[o]; break;
        case 0x4A43: R.sz = bdv.getUint16(o, true); break;
        case 0x2A42: R.color = DOC_ICO[buf[o]] || null; break;
        case 0x6870: R.color = buf[o + 3] === 0xFF ? null : toHex(buf[o], buf[o + 1], buf[o + 2]); break;
        case 0x2A48: R.va = buf[o]; break;
        case 0x2A0C: R.hl = DOC_ICO[buf[o]] || null; break;
        case 0x0855: R.spec = !!buf[o]; break;
        case 0x6A03: R.pic = bdv.getUint32(o, true); break;
        case 0x4A4F: R.fA = fonts[bdv.getUint16(o, true)] || R.fA; break;
        case 0x4A50: R.fE = fonts[bdv.getUint16(o, true)] || R.fE; break;
        case 0x4A30: R.istdC = bdv.getUint16(o, true); break;
        // 【追加 0.3532】I6: 日本語の文書でよく使う文字の書式 (0.3531 までは読まず、傍点・囲み線・網掛け・割注などが消えた)
        case 0x2A34: R.kcd = buf[o]; break;
        case 0x4852: R.scale = bdv.getUint16(o, true); break;
        case 0x8840: R.spc = bdv.getInt16(o, true); break;
        case 0x2A53: R.dstrike = toggle(buf[o], !!R.dstrike); break;
        case 0xCA72: if (x.len >= 8) R.cbrc = { w: buf[o + 4], type: buf[o + 5], ico: 0, color: buf[o + 3] === 0xFF ? null : toHex(buf[o], buf[o + 1], buf[o + 2]) }; break;
        case 0x6865: R.cbrc = { w: buf[o], type: buf[o + 1], ico: buf[o + 2] }; break;
        case 0xCA71: if (x.len >= 10) R.cshd = shdCss(bdv.getUint32(o, true), bdv.getUint32(o + 4, true), bdv.getUint16(o + 8, true)); break;
        case 0x4866: { const v = bdv.getUint16(o, true); R.cshd = shd80Css(v); break; }
        case 0xCA78: if (x.len >= 2) { const v = bdv.getUint16(o, true); R.tny = !!(v & 1); R.warichu = !!(v & 2); R.bracket = (v >> 8) & 7; } break;
        case 0x6A09: if (x.len >= 3) { R.symF = fonts[bdv.getUint16(o, true)] || null; R.sym = x.len >= 4 ? bdv.getUint16(o + 2, true) : buf[o + 2]; } break;
      }
    }
  };
  const styleR = new Map<number, DocChp>();
  const rOfStyle = (istd: number) => {
    if (styleR.has(istd)) return styleR.get(istd)!;
    const R = { ...baseR };
    for (const s of chain(istd)) if (s.chp) applyChp(R, s.chp[0], s.chp[1], tbl, tdv);
    styleR.set(istd, R);
    return R;
  };
  // 段落の書式の変更の並び (sprm) を P に当てる (PAPX・スタイルの両方で使う)
  const applyPap = (P: DocPap, s: number, e: number, buf: Uint8Array, bdv: DataView) => {
    for (const x of sprms(buf, s, e)) {
      const o = x.p;
      switch (x.sprm) {
        case 0x2403: case 0x2461: P.jc = buf[o]; break;
        case 0x840F: case 0x845E: P.indL = bdv.getInt16(o, true); break;
        case 0x840E: case 0x845D: P.indR = bdv.getInt16(o, true); break;
        case 0x8411: case 0x8460: P.indF = bdv.getInt16(o, true); break;
        case 0xA413: P.spB = bdv.getUint16(o, true); break;
        case 0xA414: P.spA = bdv.getUint16(o, true); break;
        case 0x6412: P.line = bdv.getInt16(o, true); P.mult = bdv.getUint16(o + 2, true) === 1; break;
        case 0x2416: P.inTable = !!buf[o]; break;
        case 0x2417: P.ttp = !!buf[o]; break;
        case 0x6649: P.itap = bdv.getInt32(o, true); break;
        case 0x244B: P.innerCell = !!buf[o]; break;
        case 0x244C: P.innerTtp = !!buf[o]; break;
        case 0x2407: P.pbb = !!buf[o]; break;
        case 0xD608: P.tdef = [o, o + x.len]; break;
        case 0x9407: P.rowH = bdv.getInt16(o, true); break;
        case 0xD609: P.shd80 = [o, o + x.len]; break;
        case 0xD612: P.shd = [o, o + x.len]; break;
        case 0xC64D: if (x.len >= 10) P.pshd = shdCss(bdv.getUint32(o, true), bdv.getUint32(o + 4, true), bdv.getUint16(o + 8, true)); break;
        case 0x442D: P.pshd = shd80Css(bdv.getUint16(o, true)); break;
        // 【追加 0.3526】表全体の罫線・セルの範囲の罫線・表の揃え (0.3525 までは読まず、セルに罫線が無い表は罫線が消えていた)
        case 0xD613: P.tbrc = [o, o + x.len]; break;
        case 0xD605: P.tbrc80 = [o, o + x.len]; break;
        case 0xD62F: P.tsetbrc = [...(P.tsetbrc || []), [o, o + x.len, 8]]; break;
        case 0xD620: P.tsetbrc = [...(P.tsetbrc || []), [o, o + x.len, 4]]; break;
        case 0x5400: case 0x548A: P.tjc = bdv.getUint16(o, true); break;
        case 0x460B: P.ilfo = bdv.getInt16(o, true); break;   // 【追加 0.3529】箇条書き
        case 0x260A: P.ilvl = buf[o]; break;
        // 【追加】部品と同じ: Word 6.0 / 95 の番号・表の罫線の有無、タブ位置
        case 0xC63E: if (w6) P.anld = [o, o + x.len]; break;
        case 0x25FF: if (w6) P.nlvl = buf[o]; break;
        case 0x25FE: if (w6) P.w6tb = true; break;
        case 0xC60D: case 0xC615: { const t = tabChange(buf, o, o + x.len, x.sprm === 0xC615); if (t && JSON.stringify(P.tabs || []).length < 4096) P.tabs = [...(P.tabs || []), t]; break; }
      }
    }
  };
  const styleP = new Map<number, DocPap>();
  const pOfStyle = (istd: number) => {
    if (styleP.has(istd)) return styleP.get(istd)!;
    const P: DocPap = { istd };
    for (const s of chain(istd)) if (s.pap) applyPap(P, s.pap[0], s.pap[1], tbl, tdv);
    styleP.set(istd, P);
    return P;
  };

  // ---- セクション (用紙) ----
  const sects: DocSect[] = [];
  const ihdt6: number[] = [];
  const sed = pair(6);
  if (sed.lcb >= 16) {
    const n = Math.floor((sed.lcb - 4) / 16);
    for (let i = 0; i < n; i++) {
      const cpEnd = tdv.getUint32(sed.fc + (i + 1) * 4, true);
      const fcSepx = tdv.getUint32(sed.fc + (n + 1) * 4 + i * 12 + 2, true);
      const s: DocSect = { cpEnd, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null, vertical: false };
      if (fcSepx !== 0xFFFFFFFF && fcSepx + 2 < wd.length) {
        const cb = dv.getUint16(fcSepx, true);
        for (const x of sprms(wd, fcSepx + 2, fcSepx + 2 + cb)) {
          const o = x.p;
          switch (x.sprm) {
            case 0xB01F: s.pgW = dv.getUint16(o, true); break;
            case 0xB020: s.pgH = dv.getUint16(o, true); break;
            case 0xB021: s.mL = dv.getUint16(o, true); break;
            case 0xB022: s.mR = dv.getUint16(o, true); break;
            case 0x9023: s.mT = Math.abs(dv.getInt16(o, true)); break;
            case 0x9024: s.mB = Math.abs(dv.getInt16(o, true)); break;
            case 0x500B: s.cols = dv.getUint16(o, true) + 1; break;
            case 0x9031: s.pitchRaw = dv.getInt16(o, true); break;
            case 0x5032: s.clm = dv.getUint16(o, true); break;
            // 【変更 0.803】5 も縦 (1・3・5 は行の中を上から下へ、次の行は左へ。[MS-DOC] sprmSTextFlow・[MS-ODRAW] MSOTXFL)
            case 0x5033: { const f = dv.getUint16(o, true); s.vertical = f === 1 || f === 3 || f === 5; break; }
            // 【追加 0.3531】先頭ページのヘッダー・フッターを別にする印と、ヘッダー・フッターの用紙の端からの位置
            case 0x300A: s.titlePg = wd[o] !== 0; break;
            case 0xB017: s.hdrTop = dv.getUint16(o, true); break;
            case 0xB018: s.ftrBottom = dv.getUint16(o, true); break;
            // 【追加 0.8513】Word 6.0 / 95 のセクションが持つヘッダー・フッターの印 (sprmSGprfIhdt。Word 97 では使わない)
            case 0x3014: if (w6) ihdt6[i] = wd[o]; break;
            case 0x3009: s.bkc = wd[o]; break;
          }
        }
        if (s.pitchRaw && s.clm && s.clm !== 0) s.pitch = s.pitchRaw / 20;
      }
      sects.push(s);
    }
  }
  if (!sects.length) sects.push({ cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null });

  // ---- 段落と文字の組み立て ----
  const mainLen = Math.min(ccp(0), allText.length);   // 【修正 0.506】FIB の値を本文の文字数で抑える (細工した値で 21 億回まわった)
  const props = (cp: number) => {
    const fc = fcOf(cp);
    const pr = runAt(papx, fc);
    return pr;
  };
  // 段落 → 書式付きの文字の並び
  const fldStack: string[] = [];
  const fldInstr: string[] = [], fldR: (DocChp | null)[] = [];   // 【追加 0.3525】欄の命令の文字と、その書式
  let eqDepth = 0;   // 【追加 0.3525】EQ の欄の結果の中 (出さない)
  let instrDepth = 0;   // 【追加 0.900】fldStack の中の 'instr' の数 (R7)
  let fnNo = 0;
  // 【追加 0.3534】I7: コメント (注釈)。本文の参照の印 (0x05) の位置は PlcfandRef (FIB の 4 番目の組。位置の後ろに ATRDPre10 30 バイトずつ:
  // 頭文字 (長さ 2 + 9 字) と作者の番号)、本文は脚注・ヘッダーの後ろの注釈の文字 (ccpAtn) を PlcfandTxt (5 番目) で分ける。作者の名前は
  // GrpXstAtnOwners (36 番目) の並び。0.3533 までは読まず、コメントが出なかった。Word 6.0 / 95 はまだ
  const cmtAt = new Map<number, number>();
  const comments: { author: string; initials: string; text: string }[] = [];
  const andRef = pair(4), andTxt = pair(5);
  // 【追加 0.8513】Word 6.0 / 95 も読む: 記録は 20 バイト (頭文字は長さ 1 バイト + 9 バイト、作者の番号は 10 バイト目)、作者の名前は
  // 長さ 1 バイトの文字列の並び (どちらも文書のコードページ)。litchi (Apache-2.0) の Word 6 の読み方を参考に自前で書いた
  const atrd = w6 ? 20 : 30;
  if (ccp(4) > 0 && andRef.lcb >= 4 + atrd && andTxt.lcb >= 8) {
    try {
      const owners: string[] = [];
      const ow = pair(36);
      for (let q = ow.fc, k = 0; q + (w6 ? 1 : 2) <= ow.fc + ow.lcb && k < 0x10000; k++) {
        if (w6) { const n = tbl[q]; owners.push(cp6!.decode(tbl.subarray(q + 1, Math.min(ow.fc + ow.lcb, q + 1 + n)))); q += 1 + n; continue; }
        const n = tdv.getUint16(q, true);
        owners.push(UTF16.decode(tbl.subarray(q + 2, q + 2 + n * 2)));
        q += 2 + n * 2;
      }
      const n = Math.floor((andRef.lcb - 4) / (atrd + 4));
      const nt = Math.floor(andTxt.lcb / 4) - 1;
      const base = Math.min(allText.length, ccp(0) + ccp(1) + ccp(2) + ccp(3));
      for (let i = 0; i < n; i++) {
        const cp = tdv.getUint32(andRef.fc + i * 4, true);
        const o = andRef.fc + (n + 1) * 4 + i * atrd;
        const ini = (w6 ? cp6!.decode(tbl.subarray(o + 1, o + 1 + Math.min(9, tbl[o])))
          : UTF16.decode(tbl.subarray(o + 2, o + 2 + Math.min(9, tdv.getUint16(o, true)) * 2))).trim();
        const author = (owners[tdv.getUint16(o + (w6 ? 10 : 20), true)] || '').trim();
        let text = '';
        if (i < nt) {
          const a = tdv.getUint32(andTxt.fc + i * 4, true), b = tdv.getUint32(andTxt.fc + (i + 1) * 4, true);
          text = allText.slice(base + a, Math.min(allText.length, base + b)).replace(/^\x05/, '');
          text = text.replace(/[\x13][^\x14\x15]*[\x14]?/g, '').replace(/[\x00-\x08\x0E-\x1F\x15]/g, '').split(/[\r\x07]/).map(x => x.trim()).filter(Boolean).join('\n');
        }
        comments.push({ author, initials: ini, text });
        cmtAt.set(cp, comments.length);
      }
    } catch (e) { console.warn('doc のコメント:', e); }
  }
  // 【追加 0.3533】I5: 浮動する図・図形 (本文の錨 0x08 の位置 → 図形)。Word 6.0 / 95 は形が違うのでまだ
  let spaMap = new Map<number, DocShape[]>();
  if (!w6) try { spaMap = readDocShapes(tbl, wd, pair(40), pair(50)); } catch (e) { console.warn('doc の図形:', e); }
  // 文字位置 cs〜ce の段落を作る。段落の書式は段落記号 (ce) の PAPX とスタイルから、
  // 本文は文字の書式の切れ目ごとに items に分ける
  const buildPara = (cs: number, ce: number): DocPara => {
    const mark = props(ce);
    const P = { ...pOfStyle(mark ? mark.istd : 0) };
    if (mark && mark.e > mark.s) applyPap(P, mark.s, mark.e, wd, dv);
    const R0 = rOfStyle(P.istd || 0);
    const items: DocItem[] = [];
    let lastKey: DocChp | null = null;
    // 【追加 0.3529】箇条書き・段落番号の印。段の字下げ (ぶら下げ) は段落に字下げが無ければ使う
    const label = ce > cs || P.ilfo ? listLabel(P) : null;
    if (label) {
      if (label.lvl.papx && P.indL === undefined && P.indF === undefined) {
        const Q = { istd: 0 } as DocPap;
        applyPap(Q, label.lvl.papx[0], label.lvl.papx[1], tbl, tdv);
        if (Q.indL !== undefined) P.indL = Q.indL;
        if (Q.indF !== undefined) P.indF = Q.indF;
      }
      if (label.text) items.push({ text: label.text + (label.lvl.follow === 0 ? '\t' : label.lvl.follow === 1 ? ' ' : ''), R: R0 });
    }
    const rCache = new Map<number, DocChp>();
    for (let cp = cs; cp < ce; cp++) {
      const ch = allText.charCodeAt(cp);
      const fc = fcOf(cp);
      const cr = runAt(chpx, fc);
      const key = cr ? cr.s : 0;
      let R = rCache.get(key);
      if (!R) {
        R = { ...R0 };
        if (cr && cr.e > cr.s) {
          // 文字スタイル (sprmCIstd) があれば、その書式を先に当ててから直接の書式を重ねる
          const tmp = { ...R0 };
          applyChp(tmp, cr.s, cr.e, wd, dv);
          if (tmp.istdC && styles[tmp.istdC]) for (const s of chain(tmp.istdC)) if (s.chp) applyChp(R, s.chp[0], s.chp[1], tbl, tdv);
          applyChp(R, cr.s, cr.e, wd, dv);
        }
        rCache.set(key, R);
      }
      // 【修正 0.900】積んである 'instr' の数を数で持つ。0.887 までは 1 文字ごとに fldStack.includes('instr') で積んだ全部を見たので、
      // 0x13 0x14 の組を並べた文書で、組の数 × 後ろの文字の数の時間がかかった (460 KB で 46 秒。0.877 のレビュー R7)
      // 【変更 0.3525】一番外の欄の命令の文字を集め、EQ (数式。ルビ・囲い文字) なら命令から文字を作って出す (結果の部分は出さない)。
      // 0.3524 までは命令を読み飛ばしたので、ルビを振った語・囲い文字が消えていた
      if (ch === 0x13) { fldStack.push('instr'); fldInstr.push(''); fldR.push(R); instrDepth++; continue; }
      if (ch === 0x14 || ch === 0x15) {
        const top = fldStack.length - 1;
        const wasInstr = top >= 0 && fldStack[top] === 'instr';
        if (wasInstr && top === 0) {
          // 【追加 0.3531】PAGE の欄はページ番号を描くときに入れる (保存した時の結果の文字は出さない)
          const eq = /^\s*PAGE(\s|\\|$)/i.test(fldInstr[top]) ? [{ pageNo: true, R: fldR[top] || R }] : eqItems(fldInstr[top], fldR[top] || R);
          if (eq) { items.push(...eq); lastKey = null; }
          fldStack[top] = eq ? 'eq' : 'result';
          if (eq) eqDepth++;
        } else if (wasInstr) fldStack[top] = 'result';
        if (wasInstr) instrDepth--;
        if (ch === 0x15) { if (fldStack.pop() === 'eq') eqDepth--; fldInstr.pop(); fldR.pop(); }
        continue;
      }
      if (instrDepth > 0) {
        if (fldStack.length === 1 && ch >= 0x20) fldInstr[0] += allText[cp];
        continue;
      }
      if (eqDepth > 0) continue;
      // 【変更 0.3527】変更履歴で削除した文字も出さない (訂正後の本文。docx の w:del・RTF の \deleted と同じ)。0.3526 までは
      // 削除した文字と書き足した文字を続けて出した (「When」を「While」に直した所が「Whenile」)
      // 【変更 0.8513】コメントの参照の印は隠し文字でも出す (Word 6.0 / 95 は「コメント参照」のスタイルが隠し文字。LibreOffice も出す)
      if (ch === 0x05 && R.spec && !R.del) { const k = cmtAt.get(cp); if (k) { items.push({ cmt: k, R: R.vanish ? { ...R, vanish: false } : R }); lastKey = null; } continue; }   // 【追加 0.3534】
      if (R.vanish || R.del) continue;
      if (ch === 0x01 && R.pic !== null && R.spec) { items.push({ pic: R.pic }); lastKey = null; continue; }
      if (ch === 0x02 && R.spec) { items.push({ note: ++fnNo, R }); lastKey = null; continue; }
      if (ch === 0x0C) { items.push({ page: true }); lastKey = null; continue; }
      if (ch === 0x08) { const sh = spaMap.get(cp); if (sh) { items.push({ shapes: sh }); lastKey = null; } continue; }
      if (ch === 0x0B || ch === 0x0E) { items.push({ br: true }); lastKey = null; continue; }
      let s;
      if (ch === 0x09) s = '\t';
      else if (ch === 0x1E) s = '‑';
      else if (ch === 0x1F) s = '­';
      else if (ch === 0xA0 && !w6) s = ' ';
      // 【追加 0.3524】記号 (挿入→記号と特殊文字。sprmCSymbol) は、本文には「(」(0x28) だけがあり、書体と文字は書式の側にある。
      // ([MS-DOC] 2.6.1)。Symbol・Wingdings の私用領域の文字は見た目の近い Unicode に直す (docx の w:sym と同じ mapSymbol)。0.3523 までは「(」を出していた
      else if (R.sym !== undefined && ch === 0x28) s = mapSymbol(R.symF || null, R.sym);
      else if (ch < 0x20) continue;
      // 【追加 0.3529】Symbol・Wingdings の書体の文字 (記号を書体で選んだもの。本文の私用領域 F0xx も) は見た目の近い Unicode に直す
      // (docx と同じ)。0.3528 までは「m」「ü」などがそのまま出た
      else if ((ch >= 0xF000 && ch <= 0xF0FF) || (ch < 0x100 && R.fA && /^(symbol|wingdings)/i.test(R.fA))) s = mapSymbol(R.fA || 'Symbol', ch);
      else s = allText[cp];
      if (lastKey === R) items[items.length - 1].text += s;
      else { items.push({ text: s, R }); lastKey = R; }
    }
    return { P, items };
  };
  // 本文を段落に分け、表の部分を組み直す
  // 【修正 0.209】セクションの区切り (0x0C) は段落の終わりも兼ねる。0.208 は段落記号 (0x0D) だけを見ていたので、
  // セクションの最後の段落が次のセクションの頭とつながり、余計なページが 1 枚できていた。
  const sedEnds = new Set(sects.map(s => s.cpEnd));
  const blocks: DocBlock[] = [];
  let rowCells: DocPara[][] = [], cellParas: DocPara[] = [];
  let pos = 0;
  let tapCells = 0;   // 【追加 0.900】行の書式として作ったセルの数 (R5)
  for (let cp = 0; cp < mainLen; cp++) {
    const ch = allText.charCodeAt(cp);
    if (ch !== 0x0D && ch !== 0x07 && !(ch === 0x0C && sedEnds.has(cp + 1))) continue;
    const para = buildPara(pos, cp);
    pos = cp + 1;
    const P = para.P;
    if (P.inTable || ch === 0x07) {
      if (P.ttp && !P.innerTtp) {
        // 行の終わり: 行の書式 (列の幅・結合・罫線) を読む
        // 【修正 0.900】文書全体で作る行の書式のセルの数に上限を置く。0.887 までは、段落の書式 1 つが本文の全部を覆う文書で、
        // 行の終わりの印 1 バイトごとに 200 セルの行を作り、37 KB で 750 MB 使った (0.877 のレビュー R5)
        const tap = readTap(P, wd, dv, w6);
        tapCells += tap.cells ? tap.cells.length : 0;
        if (tapCells > DOC_TABLE_CELLS) throw new OfficeError(TABLE_CELLS_MSG);
        blocks.push({ row: true, cells: rowCells, tap });
        rowCells = [];
        cellParas = [];
        continue;
      }
      if (P.innerTtp) continue;
      cellParas.push(para);
      if (ch === 0x07 && (!P.itap || P.itap <= 1) && !P.innerCell) { rowCells.push(cellParas); cellParas = []; }
      continue;
    }
    if (cellParas.length || rowCells.length) {
      // 行の終わりの印が無いまま表が終わった
      if (cellParas.length) rowCells.push(cellParas);
      blocks.push({ row: true, cells: rowCells, tap: null });
      rowCells = []; cellParas = [];
    }
    blocks.push({ para, cpEnd: cp });
  }
  if (cellParas.length) rowCells.push(cellParas);
  if (rowCells.length) blocks.push({ row: true, cells: rowCells, tap: null });

  // 脚注・テキストボックスの文字 (書式なし)
  const plain = (s: string) => s.replace(/[\x13][^\x14\x15]*[\x14]?/g, '').replace(/[\x00-\x08\x0E-\x1F\x15]/g, '').split(/[\r\x07]/);
  const notes: string[] = [];
  const ftnTxt = pair(3);
  if (ccp(1) > 0 && ftnTxt.lcb >= 8) {
    const n = Math.floor(ftnTxt.lcb / 4) - 1;
    const base = mainLen;
    // 【修正 0.506】脚注の表が表の流れの外を指していても、本文は開く (脚注だけを諦める)
    try {
      for (let i = 0; i < n; i++) {
        const a = tdv.getUint32(ftnTxt.fc + i * 4, true), b = tdv.getUint32(ftnTxt.fc + (i + 1) * 4, true);
        const t = allText.slice(base + a, base + b).replace(/^\x02/, '');
        notes.push(plain(t).filter(x => x.trim()).join('\n'));
      }
    } catch (e) { console.warn('doc の脚注:', e); }
  }
  // 【追加 0.3531】I4: ヘッダー・フッター。ヘッダーの文字は脚注の後ろ (ccpHdd)、区切りは Plcfhdd (FIB の 11 番目の組) で、先頭の 6 つは
  // 脚注の区切り線など、その後ろはセクションごとに 6 つ (偶数ページのヘッダー・奇数ページのヘッダー・偶数のフッター・奇数のフッター・
  // 先頭ページのヘッダー・先頭のフッター)。空のものは前のセクションのものを引き継ぐ ([MS-DOC] 2.8.11、POI の HeaderStories)。
  // 0.3530 までは読まず、ページ番号・文書名などが出なかった。Word 6.0 / 95 は並びが違う (sprmSGprfIhdt で有るものだけ) のでまだ
  // 【追加 0.8513】Word 6.0 / 95 の表は、文書 (DOP の 2 バイト目: 区切り線など) とセクション (sprmSGprfIhdt) の印が立つものだけを並べる。
  // 印の順に当てはめて Word 97 と同じ並び (6 + セクションごとに 6) に広げる (litchi (Apache-2.0) の Word 6 の読み方を参考に自前で書いた)
  const hdd = pair(11);
  if (ccp(2) > 0 && hdd.lcb >= (w6 ? 8 : 8 + 6 * 4)) {
    try {
      let cps: number[] = [];
      for (let i = 0; i < Math.floor(hdd.lcb / 4); i++) cps.push(tdv.getUint32(hdd.fc + i * 4, true));
      if (w6) cps = expandHdd6(cps, ccp(2), pair(31).lcb >= 2 ? wd[pair(31).fc + 1] : 0, sects.map((_, i) => ihdt6[i] || 0));
      const n = cps.length;
      const base = mainLen + ccp(1), end = Math.min(allText.length, base + ccp(2));
      const story = (k: number): DocPara[] | null => {
        if (k + 1 >= n) return null;
        const a = base + cps[k], b = Math.min(end, base + cps[k + 1]);
        if (!(b > a)) return null;
        fldStack.length = 0; fldInstr.length = 0; fldR.length = 0; instrDepth = 0; eqDepth = 0;
        const paras: DocPara[] = [];
        let s0 = a;
        for (let cp = a; cp < b; cp++) {
          const ch = allText.charCodeAt(cp);
          if (ch === 0x0D || ch === 0x07) { if (paras.length < 50) paras.push(buildPara(s0, cp)); s0 = cp + 1; }
        }
        if (s0 < b && paras.length < 50) paras.push(buildPara(s0, b));
        // 物語の終わりの段落記号 (Word が足す空の段落) は落とす
        while (paras.length && !paras[paras.length - 1].items.some(it => it.pageNo || (it.text && it.text.trim()) || it.pic !== undefined)) paras.pop();
        return paras.length ? paras : null;
      };
      let prev: (DocPara[] | null)[] = [null, null, null, null];
      sects.forEach((s, i) => {
        const k = 6 + i * 6;
        const cur = [story(k + 1), story(k + 3), story(k + 4), story(k + 5)];
        prev = cur.map((x, j) => x || prev[j]);
        [s.hdr, s.ftr, s.hdrFirst, s.ftrFirst] = prev;
      });
    } catch (e) { console.warn('doc のヘッダー・フッター:', e); }
  }
  let txbx: string[] = [];
  const tbStart = mainLen + ccp(1) + ccp(2) + ccp(3) + ccp(4) + ccp(5);
  if (ccp(6) > 0) txbx = plain(allText.slice(tbStart, tbStart + ccp(6))).map(s => s.trim()).filter(Boolean);
  // 【追加 0.1084】Word 6.0 / 95: バイトのままの文字を、コードページで読む
  // 【追加 0.3530】fExtChar の文書の 1 バイトの文字は、文字ごとの書体の文字セットで読む (分からなければ 1252)
  // 【追加 0.8513】ヘッダー・フッターの段落 (前のセクションのものを引き継ぐと同じ段落が並ぶので 1 度ずつ)
  const hdrParas = () => {
    const set = new Set<DocPara>();
    for (const s of sects) for (const ps of [s.hdr, s.ftr, s.hdrFirst, s.ftrFirst]) if (ps) for (const pa of ps) set.add(pa);
    return set;
  };
  const fontCp = new Map<string, TextDecoder>();
  if (ext6) for (const f of ffn6) { const cp = charsetCodepage(f.chs); if (cp && cp !== 1252) fontCp.set(cp6!.decode(f.name), codepageDecoder(cp)); }
  const decWest = new TextDecoder('windows-1252');
  if (ext6) {
    // Word 6.0 / 95 で本文を 2 バイト単位で持つ文書 (fExtChar): 1 バイトのまま残した文字を、その文字の書体のコードページ
    // (分からなければ Windows-1252) で読み直す
    const fix = (pa: DocPara) => { for (const it of pa.items) if (it.text) it.text = decodeByteText(it.text, fontCp.get(it.R?.fA ?? '') ?? decWest); };
    for (const b of blocks) { if (b.para) fix(b.para); if (b.cells) for (const c of b.cells) for (const pa of c) fix(pa); }
    for (const pa of hdrParas()) fix(pa);   // 【追加 0.8513】
    for (const c of comments) c.text = decodeByteText(c.text, decWest);
    for (let i = 0; i < notes.length; i++) notes[i] = decodeByteText(notes[i], decWest);
    txbx = txbx.map(t => decodeByteText(t, decWest));
  }
  if (dec6) {
    // Word 6.0 / 95 で本文が 1 バイトの文字の文書: 文書のコードページ (dec6) で読み直す
    const fix = (pa: DocPara) => { for (const it of pa.items) if (it.text) it.text = decodeByteText(it.text, dec6); };
    for (const b of blocks) { if (b.para) fix(b.para); if (b.cells) for (const c of b.cells) for (const pa of c) fix(pa); }
    for (const pa of hdrParas()) fix(pa);   // 【追加 0.8513】
    for (const c of comments) c.text = decodeByteText(c.text, dec6);
    for (let i = 0; i < notes.length; i++) notes[i] = decodeByteText(notes[i], dec6);
    txbx = txbx.map(t => decodeByteText(t, dec6));
  }
  alignGrid(blocks);   // 【追加 0.953】F-3
  return { blocks, sects, notes, txbx, data, mainLen, word6: w6, comments };
}

// 【追加 0.3525】EQ の欄 (数式。Word の「ルビ」「囲い文字」はこれで書く) の命令から、出す文字を作る。
// 例: EQ \* jc2 \* "Font:ＭＳ 明朝" \* hps10 \o\ad(\s\up 9(かんじ),漢字)  →  漢字 (ルビ かんじ)
//     EQ \o\ac(○,１)  →  １ を ○ で囲む。そのほか \f(分子,分母)・\r(根)・\b(括弧)・\x(枠)・\l(並び)・\a(配列)・\i(積分) は文字にする。
// EQ でなければ null
type EqNode = string | { fn: string; opts: string[]; args: EqNode[][] };
const ENCLOSURES = /^[○◯〇□◇△▽☆◎]$/;
// EQ の欄の命令を読み、ルビ・囲い文字・重ね文字などを本文の文字として出す。EQ でなければ null
export function eqItems(instr: string, R: DocChp): DocItem[] | null {
  const m = /^\s*EQ\b/i.exec(instr);
  if (!m) return null;
  let src = instr.slice(m[0].length).replace(/\\\*\s*(?:"[^"]*"|\S+)/g, ' ');   // 書式の指定 (\* jc2・\* "Font:…"・\* hps10) は使わない
  let p = 0;
  // 並び (引数の中なら , か ) で終わる) を読む
  const seq = (inArg: boolean): EqNode[] => {
    const out: EqNode[] = [];
    let text = '';
    const flush = () => { if (text) { out.push(text); text = ''; } };
    while (p < src.length) {
      const c = src[p];
      if (inArg && (c === ',' || c === ')')) break;
      if (c === '\\') {
        const n = src[p + 1] || '';
        if (/[a-zA-Z]/.test(n)) { flush(); out.push(fn()); continue; }
        text += n; p += 2; continue;   // \, \( \) \\ は文字
      }
      if (c === '(' ) { p++; const inner = seq(true); if (src[p] === ')') p++; flush(); out.push(...inner); continue; }
      text += c; p++;
    }
    flush();
    return out;
  };
  // \ で始まる関数 (\o・\s・\f など 1 文字の名前) と、その選びと引数を読む
  const fn = (): EqNode => {
    p++;   // '\'
    let name = '';
    while (p < src.length && /[a-zA-Z]/.test(src[p]) && name.length < 1) name += src[p++];
    name = name.toLowerCase();
    const opts: string[] = [];
    // 選び (\up 9・\ad・\lc\[ など) と、続く ( 引数 , 引数 … )
    for (;;) {
      while (src[p] === ' ') p++;
      if (src[p] === '\\' && /[a-zA-Z]/.test(src[p + 1] || '')) {
        let o = '';
        p++;
        while (p < src.length && /[a-zA-Z]/.test(src[p])) o += src[p++];
        o = o.toLowerCase();
        if ((o === 'lc' || o === 'rc' || o === 'bc') && src[p] === '\\') { o += src[p + 1] || ''; p += 2; }
        else { const num = /^\s*-?\d+/.exec(src.slice(p)); if (num && /^(up|do|fo|ba|ai|di|co|vs|hs|li)$/.test(o)) { o += num[0].trim(); p += num[0].length; } }
        opts.push(o);
        continue;
      }
      break;
    }
    const args: EqNode[][] = [];
    if (src[p] === '(') {
      p++;
      for (;;) {
        args.push(seq(true));
        if (src[p] === ',') { p++; continue; }
        if (src[p] === ')') p++;
        break;
      }
    }
    return { fn: name, opts, args };
  };
  const nodes = seq(false);
  const txt = (ns: EqNode[]): string => ns.map(n => (typeof n === 'string' ? n : flat(n))).join('');
  const flat = (n: Exclude<EqNode, string>): string => {
    const a = n.args.map(txt);
    switch (n.fn) {
      case 'f': return a.length >= 2 ? a[0] + '/' + a[1] : a.join('');
      case 'r': return '√' + (a.length >= 2 ? a[1] : a[0] || '');
      case 'b': {
        const lc = n.opts.find(o => o.startsWith('lc') || o.startsWith('bc'))?.slice(2) || '(';
        const rc = n.opts.find(o => o.startsWith('rc'))?.slice(2) || ({ '(': ')', '[': ']', '{': '}', '<': '>' } as Record<string, string>)[lc] || lc;
        return lc + a.join('') + rc;
      }
      case 'i': return '∫' + a.join('');
      case 'l': return a.join(',');
      case 'a': return a.join(' ');
      case 'd': return '';
      default: return a.join('');
    }
  };
  const items: DocItem[] = [];
  const put = (text: string) => { if (text) items.push({ text, R }); };
  for (const n of nodes) {
    if (typeof n === 'string') { put(n.trim()); continue; }
    if (n.fn === 'o' && n.args.length >= 2) {
      // 囲い文字: 引数の 1 つが ○・□ などの 1 文字 (中の字は \s\up で上げてあることがある)。ルビ: 引数の 1 つが \s\up (上付き)
      const ei = n.args.findIndex(a => ENCLOSURES.test(txt(a).trim()));
      if (ei >= 0) {
        const inner = n.args.filter((_, i) => i !== ei).map(txt).join('').trim();
        if (inner) { items.push({ text: inner, encl: txt(n.args[ei]).trim(), R }); continue; }
      }
      const up = n.args.findIndex(a => a.length === 1 && typeof a[0] !== 'string' && a[0].fn === 's' && a[0].opts.some(o => o.startsWith('up')));
      if (up >= 0) {
        const base = n.args.filter((_, i) => i !== up).map(txt).join('');
        const ruby = txt(n.args[up]);
        if (base) items.push({ text: base, ruby, R });
        continue;
      }
    }
    if (n.fn === 'x') { const t = n.args.map(txt).join(''); if (t) items.push({ text: t, encl: '□', R }); continue; }
    put(flat(n));
  }
  return items;
}

const NO_BRC: DocBrc = { w: 0, type: 0, ico: 0 };   // 【追加 0.3526】罫線なし

// 【追加 0.3522】Word 6.0 / 95 の罫線 (BRC 2 バイト): 太さ 3 ビット (0.75 pt 単位。6・7 は破線・点線の太さ 1)、種類 2 ビット、
// 影 1 ビット、色 5 ビット、間隔 5 ビット。Word 97 の形 (太さ 1/8 pt・種類・色) に直す (LibreOffice の WW8_BRC(WW8_BRCVer6) と同じ)
export function brcWord6(v: number): DocBrc {
  let w = v & 7, type = (v >> 3) & 3;
  if (w > 5) { type = w; w = 1; }
  return { w: w * 6, type, ico: (v >> 6) & 0x1F };
}

// 表の行の書式 (sprmTDefTable): 列の境目・結合・罫線・塗り
// 【変更 0.3522】Word 6.0 / 95 (sprm 190) も読む。セルの書式 (TC) は 10 バイト (印 2 + 罫線 2 バイト × 4) で、Word 97 の 20 バイトと違う。
// 0.3521 までは Word 6.0 / 95 の行の書式を読まず、どの表も列を同じ幅にしていた
/** 【追加】タブ位置の変更 1 つ (部品の tab_change と同じ) */
function tabChange(buf: Uint8Array, s: number, e: number, close: boolean): { d: number[]; a: [number, number][] } | null {
  const b = buf.subarray(s, e);
  const i16at = (o: number) => (b[o]! | b[o + 1]! << 8) << 16 >> 16;
  if (!b.length) return null;
  const nd = b[0]!;
  let p = 1 + nd * 2 * (close ? 2 : 1);
  const na = b[p];
  if (na === undefined) return null;
  p += 1;
  if (p + na * 3 > b.length || nd > 64 || na > 64) return null;
  return { d: Array.from({ length: nd }, (_, i) => i16at(1 + i * 2)), a: Array.from({ length: na }, (_, i) => [i16at(p + i * 2), b[p + na * 2 + i]!]) };
}
export function readTap(P: DocPap, wd: Uint8Array, dv: DataView, w6 = false): DocTap {
  if (!P.tdef) return { rowH: P.rowH || 0 };
  const [s] = P.tdef;
  const n = wd[s];
  const x: number[] = [];
  for (let i = 0; i <= n; i++) x.push(dv.getInt16(s + 1 + i * 2, true));
  const cells: DocTapCell[] = [];
  const tcBase = s + 1 + (n + 1) * 2;
  const brc80 = (o: number): DocBrc => ({ w: wd[o], type: wd[o + 1], ico: wd[o + 2] });
  const brc6 = (o: number): DocBrc => brcWord6(dv.getUint16(o, true));
  const tcSize = w6 ? 10 : 20;
  for (let i = 0; i < n; i++) {
    const o = tcBase + i * tcSize;
    const ok = o + tcSize <= P.tdef[1];
    const f = ok ? dv.getUint16(o, true) : 0;
    cells.push(w6 ? {
      w: x[i + 1] - x[i], merged: !!(f & 2), first: !!(f & 1), vmerge: false, vrestart: false, valign: 0, vertical: false,
      brc: ok ? { t: brc6(o + 2), l: brc6(o + 4), b: brc6(o + 6), r: brc6(o + 8) } : null
    } : {
      w: x[i + 1] - x[i], merged: !!(f & 2), first: !!(f & 1), vmerge: !!(f & 0x20), vrestart: !!(f & 0x40),
      valign: (f >> 7) & 3, vertical: !!(f & 4),
      brc: ok ? { t: brc80(o + 4), l: brc80(o + 8), b: brc80(o + 12), r: brc80(o + 16) } : null
    });
  }
  // 塗り (Shd: 前景 4 + 背景 4 + 模様 2 バイト)
  if (P.shd) {
    const [a, b] = P.shd;
    for (let i = 0, o = a; o + 10 <= b && i < cells.length; i++, o += 10) {
      if (!(wd[o + 4] === 0 && wd[o + 5] === 0 && wd[o + 6] === 0 && wd[o + 7] === 0 && dv.getUint16(o + 8, true) === 0)) {
        const rgb = (k: number) => wd[o + k + 3] === 0xFF ? null : [wd[o + k], wd[o + k + 1], wd[o + k + 2]];
        const p = shdPct(dv.getUint16(o + 8, true)), back = rgb(4);
        if (p) { const f = rgb(0) || [0, 0, 0], g = back || [255, 255, 255]; const m = (k: number) => Math.round(g[k] + (f[k] - g[k]) * p / 100); cells[i].shd = toHex(m(0), m(1), m(2)); }
        else if (back) cells[i].shd = toHex(back[0], back[1], back[2]);
      }
    }
  } else if (P.shd80) {
    const [a, b] = P.shd80;
    for (let i = 0, o = a; o + 2 <= b && i < cells.length; i++, o += 2) {
      const v = dv.getUint16(o, true);
      const back = DOC_ICO[(v >> 5) & 0x1F];
      const ipat = (v >> 10) & 0x3F;
      if (shdPct(ipat)) cells[i].shd = shd80Css(v)!;
      else if (back && ipat) cells[i].shd = back;
    }
  }
  // 【追加 0.3526】表全体の罫線 (Brc 8 バイト × 6 か Brc80 4 バイト × 6: 上・左・下・右・内の横・内の縦)
  const brc8 = (o: number): DocBrc => ({ w: wd[o + 4], type: wd[o + 5], ico: 0, color: wd[o + 3] === 0xFF ? null : toHex(wd[o], wd[o + 1], wd[o + 2]) });
  let tb: DocTap['tb'] = null;
  const six = (r: number[] | undefined, size: number, f: (o: number) => DocBrc) => {
    if (!r || r[1] - r[0] < size * 6) return null;
    const b = [0, 1, 2, 3, 4, 5].map(i => f(r[0] + i * size));
    return { t: b[0], l: b[1], b: b[2], r: b[3], h: b[4], v: b[5] };
  };
  tb = six(P.tbrc, 8, brc8) || six(P.tbrc80, 4, brc80);
  // セルの範囲の罫線 (始めのセル・終わりのセル (含まない)・当てる辺の印 (上 1・左 2・下 4・右 8)・罫線)
  for (const [a, e, size] of P.tsetbrc || []) {
    if (e - a < 3 + size) continue;
    const first = wd[a], lim = Math.min(wd[a + 1], cells.length), bits = wd[a + 2];
    const b = size === 8 ? brc8(a + 3) : brc80(a + 3);
    for (let i = first; i < lim; i++) {
      const c = cells[i];
      const cur = c.brc || { t: null, l: null, b: null, r: null };
      c.brc = { t: bits & 1 ? b : cur.t, l: bits & 2 ? b : cur.l, b: bits & 4 ? b : cur.b, r: bits & 8 ? b : cur.r } as DocTapCell['brc'];
    }
  }
  const bare = w6 && !P.w6tb && P.tdef[1]! <= P.tdef[0]! + 1 + ((wd[P.tdef[0]!] ?? 0) + 1) * 2;
  return { left: x[0], cells, rowH: P.rowH || 0, tb, jc: P.tjc, ...(bare ? { bare } : {}) };
}

// 【追加 0.860】図の位置 → 取り出した結果 (表示 1 回ぶんの URL の入れ物ごと。入れ物が捨てられれば一緒に消える)
const docPicCache = new WeakMap<OfficeUrls, Map<number, ReturnType<typeof docPicture>>>();
// Data の流れにある図 (PICF + OfficeArt) から画像を取り出す
// 【変更 0.3522】Word 6.0 / 95 (word6) の図も描く。PICF (58 バイト) のすぐ後に WMF (頭 18 バイト + 命令) がそのまま入っている
// (写像モード mm が 1〜8。大きさは mfp の xExt・yExt で 0.01 mm)。0.3521 までは OfficeArt として読み、図を出さなかった
export function docPicture(data: Uint8Array | null, off: number, urls: OfficeUrls, word6 = false) {
  if (!data || off + (word6 ? 58 : 68) > data.length) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const lcb = dv.getUint32(off, true), cbHeader = dv.getUint16(off + 4, true), mm = dv.getUint16(off + 6, true);
  const w = dv.getInt16(off + 28, true) * dv.getUint16(off + 32, true) / 1000;
  const hh = dv.getInt16(off + 30, true) * dv.getUint16(off + 34, true) / 1000;
  const out: { w: number; h: number; media: DocMedia | null } = { w: twPx(w), h: twPx(hh), media: null };
  if (word6) {
    if (mm < 1 || mm > 8 || cbHeader < 58 || lcb <= cbHeader) return out;
    const wmf = data.subarray(off + cbHeader, Math.min(data.length, off + lcb));
    // 図の大きさ (0.01 mm 単位)。PICF の値が無い (0 以下) ときは目標の大きさ (twips) から直す
    const toHmm = (v: number, goal: number) => (v > 0 ? v : Math.round(goal * 2540 / 1440));
    let svg: string | null = null;
    try { svg = metafileSvg('wmf', wmf, toHmm(dv.getInt16(off + 8, true), dv.getInt16(off + 28, true)), toHmm(dv.getInt16(off + 10, true), dv.getInt16(off + 30, true))); } catch { svg = null; }
    out.media = svg ? mediaFromBytes(new TextEncoder().encode(svg), urls, null) : { kind: 'wmf' };
    return out;
  }
  let p = off + cbHeader;
  if (mm === 0x66) p += 1 + data[p];
  const end = Math.min(data.length, off + lcb);
  try { out.media = artBlip(data, p, end, urls); } catch { out.media = null; }
  return out;
}

// 【変更 0.3533】OfficeArt の図 (BLIP) を探して画像にする (0.3532 までは docPicture の中の関数。浮動する図にも使う)
function artWalk(data: Uint8Array, dv: DataView, s: number, e: number, depth: number, urls: OfficeUrls): DocMedia | null {
  while (s + 8 <= e && depth < 8) {
    const vi = dv.getUint16(s, true), type = dv.getUint16(s + 2, true), len = dv.getUint32(s + 4, true);
    const body = s + 8, bend = Math.min(e, body + len);
    if ((vi & 0xF) === 0xF) { const r = artWalk(data, dv, body, bend, depth + 1, urls); if (r) return r; }
    else if (type === 0xF007) { const r = artWalk(data, dv, body + 36 + data[body + 33], bend, depth + 1, urls); if (r) return r; }
    else if (type >= 0xF018 && type <= 0xF117) {
      const inst = vi >> 4;
      // 【変更 0.3528】EMF・WMF は中身 (OfficeArtMetafileHeader 34 バイトの後。ふつう Deflate で圧縮) を覚えておき、描く前に
      // 展開して SVG にする (loadDocMetafiles)。0.3527 までは「表示できない形式」の札にしていた。PICT (Mac) はこれまでどおり札
      if (type === 0xF01A || type === 0xF01B) {
        const kind = type === 0xF01A ? 'emf' : 'wmf';
        const h = body + 16 + (inst === (type === 0xF01A ? 0x3D5 : 0x217) ? 16 : 0);
        if (h + 34 > bend) return { kind };
        const cbSave = dv.getUint32(h + 28, true);
        return { kind, meta: { data: data.subarray(h + 34, Math.min(bend, h + 34 + cbSave)), comp: data[h + 32], size: dv.getUint32(h, true),
          wHmm: Math.round(dv.getInt32(h + 20, true) / 360), hHmm: Math.round(dv.getInt32(h + 24, true) / 360) } };
      }
      if (type === 0xF01C) return { kind: 'wmf' };
      const two = ({ 0xF01D: [0x46B, 0x6E3], 0xF02A: [0x46B, 0x6E3], 0xF01E: [0x6E1], 0xF01F: [0x7A9], 0xF029: [0x6E5] } as Record<number, number[]>)[type] || [];
      let q = body + 16 + (two.includes(inst) ? 16 : 0) + 1;
      let bytes: Uint8Array = data.slice(q, bend);
      if (type === 0xF01F) bytes = dibToBmp(bytes);
      return mediaFromBytes(bytes, urls, null);
    }
    s = bend;
  }
  return null;
}
export function artBlip(data: Uint8Array, s: number, e: number, urls: OfficeUrls): DocMedia | null {
  return artWalk(data, new DataView(data.buffer, data.byteOffset, data.byteLength), s, e, 0, urls);
}

// 【追加 0.3528】Deflate (zlib の形) を展開する。cap を超えたらやめて null
export async function inflateZlibBytes(src: Uint8Array, cap: number): Promise<Uint8Array | null> {
  const reader = new Blob([src as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > cap) { void reader.cancel(); return null; }
      parts.push(value);
    }
  } catch { return null; }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// 【追加 0.3528】本文の図のうち EMF・WMF を、描く前に展開して SVG にしておく (描くときは docPicCache から使う)
async function loadDocMetafiles(model: DocModel, urls: OfficeUrls) {
  let pics = docPicCache.get(urls);
  if (!pics) docPicCache.set(urls, pics = new Map());
  const paras = model.blocks.flatMap(b => (b.para ? [b.para] : (b.cells || []).flat()));
  for (const para of paras) for (const it of para.items) {
    if (it.pic === undefined) continue;
    let pic = pics.get(it.pic);
    if (pic === undefined) pics.set(it.pic, pic = docPicture(model.data, it.pic, urls, model.word6));
    const m = pic?.media?.meta;
    if (!m || pic!.media!.url || urls.closed) continue;
    pic!.media!.meta = undefined;   // 1 度だけ試す
    try {
      const bytes = m.comp === 0 ? await inflateZlibBytes(m.data, Math.min(m.size || METAFILE_WMF_WRAP_BYTES, METAFILE_WMF_WRAP_BYTES)) : m.data;
      const svg = bytes ? metafileSvg(pic!.media!.kind, bytes, m.wHmm, m.hHmm) : null;
      if (svg) pic!.media!.url = mediaFromBytes(new TextEncoder().encode(svg), urls, null).url;
    } catch (e) { ignored('描けない図は札のまま', e); }
  }
}

// 【追加 0.3533】浮動する図 (図形の中の図) を画像にする。EMF・WMF は展開して SVG に
async function loadDocArtImages(model: DocModel, urls: OfficeUrls) {
  const paras = model.blocks.flatMap(b => (b.para ? [b.para] : (b.cells || []).flat()));
  const done = new Map<Uint8Array, DocImg>();   // 同じ図は 1 回だけ画像にする
  for (const para of paras) for (const it of para.items) for (const sh of it.shapes || []) {
    const img = sh.img;
    const blip = img && docArtBlips.get(img);
    if (!img || !blip || urls.closed) continue;
    const prev = done.get(blip);
    if (prev) { img.url = prev.url; img.kind = prev.kind; continue; }
    done.set(blip, img);
    let media: DocMedia | null = null;
    try { media = artBlip(blip, 0, blip.length, urls); } catch (e) { ignored('読めない図は札のまま', e); }
    img.url = null;
    img.kind = media?.kind || 'image';
    const m = media?.meta;
    if (m) {
      try {
        const bytes = m.comp === 0 ? await inflateZlibBytes(m.data, Math.min(m.size || METAFILE_WMF_WRAP_BYTES, METAFILE_WMF_WRAP_BYTES)) : m.data;
        const svg = bytes ? metafileSvg(media!.kind, bytes, m.wHmm, m.hHmm) : null;
        if (svg) img.url = mediaFromBytes(new TextEncoder().encode(svg), urls, null).url;
      } catch (e) { ignored('描けない図は札のまま', e); }
    } else if (media?.url) img.url = media.url;
  }
}

// .doc の模型を用紙に描く (Word 文書の描き方の簡易版)
export async function renderDoc(model: DocModel, host: HTMLElement, urls: OfficeUrls, stale?: (() => boolean) | null) {
  await loadDocMetafiles(model, urls);   // 【追加 0.3528】
  await loadDocArtImages(model, urls);   // 【追加 0.3533】
  const sect0 = model.sects[0];
  let si = 0;
  let sect = sect0;
  const pages: DocPage[] = [];
  let page: DocPage = null!;   // 最初の newPage で入れる
  let sectFirst = true;   // 【追加 0.3531】次に作るページがセクションの先頭か
  let pageNo = 0;   // 【追加 0.3531】描いているページの番号 (PAGE の欄)
  const newPage = () => {
    const pg = htmlEl('section', 'ofd-page');
    pg.style.padding = twPx(sect.mT) + 'px ' + twPx(sect.mR) + 'px ' + twPx(sect.mB) + 'px ' + twPx(sect.mL) + 'px';
    // 【変更 0.803】縦書きの節は縦書きの用紙にする (docx の PageFlow と同じ ofd-vert)。0.766 までは読んだ縦書きの印を使わず、横書きで描いた
    // (0.680 のレビューの DOC 縦書きの節)
    if (sect.vertical) {
      pg.classList.add('ofd-vert');
      pg.style.height = twPx(sect.pgH) + 'px';
      pg.style.minWidth = twPx(sect.pgW) + 'px';
    } else {
      pg.style.width = twPx(sect.pgW) + 'px';
      pg.style.minHeight = twPx(sect.pgH) + 'px';
    }
    const body = htmlEl('div', 'ofd-body');
    if (sect.cols > 1) { body.style.columnCount = String(Math.min(6, sect.cols)); body.style.columnGap = '24px'; }
    pg.appendChild(body);
    host.appendChild(pg);
    page = { el: pg, body, fresh: true, si, first: sectFirst };
    sectFirst = false;
    pages.push(page);
  };
  newPage();
  // 文字の書式 R を CSS の宣言の文字列にする (書体・大きさ・太字・斜体・下線・色など)
  const runCss = (R: DocChp, P: DocPap) => {
    const d: string[] = [];
    d.push('font-family:' + fontStack([R.fA, R.fE], /明朝|Mincho|Century/.test((R.fE || '') + (R.fA || ''))));
    const sz = R.sz / 2;
    d.push('font-size:' + (R.va ? sz * 0.65 : sz) + 'pt');
    if (R.b) d.push('font-weight:bold');
    if (R.i) d.push('font-style:italic');
    const deco: string[] = [];
    if (R.u) deco.push('underline');
    if (R.strike || R.dstrike) deco.push('line-through');
    if (deco.length) d.push('text-decoration-line:' + deco.join(' ') + (R.u === 3 || (R.dstrike && !R.u) ? ';text-decoration-style:double' : ''));
    if (R.color && !R.emboss) d.push('color:' + R.color);   // 【変更 0.13011】部品と同じに
    if (R.shadow) d.push('text-shadow:1px 1px 0 rgba(0,0,0,.35)');
    if (R.outline) d.push('-webkit-text-stroke:0.6px currentColor;-webkit-text-fill-color:#fff');
    if (R.smallCaps) d.push('font-variant-caps:small-caps');
    if (R.caps) d.push('text-transform:uppercase');
    if (R.cshd && !R.hl && !(R.color && !R.emboss)) d.push('color:' + autoColor(R.cshd));   // 【追加 0.13231】
    if (R.cshd) d.push('background-color:' + R.cshd);   // 【追加 0.3532】網掛け (蛍光ペンが上)
    if (R.hl) d.push('background-color:' + R.hl);
    // 【追加 0.3532】傍点・文字間隔・囲み線・縦中横
    if (R.kcd && R.kcd <= 4) d.push('text-emphasis:' + ['', 'filled dot', 'filled sesame', 'open circle', 'filled dot'][R.kcd] + (R.kcd === 4 ? ';text-emphasis-position:under right' : ''));
    if (R.spc) d.push('letter-spacing:' + (R.spc / TWIPS_PER_PT) + 'pt');
    if (R.cbrc && R.cbrc.type !== 0 && R.cbrc.type !== 0xFF) {
      const b = R.cbrc;
      d.push('border:' + (b.type === 3 ? '2.25pt double ' : Math.max(0.5, b.w / 8) + 'pt solid ') + (b.color || DOC_ICO[b.ico] || '#000000'));
    }
    if (R.tny && sect.vertical) d.push('text-combine-upright:all');
    if (R.va) d.push('vertical-align:' + (R.va === 1 ? 'super' : 'sub'));
    d.push('line-height:' + lineH(sz, P).toFixed(2) + 'pt');
    return d.join(';');
  };
  const lineH = (sz: number, P: DocPap) => {
    const nat = sz * 1.3;
    if (P.line && !P.mult) return P.line < 0 ? -P.line / TWIPS_PER_PT : Math.max(P.line / TWIPS_PER_PT, nat);
    const m = P.line && P.mult ? P.line / 240 : 1;
    if (sect.pitch) return sect.pitch * Math.max(1, Math.ceil(sz * 1.25 / sect.pitch - 0.01)) * m;
    return nat * m;
  };
  // 段落 1 つを <p> にして target() に足す。allowPage が偽 (表の中など) なら改ページは改行にする。
  // 戻り値は最後の <p> に見える物を出したか
  const renderPara: DocRenderPara = (para, target, allowPage) => {
    const { P, items } = para;
    let el = htmlEl('p', 'ofd-p');
    const st = (e: HTMLElement) => {
      const s = e.style;
      const jc = ['left', 'center', 'right', 'justify', 'justify'][P.jc || 0] || 'left';
      s.textAlign = jc;
      if (P.jc === 4) s.textAlignLast = 'justify';
      if (P.pshd) { s.backgroundColor = P.pshd; s.color = autoColor(P.pshd); }   // 【追加 0.13231】
      if (P.indL) s.marginLeft = (P.indL / TWIPS_PER_PT) + 'pt';
      if (P.indR) s.marginRight = (P.indR / TWIPS_PER_PT) + 'pt';
      if (P.spA) s.paddingBottom = (P.spA / TWIPS_PER_PT) + 'pt';
      s.tabSize = '42pt';
    };
    st(el);
    if (P.indF) el.style.textIndent = (P.indF / TWIPS_PER_PT) + 'pt';
    if (P.spB) el.style.paddingTop = (P.spB / TWIPS_PER_PT) + 'pt';
    let any = false;
    const firstR = items.find(x => x.R);
    const shapes: DocShape[] = [];   // 【追加 0.417】段落を置いてから、用紙に重ねる図形
    for (const it of items) {
      if (it.shapes) { shapes.push(...it.shapes); continue; }
      if (it.page) {
        if (!allowPage) { el.appendChild(htmlEl('br')); continue; }
        if (any) { target().appendChild(el); page.fresh = false; }
        if (!page.fresh) newPage();
        el = htmlEl('p', 'ofd-p');
        st(el);
        any = false;
        continue;
      }
      // 【追加 0.803】段区切り: 段落を切り、続きを次の段の頭から置く (CSS の break-before: column)。段組みでない所や表の中は改行
      if (it.col) {
        if (!allowPage) { el.appendChild(htmlEl('br')); continue; }
        if (any) { target().appendChild(el); page.fresh = false; }
        el = htmlEl('p', 'ofd-p');
        st(el);
        el.style.breakBefore = 'column';
        any = false;
        continue;
      }
      if (it.br) { el.appendChild(htmlEl('br')); continue; }
      if (it.pageNo) {   // 【追加 0.3531】ページ番号
        const s = htmlEl('span', null, String(pageNo || pages.indexOf(page) + 1));
        if (it.R) s.style.cssText = runCss(it.R, P);
        el.appendChild(s);
        any = true;
        continue;
      }
      if (it.cmt) {   // 【追加 0.3534】コメントの参照 (頭文字と番号。本文は末尾の「コメント」)
        const c = model.comments?.[it.cmt - 1];
        const s = htmlEl('sup', 'ofd-cmtref', '[' + (c?.initials || 'コメント') + it.cmt + ']');
        s.style.cssText = 'color:#b00;font-size:0.75em';
        if (c) s.title = (c.author ? c.author + ': ' : '') + c.text;
        el.appendChild(s);
        any = true;
        continue;
      }
      if (it.note) {
        const s = htmlEl('sup', 'ofd-noteref', String(it.note));
        el.appendChild(s);
        any = true;
        continue;
      }
      if (it.img) {   // 【追加 0.405】RTF の図
        const m = it.img;
        if (m.url) {
          const img = htmlEl('img', 'ofd-docimg');
          img.alt = '';
          img.src = m.url;
          if (m.w > 0) img.style.width = m.w + 'px';
          if (m.h > 0) img.style.height = m.h + 'px';
          // 【追加 0.803】切り抜き: 切り抜いた後の大きさの枠に入れ、外を隠す (負の量は外の余白)
          const c = m.crop;
          if (c && m.w > 0 && m.h > 0) {
            const box = htmlEl('span', 'ofd-docimg-crop');
            box.style.cssText = 'display:inline-block;overflow:hidden;vertical-align:bottom;width:' + (m.w - c.l - c.r) + 'px;height:' + (m.h - c.t - c.b) + 'px';
            img.style.display = 'block';
            img.style.maxWidth = 'none';
            img.style.marginLeft = (-c.l) + 'px';
            img.style.marginTop = (-c.t) + 'px';
            box.appendChild(img);
            el.appendChild(box);
          } else el.appendChild(img);
        } else el.appendChild(imagePlaceholder(m.kind, m.w || 160, m.h || 80));
        any = true;
        continue;
      }
      if (it.pic !== undefined) {
        // 【修正 0.860】同じ位置の図は 1 回だけ切り出して使い回す。0.859 までは、図の文字 (0x01) の数だけ複写して Blob を作ったので、
        //   同じ大きな図を指す文字を何万個も並べた DOC でメモリーを使い切った (0.802 のレビューの D6)。docx・ods の控えと同じ考え方。
        let pics = docPicCache.get(urls);
        if (!pics) docPicCache.set(urls, pics = new Map());
        let pic = pics.get(it.pic);
        if (pic === undefined) pics.set(it.pic, pic = docPicture(model.data, it.pic, urls, model.word6));
        if (pic?.media?.url) {
          const img = htmlEl('img', 'ofd-docimg');
          img.alt = '';
          img.src = pic.media.url;
          if (pic.w > 0) img.style.width = pic.w + 'px';
          if (pic.h > 0) img.style.height = pic.h + 'px';
          el.appendChild(img);
        } else if (pic?.media) el.appendChild(imagePlaceholder(pic.media.kind, pic.w || 160, pic.h || 80));
        any = true;
        continue;
      }
      const wari = !it.ruby && !it.encl && it.R?.warichu && it.text && it.text.length > 1;
      const s = htmlEl('span', null, it.ruby || it.encl || wari ? null : it.text);
      if (it.R) s.style.cssText = runCss(it.R, P);
      // 【追加 0.3532】文字の幅の倍率 (sprmCCharScale): 横に縮め・伸ばし、空く・はみ出す幅を字数から見積もって詰める (全角 1 字、ほかは半分)
      const sc = it.R?.scale;
      if (sc && sc !== 100 && sc > 0 && sc <= 600 && it.text && !it.ruby && !it.encl && !wari) {
        const em = [...it.text].reduce((w, c) => w + (c.charCodeAt(0) >= 0x2E80 ? 1 : 0.55), 0);
        s.style.display = 'inline-block';
        s.style.transform = 'scaleX(' + sc / 100 + ')';
        s.style.transformOrigin = 'left';
        s.style.marginRight = (em * (sc / 100 - 1)).toFixed(3) + 'em';
      }
      if (wari) {
        // 【追加 0.3532】割注: 文字を 2 行に分けて半分の大きさで 1 行に収め、括弧で囲む
        const t = it.text!;
        const half = Math.ceil(t.length / 2);
        const br = ['', '()', '[]', '<>', '{}'][it.R!.bracket || 0] || '';
        if (br) s.appendChild(document.createTextNode(br[0]));
        const box = htmlEl('span', 'ofd-warichu');
        box.style.cssText = 'display:inline-block;font-size:50%;line-height:1.05;vertical-align:middle;text-align:justify';
        box.appendChild(document.createTextNode(t.slice(0, half)));
        box.appendChild(htmlEl('br'));
        box.appendChild(document.createTextNode(t.slice(half)));
        s.appendChild(box);
        if (br) s.appendChild(document.createTextNode(br[1]));
      }
      if (it.ruby) {
        // 【追加 0.3525】ルビ (EQ の \o\ad(\s\up(ルビ),語))
        const rb = htmlEl('ruby', null, it.text);
        rb.appendChild(htmlEl('rt', null, it.ruby));
        s.appendChild(rb);
      } else if (it.encl) {
        // 【追加 0.3525】囲い文字 (EQ の \o\ac(○,字)・\x(字))。○ 類は丸、ほかは四角の枠
        const e = htmlEl('span', 'ofd-encl', it.text);
        e.dataset.encl = it.encl;
        e.style.cssText = 'display:inline-block;border:1px solid currentColor;padding:0 .1em;line-height:1.1;text-align:center;min-width:1.1em' +
          (/[○◯〇◎]/.test(it.encl) ? ';border-radius:50%' : '');
        s.appendChild(e);
      }
      el.appendChild(s);
      any = true;
    }
    const R = firstR?.R || { sz: 21 };
    el.style.fontSize = (R.sz / 2) + 'pt';
    el.style.lineHeight = lineH(R.sz / 2, P).toFixed(2) + 'pt';
    if (!any) el.appendChild(document.createTextNode('​'));
    target().appendChild(el);
    for (const s of shapes) drawShape(s, el, page.el, { l: twPx(sect.mL), t: twPx(sect.mT) }, twPx(P.indL || 0));
    return any;
  };
  // 本文を入れる所 (今のページの本文の枠)
  const bodyOf = () => page.body;
  let n = 0;
  const blocks = model.blocks;
  for (let bi = 0; bi < blocks.length; bi++) {
    if (stale && stale()) return pages;
    const b = blocks[bi];
    // 【変更 0.803】位置 (cpEnd) を持つ表の行も、描く前にセクションの境目を見る。0.766 までは段落だけが節を進め、新しい節が表で
    // 始まると、その表が前の節の用紙に描かれた (0.680 のレビューの RTF 節冒頭の表)。位置を持たない行 (DOC) は今までどおり
    const toSect = (pos: number) => {
      while (si < model.sects.length - 1 && pos >= model.sects[si].cpEnd) {
        si++;
        sect = model.sects[si];
        sectFirst = true;
        const prev = model.sects[si - 1]!;
        if (!page.fresh && sect.bkc === 0 && sect.pgW === prev.pgW && sect.pgH === prev.pgH && !!sect.vertical === !!prev.vertical) {
          if (sect.cols !== prev.cols) {
            const body = htmlEl('div', 'ofd-body');
            if (sect.cols > 1) { body.style.columnCount = String(Math.min(6, sect.cols)); body.style.columnGap = '24px'; }
            page.el.appendChild(body);
            page.body = body;
          }
          sectFirst = false;
        } else if (!page.fresh) newPage();
        else { page.si = si; page.first = true; sectFirst = false; }
      }
    };
    if (b.para) {
      toSect(b.cpEnd || 0);
      if (b.para.P.pbb && !page.fresh) newPage();
      if (renderPara(b.para, bodyOf, true)) page.fresh = false;
    } else {
      // 連続する行を 1 つの表にまとめる
      if (b.cpEnd !== undefined) toSect(b.cpEnd);
      const rows: DocBlock[] = [];
      // 【変更 0.803】節の境目をまたいで 1 つの表にまとめない
      const endAt = si < model.sects.length - 1 ? model.sects[si].cpEnd : Infinity;
      while (bi < blocks.length && blocks[bi].row && !(rows.length && blocks[bi].cpEnd !== undefined && (blocks[bi].cpEnd as number) >= endAt)) rows.push(blocks[bi++]);
      bi--;
      page.body.appendChild(renderDocTable(rows, renderPara));
      page.fresh = false;
    }
    if (++n % 40 === 0) await yieldToMain();
  }
  const tail = (title: string | null, list: string[], numbered: boolean) => {
    if (!list.length) return;
    const box = htmlEl('div', 'ofd-notes');
    box.appendChild(htmlEl('div', 'ofd-notes-sep'));
    if (title) box.appendChild(htmlEl('p', 'ofd-p ofd-doc-extra', title));
    list.forEach((t, i) => {
      const p = htmlEl('p', 'ofd-p');
      p.textContent = (numbered ? (i + 1) + ' ' : '') + t;
      box.appendChild(p);
    });
    page.el.appendChild(box);
  };
  tail(null, model.notes, true);
  tail('文書の中のテキストボックス・図形に入っている文字', model.txbx, false);
  tail('コメント', (model.comments || []).map((c, i) => '[' + (c.initials || '') + (i + 1) + '] ' + (c.author ? c.author + ': ' : '') + c.text), false);   // 【追加 0.3534】
  // 【追加 0.3531】I4: ヘッダー・フッターを用紙の上下の余白に置く (縦書きの用紙はまだ)。セクションの先頭のページは、先頭を別にする印が
  // あれば先頭ページのものを使う。用紙は改ページ・セクションごとの 1 枚 (高さで割らない) なので、ページ番号はその数
  const sectNow = sect;
  pages.forEach((pg, i) => {
    sect = model.sects[pg.si] || sect0;
    if (sect.vertical) return;
    const first = pg.first && sect.titlePg;
    pageNo = i + 1;
    const put = (paras: DocPara[] | null | undefined, top: boolean) => {
      if (!paras || !paras.length) return;
      const box = htmlEl('div', top ? 'ofd-hf ofd-hdr' : 'ofd-hf ofd-ftr');
      box.style.cssText = 'position:absolute;left:' + twPx(sect.mL) + 'px;right:' + twPx(sect.mR) + 'px;' +
        (top ? 'top:' + twPx(sect.hdrTop ?? 851) : 'bottom:' + twPx(sect.ftrBottom ?? 992)) + 'px';
      const saved = page;
      page = pg;
      for (const pa of paras) renderPara(pa, () => box, false);
      page = saved;
      pg.el.appendChild(box);
    };
    put(first ? sect.hdrFirst : sect.hdr, true);
    put(first ? sect.ftrFirst : sect.ftr, false);
  });
  sect = sectNow;
  pageNo = 0;
  return pages;
}
// 続いた表の行で、セルの境目をそろえる。RTF は行ごとにセルの右端 (\cellx) を書くので、結合したセルのある行は
// ほかの行よりセルが少ない。renderDocTable は列の位置を表の頭の行で決めるので、そのままでは列がずれる。
// 【変更 0.953】.doc も同じで、横に結合したセルは幅の広い 1 つのセルとして入る (0.952 までは .doc ではそろえず、結合のある表の列がずれた。0.952 のレビュー F-3)
// 全部の行の境目を集め、境目をまたぐセルは「結合の頭 (first) + 続き (merged)」に分ける (中身は頭のセルに残す)
export function alignGrid(blocks: DocModel['blocks']) {
  for (let s = 0; s < blocks.length; s++) {
    if (!blocks[s].row) continue;
    let e = s;
    while (e + 1 < blocks.length && blocks[e + 1].row) e++;
    const rows = blocks.slice(s, e + 1);
    s = e;
    const edges: number[] = [];
    for (const r of rows) {
      const t = r.tap;
      if (!t || !t.cells) continue;
      let x = t.left || 0;
      for (const c of t.cells) { x += c.w; edges.push(x); }
    }
    edges.sort((a, b) => a - b);
    const grid: number[] = [];
    for (const x of edges) if (!grid.length || x - grid[grid.length - 1] > 20) grid.push(x);
    if (grid.length > 200) continue;   // 境目がばらばらな表は、そろえない
    for (const r of rows) {
      const t = r.tap;
      if (!t || !t.cells) continue;
      const cells: DocTapCell[] = [], paras: DocPara[][] = [];
      let x = t.left || 0;
      t.cells.forEach((c, i) => {
        const x1 = x + c.w;
        const cut = grid.filter(g => g > x + 20 && g < x1 - 20);
        if (!cut.length) { cells.push(c); paras.push((r.cells || [])[i] || []); x = x1; return; }
        let a = x;
        [...cut, x1].forEach((b, k) => {
          cells.push({ ...c, w: b - a, first: k === 0 && !c.merged, merged: k === 0 ? c.merged : true });
          paras.push(k === 0 ? (r.cells || [])[i] || [] : []);
          a = b;
        });
        x = x1;
      });
      t.cells = cells;
      r.cells = paras;
    }
  }
}

// 表の行の並びを table にする。列の幅は最初の行の幅 (twip) から、セルの結合・罫線・網掛けも写す
function renderDocTable(rows: DocBlock[], renderPara: DocRenderPara) {
  const table = htmlEl('table', 'ofd-tbl');
  const first = rows.find(r => r.tap && r.tap.cells);
  const fcells = first?.tap && first.tap.cells;
  if (first?.tap && fcells && fcells.length) {
    const sum = fcells.reduce((s, c) => s + Math.max(0, c.w), 0);
    if (sum > 0) table.style.width = twPx(sum) + 'px';
    if (first.tap.left) table.style.marginLeft = twPx(first.tap.left) + 'px';
    // 【追加 0.3526】表の揃え (sprmTJc。1 中央・2 右)
    if (first.tap.jc === 1) { table.style.marginLeft = 'auto'; table.style.marginRight = 'auto'; }
    else if (first.tap.jc === 2) table.style.marginLeft = 'auto';
  }
  const tbody = htmlEl('tbody');
  const bcss = (b: DocBrc | null) => {
    if (!b) return '1px solid #000';
    if (b.type === 0 || b.type === 0xFF) return 'none';
    const w = Math.max(0.5, b.w / 8);
    return (b.type === 3 ? Math.max(w, 2.25) + 'pt double ' : w + 'pt solid ') + (b.color || DOC_ICO[b.ico] || '#000000');   // 【変更 0.405】color
  };
  // 縦の結合: 同じ列位置で「続き」の印が付いたセルを数える
  const spans = rows.map(r => (r.tap?.cells) ? r.tap.cells.map(() => 1) : []);
  rows.forEach((r, ri) => {
    if (!r.tap || !r.tap.cells) return;
    r.tap.cells.forEach((c, ci) => {
      if (!c.vrestart) return;
      for (let k = ri + 1; k < rows.length; k++) {
        const kt = rows[k].tap;
        const d = kt && kt.cells && kt.cells[ci];
        if (d?.vmerge && !d.vrestart) { spans[ri][ci]++; spans[k][ci] = 0; } else break;
      }
    });
  });
  rows.forEach((r, ri) => {
    const tr = htmlEl('tr');
    if (r.tap?.rowH) tr.style.height = twPx(Math.abs(r.tap.rowH)) + 'px';
    let xAcc = (r.tap && r.tap.left) || 0;   // 【追加 0.417】セルの左端 (余白から。RTF の図形の位置に使う)
    (r.cells || []).forEach((paras, ci) => {
      const c = r.tap?.cells ? r.tap.cells[ci] : null;
      const cx = xAcc;
      if (c) xAcc += Math.max(0, c.w);
      if (c?.merged) return;
      if (c && spans[ri][ci] === 0) return;
      const td = htmlEl('td');
      td.dataset.x = String(twPx(cx));
      let host: HTMLElement = td;
      if (c) {
        if (spans[ri][ci] > 1) td.rowSpan = spans[ri][ci];
        let w = Math.max(0, c.w), k = ci + 1;
        const rc = (r.tap && r.tap.cells) || [];
        if (c.first) { while (rc[k]?.merged) { w += rc[k].w; k++; } td.colSpan = k - ci; }
        td.style.width = twPx(w) + 'px';
        // 【変更 0.3526】セルが罫線を持たない辺 (無い・種類 0) は、表全体の罫線を使う。外の辺は上・下・左・右、内の辺は内の横・縦
        // (LibreOffice と同じ考え方)。0.3525 までは表全体の罫線を読まず、罫線が消えていた
        const tb = r.tap?.tb;
        const last = (r.tap?.cells?.length || 0) - 1;
        let ce = ci;
        if (c.first) while (ce + 1 <= last && r.tap!.cells![ce + 1].merged) ce++;
        const side = (own: DocBrc | null | undefined, outer: boolean, o: DocBrc | null, inner: DocBrc | null) =>
          (own && own.type !== 0 && own.type !== 0xFF) || !tb ? own ?? null : (outer ? o : inner);
        if (c.brc || tb) {
          const lastRow = ri + Math.max(1, spans[ri][ci]) - 1 >= rows.length - 1;
          td.style.borderTop = bcss(side(c.brc?.t, ri === 0, tb?.t ?? null, tb?.h ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderBottom = bcss(side(c.brc?.b, lastRow, tb?.b ?? null, tb?.h ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderLeft = bcss(side(c.brc?.l, ci === 0, tb?.l ?? null, tb?.v ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderRight = bcss(side(c.brc?.r, ce >= last, tb?.r ?? null, tb?.v ?? null) ?? (tb ? NO_BRC : null));
        } else td.style.border = r.tap?.bare ? 'none' : '1px solid #000';
        if (c.shd) { td.style.backgroundColor = c.shd; if (autoColor(c.shd) === '#fff') td.style.color = '#fff'; }   // 【変更 0.13231】
        td.style.verticalAlign = ['top', 'middle', 'bottom'][c.valign] || 'top';
        if (c.vertical) td.style.writingMode = 'vertical-rl';
        // 【追加 0.1119】下から上へ読む縦書きは、縦書きを 180 度回す (docx の btLr と同じ作り)
        if (c.btlr) { host = htmlEl('div', 'ofd-btlr'); td.appendChild(host); }
      } else td.style.border = '1px solid #000';
      const into = host;
      for (const p of paras) renderPara(p, () => into, false);
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
}

/** 【追加 0.8513】Word 6.0 / 95 のヘッダーの表 (印の立つ物語の始まりだけ) を、Word 97 の並び (区切り線 6 + セクションごとに 6、最後に 2 つ) に広げる。
 * 印の無い所は前の物語の終わり (長さ 0) にする */
export function expandHdd6(cps: number[], total: number, sepFlags: number, sectFlags: number[]): number[] {
  const c = cps.map(x => Math.min(x >>> 0, Math.max(0, total - 1)));
  const out: number[] = [];
  let k = 0, cursor = 0;
  for (const f of [sepFlags, ...sectFlags]) {
    for (let bit = 0; bit < 6; bit++) {
      if (!(f & (1 << bit)) || k + 1 >= c.length || c[k] < cursor || c[k + 1] < c[k]) { out.push(cursor); continue; }
      out.push(c[k]);
      cursor = c[k + 1];
      k++;
    }
  }
  out.push(Math.max(0, total - 1), total);
  return out;
}
