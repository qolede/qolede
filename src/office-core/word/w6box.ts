// 【追加】Word 6.0 / 95 で、本文が文字の箱の錨 (0x08) と改行だけで、中身が文字の箱の側にある文書 (送付状・伝言の用紙など)。
// 表示用ライブラリは箱を読まず白紙にするので、内蔵の読み取り (箱の中の段落と図を本文の所に出す) へ回すために見分ける。
import { readCfb } from '../common/cfb';

export function isWord6BoxOnly(buf: ArrayBuffer): boolean {
  try {
    const wd = readCfb(buf).stream('WordDocument');
    if (!wd || wd.length < 0x58) return false;
    const v = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    const id = v.getUint16(0, true), nFib = v.getUint16(2, true), flags = v.getUint16(10, true);
    if (!(id === 0xA5DC || (id >= 0xA697 && id <= 0xA699)) || nFib < 100 || nFib >= 0xC1 || flags & 0x0104) return false;   // 暗号化・高速保存は見ない
    const text = v.getInt32(0x34, true), boxes = v.getInt32(0x34 + 6 * 4, true), at = v.getUint32(0x18, true), len = text * (flags & 0x1000 ? 2 : 1);
    if (!(boxes > 0 && text > 0 && len <= 4096 && at + len <= wd.length)) return false;
    const body = wd.subarray(at, at + len);
    return body.includes(0x08) && body.every((c) => [0, 0x08, 0x09, 0x0C, 0x0D, 0x20].includes(c));
  } catch { return false; }
}
