// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { ThumbHold } from '../../src/app/base/thumb-hold';
import { ThumbSideLane, processThumbQueue } from '../../src/app/shell/thumbnails';
import { FullText } from '../../src/app/delivery/fulltext-search';

const tick = () => new Promise(r => setTimeout(r, 30));
const task = () => ({ canvas: document.createElement('canvas'), fileData: { type: 'office', name: 'a.docx' }, px: 100, gen: -1 }) as any;   // 一覧から外れた予約 (取り出されれば捨てられる)
afterEach(async () => { ThumbHold.set(false); await tick(); AppState.thumbQueue = []; ThumbSideLane.queue = []; AppState.isThumbPaused = true; });

describe('0.12161 本文で探す間は縮小画像づくりを休む', () => {
  it('休む間は予約を取り出さず、終わると自分で続きを片付ける', async () => {
    AppState.isThumbPaused = false;
    ThumbHold.set(true);
    AppState.thumbQueue = [task(), task()];
    ThumbSideLane.push(task());
    void processThumbQueue();
    await tick();
    expect(AppState.thumbQueue.length).toBe(2);
    expect(ThumbSideLane.queue.length).toBe(1);
    ThumbHold.set(false);
    await tick();
    expect(AppState.thumbQueue.length).toBe(0);
    expect(ThumbSideLane.queue.length).toBe(0);
  });
  it('成果品の切り替え (isThumbPaused) と重なったら、検索が終わっても動かさない', async () => {
    ThumbHold.set(true);
    AppState.thumbQueue = [task()];
    ThumbHold.set(false);
    AppState.isThumbPaused = true;
    await tick();
    expect(AppState.thumbQueue.length).toBe(1);
  });
  it('検索が例外で抜けても、中止しても、休みは解ける', async () => {
    document.body.innerHTML = '<button id="fts-go"></button>';
    const keep = FullText.search;
    try {
      FullText.search = async () => { FullText.setRunning(true); throw new Error('x'); };
      await expect(FullText.run()).rejects.toThrow('x');
      expect([FullText.running, ThumbHold.on]).toEqual([false, false]);
      let end = () => {};
      FullText.search = async () => { FullText.setRunning(true); await new Promise<void>(r => { end = r; }); };
      const p = FullText.run();
      expect(ThumbHold.on).toBe(true);
      await FullText.run();   // 中止
      expect([FullText.running, ThumbHold.on]).toEqual([false, false]);
      end(); await p;
    } finally { FullText.search = keep; }
  });
  it('TIFF の縮小画像も休み、開いた TIFF は待たせない', () => {
    expect(readFileSync('src/app/formats/image/tiff-queue.ts', 'utf8')).toMatch(/if \(primary < 0 && ThumbHold\.on\) break;/);
  });
});
