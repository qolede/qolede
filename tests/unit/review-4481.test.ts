// @vitest-environment happy-dom
// 【追加 0.4481】70 回目のコード全体レビュー (誤り・安定 2/2)。R1 図面に入っている縮小画像の覚えに、大きな画素は入れない
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CadEarlyThumb } from '../../src/app/shell/thumbnails';
import * as CT from '../../src/cad-engine/common/thumb';

afterEach(() => { CadEarlyThumb._read.clear(); vi.restoreAllMocks(); });
const named = (n: string) => Object.assign(new Blob([new Uint8Array(4)]), { name: n });
const rgba = (w: number, h: number) => ({ width: w, height: h, rgba: new Uint8ClampedArray(w * h * 4) });

describe('R1 CadEarlyThumb.read の覚え', () => {
  test('小さな画素は覚える (2 回目は同じ Promise)', async () => {
    vi.spyOn(CT, 'readEmbeddedCadThumb').mockResolvedValue(rgba(100, 50));
    const f = named('a.dwg');
    const p = CadEarlyThumb.read(f);
    await p;
    expect(CadEarlyThumb.read(f)).toBe(p);
  });
  test('KEEP_BYTES を超える画素は覚えない (読み終えたら捨てる)', async () => {
    vi.spyOn(CT, 'readEmbeddedCadThumb').mockResolvedValue(rgba(1100, 1000));
    const f = named('b.dwg');
    const p = CadEarlyThumb.read(f);
    expect((await p)!.width).toBe(1100);
    await Promise.resolve();
    expect(CadEarlyThumb._read.has(f)).toBe(false);
    expect(CadEarlyThumb.read(f)).not.toBe(p);
  });
});
