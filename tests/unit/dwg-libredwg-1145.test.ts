// 【追加 0.1145】LibreDWG 0.15 のセキュリティの直しと突き合わせた直しの試験 (0.1145〜0.1149)。壊れた・細工した入力で止まらない・落ちないこと
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { Dwg2004Parser } from '../../src/cad-engine/dwg-2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg-2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg-2010';
import { FormatError } from '../../src/common/errors';

describe('0.1145 オブジェクトの大きさ (MS) は 3 語まで', () => {
  const u = (...v: number[]) => new Uint8Array(v);
  test('1 語・2 語・3 語を読む (3 語目は 2^30 の桁)', () => {
    expect(DwgHelpers.objectSize(u(0x34, 0x12), 0)).toEqual([0x1234, 2]);
    expect(DwgHelpers.objectSize(u(0xff, 0xff, 0x01, 0x00), 0)).toEqual([0x7fff + 0x8000, 4]);
    expect(DwgHelpers.objectSize(u(0, 0x80, 0, 0x80, 3, 0), 0)).toEqual([3 * 2 ** 30, 6]);
  });
  test('3 語目にも続きの印があれば壊れている', () => {
    expect(() => DwgHelpers.objectSize(u(0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0), 0)).toThrow(FormatError);
  });
  test('区画の外は形式の誤り', () => {
    expect(() => DwgHelpers.objectSize(u(0x34), 0)).toThrow(FormatError);
    expect(() => DwgHelpers.objectSize(u(0x34, 0x12), 2)).toThrow(FormatError);
    expect(() => DwgHelpers.objectSize(u(0xff, 0xff), 0)).toThrow(FormatError);
  });
  // 0xFF だけの区画を 2 万のハンドルが指す細工。0.1144 までは 1 つごとに区画の終わりまで読み (2 万 × 50 万語)、何十秒も止まった
  for (const [name, P] of [['R2004', Dwg2004Parser], ['R2007', Dwg2007Parser], ['R2010', Dwg2010Parser]] as const) {
    test(name + ': 全部のハンドルを開いてもすぐ終わる', () => {
      const p = new (P as any)(new ArrayBuffer(16));
      p.objectsData = new Uint8Array(1 << 20).fill(0xff);
      p.classMap = new Map();
      for (let i = 0; i < 20000; i++) p.objectMap.set(BigInt(i + 1), i * 2);
      const t0 = performance.now();
      p.scanObjectTypes();
      expect(performance.now() - t0).toBeLessThan(3000);
      expect(p.blockCtrl).toBe(0n);
    });
  }
});
