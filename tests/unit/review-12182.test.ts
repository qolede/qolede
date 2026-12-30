// @vitest-environment happy-dom
// 【追加 0.12182】速さと安定のレビュー 3 巡目の 2 セット目 (図面)。開くときに 1 回だけ描くこと、GPU の道でも文字を区切って描くこと
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadGl } from '../../src/app/formats/cad/cad-gl';
import { DrawEngine } from '../../src/app/base/view-prefs';

// GPU の代わり (描く区間だけを控える)
const gpu = vi.hoisted(() => ({ draws: [] as number[][], ended: 0 }));
vi.mock('../../src/app/formats/cad/cad-gpu', async (importOriginal) => ({
  ...(await importOriginal<object>()),   // 模様の表の大きさ (MAX_DASH・DASH_ROW) は本物を使う
  webgpuFail: () => {},
  webgpuBackend: () => ({ kind: 'webgpu', gen: () => 1, canvas: () => document.createElement('canvas'), makeScene: () => ({}), freeScene() {}, setColors() {}, begin() {}, draw(_h: unknown, a: number, b: number) { gpu.draws.push([a, b]); }, end() { gpu.ended++; } }),
}));

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const dxf = (n: number) => {
  const L = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'A', '10', '0', '20', '0', '11', '100', '21', '100'];
  for (let i = 0; i < n; i++) L.push('0', 'TEXT', '8', 'A', '10', String(i % 100), '20', String(i / 100), '40', '1', '1', 'N' + i);
  return [...L, '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
};
/** 何でも受ける canvas の代わり。fillText の数を控える */
function fakeCanvas(log: string[]) {
  const state: Record<string | symbol, unknown> = {};
  const c: any = document.createElement('canvas');
  Object.defineProperty(c, 'clientWidth', { value: 800 }); Object.defineProperty(c, 'clientHeight', { value: 600 });
  const ctx = new Proxy(state, { get: (t, k) => k === 'canvas' ? c : k === 'fillText' ? (s: string) => { log.push(s); } : k === 'measureText' ? () => ({ width: 10 }) : k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
  c.getContext = () => ctx;
  return c;
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); gpu.draws.length = 0; gpu.ended = 0; });

describe('S2-1 開くときは、覆う部品がそろってから 1 回だけ描く (drawAfter)', () => {
  test('f の中の draw・描き直しの予約は描かず、次のタスクで合わせ直して 1 回描く', async () => {
    vi.useFakeTimers();
    const doc: any = await DxfReader.parse(enc(dxf(3)), 'a.dxf');
    const r: any = new CadRenderer(fakeCanvas([]), false);
    const frames = vi.spyOn(r, '_frameGen');
    let ins = { top: 0, bottom: 0 };
    vi.spyOn(r, '_fitInsets').mockImplementation(() => ins);
    r.drawAfter(() => { r.render(doc); r._queueDraw(); });
    ins = { top: 0, bottom: 60 };   // 参照図面のボタンが、同じタスクの後の方で出た
    expect(frames).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(50);
    expect(frames).toHaveBeenCalledTimes(1);
    expect(r._lastIns).toEqual(ins);
    const got = { ...r.view };
    r.fitToScreen(r.fitMode);
    expect(got).toEqual(r.view);   // 初めから今の高さで合わせたのと同じ位置
  });
  test('f が投げたら描く手を止めたままにしない。先に別のファイルへ移ったら描かない', async () => {
    vi.useFakeTimers();
    const doc: any = await DxfReader.parse(enc(dxf(3)), 'a.dxf');
    const r: any = new CadRenderer(fakeCanvas([]), false);
    expect(() => r.drawAfter(() => { throw new Error('x'); })).toThrow('x');
    expect(r._hold).toBe(false);
    const frames = vi.spyOn(r, '_frameGen');
    r.drawAfter(() => r.render(doc));
    r.destroy();
    vi.advanceTimersByTime(50);
    expect(frames).not.toHaveBeenCalled();
  });
});

describe('S2-2 GPU の道でも、上に重ねる文字を区切って描く', () => {
  test('持ち時間を使い切ると区切り、続けて描いた文字の並びは 1 回で描いたものと同じ', async () => {
    const was = DrawEngine.current; DrawEngine.current = 'webgpu';
    try {
      const doc: any = await DxfReader.parse(enc(dxf(3000)), 'a.dxf');
      const log: string[] = [];
      const r: any = new CadRenderer(fakeCanvas(log), false);
      r.render(doc);
      expect(CadGl.used).toBe('webgpu');
      const once = log.splice(0);
      expect(once.length).toBe(3000);
      r._sliceDeadline = -1;   // いつも使い切った扱い
      const g = r._renderGen(r._byLayerCache, 1);
      let cuts = 0;
      while (!g.next().done) { cuts++; expect(log.length).toBeLessThan(3000); }
      r._sliceDeadline = Infinity;
      expect(cuts).toBeGreaterThan(3);
      expect(log).toEqual(once);
      expect(gpu.ended).toBe(2);   // GPU の絵は区切りの前に 1 回だけ
    } finally { DrawEngine.current = was; }
  });
});
