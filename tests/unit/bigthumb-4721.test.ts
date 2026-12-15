// @vitest-environment happy-dom
// 【追加 0.4721】50 MB を超える図面の一覧の縮小画像 (CadBigThumb)。作者の知らせ「（８）河川概要図.dcz (66 MB) が中の縮小画像のまま置き換わらない」
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const parse = vi.fn();
vi.mock('../../src/app/formats/cad/cad-worker-pool', async (orig) => {
  const m: any = await orig();
  return { ...m, parseCadInWorker: (...a: any[]) => parse(...a) };
});

import { CadBigThumb, ThumbSideLane } from '../../src/app/shell/thumbnails';
import { cadParseSlots } from '../../src/app/formats/cad/cad-worker-pool';
import { AppState } from '../../src/app/base/app-state';
import * as L from '../../src/common/limits';

const MB = 1024 * 1024;
const big = (mb: number, name = 'river.dcz') => { const f = new File([new Uint8Array(1)], name); Object.defineProperty(f, 'size', { value: mb * MB }); return f; };
const setMem = (gb: number | undefined) => {
  if (gb === undefined) delete (navigator as any).deviceMemory;
  else Object.defineProperty(navigator, 'deviceMemory', { value: gb, configurable: true });
};
const tile = () => { const c = document.createElement('canvas'); document.body.appendChild(c); return c as any; };
const flush = () => new Promise(r => setTimeout(r, 30));

beforeEach(() => {
  parse.mockReset();
  AppState.thumbQueue = [];
  AppState.isThumbProcessing = false;
  AppState.isThumbPaused = false;
  ThumbSideLane.queue = [];
  ThumbSideLane.running = false;
});
afterEach(() => {
  CadBigThumb.queue = [];
  CadBigThumb.running = null;
  CadBigThumb._pumping = false;   // 【追加 0.4781】前の試験の読み取りが終わらないまま残した回し
  CadBigThumb.made.clear();
  cadParseSlots.clear();
  setMem(undefined);
  document.body.innerHTML = '';
});

describe('eligible', () => {
  test('50 MB を超え 1 GB までの図面 (形式によらず)', () => {
    setMem(8);
    expect(CadBigThumb.eligible(big(L.CAD_FILE_BYTES / MB))).toBe(false);   // ふだんの道で作る
    expect(CadBigThumb.eligible(big(66))).toBe(true);
    expect(CadBigThumb.eligible(big(120, 'a.dxf'))).toBe(true);
    expect(CadBigThumb.eligible(big(300, 'a.dwg'))).toBe(true);
    expect(CadBigThumb.eligible(big(L.CAD_FILE_MAX_BYTES / MB + 1))).toBe(false);
  });
  test('メモリーの少ない PC では今までどおり作らない。分からないブラウザーでは作る', () => {
    setMem(4);
    expect(CadBigThumb.eligible(big(66))).toBe(false);
    setMem(undefined);
    expect(CadBigThumb.eligible(big(66))).toBe(true);
  });
});

describe('pump: ほかを作り終えてから 1 枚ずつ', () => {
  test('本体の列に予約が残っている間・別の列が動いている間は読まない', async () => {
    parse.mockReturnValue(new Promise(() => {}));
    AppState.thumbQueue = [{} as any];
    CadBigThumb.push(big(66), tile(), 300, () => false);
    await flush();
    expect(parse).not.toHaveBeenCalled();
    AppState.thumbQueue = [];
    ThumbSideLane.running = true;
    await CadBigThumb.pump();
    expect(parse).not.toHaveBeenCalled();
    ThumbSideLane.running = false;
    void CadBigThumb.pump();
    await flush();
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0][2]).toBe(CadBigThumb.SLOT);
    expect(parse.mock.calls[0][4]).toBe(L.CAD_FILE_MAX_BYTES);   // 1 GB まで読む
    expect(CadBigThumb.waiting()).toBe(1);
  });
  test('右の表示の図面を読んでいる間は待つ', async () => {
    parse.mockReturnValue(new Promise(() => {}));
    cadParseSlots.set('preview', () => {});
    CadBigThumb.push(big(66), tile(), 300, () => false);
    await flush();
    expect(parse).not.toHaveBeenCalled();
    cadParseSlots.delete('preview');
    await new Promise(r => setTimeout(r, 600));
    expect(parse).toHaveBeenCalledTimes(1);
  });
  test('同じタイルを二重に積まない', () => {
    AppState.thumbQueue = [{} as any];
    const c = tile();
    CadBigThumb.push(big(66), c, 300, () => false);
    CadBigThumb.push(big(66), c, 400, () => false);
    expect(CadBigThumb.queue.length).toBe(1);
    expect(CadBigThumb.queue[0].px).toBe(400);
  });
  test('作っている最中の同じタイルは読み直さず、大きさだけ替える。前の一覧のタイルなら止める', async () => {
    const stop = vi.fn();
    parse.mockImplementation(() => { cadParseSlots.set(CadBigThumb.SLOT, stop); return new Promise(() => {}); });
    const f = big(66), c = tile();
    CadBigThumb.push(f, c, 300, () => false);
    await flush();
    expect(CadBigThumb.running?.canvas).toBe(c);
    CadBigThumb.push(f, c, 500, () => false);
    expect(CadBigThumb.running?.px).toBe(500);
    expect(CadBigThumb.queue.length).toBe(0);
    expect(stop).not.toHaveBeenCalled();
    c.remove();   // 一覧を作り直した
    CadBigThumb.push(f, tile(), 300, () => false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(CadBigThumb.queue.length).toBe(1);
  });
  test('dropAll: 待ちを捨て、作っている読み取りを止める', async () => {
    const stop = vi.fn();
    parse.mockImplementation(() => { cadParseSlots.set(CadBigThumb.SLOT, stop); return new Promise(() => {}); });
    CadBigThumb.push(big(66), tile(), 300, () => false);
    await flush();
    AppState.thumbQueue = [{} as any];
    CadBigThumb.queue.push({ file: big(70), canvas: tile(), px: 300, stale: () => false, runs: 0 });
    CadBigThumb.dropAll();
    expect(CadBigThumb.queue.length).toBe(0);
    expect(stop).toHaveBeenCalledTimes(1);
  });
  test('古くなった予約は捨てる', async () => {
    CadBigThumb.push(big(66), tile(), 300, () => true);
    await flush();
    expect(parse).not.toHaveBeenCalled();
    expect(CadBigThumb.queue.length).toBe(0);
  });
});

describe('右の表示に譲る・読めないとき', () => {
  test('yieldToPreview: 作っている読み取りを止め、先頭に戻してやり直す', async () => {
    let rejectIt: (e: any) => void = () => {};
    parse.mockImplementation(() => { cadParseSlots.set(CadBigThumb.SLOT, () => rejectIt(Object.assign(new Error('x'), { name: 'AbortError' }))); return new Promise((_, rj) => { rejectIt = rj; }); });
    CadBigThumb.push(big(66), tile(), 300, () => false);
    await flush();
    expect(CadBigThumb.running).not.toBeNull();
    cadParseSlots.set('preview', () => {});   // 右の表示が読み始めた
    CadBigThumb.yieldToPreview();
    await flush();
    expect(CadBigThumb.running).toBeNull();
    expect(CadBigThumb.queue.length).toBe(1);   // 後でやり直す
  });
  test('読めなかったら、中の縮小画像の無いタイルは絵の印に', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    parse.mockRejectedValue(new Error('壊れた図面'));
    const box = document.createElement('div');
    document.body.appendChild(box);
    const c = document.createElement('canvas') as any;
    box.appendChild(c);
    CadBigThumb.push(big(66), c, 300, () => false);
    await flush();
    expect(box.querySelector('.gallery-icon')?.textContent).toBe('📐');
  });
  test('中の縮小画像を出したタイルは、読めなくてもそのまま', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    parse.mockRejectedValue(new Error('壊れた図面'));
    const c = tile();
    c.__renderedPx = 300;
    CadBigThumb.push(big(66), c, 300, () => false);
    await flush();
    expect(c.isConnected).toBe(true);
  });
});

describe('作ったもの', () => {
  test('MADE_KEEP 件まで覚え、色を替えたら捨てる', () => {
    const fs = Array.from({ length: CadBigThumb.MADE_KEEP + 2 }, (_, i) => big(60 + i));
    for (const f of fs) CadBigThumb.made.set(f, { width: 1, height: 1, rgba: new Uint8ClampedArray(4) });
    // remember と同じ捨て方
    while (CadBigThumb.made.size > CadBigThumb.MADE_KEEP) CadBigThumb.made.delete(CadBigThumb.made.keys().next().value!);
    expect(CadBigThumb.made.size).toBe(CadBigThumb.MADE_KEEP);
    CadBigThumb.forgetMade();
    expect(CadBigThumb.made.size).toBe(0);
  });
  test('fromDoc: 50 MB 以下・作ってある図面では何もしない', () => {
    const small = big(10);
    CadBigThumb.fromDoc(small, {} as any);
    const f = big(66);
    CadBigThumb.made.set(f, { width: 1, height: 1, rgba: new Uint8ClampedArray(4) });
    CadBigThumb.fromDoc(f, {} as any);
    expect(CadBigThumb.made.size).toBe(1);
  });
});
