// @vitest-environment happy-dom
// 【追加 0.604】コードレビュー_0602 の直しの試験のうち、画面の側のもの (R4 納品 ZIP・R5 KMZ・R6 印刷)。
// 入力は別レビューの台本 (reports/review-0602-additional-check.cjs) と同じ形。
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { TextView } from '../../src/app/formats/text/text-view';
import { ImageHold } from '../../src/app/shell/image-hold';
import { PrintUi } from '../../src/app/shell/print';
import { DataRead } from '../../src/app/formats/data/data-read';
import { VideoView } from '../../src/app/formats/media/video-view';

const unsupported = vi.hoisted(() => vi.fn());
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: unsupported, Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));   // 【変更 0.901】Reopen (読み直す) が増えた 【変更 0.902】CadEmpty (図形の無い図面の案内) が増えた
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => Buffer.from(s, 'utf8');

describe('R4 納品 ZIP の PRODUCT/ を外した後の重複', () => {
  test('PRODUCT の中のものを残し、外の同じパスは重複に数える (大文字小文字を区別しない)', async () => {
    const zip = new File([buildZip([
      { name: 'PRODUCT/INDEX_C.XML', data: B('<root/>'), method: 0 },
      { name: 'PHOTO/a.jpg', data: B('outside'), method: 0 },
      { name: 'PRODUCT/PHOTO/a.jpg', data: B('inside'), method: 0 },
      { name: 'photo/B.JPG', data: B('outside2'), method: 0 },
      { name: 'PRODUCT/PHOTO/b.jpg', data: B('inside2'), method: 0 },
      { name: 'chkres.pdf', data: B('pdf'), method: 0 },
    ])], 'delivery.zip');
    const r = await ZipDelivery.read(zip);
    const paths = r.files.map(f => f.customPath);
    expect(paths).toEqual(['delivery/INDEX_C.XML', 'delivery/PHOTO/a.jpg', 'delivery/PHOTO/b.jpg', 'delivery/chkres.pdf']);
    expect(await r.files[1].text()).toBe('inside');
    expect(await r.files[2].text()).toBe('inside2');
    expect(r.notes).toEqual(['同じパスの重複 2 件は最初のものだけ開きました']);
  });
});

describe('R5 KMZ の読めなかった知らせ', () => {
  test('kmzBytes は共有の loadNote を書かず、{ bytes, note } で返す', async () => {
    TextView.loadNote = '';
    const bad = await TextView.kmzBytes(new File([B('not a zip')], 'old.kmz'));
    expect(bad.note).toBe('KMZ を読めませんでした');
    expect(new TextDecoder().decode(bad.bytes)).toMatch(/^KMZ を読めませんでした: /);
    expect(TextView.loadNote).toBe('');
    const good = await TextView.kmzBytes(new File([buildZip([{ name: 'doc.kml', data: B('<kml><Document/></kml>') }])], 'new.kmz'));
    expect(good.note).toBe('');
    expect(new TextDecoder().decode(good.bytes)).toBe('<kml><Document/></kml>');
  });
  test('load は古い読み込みかを確かめた後で loadNote に入れる', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/app/formats/text/text-view.ts'), 'utf8');
    const body = src.slice(src.indexOf('  async load('), src.indexOf('  async kmzBytes('));
    const stale = body.indexOf('if (isPreviewStale(token) || seq !== TextView.seq) return;');
    expect(stale).toBeGreaterThan(0);
    expect(body.indexOf('TextView.loadNote = got.note;')).toBeGreaterThan(stale);
    expect(src.slice(src.indexOf('  async kmzBytes(')).split('\n').slice(0, 12).join('\n')).not.toMatch(/TextView\.loadNote =/);
  });
});

describe('R6 前の写真を残している間の印刷', () => {
  const fd: any = { name: 'B.tif', type: 'image' };
  afterEach(() => { ImageHold.holding = 0; vi.restoreAllMocks(); document.body.innerHTML = ''; });
  const setup = () => {
    document.body.innerHTML = '<img id="view-image" src="blob:previous-A">';
    ImageHold.holding = 7;
  };
  test('ブラウザーの印刷 (同期の準備) は準備せず、画面の札と同じ言葉で知らせる', () => {
    setup();
    expect(PrintUi.prepareImageSync({ kind: 'image', fd } as any)).toBe(false);
    expect(document.getElementById('toast-container')?.textContent).toContain('読み込み中です (薄く見えているのは前の写真)');
  });
  test('パネルの印刷の準備も始めない', async () => {
    setup();
    await expect(PrintUi.prepareImage({ kind: 'image', fd } as any)).rejects.toMatchObject({ name: 'PrintHolding' });
  });
  test('パネルの「印刷」は準備に入らずに知らせる', async () => {
    setup();
    vi.spyOn(PrintUi, 'current').mockReturnValue({ kind: 'image', fd } as any);
    const prep = vi.spyOn(PrintUi, 'prepareImage');
    await PrintUi.run();
    expect(prep).not.toHaveBeenCalled();
    expect(PrintUi.busy).toBeFalsy();
    expect(document.getElementById('toast-container')?.textContent).toContain('表示されてから印刷してください');
  });
});

// ---- 第 3 回の別レビュー (reports/コードレビュー_Qolédé0602_第3回_20261106.md) ------------------------------
describe('R8 JSON の字下げで数の字面を変えない', () => {
  test('安全な整数を超える数・小数・指数・文字列の中の記号をそのまま写す', () => {
    const src = '{"id":9007199254740993,"f":0.1000,"e":1E+400,"s":"a,b:{[\\"]}","a":[],"o":{},"n":[1,{"x":null}],"t":true}';
    const out = DataRead.pretty(src, 'json') as string;
    expect(out).toContain('"id": 9007199254740993');
    expect(out).toContain('"f": 0.1000');
    expect(out).toContain('"e": 1E+400');
    expect(out).toContain('"s": "a,b:{[\\"]}"');
    // 数以外は JSON.stringify(…, null, 2) と同じ形
    const plain = '{"a":[],"o":{},"n":[1,{"x":null}],"t":true,"u":"\u3042"}';
    expect(DataRead.pretty(plain, 'json')).toBe(JSON.stringify(JSON.parse(plain), null, 2).replace('"あ"', '"\u3042"'));
    expect(DataRead.pretty('{"a":', 'json')).toBeNull();
    expect(DataRead.pretty('﻿ [ 1 , 2 ] ', 'json')).toBe('[\n  1,\n  2\n]');
  });
});

describe('R9 動画の読み込み待ちが終わった後のエラー', () => {
  afterEach(() => { vi.useRealTimers(); VideoView.dispose(); document.body.innerHTML = ''; });
  const setup = () => {
    document.body.innerHTML = '<video id="view-video"></video>';
    return document.getElementById('view-video') as HTMLVideoElement;
  };
  test('20 秒の待ちが終わった後に再生できないと分かっても、案内を出す', async () => {
    vi.useFakeTimers();
    const el = setup();
    const p = VideoView.load({ name: 'slow.mp4' } as any, 'blob:video', () => true);
    vi.advanceTimersByTime(20000);
    await p;
    expect(el.style.display).toBe('block');
    el.dispatchEvent(new Event('error'));
    expect(el.style.display).toBe('none');
    expect(unsupported).toHaveBeenCalledTimes(1);
    expect(VideoView.detach).toBeNull();
  });
  test('次の動画へ移ったら、前の動画の見張りは外す', async () => {
    vi.useFakeTimers();
    unsupported.mockClear();
    const el = setup();
    const p = VideoView.load({ name: 'a.mp4' } as any, 'blob:a', () => true);
    vi.advanceTimersByTime(20000);
    await p;
    VideoView.dispose();
    expect(VideoView.detach).toBeNull();
    el.dispatchEvent(new Event('error'));
    expect(unsupported).not.toHaveBeenCalled();
  });
});
