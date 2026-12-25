// @vitest-environment happy-dom
// 【追加 0.16356】写真の信憑性を調べている間、ツールバーの並べ直し (fit) が毎コマ走らない (速さのレビュー 4 巡目 セット 9)。
//   ・状態表示の信憑性の欄は、同じ値を書き直さない (hidden は同じ値でも見張りに届く)
//   ・状態表示の字が続けて変わっても、fit は TOOLBAR_STATUS_FIT_MS ごとに 1 回にまとめる。ツールバーの中の変化は今までどおり次のコマ
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TouchUi } from '../../src/app/shell/touch-ui';
import { TreeAuth } from '../../src/app/delivery/tree-auth';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { TOOLBAR_STATUS_FIT_MS } from '../../src/common/limits';

const tick = () => new Promise(r => setTimeout(r, 0));   // MutationObserver の知らせを届ける

describe('状態表示の信憑性の欄', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; TreeAuth.idsOf = new Map(); TreeAuth._sumFrame = 0; });
  test('数が変わらない間は、hidden・字・説明を書き直さない (見張りに何も届かない)', async () => {
    document.body.innerHTML = '<div id="statusbar"><span id="sb-auth" hidden></span></div>';
    const el = document.getElementById('sb-auth')!;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length; });
    const a = new File(['a'], 'a.jpg'), b = new File(['b'], 'b.jpg');
    TreeAuth.idsOf = new Map([[a, ['1']], [b, ['2']]]) as typeof TreeAuth.idsOf;
    let seen = 0;
    const mo = new MutationObserver(r => { seen += r.length; });
    mo.observe(document.getElementById('statusbar')!, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });   // shell/touch-ui の見張りと同じ
    const run = async () => { TreeAuth.updateSummary(); frames.splice(0).forEach(cb => cb(0)); await tick(); };
    // まだ 1 枚も調べていない: 隠したまま、何も書かない
    await run(); await run(); await run();
    expect(el.hidden).toBe(true);
    expect(seen).toBe(0);
    // 1 枚調べた: 出して字を書く
    PhotoAuth.cache.set(a, { status: 'ok' } as never);
    await run();
    expect(el.hidden).toBe(false);
    expect(el.textContent).toContain('調べた 1 / 2 枚');
    const after = seen;
    expect(after).toBeGreaterThan(0);
    // 同じ数のままなら、もう書かない
    await run(); await run();
    expect(seen).toBe(after);
    // 数が変われば書く
    PhotoAuth.cache.set(b, { status: 'ng' } as never);
    await run();
    expect(seen).toBeGreaterThan(after);
    expect(el.textContent).toContain('NG 1');
    mo.disconnect();
    PhotoAuth.cache.delete(a); PhotoAuth.cache.delete(b);
  });
});

describe('状態表示の変化とツールバーの並べ直し', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ''; });
  test('状態表示の字が続けて変わっても fit は間を置いて 1 回。ツールバーの中の変化は次のコマ', async () => {
    document.body.innerHTML = '<div id="content-pane"><div id="toolbar"><div class="g"><button id="tb-a">A</button></div>'
      + '<div class="g"><button id="tb-more" hidden>…</button><div id="more-pop"><button id="m-a">A</button></div></div></div></div>'
      + '<div id="statusbar"><span id="sb-x">0</span></div><button id="search-reset"></button><button id="search-show-results"></button><button id="search-prev"></button><button id="search-next"></button>'
      + '<button id="tb-search-clear"></button><div id="file-tree"></div>';
    const tb = document.getElementById('toolbar')!;
    Object.defineProperty(tb, 'clientWidth', { configurable: true, get: () => 800 });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length; });
    const saved = TouchUi.refreshMore, mark = TouchUi.markFoldedGroups;
    TouchUi.refreshMore = () => 0;
    let fits = 0;
    TouchUi.markFoldedGroups = () => { fits++; };
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    try {
      TouchUi.initPhase2();
      for (let round = 0; round < 5 && frames.length; round++) { frames.splice(0).forEach(cb => cb(0)); await tick(); }
      await sleep(TOOLBAR_STATUS_FIT_MS + 50);
      frames.splice(0).forEach(cb => cb(0)); await tick();
      expect(frames.length).toBe(0);
      const base = fits;
      // 状態表示の字を 20 回続けて変える (コマごとに変わる様子)
      const x = document.getElementById('sb-x')!;
      for (let i = 1; i <= 20; i++) { x.textContent = String(i); await tick(); frames.splice(0).forEach(cb => cb(0)); }
      expect(fits).toBe(base);            // まだ並べ直していない
      await sleep(TOOLBAR_STATUS_FIT_MS + 50);
      expect(frames.length).toBe(1);      // 間を置いて 1 回だけ予約
      frames.splice(0).forEach(cb => cb(0)); await tick();
      expect(fits).toBeGreaterThan(base);
      const once = fits;
      await sleep(TOOLBAR_STATUS_FIT_MS + 50);
      expect(frames.length).toBe(0);      // fit 自身の変化では回り続けない
      expect(fits).toBe(once);
      // ツールバーの中のボタンを隠したら、今までどおりすぐ次のコマ
      document.getElementById('tb-a')!.hidden = true;
      await tick();
      expect(frames.length).toBe(1);
    } finally { TouchUi.refreshMore = saved; TouchUi.markFoldedGroups = mark; }
  });
});
