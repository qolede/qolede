// 【追加 0.948】コード全体のレビュー (0.946 が対象) の直しを確かめる。番号は reports の採否一覧と同じ。
import { describe, expect, test } from 'vitest';
import zlib from 'node:zlib';
import { xmlDeclEncoding } from '../../src/common/text/encoding';
import { readCompound } from '../../src/cad-engine/dgn/v8';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { SxfZipReader } from '../../src/cad-engine/sxf/zip';
import { SfcReader } from '../../src/cad-engine/sxf/sfc';
import { decodeCadTextCodes } from '../../src/cad-engine/common/model';
import { sxfFeatureMatch } from './ref/cad-11944/p21-text';
import { ZipReader } from '../../src/common/archive/zip';
import { crc32 } from '../../src/common/archive/crc32';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { ZIP_EXPAND_BYTES } from '../../src/common/limits';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

// ---- 試験の見本を作る部品 ----
type Item = { name: string; raw: Buffer; method?: number; uSize?: number; data?: Buffer; flags?: number };
function mkzip(items: Item[]) {
  const bodies: Buffer[] = [], cds: Buffer[] = [];
  let off = 0;
  for (const it of items) {
    const nb = Buffer.from(it.name, 'utf8');
    const method = it.method ?? 8;
    const data = it.data ?? (method === 8 ? zlib.deflateRawSync(it.raw) : it.raw);
    const crc = crc32(it.raw), uSize = it.uSize ?? it.raw.length, flags = it.flags ?? 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(uSize, 22); lh.writeUInt16LE(nb.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(flags, 8); cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(uSize, 24); cd.writeUInt16LE(nb.length, 28); cd.writeUInt32LE(off, 42);
    const b = Buffer.concat([lh, nb, data]);
    bodies.push(b); cds.push(Buffer.concat([cd, nb])); off += b.length;
  }
  const cdb = Buffer.concat(cds);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(items.length, 8); e.writeUInt16LE(items.length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...bodies, cdb, e]);
}
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;

describe('A-01 XML 宣言の encoding が utf-16 でも、中身が 1 バイトの字なら使わない', () => {
  test('UTF-16・UTF-32 の名前は null (推し量りに下がる)。ほかの名前はそのまま', () => {
    for (const n of ['utf-16', 'UTF-16', 'utf16', 'UTF-16LE', 'utf-16be', 'UTF-32', 'ucs-2', 'Unicode']) {
      expect(xmlDeclEncoding('<?xml version="1.0" encoding="' + n + '"?><a/>')).toBeNull();
    }
    expect(xmlDeclEncoding('<?xml version="1.0" encoding="Shift_JIS"?><a/>')).toBe('Shift_JIS');
    expect(xmlDeclEncoding('<?xml version="1.0" encoding="UTF-8"?><a/>')).toBe('UTF-8');
  });
});

describe('CAD-01 DGN V8: 自分を指す DIFAT で止まる', () => {
  test('12 KB の細工したファイルを、すぐに形式の誤りとして断る', () => {
    const ss = 4096, u = new Uint8Array(ss * 3), dv = new DataView(u.buffer);
    [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((v, i) => { u[i] = v; });
    dv.setUint16(30, 12, true); dv.setUint16(32, 6, true);
    for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, 0xffffffff, true);
    dv.setUint32(68, 0, true);
    for (let i = 0; i < 1023; i++) dv.setUint32(4096 + i * 4, 1, true);
    dv.setUint32(4096 + 1023 * 4, 0, true);   // 次の DIFAT は自分
    const t = Date.now();
    expect(() => readCompound(u)).toThrow();
    expect(Date.now() - t).toBeLessThan(2000);   // 0.946 までは 2.8 秒・900 MB のあと 400 GB の確保を求めた
  });
});

describe('CAD-02 DWG R2004: 同じページを並べた区画は 1 度だけ読む', () => {
  test('6 回並べても 1 ページ分', () => {
    const L = 4096, dec = 1024 * 1024;
    const buf = new ArrayBuffer(0x100 + 32 + L);
    new Uint8Array(buf)[0x100 + 32] = 0x11;   // すぐ終わる圧縮データ (中身はゼロ)
    const p = new Dwg2004Parser(buf) as any;
    p.sectionPages = [{ id: 1, addr: 0x100, size: 32 + L }];
    const N = 6, map = new Uint8Array(20 + 96 + N * 16), dv = new DataView(map.buffer);
    dv.setInt32(0, 1, true);
    let pos = 20 + 8;
    dv.setInt32(pos, N, true); pos += 4; dv.setInt32(pos, dec, true); pos += 8; dv.setInt32(pos, 2, true); pos += 12;
    map.set(new TextEncoder().encode('AcDb:AcDbObjects'), pos); pos += 64;
    for (let i = 0; i < N; i++) { dv.setInt32(pos, 1, true); dv.setInt32(pos + 4, L, true); pos += 16; }
    try { p.readDataSectionMap(map); } catch { /* 後ろの読みで止まってもよい */ }
    expect(p.objectsData.length).toBe(dec);   // 0.946 までは 6 ページ分
  });
  test('見つからないページは形式の誤り (TypeError ではない)', () => {
    const p = new Dwg2004Parser(new ArrayBuffer(0x200)) as any;
    p.sectionPages = [];
    const map = new Uint8Array(20 + 96 + 16), dv = new DataView(map.buffer);
    dv.setInt32(0, 1, true);
    let pos = 28;
    dv.setInt32(pos, 1, true); pos += 4; dv.setInt32(pos, 1024, true); pos += 8; dv.setInt32(pos, 2, true); pos += 12;
    map.set(new TextEncoder().encode('AcDb:AcDbObjects'), pos); pos += 64;
    dv.setInt32(pos, 7, true);
    expect(() => p.readDataSectionMap(map)).toThrow(/ページが見つかりません/);   // 【変更 0.1301】文言を日本語に
  });
});

describe('CAD-03 SFZ: 書庫の中の図面も 50 MB まで', () => {
  test('60 MB の SFC を入れた SFZ は、展開の途中で大きすぎると断る', async () => {
    const z = mkzip([{ name: 'a.sfc', raw: Buffer.alloc(60 * 1024 * 1024, 0x20) }]);
    await expect(SxfZipReader.parse(ab(z), 'a.sfz')).rejects.toMatchObject({ tooLarge: true });
  });
});

describe('CAD-05 SXF のフィーチャコメントの読みが長さに比例する', () => {
  test('「)」の無い 1 MB のコメントもすぐ終わる', () => {
    const text = 'HEADER;\nDATA;\n/*SXF\n' + '#1=a('.repeat(200000) + '\nSXF*/\n';
    const t = Date.now();
    SfcReader.parse(new TextEncoder().encode(text).buffer as ArrayBuffer, 'a.sfc');   // 【変更 0.10971】切り分けは部品の中 (extractFeatures は無くなった)
    expect(Date.now() - t).toBeLessThan(1000);   // 0.946 までは約 60 秒
  });
  test('ふつうのコメントは前と同じに読む', () => {
    const m = sxfFeatureMatch("SXF\n#10 = line_feature('1',(1.0,2.0))\n SXF")!;
    expect([m[1], m[2], m[3]]).toEqual(['10', 'line_feature', "'1',(1.0,2.0)"]);
    expect(sxfFeatureMatch('SXF なにもない')).toBeNull();
  });
});

describe('CAD-06 DXF・DWG の文字の \\M+nXXXX', () => {
  test('Shift_JIS の 2 バイトを字に直す。知らない番号はそのまま', () => {
    expect(decodeCadTextCodes('\\M+18ABF\\M+18E9A図')).toBe('漢字図');
    expect(decodeCadTextCodes('\\M+4ABCD')).toBe('\\M+4ABCD');
  });
});

describe('C-01・C-04 ZIP: 壊れた圧縮データ、先頭だけの読み', () => {
  test('壊れた圧縮データは形式の誤り', async () => {
    const good = zlib.deflateRawSync(Buffer.from('hello world hello world'));
    const bad = Buffer.from(good); bad[0] ^= 0xff; bad[1] ^= 0x55;
    const blob = new Blob([mkzip([{ name: 'a.txt', raw: Buffer.from('hello world hello world'), data: bad }])]);
    const es = await ZipReader.listEntriesOfBlob(blob);
    await expect(ZipReader.extractOfBlob(blob, es[0], 0, 0)).rejects.toThrow(/壊れているか、途中で切れていて展開できません/);
  });
  test('先頭 4 KB だけを取り出すときも、中身は正しい', async () => {
    const raw = Buffer.from(Array.from({ length: 200000 }, (_, i) => String(i % 97)).join(','));
    const blob = new Blob([mkzip([{ name: 'a.sfc', raw }])]);
    const es = await ZipReader.listEntriesOfBlob(blob);
    const head = await ZipReader.extractOfBlob(blob, es[0], 4096);
    expect(Buffer.from(head).equals(raw.subarray(0, 4096))).toBe(true);
  });
});

describe('C-02 ZIP: 印の無い UTF-8 の名前', () => {
  test('どれも UTF-8 として読めれば UTF-8', () => {
    const z = mkzip([{ name: 'PHOTO/写真/現場写真.jpg', raw: Buffer.from('x'), method: 0 }, { name: '打合せ簿.docx', raw: Buffer.from('y'), method: 0 }]);
    expect(ZipReader.listEntries(ab(z)).map(e => e.name)).toEqual(['PHOTO/写真/現場写真.jpg', '打合せ簿.docx']);
  });
});

describe('C-03 納品 ZIP: 大きすぎる 1 件は飛ばして、後ろを開く', () => {
  test('大きさの記録が 1 GB を超える中身の後ろの INDEX_C.XML も開く', async () => {
    const z = mkzip([
      { name: 'POINT/big.las', raw: Buffer.from('x'), method: 0, uSize: ZIP_EXPAND_BYTES + 1 },
      { name: 'INDEX_C.XML', raw: Buffer.from('<x/>') },
    ]);
    const r = await ZipDelivery.read(new File([z], 'd.zip'));
    expect(r.files.map(f => f.name)).toEqual(['INDEX_C.XML']);
    expect(r.notes.join('\n')).toContain('1 件の大きさの上限');
    expect(r.notes.join('\n')).not.toContain('壊れているか');
  });
});

describe('O-03 TIFF: 絵より極端に大きいタイルは断る', () => {
  test('1×200,000 の絵に 16384×10000 のタイル', async () => {
    const W = 1, H = 200000, tw = 16384, th = 10000, nT = Math.ceil(H / th);
    const strip = new Uint8Array([0x80, 0x00, 0x40]);
    const entries: [number, number, number, number[]][] = [
      [256, 4, 1, [W]], [257, 4, 1, [H]], [258, 3, 3, [8, 8, 8]], [259, 3, 1, [5]], [262, 3, 1, [2]], [277, 3, 1, [3]],
      [322, 4, 1, [tw]], [323, 4, 1, [th]], [324, 4, nT, []], [325, 4, nT, []],
    ];
    const n = entries.length, ifdSize = 2 + n * 12 + 4, dataOff = 8 + ifdSize + 6 + nT * 8;
    const buf = new ArrayBuffer(dataOff + strip.length), dv = new DataView(buf), u8 = new Uint8Array(buf);
    u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, 8, true); dv.setUint16(8, n, true);
    let p = 8 + ifdSize;
    entries.forEach(([tag, type, cnt, vals], i) => {
      const e = 10 + i * 12;
      dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, cnt, true);
      if (tag === 258) { dv.setUint32(e + 8, p, true); vals.forEach((v, k) => dv.setUint16(p + k * 2, v, true)); p += 6; }
      else if (tag === 324 || tag === 325) { dv.setUint32(e + 8, p, true); for (let k = 0; k < cnt; k++) dv.setUint32(p + k * 4, tag === 324 ? dataOff : strip.length, true); p += cnt * 4; }
      else if (type === 3) dv.setUint16(e + 8, vals[0], true); else dv.setUint32(e + 8, vals[0], true);
    });
    u8.set(strip, dataOff);
    const t = Date.now();
    await expect(TiffDecoder.decode(buf, 0)).rejects.toThrow(/タイルの大きさ/);
    expect(Date.now() - t).toBeLessThan(2000);   // 0.946 までは 20 秒
  });
});
