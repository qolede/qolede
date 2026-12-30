// 【追加 0.11182】寸法のブロックを展開して足した文字の重なりを消す所 (post-process.ts の deduplicateDimensionTexts) の判定を
//   rust/kernels の cad_dim.rs (cad_dim_dedupe) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/post-process-ts.ts) と乱数の文字の
//   並びで、残った図形の並びが同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { DocumentPostProcessor as Ref } from './ref/post-process-ts';
import { CadColor, CadLine, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11842) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TXT = ['100', '100.5', '(100)', '（99.5）', '1,500', '1,800', '1.000', '-0', '0', '+3', '.5', '5.', '5', '-0.', '.', '1.', '2-D13', 'D13', '〃', 'abc', ' 12 ', '\u300012', '1e3', '12a', '', ',', '-', '١٢', '0x10', '99.4', '100.9', '٫'];
const NUMS = [0, 0.5, 1, 2.5, 3, -2, 10, 100, 1e6, -1e-3, NaN, Infinity];

function scene() {
  const p = EntityProperties.of('1', '0', CadColor.byIndex(1), '', 0);
  const ents: CadEntity[] = [];
  const n = rnd() % 40;
  const cluster = rnd() % 3 === 0;
  for (let i = 0; i < n; i++) {
    if (rnd() % 8 === 0) { ents.push(new CadLine(new Point2D(0, 0), new Point2D(1, 1), p)); continue; }
    const nz = rnd() % 6 === 0;   // -0 と 0 が同じ升に入るか
    const x = nz ? pick([-0, 0, -0.25, 0.25]) : cluster ? (rnd() % 21) * 0.5 : pick(NUMS) + (rnd() % 100) / 7;
    const y = nz ? pick([-0, 0, 0.5]) : cluster ? (rnd() % 21) * 0.5 : pick(NUMS) + (rnd() % 100) / 9;
    const t = new CadText(new Point2D(x, y), pick([2.5, 1, 0, -1, 0.0001, 5, 50, NaN]), pick(TXT), 0, 1, '', 0, 0, null, p);
    ents.push(t);
  }
  return { ents, from: pick([0, 1, 5, Math.floor(n / 2), n, n + 3, -1, NaN]) };
}
describe('寸法の文字の重なり (0.11182)', () => {
  test('乱数の文字で前の TypeScript と同じ図形が残る', () => {
    let diff = 0, first = '', cut = 0;
    for (let i = 0; i < N; i++) {
      const { ents, from } = scene();
      const a = ents.slice(), b = ents.slice();
      DocumentPostProcessor.deduplicateDimensionTexts(a, from);
      Ref.deduplicateDimensionTexts(b, from);
      if (b.length < ents.length) cut++;
      const A = a.map(e => ents.indexOf(e)).join(','), B = b.map(e => ents.indexOf(e)).join(',');
      if (A !== B) { diff++; if (!first) first = `#${i} from=${from}\n${A}\n${B}\n` + ents.map(e => e instanceof CadText ? `${e.effectivePosition().x},${e.effectivePosition().y},${e.height()},${JSON.stringify(e.text())}` : 'L').join(' | '); }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
    expect(cut).toBeGreaterThan(N / 10);   // 消える場合も十分に試した
  });
});
