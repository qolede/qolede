// 【追加 0.14291】MS 系の日本語の書体を太さ 400 だけの書体として登録する (ms-faces.ts)
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

test('端末にある書体だけを、同じ名前・太さ 400 で 1 度だけ登録する', async () => {
  const added: { family: string; source: string; weight?: string }[] = [];
  let made = 0;
  vi.stubGlobal('FontFace', class {
    constructor(public family: string, public source: string, d: { weight?: string }) { made++; this.weight = d.weight; }
    weight?: string;
    load() { return this.source.includes('PGothic') ? Promise.resolve(this) : Promise.reject(new Error('無い')); }
  });
  vi.stubGlobal('document', { fonts: { add: (f: { family: string; source: string; weight?: string }) => added.push(f) } });
  const { registerMsFaces } = await import('../../src/app/formats/office/ms-faces');
  await Promise.all([registerMsFaces(), registerMsFaces()]);
  const first = made;
  await registerMsFaces();
  expect(made).toBe(first);
  expect(added.map((f) => f.family)).toEqual(expect.arrayContaining(['MS PGothic', 'ＭＳ Ｐゴシック', 'MS-PGothic']));
  expect(added.every((f) => f.source.includes('PGothic') && f.weight === '400')).toBe(true);
  expect(added.some((f) => f.family === 'MS Gothic')).toBe(false);
});
