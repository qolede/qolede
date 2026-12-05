// @vitest-environment happy-dom
// 【追加 0.950】ツリーの「ファイルの順序」: 開いたときの並べ方 (管理番号があれば管理番号順、無ければ実ファイル名順) と、
// ツリーに見えている名前 (表題・図面名) で並べること (作者の報告: 図面名が 005〜017、修正018、020、025、021… と並んだ)。
// 【変更 0.951】見えている名前の順は「表題（図面名）順」(title)、実ファイル名の順は「実ファイル名順」(name) に分けた
import { describe, expect, test } from 'vitest';
import { compareFileName, fileIdsInOrder, shownNameOf, sortFolderFileChildren } from '../../src/app/shell/tree-sort';
import { FileOrder } from '../../src/app/shell/file-order';
import type { SortMeta } from '../../src/app/shell/tree-sort';
import type { TreeDataNode } from '../../src/app/shell/tree-view';

const file = (id: string, text: string): TreeDataNode => ({ id, text, icon: '📄' });
const group = (id: string, children: TreeDataNode[]): TreeDataNode => ({ id, text: id, icon: '📁', isGroup: true, children });

describe('表題（図面名）順・実ファイル名順 (0.950・0.951)', () => {
  test('見えている名前 (図面名) で並べる。実ファイル名の順 (管理番号の順) は引き継がない', () => {
    // 実ファイル名は管理番号の順に付いていて、図面名の頭の番号とは合わない (報告の画面と同じ形)
    const titles = ['005_横断面図_(6)', '修正018_割付一般図', '020_重力式擁壁展開図', '025_排水系統図', '021_取付道路工一般図',
      '001_全体平面図', '026_線形図', '修正019_重力式擁壁展開図', '003_縦断面図', '002_平面図', '010_横断面図_(11)'];
    const kids = titles.map((t, i) => file('root/DRAWINGS/D' + String(i + 1).padStart(4, '0') + 'Z.P21', t + (i === 3 ? '  🗺️' : i === 5 ? '  📷3' : '')));
    const tree = [group('root/DRAWINGS::g::001', kids)];
    const meta = new Map<string, SortMeta>(kids.map((n, i) => [n.id, { name: n.id.split('/').pop()!, scanOrder: i, serial: i + 1 }]));
    expect(fileIdsInOrder(sortFolderFileChildren(tree, 'name', id => meta.get(id)))).toEqual(kids.map(n => n.id));   // 実ファイル名順
    const out = sortFolderFileChildren(tree, 'title', id => meta.get(id));
    expect(out[0].children!.map(shownNameOf)).toEqual(['001_全体平面図', '002_平面図', '003_縦断面図', '005_横断面図_(6)', '010_横断面図_(11)',
      '020_重力式擁壁展開図', '021_取付道路工一般図', '025_排水系統図', '026_線形図', '修正018_割付一般図', '修正019_重力式擁壁展開図']);
    expect(new Set(fileIdsInOrder(out))).toEqual(new Set(kids.map(n => n.id)));
  });
  test('同じ名前は実ファイル名の順', () => {
    const kids = [file('root/B.JPG', '橋脚'), file('root/A.JPG', '橋脚')];
    const meta = new Map<string, SortMeta>([['root/B.JPG', { name: 'B.JPG', scanOrder: 0 }], ['root/A.JPG', { name: 'A.JPG', scanOrder: 1 }]]);
    expect(fileIdsInOrder(sortFolderFileChildren([group('root', kids)], 'title', id => meta.get(id)))).toEqual(['root/A.JPG', 'root/B.JPG']);
  });
  test('拡張子の前を先に比べる (エクスプローラーと同じ)。数字は数として、全角数字も同じに', () => {
    const s = ['図 (10).pdf', '図 (2).pdf', '図.pdf', '図 (1).pdf'].sort(compareFileName);
    expect(s).toEqual(['図.pdf', '図 (1).pdf', '図 (2).pdf', '図 (10).pdf']);
    expect(['写真10.jpg', '写真２.jpg', '写真1.jpg'].sort(compareFileName)).toEqual(['写真1.jpg', '写真２.jpg', '写真10.jpg']);
    expect(['a.txt', 'a.doc', 'a_1.txt'].sort(compareFileName)).toEqual(['a.doc', 'a.txt', 'a_1.txt']);
  });
});

describe('開いたときの並べ方 (0.950)', () => {
  test('管理番号が 1 件でもあれば管理番号順、無ければ実ファイル名順。前に選んだ並べ方は持ち越さない', () => {
    localStorage.setItem(FileOrder.KEY, 'date-asc');   // 0.949 までの保存
    FileOrder.setData(new Map<string, SortMeta>([['a', { name: 'a.jpg', scanOrder: 0, serial: 3 }], ['b', { name: 'b.jpg', scanOrder: 1 }]]));
    expect(FileOrder.mode).toBe('serial');
    expect(localStorage.getItem(FileOrder.KEY)).toBe(null);
    FileOrder.choose('scan');
    expect(FileOrder.mode).toBe('scan');
    FileOrder.setData(new Map<string, SortMeta>([['c', { name: 'c.txt', scanOrder: 0 }]]));
    expect(FileOrder.mode).toBe('name');
    FileOrder.setData(new Map<string, SortMeta>([['d', { name: 'd.jpg', scanOrder: 0, serial: 1 }]]));
    expect(FileOrder.mode).toBe('serial');
  });
  test('管理 XML に記載があっても番号の無い成果品は実ファイル名順', () => {
    FileOrder.setData(new Map<string, SortMeta>([['a', { name: 'a.pdf', scanOrder: 0, xml: { xml: 'x', rec: 0, child: 0 }, serial: null }]]));
    expect(FileOrder.mode).toBe('name');
  });
});
describe('選択欄 (0.951)', () => {
  test('表題（図面名）順と実ファイル名順の両方があり、どちらも選べる', () => {
    document.body.innerHTML = '';
    document.body.append(FileOrder.buildUi());
    FileOrder.setData(new Map<string, SortMeta>([['a', { name: 'a.jpg', scanOrder: 0, serial: 1 }]]));
    FileOrder.syncUi();
    const opts = Array.from((document.getElementById('tb-order') as HTMLSelectElement).options);
    expect(opts.map(o => o.value)).toEqual(['scan', 'xml', 'serial', 'title', 'name', 'date-desc', 'date-asc']);
    expect(opts.filter(o => o.value === 'title' || o.value === 'name').map(o => o.textContent)).toEqual(['表題（図面名）順', '実ファイル名順']);
    expect(opts.filter(o => o.value === 'title' || o.value === 'name').every(o => !o.disabled)).toBe(true);
    FileOrder.choose('title');
    expect(FileOrder.mode).toBe('title');
  });
});
