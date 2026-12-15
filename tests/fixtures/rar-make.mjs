// 【追加 0.4842】試験用の RAR 4 の書庫を作る (無圧縮 = 方式 0x30 だけ)。RAR の作者の technote (RAR 2.9 の形式) の見出しの並びに従う。
// 名前はバイト列のまま書く (Unicode の印は立てない。古い WinRAR が Shift_JIS で書いた形)。区切りは \ (Windows)。
//   buildRar4([{ name: Uint8Array | string, data?: Uint8Array, dir?: boolean }])
import zlib from 'node:zlib';

const crc32 = b => zlib.crc32(Buffer.from(b)) >>> 0;
function head(type, flags, body) {
  const h = Buffer.alloc(7 + body.length);
  h[2] = type; h.writeUInt16LE(flags, 3); h.writeUInt16LE(h.length, 5);
  Buffer.from(body).copy(h, 7);
  h.writeUInt16LE(crc32(h.subarray(2)) & 0xffff, 0);
  return h;
}
export function buildRar4(entries) {
  const parts = [Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]), head(0x73, 0, Buffer.alloc(6))];
  for (const e of entries) {
    const name = typeof e.name === 'string' ? Buffer.from(e.name, 'latin1') : Buffer.from(e.name);
    const data = Buffer.from(e.dir ? [] : e.data || []);
    const b = Buffer.alloc(25 + name.length);
    b.writeUInt32LE(data.length, 0);            // PACK_SIZE
    b.writeUInt32LE(data.length, 4);            // UNP_SIZE
    b[8] = 2;                                   // HOST_OS = Win32
    b.writeUInt32LE(e.dir ? 0 : crc32(data), 9);   // FILE_CRC
    b.writeUInt32LE(0x5a2a6000, 13);            // FTIME (DOS 2025-01-10 12:00)
    b[17] = 20;                                 // UNP_VER 2.0
    b[18] = 0x30;                               // METHOD 無圧縮
    b.writeUInt16LE(name.length, 19);
    b.writeUInt32LE(e.dir ? 0x10 : 0x20, 21);   // ATTR (フォルダ・アーカイブ)
    name.copy(b, 25);
    parts.push(head(0x74, 0x8000 | (e.dir ? 0x00e0 : 0), b), data);
  }
  parts.push(head(0x7b, 0x4000, Buffer.alloc(0)));
  return new Uint8Array(Buffer.concat(parts));
}
