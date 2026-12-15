// @vitest-environment happy-dom
// 【追加 0.4781】81 回目のコード全体レビュー (誤り・安定 1/2) の試験。
// R2 大きな図面の縮小画像 (CadBigThumb) の回しは 1 つだけ。1 枚を作り終えて次までの間に呼ばれても、2 枚を同時に読まない
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const parse = vi.fn();
vi.mock('../../src/app/formats/cad/cad-worker-pool', async (orig) => {
  const m: any = await orig();
  return { ...m, parseCadInWorker: (...a: any[]) => parse(...a) };
});

import { CadBigThumb, ThumbSideLane } from '../../src/app/shell/thumbnails';
import { cadParseSlots } from '../../src/app/formats/cad/cad-worker-pool';
import { AppState } from '../../src/app/base/app-state';

const MB = 1024 * 1024;
const big = (mb: number, name: string) => { const f = new File([new Uint8Array(1)], name); Object.defineProperty(f, 'size', { value: mb * MB }); return f; };
const tile = () => { const c = document.createElement('canvas'); document.body.appendChild(c); return c as any; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

beforeEach(() => {
  parse.mockReset();
  AppState.thumbQueue = [];
  AppState.isThumbProcessing = false;
  AppState.isThumbPaused = false;
  ThumbSideLane.queue = [];
  ThumbSideLane.running = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  CadBigThumb.queue = [];
  CadBigThumb.running = null;
  CadBigThumb._pumping = false;
  CadBigThumb.made.clear();
  cadParseSlots.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('R2 CadBigThumb.pump の回しは 1 つだけ', () => {
  test('作っている間・次までの間に何度呼ばれても、同時に読むのは 1 枚で、全部の図面を 1 回ずつ読む', async () => {
    let active = 0, most = 0;
    parse.mockImplementation(async () => { active++; most = Math.max(most, active); await sleep(15); active--; throw new Error('読めない'); });
    const files = [big(66, 'a.dcz'), big(70, 'b.dcz'), big(80, 'c.dcz')];
    for (const f of files) CadBigThumb.push(f, tile(), 300, () => false);
    for (let i = 0; i < 60 && (CadBigThumb.waiting() || active); i++) { void CadBigThumb.pump(); await sleep(3); }
    await sleep(40);
    expect(most).toBe(1);
    expect(parse.mock.calls.map(c => c[0].name)).toEqual(['a.dcz', 'b.dcz', 'c.dcz']);
    expect(CadBigThumb.waiting()).toBe(0);
    expect(CadBigThumb._pumping).toBe(false);
  });
  test('ほかの列が動いていて休んだ後も、また回せる', async () => {
    parse.mockImplementation(async () => { throw new Error('読めない'); });
    ThumbSideLane.running = true;
    CadBigThumb.push(big(66, 'a.dcz'), tile(), 300, () => false);
    await sleep(20);
    expect(parse).not.toHaveBeenCalled();
    expect(CadBigThumb._pumping).toBe(false);
    ThumbSideLane.running = false;
    await CadBigThumb.pump();
    expect(parse).toHaveBeenCalledTimes(1);
  });
});
