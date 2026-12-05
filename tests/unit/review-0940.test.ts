// @vitest-environment happy-dom
// 【追加 0.940】0.938 の追加レビュー (938-05) の直しを確かめる。
import { describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { FileOrder } from '../../src/app/shell/file-order';
import { dateKeyOf } from '../../src/app/shell/tree-sort';
import type { FileRec } from '../../src/app/base/file-rec';
import type { SortMeta } from '../../src/app/shell/tree-sort';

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

describe('939-01 日付順: 夏時間の始まりで存在しない時刻の写真も、時計の読みの順に並ぶ', () => {
  test('ニューヨークの 3 月 8 日: 01:55 → 02:50 → 02:55 → 03:10', async () => {
    const { localEpochOf } = await import('../../src/app/shell/tree-sort');
    const old = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const day = Date.UTC(2026, 2, 8);
      const k = (h: number, m: number, s = 0) => localEpochOf(day, h * 3600 + m * 60 + s);
      expect(new Date(2026, 2, 8, 2, 50).getHours()).toBe(3);   // 時刻帯が効いていることの確認 (02:50 は存在しない)
      const ks = [k(1, 55), k(1, 59, 58), k(2, 0), k(2, 50), k(2, 50, 1), k(2, 55), k(3, 0), k(3, 10)];
      for (let i = 1; i < ks.length; i++) expect(ks[i]).toBeGreaterThan(ks[i - 1]);   // 0.942 までは 02:50 が 03:10 の後
      expect(k(3, 0)).toBe(Date.parse('2026-03-08T07:00:00Z'));
      expect(k(1, 55)).toBe(Date.parse('2026-03-08T06:55:00Z'));
      // 夏時間の終わり (同じ読みが 2 回ある日) と、ふつうの日は今までどおり
      expect(localEpochOf(Date.UTC(2026, 10, 1), 3 * 3600)).toBe(Date.parse('2026-11-01T08:00:00Z'));
      expect(localEpochOf(Date.UTC(2026, 6, 7), 10 * 3600)).toBe(new Date(2026, 6, 7, 10).getTime());
    } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
  });
});

describe('939-02 写真の倍率: 範囲の外にいるときも、範囲へ戻る向きの操作は受け付ける', () => {
  test('226 倍から縮小できる。80 倍を超える拡大・0.05 倍を下回る縮小は断る', async () => {
    const { ImageView } = await import('../../src/app/shell/gallery');
    const el = document.createElement('img');
    el.id = 'view-image';
    document.body.appendChild(el);
    const oldState = AppState.imgState;
    (AppState as any).imgState = { scale: 226, tx: 0, ty: 0, fit: 'height' };
    try {
      ImageView.zoomBy(0.8);
      expect((AppState.imgState as any).scale).toBeCloseTo(180.8);   // 0.942 までは 226 のまま
      ImageView.zoomBy(1.25);
      expect((AppState.imgState as any).scale).toBeCloseTo(180.8);   // 外へさらに出る向きは断る
      (AppState.imgState as any).scale = 70;
      ImageView.zoomBy(1.25);
      expect((AppState.imgState as any).scale).toBe(70);
      (AppState.imgState as any).scale = 0.05;
      ImageView.zoomBy(0.8);
      expect((AppState.imgState as any).scale).toBe(0.05);
      ImageView.zoomBy(1.25);
      expect((AppState.imgState as any).scale).toBeCloseTo(0.0625);
      await new Promise(r => setTimeout(r, 50));   // 予約した描き直しが済むのを待つ
    } finally { el.remove(); (AppState as any).imgState = oldState; }
  });
});

describe('Q42-02 DXF の $DWGCODEPAGE: 数字でない名前も DXF 用の表で引く', () => {
  test('dxfCharset', async () => {
    const { DwgHelpers } = await import('../../src/cad-engine/06-dwg-helpers');
    expect(DwgHelpers.dxfCharset('ANSI_932')).toBe('shift_jis');
    expect(DwgHelpers.dxfCharset('DOS932')).toBe('shift_jis');   // 0.943 までは windows-1252
    expect(DwgHelpers.dxfCharset('sjis')).toBe('shift_jis');
    expect(DwgHelpers.dxfCharset('GBK')).toBe('gbk');
    expect(DwgHelpers.dxfCharset('BIG5')).toBe('big5');
    expect(DwgHelpers.dxfCharset('ANSI_1251')).toBe('windows-1251');
    expect(DwgHelpers.dxfCharset('DOS437')).toBe('windows-1252');
    expect(DwgHelpers.dxfCharset('UTF8')).toBe('utf-8');
    for (const cs of ['shift_jis', 'gbk', 'big5', 'euc-kr', 'euc-jp']) expect(() => new TextDecoder(cs)).not.toThrow();
  });
});

describe('Q42-04 DWG の展開: 写す元が出力の先頭より前を指すときは 0 で埋め、読めなかった所として数える', () => {
  test('decompress', async () => {
    const { DwgDecompressor } = await import('../../src/cad-engine/06-dwg-bits');
    const { ParseWarn } = await import('../../src/cad-engine/00-model');
    ParseWarn.reset();
    // リテラル 4 バイト (0x01) の後、3 バイトを写す参照 (0x41) が、出力 4 バイトより遠い所 (1020 バイト前) を指す。続けてリテラル 1 バイト、終わり (0x11)
    const out = DwgDecompressor.decompress(new Uint8Array([0x01, 1, 2, 3, 4, 0x41, 0xff, 9, 0x11]), 8);
    expect(Array.from(out)).toEqual([1, 2, 3, 4, 0, 0, 0, 9]);
    expect(ParseWarn.count).toBeGreaterThan(0);
    ParseWarn.reset();
  });
});
