import { DOC_TABLE_CELLS, METAFILE_WMF_WRAP_BYTES } from '../../common/limits';
import { OfficeError, TABLE_CELLS_MSG, fontStack, imagePlaceholder, mediaFromBytes, toHex } from '../common/prelude';
import { htmlEl } from '../../common/text/html';
import { ignored } from '../../common/ignore';   // 【追加 0.3528】   // 【変更 0.1674】0.1673 までは office-core/prelude
import { f64Bytes, openKernels, takeF64, takeResult, withKernels, type KernelsExports, type Placed } from '../../common/wasm/kernels';   // 【追加 0.9826】本文の並びと書式の表は rust/kernels/src/office/word/text.rs (0.9828 書式の指定は word/sprm.rs)
import { UTF16 } from '../excel/reader';
import { TWIPS_PER_PT, twPx } from '../common/units';
import { drawShape } from './rtf-shape';
import { metafileSvgSized as metafileSvg } from '../common/metafile';
import { docArtBlips, readDocShapes } from './art';   // 【追加 0.3533】浮動する図・図形
import { fmtListNum, mapSymbol } from '../ooxml/docx';   // 【追加 0.3524】記号の文字 (0.3529 番号の書式)   // 【追加 0.3522】Word 6.0 / 95 の WMF の図
import type { Cfb } from '../common/cfb';
import { decryptDocCfb } from './crypt';   // 【追加 0.8512】暗号化された .doc
import { charsetCodepage, codepageDecoder } from '../common/ansi-codepage';   // 【追加 0.1084】Word 6.0 / 95 の文字
import type { DocShape } from './rtf-shape';
import type { OfficeUrls } from '../common/prelude';
// 【変更 0.442】DOC と RTF が分け合う型 (DocModel など) は word-model.ts へ、dibToBmp は dib.ts へ移した
import type { DocChp, DocPap, DocSect, DocItem, DocPara, DocBrc, DocTapCell, DocTap, DocBlock, DocModel, DocImg } from './model';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9
/* 【追加 0.13231】自動の色の字の色。地の色 (#RRGGBB) が濃ければ白、ほかは黒 (明るさ 60 未満を濃いとする。Word の境目は公開されていない) */
function autoColor(bg: string): '#fff' | '#000' {
  const v = parseInt(bg.slice(1), 16);
  return ((v >> 16 & 255) * 299 + (v >> 8 & 255) * 587 + (v & 255) * 114) / 1000 < 60 ? '#fff' : '#000';
}

/* ピース表の 1 つ (文字の位置 cs〜ce がファイルの fc にある。comp は 1 文字 1 バイト) */
interface DocPiece { cs: number; ce: number; fc: number; comp: boolean; }
/* FKP の 1 区切り (ファイルの位置 f0〜f1 に、書式 s〜e が当たる。istd は段落のスタイル) */
interface DocFkpRun { f0: number; f1: number; s: number; e: number; istd: number; }
/* スタイル (pap・chp は表の流れの中の書式の位置 [始め, 終わり]) */
interface DocStyle { sti: number; stk: number; base: number; name: string; pap: number[] | null; chp: number[] | null; }
/* 取り出した図 (url が無ければ表示できない形式) */
type DocMedia = { url?: string | null; kind: string; meta?: DocMeta };
/* 【追加 0.3528】OfficeArt の EMF・WMF (中身・幅と高さ 0.01 mm)。描く前に SVG にする。【変更 0.9834】中身は展開済み (rust/kernels/src/office/word/art.rs) */
type DocMeta = { data: Uint8Array; wHmm: number; hHmm: number };
interface DocPage { el: HTMLElement; body: HTMLElement; fresh: boolean; si: number; first: boolean; }   // 【追加 0.3531】si・first: セクションとその先頭のページか
type DocRenderPara = (para: DocPara, target: () => HTMLElement, allowPage: boolean) => boolean;   // 段落 1 つを描く関数
// -------------------------------------------------------------------------------------------------
// Word 97-2003 文書 (.doc / .dot) を読む
//
// 本文の文字は「ピース表」(どの文字がファイルのどこにあるか) から取り出し、
// 文字の書式 (CHPX)・段落の書式 (PAPX)・スタイル (STSH) を重ねて描く。
// 表は「セルの終わり」(0x07) と「行の終わり」の印から組み直す。
// 行内の画像は Data の流れの中の PNG / JPEG / BMP を取り出す。
// ヘッダー・フッター (0.3531)、浮動する図・図形 (0.3533)、箇条書き・段落番号 (0.3529) も出す。
// テキストボックスの中の文字は、末尾にまとめて出す。
// -------------------------------------------------------------------------------------------------
const DOC_ICO = [null, '#000000', '#0000FF', '#00FFFF', '#00FF00', '#FF00FF', '#FF0000', '#FFFF00', '#FFFFFF',
  '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#C0C0C0'];
// 【変更 0.9835】網掛け (Shd・Shd80) を CSS の色にする所 (shdMix・shdCss・shd80Css) は rust/kernels/src/doc_fmt.rs に移した

// 【変更 0.9835】書式の指定 (sprm) を読み、段落・文字・セクションの書式に当てるのは rust/kernels/src/office/word/fmt.rs (指定の読みは word/sprm.rs)。
// 0.9834 までの SOP・docSprmReader・applyChp・applyPap・rOfStyle・pOfStyle・chain は tests/unit/ref/doc-ts.ts に凍結 (0.9827 の形)。
/* 【追加 0.9835】readDoc の間だけ使う部品 (WordDocument・表の流れを 1 度だけ置き、続けて何度も読む) */
interface DocKernels { k: KernelsExports; wd: Placed; tbl: Placed; }
function placeIn(k: KernelsExports, b: Uint8Array): Placed {   // バイト列を部品のメモリーに置く
  const ptr = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, ptr, b.length).set(b);
  return { ptr, len: b.length };
}
/* OUT_F64 を写して放す */
function f64Out(k: KernelsExports): Float64Array {
  const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
  k.f64_free();
  return v;
}
/* 【追加 0.1084】バイト列を、1 バイトを 1 文字 (0〜255) にした文字列にする (コードページで読む前の形) */
export function byteText(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000) as unknown as number[]);   // 【変更 0.14411】配列に写さずに渡す
  return s;
}
/* 【追加 0.1084】1 バイトの文字 (0〜255 の文字コード) を並べた文字列を、コードページで読んだ文字列にする (256 以上の字はそのまま) */
export function decodeByteText(s: string, dec: TextDecoder): string {
  let out = '', buf: number[] = [];
  const flush = () => { if (buf.length) { out += dec.decode(new Uint8Array(buf)); buf = []; } };   // 溜めたバイトを文字にして足す
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xFF) { flush(); out += s[i]; } else buf.push(c);
  }
  flush();
  return out;
}
/* fExtChar の文書に残った 1 バイトの文字 (1 つが 1 文字) を読む。2 バイト文字のコードページでその 1 バイトだけでは読めないもの
   (中国語の書体の引用符 0x93・0x94 など) は、欧文 (Windows-1252) の文字 */
export function decodeSingleBytes(s: string, dec: TextDecoder, west: TextDecoder): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80 || c > 0xFF) { out += s[i]; continue; }
    const b = new Uint8Array([c]), t = dec.decode(b);
    out += t === '\uFFFD' ? west.decode(b) : t;
  }
  return out;
}
/* 中国語版 (A699) の本文が簡体字 (936) か繁体字 (950) か。簡体字の常用の字は 2 バイト目が 0xA1 以上で、Big5 は 0x40〜0x7E もよく使う */
export function chineseCodepage(wd: Uint8Array, fcMin: number, fcMac: number): number {
  let n = 0, low = 0;
  for (let i = fcMin; i + 1 < Math.min(fcMac, wd.length, fcMin + 20000); i += 2) {
    if ((wd[i] | wd[i + 1] << 8) < 0x8100) continue;
    n++;
    if (wd[i] < 0xA1) low++;
  }
  return low * 10 > n ? 950 : 936;
}
// 【追加 0.1084】Word 6.0 / 95 の文書の文字のコードページ (FIB の言語、無ければ書体の文字セット。どちらも分からなければ 1252)
export function word6Codepage(lid: number, charsets: number[]): number {
  const byLid: Record<number, number> = { 0x0411: 932, 0x0404: 950, 0x0C04: 950, 0x0804: 936, 0x0412: 949 };
  if (byLid[lid]) return byLid[lid];
  for (const c of charsets) if (c !== 0 && c !== 1 && c !== 2) { const cp = charsetCodepage(c); if (cp) return cp; }
  return 1252;
}

/* MACROBUTTON・GOTOBUTTON の欄の、表示の文字より前 (欄の始まり・命令の名前・マクロ名や飛び先) */
const DOC_BUTTON = /^\x13 *(?:MACROBUTTON|GOTOBUTTON) +[^ \x13-\x15\r]+ +/i;
/* 脚注などの素の文字で、入れ子の無いボタンの欄を表示の文字だけにする */
export function docButtonText(s: string): string {
  return s.replace(/\x13 *(?:MACROBUTTON|GOTOBUTTON) +[^ \x13-\x15\r]+ +([^\x13-\x15\r]*)\x15/gi, '$1');
}

/* フォームの欄の値 (Data の流れの at にある NilPICFAndBinData の中の FFData)。チェック欄は □・☒、選択欄は選んでいる項目。読めなければ null */
export function docFormValue(data: Uint8Array, at: number): string | null {
  if (at < 0 || at + 6 > data.length) return null;
  const dv = new DataView(data.buffer, data.byteOffset + at, data.length - at);
  try {
    let p = dv.getUint16(4, true);
    if (dv.getUint32(p, true) !== 0xFFFFFFFF) return null;
    const bits = dv.getUint16(p + 4, true), type = bits & 3, res = (bits >> 2) & 31;
    p += 10;
    const str = () => {   // 長さ付きの UTF-16 の文字 (後ろに 0 が 1 つ)
      const n = dv.getUint16(p, true);
      let t = '';
      for (let i = 0; i < n; i++) t += String.fromCharCode(dv.getUint16(p + 2 + i * 2, true));
      p += 4 + n * 2;
      return t;
    };
    str();
    if (type !== 1 && type !== 2) return null;
    const def = dv.getUint16(p, true);
    p += 2;
    const value = res === 25 ? def : res;
    if (type === 1) return value ? '☒' : '☐';
    for (let i = 0; i < 5; i++) str();   // 書式・ヘルプ・状態の文・開始と終了のマクロ
    if (dv.getUint16(p, true) !== 0xFFFF) return null;
    const count = dv.getUint16(p + 2, true), extra = dv.getUint16(p + 4, true);
    p += 6;
    for (let i = 0; i < count; i++) {
      const n = dv.getUint16(p, true);
      p += 2;
      if (i === value) {
        let t = '';
        for (let k = 0; k < n; k++) t += String.fromCharCode(dv.getUint16(p + k * 2, true));
        return t;
      }
      p += n * 2 + extra;
    }
    return null;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

// Word 97-2003 (と 6.0・95) の文書を読む: FIB → 文字の位置の表 → 段落・文字の書式 → 表・節・脚注・図を段落の並び (DocModel) にする
// 【追加 0.9826】本文の並び (ピース表)・本文の文字・書式の表 (FKP) を rust/kernels/src/office/word/text.rs で読む。
// 表の外を読もうとしたら、0.9825 までの DataView と同じく RangeError
export function docLayout(wd: Uint8Array, tbl: Uint8Array, w6: boolean, ext6: boolean, complex: boolean, fcMin: number, fcMac: number,
  clx: { fc: number; lcb: number }, chp: { fc: number; lcb: number }, pap: { fc: number; lcb: number }, extText: (u8: Uint8Array) => string,
  on?: DocKernels) {   // 【変更 0.9835】on: readDoc の部品 (置いた WordDocument・表の流れを使う)。0.9831〜0.9834 の sprms はやめた
  const body = (k: KernelsExports, w: Placed, t: Placed) => {   // 部品に本文の並びを読ませて、結果を取り出す
    const mode = (w6 ? 1 : 0) | (ext6 ? 2 : 0) | (w6 && !complex ? 4 : 0) | (on ? 64 : 0);   // 【追加 0.9836】64: 本文の文字を部品に残す (doc_paras が字句に分ける)
    const rc = k.doc_layout(w.ptr, w.len, t.ptr, w6 ? 0 : t.len, mode, clx.fc, clx.lcb, fcMin, fcMac, chp.fc, chp.lcb, pap.fc, pap.lcb);
    if (rc === 1) throw new OfficeError('Word 文書の本文の位置を読めませんでした。');
    if (rc !== 0) throw new RangeError('Word 文書の表の外を読もうとしました');
    const raw = takeResult(k);
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    const pieces: DocPiece[] = [];
    let i = 3;
    for (let n = 0; n < v[0]; n++, i += 4) pieces.push({ cs: v[i], ce: v[i + 1], fc: v[i + 2], comp: v[i + 3] === 1 });
    const runs = (cnt: number) => { const out: DocFkpRun[] = []; for (let n = 0; n < cnt; n++, i += 5) out.push({ f0: v[i], f1: v[i + 1], s: v[i + 2], e: v[i + 3], istd: v[i + 4] }); return out; };   // 書式の続きを cnt 個取り出す
    const chpx = runs(v[1]), papx = runs(v[2]);
    // 本文の文字は Rust が UTF-16 にしてある (対にならないサロゲートは U+FFFD にしてあるので、TextDecoder で読んでも変わらない)。
    // 日本語版などの Word 95 の 2 バイトの単位は、ピースごとに区切らずに読む (1 単位 = 1 字なので区切っても同じ)
    const allText = ext6 ? extText(raw) : UTF16.decode(raw);
    return { pieces, allText, chpx, papx };
  };
  if (on) return body(on.k, on.wd, on.tbl);
  return withKernels((k, put) => { const w = put(wd); return body(k, w, w6 ? w : put(tbl)); });
}

// 【追加 0.9835】readDoc の部品は文書ごとに起こさず使い回す (起こすのに 1 文書 1〜2 ms かかる)。メモリーが 32 MB を超えたら捨てる。
// 置いたものは放さず、捨てるときにまとめて消える。例外のときも捨てる
let docInst: KernelsExports | null = null;
export function readDoc(cfb0: Cfb, password?: string): DocModel {   // 【変更 0.8512】password: 暗号化された文書を解くパスワード
  const k = docInst ?? openKernels();
  docInst = null;
  const model = readDocIn(cfb0, password, k);
  if (k.memory.buffer.byteLength <= 32 << 20) docInst = k;
  return model;
}
// 旧形式の Word 文書 (複合文書 cfb0) を DocModel にする。FIB を読み、暗号化なら password で解き、文字・書式・表・図などを部品 dkK と合わせて組み立てる
function readDocIn(cfb0: Cfb, password: string | undefined, dkK: KernelsExports): DocModel {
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
  // 書式の指定は 1 バイトの番号 (rust/kernels/src/office/word/sprm.rs)。Word 2.0 以前 (nFib 100 未満) は断る
  if (nFib < 100) throw new OfficeError('Word 2.0 以前の形式の文書には対応していません。');
  const w6 = nFib < 0xC1;
  let flags = dv.getUint16(10, true);
  // 【変更 0.8512】暗号化された文書 (RC4・RC4 CryptoAPI) は、パスワードがあれば解いて読む (word/crypt.ts)。無ければ・合わなければ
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
  const data = w6 ? wd : cfb.stream('Data');   // Word 6.0 / 95 の図は WordDocument の中にある
  const sprmMode = w6 ? (cjk95 ? 3 : 1) : 0;   // 書式の指定の読み方 (0 = Word 97、1 = Word 6.0 / 95、3 = 日本語などの Word 95)
  // 【追加 0.9835】この文書だけの部品に WordDocument と表の流れを 1 度だけ置き、続けて読む (大きな文書を何度も写さない)
  const dkW = placeIn(dkK, wd);
  const dk: DocKernels = { k: dkK, wd: dkW, tbl: w6 ? dkW : placeIn(dkK, tbl) };
  const csw = w6 ? 0 : dv.getUint16(32, true);
  const lw = 34 + csw * 2 + 2;
  const cslw = w6 ? 0 : dv.getUint16(lw - 2, true);
  const ccp = w6 ? (i: number) => dv.getInt32(0x34 + i * 4, true)
    : (i: number) => dv.getInt32(lw + 12 + i * 4, true);   // 0:本文 1:脚注 2:ヘッダー 3:マクロ 4:コメント 5:文末脚注 6:テキストボックス 7:ヘッダー内テキストボックス
  const fl = w6 ? 0x58 : lw + cslw * 4 + 2;
  const pair = (i: number) => ({ fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) });
  // 【追加 0.1084】Word 6.0 / 95 の書体の表 (全体の大きさ 2 バイトの後に、長さ 1 バイト・文字セット (4 バイト目)・名前 (6 バイト目から NUL まで))
  // 【変更 0.9830】読むのは rust/kernels/src/office/word/tables.rs の doc_ffn6 (名前はコードページで読む前のバイト)
  const ffn6: { chs: number; name: Uint8Array }[] = [];
  if (w6) {
    const ff = pair(15);
    {
      const k = dk.k;
      if (k.doc_ffn6(dk.wd.ptr, dk.wd.len, ff.fc, ff.lcb) !== 0) throw new RangeError('Word 文書の書体の表がファイルの外を指しています');
      const blob = takeResult(k);
      const v = f64Out(k);
      for (let i = 0; i < v[0]; i++) ffn6.push({ chs: v[1 + i * 3], name: blob.slice(v[2 + i * 3], v[2 + i * 3] + v[3 + i * 3]) });
    }
  }
  // 【追加 0.3530】E5: 日本語版などの Word 95 は本文を UTF-16 で持つことがある (fExtChar)
  const ext6 = w6 && !!(flags & 0x1000);
  const cp6n = w6 ? word6Codepage(dv.getUint16(6, true), ffn6.map(f => f.chs)) : 1252;
  // Macintosh 版の Word 6.0 は文字セット (FIB の 0x14) が 256。言語や書体の文字セットで決まらないときは MacRoman で読む
  const mac = w6 && dv.getUint16(0x14, true) === 256;
  const cp6 = !w6 ? null : mac && cp6n === 1252 ? new TextDecoder('macintosh') : codepageDecoder(cp6n);   // 書体の名前など
  const dec6 = ext6 ? null : cp6;   // 本文
  // 【追加 0.3530】fExtChar の文字は 2 バイトの単位で、0x3000 以上は 2 バイト文字 (上位・下位の順のコードページの文字)、
  // それより下は下位の 1 バイトが書体のコードページの文字 (LibreOffice の ww8par.cxx と同じ読み方)
  // 先頭の印は A697 = 日本語版、A698 = 韓国語版、A699 = 中国語版 (簡体字・繁体字の両方)。中国語の字体は印では分からないので、
  // 書体の文字セットでも決まらないときは本文の 2 バイト文字から見分ける
  const cjkDec = ext6 ? codepageDecoder(cp6n !== 1252 ? cp6n : wIdent === 0xA699 ? chineseCodepage(wd, dv.getUint32(0x18, true), dv.getUint32(0x1C, true)) : wIdent === 0xA698 ? 949 : 932) : null;
  const extText = (u8: Uint8Array) => {   // Word 95 の拡張の文字を読む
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
  const { pieces, allText, chpx, papx } = docLayout(wd, tbl, w6, ext6, !!(flags & 0x0004), w6 ? dv.getUint32(0x18, true) : 0, w6 ? dv.getUint32(0x1C, true) : 0, pair(33), pair(12), pair(13), extText, dk);

  // ---- 書体名・スタイル・箇条書きの表 ----
  // 【変更 0.9830】読むのは rust/kernels/src/doc_tables.rs の doc_tables (0.9829 までの TypeScript は tests/unit/ref/doc-ts.ts)。
  // ここは返った数と文字から物を組むだけ (Word 97 の名前は 16 ビットの単位をそのまま文字に、Word 6.0 / 95 はコードページで読む)
  const fonts: string[] = [];
  const ff = pair(15), st = pair(1);
  let lp = { fc: NaN, lcb: 0 }, lf = { fc: NaN, lcb: 0 };
  if (!w6) try { lp = pair(73); lf = pair(74); } catch (e) { ignored('箇条書きの表が読めなければ番号を出さない', e); }
  const styles: (DocStyle | null)[] = [];
  let defFonts = [0, 0, 0];
  // 【変更 0.9835】ind: 段の段落の書式の字下げ (doc_paras が当てたもの)。papx は段落の書式の位置 (doc_paras に渡す)
  type DocLvl = { start: number; nfc: number; follow: number; xst: string; font: string | null; papx: [number, number] | null; ind?: { indL?: number; indF?: number } };
  const lists = new Map<number, DocLvl[]>();   // lsid → 段ごとの書式
  const lfoLsid: number[] = [];                 // LFO の番号 (0 から) → lsid
  // 【追加 0.9832】文字位置の表 (セクション・脚注・ヘッダー・コメント) も同じ表の流れから doc_plcs で読む
  let pOw = { fc: NaN, lcb: 0 };
  try { pOw = pair(36); } catch (e) { ignored('コメントの作者の表が読めなければコメントを出さない', e); }
  const plcPrm = [...Object.values(pair(6)), ccp(1) > 0 ? 1 : 0, ...Object.values(pair(3)), ccp(2) > 0 ? 1 : 0, ...Object.values(pair(11)),
    ccp(4) > 0 ? 1 : 0, ...Object.values(pair(4)), ...Object.values(pair(5)), pOw.fc, pOw.lcb];
  let sedV: Float64Array = new Float64Array(1), plcBlob: Uint8Array = new Uint8Array(0);
  {
    const k = dk.k, p = dk.tbl;
    if (k.doc_tables(p.ptr, p.len, sprmMode, ff.fc, ff.lcb, st.fc, st.lcb, lp.fc, lp.lcb, lf.fc, lf.lcb) !== 0) throw new RangeError('Word 文書の書体・スタイルの表がファイルの外を指しています');
    const blob = takeResult(k);
    const v = f64Out(k);
    const units = (off: number, len: number) => { let x = ''; for (let i = off; i + 1 < off + len; i += 2) x += String.fromCharCode(blob[i] | blob[i + 1] << 8); return x; };   // 範囲の UTF-16 の文字
    let i = 8;
    if (w6) for (const f of ffn6) fonts.push(cp6!.decode(f.name));   // 【追加 0.1084】
    for (let n = 0; n < v[0]; n++, i += 2) fonts.push(units(v[i], v[i + 1]));
    defFonts = [v[1], v[2], v[3]];
    for (let n = 0; n < v[4]; n++, i += 10) {
      if (!v[i]) { styles.push(null); continue; }
      const name = w6 ? cp6!.decode(blob.subarray(v[i + 4], v[i + 4] + v[i + 5])) : units(v[i + 4], v[i + 5]);
      styles.push({ sti: v[i + 1], stk: v[i + 2], base: v[i + 3], name, pap: Number.isNaN(v[i + 6]) ? null : [v[i + 6], v[i + 7]], chp: Number.isNaN(v[i + 8]) ? null : [v[i + 8], v[i + 9]] });
    }
    // 【追加 0.3529】箇条書き・段落番号の表 (PlfLst・PlfLfo。[MS-DOC] 2.9.147・2.9.131)。0.3528 までは読まず、印・番号が出なかった
    for (let n = 0; n < v[5]; n++) {
      const lsid = v[i], nl = v[i + 1];
      i += 2;
      const lvls: DocLvl[] = [];
      for (let q = 0; q < nl; q++, i += 8) {
        lvls.push({ start: v[i], nfc: v[i + 1], follow: v[i + 2], xst: units(v[i + 3], v[i + 4]), font: v[i + 5] < 0 ? null : fonts[v[i + 5]],
          papx: Number.isNaN(v[i + 6]) ? null : [v[i + 6], v[i + 7]] });
      }
      lists.set(lsid, lvls);
    }
    for (let n = 0; n < v[6]; n++) lfoLsid.push(v[i++]);
    if (v[7]) ignored('箇条書きの表が読めなければ番号を出さない', new RangeError('箇条書きの表の外'));
    const pp = placeIn(k, new Uint8Array(Float64Array.from(plcPrm).buffer));
    const plcRc = k.doc_plcs(p.ptr, p.len, w6 ? 1 : 0, pp.ptr, plcPrm.length);
    k.free8(pp.ptr, pp.len);
    if (plcRc !== 0) throw new RangeError('Word 文書のセクションの表がファイルの外を指しています');
    plcBlob = takeResult(k);
    sedV = f64Out(k);
  }
  // doc_plcs の結果を順に読む
  let plcI = 0;
  const plcNext = () => sedV[plcI++];   // セクションの並びの次の数
  const plcUnits = (off: number, len: number) => { let x = ''; for (let i = off; i + 1 < off + len; i += 2) x += String.fromCharCode(plcBlob[i] | plcBlob[i + 1] << 8); return x; };
  // 番号の数え: lsid ごとに 9 段
  const listCount = new Map<number, number[]>();
  const listLabel = (P: DocPap): { text: string; lvl: DocLvl } | null => {   // 段落の番号・記号の文字を作る (番号を 1 つ進める)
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
      if (c < 9) { const l = lvls[c] || lvl; text += l.nfc === 23 ? '' : fmtListNum(Math.max(0, cnt[c] ?? 0), DOC_NFC[l.nfc] || (l.nfc === 255 ? 'none' : 'decimal')); }
      else if (c >= 0xF000 && c <= 0xF0FF) text += mapSymbol(lvl.font || 'Symbol', c);
      else text += ch;
    }
    if (lvl.nfc === 23 && /^[\uF000-\uF0FF]?$/.test(lvl.xst) && !text) text = '•';
    return { text, lvl };
  };

  const anld = w6 ? docAnldLabeler(wd, i => fonts[i] || '', b => cp6!.decode(b)) : null;

  // ---- 書式を当てる ----
  // 【変更 0.9835】段落・文字の書式は rust/kernels/src/office/word/fmt.rs の doc_paras が当てて、書式の表 (JSON。書体は書体の表の番号) と、
  // 段落ごとの段落の書式・文字の書式の区切りを返す。ここは JSON を物にして書体の名前を入れるだけ。同じ書式の文字は同じ物を指す
  const fontOf = (x: unknown) => (typeof x === 'number' ? fonts[x] : null);
  const toChp = (o: Record<string, unknown>): DocChp => {   // 部品の書式の書体の番号を名前にする
    if ('fA' in o) o.fA = fontOf(o.fA);
    if ('fE' in o) o.fE = fontOf(o.fE);
    if ('symF' in o) o.symF = fontOf(o.symF);
    return o as unknown as DocChp;
  };
  // 文書で変わらない部分 (書体・スタイル・ピース・FKP・箇条書きの段) を部品に置いておく (doc_fmt_init)
  const lvlList = [...lists.values()].flat();
  {
    const h: number[] = [sprmMode, defFonts[0], defFonts[1], fonts.length];
    for (const f of fonts) h.push(!f ? 0 : /^(symbol|wingdings)/i.test(f) ? 2 : 1);   // 【変更 0.9836】2 = 記号の書体 (文字を 1 字ずつ見る)
    h.push(styles.length);
    for (const st of styles) h.push(st ? 1 : 0, st ? st.base : 0, st?.pap ? st.pap[0] : NaN, st?.pap ? st.pap[1] : NaN, st?.chp ? st.chp[0] : NaN, st?.chp ? st.chp[1] : NaN);
    h.push(pieces.length);
    for (const pc of pieces) h.push(pc.cs, pc.ce, pc.fc, pc.comp ? 1 : 0);
    for (const runs of [chpx, papx]) { h.push(runs.length); for (const r of runs) h.push(r.f0, r.f1, r.s, r.e, r.istd); }
    h.push(lvlList.length);
    for (const l of lvlList) h.push(l.papx ? l.papx[0] : NaN, l.papx ? l.papx[1] : NaN);
    h.push(w6 ? 1 : 0, ext6 ? 1 : 0);
    const k = dk.k, prm = placeIn(k, new Uint8Array(Float64Array.from(h).buffer));
    k.doc_fmt_init(prm.ptr, h.length);
    k.free8(prm.ptr, prm.len);
  }
  // 【変更 0.9836】toks: 字句 (種類, a, b, 文字の書式の表 rt の番号, 鍵) の並び。種類 1 = ふつうの文字の続き a〜b、2 = 1 文字ずつ見る文字 (位置 a)。
  // 0.9835 までは書式の区切り (始めの文字位置, 鍵, 番号) を返し、文字の種類は 1 字ずつ JS で見ていた
  type ParaFmt = { P: DocPap; R0: DocChp; toks: Float64Array; rt: DocChp[] };
  const paraFmt = new Map<number, Map<number, ParaFmt>>();
  let lvlDone = false;
  /* 段落 (始め, 終わり) の並びの書式をまとめて当てておく (doc_paras。初めの 1 回は箇条書きの段の字下げも) */
  const prepare = (ranges: number[]) => {
    const k = dk.k;
    const rp = placeIn(k, new Uint8Array(Float64Array.from(ranges).buffer));
    const rc = k.doc_paras(dk.wd.ptr, dk.wd.len, dk.tbl.ptr, dk.tbl.len, rp.ptr, ranges.length / 2, lvlDone ? 0 : 1);
    k.free8(rp.ptr, rp.len);
    if (rc !== 0) throw new RangeError('Word 文書の書式の準備がありません');
    const blob = takeResult(k), v = f64Out(k);
    const dec = new TextDecoder();
    let i = 0;
    const tab = () => { const out: Record<string, unknown>[] = []; for (let n = v[i++]; n > 0; n--, i += 2) out.push(JSON.parse(dec.decode(blob.subarray(v[i], v[i] + v[i + 1])))); return out; };   // JSON の表を取り出す (頭に数)
    const rt = tab().map(toChp), pt = tab() as unknown as DocPap[];
    for (let n = v[i++], q = 0; n > 0; n--, q += 2) {
      const P = pt[v[i]], R0 = rt[v[i + 1]], ns = v[i + 2];
      i += 3;
      const toks = v.subarray(i, i + ns * 5);
      i += ns * 5;
      let m = paraFmt.get(ranges[q]);
      if (!m) paraFmt.set(ranges[q], m = new Map());
      m.set(ranges[q + 1], { P, R0, toks, rt });
    }
    if (!lvlDone) {
      for (let n = v[i++], j = 0; n > 0; n--, i += 2, j++) {
        const ind: { indL?: number; indF?: number } = {};
        if (!Number.isNaN(v[i])) ind.indL = v[i];
        if (!Number.isNaN(v[i + 1])) ind.indF = v[i + 1];
        lvlList[j].ind = ind;
      }
      lvlDone = true;
    }
  };
  // 本文の段落の区切り (下の繰り返しと同じ分け方)。書式は 4096 段落ずつ先に当てる
  let sedEnds = new Set<number>();
  const mainAhead = (cs: number, ce: number) => {   // 後ろに続く段落の区切りを先に集める
    const rs = [cs, ce];
    for (let cp = ce + 1, p0 = ce + 1; cp < mainLen && rs.length < 8192; cp++) {
      const ch = allText.charCodeAt(cp);
      if (ch !== 0x0D && ch !== 0x07 && !(ch === 0x0C && sedEnds.has(cp + 1))) continue;
      rs.push(p0, cp);
      p0 = cp + 1;
    }
    return rs;
  };

  // ---- セクション (用紙) ----
  // 【変更 0.9835】SEPX の書式を当てるのは rust/kernels/src/office/word/fmt.rs の doc_sects (JSON で返る)
  const sects: DocSect[] = [];
  const ihdt6: number[] = [];
  {
    const n = plcNext(), sp: number[] = [sprmMode, n];
    for (let i = 0; i < n; i++) sp.push(plcNext(), plcNext());
    const k = dk.k, prm = placeIn(k, new Uint8Array(Float64Array.from(sp).buffer));
    k.doc_sects(dk.wd.ptr, dk.wd.len, prm.ptr, sp.length);
    k.free8(prm.ptr, prm.len);
    const blob = takeResult(k), v = f64Out(k), dec = new TextDecoder();
    for (let i = 0; i < n; i++) {
      sects.push(JSON.parse(dec.decode(blob.subarray(v[i * 3], v[i * 3] + v[i * 3 + 1]))) as DocSect);
      if (!Number.isNaN(v[i * 3 + 2])) ihdt6[i] = v[i * 3 + 2];   // 【追加 0.8513】Word 6.0 / 95 のセクションが持つヘッダー・フッターの印
    }
  }
  if (!sects.length) sects.push({ cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null });
  // 【追加 0.9832】脚注・ヘッダー・コメントの位置 (doc_plcs が読んだもの。使うのは後ろ)
  const noteAB: number[] = [];
  for (let n = plcNext(); n > 0; n--) noteAB.push(plcNext(), plcNext());
  const hddState = plcNext(), hddCps: number[] = [];
  for (let n = plcNext(); n > 0; n--) hddCps.push(plcNext());
  const cmtState = plcNext(), cmtOwners: [number, number][] = [];
  for (let n = plcNext(); n > 0; n--) cmtOwners.push([plcNext(), plcNext()]);
  const cmtRecs: number[][] = [];
  for (let n = plcNext(); n > 0; n--) cmtRecs.push([plcNext(), plcNext(), plcNext(), plcNext(), plcNext(), plcNext()]);

  // ---- 段落と文字の組み立て ----
  const mainLen = Math.min(ccp(0), allText.length);   // 【修正 0.506】FIB の値を本文の文字数で抑える (細工した値で 21 億回まわった)
  // 段落 → 書式付きの文字の並び
  const fldStack: string[] = [];
  const fldInstr: string[] = [], fldR: (DocChp | null)[] = [];   // 【追加 0.3525】欄の命令の文字と、その書式
  let eqDepth = 0;   // 【追加 0.3525】EQ の欄の結果の中 (出さない)
  let instrDepth = 0;   // 【追加 0.900】fldStack の中の 'instr' の数 (R7)
  const fldAt: number[] = [], fldPic: (number | null)[] = [];   // 欄の始まりの位置と、命令の中の 0x01 (フォームの欄の値) の置き場
  let btnTo = 0;   // MACROBUTTON・GOTOBUTTON の表示の文字が始まる位置 (それより前は出さない)
  let fnNo = 0;
  // 【追加 0.3534】I7: コメント (注釈)。本文の参照の印 (0x05) の位置は PlcfandRef (FIB の 4 番目の組。位置の後ろに ATRDPre10 30 バイトずつ:
  // 頭文字 (長さ 2 + 9 字) と作者の番号)、本文は脚注・ヘッダーの後ろの注釈の文字 (ccpAtn) を PlcfandTxt (5 番目) で分ける。作者の名前は
  // GrpXstAtnOwners (36 番目) の並び。0.3533 までは読まず、コメントが出なかった。Word 6.0 / 95 はまだ
  const cmtAt = new Map<number, number>();
  const comments: { author: string; initials: string; text: string }[] = [];
  // 【追加 0.8513】Word 6.0 / 95 も読む: 記録は 20 バイト (頭文字は長さ 1 バイト + 9 バイト、作者の番号は 10 バイト目)、作者の名前は
  // 長さ 1 バイトの文字列の並び (どちらも文書のコードページ)。litchi (Apache-2.0) の Word 6 の読み方を参考に自前で書いた
  // 【変更 0.9832】表を読むのは rust/kernels/src/office/word/tables.rs の doc_plcs。ここは文字にして本文から切り出すだけ
  if (cmtState) {
    const str = (off: number, len: number) => w6 ? cp6!.decode(plcBlob.subarray(off, off + len)) : plcUnits(off, len);   // 脚注などの範囲の文字
    const owners = cmtOwners.map(([o, l]) => str(o, l));
    const base = Math.min(allText.length, ccp(0) + ccp(1) + ccp(2) + ccp(3));
    for (const [cp, io, il, who, a, b] of cmtRecs) {
      const ini = str(io, il).trim();
      const author = (owners[who] || '').trim();
      let text = '';
      if (!Number.isNaN(a)) {
        text = allText.slice(base + a, Math.min(allText.length, base + b)).replace(/^\x05/, '');
        text = docButtonText(text).replace(/[\x13][^\x14\x15]*[\x14]?/g, '').replace(/[\x00-\x08\x0E-\x1F\x15]/g, '').split(/[\r\x07]/).map(x => x.trim()).filter(Boolean).join('\n');
      }
      comments.push({ author, initials: ini, text });
      cmtAt.set(cp, comments.length);
    }
    if (cmtState !== 1) console.warn('doc のコメント:', new RangeError('コメントの表の外'));
  }
  // 【追加 0.3533】I5: 浮動する図・図形 (本文の錨 0x08 の位置 → 図形)。Word 6.0 / 95 は形が違うのでまだ
  let spaMap = new Map<number, DocShape[]>();
  if (!w6) try { spaMap = readDocShapes(tbl, wd, pair(40), pair(50)); } catch (e) { console.warn('doc の図形:', e); }
  // 文字位置 cs〜ce の段落を作る。段落の書式は段落記号 (ce) の PAPX とスタイルから、
  // 本文は文字の書式の切れ目ごとに items に分ける
  // 【変更 0.9835】段落の書式・文字の書式は prepare (doc_paras) が当てたもの。lastKey は文字の書式の区切りの鍵 (0.9834 までは書式の物)
  const buildPara = (cs: number, ce: number): DocPara => {
    let F = paraFmt.get(cs)?.get(ce);
    if (!F) { prepare(ce < mainLen ? mainAhead(cs, ce) : [cs, ce]); F = paraFmt.get(cs)!.get(ce)!; }
    paraFmt.get(cs)!.delete(ce);   // 使うのは 1 度だけ (大きな文書で溜めない)
    const P = { ...F.P };
    const R0 = F.R0;
    const items: DocItem[] = [];
    let lastKey: number | null = null;
    // 【追加 0.3529】箇条書き・段落番号の印。段の字下げ (ぶら下げ) は段落に字下げが無ければ使う
    const label = ce > cs || P.ilfo ? listLabel(P) : null;
    if (label) {
      if (label.lvl.papx && P.indL === undefined && P.indF === undefined) {
        if (!lvlDone) prepare([]);
        const Q = label.lvl.ind || {};
        if (Q.indL !== undefined) P.indL = Q.indL;
        if (Q.indF !== undefined) P.indF = Q.indF;
      }
      if (label.text) items.push({ text: label.text + (label.lvl.follow === 0 ? '\t' : label.lvl.follow === 1 ? ' ' : ''), R: R0 });
    }
    const an = !label && ce > cs && anld ? anld(P) : null;
    if (an) {
      if (an.hang && P.indL === undefined && P.indF === undefined) { P.indL = an.hang; P.indF = -an.hang; }
      items.push(an.width ? { text: an.text, R: R0, lw: [an.width, an.space] } : { text: an.text + '\t', R: R0 });
    }
    const toks = F.toks, rt = F.rt;
    for (let t = 0; t < toks.length; t += 5) {
      const R = rt[toks[t + 3]], key = toks[t + 4];
      if (toks[t] === 1) {
        // ふつうの文字の続き (0x20 以上で、記号・Symbol などの書体・私用領域でないもの) はまとめて足す
        if (instrDepth > 0) { if (fldStack.length === 1) fldInstr[0] += allText.slice(toks[t + 1], toks[t + 2]); continue; }
        if (eqDepth > 0 || R.vanish || R.del) continue;
        const s = allText.slice(Math.max(toks[t + 1], btnTo), toks[t + 2]);
        if (!s) continue;
        if (lastKey === key) items[items.length - 1].text += s;
        else { items.push({ text: s, R }); lastKey = key; }
        continue;
      }
      const cp = toks[t + 1];
      const ch = allText.charCodeAt(cp);
      // 【修正 0.900】積んである 'instr' の数を数で持つ。0.887 までは 1 文字ごとに fldStack.includes('instr') で積んだ全部を見たので、
      // 0x13 0x14 の組を並べた文書で、組の数 × 後ろの文字の数の時間がかかった (460 KB で 46 秒。0.877 のレビュー R7)
      // 【変更 0.3525】一番外の欄の命令の文字を集め、EQ (数式。ルビ・囲い文字) なら命令から文字を作って出す (結果の部分は出さない)。
      // 0.3524 までは命令を読み飛ばしたので、ルビを振った語・囲い文字が消えていた
      // MACROBUTTON・GOTOBUTTON は結果を持たず、命令の中の表示の文字 (入れ子の欄の結果も) が画面の文字 ([MS-DOC]・ECMA-376 17.16.5)
      if (ch === 0x13) {
        const m = instrDepth === 0 && eqDepth === 0 ? DOC_BUTTON.exec(allText.slice(cp, cp + 200)) : null;
        fldStack.push(m ? 'button' : 'instr'); fldInstr.push(''); fldR.push(R);
        fldAt.push(cp); fldPic.push(null);
        if (m) btnTo = cp + m[0].length; else instrDepth++;
        continue;
      }
      if (ch === 0x14 || ch === 0x15) {
        const top = fldStack.length - 1;
        const wasInstr = top >= 0 && fldStack[top] === 'instr';
        // フォームのチェック欄・選択欄は結果の文字を持たず、値は Data の流れにある ([MS-DOC] 2.9.78 FFData)
        const at = wasInstr && instrDepth === 1 && eqDepth === 0 && !w6 ? fldPic[top] : null;
        const form = at === null || at === undefined || !data || fldR[top]?.vanish || fldR[top]?.del ? null : docFormValue(data, at);
        if (form !== null) { items.push({ text: form, R: fldR[top] || R }); lastKey = null; }
        if (form !== null) { fldStack[top] = ch === 0x14 ? 'eq' : 'result'; if (ch === 0x14) eqDepth++; }
        else if (wasInstr && top === 0) {
          // 【追加 0.3531】PAGE の欄はページ番号を描くときに入れる (保存した時の結果の文字は出さない)
          const eq = docField(fldInstr[top], fldR[top] || R, dk.k);   // 【変更 0.9837】PAGE の見分けも Rust
          if (eq) { items.push(...eq); lastKey = null; }
          fldStack[top] = eq ? 'eq' : 'result';
          if (eq) eqDepth++;
        } else if (wasInstr) fldStack[top] = 'result';
        if (wasInstr) instrDepth--;
        if (ch === 0x14 && top >= 0 && fldStack[top] === 'button') { fldStack[top] = 'eq'; eqDepth++; }   // 結果があっても表示の文字と重ねない
        if (ch === 0x15) { if (fldStack.pop() === 'eq') eqDepth--; fldInstr.pop(); fldR.pop(); fldAt.pop(); fldPic.pop(); }
        continue;
      }
      if (instrDepth > 0) {
        const top = fldStack.length - 1;
        if (ch === 0x01 && R.spec && R.pic !== null && /^ *FORM(CHECKBOX|DROPDOWN)\b/i.test(allText.slice(fldAt[top]! + 1, fldAt[top]! + 40))) fldPic[top] = R.pic;
        if (fldStack.length === 1 && ch >= 0x20) fldInstr[0] += allText[cp];
        continue;
      }
      if (eqDepth > 0 || cp < btnTo) continue;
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
      if (lastKey === key) items[items.length - 1].text += s;
      else { items.push({ text: s, R }); lastKey = key; }
    }
    return { P, items };
  };
  // 本文を段落に分け、表の部分を組み直す
  // 【修正 0.209】セクションの区切り (0x0C) は段落の終わりも兼ねる。0.208 は段落記号 (0x0D) だけを見ていたので、
  // セクションの最後の段落が次のセクションの頭とつながり、余計なページが 1 枚できていた。
  sedEnds = new Set(sects.map(s => s.cpEnd));
  const blocks: DocBlock[] = [];
  let rowCells: DocPara[][] = [], cellParas: DocPara[] = [];
  let pos = 0;
  let tapCells = 0;   // 【追加 0.900】行の書式として作ったセルの数 (R5)
  const tapCache = new Map<string, Float64Array>();   // 【追加 0.9831】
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
        const tap = readDocTap(P, wd, w6, tapCache);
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
  const plain = (s: string) => docButtonText(s).replace(/[\x13][^\x14\x15]*[\x14]?/g, '').replace(/[\x00-\x08\x0E-\x1F\x15]/g, '').split(/[\r\x07]/);
  const notes: string[] = [];
  // 【修正 0.506】脚注の表が表の流れの外を指していても、本文は開く (脚注だけを諦める。読めた所までは doc_plcs が返す)
  for (let i = 0; i + 1 < noteAB.length; i += 2) {
    const t = allText.slice(mainLen + noteAB[i], mainLen + noteAB[i + 1]).replace(/^\x02/, '');
    notes.push(plain(t).filter(x => x.trim()).join('\n'));
  }
  // 【追加 0.3531】I4: ヘッダー・フッター。ヘッダーの文字は脚注の後ろ (ccpHdd)、区切りは Plcfhdd (FIB の 11 番目の組) で、先頭の 6 つは
  // 脚注の区切り線など、その後ろはセクションごとに 6 つ (偶数ページのヘッダー・奇数ページのヘッダー・偶数のフッター・奇数のフッター・
  // 先頭ページのヘッダー・先頭のフッター)。空のものは前のセクションのものを引き継ぐ ([MS-DOC] 2.8.11、POI の HeaderStories)。
  // 0.3530 までは読まず、ページ番号・文書名などが出なかった。Word 6.0 / 95 は並びが違う (sprmSGprfIhdt で有るものだけ) のでまだ
  // 【追加 0.8513】Word 6.0 / 95 の表は、文書 (DOP の 2 バイト目: 区切り線など) とセクション (sprmSGprfIhdt) の印が立つものだけを並べる。
  // 印の順に当てはめて Word 97 と同じ並び (6 + セクションごとに 6) に広げる (litchi (Apache-2.0) の Word 6 の読み方を参考に自前で書いた)
  if (hddState === 2) console.warn('doc のヘッダー・フッター:', new RangeError('ヘッダーの表の外'));
  if (hddState === 1) {
    try {
      let cps: number[] = hddCps;   // 【変更 0.9832】区切りの表は doc_plcs が読んだもの
      if (w6) cps = expandHdd6(cps, ccp(2), pair(31).lcb >= 2 ? wd[pair(31).fc + 1] : 0, sects.map((_, i) => ihdt6[i] || 0));
      const n = cps.length;
      const base = mainLen + ccp(1), end = Math.min(allText.length, base + ccp(2));
      const story = (k: number): DocPara[] | null => {   // ヘッダー・フッターの k 番目の文 (無ければ null)
        if (k + 1 >= n) return null;
        const a = base + cps[k], b = Math.min(end, base + cps[k + 1]);
        if (!(b > a)) return null;
        fldStack.length = 0; fldInstr.length = 0; fldR.length = 0; fldAt.length = 0; fldPic.length = 0; instrDepth = 0; eqDepth = 0; btnTo = 0;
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
      {   // 【追加 0.9835】ヘッダー・フッターの段落の書式をまとめて当てておく (分け方は story と同じ)
        const rs: number[] = [];
        sects.forEach((_, i) => {
          for (const k of [7, 9, 10, 11].map(j => j + i * 6)) {
            if (k + 1 >= n) continue;
            const a = base + cps[k], b = Math.min(end, base + cps[k + 1]);
            if (!(b > a)) continue;
            let s0 = a, cnt = 0;
            for (let cp = a; cp < b && cnt < 50; cp++) { const ch = allText.charCodeAt(cp); if (ch === 0x0D || ch === 0x07) { rs.push(s0, cp); cnt++; s0 = cp + 1; } }
            if (s0 < b && cnt < 50) rs.push(s0, b);
          }
        });
        prepare(rs);
      }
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
  // 【追加】Word 6.0 / 95 で本文に字も図も無い (文字の箱の錨だけの) 文書は、箱の中の段落と図を本文の所に出す (箱の位置と大きさは再現しない)。
  // 段落の書式を当てて読むので、末尾にまとめる文字 (txbx) は出さない
  if (w6 && ccp(6) > 0 && !blocks.some(b => b.row || b.para!.items.some(it => it.pic !== undefined || !!it.text?.trim()))) {
    fldStack.length = 0; fldInstr.length = 0; fldR.length = 0; instrDepth = 0; eqDepth = 0;
    const paras: DocPara[] = [];
    const end = Math.min(allText.length, tbStart + ccp(6));
    for (let cp = tbStart, s0 = tbStart; cp < end && paras.length < 500; cp++) {
      const ch = allText.charCodeAt(cp);
      if (ch !== 0x0D && ch !== 0x07) continue;
      paras.push(buildPara(s0, cp));
      s0 = cp + 1;
    }
    const shown = (pa: DocPara) => pa.items.some(it => it.pic !== undefined || !!it.text?.trim());
    while (paras.length && !shown(paras[paras.length - 1])) paras.pop();
    if (paras.length) {
      for (const para of paras) blocks.push({ para, cpEnd: mainLen - 1 });
      txbx = [];
    }
  }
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
  const decWest = new TextDecoder(mac ? 'macintosh' : 'windows-1252');
  if (ext6) {
    // Word 6.0 / 95 で本文を 2 バイト単位で持つ文書 (fExtChar): 1 バイトのまま残した文字を、その文字の書体のコードページ
    // (分からなければ Windows-1252) で読み直す
    const fix = (pa: DocPara) => { for (const it of pa.items) if (it.text) it.text = decodeSingleBytes(it.text, fontCp.get(it.R?.fA ?? '') ?? decWest, decWest); };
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
  if (!w6) dkK.free8(dk.tbl.ptr, dk.tbl.len);   // 部品を次の文書に使い回せるように放す
  dkK.free8(dk.wd.ptr, dk.wd.len);
  return { blocks, sects, notes, txbx, data, mainLen, word6: w6, comments };
}

// 【追加 0.3525】EQ の欄 (数式。Word の「ルビ」「囲い文字」はこれで書く) の命令から、出す文字を作る。
// 【変更 0.9837】命令を読むのは rust/kernels/src/doc_eq.rs の doc_field (PAGE の見分けも)。0.9836 までの TypeScript は tests/unit/ref/doc-ts.ts。
// ここは返った文字に書式を付けるだけ。PAGE なら [{ pageNo }]、EQ なら出す文字、どちらでもなければ null
export function docField(instr: string, R: DocChp, k?: KernelsExports): DocItem[] | null {
  const body = (k: KernelsExports, put: (b: Uint8Array) => Placed) => {   // フィールドの指図を部品に読ませる
    const u16 = new Uint16Array(instr.length);
    for (let i = 0; i < instr.length; i++) u16[i] = instr.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    const rc = k.doc_field(w.ptr, instr.length);
    if (rc === 0) return null;
    if (rc === 1) return [{ pageNo: true, R }];
    const t = u16Text(takeResult(k)), v = f64Out(k);   // 対にならないサロゲートもそのまま (TextDecoder は U+FFFD にする)
    const items: DocItem[] = [];
    for (let n = 0, i = 1, o = 0; n < v[0]; n++, i += 3) {
      const a = t.slice(o, o += v[i + 1]), b = t.slice(o, o += v[i + 2]);
      items.push(v[i] === 1 ? { text: a, encl: b, R } : v[i] === 2 ? { text: a, ruby: b, R } : { text: a, R });
    }
    return items;
  };
  if (k) {
    let placed: Placed | null = null;
    try { return body(k, b => (placed = placeIn(k, b))); } finally { if (placed) k.free8((placed as Placed).ptr, (placed as Placed).len); }
  }
  return withKernels((k, put) => body(k, put));
}
/* UTF-16 LE のバイト列を、そのままの単位の文字列に */
function u16Text(b: Uint8Array): string {
  const u = new Uint16Array(b.buffer, b.byteOffset, b.length >> 1);
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return s;
}
/* EQ の欄の命令から出す文字 (EQ でなければ null) */
export function eqItems(instr: string, R: DocChp): DocItem[] | null {
  const items = docField(instr, R);
  return items && items[0]?.pageNo ? null : items;
}

const NO_BRC: DocBrc = { w: 0, type: 0, ico: 0 };   // 【追加 0.3526】罫線なし

const DOC_NFC = ['decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter', 'ordinal', 'decimal', 'decimal', 'decimal', 'decimal',
  'ideographDigital', 'japaneseCounting', 'aiueo', 'iroha', 'decimalFullWidth', 'decimal', 'japaneseLegal', 'japaneseDigitalTenThousand',
  'decimalEnclosedCircle', 'decimalFullWidth2', 'aiueoFullWidth', 'irohaFullWidth', 'decimalZero', 'bullet', 'decimal', 'decimal',
  'decimalEnclosedFullstop', 'decimalEnclosedParen', 'decimalEnclosedCircleChinese', 'ideographEnclosedCircle', 'ideographTraditional',
  'ideographZodiac', 'ideographZodiacTraditional'];

// 【追加】Word 6.0 / 95 の自動の番号 (段落の ANLD。52 バイト: 番号の形、前と後ろの字の数、書体、始まりの番号、字下げ、前後の字 32 バイト)。
// 同じ段・形・前後の字の段落を、1 つの並びとして数える。始まりの番号を途中で別の値にした段落では、そこから数え直す
export function docAnldLabeler(wd: Uint8Array, fontName: (i: number) => string, decode: (b: Uint8Array) => string) {
  const counts = new Map<string, { start: number; n: number }>();
  return (P: DocPap): { text: string; hang: number; width: number; space: number } | null => {
    if (!P.anld || !P.nlvl || P.anld[1] - P.anld[0] < 52 || P.anld[1] > wd.length) return null;
    const a = wd.subarray(P.anld[0], P.anld[0] + 52), u = (i: number) => a[i]! | a[i + 1]! << 8;
    const nfc = a[0]!, nb = Math.min(32, a[1]!), na = Math.min(32 - nb, a[2]!);
    const font = fontName(u(6));
    const sym = /^(symbol|wingdings)/i.test(font);
    const chars = (from: number, len: number) => {
      const b = a.subarray(20 + from, 20 + from + len);
      return sym ? Array.from(b, c => mapSymbol(font, 0xF000 | c)).join('') : decode(b);
    };
    const before = chars(0, nb), after = chars(nb, na);
    const hang = a[3]! & 0x08 ? u(12) : 0, width = u(12), space = u(14);
    if (P.nlvl === 11 || nfc === 23 || nfc === 0xFF) return before + after ? { text: before + after, hang, width, space } : null;
    const key = [P.nlvl, nfc, before, after].join('\x00'), start = u(10);
    let c = counts.get(key);
    if (!c || (start > 1 && start !== c.start)) counts.set(key, c = { start, n: start });
    else c.n++;
    return { text: before + fmtListNum(c.n, DOC_NFC[nfc] || 'decimal') + after, hang, width, space };
  };
}

// 表の行の書式 (sprmTDefTable): 列の境目・結合・罫線・塗り
// 【変更 0.3522】Word 6.0 / 95 (sprm 190) も読む。セルの書式 (TC) は 10 バイト (印 2 + 罫線 2 バイト × 4) で、Word 97 の 20 バイトと違う。
// 0.3521 までは Word 6.0 / 95 の行の書式を読まず、どの表も列を同じ幅にしていた
// 【変更 0.9829】読むのは rust/kernels/src/doc_sprm.rs の doc_tap (列の境目・セルの印と罫線・塗り・表全体とセルの範囲の罫線を当てる所まで。
// Word 6.0 / 95 の罫線 (brcWord6) も)。ここは返った数から物を組むだけ (色の番号の表・RGB の文字)。0.9828 までは tests/unit/ref/doc-ts.ts
export function readDocTap(P: DocPap, wd: Uint8Array, w6 = false, cache?: Map<string, Float64Array>): DocTap {   // 【追加 0.9831】cache: 同じ書式の行は 2 度読まない
  if (!P.tdef) return { rowH: P.rowH || 0 };
  const r = (x: number[] | undefined) => x ? [x[0], x[1]] : [NaN, NaN];   // 範囲の 2 つの数 (無ければ NaN)
  const sets = P.tsetbrc || [];
  const prm = [0, w6 ? 1 : 0, ...r(P.tdef), ...r(P.shd), ...r(P.shd80), ...r(P.tbrc), ...r(P.tbrc80), sets.length, ...sets.flatMap(t => [t[0], t[1], t[2]])];
  // 部品へ写すのは、範囲のすべてと列の境目の表 (最大 1 + 256 × 2 バイト) を含む所だけ
  let lo = Infinity, hi = P.tdef[0] + 513;
  for (let k = 2; k < 12; k += 2) if (!Number.isNaN(prm[k])) { lo = Math.min(lo, prm[k]); hi = Math.max(hi, prm[k + 1]); }
  for (const t of sets) { lo = Math.min(lo, t[0]); hi = Math.max(hi, t[1]); }
  lo = Math.max(0, Math.min(wd.length, lo)); hi = Math.max(lo, Math.min(wd.length, hi));
  prm[0] = lo;
  const key = prm.join(',');
  const v = cache?.get(key) ?? withKernels((k, put) => {
    const pp = put(new Uint8Array(Float64Array.from(prm).buffer)), dp = put(wd.subarray(lo, hi));
    if (k.doc_tap(pp.ptr, prm.length, dp.ptr, dp.len) !== 0) throw new RangeError('Word 文書の表の行の書式がファイルの外を指しています');
    const out = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    cache?.set(key, out);
    return out;
  });
  const hex = (c: number) => toHex(c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF);
  // 罫線 5 個 (0 無い・1 色の欄なし・2 色は自動・3 色あり, 太さ, 種類, 色の番号, RGB)
  const brc = (i: number): DocBrc | null => {
    const kind = v[i];
    if (kind === 0) return null;
    if (kind === 1) return { w: v[i + 1], type: v[i + 2], ico: v[i + 3] };
    return { w: v[i + 1], type: v[i + 2], ico: 0, color: kind === 2 ? null : hex(v[i + 4]) };
  };
  const nCells = v[1];
  let i = 3;
  const six = [0, 1, 2, 3, 4, 5].map(q => brc(i + q * 5));
  const tb: DocTap['tb'] = v[2] ? { t: six[0], l: six[1], b: six[2], r: six[3], h: six[4], v: six[5] } : null;
  i += 30;
  const cells: DocTapCell[] = [];
  for (let c = 0; c < nCells; c++, i += 30) {
    const cell: DocTapCell = w6 ? {
      w: v[i], merged: !!v[i + 1], first: !!v[i + 2], vmerge: false, vrestart: false, valign: 0, vertical: false,
      brc: v[i + 7] ? { t: brc(i + 8), l: brc(i + 13), b: brc(i + 18), r: brc(i + 23) } as DocTapCell['brc'] : null
    } : {
      w: v[i], merged: !!v[i + 1], first: !!v[i + 2], vmerge: !!v[i + 3], vrestart: !!v[i + 4], valign: v[i + 5], vertical: !!v[i + 6],
      brc: v[i + 7] ? { t: brc(i + 8), l: brc(i + 13), b: brc(i + 18), r: brc(i + 23) } as DocTapCell['brc'] : null
    };
    if (v[i + 28] === 1) cell.shd = hex(v[i + 29]);
    else if (v[i + 28] === 2) cell.shd = DOC_ICO[v[i + 29]]!;
    cells.push(cell);
  }
  // 【追加】Word 6.0 / 95 で、セルの定義 (TC) が 1 つも無く、表の罫線の指定 (sprm 187) も無い行は、線を描かない
  const bare = w6 && !P.w6tb && P.tdef[1]! <= P.tdef[0]! + 1 + ((wd[P.tdef[0]!] ?? 0) + 1) * 2;
  return { left: Number.isNaN(v[0]) ? undefined : v[0], cells, rowH: P.rowH || 0, tb, jc: P.tjc, ...(bare ? { bare } : {}) };
}

// 【追加 0.860】図の位置 → 取り出した結果 (表示 1 回ぶんの URL の入れ物ごと。入れ物が捨てられれば一緒に消える)
const docPicCache = new WeakMap<OfficeUrls, Map<number, ReturnType<typeof docPicture>>>();
// Data の流れにある図 (PICF + OfficeArt) から画像を取り出す
// 【変更 0.3522】Word 6.0 / 95 (word6) の図も描く。PICF (58 バイト) のすぐ後に WMF (頭 18 バイト + 命令) がそのまま入っている
// (写像モード mm が 1〜8。大きさは mfp の xExt・yExt で 0.01 mm)。0.3521 までは OfficeArt として読み、図を出さなかった
// 【変更 0.9834】PICF・OfficeArt の BLIP を探す所・Deflate の展開・DIB の頭は rust/kernels/src/office/word/art.rs の doc_pics・doc_art_blip
// (0.9833 までの TypeScript は tests/unit/ref/doc-ts.ts)。ここは返ったバイトを画像の URL・EMF・WMF の SVG にするだけ
function docPicture(data: Uint8Array | null, off: number, urls: OfficeUrls, word6 = false) {
  return docPictures(data, [off], urls, word6)[0];
}
// 【追加 0.9834】本文の図をまとめて読む。Data の流れ (数十 MB のこともある) は全部写さず、図ごとに PICF の読みが届く所
// (図の位置から、PICF の長さか 65,604 バイト (頭の長さ 2 バイトの最大 + 69) の大きい方まで) だけを、8 MB ほどずつ部品に置く。
// JS が見るのは写す長さを決める PICF の長さ (4 バイト) だけ。画像のバイトは部品から写して戻さず、元の流れから切る
function docPictures(data: Uint8Array | null, offs: number[], urls: OfficeUrls, word6: boolean) {
  type Pic = { w: number; h: number; media: DocMedia | null; fx?: Float64Array; fill?: string } | null;   // 本文の図 1 つ (読めなければ null)
  if (!data) return offs.map((): Pic => null);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const spans = offs.map(off => (Number.isInteger(off) && off >= 0 && off + 4 <= data.length
    ? [off, Math.min(data.length, off + Math.max(dv.getUint32(off, true), 65604))] : [0, 0]));
  const out: Pic[] = [];
  for (let i = 0; i < spans.length;) {
    let j = i, total = 0;
    while (j < spans.length && (j === i || total + spans[j][1] - spans[j][0] <= 8 << 20)) total += spans[j][1] - spans[j++][0];
    let v = new Float64Array(0), bytes: Uint8Array = new Uint8Array(0), fx = new Float64Array(0);
    withKernels((k, put) => {
      const all = new Uint8Array(total), sp: number[] = [];
      for (let n = i, at = 0; n < j; at += spans[n][1] - spans[n][0], n++) { all.set(data.subarray(spans[n][0], spans[n][1]), at); sp.push(at, spans[n][1] - spans[n][0]); }
      const p = put(all), o = put(new Uint8Array(Float64Array.from(sp).buffer));
      k.doc_pics(p.ptr, p.len, o.ptr, j - i, word6 ? 1 : 0, METAFILE_WMF_WRAP_BYTES);
      bytes = takeResult(k);
      v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
      k.f64_free();
      if (word6) return;
      k.doc_pic_fx(p.ptr, p.len, o.ptr, j - i);   // 【追加 0.13011】
      fx = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
      k.f64_free();
    });
    // 置いたバイトの中の位置 → 元の流れの位置
    const bases: number[] = [];
    for (let n = i, at = 0; n < j; at += spans[n][1] - spans[n][0], n++) bases.push(spans[n][0] - at);
    for (let n = 0; n < j - i; n++) {
      const q = n * 9;
      const b = v[q + 6] ? data.subarray(bases[n] + v[q + 7], bases[n] + v[q + 7] + v[q + 8]) : bytes.subarray(v[q + 7], v[q + 7] + v[q + 8]);
      if (!v[q]) { out.push(null); continue; }
      const pic: NonNullable<Pic> = { w: twPx(v[q + 1]), h: twPx(v[q + 2]), media: null };
      const f = fx.subarray(n * 8, n * 8 + 7), fill = fx[n * 8 + 7];
      if (f.length === 7 && (f[0] || f[1] || f[2] || f[3] || f[4] !== 1 || f[5] || f[6])) pic.fx = f;
      if (v[q + 3] === 6) {   // Word 6.0 / 95 の WMF
        let svg: string | null = null;
        try { svg = metafileSvg('wmf', b, v[q + 4], v[q + 5]); } catch { svg = null; }
        pic.media = svg ? mediaFromBytes(new TextEncoder().encode(svg), urls, null) : { kind: 'wmf' };
      } else pic.media = blipMedia(v[q + 3], v[q + 4], v[q + 5], b, urls);
      // 【追加】画像の無い塗った図形 (水平線)。色は COLORREF (下位から赤・緑・青)
      if (!pic.media && fill !== undefined && fill >= 0) pic.fill = '#' + [fill & 255, fill >> 8 & 255, fill >> 16 & 255].map(c => c.toString(16).padStart(2, '0')).join('');
      out.push(pic);
    }
    i = j;
  }
  return out;
}

// 【変更 0.9834】doc_pics・doc_art_blip の返した図 (種類 1 = 画像、2・3 = EMF・WMF の中身、4・5 = EMF・WMF の札) を DocMedia に
function blipMedia(kind: number, wHmm: number, hHmm: number, bytes: Uint8Array, urls: OfficeUrls): DocMedia | null {
  if (kind === 1) return mediaFromBytes(bytes, urls, null);
  if (kind === 2 || kind === 3) return { kind: kind === 2 ? 'emf' : 'wmf', meta: { data: bytes, wHmm, hHmm } };
  if (kind === 4 || kind === 5) return { kind: kind === 4 ? 'emf' : 'wmf' };
  return null;
}
// 【変更 0.3533】OfficeArt の図 (BLIP) を探して画像にする (浮動する図に使う)
function artBlip(data: Uint8Array, urls: OfficeUrls): DocMedia | null {
  let v = new Float64Array(0), bytes: Uint8Array = new Uint8Array(0);
  withKernels((k, put) => {
    const p = put(data);
    k.doc_art_blip(p.ptr, p.len, METAFILE_WMF_WRAP_BYTES);
    bytes = takeResult(k);
    v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
  });
  return blipMedia(v[0], v[1], v[2], (v[3] ? data : bytes).subarray(v[4], v[4] + v[5]), urls);
}

// 【追加 0.3528】本文の図のうち EMF・WMF を、描く前に展開して SVG にしておく (描くときは docPicCache から使う)
async function loadDocMetafiles(model: DocModel, urls: OfficeUrls) {
  let pics = docPicCache.get(urls);
  if (!pics) docPicCache.set(urls, pics = new Map());
  const paras = model.blocks.flatMap(b => (b.para ? [b.para] : (b.cells || []).flat()));
  // 【追加 0.9834】まだ読んでいない図をまとめて読む
  const want = [...new Set(paras.flatMap(p => p.items.flatMap(it => (it.pic !== undefined && !pics!.has(it.pic) ? [it.pic] : []))))];
  if (want.length) docPictures(model.data, want, urls, !!model.word6).forEach((pic, n) => pics!.set(want[n], pic));
  for (const para of paras) for (const it of para.items) {
    if (it.pic === undefined) continue;
    let pic = pics.get(it.pic);
    if (pic === undefined) pics.set(it.pic, pic = docPicture(model.data, it.pic, urls, model.word6));
    const m = pic?.media?.meta;
    if (!m || pic!.media!.url || urls.closed) continue;
    pic!.media!.meta = undefined;   // 1 度だけ試す
    try {
      const svg = metafileSvg(pic!.media!.kind, m.data, m.wHmm, m.hHmm);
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
    try { media = artBlip(blip, urls); } catch (e) { ignored('読めない図は札のまま', e); }
    img.url = null;
    img.kind = media?.kind || 'image';
    const m = media?.meta;
    if (m) {
      try {
        const svg = metafileSvg(media!.kind, m.data, m.wHmm, m.hHmm);
        if (svg) img.url = mediaFromBytes(new TextEncoder().encode(svg), urls, null).url;
      } catch (e) { ignored('描けない図は札のまま', e); }
    } else if (media?.url) img.url = media.url;
  }
}

// 【追加 0.13011】図の切り取り・明るさ・コントラスト・白黒を当てる。切り取るときは、残る大きさの枠の中に図をずらして置く
export function docPicFx(img: HTMLImageElement, w: number, h: number, f: Float64Array): HTMLElement {
  const [t, b, l, r, c, br, mode] = f;
  const filter: string[] = [];
  if (mode) filter.push('grayscale(1)');
  if (mode === 2) filter.push('contrast(1000)');
  if (c !== 1 || br) {   // Word の式 (x は 0〜1): y = (x - 0.5 * (1 - br)) * c + 0.5 * (1 + br)
    const k = 1 + br * (1 + c);
    filter.push(k > 0 ? `contrast(${+(c / k).toFixed(4)}) brightness(${+k.toFixed(4)})` : 'brightness(0)');
  }
  if (filter.length) img.style.filter = filter.join(' ');
  const cw = 1 - l - r, ch = 1 - t - b;
  if (!(t || b || l || r) || !(w > 0 && h > 0 && cw > 0 && cw <= 4 && ch > 0 && ch <= 4)) return img;
  const box = htmlEl('span', null);
  box.style.cssText = `display:inline-block;overflow:hidden;width:${w * cw}px;height:${h * ch}px`;
  img.style.cssText += `;max-width:none;width:${w}px;height:${h}px;margin:${-h * t}px 0 0 ${-w * l}px;vertical-align:top`;
  box.appendChild(img);
  return box;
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
  const tabs: DocTabItem[] = [];   // 【追加】幅を合わせるタブ
  const newPage = () => {   // 用紙を 1 枚足す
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
    if (R.color && !R.emboss) d.push('color:' + R.color);   // 【変更 0.13011】浮き出し・浮き彫りは通常の字の色
    else if (R.cshd && !R.hl) d.push('color:' + autoColor(R.cshd));   // 【追加 0.13231】自動の字の色は、地が濃ければ白
    if (R.shadow) d.push('text-shadow:1px 1px 0 rgba(0,0,0,.35)');   // 【追加 0.13011】影付き・中抜き・大文字
    if (R.outline) d.push('-webkit-text-stroke:0.6px currentColor;-webkit-text-fill-color:#fff');
    if (R.smallCaps) d.push('font-variant-caps:small-caps');
    if (R.caps) d.push('text-transform:uppercase');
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
  const lineH = (sz: number, P: DocPap) => {   // 行の高さ (pt)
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
    const st = (e: HTMLElement) => {   // 段落の書式を style に写す
      const s = e.style;
      const jc = ['left', 'center', 'right', 'justify', 'justify'][P.jc || 0] || 'left';
      s.textAlign = jc;
      if (P.jc === 4) s.textAlignLast = 'justify';
      if (P.pshd) { s.backgroundColor = P.pshd; s.color = autoColor(P.pshd); }   // 【追加 0.13191】段落の網掛け (0.13231 字の色)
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
          el.appendChild(pic.fx ? docPicFx(img, pic.w, pic.h, pic.fx) : img);
        } else if (pic?.media) el.appendChild(imagePlaceholder(pic.media.kind, pic.w || 160, pic.h || 80));
        else if (pic?.fill) {
          const bar = htmlEl('span', 'ofd-docshape');
          bar.style.cssText = 'display:inline-block;max-width:100%;vertical-align:middle;background:' + pic.fill + ';width:' + (pic.w > 0 ? pic.w + 'px' : '100%') + ';height:' + Math.max(1, pic.h) + 'px';
          el.appendChild(bar);
        }
        any = true;
        continue;
      }
      const wari = !it.ruby && !it.encl && it.R?.warichu && it.text && it.text.length > 1;
      const s = htmlEl('span', null, it.ruby || it.encl || wari ? null : it.text);
      if (it.R) s.style.cssText = runCss(it.R, P);
      // 【追加】Word 6.0 / 95 の番号は ANLD の字下げの幅の箱に入れ、本文はその後ろから (番号が長ければ箱が伸びる)
      if (it.lw) {
        s.style.display = 'inline-block';
        s.style.boxSizing = 'border-box';
        s.style.textIndent = '0';
        s.style.minWidth = twPx(it.lw[0]) + 'px';
        s.style.paddingRight = it.lw[1] ? twPx(it.lw[1]) + 'px' : '0.25em';
      }
      // 【追加】タブ位置の指定かぶら下げがある段落は、タブを後で幅を合わせる箱にする (ぶら下げでは左の字下げの位置で止まる)
      if ((P.tabs?.length || (P.indF || 0) < 0) && !it.ruby && !it.encl && !wari && it.text?.includes('\t')) {
        s.textContent = '';
        it.text.split('\t').forEach((part, i) => {
          if (i) {
            const t = htmlEl('span', 'ofd-tab', '\t');
            if (it.R?.u) t.style.borderBottom = '1px solid currentColor';   // 下線の付いたタブは線を引く
            s.appendChild(t);
            tabs.push({ span: t, P });
          }
          if (part) s.appendChild(document.createTextNode(part));
        });
      }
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
        // 【追加】改ページしないセクション (sprmSBkc = 0) は、用紙の大きさと向きが同じなら同じ紙に続ける。段の数が違えば本文の箱を足す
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
  const tail = (title: string | null, list: string[], numbered: boolean) => {   // 脚注・文末脚注を末尾に出す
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
    const put = (paras: DocPara[] | null | undefined, top: boolean) => {   // ヘッダー・フッターを用紙に置く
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
  layoutDocTabs(tabs);
  return pages;
}

interface DocTabItem { span: HTMLElement; P: DocPap; }
const DOC_TAB_DEF = 840;   // 指定が無いタブの間隔 (twip。42 pt)

/** 【追加】段落のタブ位置 (twip の順)。スタイルから順の変更を重ねる。jc: 0 左・1 中央・2 右・3 小数点・4 縦線、tlc: 点線などの種類 */
export function docTabStops(P: DocPap): { pos: number; jc: number; tlc: number }[] {
  const m = new Map<number, number>();
  for (const c of P.tabs || []) {
    for (const d of c.d) m.delete(d);
    for (const [pos, tbd] of c.a) m.set(pos, tbd);
  }
  const out = [...m].map(([pos, tbd]) => ({ pos, jc: tbd & 7, tlc: tbd >> 3 & 7 })).filter(s => s.jc !== 4);
  if ((P.indF || 0) < 0 && !m.has(P.indL || 0)) out.push({ pos: P.indL || 0, jc: 0, tlc: 0 });   // ぶら下げの位置は暗黙のタブ位置
  return out.sort((a, b) => a.pos - b.pos);
}

/* 描いた後に文字の位置を測って、タブの幅を決める (docx の layoutTabs と同じ考え方)。段落ごとに 1 個目、2 個目の順にまとめて測る */
function layoutDocTabs(items: DocTabItem[]) {
  const byP = new Map<HTMLElement, DocTabItem[]>();
  for (const it of items) {
    const p = it.span.closest<HTMLElement>('.ofd-p');
    if (!p || !p.isConnected) continue;
    let a = byP.get(p);
    if (!a) byP.set(p, a = []);
    a.push(it);
  }
  const defPx = twPx(DOC_TAB_DEF);
  for (let round = 0; round < 16; round++) {
    const work: [HTMLElement, DocTabItem[], HTMLElement][] = [];
    for (const [p, a] of byP) if (a.length > round) work.push([p, a, a[round]!.span]);
    if (!work.length) break;
    // 測る間はそのタブの幅を 0 にする (元の幅のままだと、後ろの字が次の行に回って幅が測れない)
    for (const [, , t] of work) { t.textContent = '\u200B'; t.style.width = '0px'; }
    const reads = work.map(([p, a, t]) => {
      const pr = p.getBoundingClientRect(), tr = t.getBoundingClientRect();
      const rg = document.createRange();
      rg.setStartAfter(t);
      const next = a[round + 1]?.span;
      if (next && p.contains(next)) rg.setEndBefore(next); else rg.setEnd(p, p.childNodes.length);
      const segW = docLineSpan(Array.from(rg.getClientRects?.() || []).filter(r => Math.abs(r.top - tr.top) < Math.max(4, tr.height)));
      return { x: tr.left - pr.left, segW, pw: pr.width };
    });
    work.forEach(([p, a, t], i) => {
      const { x, segW, pw } = reads[i]!, P = a[0]!.P, indL = twPx(P.indL || 0);
      const st = docTabStops(P).map(s => ({ ...s, px: twPx(s.pos) - indL })).find(s => s.px > x + 1);
      let w = (st ? st.px : -indL + (Math.floor((x + indL) / defPx) + 1) * defPx) - x;
      if (st && (st.jc === 2 || st.jc === 3)) w -= segW;
      else if (st?.jc === 1) w -= segW / 2;
      t.textContent = '';
      t.style.width = Math.max(4, w).toFixed(1) + 'px';
      // 右端ちょうど (や外) の右・中央のタブで後ろの字が次の行に回らないように、段落の右を少し広げる
      const over = st?.jc ? x + Math.max(4, w) + segW - pw : -Infinity;
      if (pw && over > -1 && !p.dataset.wide) {
        p.dataset.wide = '1';
        p.style.marginRight = 'calc(' + (p.style.marginRight || '0px') + ' - ' + (Math.ceil(Math.max(0, over)) + 2) + 'px)';
      }
      const ld = st?.tlc;
      if (ld) t.classList.add(ld === 2 ? 'ofd-ld-dash' : ld === 3 || ld === 4 ? 'ofd-ld-line' : 'ofd-ld-dot');
    });
  }
}

// 【追加】同じ行の矩形を合わせた幅。範囲の矩形は、span の箱と中の字の箱が重なって返るので、幅を足すと 2 倍になる
export function docLineSpan(rects: { left: number; right: number }[]) {
  return rects.length ? Math.max(...rects.map(r => r.right)) - Math.min(...rects.map(r => r.left)) : 0;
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
    // 【変更 0.11946】境目の集め方・分け方は rust/kernels の paper_pick.rs の table_align (境目が 200 を超えるばらばらな表は、そろえない)
    const g = rows.flatMap(({ tap: t }) => t?.cells ? [t.cells.length, t.left || 0, ...t.cells.map(c => c.w)] : [-1]);
    const o = withKernels((k, put) => { k.table_align(put(f64Bytes(g)).ptr, g.length); return takeF64(k); });
    if (!o.length) continue;
    let at = 0;
    for (const r of rows) {
      const n = o[at++], t = r.tap;
      if (n < 0 || !t?.cells) continue;
      const cells: DocTapCell[] = [], paras: DocPara[][] = [];
      for (let q = 0; q < n; q++, at += 3) {
        const i = o[at], k = o[at + 1], c = t.cells[i];
        cells.push(k < 0 ? c : { ...c, w: o[at + 2], first: k === 0 && !c.merged, merged: k === 0 ? c.merged : true });
        paras.push(k <= 0 ? (r.cells || [])[i] || [] : []);
      }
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
  const bcss = (b: DocBrc | null) => {   // 罫線を CSS に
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
        const side = (own: DocBrc | null | undefined, outer: boolean, o: DocBrc | null, inner: DocBrc | null) =>   // セルの罫線。自分の指定が無ければ表の外枠か内側の線
          (own && own.type !== 0 && own.type !== 0xFF) || !tb ? own ?? null : (outer ? o : inner);
        if (c.brc || tb) {
          const lastRow = ri + Math.max(1, spans[ri][ci]) - 1 >= rows.length - 1;
          td.style.borderTop = bcss(side(c.brc?.t, ri === 0, tb?.t ?? null, tb?.h ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderBottom = bcss(side(c.brc?.b, lastRow, tb?.b ?? null, tb?.h ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderLeft = bcss(side(c.brc?.l, ci === 0, tb?.l ?? null, tb?.v ?? null) ?? (tb ? NO_BRC : null));
          td.style.borderRight = bcss(side(c.brc?.r, ce >= last, tb?.r ?? null, tb?.v ?? null) ?? (tb ? NO_BRC : null));
        } else td.style.border = r.tap?.bare ? 'none' : '1px solid #000';   // 【追加】Word 6.0 / 95 の罫線の指定が無い表は線なし
        if (c.shd) { td.style.backgroundColor = c.shd; if (autoColor(c.shd) === '#fff') td.style.color = '#fff'; }   // 【変更 0.13231】濃い地の自動の字は白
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

/* 【追加 0.8513】Word 6.0 / 95 のヘッダーの表 (印の立つ物語の始まりだけ) を、Word 97 の並び (区切り線 6 + セクションごとに 6、最後に 2 つ) に広げる。
 * 印の無い所は前の物語の終わり (長さ 0) にする */
export function expandHdd6(cps: number[], total: number, sepFlags: number, sectFlags: number[]): number[] {
  return withKernels((k, put) => {   // 【変更 0.11973】rust/kernels の text_calc.rs の doc_hdd6
    const c = put(f64Bytes(cps)), f = put(f64Bytes([sepFlags, ...sectFlags]));
    k.doc_hdd6(c.ptr, cps.length, total, f.ptr, sectFlags.length + 1);
    return Array.from(takeF64(k));
  });
}
