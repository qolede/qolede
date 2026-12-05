// @vitest-environment happy-dom
// 【追加 0.939】0.937 の追加レビュー (937-09・937-10) と、0.938 のレビューの直しを確かめる。
import { beforeAll, describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { NavScope } from '../../src/app/shell/navigation';
import { TreeView } from '../../src/app/shell/tree-view';
import { FileOrder } from '../../src/app/shell/file-order';
import type { FileRec } from '../../src/app/base/file-rec';
import type { TreeDataNode } from '../../src/app/shell/tree-view';
import type { SortMeta } from '../../src/app/shell/tree-sort';
import { dateKeyOf, localEpochOf } from '../../src/app/shell/tree-sort';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';

const NFD = 'ガイド'.normalize('NFD') + '.jpg';
const f = (id: string): TreeDataNode => ({ id, text: id.split('/').pop()!, icon: '📄' });
const d = (id: string, children: TreeDataNode[], isGroup = false): TreeDataNode => ({ id, text: id, icon: '📁', isGroup, children, state: { collapsed: true } });
const folderTree = [d('root', [d('root/F1', [f('root/F1/c.jpg'), f('root/F1/a.jpg'), f('root/F1/b.jpg')]), d('root/F2', [f('root/F2/y.jpg'), f('root/F2/' + NFD)])])];
const groupTree = [d('root', [d('root::g::G1', [f('root/F2/y.jpg'), f('root/F1/c.jpg'), f('root/F1/a.jpg')], true), d('root::g::G2', [f('root/F2/' + NFD), f('root/F1/b.jpg')], true)])];
const fileIds = ['root/F1/c.jpg', 'root/F1/a.jpg', 'root/F1/b.jpg', 'root/F2/y.jpg', 'root/F2/' + NFD];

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
  FileOrder.mode = 'scan';   // 【変更 0.950】開いたときはファイル名順になったので、読み込み順から始める試験はここで戻す
  TreeMode.apply('folder', true);
});

const idx = (id: string) => AppState.fileIdMap.get(id)!;
const search = (q: string) => { try { TreeView.filter(q); } catch (e) { /* 画面の更新はここでは見ない */ } };

describe('937-09 表示中のファイルが検索で外れても「同じフォルダ」の範囲で送る', () => {
  test('実フォルダ: 前だけ・後ろだけ・前後・0 件', () => {
    NavScope.mode = 'folder';
    AppState.currentIndex = idx('root/F1/a.jpg');   // F1 の並びは c, a, b
    search('c.jpg');   // 前だけ一致
    expect(NavScope.effective().mode).toBe('folder');   // 0.938 までは 'tree' に落ちて、別のフォルダへ進んだ
    expect(NavScope.neighbor(1)).toBe(-1);
    expect(NavScope.neighbor(-1)).toBe(idx('root/F1/c.jpg'));
    expect(NavScope.position()).toBeNull();
    search('b.jpg');   // 後ろだけ一致
    expect(NavScope.neighbor(1)).toBe(idx('root/F1/b.jpg'));
    expect(NavScope.neighbor(-1)).toBe(-1);
    search('.jpg');    // 前後とも一致 (自分も一致)
    expect(NavScope.neighbor(1)).toBe(idx('root/F1/b.jpg'));
    expect(NavScope.neighbor(-1)).toBe(idx('root/F1/c.jpg'));
    expect(NavScope.position()).toEqual({ i: 2, n: 3 });
    search('y.jpg');   // 同じフォルダに一致が無い (F2 にだけある)
    expect(NavScope.neighbor(1)).toBe(-1);
    expect(NavScope.neighbor(-1)).toBe(-1);
    search('');
    NavScope.mode = 'tree';
  });
  test('分類の仮想フォルダでも同じ', () => {
    TreeMode.apply('group', true);
    try {
      NavScope.mode = 'folder';
      AppState.currentIndex = idx('root/F1/c.jpg');   // G1 の並びは y, c, a
      search('a.jpg');
      expect(NavScope.neighbor(1)).toBe(idx('root/F1/a.jpg'));
      expect(NavScope.neighbor(-1)).toBe(-1);
      search('b.jpg');   // G2 にだけある
      expect(NavScope.neighbor(1)).toBe(-1);
      expect(NavScope.neighbor(-1)).toBe(-1);
      search('');
    } finally { NavScope.mode = 'tree'; TreeMode.apply('folder', true); }
  });
});

describe('937-10 名前検索は、濁点の書き方 (NFC・NFD) の違いを問わない', () => {
  const hits = () => TreeView.nodes.filter(n => n.match && !n.hasKids && !n.isFolder).map(n => n.id);
  test('NFC の検索語で NFD の名前が当たり、その逆も当たる。名前そのものは変えない', () => {
    search('ガイド'.normalize('NFC'));
    expect(hits()).toEqual(['root/F2/' + NFD]);
    search('ガイド'.normalize('NFD'));
    expect(hits()).toEqual(['root/F2/' + NFD]);
    expect(AppState.files[idx('root/F2/' + NFD)].name).toBe(NFD);
    search('カイト');   // 濁点の無い語は別の語
    expect(hits()).toEqual([]);
    search('A.JPG');   // 大文字・小文字は今までどおり問わない
    expect(hits()).toEqual(['root/F1/a.jpg']);
    search('');
  });
});

describe('938-01 標準PDF: /CropBox・/MediaBox の数は PDF の書き方をどれも読む', () => {
  const pdf = (page: string, extra = '') => '%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R ' + page + ' >> endobj\n' + extra + 'trailer << /Root 1 0 R >>';
  test('+ の付いた数・小数点で始まる数・小数点で終わる数', () => {
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox [0 0 320 300]'))).toEqual({ w: 320, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox [0 0 +320 300]'))).toEqual({ w: 320, h: 300 });   // 0.938 は 800×300
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [+0 -0 +800. +300.0]'))).toEqual({ w: 800, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [.5 .5 800.5 300.5]'))).toEqual({ w: 800, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [-10 -10 790 290]'))).toEqual({ w: 800, h: 300 });
  });
  test('参照先の配列でも同じ', () => {
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox 6 0 R', '6 0 obj [0 0 +320 300] endobj\n'))).toEqual({ w: 320, h: 300 });
  });
  test('数でないものは読まない', () => {
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 +-800 300]'))).toBeNull();
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 . 300]'))).toBeNull();
  });
});

describe('938-02 日付順: 夏時間の終わりで時計が戻っても、更新した順に並ぶ', () => {
  test('更新日時は本物の時刻のまま比べる (時刻帯で順が変わらない)', () => {
    const old = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const first = Date.parse('2026-11-01T05:50:00Z'), second = Date.parse('2026-11-01T06:10:00Z'), third = Date.parse('2026-11-01T07:10:00Z');
      expect(new Date(second).getHours()).toBe(1);   // 時計の読みは 01:50 → 01:10 と戻る (時刻帯が効いていることの確認)
      const k = (t: number) => dateKeyOf({ name: 'a', scanOrder: 0, mtime: t })!;
      expect(k(first)).toBeLessThan(k(second));   // 0.938 は逆だった
      expect(k(second)).toBeLessThan(k(third));
      // XML の日付 + EXIF の時刻は、その時刻帯の日時として同じ軸に載る
      expect(localEpochOf(Date.UTC(2026, 10, 1), 3 * 3600)).toBe(Date.parse('2026-11-01T08:00:00Z'));
      expect(localEpochOf(Date.UTC(2026, 9, 31), 12 * 3600)).toBeLessThan(k(first));
    } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
  });
});

describe('レビュー D2 サムネイルの列数: 選んだ列数は、幅で詰めても保存した値を書き換えない', () => {
  test('一覧が出る前 (仮の幅で上限 7 列) に始めても、保存した 12 列が残り、幅が広ければ 12 列に戻る', async () => {
    const { Gallery } = await import('../../src/app/shell/gallery');
    localStorage.setItem(Gallery.KEY, '12');
    Gallery.init();
    expect(Gallery.want).toBe(12);
    expect(Gallery.cols).toBeLessThanOrEqual(Gallery.maxCols());
    expect(localStorage.getItem(Gallery.KEY)).toBe('12');   // 0.938 までは 7 に書き換わった
    const old = Gallery.maxCols;
    Gallery.maxCols = () => 16;
    try {
      Gallery.apply();
      expect(Gallery.cols).toBe(12);
      Gallery.maxCols = () => 5;   // 窓を狭めた
      Gallery.apply();
      expect(Gallery.cols).toBe(5);
      expect(localStorage.getItem(Gallery.KEY)).toBe('12');
      Gallery.maxCols = () => 16;
      Gallery.step(-1);            // 利用者が変えたときだけ保存する
      expect(Gallery.cols).toBe(4);
      expect(localStorage.getItem(Gallery.KEY)).toBe('4');
    } finally { Gallery.maxCols = old; localStorage.removeItem(Gallery.KEY); }
  });
});

describe('938-04 履歴から開けなかった知らせは、次の操作を受け付ける前に書く', () => {
  test('gone(): 知らせ → 鍵を外す → 履歴への記録の順', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/app/shell/start.ts', 'utf8');
    const a = src.indexOf('const gone = async () => {');
    const body = src.slice(a, src.indexOf('};', a));
    const msg = body.indexOf('loadingStatus.innerText'), unlock = body.indexOf('unlockFolderBtn()'), mark = body.indexOf('RecentStore.markGone');
    expect(msg).toBeGreaterThan(0);
    expect(msg).toBeLessThan(unlock);
    expect(unlock).toBeLessThan(mark);
    expect(body.slice(mark)).not.toContain('loadingStatus');
  });
});

describe('R-03 サニタイザ: target のあるリンクには、値の書き方を問わず rel を付ける', () => {
  test('_BLANK でも rel="noopener noreferrer"', async () => {
    await import('../../src/common/sanitize');
    const S = (window as any).EDelivViewer.HtmlSanitizer;
    for (const run of [S.sanitize, S.sanitizeMarkdown]) {
      const out = String(run('<a href="https://example.jp/" target="_BLANK">x</a>'));
      expect(out).toMatch(/target=/i);
      expect(out).toContain('rel="noopener noreferrer"');
    }
  });
});

describe('R-01 起動画面の外へのリンク', () => {
  test('target="_blank" にはどれも rel="noopener noreferrer" がある。Wikipedia は https', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync('src/html/02-start-screen.html', 'utf8');
    const links = html.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
    expect(links.length).toBeGreaterThan(100);
    expect(links.filter(a => !/rel="noopener noreferrer"/.test(a))).toEqual([]);
    expect(html).not.toMatch(/http:\/\/(ja|en)\.wikipedia\.org/);
  });
});
