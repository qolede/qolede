// @vitest-environment happy-dom
// 【追加 0.780】0.653 のレビューの X23 と、0.680 のレビューの TIFF のページ切り替え中の画像の操作・TIFF の予約タイマー。
// 入力はレビューの台本 (reports/review-0653-…・review-0680-tiff-pending-zoom-check.cjs・review-0680-tiff-queued-old-timer.cjs) と同じ形。
// デコーダーは試験用の偽物 (呼ばれるたびに待ちを作り、外から成功・失敗させる)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const pend = vi.hoisted(() => ({ list: [] as Array<{ page: number; file: string; ok: () => void; ng: () => void }> }));
vi.mock('../../src/app/formats/image/tiff-queue', () => ({
  decodeTiffPage: (file: File, page: number) => new Promise((res, rej) => {
    pend.list.push({ page, file: file.name, ok: () => res({ url: 'blob:' + file.name + page, pageCount: 3, pageIndex: page, width: 10, height: 10 }), ng: () => rej(new Error('壊れたページ')) });
  }),
}));
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: () => {}, Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));   // 【変更 0.901】Reopen (読み直す) が増えた 【変更 0.902】CadEmpty (図形の無い図面の案内) が増えた

import { PageBar } from '../../src/app/shell/layer-page-bars';
import { TiffPager, TiffPageSource } from '../../src/app/formats/image/tiff-pager';
import { AppState } from '../../src/app/base/app-state';
import type { FileRec } from '../../src/app/base/file-rec';

const tick = () => new Promise(r => setTimeout(r, 0));
const rec = (name: string) => ({ id: 'root/' + name, name, type: 'image', file: new File([], name) }) as unknown as FileRec;
let img: HTMLImageElement;
beforeEach(() => {
  document.body.innerHTML = '<div id="page-bar"><button id="pb-prev"></button><input id="pb-input"><span id="pb-total"></span><button id="pb-next"></button></div><img id="view-image">';
  img = document.getElementById('view-image') as HTMLImageElement;
  pend.list = [];
  Object.assign(TiffPager, { busy: false, want: -1, index: 0, count: 0, loading: -1, fileData: null });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('X23 予約したページの読み込みの失敗', () => {
  test('2 ページ目の読み込み中に 1 ページ目を予約し、予約先が失敗しても、帯は表示中の 2 ページ目に戻る', async () => {
    const a = rec('A.tif');
    const p0 = TiffPager.load(a, 0, img); pend.list[0].ok(); await p0;
    const go = TiffPager.go(1);
    await tick();
    TiffPager.go(0);   // 読み込み中なので予約
    expect(TiffPageSource.index()).toBe(0);
    pend.list[1].ok(); await go; await tick();
    expect(pend.list.length).toBe(3);   // 予約先 (1 ページ目) を読みにいく
    PageBar.src = TiffPageSource as any;
    const spy = vi.spyOn(PageBar, 'update').mockImplementation(() => {});
    pend.list[2].ng(); await tick(); await tick();
    expect(spy).toHaveBeenCalled();   // 0.759 までは失敗の後に帯を描き直さなかった
    expect(TiffPager.index).toBe(1);
    expect(TiffPageSource.index()).toBe(1);
  });
});

describe('TIFF の予約タイマー', () => {
  test('予約の後で別の TIFF へ移ったら、古い予約を新しい TIFF で開かない', async () => {
    const a = rec('A.tif'), b = rec('B.tif');
    const p0 = TiffPager.load(a, 0, img); pend.list[0].ok(); await p0;
    const go = TiffPager.go(1); await tick();
    TiffPager.go(2);   // 予約
    pend.list[1].ok(); await go;   // finally でタイマーが登録される
    AppState.previewToken++;   // 別のファイルへ
    const pb = TiffPager.load(b, 0, img, AppState.previewToken); pend.list[pend.list.length - 1].ok(); await pb;
    await tick(); await tick();
    expect(pend.list.map(x => x.file + ':' + x.page)).toEqual(['A.tif:0', 'A.tif:1', 'B.tif:0']);   // 0.759 までは B.tif:2 も読んだ
  });
});

describe('ページ切り替え中の画像の操作', () => {
  test('読み込みを待つ間の拡大・移動を、完了のときに古い控えで戻さない', async () => {
    const a = rec('A.tif');
    const p0 = TiffPager.load(a, 0, img); pend.list[0].ok(); await p0;
    AppState.imgState = { scale: 2, tx: 10, ty: 0 } as any;
    const go = TiffPager.go(1); await tick();
    AppState.imgState.scale = 4; AppState.imgState.tx = 50;   // 待つ間の操作
    pend.list[1].ok(); await go;
    expect([AppState.imgState.scale, AppState.imgState.tx]).toEqual([4, 50]);   // 0.759 までは 2・10 に戻った
  });
});
