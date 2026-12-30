// 【追加 0.5661】誤り・安定のレビュー 2 回目の試験。R13〜R2000 の DWG で、図形の鎖 (最初・最後と図形ごとの「次」) が途中で切れたとき、
// 最後の図形から「前」でたどって残りを読む (0.5651 までは切れた所で止まり、後ろの図形が黙って消えた)
import { beforeEach, expect, test } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { ParseWarn } from '../../src/cad-engine/common/model';

/** ハンドル 1〜n の図形が順につながった鎖。next・prev を差し替えて壊す */
function chain(n: number, next: (h: bigint) => bigint, prev: (h: bigint) => bigint) {
  const p = new (class extends BaseDwgParser {
    override _prevOf(h: bigint) { return prev(h); }
  })();
  p.objectMap = new Map(Array.from({ length: n }, (_, i) => [BigInt(i + 1), i * 100]));
  const seen: bigint[] = [];
  const visit = (h: bigint) => { seen.push(h); p._next = next(h); };
  return { p, seen, visit };
}
const ok = (h: bigint) => h + 1n, back = (h: bigint) => h - 1n;
beforeEach(() => ParseWarn.reset());

test('壊れていない鎖は最初から最後まで 1 度ずつ読み、記録に何も出さない', () => {
  const { p, seen, visit } = chain(10, ok, back);
  p.walkChain(1n, 10n, visit);
  expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => BigInt(i + 1)));
  expect(ParseWarn.count).toBe(0);
});

test('4 番の図形の「次」が読めない (0) とき、5〜10 番を後ろからたどって前から順に読む', () => {
  const { p, seen, visit } = chain(10, h => (h === 4n ? 0n : h + 1n), back);
  p.walkChain(1n, 10n, visit);
  expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => BigInt(i + 1)));
  expect(ParseWarn.count).toBe(1);
  expect(ParseWarn.samples[0]).toContain('後ろから 6 個');
});

test('「次」が図面に無いハンドルを指すときも同じ', () => {
  const { p, seen, visit } = chain(10, h => (h === 4n ? 999n : h + 1n), back);
  p.walkChain(1n, 10n, visit);
  expect(seen).toHaveLength(10);
});

test('「次」が読んだ図形に戻る (輪) ときも、残りを後ろから読む', () => {
  const { p, seen, visit } = chain(10, h => (h === 6n ? 2n : h + 1n), back);
  p.walkChain(1n, 10n, visit);
  expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => BigInt(i + 1)));
});

test('前と後ろの両方で切れたら、読めた所だけ (間の図形は落ちる)。同じ図形は 2 度読まない', () => {
  const { p, seen, visit } = chain(10, h => (h === 3n ? 0n : h + 1n), h => (h === 8n ? 0n : h - 1n));
  p.walkChain(1n, 10n, visit);
  expect(seen).toEqual([1n, 2n, 3n, 8n, 9n, 10n]);
  expect(ParseWarn.count).toBe(1);
});

test('最後の図形が図面に無ければ、切れたことだけ記録に出す', () => {
  const { p, seen, visit } = chain(10, h => (h === 3n ? 0n : h + 1n), back);
  p.walkChain(1n, 77n, visit);
  expect(seen).toEqual([1n, 2n, 3n]);
  expect(ParseWarn.count).toBe(1);
  expect(ParseWarn.samples[0]).toContain('後ろの図形は読めない');
});

test('_prevOf は図形を作らず「前」だけを返し、読めなければ 0', () => {
  const p = new (class extends BaseDwgParser {})();
  p.objectMap = new Map([[5n, 0]]);
  p._openEntity = () => { throw new Error('壊れている'); };
  expect(p._prevOf(5n)).toBe(0n);
});
