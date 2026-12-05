// @vitest-environment happy-dom
// 【追加 0.786】0.680・0.701 のレビューの画面・操作 (検索欄の IME の予約・動画の見出しの後のエラー・CAD レイヤの「単独」・
// 縮小画像の予約の大きさ・写真の照合の範囲・写真の切り替え中の直接印刷)。レビューの台本は 0.762 からの組み立てでは中を
// 取り出せないので、同じ条件をここで作る
import { afterEach, describe, expect, test, vi } from 'vitest';

// shell/toolbar は読み込むときに #custom-tooltip を引くので、先に部品を置く
vi.hoisted(() => {
  document.body.innerHTML = ['attr-toggle-btn', 'overlay-attr', 'layer-toggle-btn', 'fullscreen-btn', 'tb-search-clear', 'nav-prev', 'nav-next', 'custom-tooltip', 'overlay-help']
    .map(id => '<div id="' + id + '"></div>').join('') + '<input id="tb-search">';
});
const unsupported = vi.hoisted(() => vi.fn());
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: unsupported, Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));   // 【変更 0.901】Reopen (読み直す) が増えた 【変更 0.902】CadEmpty (図形の無い図面の案内) が増えた

import { AppState } from '../../src/app/base/app-state';
import { ImageHold } from '../../src/app/shell/image-hold';
import { TreeView } from '../../src/app/shell/tree-view';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { LayerPanel } from '../../src/app/shell/layer-page-bars';
import { Gallery } from '../../src/app/shell/gallery';
import { initToolbar } from '../../src/app/shell/toolbar';
import { PrintUI } from '../../src/app/shell/print';
import { VideoView } from '../../src/app/formats/media/video-view';

describe('ファイルツリーの検索と IME', () => {
  test('変換の前に予約した検索は、変換が始まったら行わない。確定したら確定した語で探す', () => {
    vi.useFakeTimers();
    try {
      initToolbar();
      (TreeView as any).rootEl = document.createElement('div');
      const filter = vi.spyOn(TreeView, 'filter').mockImplementation(() => undefined as any);
      const si = document.getElementById('tb-search') as HTMLInputElement;
      si.value = 'a';
      si.dispatchEvent(new Event('input'));
      si.dispatchEvent(new Event('compositionstart'));
      si.value = 'beta';   // 変換中の未確定の文字
      si.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(300);
      expect(filter).not.toHaveBeenCalled();
      si.value = 'ベータ';
      si.dispatchEvent(new Event('compositionend'));
      expect(filter).toHaveBeenCalledTimes(1);
      expect(filter).toHaveBeenCalledWith('ベータ');
      si.value = 'x';   // ふつうの入力は今までどおり 150 ms 後
      si.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(200);
      expect(filter).toHaveBeenLastCalledWith('x');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      (TreeView as any).rootEl = null;
    }
  });
});

describe('動画の見出しを読んだ後のエラー', () => {
  afterEach(() => { VideoView.dispose(); document.getElementById('view-video')?.remove(); unsupported.mockClear(); });
  const setup = () => {
    const v = document.createElement('video');
    v.id = 'view-video';
    document.body.appendChild(v);
    Object.defineProperty(v, 'videoWidth', { value: 640, configurable: true });
    Object.defineProperty(v, 'videoHeight', { value: 480, configurable: true });
    return v;
  };
  test('見出しを読めた後に再生できなくなっても、案内を出す', async () => {
    const el = setup();
    const p = VideoView.load({ name: 'a.mp4' } as any, 'blob:a', () => true);
    el.dispatchEvent(new Event('loadedmetadata'));
    await p;
    expect(VideoView.info).toMatchObject({ width: 640, height: 480 });
    expect(VideoView.detach).not.toBeNull();   // エラーの見張りは残す
    el.dispatchEvent(new Event('error'));
    expect(unsupported).toHaveBeenCalledTimes(1);
    expect(el.style.display).toBe('none');
    expect(VideoView.detach).toBeNull();
  });
  test('次の動画へ移ったら、前の動画のエラーでは案内しない', async () => {
    const el = setup();
    const p = VideoView.load({ name: 'a.mp4' } as any, 'blob:a', () => true);
    el.dispatchEvent(new Event('loadedmetadata'));
    await p;
    VideoView.dispose();
    el.dispatchEvent(new Event('error'));
    expect(unsupported).not.toHaveBeenCalled();
  });
});

describe('CAD レイヤの「単独」', () => {
  test('名前の付いたボタンで、チェックボックスの label の外にあり、押すとそのレイヤだけにしてフォーカスを残す', () => {
    const el = document.createElement('div');
    el.id = 'overlay-layers';
    document.body.appendChild(el);
    const setAll = vi.fn();
    const srcBak = LayerPanel.src;
    (LayerPanel as any).src = () => ({ infos: () => [{ key: 'A', name: '壁', visible: true, count: 2, hex: null }, { key: 'B', name: '柱', visible: true, count: 1, hex: null }], setAll });
    try {
      LayerPanel.init();
      LayerPanel.render();
      const btns = el.querySelectorAll<HTMLButtonElement>('button.lp-solo');
      expect(btns.length).toBe(2);
      expect(btns[1].getAttribute('aria-label')).toBe('柱 だけを表示');
      expect(btns[1].closest('label')).toBeNull();
      expect(btns[1].tabIndex).toBe(0);
      btns[1].focus();
      btns[1].click();
      const kd = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
      const outer = vi.fn();
      window.addEventListener('keydown', outer);
      el.querySelectorAll<HTMLButtonElement>('button.lp-solo')[1].dispatchEvent(kd);
      window.removeEventListener('keydown', outer);
      expect(outer).not.toHaveBeenCalled();   // Space はファイルの送りへ渡さない
      expect(setAll).toHaveBeenCalledWith(false, 'B');
      expect((document.activeElement as HTMLElement).dataset.solo).toBe('B');
    } finally {
      (LayerPanel as any).src = srcBak;
      el.remove();
    }
  });
});

describe('縮小画像の作り直しの予約', () => {
  test('待っている予約があれば、二重に積まずに今の大きさへ直す', () => {
    const c = document.createElement('div');
    c.id = 'gallery-container';
    const cv = document.createElement('canvas') as any;
    cv.__fileIndex = 0;
    cv.__renderedPx = 100;
    c.appendChild(cv);
    document.body.appendChild(c);
    const filesBak = AppState.files;
    AppState.files = [{ id: 'a', name: 'a.pdf', type: 'doc', file: new File(['x'], 'a.pdf') } as any];
    AppState.thumbQueue = [{ url: null, canvas: cv, fileData: AppState.files[0], px: 200, gen: AppState.galleryGeneration } as any];
    AppState.isThumbProcessing = true;   // 列は進めない
    const px = vi.spyOn(Gallery, 'thumbPx').mockReturnValue(700);
    try {
      Gallery.rerenderThumbs();
      expect(AppState.thumbQueue.length).toBe(1);
      expect(AppState.thumbQueue[0].px).toBe(700);
      px.mockReturnValue(110);   // 描いた大きさ (100) に近くても、予約は今の大きさにする
      Gallery.rerenderThumbs();
      expect(AppState.thumbQueue[0].px).toBe(110);
    } finally {
      px.mockRestore();
      AppState.thumbQueue = [];
      AppState.isThumbProcessing = false;
      AppState.files = filesBak;
      c.remove();
    }
  });
});

describe('写真の照合の範囲', () => {
  // Exif の IFD0 に向き (0x0112) を 1 つだけ持つ APP1 区画 (リトルエンディアン)
  const exifSeg = (orient: number) => {
    const t = [0x49, 0x49, 0x2A, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orient, 0, 0, 0, 0, 0, 0, 0];
    return new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...t]);
  };
  test('Exif の向きを読む', () => {
    expect((PhotoAuth.exifRaw([exifSeg(6)]) as any).orient).toBe(6);
  });
  test('照合した写真には、向きなどが対象外であることを書く', async () => {
    const chk = vi.spyOn(PhotoAuth, 'check').mockResolvedValue({ status: 'ok', imgOk: true, dateOk: true, orient: 6 } as any);
    try {
      const h = await PhotoAuth.html({ name: 'p.jpg', file: new File(['x'], 'p.jpg') } as any);
      expect(h).toContain('照合の範囲');
      expect(h).toContain('向き (Exif の Orientation) などほかの情報は照合の対象外です');
      expect(h).toContain('6: 90° 回転');
      chk.mockResolvedValue({ status: 'none', note: '値がありません' } as any);
      expect(await PhotoAuth.html({ name: 'p.jpg', file: new File(['x'], 'p.jpg') } as any)).not.toContain('照合の範囲');
    } finally { chk.mockRestore(); }
  });
});

describe('写真の切り替え中のブラウザーの直接印刷', () => {
  afterEach(() => { ImageHold.holding = 0; vi.restoreAllMocks(); PrintUI.cleanup(); });
  test('準備できなければ、画面ではなく「印刷できませんでした」の 1 枚を印刷させる (ファイル名も載せない)', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const img = document.createElement('img');
    img.id = 'view-image';
    img.src = 'blob:previous-A';
    document.body.appendChild(img);
    PrintUI.root = root;
    ImageHold.holding = 7;
    vi.spyOn(PrintUI, 'current').mockReturnValue({ kind: 'image', fd: { name: 'next-B.jpg', type: 'image' } } as any);
    PrintUI.prepareSync();
    expect(PrintUI.prepared).toBe(true);
    expect(root.textContent).toContain('写真を印刷できませんでした');
    expect(root.textContent).not.toContain('next-B');
    expect(root.querySelector('img')).toBeNull();
    expect(document.documentElement.classList.contains('qd-printing')).toBe(true);
    PrintUI.cleanup();
    expect(document.documentElement.classList.contains('qd-printing')).toBe(false);
    root.remove();
    img.remove();
  });
});
