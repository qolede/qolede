// @vitest-environment happy-dom
// 【追加 0.697】0.653 のレビューの X27・X41・X42 と、0.701 のレビューの SVG 写真レイヤの複数画像。画面の状態。
// 入力はレビューの台本 (reports/review-0653-navhold-busy-check.cjs・review-0653-auth-summary-check.cjs・
// review-0701-svg-auth-extra-image-check.mjs) と同じ形。X37・X40 は台本を 0.697 の配布 HTML に当てて確かめた。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { NavHold } from '../../src/app/shell/navigation';
import { AuthList } from '../../src/app/delivery/auth-list';
import type { AuthRow } from '../../src/app/delivery/auth-list';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import type { AuthResult } from '../../src/app/delivery/photo-auth';
import { StatusBar } from '../../src/app/shell/status-bar';
import type { FileRec } from '../../src/app/base/file-rec';

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('X41 送りの古い要求が新しい要求の描画待ちを解かない', () => {
  test('右・左と押して右が先に終わっても、左の自動の繰り返しは捨てる', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { cb(0); return 0; });
    const calls: number[] = [], ends: Array<() => void> = [];
    const keep = NavHold.step, mode = NavHold.mode;
    NavHold.step = (dir: number) => { calls.push(dir); return new Promise<unknown>(r => ends.push(() => r(undefined))); };
    NavHold.mode = 'show'; NavHold.busy = false;
    try {
      NavHold.key(1, false);
      NavHold.key(-1, false);
      ends[0]();
      await Promise.resolve(); await Promise.resolve();
      NavHold.key(-1, true);
      expect(calls).toEqual([1, -1]);
      expect(NavHold.busy).toBe(true);
      ends[1]();
      await Promise.resolve(); await Promise.resolve();
      expect(NavHold.busy).toBe(false);
      NavHold.key(-1, true);
      expect(calls).toEqual([1, -1, -1]);
    } finally { NavHold.step = keep; NavHold.mode = mode; NavHold.busy = false; }
  });
});

describe('X42 読めなかった写真を対象外と分けて数える', () => {
  test('対象外 1 件・読めません 1 件', () => {
    document.body.innerHTML = '<div id="auth-summary"></div><button id="auth-print"></button><div id="auth-body"></div>';
    const row = (status: string, note: string): AuthRow => ({ idx: 0, path: 'PHOTO/PIC/a.jpg', r: { status, note } as AuthResult, file: new File([], 'a.jpg'), sec: 1, heads: [], title: '' });
    const keep = AuthList.rows;
    AuthList.rows = [row('none', 'Exif がありません'), row('error', 'JPEGとして読めません')];
    try {
      try { AuthList.render(); } catch (e) { /* 表の本体の描画はこの試験では見ない */ }
      expect(document.getElementById('auth-summary')?.textContent).toContain('全 2 件 ・ OK 0 ・ NG 0 ・ 対象外 1 ・ 読めません 1');
    } finally { AuthList.rows = keep; }
  });
});

describe('X27 フォルダへ移った後に前のファイルの詳細が戻らない', () => {
  test('読み終える前にフォルダを選ぶと、詳細は空のまま', async () => {
    document.body.innerHTML = '<div id="sb-detail"></div>';
    let finish: (s: string) => void = () => {};
    vi.spyOn(StatusBar, '_build').mockImplementation(() => new Promise<string>(r => { finish = r; }));
    const file = { id: 'f1', name: 'a.jpg', type: 'image', file: new File([], 'a.jpg') } as unknown as FileRec;
    const folder = { id: 'd1', name: 'PHOTO', type: 'folder' } as unknown as FileRec;
    StatusBar._cache.delete('f1');
    StatusBar._detail(file);
    StatusBar._detail(folder);
    finish('種類 JPEG | 画素数 4000x3000');
    await Promise.resolve(); await Promise.resolve();
    expect(document.getElementById('sb-detail')?.textContent).toBe('');
  });
});

describe('SVG 写真レイヤの 1 枚目のほかに描かれるもの', () => {
  const JPEG = 'data:image/jpeg;base64,/9j/2Q==';
  const svg = (inner: string) => new DOMParser().parseFromString(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g id="dcp_org_img">' + inner + '</g></svg>', 'image/svg+xml');
  test('1 枚だけなら 0、重ねた画像・図形の数を数える', () => {
    expect(PhotoAuth.svgJpeg(svg('<image href="' + JPEG + '"/>'), 'dcp_org_img')?.extra).toBe(0);
    expect(PhotoAuth.svgJpeg(svg('<image href="' + JPEG + '"/><image xlink:href="' + JPEG + '"/>'), 'dcp_org_img')?.extra).toBe(1);
    expect(PhotoAuth.svgJpeg(svg('<image href="' + JPEG + '"/><rect width="9" height="9"/><text>x</text>'), 'dcp_org_img')?.extra).toBe(2);
  });
});
