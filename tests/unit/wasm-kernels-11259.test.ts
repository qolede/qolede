// @vitest-environment happy-dom
// 【追加 0.11259】ボーリング柱状図の SVG (rust/kernels/src/boring_svg.rs) を、0.11258 までの TypeScript (tests/unit/ref/boring-svg-11259-ts.ts) と、
// 乱数の柱状図 (地層・色調・相対密度・観察記事・N 値・試料・孔内水位・岩盤の欄・削孔角度・全角半角の長い文字) で、属性の並びまで同じかを比べる
import { describe, expect, test } from 'vitest';
import * as N from '../../src/app/formats/geotech/boring-draw';
import * as R from './ref/boring-svg-11259-ts';

let seed = Number(process.env.KERNELS_SEED || 20261228);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const T = Number(process.env.KERNELS_FUZZ || 400);
const KINDS = ['fill', 'org', 'gravel', 'sand', 'silt', 'clay', 'rock', 'other'];
const WORDS = ['砂', 'N=12', 'ＡＢＣ', 'ｱｲｳ', '褐灰色 & <暗>', '"引用"', 'a b  c', '', '  先頭空白', '長い観察記事です。'.repeat(1 + ri(6)), '改行\nあり', '𠮷野家', 'x'.repeat(60)];
const ws = () => pick(WORDS);
const bands = (total: number) => Array.from({ length: ri(8) }, () => { const t = r() * total; return { top: t, bottom: t + r() * 5, text: ws() }; });
const depth = (total: number) => pick([0, 1, 0.5, total, r() * total, 1.234, -0.8, -r() * 3]);

function model(): R.BoringModel {
  const total = pick([0, 0.4, 5, 12.5, r() * 40, 100]);
  return {
    head: [], total, elev: r() < 0.7 ? pick([0, 12.345, -3.5, r() * 100]) : null,
    layers: Array.from({ length: ri(8) }, () => { const t = r() * total; return { top: t, bottom: t + r() * 6, text: ws(), extra: undefined, sym: pick(['', 'Bs', 'As1', '埋土', 'ＡＢ']), kind: pick(KINDS) }; }),
    colors: bands(total), notes: bands(total), dens: bands(total),
    spt: Array.from({ length: ri(10) }, () => ({ depth: r() * total, hits: ri(60), pen: pick([10, 30]), plot: pick([0, 5, 12.5, 50, 80, r() * 70]), label: pick(['5', '50/3', '12', '']) })),
    samples: Array.from({ length: ri(5) }, () => { const t = r() * total; return { top: t, bottom: t + r() * 1.5, no: pick(['T1', 'P-2', '']) }; }),
    water: Array.from({ length: ri(5) }, () => ({ date: pick(['', '2024-05-01', '令和6年']), depth: r() < 0.2 ? null : depth(total), memo: '' })),
    rock: Array.from({ length: ri(4) }, () => ({ label: pick(['コア採取率', 'RQD', '岩級', 'コア採取率']), bar: r() < 0.5, bands: Array.from({ length: ri(5) }, () => { const t = r() * total; return { top: t, bottom: t + r() * 3, text: pick(['80', '120', '-5', 'abc', '45.5%', 'B級', '0']) }; }) })),
    cosA: r() < 0.3 ? pick([0.5, Math.cos(0.3), 0]) : undefined,
  };
}
const ser = (e: Element) => new XMLSerializer().serializeToString(e);

describe('ボーリング柱状図の SVG (0.11259)', () => {
  test('乱数の柱状図で前の TypeScript と同じ SVG', () => {
    let shown = 0;
    for (let i = 0; i < T; i++) {
      const m = model(), ppm = pick([4, 12, 24, 60, 120, 240, 33.3]);
      if (m.total > 30 && ppm > 100) continue;   // 目盛りの数が多すぎる組み合わせは省く
      const a = ser(N.buildSvg(m as N.BoringModel, ppm)), b = ser(R.buildSvg(m, ppm));
      expect(a).toBe(b);
      expect(a.length).toBeGreaterThan(1500);
      if (a.includes('GL+')) shown++;
    }
    expect(shown).toBeGreaterThan(0);
  });
});
