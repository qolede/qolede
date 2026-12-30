// 【追加 0.1090】R2013 以降の DWG のデータの保管庫 (AcDb:AcDsPrototype_1b) から立体の形 (SAB) を取り出す (cad-engine/dwg-acds.ts) の試験。
// 区画は手で組み立てる。見本があれば (QD_ACIS_SAMPLES = acad-ts の samples の置き場)、R2013・R2018 の DWG の立体 3 つの辺が
// R2000 の DXF と同じに出るかを比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readAcDsSolids } from '../../src/cad-engine/dwg/acds';
import { DwgReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';

const SAB = (tag: string) => Uint8Array.from([...'ACIS BinaryFile'].map(c => c.charCodeAt(0)).concat([...tag].map(c => c.charCodeAt(0))));

/** 段 0 = 段の表、段 1 = データの表、段 2 = データ、段 3 = 大きな塊のページ */
function acds() {
  const u = new Uint8Array(1024), dv = new DataView(u.buffer);
  const put32 = (p: number, v: number) => dv.setUint32(p, v, true);
  const put64 = (p: number, v: number) => dv.setBigUint64(p, BigInt(v), true);
  const segHead = (p: number, idx: number, size: number, objAlign = 0) => { u.set([0xd5, 0xd5, 0x73, 0x65, 0x67, 0x69, 0x64, 0x78], p); put32(p + 8, idx); put32(p + 16, size); put32(p + 36, objAlign); };
  const S0 = 64, S1 = 160, S2 = 256, S3 = 640;
  put32(24, S0); put32(32, 4); put32(36, 0); put32(40, 1);
  segHead(S0, 0, 96);
  [S0, S1, S2, S3].forEach((o, i) => { put64(S0 + 48 + i * 12, o); put32(S0 + 56 + i * 12, 64); });
  // データの表: 3 件 (形・形でない・大きな塊)
  segHead(S1, 1, 96); put32(S1 + 48, 3);
  [[2, 0, 1], [2, 24, 1], [2, 48, 1]].forEach(([s, l, k], i) => { put32(S1 + 56 + i * 12, s); put32(S1 + 60 + i * 12, l); put32(S1 + 64 + i * 12, k); });
  // データの段: 記録の頭 3 つ、データは段の始まり + 8 × 16
  segHead(S2, 2, 384, 8);
  const rec = (l: number, handle: number, off: number) => { put64(S2 + 48 + l + 8, handle); put32(S2 + 48 + l + 16, off); };
  rec(0, 0xd65, 0); rec(24, 0xd66, 32); rec(48, 0xd67, 64);
  const D = S2 + 128;
  const a = SAB('A'); put32(D, a.length); u.set(a, D + 4);
  put32(D + 32, 4); u.set([1, 2, 3, 4], D + 36);
  // 大きな塊: 1 ページ
  const b = SAB('BIG'); put32(D + 64, 0xbb106bb1); put64(D + 68, b.length); put32(D + 76, 1); put32(D + 100, 3);
  segHead(S3, 3, 128); put64(S3 + 48 + 24, b.length); u.set(b, S3 + 48 + 32);
  return u;
}

describe('R2013 以降の立体の形 (0.1090)', () => {
  test('データの表から、形 (SAB) だけをハンドルで引けるようにする。大きな塊はページをつなぐ', () => {
    const m = readAcDsSolids(acds());
    expect([...m.keys()].sort()).toEqual([0xd65n, 0xd67n]);
    expect(new TextDecoder().decode(m.get(0xd65n)!)).toBe('ACIS BinaryFileA');
    expect(new TextDecoder().decode(m.get(0xd67n)!)).toBe('ACIS BinaryFileBIG');
  });
  test('短すぎる区画は空の表、壊れた記録は飛ばし、段の番号の誤りは RangeError', () => {
    expect(readAcDsSolids(new Uint8Array(10)).size).toBe(0);
    const u = acds(); new DataView(u.buffer).setUint32(S2off() + 48 + 16, 0xfffff, true);
    expect(readAcDsSolids(u).size).toBe(1);
    const v = acds(); new DataView(v.buffer).setUint32(40, 99, true);
    expect(() => readAcDsSolids(v)).toThrow(RangeError);
  });

  const dir = process.env.QD_ACIS_SAMPLES;
  test.skipIf(!dir)('見本: R2013・R2018 の DWG の立体 3 つの辺が、ほかの版と同じ', async () => {
    for (const f of ['sample_AC1027.dwg', 'sample_AC1032.dwg']) {
      const b = fs.readFileSync(path.join(dir!, f));
      ParseWarn.reset();
      const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), f);
      const got: Record<string, string> = {};
      for (const h of ['D65', 'D69', 'D6A']) {
        const g = doc.entities().filter((e: any) => String(e.properties().handle).toUpperCase() === h);
        const xs = g.flatMap((e: any) => [e.start().x, e.end().x]), ys = g.flatMap((e: any) => [e.start().y, e.end().y]);
        got[h] = g.length + ' ' + [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => v.toFixed(3)).join(' ');
      }
      expect(got, f).toEqual({ D65: '12 15.277 -223.350 20.277 -218.350', D69: '7 21.772 -223.791 28.199 -217.009', D6A: '15 29.668 -222.100 33.704 -218.115' });
      expect(ParseWarn.solids, f).toBe(0);
    }
  }, 120000);
});
function S2off() { return 256; }
