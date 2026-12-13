// @vitest-environment happy-dom
// 【追加 0.444】表示の設定 (app/base/view-prefs.ts。0.443 までは 00-prelude の中) の試験
import { expect, test } from 'vitest';
import { ViewTheme } from '../../src/app/base/view-prefs';

test('表示の色を変えると、覚えて、渡された関数を色が変わったときだけ呼ぶ', () => {
  const seen: string[] = [];
  ViewTheme.onThemeChange = (t) => { seen.push(t); };
  ViewTheme.apply('white');
  ViewTheme.apply('white');   // 同じ色のままなら呼ばない
  ViewTheme.apply('black');
  expect(seen).toEqual(['white', 'black']);
  expect(document.body.getAttribute('data-theme')).toBe('black');
  expect(localStorage.getItem(ViewTheme.KEY)).toBe('black');
  ViewTheme.onThemeChange = () => { throw new Error('一覧がまだ無い'); };
  expect(() => ViewTheme.apply('white')).not.toThrow();   // 描き直しの失敗は表示を妨げない
  ViewTheme.onThemeChange = null;
});

// 【追加 0.914】ツリーの属性の吹き出しを出すか (⚙ の「ツリーの吹き出し」)
// 【変更 0.916】既定は出さない。保存した「出す」「出さない」はそのまま使う
test('ツリーの吹き出しは既定で出さず、選んだものを覚えて、オフにしたときだけ出ている吹き出しを消す', async () => {
  const { TreeTip } = await import('../../src/app/base/view-prefs');
  localStorage.removeItem(TreeTip.KEY);
  TreeTip.init();
  expect(TreeTip.current).toBe(false);   // 保存が無ければ出さない (0.916 から)
  localStorage.setItem(TreeTip.KEY, '1');
  TreeTip.init();
  expect(TreeTip.current).toBe(true);    // 前の版で保存した「出す」はそのまま
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.id = 'set-tree-tip';
  box.checked = true;
  document.body.appendChild(box);
  let hidden = 0;
  TreeTip.onOff = () => { hidden++; };
  TreeTip.apply(false);
  expect(TreeTip.current).toBe(false);
  expect(localStorage.getItem(TreeTip.KEY)).toBe('0');
  expect(box.checked).toBe(false);
  expect(hidden).toBe(1);
  TreeTip.init();
  expect(TreeTip.current).toBe(false);   // 次に開いたときもオフのまま
  TreeTip.apply(true);
  expect(hidden).toBe(1);   // オンにしたときは呼ばない
  expect(localStorage.getItem(TreeTip.KEY)).toBe('1');
  TreeTip.onOff = () => { throw new Error('ツリーがまだ無い'); };
  expect(() => TreeTip.apply(false)).not.toThrow();
  TreeTip.onOff = null;
  box.remove();
  localStorage.removeItem(TreeTip.KEY);
});

// 【追加 0.915】右の一覧のサムネイルの吹き出しは、ツリーとは別に覚える
test('一覧の吹き出しはツリーと別のキーで覚え、片方をオフにしても他方は変わらない', async () => {
  const { GalleryTip, TreeTip } = await import('../../src/app/base/view-prefs');
  localStorage.removeItem(TreeTip.KEY);
  localStorage.removeItem(GalleryTip.KEY);
  TreeTip.init();
  GalleryTip.init();
  expect(GalleryTip.current).toBe(false);  // 【変更 0.917】一覧も既定で出さない
  localStorage.setItem(GalleryTip.KEY, '1');
  GalleryTip.init();
  expect(GalleryTip.current).toBe(true);   // 保存した「出す」はそのまま
  expect(TreeTip.current).toBe(false);     // 【変更 0.916】ツリーは既定で出さない
  expect(GalleryTip.KEY).not.toBe(TreeTip.KEY);
  let hidden = 0;
  GalleryTip.onOff = () => { hidden++; };
  GalleryTip.apply(false);
  expect(hidden).toBe(1);
  TreeTip.init();
  GalleryTip.init();
  expect(GalleryTip.current).toBe(false);
  expect(TreeTip.current).toBe(false);   // 一覧をオフにしてもツリーは既定のまま
  GalleryTip.onOff = null;
  localStorage.removeItem(GalleryTip.KEY);
});

// 【追加 0.917】保存した設定をすべて初期値に戻す
test('clearSavedPrefs は edeliv- で始まるキーだけを消し、消した数を返す', async () => {
  const { clearSavedPrefs, TreeTip } = await import('../../src/app/base/view-prefs');
  localStorage.clear();
  localStorage.setItem('edeliv-viewer-theme', 'white');
  localStorage.setItem('edeliv-viewer-tree-tip', '1');
  localStorage.setItem('edeliv-layout-pin-attr', '1');
  localStorage.setItem('edeliv-pdf-key-priority', 'on');
  localStorage.setItem('other-app', 'keep');
  expect(clearSavedPrefs()).toBe(4);
  expect(localStorage.getItem('other-app')).toBe('keep');
  expect(localStorage.getItem('edeliv-viewer-theme')).toBeNull();
  TreeTip.init();
  expect(TreeTip.current).toBe(false);   // 消したあとは初期値
  expect(clearSavedPrefs()).toBe(0);
  localStorage.clear();
});

// 【追加 0.918】標準PDFのツールバー (既定は隠す。隠すときは URL の末尾に #toolbar=0)
test('NativePdfBar は既定で隠し、#toolbar=0 を付ける。出すにすると付けず、保存した選択を使う', async () => {
  const { NativePdfBar, clearSavedPrefs, InitialFit } = await import('../../src/app/base/view-prefs');
  localStorage.removeItem(NativePdfBar.KEY);
  localStorage.removeItem(InitialFit.KEY);   // 【追加 0.4601】開き方は既定 (種類で選ぶ) から。0.4581 までは前の試験の選択 (高さなど) が残ると、試験の順で FitV になった
  InitialFit.init();
  NativePdfBar.init();
  expect(NativePdfBar.current).toBe(false);
  expect(NativePdfBar.KEY.startsWith('edeliv-')).toBe(true);   // 「すべて初期値に戻す」の対象
  expect(NativePdfBar.url('blob:null/abc')).toBe('blob:null/abc#toolbar=0&view=FitH');   // 【変更 0.921】最初の倍率も足す【変更 0.978】既定は種類で選ぶ (大きさが分からなければ幅)
  expect(NativePdfBar.url('')).toBe('');
  let changed = 0;
  NativePdfBar.onChange = () => { changed++; };
  NativePdfBar.apply(true);
  expect(changed).toBe(1);
  expect(localStorage.getItem(NativePdfBar.KEY)).toBe('1');
  expect(NativePdfBar.url('blob:null/abc')).toBe('blob:null/abc#view=FitH');
  NativePdfBar.apply(true);
  expect(changed).toBe(1);   // 同じ値では呼ばない
  NativePdfBar.current = false;
  NativePdfBar.init();
  expect(NativePdfBar.current).toBe(true);   // 保存した「出す」を使う
  clearSavedPrefs();
  NativePdfBar.init();
  expect(NativePdfBar.current).toBe(false);  // 初期値に戻すと隠す
  NativePdfBar.onChange = null;
  localStorage.removeItem(NativePdfBar.KEY);
});

// 【追加 0.921】ファイルを開いたときの最初の倍率 (既定は全体に合わせる)
test('InitialFit は既定で全体に合わせ、選んだものを保存する。標準PDFの URL にも開き方を足す', async () => {
  const { InitialFit, NativePdfBar, clearSavedPrefs } = await import('../../src/app/base/view-prefs');
  localStorage.clear();
  InitialFit.init();
  NativePdfBar.init();
  expect(InitialFit.current).toBe('kind');   // 【変更 0.978】既定は種類で選ぶ (写真・図面は全体、文書は幅、PDF はページの形で)
  expect(InitialFit.KEY.startsWith('edeliv-')).toBe(true);   // 「すべて初期値に戻す」の対象
  expect(InitialFit.cad().mode).toBe('both');
  expect(InitialFit.pick('image').mode).toBe('both');
  expect(InitialFit.pick('office').mode).toBe('width');
  expect(InitialFit.pick('pdf').mode).toBe('auto');
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0&view=FitH');
  expect(InitialFit.nativeParam({ w: 595, h: 842 }, 1000, 600)).toBe('view=FitH');   // A4 縦は幅
  expect(InitialFit.nativeParam({ w: 3370, h: 2384 }, 1000, 600)).toBe('view=FitV');  // A1 横は全体 (枠より縦長なので高さ)
  InitialFit.apply('both');
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0&view=FitV');
  // 全体は 1 ページ目と枠の縦横比で幅か高さを選ぶ (Edge は view=Fit を読まない)
  expect(InitialFit.nativeParam({ w: 595, h: 842 }, 1000, 600)).toBe('view=FitV');   // A4 縦・横長の枠
  expect(InitialFit.nativeParam({ w: 3370, h: 2384 }, 1000, 600)).toBe('view=FitV');  // A1 横 (1.41) でも枠 (1.67) より縦長なら高さ
  expect(InitialFit.nativeParam({ w: 2000, h: 600 }, 1000, 600)).toBe('view=FitH');   // 枠より横長なら幅
  expect(NativePdfBar.url('blob:x', 'view=FitH')).toBe('blob:x#toolbar=0&view=FitH');
  InitialFit.apply('width');
  expect(localStorage.getItem(InitialFit.KEY)).toBe('width');
  expect(InitialFit.cad().mode).toBe('width');
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0&view=FitH');
  InitialFit.apply('height');
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0&view=FitV');
  InitialFit.apply('1');
  expect(InitialFit.cad().mode).toBe('both');   // 図面の 100% は意味が無いので全体
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0&zoom=100');
  InitialFit.apply('auto');
  expect(InitialFit.cad().mode).toBe('both');
  expect(NativePdfBar.url('blob:x')).toBe('blob:x#toolbar=0');   // 自動はブラウザの既定のまま
  NativePdfBar.apply(true);
  expect(NativePdfBar.url('blob:x')).toBe('blob:x');
  InitialFit.apply('nonsense');
  expect(InitialFit.current).toBe('kind');
  InitialFit.apply('height');
  InitialFit.current = 'both';
  InitialFit.init();
  expect(InitialFit.current).toBe('height');   // 保存した選択を使う
  clearSavedPrefs();
  InitialFit.init();
  expect(InitialFit.current).toBe('kind');   // 「すべて初期値に戻す」で既定に
  localStorage.clear();
  NativePdfBar.init();
});

// 【追加 0.921】標準PDFを全体で開くときに使う、1 ページ目の大きさ
test('PdfFacts.pageSizeOf は最初のページの MediaBox と Rotate を読む', async () => {
  const { PdfFacts } = await import('../../src/app/formats/pdf/pdf-facts');
  expect(PdfFacts.pageSizeOf('%PDF-1.4\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /MediaBox [0 0 595 842] >> endobj')).toEqual({ w: 595, h: 842 });
  expect(PdfFacts.pageSizeOf('3 0 obj << /Type /Page /MediaBox [0 0 595 842] /Rotate 90 >> endobj')).toEqual({ w: 842, h: 595 });
  expect(PdfFacts.pageSizeOf('2 0 obj << /Type /Pages /MediaBox [0 0 2384 1684] >> endobj 3 0 obj << /Type /Page /Parent 2 0 R >> endobj')).toEqual({ w: 2384, h: 1684 });   // 受け継ぐ形
  expect(PdfFacts.pageSizeOf('%PDF-1.7 compressed')).toBeNull();
});

test('InitialFit は Firefox では pdf.js の #zoom= の書き方にする', async () => {
  const { InitialFit } = await import('../../src/app/base/view-prefs');
  const ff = InitialFit.isFirefox;
  InitialFit.isFirefox = () => true;
  const want: [string, string][] = [['both', 'zoom=page-fit'], ['width', 'zoom=page-width'], ['height', 'zoom=page-height'], ['1', 'zoom=100'], ['auto', '']];
  for (const [m, p] of want) { InitialFit.current = m as any; expect(InitialFit.nativeParam({ w: 595, h: 842 }, 1000, 600)).toBe(p); }
  InitialFit.isFirefox = ff;
  InitialFit.current = 'both';
});

test('InitialFit の「前のファイルを引き継ぐ」は合わせ方を引き継ぎ、手で拡大した倍率は同じ種類だけ引き継ぐ', async () => {
  const { InitialFit } = await import('../../src/app/base/view-prefs');
  InitialFit.current = 'keep';
  InitialFit.last = null;
  expect(InitialFit.pick('pdf')).toEqual({ mode: 'both', scale: 1 });   // 最初は全体
  let snap: any = { kind: 'image', mode: 'width', scale: 1.7 };
  InitialFit.snapshot = () => snap;
  InitialFit.capture();
  expect(InitialFit.pick('cad').mode).toBe('width');   // 合わせ方は種類が違っても
  expect(InitialFit.cad()).toEqual({ mode: 'width', rel: 1 });
  snap = { kind: 'cad', mode: null, scale: 2 };
  InitialFit.capture();
  expect(InitialFit.cad()).toEqual({ mode: 'both', rel: 2 });   // 図面から図面は同じ割合
  expect(InitialFit.pick('pdf')).toEqual({ mode: 'both', scale: 1 });   // 種類が違えば全体
  snap = null;
  InitialFit.capture();   // 対象外の種類を見ていても前のものを覚えたまま
  expect(InitialFit.last).toEqual({ kind: 'cad', mode: null, scale: 2 });
  snap = { kind: 'pdf', mode: null, scale: 2.5 };
  InitialFit.capture();
  expect(InitialFit.pick('pdf')).toEqual({ mode: 'scale', scale: 2.5 });
  expect(InitialFit.nativeParam({ w: 595, h: 842 }, 1000, 600)).toMatch(/view=FitV|zoom=page-fit/);   // 標準PDFは手で拡大した倍率は引き継がず全体
  InitialFit.snapshot = null;
  InitialFit.last = null;
  InitialFit.current = 'both';
});

// 【追加 0.933】JWW の線の色は、既定で jw_cad の画面の色。保存した「印刷向け」はそのまま使う
test('JWW の線の色は既定で screen、保存した print は尊重する', async () => {
  const { JwwColor, clearSavedPrefs } = await import('../../src/app/base/view-prefs');
  localStorage.removeItem(JwwColor.KEY);
  JwwColor.init();
  expect(JwwColor.current).toBe('screen');
  localStorage.setItem(JwwColor.KEY, 'print');
  JwwColor.init();
  expect(JwwColor.current).toBe('print');
  clearSavedPrefs();   // すべて初期値に戻すと screen
  JwwColor.init();
  expect(JwwColor.current).toBe('screen');
});
