// 【追加 0.850】文字コードの見分けの小さな部品 (リファクタリング提案 N4)。ほかの分野を import しない。
// 本体の文字・XML の読みで、同じ確かめを別々に書いていた所をここに集めた。どこまで読むか (先頭の長さ) と、
// 見分けられなかったときの推し量りは、使う側がそれぞれ決める (ここでは決めない)。
//   bomEncoding       先頭の BOM (UTF-8・UTF-16LE・UTF-16BE)。delivery/file-kinds・formats/text/text-view・shell/file-info
//   xmlDeclEncoding   先頭の XML 宣言 (<?xml … ?>) の encoding。delivery/file-kinds・formats/text/text-view
// まだ集めていない所 (読み方が違い、揃えると動きが変わるもの):
//   formats/image/svg-layers   先頭 256 バイトで、前に空白を許さない宣言だけを見る
//   formats/landxml/landxml-draw 宣言の中に限らず、先頭の「encoding="…"」を見る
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
  if (m && m[1] && /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)(?:[-_]?(?:le|be))?$/i.test(m[1].trim())) return null;
  return m && m[1] ? m[1] : null;
}
