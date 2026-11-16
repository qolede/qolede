// 【追加 0.537】納品 ZIP の試験用の書庫を作る (単体試験 tests/unit/zip-delivery.test.ts と煙試験 tests/regress/zip-smoke.mjs が使う)。
//   entries: { name: string | Buffer (名前の生のバイト), data: Buffer, method?: 0 | 8, utf8?: boolean, encrypted?: boolean, dir?: boolean }[]
import { crc32, deflateRawSync } from 'node:zlib';

export function buildZip(entries) {
  const locals = [], centrals = [];
  let off = 0;
  for (const e of entries) {
    const nm = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    const data = e.data || Buffer.alloc(0), method = e.method === 0 ? 0 : 8;
    const body = method === 0 ? data : deflateRawSync(data);
    const flags = (e.utf8 === false ? 0 : 0x800) | (e.encrypted ? 1 : 0);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(data), 14);   // 【追加 0.819】本当の CRC-32 を書く (0.818 までは 0 のまま)
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(data), 16);   // 【追加 0.819】
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

// Shift_JIS の名前の生のバイト (日本語 Windows の ZIP 作成ソフトが UTF-8 のフラグ無しで入れるもの)。「写真.txt」
export const SJIS_NAME = Buffer.from([0x50, 0x48, 0x4f, 0x54, 0x4f, 0x2f, 0x8e, 0xca, 0x90, 0x5e, 0x2e, 0x74, 0x78, 0x74]);
