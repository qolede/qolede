// @vitest-environment happy-dom
// 【追加 0.3981】59 回目のコード全体レビュー (速さ 1/2: IFC の形状・長い文書の縮小画像) で直した所の試験
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IfcModel, IfcScanner } from '../../src/app/formats/ifc/ifc-read';
import type { IfcBatch, IfcElem } from '../../src/app/formats/ifc/ifc-geom';
import { ifcGeomParts, type IfcGeomMsg, readIfcGeometry, readIfcGeometryOffMain } from '../../src/app/formats/ifc/ifc-geom-run';
import { IfcView } from '../../src/app/formats/ifc/ifc-view';
import { OfficeThumb } from '../../src/app/shell/thumbnails';
import { OfficeCore } from '../../src/office-core/index';
import { IFC_YIELD_BYTES } from '../../src/common/limits';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const model = () => { const s = new IfcScanner(); s.feed(IFC_GEOM_TEXT); return new IfcModel(s); };
const bytes = new TextEncoder().encode(IFC_GEOM_TEXT);
// web-ifc の接続部は Node を見つけると起動を断る (tests/unit/ifc-geom.test.ts と同じ)
beforeEach(() => { vi.stubGlobal('process', undefined); vi.stubGlobal('window', globalThis); });
afterAll(() => vi.unstubAllGlobals());

const collect = () => {
  const batches: IfcBatch[] = [], elems: IfcElem[] = [];
  return { batches, elems, sink: { alive: () => true, batch: (b: IfcBatch) => batches.push(b), element: (e: IfcElem) => elems.push(e), progress: () => {} } };
};

describe('R1 IFC の形状を Worker で取り出す (ifc-geom-run・ifc-geom-worker)', () => {
  test('Worker の中の処理: 物は描く分より先に渡り、終わりが最後。結果は本体で回したときと同じ', async () => {
    const main = collect();
    const res0 = await readIfcGeometry(bytes, model().products(), false, main.sink);
    const posted: IfcGeomMsg[] = [];
    vi.stubGlobal('postMessage', (m: IfcGeomMsg) => { posted.push(m); });
    await import('../../src/app/formats/ifc/ifc-geom-worker');
    const parts = await ifcGeomParts();
    await (self.onmessage as (e: MessageEvent) => Promise<void>)({ data: { parts: { ...parts, wasm: parts.wasm.slice() }, file: new Blob([bytes]), ids: model().products(), hasAlignment: false, reserve: true } } as MessageEvent);
    expect(posted.at(-1)!.kind).toBe('done');
    const seen = new Set<number>(), elems: IfcElem[] = [];
    let tris = 0;
    for (const m of posted) {
      if (m.kind === 'error') throw new Error(m.message);
      for (const e of m.elems) { seen.add(e.ord); elems.push(e); }
      if (m.kind === 'batch') {
        const f = new Float32Array(m.batch.data);
        for (let v = 0; v < m.batch.nV; v++) expect(seen.has(f[v * 8 + 7])).toBe(true);   // 描く頂点の物は渡し済み
        tris += m.batch.idx.length / 3;
      }
    }
    const done = posted.at(-1) as Extract<IfcGeomMsg, { kind: 'done' }>;
    expect(elems).toEqual(main.elems);
    expect(tris).toBe(res0!.tris);
    expect({ ...done.res, reserve: null }).toEqual({ ...res0, reserve: null });
  });
  test('Worker を使えない所では本体で取り出す (同じ結果)', async () => {
    vi.stubGlobal('Worker', undefined);
    const a = collect(), b = collect();
    const r1 = await readIfcGeometryOffMain(new Blob([bytes]), model().products(), false, a.sink);
    const r2 = await readIfcGeometry(bytes, model().products(), false, b.sink);
    expect(a.elems).toEqual(b.elems);
    expect(r1!.tris).toBe(r2!.tris);
    expect(r1!.empty).toEqual(r2!.empty);
  });
  test('読み止めていれば null (Worker を起こさない)', async () => {
    const W = vi.fn();
    vi.stubGlobal('Worker', W);
    const r = await readIfcGeometryOffMain(new Blob([bytes]), [20], false, { ...collect().sink, alive: () => false });
    expect(r).toBeNull();
    expect(W).not.toHaveBeenCalled();
  });
});

describe('R2 形を取り出す相手は、木を出した処理の後で拾う (ifc-view の startGeom)', () => {
  afterEach(() => { IfcView.model = null; IfcView.file = null; IfcView.glInfo = null; });
  test('呼んだ処理の中では products を呼ばず、手を離した後に呼ぶ', async () => {
    const products = vi.fn(() => [] as number[]);
    IfcView.model = { products } as unknown as IfcModel;
    IfcView.file = new File(['x'], 'a.ifc');
    IfcView.glInfo = document.createElement('div');
    const p = IfcView.startGeom();
    expect(products).not.toHaveBeenCalled();
    await p;
    expect(products).toHaveBeenCalledTimes(1);
    expect(IfcView.glInfo!.textContent).toBe('形状を持つ物がありません');
  });
  test('手を離している間に別のファイルに移ったら拾わない', async () => {
    const products = vi.fn(() => [] as number[]);
    IfcView.model = { products } as unknown as IfcModel;
    IfcView.file = new File(['x'], 'a.ifc');
    IfcView.glInfo = document.createElement('div');
    const p = IfcView.startGeom();
    IfcView.seq++;
    await p;
    expect(products).not.toHaveBeenCalled();
  });
  test('流し読みで手を離す間隔は 4 MB', () => {
    expect(IFC_YIELD_BYTES).toBe(4 * 1024 * 1024);
  });
});

describe('R3 改ページの無い長い文書の縮小画像は、1 ページ目を A4 の比で切る高さまで描いたら止める', () => {
  afterEach(() => vi.restoreAllMocks());
  const fake = (vertical: boolean) => {
    let made = 0;
    const doc = {
      kind: 'word', format: 'rtf', destroy() {},
      async render(host: HTMLElement, o: { stale: () => boolean }) {
        const pg = document.createElement('section');
        pg.className = 'ofd-page' + (vertical ? ' ofd-vert' : '');
        host.appendChild(pg);
        Object.defineProperty(pg, 'offsetWidth', { get: () => 794 });
        Object.defineProperty(pg, 'offsetHeight', { get: () => Math.max(1123, made * 20) });   // 段落 1 つで 20 px
        for (let i = 0; i < 5000; i++) {
          if (o.stale()) return;
          pg.appendChild(document.createElement('p'));
          made++;
        }
      },
    };
    vi.spyOn(OfficeCore, 'open').mockResolvedValue(doc as never);
    vi.spyOn(OfficeThumb, 'snapshot').mockResolvedValue('ok' as never);
    return () => made;
  };
  test('横書きは A4 の高さ (794 × 297 / 210 + 余り) を超えたところで止める', async () => {
    const made = fake(false);
    expect(await OfficeThumb.builtin(new File(['x'], 'a.rtf'), new ArrayBuffer(1), 256, () => false)).toBe('ok');
    const limit = 794 * 297 / 210 + OfficeThumb.TALL_SLACK;
    expect(made() * 20).toBeGreaterThan(limit);
    expect(made() * 20).toBeLessThan(limit + 20 * 21);   // 20 段落ごとに測る
  });
  test('縦書きの用紙は高さで止めない (横に伸びるので)', async () => {
    const made = fake(true);
    await OfficeThumb.builtin(new File(['x'], 'a.rtf'), new ArrayBuffer(1), 256, () => false);
    expect(made()).toBe(5000);
  });
});
