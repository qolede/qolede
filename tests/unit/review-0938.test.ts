// @vitest-environment happy-dom
// 【追加 0.938】0.923・0.936・0.937 の追加レビュー (923-01〜04、936-01・02、937-01〜08) と、0.937 の Fable 5.2 レビュー (A1〜A5、B1〜B7) の直しの試験
import { afterEach, describe, expect, test } from 'vitest';
import { InitialFit, NativePdfBar } from '../../src/app/base/view-prefs';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { localEpochOf, dateKeyOf } from '../../src/app/shell/tree-sort';
import { LayerPanel } from '../../src/app/shell/layer-page-bars';
import { PanelPlace } from '../../src/app/shell/panel-place';

afterEach(() => { document.body.innerHTML = ''; InitialFit.current = 'both'; InitialFit.last = null; });

// 1 ページの PDF の文字 (中身は寸法の読み取りに要る所だけ)
function pdf(pageDict: string, pagesDict = '', extra = '') {
  return '%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 ' + pagesDict + ' >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R ' + pageDict + ' >> endobj\n' + extra +
    'trailer << /Root 1 0 R >>\n%%EOF';
}
describe('937-03・937-04 標準PDFの 1 ページ目の大きさ', () => {
  test('CropBox (ページ・親から受け継ぐもの) で見える範囲を決め、MediaBox の中に切り詰める', () => {
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300]'))).toEqual({ w: 800, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox [10 0 330 300]'))).toEqual({ w: 320, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300]', '/CropBox [0 0 320 300]'))).toEqual({ w: 320, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox [-100 -100 2000 2000]'))).toEqual({ w: 800, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox [0 0 800 300] /CropBox [0 0 320 300] /Rotate 90'))).toEqual({ w: 300, h: 320 });
  });
  test('MediaBox・CropBox が別のオブジェクトの配列でも読む', () => {
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox 5 0 R', '', '5 0 obj [0 0 800 300] endobj\n'))).toEqual({ w: 800, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/CropBox 6 0 R', '/MediaBox 5 0 R', '5 0 obj [0 0 800 300] endobj\n6 0 obj [0 0 320 300] endobj\n'))).toEqual({ w: 320, h: 300 });
    expect(PdfFacts.pageSizeOf(pdf('/MediaBox 9 0 R'))).toBeNull();   // 参照の先が読めなければ分からない
  });
});

describe('937-08 日付順: XML・EXIF の日時と更新日時を同じ基準で比べる', () => {
  // 【変更 0.939】基準を本物の時刻にそろえた (938-02)。0.938 は更新日時を時計の読みに直していた
  test('XML の日付 + EXIF の時刻は、この PC の時刻帯の日時として本物の時刻に直す。更新日時はそのまま', () => {
    const t = new Date(2026, 10, 23, 1, 0).getTime();   // この PC の時計で 11 月 23 日 1 時
    expect(dateKeyOf({ name: 'a', scanOrder: 0, mtime: t })).toBe(t);
    expect(localEpochOf(Date.UTC(2026, 10, 22), 18 * 3600)).toBe(new Date(2026, 10, 22, 18, 0).getTime());
    // 翌日の未明に更新したファイルは、前日の夕方の写真より後
    expect(t).toBeGreaterThan(localEpochOf(Date.UTC(2026, 10, 22), 18 * 3600));
  });
});

describe('923-04 写真の欄で描く TIFF も、PDFium で描く TIFF と同じ種類で引き継ぐ', () => {
  test('imageKind', () => {
    expect([InitialFit.imageKind('A.TIF'), InitialFit.imageKind('a.tiff'), InitialFit.imageKind('a.jpg'), InitialFit.imageKind(null)]).toEqual(['tiff', 'tiff', 'image', 'image']);
    InitialFit.current = 'keep';
    InitialFit.last = { kind: 'tiff', mode: null, scale: 1.71 };
    expect(InitialFit.pick(InitialFit.imageKind('b.tif'))).toEqual({ mode: 'scale', scale: 1.71 });
    expect(InitialFit.pick(InitialFit.imageKind('b.jpg'))).toEqual({ mode: 'scale', scale: 1.71 });   // 【変更 0.939】写真と TIFF は同じ仲間 (C3)
    expect(InitialFit.pick('pdf').mode).not.toBe('scale');
  });
});

describe('B5 Firefox では標準PDFのツールバーを隠せない', () => {
  test('shown は設定がオンか Firefox のとき真', () => {
    const save = NativePdfBar.current;
    NativePdfBar.current = false;
    expect(NativePdfBar.shown()).toBe(/Firefox\//.test(navigator.userAgent));
    NativePdfBar.current = true;
    expect(NativePdfBar.shown()).toBe(true);
    NativePdfBar.current = save;
  });
});

describe('937-01・937-07 レイヤの欄を描き直しても、フォーカスとスクロールを戻す', () => {
  test('render({ keep: true }) は同じレイヤのチェックにフォーカスを戻す', () => {
    document.body.innerHTML = '<div id="content-pane"><div id="overlay-layers"></div></div>';
    const vis: Record<string, boolean> = { L1: true, L2: true };
    const src = { infos: () => Object.keys(vis).map(k => ({ key: k, name: k, visible: vis[k], count: 1, hex: '#ffffff', tip: null })),
      setVisible: (k: string, on: boolean) => { vis[k] = on; }, setAll() {}, invert() {} };
    const orig = LayerPanel.src;
    (LayerPanel as any).src = () => src;
    try {
      LayerPanel.render();
      const box = () => Array.from(document.querySelectorAll<HTMLElement>('#overlay-layers .lp-item')).find(x => x.dataset.layer === 'L2')!.querySelector('input')!;
      box().focus();
      expect(document.activeElement).toBe(box());
      vis.L2 = false;
      LayerPanel.render({ keep: true });
      expect(document.activeElement).toBe(box());
      expect((box() as HTMLInputElement).checked).toBe(false);
      LayerPanel.render();   // 別の図面を描いたとき (keep なし) は戻さない
      expect(document.activeElement).not.toBe(box());
    } finally { (LayerPanel as any).src = orig; }
  });
});

describe('937-05 大きさの基準', () => {
  test('innerSize は content-box なら枠線と内側の余白を除く', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    el.getBoundingClientRect = () => ({ width: 362, height: 242, left: 0, top: 0, right: 362, bottom: 242, x: 0, y: 0, toJSON() {} }) as DOMRect;
    el.style.border = '1px solid red';
    el.style.boxSizing = 'content-box';
    expect(PanelPlace.innerSize(el)).toEqual({ width: 360, height: 240 });
    el.style.boxSizing = 'border-box';
    expect(PanelPlace.innerSize(el)).toEqual({ width: 362, height: 242 });
  });
});
