// @vitest-environment happy-dom
// 【追加 0.853】ツリーの選択を軽くする: select はレイアウトを読まず、スクロール・選択の印・縦の線を 1 フレームに 1 回にまとめる。
// 今の動き (キー操作・見えない行を選ぶと見える所までスクロール・縦の線・ダブルクリックで開閉・検索) は変えない。
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { TreeView } from '../../src/app/shell/tree-view';
import type { TreeDataNode } from '../../src/app/shell/tree-view';

const f = (id: string): TreeDataNode => ({ id, text: id.split('/').pop()!, icon: '📄' });
const d = (id: string, children: TreeDataNode[], collapsed = false): TreeDataNode => ({ id, text: id.split('/').pop()!, icon: '📁', children, state: { collapsed } });
const files = (dir: string, n: number) => Array.from({ length: n }, (_, i) => f(dir + '/f' + String(i).padStart(3, '0') + '.jpg'));
const tree = () => [d('root', [d('root/A', files('root/A', 5)), d('root/B', files('root/B', 60), true), d('root/C', files('root/C', 3))])];

let frames: FrameRequestCallback[] = [];
const flush = () => { const q = frames; frames = []; q.forEach(cb => cb(0)); };
let reads = 0;
let scrollTop = 0;

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  document.body.innerHTML = '<div id="start-screen"></div><div id="workspace"></div><div id="toolbar"></div><div id="statusbar"></div>' +
    '<div id="zone-left"></div><div id="zone-right"></div><div id="sidebar"><div id="file-tree" tabindex="0"></div></div><input id="tb-search">';
  const el = document.getElementById('file-tree')!;
  reads = 0; scrollTop = 0;
  // レイアウトを読んだ回数を数える (高さは 110px = 5 行ぶん)
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => { reads++; return 110; } });
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => { reads++; return scrollTop; }, set: (v: number) => { scrollTop = v; } });
  AppState.files = [];
  AppState.fileIdMap = new Map();
  AppState.currentIndex = -1;
  TreeView.selectedId = null;
  TreeView.filterText = '';
  TreeView.build(tree());
  flush();
});
afterEach(() => { vi.unstubAllGlobals(); });
const row = (id: string) => document.querySelector<HTMLElement>('#tree-canvas .tree-row[data-id="' + id + '"]');
const selectedRows = () => [...document.querySelectorAll<HTMLElement>('#tree-canvas .tree-row.selected')].map(r => r.dataset.id);

describe('ツリーの選択 (0.853)', () => {
  test('select はすぐ selectedId を入れ、レイアウトを読まない。印は次のフレームで付く', () => {
    reads = 0;
    TreeView.select('root/A/f001.jpg', true);
    expect(TreeView.selectedId).toBe('root/A/f001.jpg');
    expect(reads).toBe(0);
    expect(selectedRows()).toEqual([]);
    expect(frames.length).toBe(1);
    flush();
    expect(selectedRows()).toEqual(['root/A/f001.jpg']);
  });

  test('1 フレームの間の何回もの select は、描き直し 1 回にまとまる', () => {
    const mark = vi.spyOn(TreeView, 'markGuide');
    TreeView.select('root/A/f000.jpg', true);
    TreeView.select('root/A/f001.jpg', true);
    TreeView.select('root/A/f002.jpg', true);
    expect(frames.length).toBe(1);
    flush();
    expect(mark).toHaveBeenCalledTimes(1);
    expect(selectedRows()).toEqual(['root/A/f002.jpg']);
    mark.mockRestore();
  });

  test('閉じた枝の中の行を選ぶと、祖先をすぐ開き、次のフレームで見える所までスクロールする', () => {
    TreeView.select('root/B/f040.jpg', true);
    expect(TreeView.nodeAt('root/B')!.collapsed).toBe(false);
    const vi40 = TreeView.visIndexOf('root/B/f040.jpg');
    expect(vi40).toBe(TreeView.visible.indexOf(TreeView.idIndex.get('root/B/f040.jpg')!));
    expect(scrollTop).toBe(0);
    flush();
    expect(scrollTop).toBe((vi40 + 1) * TreeView.rowH - 110);
    expect(selectedRows()).toEqual(['root/B/f040.jpg']);
    // 上の見えない行を選ぶと、その行が先頭に来る
    TreeView.select('root/A/f000.jpg', true);
    flush();
    expect(scrollTop).toBe(TreeView.visIndexOf('root/A/f000.jpg') * TreeView.rowH);
  });

  test('scroll = false ならスクロールしない', () => {
    TreeView.select('root/C/f002.jpg', false);
    flush();
    expect(scrollTop).toBe(0);
    expect(TreeView.selectedId).toBe('root/C/f002.jpg');
  });

  test('↓ を描き直しの前に続けて押しても、押した数だけ進む (0.139)', () => {
    TreeView.select('root/A/f000.jpg', true);
    const el = TreeView.rootEl!;
    for (let i = 0; i < 3; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(TreeView.selectedId).toBe('root/A/f003.jpg');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(TreeView.selectedId).toBe('root/A/f002.jpg');
    flush();
    expect(selectedRows()).toEqual(['root/A/f002.jpg']);
  });

  test('縦の線は選んだ枝だけ濃くし、同じ枝の中で選び直しても付け替えない', () => {
    TreeView.select('root/A/f001.jpg', true);
    flush();
    const inA = [...document.querySelectorAll<HTMLElement>('#tree-canvas .tree-row.g-on')].map(r => r.dataset.id);
    expect(inA).toEqual(['root/A/f000.jpg', 'root/A/f001.jpg', 'root/A/f002.jpg', 'root/A/f003.jpg', 'root/A/f004.jpg']);
    expect(row('root/A/f000.jpg')!.style.getPropertyValue('--g')).toBe('1');
    const mo = new MutationObserver(() => {});
    mo.observe(document.getElementById('tree-canvas')!, { attributes: true, subtree: true, childList: true });
    TreeView.select('root/A/f003.jpg', true);
    flush();
    const recs = mo.takeRecords();
    mo.disconnect();
    // 変わるのは前の行と新しい行の class (selected) だけ
    expect(recs.filter(r => r.type === 'childList').length).toBe(0);
    expect(new Set(recs.map(r => (r.target as HTMLElement).dataset.id))).toEqual(new Set(['root/A/f001.jpg', 'root/A/f003.jpg']));
    // 別の枝へ移ると付け替わる
    TreeView.select('root/C/f000.jpg', true);
    flush();
    expect(row('root/A/f000.jpg')!.classList.contains('g-on')).toBe(false);
    expect(row('root/A/f000.jpg')!.style.getPropertyValue('--g')).toBe('');
    expect(row('root/C/f000.jpg')!.classList.contains('g-on')).toBe(true);
  });

  test('クリックで選んでも行を作り直さず、ダブルクリックでフォルダを開閉する', () => {
    const r = row('root/C')!;
    r.querySelector('.tree-label')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    flush();
    expect(TreeView.selectedId).toBe('root/C');
    expect(row('root/C')).toBe(r);   // 同じ要素のまま (dblclick を取りこぼさない。v0.94)
    expect(r.classList.contains('selected')).toBe(true);
    row('root/C')!.querySelector('.tree-label')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(TreeView.nodeAt('root/C')!.collapsed).toBe(true);
    expect(TreeView.visIndexOf('root/C/f000.jpg')).toBe(-1);
  });

  test('検索で先頭へ戻すときは、予約してあった「選んだ行まで」のスクロールで上書きしない', () => {
    TreeView.select('root/B/f050.jpg', true);
    TreeView.filter('f0');
    flush();
    expect(scrollTop).toBe(0);
    expect(TreeView.visIndexOf('root/B/f050.jpg')).toBeGreaterThanOrEqual(0);
    TreeView.filter('');
    expect(TreeView.visIndexOf('root/A/f000.jpg')).toBe(TreeView.visible.indexOf(TreeView.idIndex.get('root/A/f000.jpg')!));
  });
});
