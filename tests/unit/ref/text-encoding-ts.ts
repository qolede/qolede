// 【追加 0.9971】0.9970 までの src/common/text-encoding.ts を凍結した (文字コードの見分けを rust/kernels/src/text_encoding.rs に移した前の版)。import の位置だけ直した。直さない。
import { TEXT_SNIFF_BYTES } from '../../../src/common/limits';   // 【追加 0.2501】
// 【追加 0.850】文字コードの見分けの小さな部品 (リファクタリング提案 N4)。ほかの分野を import しない。
// 本体の文字・XML の読みで、同じ確かめを別々に書いていた所をここに集めた。どこまで読むか (先頭の長さ) と、
// 見分けられなかったときの推し量りは、使う側がそれぞれ決める (ここでは決めない)。
//   bomEncoding       先頭の BOM (UTF-8・UTF-16LE・UTF-16BE)。shell/file-info
//   xmlDeclEncoding   先頭の XML 宣言 (<?xml … ?>) の encoding
//   xmlHeadEncoding   BOM → 宣言の encoding (0.1321)。formats/image/svg-layers・formats/landxml/landxml-draw・
//                     formats/text/text-view・delivery/file-kinds (0.1891)
//   decodeXmlBytes    XML のバイト列を文字に (BOM・宣言の encoding)。formats/ebook/epub-read・cad-engine/dwf (0.1514)
//   sniffTextEncoding BOM とバイト列から文字コードを推し量る (0.1006 で delivery/file-kinds から移した)。delivery/file-kinds・
//                     formats/geo/shapefile-view・formats/geo/geo-overlay・formats/cad/sxf-saf・formats/step/mesh-side
//   detectTextEncoding 【追加 0.2501】文字の推し量りの本体 (答えと理由)。formats/text/text-view の TextView.detect・sniffTextEncoding・
//                     shell/file-info・mesh/common が使う。0.2500 までは 3 つの別々の作りがあり、同じファイルでも画面ごとに答えが違った
//   decodeShortText   【追加 0.2501】短い文字列 (EXIF・書庫の中の名前・DGN・DWF の字) を UTF-8 か Shift_JIS で読む
// まだ集めていない所 (読み方が違い、揃えると動きが変わるもの):
//   【変更 0.1321】formats/image/svg-layers・formats/landxml/landxml-draw は xmlHeadEncoding を使うようにした (18 回目のレビューの R1)
//   shell/file-info    情報の欄の表示用。宣言の中に限らず、先頭 200 バイトの「encoding="…"」を見る

export type BomEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/** 先頭の BOM が示す文字コード。BOM が無ければ null */
export function bomEncoding(u8: Uint8Array): BomEncoding | null {
  if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'utf-8';
  if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'utf-16le';
  if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'utf-16be';
  return null;
}

/**
 * 先頭の XML 宣言 (<?xml … ?>) の中の encoding の名前。宣言が無い・宣言に encoding が無ければ null。
 * 宣言の外の「encoding="…"」(普通の属性) は見ない (0.693。0.653 のレビューの X39)。名前が正しいかは見ない
 * (TextDecoder に渡して、知らない名前なら使う側が推し量りに下がる)。
 * head は先頭を文字にしたもの (どれだけ読むかは使う側が決める)。
 */
export function xmlDeclEncoding(head: string): string | null {
  const name = xmlDeclRawEncoding(head);
  const m = name ? [name, name] : null;
  // 【修正 0.948】UTF-16・UTF-32 (UCS-2・UCS-4) の名前は使わない。宣言を 1 バイトの字として読めたなら、中身は UTF-16 ではない
  // (.NET の StringWriter で書くと、UTF-8 や Shift_JIS のファイルに encoding="utf-16" が残る)。0.946 までは UTF-16LE として読み、
  // 管理ファイルが全部化けて項目が取れなかった。使う側は推し量りに下がる
  if (m?.[1] && /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)(?:[-_]?(?:le|be))?$/i.test(m[1].trim())) return null;
  return m?.[1] ? m[1] : null;
}

/** 【追加 0.2501】先頭の XML 宣言に書かれた encoding の名前そのまま (UTF-16 の名前も返す。情報の欄で「使わない」と断るため) */
export function xmlDeclRawEncoding(head: string): string | null {
  return /^\s*<\?xml\b[^?]*?\bencoding\s*=\s*['"]([^'"]+)['"]/i.exec(head)?.[1] || null;
}

/**
 * 【追加 0.1321】文字コードの名前を、TextDecoder が知る名前に直す。TextDecoder がそのまま知る名前は変えない。
 * Python が書く cp932・Java が書く EUC_JP・eucJP などは WHATWG の名前に無く、TextDecoder が例外を投げる (Chrome と Node で確かめた)。
 * 知らない名前はそのまま返す (使う側が推し量りに下がる)。18 回目のレビューの R1
 */
export function encodingLabel(name: string): string {
  const n = String(name || '').trim();
  try { new TextDecoder(n); return n; } catch { /* 下の言い換えを試す */ }
  const k = n.toLowerCase().replaceAll('_', '-');
  const alias: Record<string, string> = {
    'cp932': 'shift_jis', 'windows-932': 'shift_jis', 'x-ms-cp932': 'shift_jis', 'ms-932': 'shift_jis', 'ibm-943': 'shift_jis', 'sjis-open': 'shift_jis', 'sjis-win': 'shift_jis',
    'eucjp': 'euc-jp', 'ujis': 'euc-jp', 'x-eucjp': 'euc-jp', 'eucjp-ms': 'euc-jp', 'eucjp-win': 'euc-jp', 'cp51932': 'euc-jp', 'euc-jp-ms': 'euc-jp',
    'utf-8': 'utf-8', 'iso-2022-jp': 'iso-2022-jp', 'cp50220': 'iso-2022-jp', 'cp50221': 'iso-2022-jp', 'cp50222': 'iso-2022-jp'
  };
  if (alias[k]) return alias[k];
  try { new TextDecoder(k); return k; } catch { return n; }
}

/**
 * 【追加 0.1321】XML のファイルの先頭のバイトから、読む文字コード (TextDecoder に渡せる名前) を決める。BOM → 宣言の encoding (UTF-16 と書いた
 * 1 バイトの字の宣言は使わない。xmlDeclEncoding) の順。どちらも無い・知らない名前なら null (使う側が UTF-8 か推し量りに下がる)。
 * 0.1301 までは大きな LandXML (面を流し読みする道)・レイヤー化した写真の SVG がそれぞれ宣言を読み、.NET の書いた encoding="utf-16" の
 * UTF-8 を UTF-16 で読んで全部化け、cp932 の宣言は UTF-8 で読んで日本語が化けた (小さな LandXML・管理ファイルは化けない。18 回目のレビューの R1)
 */
export function xmlHeadEncoding(u8: Uint8Array): string | null {
  const bom = bomEncoding(u8);
  if (bom) return bom;
  // 【追加 0.2501】BOM の無い UTF-16 の XML。XML 1.0 の付録 F のとおり、先頭の「<?」が 3C 00 3F 00 なら UTF-16LE、00 3C 00 3F なら UTF-16BE。
  // 0.2500 までは宣言を 1 バイトの字として探して見つからず、管理ファイル・本文で探すなどで NUL の混じった字になった (P3)
  const x = xmlUtf16NoBom(u8);
  if (x) return x;
  let head = '';
  for (let i = 0, n = Math.min(u8.length, 1024); i < n; i++) head += String.fromCharCode(u8[i]);
  const d = xmlDeclEncoding(head);
  if (!d) return null;
  const lab = encodingLabel(d);
  try { return new TextDecoder(lab).encoding; } catch { return null; }
}

/**
 * 【追加 0.3391】HTML の先頭 (1 KB) の <meta charset="…"> か <meta http-equiv="Content-Type" content="text/html; charset=…"> の文字コード
 * (TextDecoder に渡せる名前)。HTML らしくない (<html・<head・<meta・<!DOCTYPE html が無い)・知らない名前・UTF-16 の名前なら null。
 * 0.2910 までは HTML を開くことが無く (ツリーに出さなかった)、宣言を見ずに推し量っていた
 */
export function htmlMetaEncoding(u8: Uint8Array): string | null {
  let head = '';
  for (let i = 0, n = Math.min(u8.length, 1024); i < n; i++) head += String.fromCharCode(u8[i]);
  if (!/<(?:!doctype\s+html|html|head|meta)\b/i.test(head)) return null;
  const m = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head);
  if (!m || /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)/i.test(m[1])) return null;
  try { return new TextDecoder(encodingLabel(m[1])).encoding; } catch { return null; }
}

/**
 * 【追加 0.1514】XML のバイト列を文字にする。文字コードは xmlHeadEncoding (BOM → 宣言の encoding)、決まらなければ UTF-8。BOM は外す。
 * 0.1513 までは EPUB (ebook/epub-read) と DWF (cad-engine/dwf/reader) がそれぞれ decodeXml を持ち、EPUB は「UTF-16 と書いた 1 バイトの字の宣言」・
 * cp932 などの名前を、DWF は宣言の encoding を見なかった
 */
export function decodeXmlBytes(u8: Uint8Array): string {
  return new TextDecoder(xmlHeadEncoding(u8) || 'utf-8').decode(u8);
}

// -------------------------------------------------------------------------------------------------
// 【追加 0.2501】文字コードの推し量りを 1 つにした (文字コード判別の OSS との突き合わせ、2026-12-12 の P1〜P5)。
// 0.2500 までは formats/text/text-view の TextView.detect (EUC-JP・JIS・BOM 無しの UTF-16 も見る)、ここの sniffTextEncoding
// (UTF-8 と Shift_JIS だけ)、shell/file-info の detectCharset (先頭 4 KB・宣言の外の encoding= も見る) が別々にあり、
// 文字の表示では読める EUC-JP・JIS の文書が「本文で探す」「成果品の比べ」などで化け、情報の欄にも違う名前が出た (E1・E2)。
//
// 順:
//   1. BOM・XML の先頭 (xmlHeadEncoding。BOM → BOM 無し UTF-16 の XML → 宣言の encoding)
//   2. 見る範囲: 先頭 4 MB。その中が ASCII だけで後ろがあれば、最初に ASCII でない字が出る行から 4 MB を見る
//      (0.2500 までの TextView.detect は先頭 4 MB だけを見て、後ろだけに日本語のある大きな CSV を UTF-8 と見た。E4)
//   3. ASCII だけ: JIS のエスケープがあれば ISO-2022-JP、なければ UTF-8 (P5。shift_or_euc・encoding-japanese と同じ並び)
//   4. 0 のバイトの偏り (半角の多い UTF-16)
//   5. UTF-8 として正しい。壊れた字が多バイトの字の 1% 未満も UTF-8 (P2。DXF の 0.580 と同じ値。uchardet・ICU も少しの誤りは許す)
//   6. 日本語だけの BOM 無し UTF-16 (P4。UTF-16 として読むと、かなが 1 割以上で、ほかもかな・漢字・全角・ASCII の字)。charset_normalizer と同じ向き
//   7. Shift_JIS と EUC-JP: 壊れた字の少ない方 (どちらも 1% 未満でなければ Shift_JIS)。同じなら、かな・漢字の多さから半角カナの数を
//      引いた点の高い方 (P2。nkf の SCORE_KANA・SCORE_ERROR、shift_or_euc の「半角カナは他方の印」)
//   8. どれでもなければ Shift_JIS (電子納品の既定)
// -------------------------------------------------------------------------------------------------

/** 【移動 0.2501】末尾の書きかけの UTF-8 の字を落とす (app/base/prelude から。prelude は名前を引き継いで出す) */
export function trimUtf8Tail(s: Uint8Array): Uint8Array {
  let i = s.length - 1, cont = 0;
  while (i >= 0 && cont < 3 && (s[i] & 0xC0) === 0x80) { i--; cont++; }
  if (i < 0) return s;
  const b = s[i];
  const need = b >= 0xF0 && b < 0xF8 ? 4 : b >= 0xE0 ? 3 : b >= 0xC0 ? 2 : 1;
  return need > 1 && cont + 1 < need ? s.subarray(0, i) : s;
}

/** 【追加 0.2501】BOM の無い UTF-16 の XML (XML 1.0 の付録 F)。先頭が「<?」の UTF-16 でなければ null */
export function xmlUtf16NoBom(u8: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (u8.length < 4) return null;
  if (u8[0] === 0x3C && u8[1] === 0 && u8[2] === 0x3F && u8[3] === 0) return 'utf-16le';
  if (u8[0] === 0 && u8[1] === 0x3C && u8[2] === 0 && u8[3] === 0x3F) return 'utf-16be';
  return null;
}


export interface TextEncodingGuess {
  /** TextDecoder に渡せる名前 (utf-8・shift_jis・euc-jp・iso-2022-jp・utf-16le・utf-16be ほか宣言の名前) */
  enc: string;
  /** どうしてそう見たか (情報の欄に出す) */
  why: string;
  /** ASCII の外の字が無かった (見た範囲の中で) */
  ascii?: boolean;
}

/** JIS (ISO-2022-JP) のエスケープ。見つからなければ null、ブラウザーの読めない JIS X 0212・0213 の切り替えがあれば 'ext' */
export function jisEscapes(s: Uint8Array): null | 'jis' | 'ext' {
  let found: null | 'jis' | 'ext' = null;
  for (let i = s.indexOf(0x1B); i >= 0 && i + 2 < s.length; i = s.indexOf(0x1B, i + 1)) {
    const a = s[i + 1], b = s[i + 2];
    // ESC $ @・ESC $ B (JIS X 0208)、ESC ( J (JIS X 0201 のローマ字)、ESC ( I (半角カナ)。ESC ( B (ASCII に戻す) だけでは決めない
    if ((a === 0x24 && (b === 0x40 || b === 0x42)) || (a === 0x28 && (b === 0x4A || b === 0x49))) { if (!found) found = 'jis'; }
    // ESC $ ( D (JIS X 0212)・ESC $ ( O / Q / P (JIS X 0213)。ブラウザーの ISO-2022-JP は読めない (読めない字は置換文字になる)
    else if (a === 0x24 && b === 0x28 && i + 3 < s.length && [0x44, 0x4F, 0x50, 0x51].includes(s[i + 3])) found = 'ext';
  }
  return found;
}

/** 復号した文字の中の置換文字 (U+FFFD) の数と、ASCII でない字の数 */
function badAndWide(t: string): { bad: number; wide: number } {
  let bad = 0, wide = 0;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c >= 0x80) { wide++; if (c === 0xFFFD) bad++; } }
  return { bad, wide };
}

/** 【追加 0.3761】EUC-JP として読むと必ず置換文字が出るバイト (0x80〜0x8D・0x90〜0xA0) があるか。cut のときは最後の 1 バイトを除いて見る
 *  (detectTextEncoding の dec は、切った範囲の最後の 1 バイトを落としても読んでみるため) */
function eucNever(s: Uint8Array, cut: boolean): boolean {
  for (let i = 0, n = s.length - (cut ? 1 : 0); i < n; i++) { const b = s[i]; if (b >= 0x80 && b <= 0xA0 && b !== 0x8E && b !== 0x8F) return true; }
  return false;
}

// 【追加 0.3901】Shift_JIS の 0x8E 0xA1〜0xDF の漢字 63 字 (施・写・者・受など)。EUC-JP の半角カナ (0x8E + 0xA1〜0xDF) を
// Shift_JIS として読むと、この字ばかりになる
let sjis8eKanji: Set<number> | null = null;
function sjis8e(): Set<number> {
  if (!sjis8eKanji) {
    const b: number[] = [];
    for (let t = 0xA1; t <= 0xDF; t++) b.push(0x8E, t);
    const s = new TextDecoder('shift_jis').decode(new Uint8Array(b));
    sjis8eKanji = new Set(Array.from(s, ch => ch.charCodeAt(0)));
  }
  return sjis8eKanji;
}
/**
 * 日本語の字らしさ: かな・漢字・全角の数から、半角カナの数を引いたもの。
 * 【変更 0.3901】EUC-JP として読んだ字 (enc 'euc') の半角カナは引かない。Shift_JIS として読んだ字 (enc 'sjis') の 0x8E 0xA1〜0xDF の漢字は半角カナと同じに引く。
 * EUC-JP の半角カナは 0x8E を前に付けた 2 バイトで、Shift_JIS として読むとこの 63 字の漢字になり、半角カナの多い EUC-JP の文書を
 * Shift_JIS と見誤って化けた (半角カナ 6 割・200 字で 12 件中 3 件、半角カナと英数字だけの文書は長さによらず全部)。
 * Shift_JIS の文書を EUC-JP として読んで半角カナになるのは、この 63 字の漢字だけ (かな・ほかの漢字は 0x80〜0xA0 のバイトを含み、eucNever で先に決まる)
 */
function jaScore(t: string, enc: 'euc' | 'sjis'): number {
  let n = 0;
  const k8e = enc === 'sjis' ? sjis8e() : null;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if ((c >= 0x3041 && c <= 0x30FF) || (c >= 0x4E00 && c <= 0x9FFF)) n += k8e?.has(c) ? -1 : 1;
    else if (c >= 0xFF61 && c <= 0xFF9F) { if (enc === 'sjis') n--; }
  }
  return n;
}

/** 【追加 0.9621】ASCII の外の字が半角カナだけで、1 つはあるか */
function halfKanaOnly(t: string): boolean {
  let n = 0;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c < 0x80) continue; if (c >= 0xFF61 && c <= 0xFF9F) n++; else return false; }
  return n > 0;
}
/** 【追加 0.9621】ひらがな・カタカナ (全角) を含むか */
function hasKana(t: string): boolean {
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c >= 0x3041 && c <= 0x30FF) return true; }
  return false;
}
/** 【追加 0.2501】BOM の無い UTF-16 か (P4。0 のバイトが少ない、日本語だけの文も)。違えば null */
function utf16Plausible(s: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const m = Math.min(s.length, 65536) & ~1;
  if (m < 16) return null;
  for (const enc of ['utf-16le', 'utf-16be'] as const) {
    let t: string;
    try { t = new TextDecoder(enc, { fatal: true }).decode(s.subarray(0, m)); } catch { continue; }
    let kana = 0, ok = 0;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c >= 0x3041 && c <= 0x30FF) { kana++; ok++; }
      else if ((c >= 0x20 && c < 0x7F) || c === 9 || c === 10 || c === 13 || (c >= 0x3000 && c <= 0x303F) || (c >= 0x4E00 && c <= 0x9FFF) ||
        (c >= 0xFF01 && c <= 0xFF9F) || (c >= 0x2010 && c <= 0x266F)) ok++;
    }
    // ASCII の文・Shift_JIS・EUC-JP を UTF-16 として読むと、かな (U+3041〜U+30FF) はまず出ない (上のバイトが 0x30 =「0」の並びに限られる)
    if (t.length >= 8 && kana * 10 >= t.length && ok * 100 >= t.length * 95) return enc;
  }
  return null;
}

/**
 * 【追加 0.2501】文字コードを推し量る (上の順)。u8 はファイル全体か、使う側が読んだ先頭。答えは TextDecoder に渡せる名前と理由。
 * 宣言の名前で TextDecoder が作れないものは、宣言を使わず推し量る。
 */
/** 【追加 0.4321】from から後ろで最初に 0x80 以上のバイトの位置 (無ければ長さ)。並びの揃った所は 4 バイトずつ見る */
export function firstHigh(u: Uint8Array, from: number) {
  const n = u.length;
  let p = from;
  while (p < n && ((u.byteOffset + p) & 3)) { if (u[p] >= 0x80) return p; p++; }
  if (p + 4 <= n) {
    const w = new Uint32Array(u.buffer, u.byteOffset + p, (n - p) >> 2);
    let i = 0;
    while (i < w.length && !(w[i] & 0x80808080)) i++;
    p += i * 4;
  }
  while (p < n && u[p] < 0x80) p++;
  return p;
}
// 文字コードを当てる (BOM → BOM 無しの UTF-16 の XML → XML の宣言 → HTML の meta → 先頭の数 MB の中身で UTF-8・Shift_JIS・EUC-JP などを見分ける)
export function detectTextEncoding(u8: Uint8Array): TextEncodingGuess {
  const bom = bomEncoding(u8);
  if (bom) return { enc: bom, why: 'BOM' };
  const x = xmlUtf16NoBom(u8);
  if (x) return { enc: x, why: 'XML の先頭 (BOM 無し)' };
  const head = xmlHeadEncoding(u8);
  if (head) return { enc: head, why: 'XML の宣言' };
  const meta = htmlMetaEncoding(u8);   // 【追加 0.3391】
  if (meta) return { enc: meta, why: 'HTML の meta charset' };
  // 見る範囲
  let s = u8.subarray(0, Math.min(u8.length, TEXT_SNIFF_BYTES));
  const k = firstHigh(s, 0);   // 【変更 0.4321】4 バイトずつ見る (0.4303 までは 1 バイトずつ。ASCII だけの 29 MB の IFC で 33 → 10 ms)
  if (k >= s.length && s.length < u8.length) {
    // 先頭 4 MB は ASCII だけ。後ろで最初に ASCII でない字の出る行から 4 MB を見る (E4)
    const p = firstHigh(u8, s.length);
    if (p < u8.length) {
      const from = u8.lastIndexOf(0x0A, p) + 1;
      s = u8.subarray(from, Math.min(u8.length, from + TEXT_SNIFF_BYTES));
    }
  }
  const cut = s.length < u8.length - (s.byteOffset - u8.byteOffset);   // 見る範囲の後ろにまだある
  // 途中で切った分の文字の欠けで誤らないよう、最後の改行までで見る
  if (cut) { const n = s.lastIndexOf(0x0A); if (n > 0) s = s.subarray(0, n + 1); }
  const raw = s;
  // 【修正 0.9621】末尾の切れた UTF-8 の字を除いたら ASCII の外の字が無くなるときは除かない (末尾の 1 字だけが ASCII の外の
  //   Shift_JIS のファイル「jjﾁ」などを、ASCII だけの UTF-8 と見て化かした。下の Shift_JIS・EUC-JP の見分けで決める)
  const t8 = trimUtf8Tail(s);
  const s8 = t8.length < s.length && firstHigh(t8, 0) >= t8.length ? s : t8;
  // 0 のバイトの偏り (半角の多い BOM 無し UTF-16。0.2500 までの TextView.detect と同じ)
  let zEven = 0, zOdd = 0;
  const m = Math.min(s8.length, 8192) & ~1;
  for (let i = 0; i < m; i++) if (s8[i] === 0) { if (i & 1) zOdd++; else zEven++; }
  if (m >= 16 && zEven + zOdd >= m * 0.02) {
    const be = zEven > zOdd * 4, le = zOdd > zEven * 4;
    // 頭の m バイトが、その文字コードとして誤り無く読めるか
    const okU = (enc: string) => { try { new TextDecoder(enc, { fatal: true }).decode(s8.subarray(0, m)); return true; } catch { return false; } };
    if (le && okU('utf-16le')) return { enc: 'utf-16le', why: '推定 (0 のバイトの並び)' };
    if (be && okU('utf-16be')) return { enc: 'utf-16be', why: '推定 (0 のバイトの並び)' };
  }
  const high = firstHigh(s8, 0) < s8.length;
  if (!high) {
    const j = jisEscapes(s8);
    if (j === 'ext') return { enc: 'iso-2022-jp', why: '推定 (JIS のエスケープ。JIS X 0212・0213 の字は読めない)' };
    if (j) return { enc: 'iso-2022-jp', why: '推定 (JIS のエスケープ)' };
    return { enc: 'utf-8', why: '推定', ascii: true };
  }
  const u = new TextDecoder('utf-8').decode(s8);
  const bu = badAndWide(u);
  if (!bu.bad) return { enc: 'utf-8', why: '推定' };
  // 壊れた字が少しだけの UTF-8 (P2・E6)。Shift_JIS・EUC-JP を UTF-8 として読むと、大半が置換文字になる
  if (bu.bad * 100 < bu.wide - bu.bad) return { enc: 'utf-8', why: '推定 (UTF-8 として読めない所が ' + bu.bad + ' か所)' };
  const u16 = utf16Plausible(s8);
  if (u16) return { enc: u16, why: '推定 (BOM 無し、字の並び)' };
  // Shift_JIS と EUC-JP。切った分の最後の字の欠けは 1 バイトまで許す (全体のときは欠けが無い)
  const dec = (enc: string) => {
    let best = { t: '', bad: Infinity, wide: 0 };
    for (const t of cut ? [raw, raw.subarray(0, raw.length - 1)] : [raw]) {
      const tx = new TextDecoder(enc).decode(t);
      const c = badAndWide(tx);
      if (c.bad < best.bad) best = { t: tx, bad: c.bad, wide: c.wide };
      if (!c.bad) break;
    }
    return best;
  };
  const sj = dec('shift_jis');
  // 【追加 0.3761】Shift_JIS として壊れた字が無く、EUC-JP では必ず壊れる字 (0x80〜0x8D・0x90〜0xA0。EUC-JP の 1 バイト目にも 2・3 バイト目にも
  // ならない) があれば、EUC-JP として読まずに Shift_JIS と決める (下の比べと同じ答え。大きな Shift_JIS の CSV で 4 MB の復号を 1 回減らす)
  if (!sj.bad && eucNever(raw, cut)) return { enc: 'shift_jis', why: '推定' };
  const eu = dec('euc-jp');
  if (!sj.bad && !eu.bad) {
    // 【追加 0.9621】Shift_JIS として読むと半角カナと ASCII だけになり、EUC-JP として読むとかなが 1 つも無いときは Shift_JIS
    //   (半角カナだけの短い Shift_JIS「ｺｳｼﾞ」は、偶数個の半角カナが EUC-JP の漢字 1 字に読めて「嚇宜」と化けた。20 字以下の半角カナの文で 4 割。
    //   EUC-JP の日本語の文は、かな (0xA4・0xA5 の行) をまず含む。かなを含まない漢字だけの EUC-JP は Shift_JIS では半角カナに読めるので、
    //   こちらに入るが、電子納品の既定の Shift_JIS を採る)
    if (halfKanaOnly(sj.t) && !hasKana(eu.t)) return { enc: 'shift_jis', why: '推定' };
    return jaScore(eu.t, 'euc') > jaScore(sj.t, 'sjis') ? { enc: 'euc-jp', why: '推定' } : { enc: 'shift_jis', why: '推定' };
  }
  if (!sj.bad) return { enc: 'shift_jis', why: '推定' };
  if (!eu.bad) return { enc: 'euc-jp', why: '推定' };
  // どちらも壊れた字がある: 少ない方が 1% 未満ならそれ
  const few = (c: { bad: number; wide: number }) => c.bad * 100 < c.wide - c.bad;
  if (eu.bad < sj.bad && few(eu)) return { enc: 'euc-jp', why: '推定 (EUC-JP として読めない所が ' + eu.bad + ' か所)' };
  if (few(sj)) return { enc: 'shift_jis', why: '推定 (Shift_JIS として読めない所が ' + sj.bad + ' か所)' };
  return { enc: 'shift_jis', why: '推定できないので既定の Shift_JIS' };   // どれでも読み切れないときは、電子納品の既定の Shift_JIS
}

// -------------------------------------------------------------------------------------------------
// 【移動 0.1006】delivery/file-kinds.ts から移した。
// 【追加 0.131】BOM とバイト列から文字コードを推定する。
// 【変更 0.2501】中身は detectTextEncoding (EUC-JP・JIS・BOM 無しの UTF-16・少し壊れた UTF-8 も見分ける)。Shift_JIS の名前は
// 今までどおり 'Shift_JIS' で返す (TextDecoder は大文字・小文字を問わない)。0.2500 までは UTF-8 か Shift_JIS だけで、EUC-JP・JIS の
// 文書が「本文で探す」「成果品の比べ」「縮小画像」「管理ファイル」「.dbf」で化けた (E1)。ファイル全体が UTF-8 として正しいかを見る
// 決まり (頭が ASCII で後半が Shift_JIS のファイル) は、detectTextEncoding の見る範囲 (最初の ASCII でない字の行から) が受け継ぐ
export function sniffTextEncoding(u8: Uint8Array) {
  const e = detectTextEncoding(u8).enc;
  return e === 'shift_jis' ? 'Shift_JIS' : e;
}

/** 【追加 0.2501】情報の欄に出す文字コードの名前 */
export function encodingDisplayName(enc: string): string {
  const k = String(enc || '').toLowerCase();
  return ({ 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'iso-2022-jp': 'JIS (ISO-2022-JP)', 'utf-16le': 'UTF-16LE', 'utf-16be': 'UTF-16BE' } as Record<string, string>)[k] || enc;
}

// -------------------------------------------------------------------------------------------------
// 【追加 0.2501】短い文字列を読む (P7)。EXIF の作成者・書庫の中の名前・DGN・DWF の字など、数バイト〜数十バイトのもの。
// Shift_JIS の半角カナは、2 つ並ぶとたまたま正しい UTF-8 の欧文字になる (「ﾃｽ」C3 BD →「ý」)。短いと UTF-8 か見分けにくいので、
// UTF-8 として読めても、出た字がすべて U+0080〜U+07FF (欧文字・ギリシャ文字・キリル文字など) で、そのどれも ASCII の英字と隣り合わず
// (「café」の é は f と隣り合うので UTF-8 のまま)、Shift_JIS として私用領域の字なしに読めるときは Shift_JIS とする
// (chardetng の「ラテン文字でない字は ASCII の英字と隣り合いにくい」の考え方)。
// -------------------------------------------------------------------------------------------------
const isAsciiLetter = (c: number) => (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A);

/** UTF-8 として読めた字が、Shift_JIS の半角カナの見間違いらしいか */
export function utf8LooksLikeSjisKana(t: string): boolean {
  let wide = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 0x80) continue;
    if (c > 0x7FF) return false;
    wide++;
    if (isAsciiLetter(t.charCodeAt(i - 1)) || isAsciiLetter(t.charCodeAt(i + 1))) return false;
  }
  return wide > 0;
}

const sharedDecoders = new Map<string, TextDecoder>();
/**
 * 【追加 0.5631】同じ文字コード (と fatal) の TextDecoder を 1 つ作って使い回す。流し読み (stream: true) には使わないこと (状態を持つ)。
 *   書庫の名前・DGN や DWF の文字のように短いバイト列を何万も読む所で、1 つずつ new TextDecoder していた (2 万の名前で作るだけで 25 ms ほど。
 *   速さのレビュー 1/2 の R1)。fatal の読み手は読めずに例外を出した後も、次の decode で始めから読み直す (Encoding Standard の decode の始め)
 */
export function textDecoder(label: string, fatal = false): TextDecoder {
  const key = (fatal ? '!' : '') + label;
  let d = sharedDecoders.get(key);
  if (!d) sharedDecoders.set(key, d = new TextDecoder(label, { fatal }));
  return d;
}

/** Shift_JIS として私用領域 (外字) なしに読めれば、その文字。読めなければ null */
export function sjisStrict(b: Uint8Array): string | null {
  let t: string;
  try { t = textDecoder('shift_jis', true).decode(b); } catch { return null; }
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c >= 0xE000 && c <= 0xF8FF) return null; }
  return t;
}

/** 短い文字列を UTF-8 か Shift_JIS で読む。どちらでも読めなければ null (使う側が下がる先を決める) */
export function decodeShortText(b: Uint8Array): string | null {
  let ascii = true;
  for (let i = 0; i < b.length; i++) if (b[i] >= 0x80) { ascii = false; break; }
  if (ascii) { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
  let u: string | null = null;
  try { u = textDecoder('utf-8', true).decode(b); } catch { /* 次 */ }
  if (u !== null && !utf8LooksLikeSjisKana(u)) return u;
  const sj = sjisStrict(b);
  if (sj !== null) return sj;
  return u;
}

/**
 * 【追加 0.2501】Shift_JIS として読むと日本語らしいか (P6。宣言が Windows-1252 の DXF の中身を確かめる)。置換文字・私用領域 (外字) が
 * 無く、2 バイトの字 (かな・漢字・全角の記号) が 2 つ以上あり、ASCII でない字の半分以上がそれであること。欧文の Windows-1252
 * (°・±・Ø など 1 つずつの字) は Shift_JIS では半角カナになるので、この確かめを通らない
 */
// 【変更 0.8391】ASCII でないバイトのある所だけを Shift_JIS として読む。0.8381 までは全体を読んで全部の字を見たので、ASCII でない字が 1 つしか無い
//   10 MB の DXF (宣言が ANSI_1252) で 20 ms ほどかかった。ASCII のバイトは 1 字で、前のバイトが ASCII なら字の頭なので、
//   ASCII でないバイトから、その次 (2 バイト目になりうる) までの所を切り出して読めば、ASCII でない字は全体を読んだときと同じになる。
//   続く所の間が SJIS_GAP バイト未満ならまとめて読む (読む回数を抑える。間の ASCII は数えない)
const SJIS_GAP = 4096;
export function sjisLooksJapanese(u8: Uint8Array): boolean {
  const n = u8.length;
  const dec = new TextDecoder('shift_jis');
  let wide = 0, ja = 0, bad = false;
  const read = (a: number, b: number) => {
    const t = dec.decode(u8.subarray(a, b));
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c < 0x80) continue;
      if (c === 0xFFFD || (c >= 0xE000 && c <= 0xF8FF)) { bad = true; return; }
      wide++;
      if ((c >= 0x3000 && c <= 0x30FF) || (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0xFF01 && c <= 0xFF5E)) ja++;
    }
  };
  // 4 バイトずつ見て、ASCII でないバイトのある所を探す (並びの頭が 4 の倍数の所から)
  const w = u8.byteOffset % 4 === 0 ? new Uint32Array(u8.buffer, u8.byteOffset, n >> 2) : null;
  let start = -1, lastHigh = -SJIS_GAP - 2, i = 0;
  const hit = (k: number) => {
    if (start < 0) start = k;
    else if (k - lastHigh > SJIS_GAP) { read(start, Math.min(n, lastHigh + 2)); start = k; }
    lastHigh = k;
  };
  if (w) {
    for (let q = 0; q < w.length; q++) {
      if (!(w[q] & 0x80808080)) continue;
      for (let k = q * 4; k < q * 4 + 4; k++) if (u8[k] >= 0x80) hit(k);
      if (bad) return false;
    }
    i = w.length * 4;
  }
  for (; i < n; i++) if (u8[i] >= 0x80) { hit(i); if (bad) return false; }
  if (start >= 0) read(start, Math.min(n, lastHigh + 2));
  if (bad) return false;
  return ja >= 2 && ja * 2 >= wide;
}
