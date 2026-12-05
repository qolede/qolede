// =================================================================================================
// 【追加 0.1083】Windows のコードページの番号から、文字の読み方 (TextDecoder) を決める。
// Excel 5.0 / 95 (BIFF5) のブックと Word 6.0 / 95 の文書は、文字を Unicode でなく ANSI (コードページ) で持つ。
// 番号は BIFF5 の CODEPAGE レコード、Word 95 は書体の文字セット・言語から決める。日本語の Windows では 932 (Shift_JIS)。
// =================================================================================================
const CP_LABEL: Record<number, string> = {
  874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1200: 'utf-16le',
  10000: 'macintosh', 10001: 'shift_jis', 32768: 'macintosh', 65001: 'utf-8', 367: 'windows-1252', 437: 'windows-1252', 850: 'windows-1252',
};
// Windows の文字セットの番号 (FONT の charset) から、コードページの番号
const CHARSET_CP: Record<number, number> = { 0: 1252, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };

/** コードページの番号の読み方の名前。分からない番号は fallback */
export function codepageLabel(cp: number, fallback = 'windows-1252'): string {
  return CP_LABEL[cp] || (cp >= 1250 && cp <= 1258 ? 'windows-' + cp : fallback);
}
/** コードページの番号の TextDecoder (ブラウザーが知らない名前なら windows-1252) */
export function codepageDecoder(cp: number, fallback = 'windows-1252'): TextDecoder {
  try { return new TextDecoder(codepageLabel(cp, fallback)); } catch { return new TextDecoder('windows-1252'); }
}
/** 書体の文字セットの番号からコードページの番号 (分からなければ null) */
export function charsetCodepage(charset: number): number | null {
  return CHARSET_CP[charset] ?? null;
}
