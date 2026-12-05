// @vitest-environment happy-dom
// 【追加 0.873】形式だけで絞っている間にファイルの順序を変えても、絞り込みが残る (0.848 のレビュー A5)。準備は tree-sort-state.test.ts と同じ。
import { beforeAll, describe, expect, test } from 'vitest';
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

beforeAll(() => {
  document.body.innerHTML = '<div id="start-screen"></div><div id="workspace"></div><div id="toolbar"></div><div id="statusbar"></div>' +
    '<div id="zone-left"></div><div id="zone-right"></div><div id="sidebar"><div id="file-tree" tabindex="0"></div></div><input id="tb-search"><div id="search-state"><span id="search-state-text"></span></div>';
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
  TreeMode.apply('folder', true);
});
const shown = () => TreeView.nodes.filter(n => !n.isFolder).map(n => n.id);
const before = JSON.stringify([folderTree, groupTree]);


describe('形式で絞っている間にファイルの順序を変える', () => {
  const matched = () => TreeView.nodes.filter(n => n.match && !n.isFolder).map(n => n.id);
  test('検索語が空で形式だけのときも、並べ替えの後に絞り直す', () => {
    AppState.files[AppState.fileIdMap.get('root/F2/y.jpg')!].name = 'y.pdf';   // 形式は名前で決まる
    (document.getElementById('tb-search') as HTMLInputElement).value = '';
    TreeView.kindFilter = 'pdf';
    TreeView.filter('');
    expect(matched()).toEqual(['root/F2/y.jpg']);
    FileOrder.choose('name');
    expect(TreeView.kindFilter).toBe('pdf');
    expect(matched()).toEqual(['root/F2/y.jpg']);   // 0.872 までは 5 件 (全部) に戻った
    expect(TreeView.visible.length).toBe(3);
    FileOrder.choose('scan');
    expect(matched()).toEqual(['root/F2/y.jpg']);
    // 絞り込みを外せば全部が出る
    TreeView.kindFilter = '';
    TreeView.filter('');
    expect(matched().length).toBe(5);
  });
});
