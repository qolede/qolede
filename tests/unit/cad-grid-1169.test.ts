// @vitest-environment happy-dom
// 【追加 0.1169】図形の格子の索引 (CadGrid) と、区切って描く手順 (_frameGen)。描いた結果は 0.1168 までと同じであること
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-kernel';
import { CadGrid } from '../../src/app/formats/cad/cad-grid';

const ascii = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];

function rnd(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

function fakeCanvas(log: string[]) {
  const ctx: any = new Proxy({}, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : (...a: any[]) => { log.push(k + ':' + a.map(v => typeof v === 'number' ? v.toFixed(3) : String(v)).join(',')); return undefined; })),
    set: (t: any, k: string, v: any) => { t[k] = v; log.push('=' + k + ':' + (Array.isArray(v) ? v.join(',') : String(v))); return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}

async function bigDoc() {
  const r = rnd(7), ents: string[] = [];
  for (let i = 0; i < 6000; i++) {
    const x = Math.round(r() * 10000), y = Math.round(r() * 8000), L = 'L' + (i % 4);
    if (i % 50 === 0) ents.push('0', 'TEXT', '8', L, '10', String(x), '20', String(y), '40', '20', '1', 'T' + i);
    else if (i % 7 === 0) ents.push('0', 'CIRCLE', '8', L, '10', String(x), '20', String(y), '40', String(5 + (i % 40)));
    else if (i % 300 === 0) ents.push('0', 'LINE', '8', L, '6', 'DASHED', '10', '0', '20', String(y), '11', '10000', '21', String(y));   // 画面をまたぐ長い線
    else {
      // 破線のつながった折れ線 (図形 2 つで続く)
      ents.push('0', 'LINE', '8', L, '6', 'DASHED', '10', String(x), '20', String(y), '11', String(x + 30), '21', String(y + 10));
    }
  }
  const tables = sec('TABLES', ['0', 'TABLE', '2', 'LTYPE', '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', '', '72', '65', '73', '2', '40', '10', '49', '6', '49', '-4', '0', 'ENDTAB',
    '0', 'TABLE', '2', 'LAYER', ...[0, 1, 2, 3].flatMap(k => ['0', 'LAYER', '2', 'L' + k, '70', '0', '62', String(k + 1), '6', 'CONTINUOUS']), '0', 'ENDTAB']);
  return DxfReader.parse(ascii([...tables, ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n')), 'a.dxf');
}

describe('格子の索引 (0.1169)', () => {
  test('矩形にかかる図形は、全部と比べたときと同じ (順も同じ)', () => {
    const r = rnd(3), boxes = Array.from({ length: 5000 }, (_, i) => {
      if (i % 97 === 0) return null;
      const x = r() * 1000, y = r() * 1000, w = i % 211 === 0 ? 900 : r() * 20, h = r() * 20;
      return { minX: x, minY: y, maxX: x + w, maxY: y + h };
    });
    const g = new CadGrid(boxes);
    for (let t = 0; t < 30; t++) {
      const x = r() * 1200 - 100, y = r() * 1200 - 100, s = r() * 400;
      const q = { minX: x, minY: y, maxX: x + s, maxY: y + s };
      const want = boxes.flatMap((b, i) => (!b || !(b.maxX < q.minX || b.minX > q.maxX || b.maxY < q.minY || b.minY > q.maxY)) ? [i] : []);
      expect(Array.from(g.query(q))).toEqual(want);
    }
  });
  test('図形の多い図面を拡大したとき、描く手順は全部を見て間引いたときと同じ', async () => {
    const doc = await bigDoc();
    const logA: string[] = [], logB: string[] = [];
    // 【変更 0.10741】格子の索引は JS で描く図面 (定義の順の図面など) で使う。命令の束 (Rust) を止めて JS の道を確かめる
    CadDrawKernel.enabled = false;
    const a: any = new CadRenderer(fakeCanvas(logA), true), b: any = new CadRenderer(fakeCanvas(logB), true);
    a.render(doc); b.render(doc);
    b._gridFor = () => null;   // 0.1168 までのやり方
    doc.layer('L2').visible = false;
    for (const [x, y, s] of [[1000, 1000, 500], [5000, 4000, 2000], [9000, 7000, 300], [-500, -500, 800]]) {
      for (const r of [a, b]) r._cullRect = { minX: x, minY: y, maxX: x + s, maxY: y + s };
      logA.length = 0; logB.length = 0;
      a.renderEntitiesByLayer(a._byLayerCache, 1);
      b.renderEntitiesByLayer(b._byLayerCache, 1);
      expect(logA.length).toBeGreaterThan(10);
      expect(logA).toEqual(logB);
    }
    expect(a._grids).toBeTruthy();
    CadDrawKernel.enabled = true;
  });
  test('区切って描いても、1 回で描いたときと同じ手順', async () => {
    const doc = await bigDoc();
    const logA: string[] = [], logB: string[] = [];
    const a: any = new CadRenderer(fakeCanvas(logA), true), b: any = new CadRenderer(fakeCanvas(logB), true);
    a.render(doc); b.render(doc);
    logA.length = 0; logB.length = 0;
    a.draw();
    let n = 0;
    b._sliceDeadline = -1;   // いつも時間切れ (見るたびに止まる)
    const g = b._frameGen(false);
    while (!g.next().done) n++;
    b._sliceDeadline = Infinity;
    expect(n).toBeGreaterThan(5);
    expect(logB).toEqual(logA);
  });
});
