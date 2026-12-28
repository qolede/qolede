// @vitest-environment happy-dom
// 【追加 0.13051】DynaCAD の面と塗りの印刷を、画面の印刷の操作と同じ道 (Worker から本体へ渡して作り直す → 描く → 印刷の SVG) で確かめる。
// 作り直すときに塗りの印が落ちて、白黒の印刷で真っ黒に刷っていた
import { describe, expect, test, vi } from 'vitest';
import { CadColor, CadDocument, CadHatch, CadHeader, CadLayer, EntityProperties, Point2D, TransferPack } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadPrint, SvgPrintContext } from '../../src/app/shell/print';

vi.spyOn(SvgPrintContext.prototype, 'measureText').mockImplementation(function (this: unknown, s: string) { return { width: 7 * String(s).length } as TextMetrics; });
if (!(globalThis as any).Path2D) (globalThis as any).Path2D = class { moveTo() {} lineTo() {} closePath() {} rect() {} arc() {} ellipse() {} addPath() {} };

function nullCanvas() {
  const ctx: any = new Proxy({}, { get: (t: any, k: string) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: 10 * String(s).length }) : () => undefined), set: (t: any, k: string, v: unknown) => { t[k] = v; return true; } });
  return { width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }), addEventListener() {}, removeEventListener() {} } as any;
}

describe('DynaCAD の面と塗りの印刷 (本体へ渡した後)', () => {
  test.each([false, true])('詰めて渡す: %s', pack => {
    const p = EntityProperties.of('r1', '0', CadColor.fromHex('#000000'), '', EntityProperties.LW_BY_LAYER);
    const h = new CadHatch([[new Point2D(0, 0), new Point2D(100, 0), new Point2D(100, 100)]], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p);
    h.opaque = true; h.printTint = 1; h.printColor = '#c80000';
    const doc = new CadDocument(new CadHeader({}), { '0': new CadLayer('0', CadColor.byIndex(7), true, true, '', -1) }, {}, [h], [], {});
    (doc as any)._dcz = { background: '#ffffff' };
    if (pack) TransferPack.apply(doc);
    const got = rehydrateCadDocument(structuredClone(doc, pack ? { transfer: TransferPack.transferList(doc) } : undefined));
    const r: any = new CadRenderer(nullCanvas(), false);
    r.render(got);
    for (const mono of [true, false]) {
      const svg = CadPrint.buildSvg(r, { paper: 'A3', orient: 'auto', range: 'all', mono, lw: 'asis', footer: false } as any).svg;
      expect([...svg.matchAll(/<path fill="[^"]*"[^>]*?fill-opacity="([^"]*)"/g)].map(m => m[1])).toEqual(mono ? ['0.23'] : []);   // カラーは画面と同じ濃さ (不透明)
      expect(svg).toContain(mono ? '<path fill="#000000"' : '<path fill="#c80000"');
    }
  });
});
