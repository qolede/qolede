// 【追加 0.3501】mdb-reader の decodeWindows1252 (Access 97 = Jet 3 の文字) の代わり。tools/mdb-shim-plugin.mjs が差し替える。
// Jet 3 のデータベースは文字を作った PC の文字コード (日本語の Windows なら Shift_JIS) で持つが、mdb-reader は Windows-1252 と
// 決めて読むので、日本語が化ける。上位のバイト (0x80 以上) があって Shift_JIS として正しく読めれば Shift_JIS、読めなければ
// Windows-1252 で読む (欧文のアクセント付きの字が偶然 Shift_JIS としても読めることはあるが、日本の成果品では日本語を先にする)。
import type { Buffer } from 'buffer';
import { ignored } from '../../common/ignore';

const SJIS = new TextDecoder('shift_jis', { fatal: true });
const CP1252 = new TextDecoder('windows-1252');

// Access の古い文字 (1 バイトの文字コード) を読む: 0x80 以上のバイトがあればまず Shift_JIS、読めなければ Windows-1252
export function decodeWindows1252(buffer: Buffer | Uint8Array): string {
  const u8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
  if (u8.some(b => b >= 0x80)) {
    try { return SJIS.decode(u8); } catch (e) { ignored('Shift_JIS として読めなければ欧文の Windows-1252 として読む', e); }
  }
  return CP1252.decode(u8);
}
