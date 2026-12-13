// @vitest-environment happy-dom
// 【追加 0.768】ファイルの順序を変えたときの状態 (左ツリーソート_実装仕様書 6 節・7 節の T09・T10・T12)。
// TreeMode.reorder が、選択・開いているフォルダ・検索語を保ち、索引 (childIds) と前後の移動 (treeNeighborIndex・NavScope) を新しい順にするか。
import { beforeEach, describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { NavScope, treeNeighborIndex } from '../../src/app/shell/navigation';
import { TreeView } from '../../src/app/shell/tree-view';
import { FileOrder } from '../../src/app/shell/file-order';
import type { FileRec } from '../../src/app/base/file-rec';
import type { TreeDataNode } from '../../src/app/shell/tree-view';
import type { SortMeta } from '../../src/app/shell/tree-sort';

const f = (id: string): TreeDataNode => ({ id, text: id.split('/').pop()!, icon: '📄' });
const d = (id: string, children: TreeDataNode[], isGroup = false): TreeDataNode => ({ id, text: id, icon: '📁', isGroup, children, state: { collapsed: true } });
const folderTree = [d('root', [d('root/F1', [f('root/F1/c.jpg'), f('root/F1/a.jpg'), f('root/F1/b.jpg')]), d('root/F2', [f('root/F2/y.jpg'), f('root/F2/x.jpg')])])];
const groupTree = [d('root', [d('root::g::G1', [f('root/F2/y.jpg'), f('root/F1/c.jpg'), f('root/F1/a.jpg')], true), d('root::g::G2', [f('root/F2/x.jpg'), f('root/F1/b.jpg')], true)])];
const fileIds = ['root/F1/c.jpg', 'root/F1/a.jpg', 'root/F1/b.jpg', 'root/F2/y.jpg', 'root/F2/x.jpg'];

// 【変更 0.4601】試験ごとに作り直す (0.4581 までは beforeAll で、前の試験の並べ方 (ファイル名順) が残ると、試験の順で T09・T10 が落ちた)
beforeEach(() => {
  document.body.innerHTML = '<div id="start-screen"></div><div id="workspace"></div><div id="toolbar"></div><div id="statusbar"></div>' +
    '<div id="zone-left"></div><div id="zone-right"></div><div id="sidebar"><div id="file-tree" tabindex="0"></div></div><input id="tb-search">';
  document.getElementById('sidebar')!.prepend(FileOrder.buildUi());
  const recs: FileRec[] = ['root', 'root/F1', 'root/F2', ...fileIds, 'root::g::G1', 'root::g::G2'].map(id => ({
    id, name: id.split('/').pop()!, type: /\.jpg$/.test(id) ? 'image' : 'folder', file: null, attrHtml: '', tooltip: '', hasRef: false, refFiles: [], smartLabel: id
  }));
  AppState.files = recs;
  AppState.fileIdMap = new Map(recs.map((r, i) => [r.id, i]));
  TreeMode.trees = { folder: folderTree, group: groupTree };
  TreeMode.hasGroups = true;
  const meta = new Map<string, SortMeta>(fileIds.map((id, i) => [id, { name: id.split('/').pop()!, scanOrder: i }]));
  try { localStorage.removeItem(FileOrder.KEY); } catch (e) { /* 無くてよい */ }
  FileOrder.setData(meta);
  FileOrder.mode = 'scan';   // 【変更 0.950】開いたときはファイル名順になったので、読み込み順から始める試験はここで戻す
  TreeMode.apply('folder', true);
});
const shown = () => TreeView.nodes.filter(n => !n.isFolder).map(n => n.id);
const before = JSON.stringify([folderTree, groupTree]);

describe('ファイルの順序を変えたときの状態', () => {
  test('T09 選択・開いているフォルダ・検索語を保ち、次の前後操作が新しい順になる', () => {
    TreeView.setCollapsed('root/F2', false);
    TreeView.setCollapsed('root/F1', false);
    TreeView.setCollapsed('root/F2', true);
    const idx = AppState.fileIdMap.get('root/F1/a.jpg')!;
    AppState.currentIndex = idx;
    TreeView.select('root/F1/a.jpg', true);
    expect(TreeMode.childIds.get('root/F1')).toEqual(['root/F1/c.jpg', 'root/F1/a.jpg', 'root/F1/b.jpg']);
    expect(AppState.files[treeNeighborIndex(1)!].id).toBe('root/F1/b.jpg');
    FileOrder.choose('name');
    expect(TreeMode.childIds.get('root/F1')).toEqual(['root/F1/a.jpg', 'root/F1/b.jpg', 'root/F1/c.jpg']);
    expect(TreeView.selectedId).toBe('root/F1/a.jpg');
    expect(AppState.currentIndex).toBe(idx);   // プレビューは変えない
    expect(TreeView.nodeAt('root/F1')!.collapsed).toBe(false);
    expect(TreeView.nodeAt('root/F2')!.collapsed).toBe(true);
    expect(AppState.files[treeNeighborIndex(1)!].id).toBe('root/F1/b.jpg');
    expect(AppState.files[treeNeighborIndex(-1)!].id).toBe('root/F1');
    NavScope.mode = 'folder';
    expect(NavScope.neighbor(-1)).toBe(-1);   // 同じフォルダの端で止まる
    NavScope.mode = 'tree';
    // 検索中の切替: 検索語と一致を保ったまま並べ直す
    (document.getElementById('tb-search') as HTMLInputElement).value = 'x';
    TreeView.filter('x');
    FileOrder.choose('scan');
    expect(TreeView.filterText).toBe('x');
    expect(TreeView.nodes.filter(n => n.match && !n.isFolder).map(n => n.id)).toEqual(['root/F2/x.jpg']);
    TreeView.filter('');
    expect(shown()).toEqual(fileIds);
    // AppState.files の添字と元の木は変わらない
    expect(AppState.fileIdMap.get('root/F1/a.jpg')).toBe(idx);
    expect(JSON.stringify([folderTree, groupTree])).toBe(before);
  });
  test('T10・T12 分類表示: 仮想フォルダの中だけを並べ、分類の並びは変えない。往復しても読み込み順は元に戻る', () => {
    FileOrder.choose('name');
    TreeMode.apply('group', true);
    expect(TreeMode.childIds.get('root')).toEqual(['root::g::G1', 'root::g::G2']);
    expect(TreeMode.childIds.get('root::g::G1')).toEqual(['root/F1/a.jpg', 'root/F1/c.jpg', 'root/F2/y.jpg']);
    expect(TreeMode.childIds.get('root::g::G2')).toEqual(['root/F1/b.jpg', 'root/F2/x.jpg']);
    AppState.currentIndex = AppState.fileIdMap.get('root/F1/c.jpg')!;
    TreeView.select('root/F1/c.jpg', true);
    NavScope.mode = 'folder';
    expect(AppState.files[NavScope.neighbor(1)!].id).toBe('root/F2/y.jpg');
    NavScope.mode = 'files';
    expect(AppState.files[treeNeighborIndex(1)!].id).toBe('root/F2/y.jpg');
    NavScope.mode = 'tree';
    TreeMode.apply('folder', true);
    expect(TreeMode.childIds.get('root/F1')).toEqual(['root/F1/a.jpg', 'root/F1/b.jpg', 'root/F1/c.jpg']);
    FileOrder.choose('scan');
    expect(TreeMode.childIds.get('root/F1')).toEqual(['root/F1/c.jpg', 'root/F1/a.jpg', 'root/F1/b.jpg']);
    TreeMode.apply('group', true);
    expect(TreeMode.childIds.get('root::g::G1')).toEqual(['root/F2/y.jpg', 'root/F1/c.jpg', 'root/F1/a.jpg']);
    expect(JSON.stringify([folderTree, groupTree])).toBe(before);
  });
  // 【変更 0.950】並べ方は保存しない。開いたときは管理番号があれば管理番号順、無ければファイル名順 (0.949 までの保存は消す)
  test('開いたときの並べ方は成果品で決まり、使えない並べ方の選択肢は無効', () => {
    localStorage.setItem(FileOrder.KEY, 'serial');
    FileOrder.setData(new Map([['root/F1/a.jpg', { name: 'a.jpg', scanOrder: 0 }]]));
    expect(FileOrder.mode).toBe('name');
    const opt = Array.from((document.getElementById('tb-order') as HTMLSelectElement).options).find(o => o.value === 'serial')!;
    expect(opt.disabled).toBe(true);
    expect(localStorage.getItem(FileOrder.KEY)).toBe(null);
    FileOrder.setData(new Map());
    expect(FileOrder.mode).toBe('name');
  });
});
