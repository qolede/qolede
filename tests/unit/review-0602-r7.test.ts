// @vitest-environment happy-dom
// 【追加 0.622】第 3 回の別レビュー (reports/コードレビュー_Qolédé0602_第3回_20261106.md) の R7。
// 参考図をフォルダ付きで書いたとき、同じ名前の別のフォルダの図を開いていた。照合は shell/navigation の refIndexOf に集め、
// 札 (delivery/ref-strip)・属性のボタン (shell/show-preview)・右下のボタン (shell/start の jumpToFileName)・欠落の数え・逆引きが同じ結果を使う。
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { buildRefIndex, normRefName, refIndexOf, refKey, refKeyOfFile, refSourcesOf } from '../../src/app/delivery/ref-index';

/** ファイルの並びから AppState の索引を作る (delivery/folder-scan と同じ作り方)。refs は 写真の id → 参考図ファイル名 */
function load(ids: string[], refs: Record<string, string[]> = {}, roots: string[] = []) {
  AppState.files = ids.map(id => ({ id, name: id.split('/').pop(), refFiles: refs[id] || [], hasRef: !!refs[id] } as any));
  AppState.fileIdMap.clear(); AppState.fileNameMap.clear(); AppState.fileNameAll.clear();
  AppState.deliveryRoots = roots; AppState.deliveryCache = new Map();
  AppState.files.forEach((f, i) => {
    AppState.fileIdMap.set(f.id, i);
    const k = f.name.toLowerCase();
    AppState.fileNameMap.set(k, i);
    const a = AppState.fileNameAll.get(k) || [];
    a.push(i); AppState.fileNameAll.set(k, a);
  });
  buildRefIndex();
}
const ix = (id: string) => AppState.files.findIndex(f => f.id === id);

describe('refKey', () => {
  test('区切りをそろえ、フォルダを残す', () => {
    expect(refKey(' PHOTO\\DRA\\Map.JPG ')).toBe('photo/dra/map.jpg');
    expect(refKey('./B/map.jpg')).toBe('b/map.jpg');
    expect(refKey('/B//map.jpg')).toBe('b/map.jpg');
    expect(refKey('map.jpg')).toBe(normRefName('map.jpg'));
    expect(refKey('')).toBe('');
  });
});

describe('R7 フォルダ付きの参考図', () => {
  beforeEach(() => load(['root/PHOTO/PIC/P1.jpg', 'root/A/map.jpg', 'root/B/map.jpg', 'root/PHOTO/PIC/P2.jpg'],
    { 'root/PHOTO/PIC/P1.jpg': ['B/map.jpg'], 'root/PHOTO/PIC/P2.jpg': ['A\\map.jpg'] }));
  test('書かれたフォルダの図を開く (別レビューの再現: B/map.jpg が A を開いていた)', () => {
    expect(refIndexOf(refKey('B/map.jpg'), ix('root/PHOTO/PIC/P1.jpg'))).toBe(ix('root/B/map.jpg'));
    expect(refIndexOf(refKey('A\\map.jpg'), ix('root/PHOTO/PIC/P2.jpg'))).toBe(ix('root/A/map.jpg'));
    expect(refIndexOf(refKey('./b/MAP.JPG'), ix('root/PHOTO/PIC/P1.jpg'))).toBe(ix('root/B/map.jpg'));
  });
  test('逆引き (関連の写真) も書かれた図だけに付く', () => {
    expect(refSourcesOf(AppState.files[ix('root/B/map.jpg')])).toEqual([ix('root/PHOTO/PIC/P1.jpg')]);
    expect(refSourcesOf(AppState.files[ix('root/A/map.jpg')])).toEqual([ix('root/PHOTO/PIC/P2.jpg')]);
    expect(AppState.refMissing).toEqual([]);
  });
  test('ファイルの鍵で引くと、そのファイルだけに当たる (札の基準)', () => {
    for (const id of ['root/A/map.jpg', 'root/B/map.jpg']) {
      const f = AppState.files[ix(id)];
      expect(refKeyOfFile(f)).toBe(id.slice(5).toLowerCase());
      expect(refIndexOf(refKeyOfFile(f), ix('root/PHOTO/PIC/P1.jpg'))).toBe(ix(id));
    }
  });
  test('名前だけで書かれ、同じ名前が 2 つあって決められなければ開かず、欠落として数える', () => {
    load(['root/PHOTO/PIC/P1.jpg', 'root/A/map.jpg', 'root/B/map.jpg'], { 'root/PHOTO/PIC/P1.jpg': ['map.jpg'] });
    expect(refIndexOf(refKey('map.jpg'), 0)).toBe(-1);
    expect(AppState.refMissing).toEqual(['map.jpg']);
    expect(refSourcesOf(AppState.files[1])).toEqual([]);
  });
  test('フォルダ付きでも同じ後ろのパスが 2 つあれば決めない', () => {
    load(['root/PHOTO/PIC/P1.jpg', 'root/X/B/map.jpg', 'root/Y/B/map.jpg'], { 'root/PHOTO/PIC/P1.jpg': ['B/map.jpg'] });
    expect(refIndexOf(refKey('B/map.jpg'), 0)).toBe(-1);
    expect(AppState.refMissing).toEqual(['B/map.jpg']);
  });
});

describe('R7 名前だけの参考図 (今までどおりのもの)', () => {
  test('同じ名前が 1 つなら、名前だけでもフォルダが違っていても開く', () => {
    load(['root/PHOTO/PIC/P1.jpg', 'root/PHOTO/DRA/D1.jpg'], { 'root/PHOTO/PIC/P1.jpg': ['D1.JPG', 'REF/D1.jpg'] });
    expect(refIndexOf(refKey('D1.JPG'), 0)).toBe(1);
    expect(refIndexOf(refKey('REF/D1.jpg'), 0)).toBe(1);   // 書かれたフォルダが違っても、名前が 1 つなら開く (0.148 からの扱い)
    expect(refSourcesOf(AppState.files[1])).toEqual([0]);
    expect(AppState.refMissing).toEqual([]);
  });
  test('同じ名前が 2 つあり、写真の隣の DRA (参考図のフォルダ) に 1 つなら、それ (実物の samples/成果品 と同じ形)', () => {
    load(['root/DRAWING/D0000001.SVG', 'root/PHOTO/DRA/D0000001.SVG', 'root/PHOTO/PIC/P0000002.JPG'],
      { 'root/PHOTO/PIC/P0000002.JPG': ['D0000001.SVG'] });
    expect(refIndexOf(refKey('D0000001.SVG'), 2)).toBe(1);
    expect(refSourcesOf(AppState.files[1])).toEqual([2]);
    expect(refSourcesOf(AppState.files[0])).toEqual([]);
    expect(AppState.refMissing).toEqual([]);
  });
  test('同梱されていない参考図は欠落として数える', () => {
    load(['root/PHOTO/PIC/P1.jpg'], { 'root/PHOTO/PIC/P1.jpg': ['None.jpg'] });
    expect(AppState.refMissing).toEqual(['None.jpg']);
  });
  test('成果品が 2 つのときは、同じ成果品の中から選ぶ (0.279・0.280 のまま)', () => {
    load(['root/K1/PHOTO/PIC/P1.jpg', 'root/K1/PHOTO/DRA/D1.jpg', 'root/K2/PHOTO/PIC/P1.jpg', 'root/K2/PHOTO/DRA/D1.jpg', 'root/K2/PHOTO/PIC/P2.jpg'],
      { 'root/K1/PHOTO/PIC/P1.jpg': ['D1.jpg'], 'root/K2/PHOTO/PIC/P1.jpg': ['D1.jpg'], 'root/K2/PHOTO/PIC/P2.jpg': ['D9.jpg'] }, ['root/K1/', 'root/K2/']);
    expect(refIndexOf(refKey('D1.jpg'), 0)).toBe(1);
    expect(refIndexOf(refKey('D1.jpg'), 2)).toBe(3);
    expect(refSourcesOf(AppState.files[1])).toEqual([0]);
    expect(refSourcesOf(AppState.files[3])).toEqual([2]);
    expect(AppState.refMissing).toEqual(['K2 の D9.jpg']);
  });
});

describe('R7 照合を使う所', () => {
  const src = (f: string) => fs.readFileSync(path.resolve(__dirname, '../../src/app', f), 'utf8');
  test('札・属性のボタン・右下のボタンは refKey で引く (ファイル名だけにしてから引かない)', () => {
    expect(src('shell/show-preview.ts')).toMatch(/refIndexOf\(refKey\(nm\), index\)/);
    expect(src('shell/start.ts')).toMatch(/const lowerName = refKey\(fileName\)/);
    expect(src('delivery/ref-strip.ts')).not.toMatch(/refIndexOf\(normRefName/);
  });
  test('信憑性確認の一覧・写真 1 枚の確認は参考図の照合を使わない (この直しで変わらない)', () => {
    for (const f of ['delivery/auth-list.ts', 'delivery/photo-auth.ts', 'delivery/tree-auth.ts']) expect(src(f)).not.toMatch(/refIndexOf|normRefName|refKey|refSourcesOf/);
  });
});
