// @vitest-environment happy-dom
// 【追加 0.10791】図面の印刷 (SVG に書く) も Rust の命令の束 (cad_draw.rs) で描く (作者の順 ②)。
// 0.10744 までの JS (renderEntity) で書いた SVG と、命令の束で書いた SVG が 1 文字も違わないことを、
// 線の太さ (図面のまま・縮小に合わせて・すべて細線)・白黒・範囲 (全体・表示中)・回した図面で確かめる。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-kernel';
import { CadPrint, SvgPrintContext } from '../../src/app/shell/print';
import { makeDxf } from './cad-draw-make';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };

/** 画面の代わり (印刷は自前の SVG の描き場に書くので、画面には何もしない物でよい) */
function nullCanvas() {
  const ctx: any = new Proxy({}, { get: (t: any, k: string) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: 10 * String(s).length }) : () => undefined), set: (t: any, k: string, v: unknown) => { t[k] = v; return true; } });
  return { width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }), addEventListener() {}, removeEventListener() {} } as any;
}

async function svgOf(dxf: string, enabled: boolean, o: Record<string, unknown>, rot = 0) {
  CadDrawKernel.enabled = enabled;
  const r: any = new CadRenderer(nullCanvas(), false);
  r.render(await DxfReader.parse(enc(dxf), 'a.dxf'));
  r.rot = rot;
  if (o.range === 'view') { r.view.scale *= 3; r.draw(); }
  const spy = vi.spyOn(CadRenderer.prototype, 'renderEntity');
  const s = CadPrint.buildSvg(r, { paper: 'A3', orient: 'auto', range: 'all', mono: false, lw: 'asis', footer: false, ...o } as any).svg;
  const js = spy.mock.calls.length;
  spy.mockRestore();
  return { s, js };
}

// 【追加 0.10842】試験の DOM には字の幅を測る canvas が無いので、字の数で決める (両端揃え・フィットの文字は JS で測る)
vi.spyOn(SvgPrintContext.prototype, 'measureText').mockImplementation(function (this: unknown, s: string) { return { width: 7 * String(s).length } as TextMetrics; });

// 【追加 0.12201】画面の描きで使う Path2D (試験の DOM には無い。印刷の間は print.ts が自前の道に替える)
if (!(globalThis as any).Path2D) (globalThis as any).Path2D = class { moveTo() {} lineTo() {} closePath() {} rect() {} arc() {} ellipse() {} addPath() {} };

afterEach(() => { CadDrawKernel.enabled = true; });

describe('0.10791 図面の印刷も命令の束で描く', () => {
  const cases: [string, Record<string, unknown>, number][] = [
    ['図面のまま', { lw: 'asis' }, 0],
    ['縮小に合わせて・白黒', { lw: 'scaled', mono: true }, 0],
    ['すべて細線・表示中の範囲', { lw: 'thin', range: 'view' }, 0],
    ['回した図面・A4', { lw: 'asis', paper: 'A4' }, 90],
  ];
  cases.forEach(([name, o, rot], i) => {
    test(name + ': SVG が JS で書いたものと同じ', async () => {
      const dxf = makeDxf(21 + i, 800);
      const a = await svgOf(dxf, false, o, rot);
      const b = await svgOf(dxf, true, o, rot);
      expect(a.s.length).toBeGreaterThan(20000);
      if (b.s !== a.s) {
        let k = 0; while (k < a.s.length && a.s[k] === b.s[k]) k++;
        expect(b.s.slice(Math.max(0, k - 200), k + 200)).toBe(a.s.slice(Math.max(0, k - 200), k + 200));
      }
      // 線・円・円弧・折れ線・SOLID は Rust が描き、renderEntity を呼ぶのは文字・楕円・点だけ
      expect(b.js).toBeLessThan(a.js * 0.35);
    });
  });
});
