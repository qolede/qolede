// DM の消去年月: 追加形式の更新で無くなった要素は描かない (作業規程の準則 付録 7 の要素レコード)
import { describe, expect, test } from 'vitest';
import { DmReader } from '../../src/cad-engine/geo/dm';
import { ParseWarn } from '../../src/cad-engine/common/model';

const rec = (parts: [number, string][]) => { const a = new Array<string>(84).fill(' '); for (const [at, s] of parts) for (let i = 0; i < s.length; i++) a[at + i] = s[i]!; return a.join(''); };
const i7 = (v: number) => String(v).padStart(7);
function dm(erased: string): Uint8Array {
  const m = rec([[0, 'M '], [2, '08AB1234'], [30, ' 2500']]);
  const b = rec([[0, i7(0)], [7, i7(0)], [14, i7(1500)], [21, i7(2000)], [44, ' 10']]);
  const e = rec([[0, 'E2'], [2, '2101'], [20, '2'], [27, '   2'], [31, '   1'], [73, erased]]);
  const d = rec([[0, i7(100)], [7, i7(100)], [14, i7(200)], [21, i7(200)]]);
  return new TextEncoder().encode([m, b, e, d].join('\r\n') + '\r\n');
}

describe('DM の消去年月', () => {
  test('0000 と空欄は描く', () => {
    for (const s of ['0000', '    ']) expect(DmReader.read(dm(s)).ents.length).toBe(1);
  });
  test('日付があれば描かずに知らせる', () => {
    ParseWarn.reset();
    const r = DmReader.read(dm('2306'));
    expect(r.ents.length).toBe(0);
    expect(ParseWarn.samples.map(String).join()).toContain('消去年月のある要素 1 個');
  });
});
