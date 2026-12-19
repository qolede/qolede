// @vitest-environment happy-dom
// 【追加 0.10741】図面の 1 コマを Rust の命令の束で描く (cad-draw-kernel.ts・rust/kernels/src/cad_draw.rs) と、
// 0.10900 までの JS (_renderGen・renderEntity) と canvas への命令の並びが同じことを確かめる。
// canvas の代わりに、呼んだ関数と引数・設定した値を全部記録する物を渡し、2 つの描き方の記録を比べる。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CadColor, CadWipeout, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-kernel';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };

/** 記録する canvas。lineDashOffset は本物と同じく有限の値だけ受け付ける */
function recCanvas(log: string[]) {
  const st: Record<string, unknown> = { lineDashOffset: 0, lineWidth: 1, strokeStyle: '#000', fillStyle: '#000', globalAlpha: 1, font: '10px sans-serif' };
  const ctx: any = new Proxy(st, {
    get: (t: any, k: string) => {
      if (k in t) return t[k];
      if (k === 'measureText') return (s: string) => { log.push('measureText ' + s); return { width: 10 * String(s).length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }; };
      if (k === 'getLineDash') return () => [];
      if (k === 'createPattern' || k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {}, setTransform() {} });
      if (k === 'getImageData' || k === 'createImageData') return (_a: number, _b: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w * h)), width: w, height: h });
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      return (...a: unknown[]) => { log.push(k + ' ' + a.map(v => typeof v === 'number' ? String(v) : JSON.stringify(v)).join(' ')); };
    },
    set: (t: any, k: string, v: any) => {
      log.push('=' + k + ' ' + (typeof v === 'number' ? String(v) : JSON.stringify(v)));
      if (k === 'lineDashOffset' && !Number.isFinite(v)) return true;
      t[k] = v; return true;
    },
  });
  return { width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }), addEventListener() {}, removeEventListener() {} } as any;
}

/** 乱数 (種から決まる) */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** 試しの DXF: 破線の線種・線の太さ・レイヤの色、つながった破線の線と円弧、ふくらみのある折れ線、SOLID、文字・楕円 (JS で描く図形) */
function makeDxf(seed: number, n: number): string {
  const R = rng(seed);
  const o: string[] = [];
  const g = (c: number, v: string | number) => { o.push(String(c), String(v)); };
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1015'); g(9, '$LWDISPLAY'); g(290, 1); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE');
  g(0, 'LTYPE'); g(2, 'DASHED'); g(70, 0); g(3, '__ __'); g(72, 65); g(73, 2); g(40, 0.75); g(49, 0.5); g(49, -0.25);
  g(0, 'LTYPE'); g(2, 'DOT'); g(70, 0); g(3, '. .'); g(72, 65); g(73, 2); g(40, 0.25); g(49, 0); g(49, -0.25);
  g(0, 'LTYPE'); g(2, 'CENTER'); g(70, 0); g(3, '_ . _'); g(72, 65); g(73, 4); g(40, 2); g(49, 1.25); g(49, -0.25); g(49, 0.25); g(49, -0.25);
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER');
  const layers = [['0', 7, 'CONTINUOUS', 25], ['A', 1, 'DASHED', 50], ['B', 3, 'CONTINUOUS', 35], ['C', 5, 'CENTER', 18], ['HID', 2, 'DOT', 13]];
  for (const [nm, col, lt, lw] of layers) { g(0, 'LAYER'); g(2, nm); g(70, 0); g(62, nm === 'HID' ? -2 : col); g(6, lt); g(370, lw); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const lay = () => layers[Math.floor(R() * layers.length)][0];
  const lts = ['BYLAYER', 'BYLAYER', 'DASHED', 'DOT', 'CENTER', 'CONTINUOUS', ''];
  const common = () => {
    g(8, lay());
    const lt = lts[Math.floor(R() * lts.length)]; if (lt) g(6, lt);
    if (R() < 0.3) g(62, 1 + Math.floor(R() * 7));
    if (R() < 0.3) g(370, [0, 13, 25, 50, 100, 211, -1, -3][Math.floor(R() * 8)]);
    if (R() < 0.2) g(48, [0.5, 2, 10][Math.floor(R() * 3)]);
    if (R() < 0.1) g(440, 0x02000000 + Math.floor(R() * 255));
  };
  const P = () => (R() * 2000 - 1000).toFixed(3);
  for (let i = 0; i < n; i++) {
    const t = R();
    if (t < 0.25) {   // つながった線 (破線の位相が続く)
      const len = 2 + Math.floor(R() * 6);
      let x = R() * 2000 - 1000, y = R() * 2000 - 1000;
      const lt = R() < 0.5 ? 'DASHED' : 'BYLAYER', ln = lay();
      for (let j = 0; j < len; j++) {
        const nx = x + (R() * 40 - 20), ny = y + (R() * 40 - 20);
        g(0, 'LINE'); g(8, ln); g(6, lt); g(10, x); g(20, y); g(11, nx); g(21, ny);
        x = nx; y = ny;
      }
    } else if (t < 0.35) { g(0, 'LINE'); common(); g(10, P()); g(20, P()); g(11, P()); g(21, P()); }
    else if (t < 0.45) { g(0, 'CIRCLE'); common(); g(10, P()); g(20, P()); g(40, (R() * 100).toFixed(3)); }
    else if (t < 0.6) {
      g(0, 'ARC'); common(); g(10, P()); g(20, P()); g(40, (R() * 100).toFixed(3)); g(50, (R() * 720 - 360).toFixed(2)); g(51, (R() * 720 - 360).toFixed(2));
      if (R() < 0.2) { g(210, 0); g(220, 0); g(230, -1); }
    } else if (t < 0.75) {
      g(0, 'LWPOLYLINE'); common();
      const m = 2 + Math.floor(R() * 12), closed = R() < 0.4;
      g(90, m); g(70, (closed ? 1 : 0) | (R() < 0.5 ? 128 : 0));
      let x = R() * 2000 - 1000, y = R() * 2000 - 1000;
      const tiny = R() < 0.3;
      for (let j = 0; j < m; j++) {
        g(10, x.toFixed(4)); g(20, y.toFixed(4));
        if (R() < 0.3) g(42, (R() * 4 - 2).toFixed(3));
        const step = tiny ? 0.05 : 60;
        x += R() * step - step / 2; y += R() * step - step / 2;
      }
    } else if (t < 0.82) {
      g(0, 'SOLID'); common();
      g(10, P()); g(20, P()); g(11, P()); g(21, P()); g(12, P()); g(22, P()); if (R() < 0.7) { g(13, P()); g(23, P()); }
    } else if (t < 0.9) { g(0, 'TEXT'); common(); g(10, P()); g(20, P()); g(40, (1 + R() * 20).toFixed(2)); g(1, 'T' + i); }
    else if (t < 0.95) { g(0, 'ELLIPSE'); common(); g(10, P()); g(20, P()); g(11, (R() * 50).toFixed(2)); g(21, (R() * 50).toFixed(2)); g(40, (0.1 + R() * 0.9).toFixed(3)); g(41, 0); g(42, 6.283185307179586); }
    else { g(0, 'POINT'); common(); g(10, P()); g(20, P()); }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return o.join('\n') + '\n';
}

async function record(dxf: string, opt: { thumb?: boolean; enabled: boolean; views?: { scale: number; tx: number; ty: number }[]; wipe?: boolean }) {
  CadDrawKernel.enabled = opt.enabled;
  const log: string[] = [];
  const r: any = new CadRenderer(recCanvas(log), !!opt.thumb);
  const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
  if (opt.wipe) {
    // WIPEOUT (DXF の読みを通さずに入れる): 枠あり・枠なし・頂点が 2 つ (描かない)
    const mk = (pts: number[][], frame: boolean) => { return new CadWipeout(pts.map(p => new Point2D(p[0], p[1])), frame, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER)); };
    doc.entities().push(mk([[0, 0], [300, 0], [300, 200], [0, 200]], true), mk([[-500, -500], [-100, -480], [-300, -100]], false), mk([[0, 0], [1, 1]], true));
  }
  const spy = vi.spyOn(r, 'renderEntity');
  r.render(doc);
  // WIPEOUT のある DXF は定義の順に描く (この段では JS)。WIPEOUT を Rust で描く所を試すため、並びを外して描き直す
  if (opt.wipe) { r._seqOf = new WeakMap(); spy.mockClear(); log.push('--- no seq'); r.draw(); }
  for (const v of opt.views ?? []) { r.view.scale = v.scale; r.view.tx = v.tx; r.view.ty = v.ty; log.push('--- view'); r.draw(); }
  return { log, js: spy.mock.calls.length };
}

afterEach(() => { CadDrawKernel.enabled = true; });

describe('0.10741 図面を Rust の命令の束で描く', () => {
  const views = [{ scale: 0.3, tx: 600, ty: 400 }, { scale: 4, tx: 100, ty: -50 }, { scale: 40, tx: -8000, ty: 9000 }, { scale: 0.002, tx: 600, ty: 400 }];
  for (const seed of [1, 2, 3, 4, 5]) {
    test('乱数の図面 ' + seed + ': canvas への命令の並びが JS と同じ (全体・拡大・画面の外)', async () => {
      const dxf = makeDxf(seed, 600);
      const a = await record(dxf, { enabled: false, views, wipe: seed === 1 });
      const b = await record(dxf, { enabled: true, views, wipe: seed === 1 });
      expect(a.log.length).toBeGreaterThan(5000);
      expect(b.log.length).toBe(a.log.length);
      for (let i = 0; i < a.log.length; i++) if (a.log[i] !== b.log[i]) expect(b.log.slice(Math.max(0, i - 8), i + 4)).toEqual(a.log.slice(Math.max(0, i - 8), i + 4));
      // 線・円・円弧・折れ線・SOLID は Rust が描き、renderEntity を呼ぶのは文字・楕円・点だけ
      expect(b.js).toBeLessThan(a.js * 0.35);
      if (seed === 1) expect(b.log.filter(l => l === 'fill ').length).toBeGreaterThan(0);
    });
  }
  test('縮小画像も同じ (線の太さは 1)', async () => {
    const dxf = makeDxf(7, 400);
    const a = await record(dxf, { enabled: false, thumb: true });
    const b = await record(dxf, { enabled: true, thumb: true });
    expect(b.log).toEqual(a.log);
    expect(b.js).toBeLessThan(a.js);
  });
  test('図形が多く格子の索引で描く図面も同じ', async () => {
    const dxf = makeDxf(11, 9000);
    const v = [{ scale: 3, tx: 200, ty: 300 }, { scale: 12, tx: -3000, ty: 2500 }];
    const a = await record(dxf, { enabled: false, views: v });
    const b = await record(dxf, { enabled: true, views: v });
    expect(b.log.length).toBe(a.log.length);
    for (let i = 0; i < a.log.length; i++) if (a.log[i] !== b.log[i]) expect(b.log.slice(Math.max(0, i - 8), i + 4)).toEqual(a.log.slice(Math.max(0, i - 8), i + 4));
  });
  test('レイヤを隠す・色を変える・テーマを変えると描き直しに出る', async () => {
    const dxf = makeDxf(13, 300);
    const run = async (enabled: boolean) => {
      CadDrawKernel.enabled = enabled;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
      r.render(doc);
      doc.layer('A').visible = false; log.push('--- hide A'); r.draw();
      doc.layer('B').color = doc.layer('C').color; log.push('--- color B'); r.draw();
      r.theme = r.theme === 'dark' ? 'light' : 'dark'; log.push('--- theme'); r.draw();
      return log;
    };
    const a = await run(false), b = await run(true);
    expect(b).toEqual(a);
  });
});
