// @vitest-environment happy-dom
// 速さのレビュー 13 巡目 9 回目 (0.5501): 図面を描くときの色 (colorFacts・resolveColor) を色の物ごとに覚えて使う
import { describe, expect, test } from 'vitest';
import { CadColor } from '../../src/cad-engine/index';
import { CadRenderer, colorFacts } from '../../src/app/formats/cad/cad-renderer';

function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
const old = (e: any, l: any, theme: string) => {
  const ec = CadColor.of(e);
  const color = (ec.isByLayer() && l) ? CadColor.of(l) : ec;
  return CadRenderer.resolveDisplayColor(color.toHex(), theme);
};
describe('colorFacts', () => {
  test('乱数の色 2 万通りで、CadColor.of の isByLayer・toHex と同じ。resolveColor も前の書き方と同じ', () => {
    const r = rng(5501);
    const pool: any[] = [];
    const mk = () => {
      const k = r();
      if (k < 0.15) return Math.floor(r() * 258) - 1;
      if (k < 0.2) return null;
      if (k < 0.25) return undefined;
      if (k < 0.32) return '#' + Math.floor(r() * 0xffffff).toString(16).padStart(6, '0');
      if (k < 0.34) return 'bad';
      if (k < 0.5) return CadColor.byIndex(Math.floor(r() * 258));
      if (k < 0.55) return { x: 1 };
      return { aciIndex: r() < 0.3 ? undefined : Math.floor(r() * 260) - 2, r: Math.floor(r() * 256), g: Math.floor(r() * 256), b: Math.floor(r() * 256) };
    };
    for (let i = 0; i < 300; i++) pool.push(mk());
    for (let i = 0; i < 20000; i++) {
      const e = r() < 0.7 ? pool[Math.floor(r() * pool.length)] : mk();
      const l = r() < 0.2 ? null : pool[Math.floor(r() * pool.length)];
      if (e && typeof e === 'object' && !(e instanceof CadColor) && r() < 0.05) { e.r = Math.floor(r() * 256); e.aciIndex = Math.floor(r() * 258); }   // 覚えた後に値が変わる
      const c = CadColor.of(e);
      const f = colorFacts(e);
      expect(f.byLayer).toBe(c.isByLayer());
      expect(f.hex).toBe(c.toHex());
      const theme = r() < 0.5 ? 'black' : 'white';
      expect(CadRenderer.resolveColor(e, l, theme)).toBe(old(e, l, theme));
    }
  });
});
