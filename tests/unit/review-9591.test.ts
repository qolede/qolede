// 【追加 0.9591】壊れた・後ろが欠けた DWF 6 の包みも、W2D を展開できた所まで読む (common/zip の extractPrefix・salvageEntries の withPartial)
import { deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { ZipReader } from '../../src/common/archive/zip';

function crc32(u8: Uint8Array) {
  let c = ~0;
  for (const b of u8) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
/** 1 件だけの Deflate の ZIP (central: false なら目次・終端なし) */
function zip1(name: string, data: Uint8Array, central = true) {
  const comp = deflateRawSync(data, { level: 9 });
  const nm = new TextEncoder().encode(name);
  const lh = new DataView(new ArrayBuffer(30));
  lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 8, true);
  lh.setUint32(14, crc32(data), true); lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true);
  const parts: Uint8Array[] = [new Uint8Array(lh.buffer), nm, comp];
  if (central) {
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(10, 8, true);
    cd.setUint32(16, crc32(data), true); cd.setUint32(20, comp.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, nm.length, true);
    const cdOff = 30 + nm.length + comp.length;
    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true); eo.setUint16(8, 1, true); eo.setUint16(10, 1, true); eo.setUint32(12, 46 + nm.length, true); eo.setUint32(16, cdOff, true);
    parts.push(new Uint8Array(cd.buffer), nm, new Uint8Array(eo.buffer));
  }
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return { zip: out, compAt: 30 + nm.length, compLen: comp.length };
}
const W2D = (() => {
  let s = '(W2D V06.00)';
  let x = 12345;
  for (let i = 0; i < 4000; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += `(Line ${x % 9973},${(x >> 8) % 7919} ${(x >> 4) % 6007},${(x >> 12) % 5003})`; }
  return new TextEncoder().encode(s + '(EndOfDWF)');
})();
const pack = (z: Uint8Array) => { const h = new TextEncoder().encode('(DWF V06.00)'); const u = new Uint8Array(h.length + z.length); u.set(h); u.set(z, h.length); return u.buffer; };
const count = (doc: any) => doc.paperLayouts().reduce((a: number, l: any) => a + l.entities().length, 0);

describe('0.9591 壊れた DWF の W2D', () => {
  test('壊れていない包みは今までどおり全部読み、知らせなし', async () => {
    ParseWarn.reset();
    const doc = await DwfReader.parse(pack(zip1('a.w2d', W2D).zip));
    expect(count(doc)).toBe(4000);
    expect(ParseWarn.samples).toEqual([]);
  });
  test('後ろが欠けた包み (目次なし・中身が途中で切れた) は読めた所までの図形を出し、知らせる', async () => {
    const { zip, compAt, compLen } = zip1('a.w2d', W2D, false);
    ParseWarn.reset();
    const doc = await DwfReader.parse(pack(zip.subarray(0, compAt + Math.floor(compLen * 0.6))));
    const n = count(doc);
    expect(n).toBeGreaterThan(1000);
    expect(n).toBeLessThan(4000);
    expect(ParseWarn.samples.join()).toContain('欠けている');
  });
  test('圧縮の途中が壊れた包みは、展開できた所までの図形を出し、知らせる', async () => {
    const { zip, compAt, compLen } = zip1('a.w2d', W2D);
    const bad = zip.slice();
    bad.fill(0xff, compAt + Math.floor(compLen * 0.7), compAt + Math.floor(compLen * 0.7) + 64);
    ParseWarn.reset();
    const doc = await DwfReader.parse(pack(bad));
    expect(count(doc)).toBeGreaterThan(1000);
    expect(ParseWarn.samples.join()).toContain('壊れている');
  });
  test('salvageEntries は withPartial のときだけ切れた最後の 1 件を入れる', () => {
    const { zip, compAt, compLen } = zip1('a.w2d', W2D, false);
    const cut = zip.slice(0, compAt + (compLen >> 1)).buffer;
    expect(ZipReader.salvageEntries(cut).length).toBe(0);
    const l = ZipReader.salvageEntries(cut, true);
    expect(l.length).toBe(1);
    expect(l[0].partial).toBe(true);
  });
  test('extractPrefix は切れた中身の頭を元のとおりに返す', async () => {
    const { zip, compAt, compLen } = zip1('a.w2d', W2D, false);
    const cut = zip.slice(0, compAt + (compLen >> 1)).buffer;
    const [e] = ZipReader.salvageEntries(cut, true);
    const got = await ZipReader.extractPrefix(cut, e, 1 << 20);
    expect(got.length).toBeGreaterThan(1000);
    expect(Buffer.from(got).equals(Buffer.from(W2D.subarray(0, got.length)))).toBe(true);
    expect((await ZipReader.extractPrefix(cut, e, 100)).length).toBe(100);
  });
});

import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
describe('0.9591 DWG の図形の区画の壊れたページ', () => {
  const map = (name: string) => {
    const m = new Uint8Array(20 + 96 + 16);
    const dv = new DataView(m.buffer);
    dv.setInt32(0, 1, true);
    dv.setBigUint64(20, 256n, true); dv.setInt32(28, 1, true); dv.setInt32(32, 256, true); dv.setInt32(40, 2, true);
    m.set(new TextEncoder().encode(name), 52);
    dv.setInt32(116, 7, true); dv.setInt32(120, 0, true); dv.setBigUint64(124, 0n, true);
    return m;
  };
  const data = new Uint8Array(64);
  test('AcDbObjects のページが展開できなければ 0 で埋めて知らせる', () => {
    ParseWarn.reset();
    const out = DwgHelpers.readR2004DataSections(data, map('AcDb:AcDbObjects'), [{ id: 7, addr: 0 }], ['AcDb:AcDbObjects']);
    expect(out.get('AcDb:AcDbObjects')?.length).toBe(256);
    expect(out.get('AcDb:AcDbObjects')?.every(v => v === 0)).toBe(true);
    expect(ParseWarn.samples.join()).toContain('図形の区画のページ');
  });
  test('ほかの区画 (見出しなど) は今までどおり断る', () => {
    expect(() => DwgHelpers.readR2004DataSections(data, map('AcDb:Header'), [{ id: 7, addr: 0 }], ['AcDb:Header'])).toThrow();
  });
});
