// =================================================================================================
// 【追加 0.10801】PowerPoint 97-2003 (.ppt・.pps・.pot) の予備の読み取り (自前の Rust/WebAssembly、rust/ppt)。
//
// 作者の決定 (2026-12-19「仕様から自前で書く」): 同梱の @file-viewer/ppt・@web-ppt/core (第三者の JS) の代わりに、Microsoft の公開仕様
// [MS-PPT]・[MS-ODRAW]・[MS-CFB]・[MS-OFFCRYPTO] と 2 つの部品の動き (壊れた所の読み飛ばし方) を読み取って書いた 1 つの読み取りにする。
// 段を踏んで作り、2 つの部品が開けるものを全部開けて絵も見劣りしないと確かめてから切り替える (それまでは試験だけが使う)。
//   段 1 (0.10801): 複合文書・現在の利用者・UserEdit の鎖・持続オブジェクトの表・文書・スライドの一覧・暗号 (RC4 CryptoAPI) → スライドの数と大きさ
//   段 2 (0.10802): 文字 (図形の本文・一覧の文字・段落と文字の書式・定規・欄・リンク・ヘッダーとフッター・書体の一覧・マスターの書式)。
//                   描く側はまだ無いので、値は仕様の数のまま返す (色の配色の番号・書体の番号などは描く段で解く)
//   段 3 (0.10803): 図形の木 (グループ・位置・形の番号・性質)・背景の図形・配置と配色・図 (BLIP。Pictures の流れの暗号も解き、
//                   EMF・WMF・PICT は展開、DIB は BMP の頭を付ける)・リンクの先
// 部品は .ppt を開いたときに初めて展開する (src/vendor/ppt、Brotli)。読み方を直すときは rust/ppt だけを直す。
// =================================================================================================
import pptWasmPack from '../../../vendor/ppt/ppt.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/base64';

interface PptMod {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  ppt_open(len: number, pwLen: number): number;
  ppt_slide(kind: number, i: number): number;
  ppt_info(): number;
  ppt_blip(pib: number): number;
  out_ptr(): number;
  out_len(): number;
}
/** スライド 1 枚 (id: SlidePersistAtom の slideId、persist: 持続オブジェクトの番号、master: SlideAtom の masterIdRef) */
export interface PptSlideRef { id: number; persist: number; master: number; pos: number; len: number }
/** ppt_open の結果。w・h はマスター単位 (576 で 1 インチ、6 で 1 px) */
export type PptOpenResult =
  | { ok: 1; w: number; h: number; mode: string; encrypted: 0 | 1; notes: number; masters: PptSlideRef[]; slides: PptSlideRef[]; diag: string[] }
  | { ok: 0; err: 'not_cfb' | 'no_stream' | 'no_slides' | 'password' | 'wrong_password' | 'bad_crypt' };

/** 段落の書式 (TextPFException、[MS-PPT] 2.9.18)。m は印、ほかは有るものだけ (bf 箇条書きの印・bc 文字・bfont 書体・bs 大きさ %・bcol 色・
 *  al 揃え・ls 行間・sb/sa 前後の間・lm 左の余白・ind 1 行目・tab・fa・wr・dir・tabs [位置, 種類]) */
export interface PptPf { m: number; bf?: number; bc?: number; bfont?: number; bs?: number; bcol?: PptColor; al?: number; ls?: number; sb?: number; sa?: number; lm?: number; ind?: number; tab?: number; fa?: number; wr?: number; dir?: number; tabs?: [number, number][] }
/** 文字の書式 (TextCFException、2.9.20)。st 太字などの印・f/ea/ansi/sym 書体の番号・sz 大きさ (pt)・c 色・pos 上付き下付き (%) */
export interface PptCf { m: number; st?: number; f?: number; ea?: number; ansi?: number; sym?: number; sz?: number; c?: PptColor; pos?: number }
/** 色 [r, g, b, 番号] (番号 0xFE は RGB、0〜7 は配色の番号) */
export type PptColor = [number, number, number, number];
/** 本文。text の段落の区切りは \r、行の区切りは \v。paras [字数, 段, PF]・runs [字数, CF] は本文 + 1 字ぶん。
 *  fields [位置, 種類 (1 番号・2 日付・3 汎用の日付・4 ヘッダー・5 フッター・6 RTF の日付), 日付の形]、links [始め, 終わり, リンクの id, 動き, 飛び先] */
export interface PptBody {
  type: number; text: string; paras: [number, number, PptPf][]; runs: [number, PptCf][]; fields: [number, number, number][]; links: [number, number, number, number, number][];
  ruler?: { levels?: number; tab?: number; tabs?: [number, number][]; lm?: (number | null)[]; ind?: (number | null)[] };
}
/** ヘッダーとフッター (flags: 1 日付・2 今日の日付・4 決めた日付・8 番号・0x10 ヘッダー・0x20 フッター) */
export interface PptHf { fmt?: number; flags?: number; date?: string; header?: string; footer?: string }
/** 図形 1 つ ([MS-ODRAW])。t 形の番号 (MSOSPT)・fl FSP の印 (1 グループ・2 子・0x40 反転 H・0x80 反転 V・0x400 背景 ほか)・
 *  a スライドの上の位置 [左, 上, 右, 下] (マスター単位)・ca グループの中の位置・g グループの座標の範囲・
 *  p 性質 [番号, 値, (図の印 1 | 0)?, (中身: 文字・配列 (数の並び, 1 つの大きさ)・16 進)?]・ph 場所取り [位置, 種類, 大きさ]・body 本文・kids グループの中 */
export interface PptArt {
  spid: number; t: number; fl: number; a?: number[]; ca?: number[]; g?: number[];
  p?: [number, number, ...unknown[]][]; ph?: [number, number, number]; body?: PptBody; kids?: PptArt[];
}
/** スライド・マスター。layout [配置, 場所取り 8 つ]・flags (1 マスターの図形・2 マスターの配色・4 マスターの背景)・scheme 配色 8 色 (0xBBGGRR)・
 *  tree 図形の木 (一番上のグループ)・bg 背景の図形 */
export interface PptSlide { layout?: number[]; flags?: number; scheme?: number[]; hf?: PptHf; tree: PptArt | null; bg?: PptArt }
/** 書体 [番号, 名前, 文字集合, 印, 並び]・既定の書式 (env: 本文の種類 → 段ごとの [PF, CF])・文書のヘッダーとフッター [種類 (3 スライド・4 ノート), …]・マスターごとの書式 */
export interface PptInfo {
  fonts: [number, string, number, number, number][]; env: Record<string, [PptPf, PptCf][]>; hf: [number, PptHf][];
  /** リンク [id, 先, 場所, 名前] (本文の links の id から引く) */
  links: [number, string | null, string | null, string | null][];
  /** 図の一覧 [種類 (btWin32), 大きさ, 埋め込みか] (図形の性質 pib = 260 が 1 から数えた番号) */
  blips: [number, number, number][];
  masters: { id: number; styles: Record<string, [PptPf, PptCf][]> }[] }

let modP: Promise<PptMod> | null = null;
/** 部品を用意する (初めの 1 回だけ展開する) */
export function pptWasm(): Promise<PptMod> {
  if (!modP) {
    modP = (async () => (await WebAssembly.instantiate(await unpackGzipBase64(await pptWasmPack()), {})).instance.exports as unknown as PptMod)();
    modP.catch(() => { modP = null; });
  }
  return modP;
}
/** .ppt を開く (部品の中に文書を残す。次の段で描くときに使う)。password が無ければ既定の合言葉 (読み取り専用の暗号化) で試す */
export async function pptOpen(buf: ArrayBuffer | Uint8Array, password?: string): Promise<PptOpenResult> {
  const m = await pptWasm();
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const pw = password === undefined ? null : new TextEncoder().encode(password);
  const p = m.alloc(b.length + (pw ? pw.length : 0)) >>> 0;
  const mem = new Uint8Array(m.memory.buffer);
  mem.set(b, p);
  if (pw) mem.set(pw, p + b.length);
  try { m.ppt_open(b.length, pw ? pw.length : -1); }
  catch (e) { modP = null; throw e; }   // 部品の中で止まったら、次は起こし直す
  return JSON.parse(outText(m)) as PptOpenResult;
}
/** 開いた文書のスライド (kind 0) かマスター (kind 1) の i 番目 (pptOpen の後に呼ぶ)。無ければ null */
export async function pptSlide(kind: 0 | 1, i: number): Promise<PptSlide | null> {
  const m = await pptWasm();
  return m.ppt_slide(kind, i) ? JSON.parse(outText(m)) as PptSlide : null;
}
/** 開いた文書の書体・書式・ヘッダーとフッター (pptOpen の後に呼ぶ)。無ければ null */
export async function pptInfo(): Promise<PptInfo | null> {
  const m = await pptWasm();
  return m.ppt_info() ? JSON.parse(outText(m)) as PptInfo : null;
}
/** 図の種類 (ppt_blip の返り値) */
export const PPT_BLIP_KIND = ['', 'image/png', 'image/jpeg', 'image/bmp', 'image/tiff', 'image/emf', 'image/wmf', 'image/pict'] as const;
/** 開いた文書の pib 番目 (1 から) の図の中身。無ければ null */
export async function pptBlip(pib: number): Promise<{ kind: number; mime: string; bytes: Uint8Array } | null> {
  const m = await pptWasm();
  const k = m.ppt_blip(pib);
  if (!k) return null;
  return { kind: k, mime: PPT_BLIP_KIND[k] || '', bytes: new Uint8Array(m.memory.buffer, m.out_ptr() >>> 0, m.out_len() >>> 0).slice() };
}
function outText(m: PptMod): string {
  return new TextDecoder().decode(new Uint8Array(m.memory.buffer, m.out_ptr() >>> 0, m.out_len() >>> 0));
}
