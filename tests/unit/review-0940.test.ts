// @vitest-environment happy-dom
// 【追加 0.940】0.938 の追加レビュー (938-05) の直しを確かめる。
import { describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/02-app-state';
import { FileOrder } from '../../src/app/47-file-order';
import { dateKeyOf } from '../../src/app/47-tree-sort';
import type { FileRec } from '../../src/app/02-file-rec';
import type { SortMeta } from '../../src/app/47-tree-sort';

describe('938-05 日付順: その日の写真が 1 件でも、同じ日に更新日時で並ぶファイルがあれば EXIF の時刻を読む', () => {
  test('1 件の日でも読む日・読まない日', async () => {
    document.body.innerHTML = '<div id="sidebar"></div><div id="file-tree"></div>';
    document.getElementById('sidebar')!.prepend(FileOrder.buildUi());
    const blob = (t: string) => new File([t], 'x.jpg');
    const ids = ['rec.jpg', 'morning.jpg', 'evening.jpg', 'alone.jpg'];
    const recs: FileRec[] = ids.map(id => ({ id, name: id, type: 'image', file: blob(id), attrHtml: '', tooltip: '', hasRef: false, refFiles: [], smartLabel: id }));
    AppState.files = recs;
    AppState.fileIdMap = new Map(recs.map((r, i) => [r.id, i]));
    const meta = new Map<string, SortMeta>([
      ['rec.jpg', { name: 'rec.jpg', scanOrder: 0, profile: 'photo', day: Date.UTC(2026, 10, 22), mtime: new Date(2026, 10, 21, 12).getTime() } as SortMeta],
      ['morning.jpg', { name: 'morning.jpg', scanOrder: 1, mtime: new Date(2026, 10, 22, 8).getTime() }],
      ['evening.jpg', { name: 'evening.jpg', scanOrder: 2, mtime: new Date(2026, 10, 22, 22).getTime() }],
      ['alone.jpg', { name: 'alone.jpg', scanOrder: 3, profile: 'photo', day: Date.UTC(2026, 10, 25) } as SortMeta],   // 同じ日に更新日時で並ぶファイルが無い
    ]);
    const read: string[] = [];
    FileOrder.exifReader = u8 => { read.push(new TextDecoder().decode(u8)); return '2026:11:22 20:00:00'; };
    try { localStorage.removeItem(FileOrder.KEY); } catch (e) { /* 無くてよい */ }
    FileOrder.setData(meta);
    await FileOrder.ensureExif();
    expect(read).toEqual(['rec.jpg']);   // 0.939 までは読まなかった
    expect(meta.get('rec.jpg')!.exifTime).toBe(20 * 3600);
    expect(meta.get('alone.jpg')!.exifTime).toBeNull();
    const k = (id: string) => dateKeyOf(meta.get(id))!;
    expect(k('morning.jpg')).toBeLessThan(k('rec.jpg'));   // 朝 8 時 → 20 時の写真 → 夜 22 時
    expect(k('rec.jpg')).toBeLessThan(k('evening.jpg'));
    FileOrder.exifReader = null;
  });
});
