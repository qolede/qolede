// 【追加 0.9631】途中で切れたと分かったファイルは、状態の欄に「途中で切れている」を出す (ParseWarn.truncated)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { ShpReader } from '../../src/cad-engine/geo/shapefile';
import { ParseWarn } from '../../src/cad-engine/common/model';

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

/** 点の Shapefile (n 個) */
function points(n: number): Uint8Array {
  const len = 100 + n * 28, b = new ArrayBuffer(len), dv = new DataView(b);
  dv.setInt32(0, 9994, false); dv.setInt32(24, len / 2, false); dv.setInt32(28, 1000, true); dv.setInt32(32, 1, true);
  dv.setFloat64(36, 0, true); dv.setFloat64(44, 0, true); dv.setFloat64(52, n, true); dv.setFloat64(60, n, true);
  for (let i = 0; i < n; i++) {
    const o = 100 + i * 28;
    dv.setInt32(o, i + 1, false); dv.setInt32(o + 4, 10, false); dv.setInt32(o + 8, 1, true);
    dv.setFloat64(o + 12, i, true); dv.setFloat64(o + 20, i, true);
  }
  return new Uint8Array(b);
}

describe('切れたことを知らせる', () => {
  test('Shapefile: 最後の記録が切れている', () => {
    const whole = points(5);
    ParseWarn.reset();
    ShpReader.parse(ab(whole), 'a.shp');
    expect(ParseWarn.truncated).toBe(false);
    ParseWarn.reset();
    const doc = ShpReader.parse(ab(whole.subarray(0, whole.length - 6)), 'a.shp');
    expect(doc.entities().length).toBe(4);
    expect(ParseWarn.truncated).toBe(true);
    expect(ParseWarn.samples.join()).toContain('切れている');
  });
  test('DGN V7: レコードが切れている', async () => {
    const whole = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/dgn/v7-2d.dgn')));
    ParseWarn.reset();
    await DgnReader.parse(ab(whole), 'a.dgn');
    expect(ParseWarn.truncated).toBe(false);
    ParseWarn.reset();
    const doc = await DgnReader.parse(ab(whole.slice(0, whole.length - 50)), 'a.dgn');
    expect(doc.entities().length).toBeGreaterThan(5);
    expect(ParseWarn.truncated).toBe(true);
  });
  test('cut は数えて控える', () => {
    ParseWarn.reset();
    ParseWarn.cut('X', new Error('切れた'));
    expect(ParseWarn.snapshot()).toMatchObject({ count: 1, truncated: true, samples: ['X: 切れた'] });
  });
});
