// @vitest-environment happy-dom
// 【追加 0.1060】名前・項目で検索: 管理項目の値 (工種・撮影箇所・発議事項など) でもファイルが当たる (他の電子納品ビューアにある機能_1011 の A4)
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { TreeView } from '../../src/app/shell/tree-view';
import type { TreeNode } from '../../src/app/shell/tree-view';

afterEach(() => { vi.restoreAllMocks(); TreeView.fieldMatch = true; });

const node = (id: string, text: string, o: Partial<TreeNode> = {}): TreeNode =>
  ({ id, text, isFolder: false, isGroup: false, offSpec: false, depth: 1, parent: 0, hasKids: false, collapsed: false, match: true, ...o });
const setup = () => {
  const nodes = [node('root', '写真 <PHOTO>', { isFolder: true, hasKids: true, parent: -1, depth: 0 }), node('f1', '[施工状況写真] 護岸工'), node('f2', '休工届の提出：鏡'), node('f3', '[出来形管理写真] 法長')];
  const files = [
    { id: 'root', name: 'PHOTO', type: 'folder' },
    { id: 'f1', name: 'P0000001.JPG', type: 'image', fields: [['工種', '護岸工'], ['撮影箇所', 'No.12+5.0 左岸'], ['撮影年月日', '2026-04-03']] },
    { id: 'f2', name: 'M0001_01.PDF', type: 'doc', fields: [['発議事項', '提出'], ['発議者', '受注者'], ['発議年月日', '2026-05-10']] },
    { id: 'f3', name: 'P0000002.JPG', type: 'image', fields: null },
  ];
  const oldFiles = AppState.files, oldMap = AppState.fileIdMap, oldNodes = TreeView.nodes;
  (AppState as any).files = files;
  AppState.fileIdMap = new Map(files.map((f, i) => [f.id, i]));
  TreeView.nodes = nodes;
  vi.spyOn(TreeView, 'rebuild').mockImplementation(() => undefined as any);
  vi.spyOn(TreeView, 'showHits').mockImplementation(() => undefined as any);
  const run = (q: string) => { try { TreeView.filter(q); } catch (e) { /* 画面の更新はここでは見ない */ } return nodes.filter(n => !n.hasKids && n.match).map(n => n.id); };
  return { nodes, run, restore: () => { (AppState as any).files = oldFiles; AppState.fileIdMap = oldMap; TreeView.nodes = oldNodes; TreeView.filterText = ''; } };
};

describe('A4 管理項目の値でも探す', () => {
  test('撮影箇所・日付・発議者の値で当たり、どの項目で当たったかを覚える', () => {
    const { nodes, run, restore } = setup();
    try {
      expect(run('no.12')).toEqual(['f1']);
      expect(nodes[1].hitField).toBe('撮影箇所: No.12+5.0 左岸');
      expect(run('2026-05')).toEqual(['f2']);
      expect(run('受注者')).toEqual(['f2']);
      expect(nodes[2].hitField).toBe('発議者: 受注者');
    } finally { restore(); }
  });
  test('名前で合った行は hitField を付けない (表題・ファイル名が先)', () => {
    const { nodes, run, restore } = setup();
    try {
      expect(run('護岸工')).toEqual(['f1']);
      expect(nodes[1].hitField).toBe('');
      expect(run('p000')).toEqual(['f1', 'f3']);
    } finally { restore(); }
  });
  test('値をまたいでは当たらない。切にすると今までどおり名前だけ', () => {
    const { run, restore } = setup();
    try {
      expect(run('護岸工no.12')).toEqual([]);
      TreeView.fieldMatch = false;
      expect(run('左岸')).toEqual([]);
      TreeView.fieldMatch = true;
      expect(run('左岸')).toEqual(['f1']);
    } finally { restore(); }
  });
  test('長い値は 40 字で切って出す', () => {
    const { nodes, run, restore } = setup();
    try {
      (AppState.files[1] as any).fields = [['撮影箇所', 'あ'.repeat(50) + '目印']];
      expect(run('目印')).toEqual(['f1']);
      expect(nodes[1].hitField).toBe('撮影箇所: ' + 'あ'.repeat(40) + '…');
    } finally { restore(); }
  });
});
