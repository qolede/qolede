// @vitest-environment happy-dom
// 【追加 0.1153】14 回目のコード全体レビュー (0.1152 が対象) の直しの試験。採否は docs/changes/1153.md
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { imeBusy } from '../../src/app/base/prelude';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { ShpView } from '../../src/app/formats/geo/shapefile-view';
import { FileOrder } from '../../src/app/shell/file-order';
import { TreeView } from '../../src/app/shell/tree-view';
import type { FileRec } from '../../src/app/base/file-rec';
import type { TreeDataNode } from '../../src/app/shell/tree-view';
import type { SortMeta } from '../../src/app/shell/tree-sort';

const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const f = (id: string): TreeDataNode => ({ id, text: id.split('/').pop()!, icon: '📄' });
const d = (id: string, children: TreeDataNode[]): TreeDataNode => ({ id, text: id, icon: '📁', children, state: { collapsed: true } });
const fileIds = ['root/PHOTO/P0000001.JPG', 'root/DRAWINGF/D0SR001Z.P21', 'root/OTHRS/ｶﾞｲﾄﾞ.PDF', 'root/OTHRS/report.dwg'];
const shpRec: FileRec = { id: 'root/SHP/a.shp', name: 'a.shp', type: 'cad', file: new File([new Uint8Array(100)], 'a.shp'), attrHtml: '', tooltip: '', hasRef: false, refFiles: [], smartLabel: 'a.shp' } as unknown as FileRec;

beforeAll(() => {
  document.body.innerHTML = '<div id="start-screen"></div><div id="workspace"></div><div id="toolbar"></div><div id="statusbar"></div>' +
    '<div id="zone-left"></div><div id="zone-right"></div><div id="sidebar"><div id="file-tree" tabindex="0"></div></div><input id="tb-search"><div id="search-state"><span id="search-state-text"></span></div>' +
    '<button id="tb-shp-3d" hidden></button>';
  document.getElementById('sidebar')!.prepend(FileOrder.buildUi());
  const recs: FileRec[] = ['root', 'root/PHOTO', 'root/DRAWINGF', 'root/OTHRS', ...fileIds].map(id => ({
    id, name: id.split('/').pop()!, type: /\.\w+$/.test(id) ? 'image' : 'folder', file: null, attrHtml: '', tooltip: '', hasRef: false, refFiles: [], smartLabel: id
  } as unknown as FileRec));
  recs[recs.length - 1].fields = [['工種', 'Ｎｏ．５ 道路改良']];
  AppState.files = recs;
  AppState.fileIdMap = new Map(recs.map((r, i) => [r.id, i]));
  TreeMode.trees = { folder: [d('root', [d('root/PHOTO', [f(fileIds[0])]), d('root/DRAWINGF', [f(fileIds[1])]), d('root/OTHRS', [f(fileIds[2]), f(fileIds[3])])])], group: [] };
  TreeMode.hasGroups = false;
  try { localStorage.removeItem(FileOrder.KEY); } catch (e) { /* 無くてよい */ }
  FileOrder.setData(new Map<string, SortMeta>(fileIds.map((id, i) => [id, { name: id.split('/').pop()!, scanOrder: i }])));
  FileOrder.mode = 'scan';
  TreeMode.apply('folder', true);
});

const shpDoc = () => ({
  _shp: { typeName: 'ポリラインZ', records: 0, nulls: 0, points: 0, bbox: [0, 0, 1, 1], zRange: [0, 1], mRange: null, shapeType: 13, index: '' },
  entities: () => []
}) as never;

describe('R1 Shapefile の属性を読む間に別のファイルへ移ったら「3D」を出さない', () => {
  test('alive が偽なら、図面に付けず 3D も出さない (0.1152 は移った先に「3D」のボタンが出た)', async () => {
    ShpView.dispose3d();
    const r: any = { canvas: null };
    const h = await ShpView.prepare(shpRec, shpDoc(), r, () => false);
    expect(h).toContain('Shapefile');
    expect(ShpView.s3).toBeNull();
    expect(document.getElementById('tb-shp-3d')!.hidden).toBe(true);
    expect(r.shpState).toBeUndefined();
  });
  test('alive が真 (今までどおり) なら 3D を出す', async () => {
    const r: any = { canvas: null };
    await ShpView.prepare(shpRec, shpDoc(), r, () => true);
    expect(ShpView.s3).not.toBeNull();
    expect(document.getElementById('tb-shp-3d')!.hidden).toBe(false);
    expect(r.shpState).toBeTruthy();
    ShpView.dispose3d();
  });
  test('図面の表示は今の表示の番号で生きているかを渡す', () => {
    expect(read('src/app/shell/preview-strategies.ts')).toMatch(/ShpView\.prepare\(fileData, doc, renderer, \(\) => !isPreviewStale\(token\)\)/);
  });
});

describe('R2 日本語入力の変換中の Enter・Esc は変換に任せる', () => {
  const key = (o: KeyboardEventInit & { keyCode?: number }) => { const e = new KeyboardEvent('keydown', o); if (o.keyCode !== undefined) Object.defineProperty(e, 'keyCode', { value: o.keyCode }); return e; };
  test('imeBusy は isComposing か keyCode 229 で真', () => {
    expect(imeBusy(key({ key: 'Enter', isComposing: true }))).toBe(true);
    expect(imeBusy(key({ key: 'Process', keyCode: 229 }))).toBe(true);
    expect(imeBusy(key({ key: 'Enter' }))).toBe(false);
    expect(imeBusy(key({ key: 'Escape', keyCode: 27 }))).toBe(false);
  });
  test('本文で探す・図面の文字を探す・IFC で探す・ページの番号・全体のキー・印刷の Esc が見る (0.1152 はどれも見なかった)', () => {
    expect(read('src/app/delivery/fulltext-search.ts')).toMatch(/'Enter' && !imeBusy\(/);
    const ct = read('src/app/formats/cad/cad-tools.ts');
    expect(ct).toMatch(/'Enter' && !imeBusy\(e\)/);
    expect(ct).toMatch(/!CadTools\.isOpen\(\) \|\| imeBusy\(e\)/);
    expect(read('src/app/formats/ifc/ifc-view.ts')).toMatch(/'Enter' && !imeBusy\(ev\)/);
    expect(read('src/app/shell/layer-page-bars.ts')).toMatch(/if \(imeBusy\(e\)\) \{ e\.stopPropagation\(\); return; \}[^\n]*\n\s*const s = PageBar\.src;/);
    expect(read('src/app/shell/start.ts')).toMatch(/window\.addEventListener\('keydown', \(e\) => \{[^]{0,400}if \(imeBusy\(e\)\) return;/);
    // 【変更 0.1244】印刷の欄はポップオーバーになり、Esc で閉じるのはブラウザ。変換中の Esc は keydown を取り消して閉じさせない
    expect(read('src/app/shell/print.ts')).toMatch(/'Escape' && !PrintUi\.pop\.hidden && imeBusy\(e\)\) \{[\s\S]{0,300}?e\.preventDefault\(\);/);
  });
});

describe('R3 ツリーの検索は全角の英数字・半角のカナもふつうの字と同じに扱う', () => {
  const hits = () => TreeView.nodes.filter(n => n.match && !n.hasKids && !n.isFolder).map(n => n.id);
  const search = (q: string) => TreeView.filter(q);
  test('全角の英数字 (日本語入力のまま打った字) で実際のファイル名に当たる (0.1152 は 0 件)', () => {
    search('ｐ００００００１');
    expect(hits()).toEqual([fileIds[0]]);
    search('ＤＷＧ');
    expect(hits()).toEqual([fileIds[3]]);
  });
  test('半角のカナの名前に全角のカナで当たる。管理項目の「Ｎｏ．５」に「No.5」で当たる', () => {
    search('ガイド');
    expect(hits()).toEqual([fileIds[2]]);
    TreeView.fieldMatch = true;
    search('No.5');
    expect(hits()).toEqual([fileIds[3]]);
    search('');
  });
  test('濁点の書き方 (NFD) は今までどおり問わない', () => {
    search('ガイド'.normalize('NFD'));
    expect(hits()).toEqual([fileIds[2]]);
    search('');
  });
});
