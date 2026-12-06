// @vitest-environment happy-dom
// 【追加 0.924】0.921 の追加レビュー (921-01〜04) の直しの試験。⚙「最初の倍率」の「前のファイルを引き継ぐ」と標準PDFの開き方
import { afterEach, describe, expect, test, vi } from 'vitest';

const view = vi.hoisted(() => ({ kind: 'image' }));
vi.mock('../../src/app/shell/layer-page-bars', async (orig) => ({ ...(await orig<any>()), currentViewKind: () => view.kind }));

import { InitialFit } from '../../src/app/base/view-prefs';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { AppState } from '../../src/app/base/app-state';
import { PdfPane } from '../../src/app/formats/pdf/pdf-view';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { ImageView } from '../../src/app/shell/gallery';
import { TouchUi } from '../../src/app/shell/touch-ui';

afterEach(() => {
  InitialFit.current = 'both';
  InitialFit.last = null;
  InitialFit.snapshot = null;
  (window as any).currentCadRenderer = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

// 写真の枠 (1000×800) と画像の大きさを決める (object-fit:contain の計算に使う値だけ)
function photo(nw: number, nh: number) {
  let img = document.getElementById('view-image') as HTMLImageElement | null;
  if (!img) { img = document.createElement('img'); img.id = 'view-image'; img.setAttribute('src', 'blob:x'); document.body.appendChild(img); }
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 800], ['naturalWidth', nw], ['naturalHeight', nh]] as [string, number][]) {
    Object.defineProperty(img, k, { configurable: true, get: () => v });
  }
  return img;
}
const snap = () => { const z = TouchUi.zoomState(); return z ? { kind: view.kind, mode: z.mode, scale: z.scale } : null; };

describe('921-01 幅・高さに合わせたものは、全体と同じ倍率でも幅・高さとして引き継ぐ', () => {
  test('写真: 横長を幅に合わせて (全体と同じ倍率)、次の縦長も幅に合わせて開く', () => {
    view.kind = 'image';
    PdfPane.session = null;
    photo(1000, 500);
    AppState.imgState = { scale: 1, tx: 0, ty: 0, rot: 0 } as any;
    ImageView.fit('width');
    expect(ImageView.fitScale('width')).toBeCloseTo(ImageView.fitScale('both'));
    expect(TouchUi.zoomState()!.mode).toBe('width');   // 0.923 までは 'both'
    InitialFit.current = 'keep';
    InitialFit.snapshot = snap;
    InitialFit.capture();
    expect(InitialFit.pick('image').mode).toBe('width');
    photo(500, 1000);
    ImageView.reset();
    ImageView.refit();
    expect((AppState.imgState as any).fit).toBe('width');
    expect(AppState.imgState.scale).toBeCloseTo(2.5);
  });
  test('写真: 高さでも同じ。全体に合わせたもの・手で拡大したものは今までどおり', () => {
    view.kind = 'image';
    PdfPane.session = null;
    photo(500, 1000);
    AppState.imgState = { scale: 1, tx: 0, ty: 0, rot: 0 } as any;
    ImageView.fit('height');
    expect(TouchUi.zoomState()!.mode).toBe('height');
    ImageView.fit('both');
    expect(TouchUi.zoomState()!.mode).toBe('both');
    ImageView.fit('width');
    (AppState.imgState as any).fit = null; AppState.imgState.scale = 3;   // 手で拡大した
    expect(TouchUi.zoomState()!.mode).toBe(null);
  });
  test('図面: 幅に合わせた図面は、全体と同じ倍率でも幅と出す。縦横比の違う図面は今までどおり', () => {
    view.kind = 'cad';
    PdfPane.session = null;
    const make = (bw: number, bh: number) => {
      const r: any = Object.create(CadRenderer.prototype);
      const bounds = { minX: 0, maxX: bw, minY: 0, maxY: bh, width: () => bw, height: () => bh };
      Object.assign(r, { doc: { effectiveBounds: () => bounds }, view: { scale: 1, tx: 0, ty: 0 }, rot: 0, fitScale: 1, isThumbnail: false, _viewBounds: null,
        canvas: { clientWidth: 1000, clientHeight: 700 }, draw() {} });
      (window as any).currentCadRenderer = r;
      return r;
    };
    make(1000, 700).fitToScreen('width');   // 枠と同じ縦横比: 幅 = 全体
    expect(TouchUi.zoomState()!.mode).toBe('width');
    make(1000, 700).fitToScreen('height');
    expect(TouchUi.zoomState()!.mode).toBe('height');
    make(1000, 700).fitToScreen('both');
    expect(TouchUi.zoomState()!.mode).toBe('both');
    make(2000, 700).fitToScreen('height');   // 横長の図面を高さに (全体とは違う倍率)
    expect(TouchUi.zoomState()!.mode).toBe('height');
  });
});

describe('921-04 図面の倍率の引き継ぎと 1:1 は、拡大縮小できる範囲 (全体の 0.02〜4000 倍) に収める', () => {
  const make = (fitScale: number) => {
    const r: any = Object.create(CadRenderer.prototype);
    Object.assign(r, { doc: {}, view: { scale: fitScale, tx: 0, ty: 0 }, rot: 0, fitScale,
      canvas: { clientWidth: 1000, clientHeight: 700 }, _screenToWorld: () => [0, 0], _queueDraw() {} });
    return r;
  };
  test('全体が 1/10000 の図面の 1:1 は全体の 4000 倍にとどまり、それを引き継いだ次の図面も 4000 倍で開く', () => {
    const prev = make(1 / 10000);
    prev.zoomActualSize();
    expect(prev.view.scale / prev.fitScale).toBeCloseTo(4000);
    const next = make(0.1);
    next.zoomBy(next._clampRel(10000));   // 0.923 までの保存値 (10000) を渡されても範囲の端まで
    expect(next.view.scale / next.fitScale).toBeCloseTo(4000);
  });
  test('範囲の中の 1:1 は今までどおり 1、ちょうど 4000 倍も断らない', () => {
    const r = make(1 / 4000);
    r.zoomActualSize();
    expect(r.view.scale).toBe(1);
    const n = make(0.1);
    n.zoomBy(n._clampRel(4000));
    expect(n.view.scale / n.fitScale).toBeCloseTo(4000);
    const m = make(0.1);
    m.zoomBy(m._clampRel(0.001));
    expect(m.view.scale / m.fitScale).toBeCloseTo(0.02);
  });
});

// 2 ページの PDF。/Kids で 1 ページ目は 3 (縦長 300×600)、2 ページ目は 4 (横長 800×300)。order はファイルの中の書き順
function pdf(order: number[], extra: Record<number, string> = {}) {
  const objs: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 600] >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 300] >>', ...extra };
  let s = '%PDF-1.7\n';
  for (const n of order) s += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  return s + 'trailer\n<< /Size 5 /Root 1 0 R >>\n%%EOF\n';
}

describe('921-02 標準PDFの 1 ページ目は、ファイルの中の書き順ではなくページの木の順で選ぶ', () => {
  test('書き順を入れ替えても 1 ページ目 (縦長) の大きさ', () => {
    expect(PdfFacts.pageSizeOf(pdf([1, 2, 3, 4]))).toEqual({ w: 300, h: 600 });
    expect(PdfFacts.pageSizeOf(pdf([1, 2, 4, 3]))).toEqual({ w: 300, h: 600 });   // 0.923 までは 800×300
    expect(PdfFacts.pageSizeOf(pdf([4, 3, 2, 1]))).toEqual({ w: 300, h: 600 });
  });
  test('親の /Pages から受け継ぐ大きさ・回転、入れ子の木、追記で書き直したページの木', () => {
    expect(PdfFacts.pageSizeOf(pdf([1, 2, 4, 3], {
      2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 2384 1684] /Rotate 90 >>',
      3: '<< /Type /Page /Parent 2 0 R >>' }))).toEqual({ w: 1684, h: 2384 });
    expect(PdfFacts.pageSizeOf(pdf([1, 2, 5, 4, 3], {
      2: '<< /Type /Pages /Kids [5 0 R 4 0 R] /Count 2 >>',
      5: '<< /Type /Pages /Parent 2 0 R /Kids [3 0 R] /Count 1 /MediaBox [0 0 100 900] >>',
      3: '<< /Type /Page /Parent 5 0 R >>' }))).toEqual({ w: 100, h: 900 });
    const s = pdf([1, 2, 3, 4]) + '2 0 obj\n<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 >>\nendobj\ntrailer\n<< /Size 5 /Root 1 0 R /Prev 0 >>\n';
    expect(PdfFacts.pageSizeOf(s)).toEqual({ w: 800, h: 300 });   // 追記で順を変えたら新しい方
  });
  test('ページの木の先が読めない (圧縮された部分にある) ときは、別のページの大きさを使わず null', () => {
    const s = '%PDF-1.7\n4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 300] >>\nendobj\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n';
    expect(PdfFacts.pageSizeOf(s)).toBeNull();
    // 木の無い断片で、ページが 2 つあるときも決めない
    expect(PdfFacts.pageSizeOf('3 0 obj << /Type /Page /MediaBox [0 0 300 600] >> endobj 4 0 obj << /Type /Page /MediaBox [0 0 800 300] >> endobj')).toBeNull();
  });
  test('firstPageSize は末尾も読む (trailer と書き直した /Pages が先頭の範囲の外にあるとき)', async () => {
    const head = PdfFacts.PAGE_HEAD_BYTES;
    (PdfFacts as any).PAGE_HEAD_BYTES = 200;
    try {
      const body = pdf([1, 3, 4]).replace(/trailer[\s\S]*/, '');
      const pad = '%' + 'x'.repeat(400) + '\n';
      const tail = '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\ntrailer\n<< /Size 5 /Root 1 0 R >>\n%%EOF\n';
      // 1 ページ目 (3) は先頭 200 バイトの外。3 が読めなければ null (4 の大きさにはしない)
      expect(await PdfFacts.firstPageSize(new Blob([body.slice(0, 60), pad, body.slice(60), tail]))).toBeNull();
      expect(await PdfFacts.firstPageSize(new Blob([body, pad, tail]))).toEqual({ w: 300, h: 600 });
    } finally { (PdfFacts as any).PAGE_HEAD_BYTES = head; }
  });
});

describe('921-03 標準PDFは、実際に使う合わせ方が全体なら、どの経路でも 1 ページ目の大きさで幅か高さかを決める', () => {
  const wide = () => new Blob([pdf([1, 2, 4, 3], { 2: '<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 >>' })]);   // 1 ページ目が横長 800×300
  test('全体・前のファイルを引き継いで全体・手で拡大した PDF から PDF は、大きさで決める', async () => {
    const ff = InitialFit.isFirefox;
    InitialFit.isFirefox = () => false;
    try {
      InitialFit.current = 'both';
      expect(await PdfFacts.nativeFit(wide(), 600, 400)).toBe('view=FitH');
      InitialFit.current = 'keep';
      InitialFit.last = { kind: 'cad', mode: 'both', scale: 1 };
      expect(await PdfFacts.nativeFit(wide(), 600, 400)).toBe('view=FitH');   // 0.923 までは大きさを測らず FitV
      InitialFit.last = { kind: 'pdf', mode: null, scale: 2 };
      expect(await PdfFacts.nativeFit(wide(), 600, 400)).toBe('view=FitH');
      InitialFit.last = { kind: 'image', mode: 'height', scale: 1 };
      expect(await PdfFacts.nativeFit(wide(), 600, 400)).toBeUndefined();   // 全体でなければ大きさは要らない (url が決める)
      InitialFit.current = 'width';
      expect(await PdfFacts.nativeFit(wide(), 600, 400)).toBeUndefined();
    } finally { InitialFit.isFirefox = ff; }
  });
  test('PDFium の画面の「標準PDFビューワで開く」も、読み込みのあと大きさで決めた開き方にする', () => {
    const src = require('node:fs').readFileSync('src/app/formats/pdf/pdf-view.ts', 'utf8');
    // 【変更 0.1247】.then を await に (J7)
    expect(src).toMatch(/fit = await PdfFacts\.nativeFit\(fileOf\(s\.fileData\), window\.innerWidth, window\.innerHeight\);[\s\S]{0,200}?if \(fit !== undefined && PdfPane\.current\(s\)/);
    const pv = require('node:fs').readFileSync('src/app/shell/preview-strategies.ts', 'utf8');
    expect(pv).not.toMatch(/InitialFit\.current === 'both'/);
    expect(pv).toMatch(/PdfFacts\.nativeFit\(fileOf\(fileData\), viewDocEl\.clientWidth, viewDocEl\.clientHeight\)/);
  });
});
