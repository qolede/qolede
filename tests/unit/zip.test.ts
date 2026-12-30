// 【追加 0.441】ZIP 書庫の読み取り (src/common/zip.ts。0.440 までは CAD の SxfZipReader の中) の試験
import { describe, expect, test } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { ZipReader } from '../../src/common/archive/zip';
import { SxfZipReader } from '../../src/cad-engine/sxf/zip';

// 小さな ZIP を組み立てる (method 0 = 無圧縮、8 = Deflate)
function makeZip(files: { name: string; data: Uint8Array; method: 0 | 8; utf8?: boolean }[]) {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), body = f.method === 8 ? new Uint8Array(deflateRawSync(f.data)) : f.data;
    const flags = f.utf8 === false ? 0 : 0x800;
    const lh = new Uint8Array(30 + name.length), dl = new DataView(lh.buffer);
    dl.setUint32(0, 0x04034b50, true); dl.setUint16(6, flags, true); dl.setUint16(8, f.method, true);
    dl.setUint32(18, body.length, true); dl.setUint32(22, f.data.length, true); dl.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length), dc = new DataView(ch.buffer);
    dc.setUint32(0, 0x02014b50, true); dc.setUint16(8, flags, true); dc.setUint16(10, f.method, true);
    dc.setUint32(20, body.length, true); dc.setUint32(24, f.data.length, true); dc.setUint16(28, name.length, true);
    dc.setUint32(42, off, true); ch.set(name, 46);
    locals.push(lh, body); centrals.push(ch); off += lh.length + body.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22), de = new DataView(eocd.buffer);
  de.setUint32(0, 0x06054b50, true); de.setUint16(8, files.length, true); de.setUint16(10, files.length, true);
  de.setUint32(12, cdSize, true); de.setUint32(16, off, true);
  const all = [...locals, ...centrals, eocd], out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out.buffer;
}
const text = (s: string) => new TextEncoder().encode(s);
const big = text('ISO-10303-21;\nHEADER;\n' + 'x'.repeat(5000));

describe('ZipReader', () => {
  const zip = makeZip([{ name: 'word/document.xml', data: text('<w:document/>'), method: 0 }, { name: '図面/a.sfc', data: big, method: 8 }]);
  test('中央ディレクトリの一覧 (名前・方式・大きさ)', () => {
    const es = ZipReader.listEntries(zip);
    expect(es.map(e => [e.name, e.method, e.uSize, e.encrypted])).toEqual([['word/document.xml', 0, 13, false], ['図面/a.sfc', 8, big.length, false]]);
  });
  test('無圧縮と Deflate を取り出す。want を渡すと先頭だけ', async () => {
    const es = ZipReader.listEntries(zip);
    expect(new TextDecoder().decode(await ZipReader.extract(zip, es[0]))).toBe('<w:document/>');
    expect(await ZipReader.extract(zip, es[1])).toEqual(big);
    expect((await ZipReader.extract(zip, es[1], 100)).length).toBe(100);
  });
  test('終端レコードが無い・途中で切れた書庫は、理由を出して断る', async () => {
    expect(() => ZipReader.listEntries(new Uint8Array(100).buffer)).toThrow('終端レコードがありません');
    const es = ZipReader.listEntries(zip);
    await expect(ZipReader.extract(zip, { ...es[1], cSize: 1e9 })).rejects.toThrow('途中で切れているか');
    await expect(ZipReader.extract(zip, { ...es[1], encrypted: true })).rejects.toThrow('暗号化');
  });
  test('SxfZipReader の listEntries・extract は ZipReader と同じ結果 (渡す口)', async () => {
    const es = SxfZipReader.listEntries(zip);
    expect(es).toEqual(ZipReader.listEntries(zip));
    expect(await SxfZipReader.extract(zip, es[1])).toEqual(big);
    expect(SxfZipReader.pickEntry(es)!.name).toBe('図面/a.sfc');
  });
});
