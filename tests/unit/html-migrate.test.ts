// @vitest-environment happy-dom
// 【追加 0.547】html テンプレートへ移した出口の結果を、移す前のコードの結果 (__snapshots__) と文字列で比べる。
// 記録は 0.542 のコードで作った。移した後も 1 文字も変わらないことを確かめる。値には悪意のある文字を混ぜる。
import { beforeEach, describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import type { FileRec } from '../../src/app/base/file-rec';
import { buildGalleryHtmlForFolder, buildRecordTableHtml } from '../../src/app/delivery/record-table';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { LayerPanel, PageBar } from '../../src/app/shell/layer-page-bars';
import { StatusBar } from '../../src/app/shell/status-bar';

const EVIL = `<img src=x onerror="a('b')">&"'>`;
const str = (v: unknown) => String(v);

function setup() {
  const f = (o: Partial<FileRec> & { id: string; name: string; type: string }) => ({ ...o }) as unknown as FileRec;
  const files = [
    f({ id: 'd', name: EVIL + 'フォルダ', type: 'folder' }),
    f({ id: 'd/a', name: 'a.jpg', type: 'image', title: EVIL, fields: [['工種', EVIL], ['番号', '1'], ['空', '']] as any, file: new File(['x'], 'a.jpg') as any }),
    f({ id: 'd/b', name: EVIL + '.txt', type: 'text', fields: [['工種', 'b&b']] as any, file: new File(['x'], 'b.txt') as any }),
    f({ id: 'd/c', name: 'c.xlsx', type: 'office', file: new File(['x'], 'c.xlsx') as any, hasRef: true } as any),
    f({ id: 'd/c2', name: 'c.xyz', type: 'office', file: new File(['x'], 'c.xyz') as any }),
    f({ id: 'd/e', name: 'e.mp4', type: 'video', file: new File(['x'], 'e.mp4') as any }),
    f({ id: 'd/g', name: 'g.dat', type: 'unsupported', file: new File(['x'], 'g.dat') as any }),
    f({ id: 'd/h', name: 'h.dxf', type: 'cad', file: new File(['x'], 'h.dxf') as any }),
    f({ id: 'd/i', name: 'i.pdf', type: 'doc', file: new File(['x'], 'i.pdf') as any }),
    f({ id: 'd/j', name: 'j.bin', type: 'other', file: new File(['x'], 'j.bin') as any }),
    f({ id: 'd/k', name: 'k', type: 'folder' }),
  ];
  AppState.files = files;
  AppState.fileIdMap = new Map(files.map((x, i) => [x.id, i]));
  TreeMode.childIds = new Map([['d', files.slice(1).map(x => x.id)], ['empty', []]]);
  TreeMode.parentIds = new Map(files.slice(1).map(x => [x.id, 'd']));
  TreeMode.leafCounts = new Map([['d', 9]]);
}

describe('移した出口の結果は、移す前と同じ', () => {
  beforeEach(setup);
  test('管理項目一覧表', () => {
    expect(str(buildRecordTableHtml('d'))).toMatchSnapshot();
    expect(str(buildRecordTableHtml('d/c'))).toBe('');
    expect(str(buildRecordTableHtml('empty'))).toBe('');
  });
  test('項目の無い表の注記', () => {
    TreeMode.childIds = new Map([['x', ['d/c']]]);
    expect(str(buildRecordTableHtml('x'))).toMatchSnapshot();
  });
  test('ギャラリー', () => {
    expect(str(buildGalleryHtmlForFolder('d'))).toMatchSnapshot();
    expect(str(buildGalleryHtmlForFolder('d/nothing'))).toBe('');
  });
  test('レイヤの欄', () => {
    const el = document.createElement('div');
    el.id = 'overlay-layers';
    document.body.appendChild(el);
    const src = LayerPanel.src;
    (LayerPanel as any).src = () => ({ infos: () => [
      { key: EVIL, name: EVIL, visible: true, count: 3, hex: '#ff0000' },
      { key: 'b', name: 'b', visible: false, count: null, hex: null },
      { key: 'c', name: 'c&c', visible: true, count: 0, hex: 'red;x:url(y)' },
    ] });
    LayerPanel.render();
    const full = el.innerHTML;
    (LayerPanel as any).src = () => ({ infos: () => [] });
    LayerPanel.render();
    (LayerPanel as any).src = src;
    expect(full).toMatchSnapshot();
    expect(el.innerHTML).toMatchSnapshot();
    el.remove();
  });
  test('ページ送りの選択肢', () => {
    const sel = document.createElement('select');
    sel.id = 'page-select';
    document.body.appendChild(sel);
    Object.assign(PageBar as any, { el: document.createElement('div'), _built: null });
    (PageBar as any).src = { count: () => 3, index: () => 1, label: (i: number) => (i === 0 ? EVIL : i === 1 ? 2 : 'c&c'), go() {} };
    try { PageBar.update(); } catch (e) { /* 選択肢を作った後の部品はこの試験では見ない */ }
    expect(sel.innerHTML).toMatchSnapshot();
    sel.remove();
  });
  test('状態表示の場所', () => {
    const el = document.createElement('div');
    el.id = 'sb-count';
    document.body.appendChild(el);
    StatusBar._count(AppState.files[0]);
    const folder = el.innerHTML;
    StatusBar._count(AppState.files[2]);
    const file = el.innerHTML;
    TreeMode.leafCounts = new Map();
    TreeMode.childIds = new Map();
    StatusBar._count(AppState.files[0]);
    const bare = el.innerHTML;
    el.remove();
    expect([folder, file, bare]).toMatchSnapshot();
  });
});
