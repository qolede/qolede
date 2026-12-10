// 【追加 0.850】文字コードの見分けの小さな部品 (リファクタリング提案 N4)。ほかの分野を import しない。
// 本体の文字・XML の読みで、同じ確かめを別々に書いていた所をここに集めた。どこまで読むか (先頭の長さ) と、
// 見分けられなかったときの推し量りは、使う側がそれぞれ決める (ここでは決めない)。
//   bomEncoding       先頭の BOM (UTF-8・UTF-16LE・UTF-16BE)。shell/file-info
//   xmlDeclEncoding   先頭の XML 宣言 (<?xml … ?>) の encoding
//   xmlHeadEncoding   BOM → 宣言の encoding (0.1321)。formats/image/svg-layers・formats/landxml/landxml-draw・
//                     formats/text/text-view・delivery/file-kinds (0.1891)
//   decodeXmlBytes    XML のバイト列を文字に (BOM・宣言の encoding)。formats/ebook/epub-read・cad-engine/dwf (0.1514)
//   sniffTextEncoding BOM とバイト列から UTF-8 か Shift_JIS か (0.1006 で delivery/file-kinds から移した)。delivery/file-kinds・
//                     formats/geo/shapefile-view・formats/geo/geo-overlay・formats/cad/sxf-saf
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
  const m = /^\s*<\?xml\b[^?]*?\bencoding\s*=\s*['"]([^'"]+)['"]/i.exec(head);
  // 【修正 0.948】UTF-16・UTF-32 (UCS-2・UCS-4) の名前は使わない。宣言を 1 バイトの字として読めたなら、中身は UTF-16 ではない
  // (.NET の StringWriter で書くと、UTF-8 や Shift_JIS のファイルに encoding="utf-16" が残る)。0.946 までは UTF-16LE として読み、
  // 管理ファイルが全部化けて項目が取れなかった。使う側は推し量りに下がる
  if (m?.[1] && /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)(?:[-_]?(?:le|be))?$/i.test(m[1].trim())) return null;
  return m?.[1] ? m[1] : null;
}

/**
 * 【追加 0.1321】文字コードの名前を、TextDecoder が知る名前に直す。TextDecoder がそのまま知る名前は変えない。
 * Python が書く cp932・Java が書く EUC_JP・eucJP などは WHATWG の名前に無く、TextDecoder が例外を投げる (Chrome と Node で確かめた)。
 * 知らない名前はそのまま返す (使う側が推し量りに下がる)。18 回目のレビューの R1
 */
export function encodingLabel(name: string): string {
  const n = String(name || '').trim();
  try { new TextDecoder(n); return n; } catch { /* 下の言い換えを試す */ }
  const k = n.toLowerCase().replace(/_/g, '-');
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
  let head = '';
  for (let i = 0, n = Math.min(u8.length, 1024); i < n; i++) head += String.fromCharCode(u8[i]);
  const d = xmlDeclEncoding(head);
  if (!d) return null;
  const lab = encodingLabel(d);
  try { return new TextDecoder(lab).encoding; } catch { return null; }
}

/**
 * 【追加 0.1514】XML のバイト列を文字にする。文字コードは xmlHeadEncoding (BOM → 宣言の encoding)、決まらなければ UTF-8。BOM は外す。
 * 0.1513 までは EPUB (ebook/epub-read) と DWF (cad-engine/dwf) がそれぞれ decodeXml を持ち、EPUB は「UTF-16 と書いた 1 バイトの字の宣言」・
 * cp932 などの名前を、DWF は宣言の encoding を見なかった
 */
export function decodeXmlBytes(u8: Uint8Array): string {
  return new TextDecoder(xmlHeadEncoding(u8) || 'utf-8').decode(u8);
}

// -------------------------------------------------------------------------------------------------
// 【移動 0.1006】delivery/file-kinds.ts から移した (中身は同じ)。
// 【追加 0.131】BOM とバイト列から文字コードを推定する。
//
// 判定の順序・条件は FileInfo.detectCharset() と揃えてある。
//   ・BOM があればそれが答え
//   ・非 ASCII を 1 バイトも含まないなら、どの推定でも復号結果は同じ
//   ・ファイル「全体」が UTF-8 として妥当なときだけ UTF-8 とみなす。
//     先頭だけで判定すると、頭が ASCII で後半が Shift_JIS のファイル
//     (電子納品のテキストでは珍しくない) を UTF-8 と誤判定してしまう。
//   ・それ以外は従来どおり Shift_JIS
// 日本語を含む Shift_JIS の文書が丸ごと UTF-8 として妥当になることは
// 事実上ないので、この向きの誤判定は起きない。
export function sniffTextEncoding(u8: Uint8Array) {
  const bom = bomEncoding(u8);   // 【変更 0.850】BOM の確かめは common/text-encoding に (N4)
  if (bom) return bom;
  let hasNonAscii = false;
  for (let i = 0; i < u8.length; i++) {
    if (u8[i] >= 0x80) { hasNonAscii = true; break; }
  }
  if (!hasNonAscii) return 'utf-8';   // ASCII のみ: Shift_JIS で読んでも同一
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(u8);
    return 'utf-8';
  } catch (e) {
    return 'Shift_JIS';
  }
}
