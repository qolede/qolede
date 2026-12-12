// @vitest-environment happy-dom
// 【追加 0.2561】ポリラインの破線を、線種の生成 (PLINEGEN) が無いときは頂点ごとに始め直す (AutoCAD と同じ。LibreDWG の dwgplot 6884b02 で
// 確かめた決まり)。DXF の LWPOLYLINE・POLYLINE の 70 の 128、DWG の LWPOLYLINE の 256・POLYLINE_2D の 128。
// LibreDWG の見本 2000/PlineLinetypes.dxf (GPL、リポジトリに入れない) があれば QD_PLINE_LT_SAMPLE で読む。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CadPolyline, DxfReader, TransferPack, TransferShare } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const TABLES = sec('TABLES', ['0', 'TABLE', '2', 'LTYPE', '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', '', '72', '65', '73', '2', '40', '10', '49', '6', '49', '-4', '0', 'ENDTAB']);
const lw = (flag: number, extra: string[] = []) => ['0', 'LWPOLYLINE', '8', '0', '6', 'DASHED', '90', '4', '70', String(flag), ...extra,
  '10', '0', '20', '0', '10', '100', '20', '0', '10', '100', '20', '50', '10', '0', '20', '50'];
const old = (flag: number) => ['0', 'POLYLINE', '8', '0', '6', 'DASHED', '66', '1', '70', String(flag), '10', '0', '20', '0',
  ...[[0, 0], [100, 0], [100, 50]].flatMap(([x, y]) => ['0', 'VERTEX', '8', '0', '10', String(x), '20', String(y), '70', '0']), '0', 'SEQEND'];
const dxf = (ents: string[]) => DxfReader.parse(enc([...TABLES, ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n')), 'a.dxf');

function fakeCanvas(log: string[]) {
  const ctx: any = new Proxy({}, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : (...a: any[]) => { log.push(k); return undefined; })),
    set: (t: any, k: string, v: any) => { t[k] = v; return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}
/** 描いたときの moveTo・closePath の数 */
async function strokes(ents: string[]) {
  const doc: any = await dxf(ents);
  const log: string[] = [];
  const r: any = new CadRenderer(fakeCanvas(log), true);
  r.render(doc);
  log.length = 0;
  r.draw();
  return { moves: log.filter(k => k === 'moveTo').length, close: log.filter(k => k === 'closePath').length };
}

describe('PLINEGEN (0.2561)', () => {
  test('DXF: 70 の 128 が無い 2D ポリラインに印が付き、128 と 3D ポリラインには付かない', async () => {
    const doc: any = await dxf([...lw(0), ...lw(128), ...lw(1), ...old(0), ...old(128), ...old(8)]);
    const ps = doc.entities().filter((e: any) => e instanceof CadPolyline);
    expect(ps.map((p: any) => p.segDash === true)).toEqual([true, false, true, true, false, false]);
    expect('segDash' in ps[1]).toBe(false);   // 印の無いときは持ち物を作らない (受け渡しの形が今までと同じ)
  });
  test('破線のポリラインは、印があれば辺ごとに小道を始め直す (閉じる辺も)。印が無い・実線なら 1 本の道のまま', async () => {
    expect(await strokes(lw(128))).toEqual({ moves: 1, close: 0 });
    expect(await strokes(lw(0))).toEqual({ moves: 3, close: 0 });
    expect(await strokes(lw(1))).toEqual({ moves: 4, close: 0 });
    expect(await strokes(lw(129))).toEqual({ moves: 1, close: 1 });
    const solid = lw(1).map(v => (v === 'DASHED' ? 'CONTINUOUS' : v));
    expect(await strokes(solid)).toEqual({ moves: 1, close: 1 });
  });
  test('Worker から渡しても (まとめても、まとめなくても) 印が残る', async () => {
    for (const pack of [true, false]) {
      const doc: any = await dxf([...lw(0), ...lw(128)]);
      TransferShare.apply(doc);
      if (pack) expect(TransferPack.apply(doc)).toBe(2);
      const r: any = rehydrateCadDocument(structuredClone(doc, pack ? { transfer: TransferPack.transferList(doc) } : undefined));
      expect(r.entities().map((p: any) => p.segDash === true)).toEqual([true, false]);
    }
  });
  test('ブロックの中のポリラインも、挿入した後に印が残る', async () => {
    const blocks = sec('BLOCKS', ['0', 'BLOCK', '2', 'B', '8', '0', '10', '0', '20', '0', '70', '0', ...lw(0), '0', 'ENDBLK']);
    const doc: any = await DxfReader.parse(enc([...TABLES, ...blocks, ...sec('ENTITIES', ['0', 'INSERT', '8', '0', '2', 'B', '10', '5', '20', '5']), '0', 'EOF', ''].join('\n')), 'b.dxf');
    const { DocumentPostProcessor } = await import('../../src/cad-engine/index');
    const ins = doc.entities()[0];
    const ents = DocumentPostProcessor.transformInsertEntities(ins, doc.blocks()['B'] || doc.blocks().B, doc.blocks(), 0);
    const p = (ents as any[]).find((e: any) => e instanceof CadPolyline);
    expect(p && p.segDash).toBe(true);
  });
  const sample = process.env.QD_PLINE_LT_SAMPLE;
  test.skipIf(!sample || !fs.existsSync(sample))('LibreDWG の PlineLinetypes.dxf: 70 の 128 の有無と印が合う', async () => {
    const doc: any = await DxfReader.parse(fs.readFileSync(sample!).buffer.slice(0) as ArrayBuffer, 'p.dxf');
    const ps = doc.entities().filter((e: any) => e instanceof CadPolyline);
    expect(ps.length).toBeGreaterThan(1);
    expect(ps.some((p: any) => p.segDash === true)).toBe(true);
    expect(ps.some((p: any) => p.segDash !== true)).toBe(true);
  });
});

describe('PLINEGEN の DWG (0.2561)', () => {
  // acad-ts (MIT) の samples の sample_AC10xx.dwg と同じ図面の _ascii.dxf (QD_ACADTS_SAMPLES に samples のフォルダー)
  const dir = process.env.QD_ACADTS_SAMPLES;
  test.skipIf(!dir || !fs.existsSync(dir))('DWG と DXF で、ポリラインごとの印が同じ', async () => {
    const { DwgReader } = await import('../../src/cad-engine/index');
    let n = 0;
    for (const v of ['AC1015', 'AC1018', 'AC1024', 'AC1032']) {
      const read = (f: string) => fs.readFileSync(dir + '/' + f).buffer.slice(0) as ArrayBuffer;
      const a: any = await DwgReader.parse(read('sample_' + v + '.dwg'), 'a.dwg');
      const b: any = await DxfReader.parse(read('sample_' + v + '_ascii.dxf'), 'a.dxf');
      const sd = (d: any) => d.entities().filter((e: any) => e instanceof CadPolyline).map((p: any) => p.segDash === true);
      expect(sd(a)).toEqual(sd(b));
      n += sd(a).filter(Boolean).length;
    }
    expect(n).toBeGreaterThan(0);
  });
});
