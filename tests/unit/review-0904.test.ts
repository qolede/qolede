// @vitest-environment happy-dom
// 【追加 0.904】0.877 のレビュー (速さとメモリーの P1〜P6・P8〜P11) の直しを確かめる。
// 時間・メモリーそのものと、画面での出方 (表示が欠けない・戻ったときに出直す) は Playwright で確かめた (docs/changes/0904.md)
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { AUTH_LIST_REFRESH_MS, READLOG_OPEN_REFRESH_MS, READLOG_REFRESH_MS, THUMB_RELEASE_MARGIN_PX, THUMB_RENDER_MARGIN_PX, XLSX_SHEET_SPLIT_BYTES } from '../../src/common/limits';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { AppState } from '../../src/app/base/app-state';
import { ReadLog } from '../../src/app/base/read-log';
import { TextThumb, isThumbNear, processThumbQueue, releaseThumb } from '../../src/app/shell/thumbnails';
import type { ThumbCanvas, ThumbImg } from '../../src/app/shell/thumbnails';
import { OoxmlLib } from '../../src/app/formats/office/ooxml-lib';
import { OfficeView } from '../../src/app/formats/office/office-view';
import { AuthList } from '../../src/app/delivery/auth-list';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { ReadLogView } from '../../src/app/shell/read-log-view';
import { defaultXf, readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { splitSheetData } from './ref/xlsx-ts';   // 【変更 0.9915】塊に分ける所は部品 (xlsx.rs) に移した。0.9914 までのもので試す
import { parseTheme } from '../../src/office-core/common/prelude';
import * as R from './ref/folder-scan-ts/pass1';   // 【変更 0.11071】1 回目のなめは rust/kernels の scan_meta.rs に移した。ここは 0.11344 までの控えで試す (突き合わせは wasm-kernels-scan)

// delivery/folder-scan は、読み込むときに画面の部品 (#loading-status) を探すので、置いてから読み込む
let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  F = await import('../../src/app/delivery/folder-scan');
});
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); vi.useRealTimers(); });
const src = (p: string) => readFileSync(new URL('../../src/' + p, import.meta.url), 'utf8');

describe('P1 一覧のタイルは、画面の外ではレイアウトと描画を省く', () => {
  test('.gallery-item に content-visibility: auto と、高さの見積もりがある', () => {
    const css = src('styles/50-folder-records-gallery.css');
    const block = css.slice(css.indexOf('.gallery-item {'), css.indexOf('.gallery-thumb {'));
    expect(block).toMatch(/content-visibility:\s*auto;/);
    expect(block).toMatch(/contain-intrinsic-size:\s*auto\s+\d+px;/);
  });
});

describe('P3・P4 図面の描き直しの予約は 1 コマに 1 つ', () => {
  const make = () => {
    const r: any = Object.create(CadRenderer.prototype);
    Object.assign(r, { doc: {}, canvas: {}, view: { scale: 1, tx: 0, ty: 0 }, rot: 0, fitScale: 1, _drawQueued: false, theme: 'black', draws: 0, draw() { r.draws++; } });
    return r;
  };
  const frames = () => {
    const q: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { q.push(f); return q.length; });
    return { q, run: () => { const a = q.splice(0); a.forEach(f => f(0)); } };
  };
  afterEach(() => vi.unstubAllGlobals());
  test('1 コマの間に移動が 5 回届いても、予約は 1 つで、描くのは 1 回 (位置は 5 回分進む)', () => {
    const fr = frames(), r = make();
    for (let i = 0; i < 5; i++) r.panBy(3, 2);
    expect(fr.q.length).toBe(1);
    fr.run();
    expect(r.draws).toBe(1);
    expect(r.view.tx).toBe(15);
    expect(r.view.ty).toBe(10);
  });
  test('描いた後の入力は、次のコマの予約になる。拡大縮小・背景の色・レイヤーの切り替えも同じ予約にまとまる', () => {
    const fr = frames(), r = make();
    r.panBy(1, 1);
    fr.run();
    r._screenToWorld = () => [0, 0];
    r._toVirtual = (x: number, y: number) => [x, y];
    r.zoomAt(10, 10, 1.1);
    r.setTheme('white');
    r.panBy(1, 1);
    expect(fr.q.length).toBe(1);
    fr.run();
    expect(r.draws).toBe(2);
    expect(r.theme).toBe('white');
  });
  test('予約の後で片付けられた (canvas が無い) ら描かない', () => {
    const fr = frames(), r = make();
    r.panBy(1, 1);
    r.canvas = null;
    fr.run();
    expect(r.draws).toBe(0);
    expect(r._drawQueued).toBe(false);
  });
  test('P3: 図面を開いたとき、背景の色が同じなら setTheme を呼ばない (2 回目の全部の描き直しをしない)', () => {
    const code = src('app/shell/preview-strategies.ts');
    expect(code).toContain('if (renderer.theme !== ViewTheme.current) renderer.setTheme(ViewTheme.current);');
    expect(code.match(/renderer\.setTheme\(/g)!.length).toBe(1);
  });
});

describe('P5 表示用ライブラリの大きさの上限は、内蔵の読み取りへ切り替える', () => {
  test('上限の例外を見分ける (名前か文で)。ほかの失敗は当てない', () => {
    const e = new Error('OOXML resource limit exceeded (worksheet-model, parsing): cells 250001 > 250000');
    expect(OoxmlLib.isLimit(e)).toBe(true);
    const n = new Error('x'); n.name = 'OoxmlResourceLimitError';
    expect(OoxmlLib.isLimit(n)).toBe(true);
    expect(OoxmlLib.isLimit(new Error('unexpected end of archive'))).toBe(false);
    expect(OoxmlLib.isLimit(null)).toBe(false);
    expect(OfficeView.isLibLimit(e)).toBe(true);
  });
  const viewer = (fire: (onError: (e: unknown) => void) => void, late?: { onError?: (e: unknown) => void }) => {
    class XlsxViewer {
      constructor(_host: unknown, o: { onError: (e: unknown) => void }) { if (late) late.onError = o.onError; this.onError = o.onError; }
      onError: (e: unknown) => void;
      async load() { fire(this.onError); }
      destroy() {}
    }
    vi.spyOn(OoxmlLib, 'module').mockResolvedValue({ XlsxViewer } as any);
    vi.spyOn(OoxmlLib, 'baseOptions').mockResolvedValue({ cjkFallback: 'jp', regionalFormat: 'ja-JP' });   // 【追加 0.1106】部品は読まない
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const el = document.createElement('div');
    el.id = 'view-office';
    document.body.appendChild(el);
    OfficeView.file = null;
  };
  const limit = () => Object.assign(new Error('OOXML resource limit exceeded: cells 250001 > 250000'), { name: 'OoxmlResourceLimitError' });
  test('読み込みの間に上限の知らせが届いたら、loadLib は失敗で返る (load が簡易表示に切り替える)', async () => {
    viewer(onError => onError(limit()));
    const onLimit = vi.fn();
    await expect(OfficeView.loadLib('xlsx', new ArrayBuffer(8), () => false, null, onLimit)).rejects.toThrow(/resource limit/);
    expect(onLimit).not.toHaveBeenCalled();
    OfficeView.lib = null;
  });
  test('読み込みが済んだ後で届いたら onLimit を呼ぶ。上限でない知らせでは呼ばない', async () => {
    const late: { onError?: (e: unknown) => void } = {};
    viewer(() => {}, late);
    const onLimit = vi.fn();
    vi.spyOn(OfficeView, 'fitLib').mockResolvedValue(undefined as any);
    await OfficeView.loadLib('xlsx', new ArrayBuffer(8), () => false, null, onLimit);
    late.onError!(new Error('font missing'));
    expect(onLimit).not.toHaveBeenCalled();
    late.onError!(limit());
    expect(onLimit).toHaveBeenCalledTimes(1);
    OfficeView.lib = null;
  });
  test('縮小画像は「不具合かもしれません」ではなく「省略しました」と出す', () => {
    const code = src('app/shell/thumbnails.ts');
    expect(code).toContain("OoxmlLib.isLimit(err) ? '大きな表のため、縮小画像を省略しました。");
  });
});

describe('P6 大きなシートの XML は、行の並びを塊に分けて解析する', () => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const sheet = (rows: number, extra = '') => {
    let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="' + NS + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><cols><col min="1" max="1" width="12"/></cols><sheetData>';
    for (let r = 1; r <= rows; r++) s += r % 7 === 0 ? '<row r="' + r + '"/>' : '<row r="' + r + '"><c r="A' + r + '" t="str"><v>測点' + r + '</v></c><c r="B' + r + '"><v>' + (r * 1.5) + '</v></c></row>';
    return s + extra + '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
  };
  const rowsOf = (xml: string) => Array.from(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('row')).map(e => e.getAttribute('r') + ':' + e.textContent);
  test('塊は 1 つずつ XML として読め、つなぐと元の行の並びと同じになる。外側 (shell) には列の幅と結合が残る', () => {
    const xml = sheet(500);
    const sp = splitSheetData(xml, 2000)!;
    expect(sp).not.toBeNull();
    expect(sp.count).toBeGreaterThan(5);
    const got: string[] = [];
    for (let k = 0; k < sp.count; k++) {
      const piece = sp.piece(k);
      expect(piece.startsWith('<worksheet xmlns="' + NS + '"')).toBe(true);
      expect(piece.endsWith('</sheetData></worksheet>')).toBe(true);
      expect(piece.length).toBeLessThan(2000 + 400);
      got.push(...rowsOf(piece));
    }
    expect(got).toEqual(rowsOf(xml));
    expect(got.length).toBe(500);
    expect(sp.shell).toContain('<sheetData/>');
    expect(sp.shell).toContain('<col min="1"');
    expect(sp.shell).toContain('<mergeCell ref="A1:B1"/>');
    expect(sp.shell).not.toContain('<row');
  });
  test('塊の大きさより小さいシートは 1 つの塊になる', () => {
    const sp = splitSheetData(sheet(3), 1_000_000)!;
    expect(sp.count).toBe(1);
    expect(rowsOf(sp.piece(0)).length).toBe(3);
  });
  test('readXlsxSheet: 大きなシート (分けて読む) と小さなシート (丸ごと読む) で、読めた行・セル・結合が同じ', async () => {
    const xml = sheet(400);
    const big: any = { size: () => XLSX_SHEET_SPLIT_BYTES + 1, text: async () => xml, xml: async (p: string) => { if (p.endsWith('sheet1.xml')) throw new Error('丸ごとは読まない'); return null; }, bytes: async () => null };
    const small: any = { size: () => xml.length, text: async () => xml, xml: async (p: string) => (p.endsWith('sheet1.xml') ? new DOMParser().parseFromString(xml, 'application/xml') : null), bytes: async () => null };
    const styles = { xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null };
    const media: any = { get: async () => null };
    const read = (z: any) => readXlsxSheet(z, 'xl/worksheets/sheet1.xml', [], parseTheme(null), styles, media, false);
    const a = await read(big), b = await read(small);
    expect(a.rows.size).toBeGreaterThan(300);
    expect(JSON.stringify([...a.rows])).toBe(JSON.stringify([...b.rows]));
    expect(a.merges).toEqual(b.merges);
    expect(a.cols).toEqual(b.cols);
  });
  test('安全に切れない形は分けない (null): 接頭辞つき・sheetData が無い・空・中にコメントや CDATA がある', () => {
    expect(splitSheetData(sheet(10).replace(/<(\/?)(worksheet|sheetData|row|c|v)\b/g, '<$1x:$2').replace('xmlns=', 'xmlns:x='), 100)).toBeNull();
    expect(splitSheetData('<worksheet xmlns="' + NS + '"><sheetData/></worksheet>', 100)).toBeNull();
    expect(splitSheetData('<worksheet xmlns="' + NS + '"><dimension ref="A1"/></worksheet>', 100)).toBeNull();
    expect(splitSheetData(sheet(10, '<!-- 注 -->'), 100)).toBeNull();
    expect(splitSheetData(sheet(10, '<row r="99"><c t="inlineStr"><is><t><![CDATA[</row>]]></t></is></c></row>'), 100)).toBeNull();
    expect(splitSheetData('これは XML ではない', 100)).toBeNull();
  });
});

describe('P8 信憑性確認の一覧は、調べている間に表を組み直さない', () => {
  const rowsOf = () => Array.from(document.getElementById('auth-tbody')!.children) as HTMLElement[];
  const cell = (tr: Element, k: number) => tr.children[k].textContent;
  const dom = () => {
    document.body.innerHTML = '<div id="overlay-auth"><span id="auth-summary"></span><button id="auth-print"></button><table><tbody id="auth-tbody"></tbody></table></div>';
  };
  const setup = (n: number) => {
    dom();
    const files = Array.from({ length: n }, (_, i) => new File(['x'], 'P' + i + '.JPG'));
    vi.spyOn(AuthList, 'targets').mockReturnValue(files.map((f, i) => ({ idx: i, fd: { id: 'f' + i, name: f.name, type: 'image', file: f } as any, path: 'PHOTO/PIC/' + f.name, sec: 1, seq: 0, heads: [], title: '' })));
    return files;
  };
  const result = (status: string) => ({ status, imgOk: status === 'ok', dateOk: true, shotAt: '2026:01:02 03:04:05', software: 'カメラ', note: '' }) as any;
  test('結果は行の中身の書き換えで出る。全部の組み直し (render) は最初の 1 回だけ', async () => {
    setup(40);
    vi.spyOn(PhotoAuth, 'check').mockImplementation(async () => result('ok'));
    const render = vi.spyOn(AuthList, 'render');
    const keepNg = AuthList.ngOnly;
    AuthList.ngOnly = false;
    try {
      const body = document.getElementById('auth-tbody')!;
      const p = AuthList.run();
      const firstRow = rowsOf()[0];
      expect(rowsOf().length).toBe(40);
      expect(cell(firstRow, 2)).toBe('…');
      await p;
      expect(render).toHaveBeenCalledTimes(1);
      expect(rowsOf()[0]).toBe(firstRow);   // 同じ行のまま
      expect(rowsOf().every(tr => tr.className === 'auth-ok' && cell(tr, 2) === 'OK' && cell(tr, 5) === '2026:01:02 03:04:05')).toBe(true);
      expect(document.getElementById('auth-summary')!.textContent).toBe('全 40 件 ・ OK 40 ・ NG 0 ・ 対象外 0');
      expect((document.getElementById('auth-print') as HTMLButtonElement).disabled).toBe(false);
    } finally { AuthList.ngOnly = keepNg; AuthList.running++; AuthList.rows = []; AuthList.trs = []; }
  });
  test('途中の書き換えは AUTH_LIST_REFRESH_MS に 1 回 (前の分が画面に出た後から数える)', async () => {
    setup(8);
    vi.useFakeTimers();
    const raf: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { raf.push(f); return raf.length; });
    const gates: (() => void)[] = [];
    vi.spyOn(PhotoAuth, 'check').mockImplementation(() => new Promise(res => gates.push(() => res(result('ng')))));
    const summary = vi.spyOn(AuthList, 'renderSummary');
    const keepNg = AuthList.ngOnly;
    AuthList.ngOnly = false;
    try {
      const p = AuthList.run();
      const body = document.getElementById('auth-tbody')!;
      expect(summary).toHaveBeenCalledTimes(1);
      gates.splice(0).forEach(g => g());            // 最初の 4 枚 (同時に調べる数) の結果が出る
      await vi.advanceTimersByTimeAsync(0);
      expect(raf.length).toBe(1);                   // 予約は 1 つ
      expect(cell(rowsOf()[0], 2)).toBe('…');   // まだ書き換えない
      await vi.advanceTimersByTimeAsync(AUTH_LIST_REFRESH_MS * 3);
      expect(cell(rowsOf()[0], 2)).toBe('…');   // 画面に出る (次のコマ) までは数え始めない
      raf.splice(0).forEach(f => f(0));
      await vi.advanceTimersByTimeAsync(AUTH_LIST_REFRESH_MS - 1);
      expect(cell(rowsOf()[0], 2)).toBe('…');
      await vi.advanceTimersByTimeAsync(1);
      expect(cell(rowsOf()[0], 2)).toBe('NG');
      expect(rowsOf()[0].className).toBe('auth-ng');
      expect(summary).toHaveBeenCalledTimes(2);
      expect(document.getElementById('auth-summary')!.textContent).toContain('調べています… 残り 4');
      gates.splice(0).forEach(g => g());
      await vi.advanceTimersByTimeAsync(0);
      await p;
      expect(cell(rowsOf()[7], 2)).toBe('NG');
      expect(document.getElementById('auth-summary')!.textContent).toBe('全 8 件 ・ OK 0 ・ NG 8 ・ 対象外 0');
    } finally { vi.unstubAllGlobals(); AuthList.ngOnly = keepNg; AuthList.running++; AuthList.rows = []; AuthList.trs = []; }
  });
  test('「NG だけ」のときは、当たった行が見出しと一緒に出るよう組み直す', async () => {
    setup(6);
    let k = 0;
    vi.spyOn(PhotoAuth, 'check').mockImplementation(async () => result(k++ % 2 ? 'ok' : 'ng'));
    const keepNg = AuthList.ngOnly;
    AuthList.ngOnly = true;
    try {
      await AuthList.run();
      const body = document.getElementById('auth-tbody')!;
      expect(rowsOf().length).toBe(3);
      expect(rowsOf().every(tr => tr.className === 'auth-ng')).toBe(true);
    } finally { AuthList.ngOnly = keepNg; AuthList.running++; AuthList.rows = []; AuthList.trs = []; }
  });
});

describe('P9・P2 一覧の縮小画像は、遠く離れたら放し、通り過ぎた予約は作らない', () => {
  const tile = (inner: string) => {
    document.body.innerHTML = '<div id="view-folder"><div id="gallery-container"><div class="gallery-item"><div class="gallery-thumb">' + inner + '</div></div></div></div>';
    return document.querySelector('.gallery-thumb')!.firstElementChild as HTMLElement;
  };
  const place = (rootTop: number, rootH: number, tileTop: number, tileH = 160) => {
    const rect = (top: number, h: number) => ({ top, bottom: top + h, left: 0, right: 100, width: 100, height: h, x: 0, y: top, toJSON() {} }) as DOMRect;
    vi.spyOn(document.getElementById('view-folder')!, 'getBoundingClientRect').mockReturnValue(rect(rootTop, rootH));
    vi.spyOn(document.querySelector('.gallery-item')!, 'getBoundingClientRect').mockReturnValue(rect(tileTop, tileH));
  };
  test('写真 (元のファイルを入れた img): src を外し、URL を取り消し、次に見えたら読み直せるよう番号を戻す', () => {
    const img = tile('<img>') as ThumbImg;
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    img.setAttribute('src', 'blob:x/1');
    img.__srcUrl = 'blob:x/1';
    img.__fileIndex = 12;
    img.onload = () => {};
    expect(releaseThumb(img)).toBe(true);
    expect(img.hasAttribute('src')).toBe(false);
    expect(img.dataset.fileIndex).toBe('12');
    expect(img.__fileIndex).toBeUndefined();
    expect(img.__srcUrl).toBeNull();
    expect(img.onload).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:x/1');
    expect(releaseThumb(img)).toBe(false);   // もう放してある
  });
  test('縮めた絵を入れた img (TIFF など。__srcUrl が無い) と、まだ読み込んでいない img は放さない', () => {
    const img = tile('<img>') as ThumbImg;
    img.setAttribute('src', 'blob:x/2');
    img.__fileIndex = 3;
    expect(releaseThumb(img)).toBe(false);
    expect(img.getAttribute('src')).toBe('blob:x/2');
    const fresh = tile('<img data-file-index="4">') as ThumbImg;
    expect(releaseThumb(fresh)).toBe(false);
  });
  test('canvas: 描き終えたものは画素を捨てて番号を戻す。予約が待っているもの・まだ描いていないものは放さない', () => {
    const cv = tile('<canvas></canvas>') as ThumbCanvas;
    cv.width = 300; cv.height = 300;
    cv.__fileIndex = 7;
    expect(releaseThumb(cv)).toBe(false);          // まだ描いていない
    cv.__renderedPx = 300;
    const keep = AppState.thumbQueue;
    AppState.thumbQueue = [{ url: null, canvas: cv, fileData: {} as any, px: 300, gen: 0 }];
    try { expect(releaseThumb(cv)).toBe(false); } finally { AppState.thumbQueue = keep; }
    expect(releaseThumb(cv)).toBe(true);
    expect(cv.width).toBe(0);
    expect(cv.height).toBe(0);
    expect(cv.__renderedPx).toBe(0);
    expect(cv.dataset.fileIndex).toBe('7');
    expect(cv.__fileIndex).toBeUndefined();
  });
  test('isThumbNear: 表示範囲 ± THUMB_RENDER_MARGIN_PX の中か。放す余白の方が広い (放してすぐ読み直す、を繰り返さない)', () => {
    const cv = tile('<canvas></canvas>');
    place(100, 800, 100 + 800 + THUMB_RENDER_MARGIN_PX - 1);
    expect(isThumbNear(cv)).toBe(true);
    vi.restoreAllMocks();
    place(100, 800, 100 + 800 + THUMB_RENDER_MARGIN_PX + 1);
    expect(isThumbNear(cv)).toBe(false);
    vi.restoreAllMocks();
    place(100, 800, 100 - THUMB_RENDER_MARGIN_PX - 160 - 1);
    expect(isThumbNear(cv)).toBe(false);
    vi.restoreAllMocks();
    place(0, 0, 5000);                               // 一覧が出ていない (大きさ 0) ときは、今までどおり作る
    expect(isThumbNear(cv)).toBe(true);
    expect(THUMB_RELEASE_MARGIN_PX).toBeGreaterThan(THUMB_RENDER_MARGIN_PX);
    expect(THUMB_RENDER_MARGIN_PX).toBeGreaterThan(200);   // 見張り (thumbObserver) の余白 200 px より広い
  });
  test('processThumbQueue: 通り過ぎたタイルの予約は作らずに見張りへ戻し、見えているタイルの予約だけを作る', async () => {
    document.body.innerHTML = '<div id="view-folder"><div id="gallery-container">'
      + '<div class="gallery-item" id="far"><div class="gallery-thumb"><canvas></canvas></div></div>'
      + '<div class="gallery-item" id="near"><div class="gallery-thumb"><canvas></canvas></div></div></div></div>';
    const rect = (top: number, h: number) => ({ top, bottom: top + h, left: 0, right: 100, width: 100, height: h, x: 0, y: top, toJSON() {} }) as DOMRect;
    vi.spyOn(document.getElementById('view-folder')!, 'getBoundingClientRect').mockReturnValue(rect(0, 800));
    vi.spyOn(document.getElementById('far')!, 'getBoundingClientRect').mockReturnValue(rect(-9000, 160));
    vi.spyOn(document.getElementById('near')!, 'getBoundingClientRect').mockReturnValue(rect(300, 160));
    const far = document.querySelector('#far canvas') as ThumbCanvas, near = document.querySelector('#near canvas') as ThumbCanvas;
    far.__fileIndex = 1; near.__fileIndex = 2;
    const drawn: HTMLCanvasElement[] = [];
    vi.spyOn(TextThumb, 'render').mockImplementation(async (_fd, canvas) => { drawn.push(canvas); });
    const fd = (name: string) => ({ id: name, name, type: 'text', file: new File(['a'], name) }) as any;
    const keep = AppState.thumbQueue, keepPaused = AppState.isThumbPaused;
    AppState.isThumbPaused = false;
    AppState.thumbQueue = [
      { url: null, canvas: far, fileData: fd('a.txt'), px: 200, gen: AppState.galleryGeneration },
      { url: null, canvas: near, fileData: fd('b.txt'), px: 200, gen: AppState.galleryGeneration }];
    try {
      void processThumbQueue();
      await vi.waitFor(() => { expect(AppState.isThumbProcessing).toBe(false); expect(drawn.length).toBe(1); });
      expect(drawn[0]).toBe(near);
      expect(far.dataset.fileIndex).toBe('1');       // 次に見えたら予約し直せる
      expect(far.__fileIndex).toBeUndefined();
      expect(near.dataset.fileIndex).toBeUndefined();
    } finally { AppState.thumbQueue = keep; AppState.isThumbPaused = keepPaused; }
  });
});

describe('P10 管理ファイルでない XML の DOM は、後で使わないと分かったら放す', () => {
  const f = (path: string, size = 1000) => { const x: any = new File(['x'], path.split('/').pop()!); x.customPath = path; Object.defineProperty(x, 'size', { value: size }); return x; };
  test('場所と名前で残すもの: INDEX_・いちばん上の段・そのフォルダーで最初の XML・フォルダーと同じ名前の XML', () => {
    const seen = new Set<string>();
    expect(R.xmlKeptByPlace(f('ROOT/INDEX_C.XML'), seen)).toBe(true);
    expect(R.xmlKeptByPlace(f('ROOT/OTHER.XML'), seen)).toBe(true);
    expect(R.xmlKeptByPlace(f('ROOT/ICON/DATA/S0001.xml'), seen)).toBe(true);    // このフォルダーで最初 (フォルダ情報に使う)
    expect(R.xmlKeptByPlace(f('ROOT/ICON/DATA/S0002.xml'), seen)).toBe(false);
    expect(R.xmlKeptByPlace(f('ROOT/ICON/DATA/S0003.xml'), seen)).toBe(false);
    expect(R.xmlKeptByPlace(f('ROOT/ICON/DATA/DATA.XML'), seen)).toBe(true);     // フォルダーと同じ名前
    expect(R.xmlKeptByPlace(f('ROOT/PHOTO/PHOTO.XML'), seen)).toBe(true);
    expect(R.xmlKeptByPlace(f('ROOT/SUB/INDEX_D.XML'), seen)).toBe(true);        // INDEX は「最初の XML」に数えない
    expect(R.xmlKeptByPlace(f('ROOT/SUB/A.XML'), seen)).toBe(true);
    expect(R.xmlKeptByPlace(f('ROOT/SUB/B.XML'), seen)).toBe(false);
  });
  test('葉の値で残すもの: 成果品の中のファイルの名前に当たる・ファイル名の項目である。座標の数字は当たらない', () => {
    const map = new Map<string, unknown[]>([['p0000001.jpg', [{}]], ['d0001.dxf', [{}]]]);
    expect(R.xmlLeafNamesFile('写真ファイル名', 'P0000001.JPG', map)).toBe(true);
    expect(R.xmlLeafNamesFile('備考', 'PIC/P0000001.JPG', map)).toBe(true);          // / より後ろで引く
    expect(R.xmlLeafNamesFile('備考', 'DRAWINGF\\D0001.DXF', map)).toBe(true);
    expect(R.xmlLeafNamesFile('図面ファイル名', 'NAI.P21', map)).toBe(true);          // 実体が無くても、無いことを数えるので残す
    expect(R.xmlLeafNamesFile('CgPoint', '100000.370 50000.910 10.010', map)).toBe(false);
    expect(R.xmlLeafNamesFile('備考', '1.5 m', map)).toBe(false);
  });
  test('読み込みの走査は、後で使う XML も DOM にしない', () => {
    // 【変更 0.11241】1 回目のなめは meta-scan.ts (rust/kernels の scan_meta.rs)。後で使う XML は部品が持ち、DOM を作るのは読めなかった XML の理由の字だけ
    const code = src('app/delivery/meta-scan.ts');
    expect(code).not.toContain('f.parsedDoc');
    expect(code.match(/new DOMParser\(\)/g)!.length).toBe(1);
  });
});

describe('P11 読み取り結果の件数・一覧の直しは、続けて届く知らせをまとめる', () => {
  const init = () => {
    document.body.innerHTML = '<button id="sb-readlog" hidden></button>';
    const keep = ReadLog.listeners;
    ReadLog.listeners = [];
    ReadLogView.el = null;
    ReadLogView._dirty = false;
    ReadLogView.init();
    return () => { if (ReadLogView._timer) clearTimeout(ReadLogView._timer); ReadLogView._timer = 0; ReadLogView._dirty = false; ReadLog.listeners = keep; ReadLog.entries.clear(); ReadLogView.el = null; };
  };
  test('1 件だけの記録は、今までどおりその場で件数に出る', () => {
    vi.useFakeTimers();
    const done = init();
    try {
      ReadLog.put('A/a.txt', 'a.txt', 'a', 'text', ['先頭 50 MB のみ'], false);
      expect(document.getElementById('sb-readlog')!.textContent).toBe('読み取り結果 1');
    } finally { done(); }
  });
  test('続けて 500 件届いても、数え直しは最初の 1 回と、間が明けたときの 1 回', () => {
    vi.useFakeTimers();
    const done = init();
    const counts = vi.spyOn(ReadLog, 'counts');
    try {
      counts.mockClear();
      for (let i = 0; i < 500; i++) ReadLog.put('A/f' + i + '.sfc', 'f' + i + '.sfc', 'f' + i, 'cad', ['読み飛ばし 1'], true);
      expect(counts).toHaveBeenCalledTimes(1);
      expect(document.getElementById('sb-readlog')!.textContent).toBe('⚠ 読み取り結果 1 (問題 1)');
      vi.advanceTimersByTime(READLOG_REFRESH_MS);
      expect(counts).toHaveBeenCalledTimes(2);
      expect(document.getElementById('sb-readlog')!.textContent).toBe('⚠ 読み取り結果 500 (問題 500)');
      vi.advanceTimersByTime(READLOG_REFRESH_MS * 5);   // その後は届いていないので、数え直さない
      expect(counts).toHaveBeenCalledTimes(2);
    } finally { done(); }
  });
  test('一覧を開いている間は READLOG_OPEN_REFRESH_MS に 1 回、全部の行を作り直す。最後の記録まで出る', () => {
    vi.useFakeTimers();
    const done = init();
    try {
      ReadLogView.show('all');
      const render = vi.spyOn(ReadLogView, 'render');
      for (let i = 0; i < 300; i++) ReadLog.put('A/f' + i + '.sfc', 'f' + i + '.sfc', 'f' + i, 'cad', ['読み飛ばし 1'], true);
      expect(render).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(READLOG_OPEN_REFRESH_MS - 1);
      expect(render).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(render).toHaveBeenCalledTimes(2);
      expect(document.getElementById('readlog-tbody')!.querySelectorAll('tr').length).toBeGreaterThanOrEqual(300);
    } finally { ReadLogView.hide(); done(); }
  });
});
