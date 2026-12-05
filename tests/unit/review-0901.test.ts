// @vitest-environment happy-dom
// 【追加 0.901】0.877 のレビュー (堅牢性 R1〜R6・安全性 S1〜S4) の直しを確かめる。
// 画面だけの直し (R2 図面の失敗の案内・R5 印刷のパネル・R6 Ctrl+P の押しっぱなし) は Playwright で確かめた (docs/changes/0901.md)
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { Busy } from '../../src/app/base/busy';
import { Reopen, showUnsupported } from '../../src/app/shell/unsupported';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { Svgz } from '../../src/app/formats/image/svgz';
import { failText, goneErrorOf, isGoneError } from '../../src/common/errors';

let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  F = await import('../../src/app/delivery/folder-scan');
});
afterEach(() => { Reopen.run = null; });

describe('R1 読めない下位のフォルダは飛ばして続ける', () => {
  const denied = () => Object.assign(new Error('not allowed'), { name: 'NotAllowedError' });
  const file = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['x'], name) });
  // bad: 一覧の途中 (kids を返し終えた所) で例外になるフォルダ
  const dir = (name: string, kids: unknown[], bad = false) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; if (bad) throw denied(); } });
  test('showDirectoryPicker の道: 読めたファイルは残し、飛ばしたフォルダを数える', async () => {
    F.ScanProgress.start();
    const root = dir('ROOT', [file('a.txt'), dir('PHOTO', [file('p1.txt')]), dir('LOCKED', [file('half.txt')], true), file('b.txt')]);
    const got = await F.getFilesFromDirectoryHandle(root, 'ROOT/');
    expect(got.map(f => f.customPath)).toEqual(['ROOT/a.txt', 'ROOT/PHOTO/p1.txt', 'ROOT/LOCKED/half.txt', 'ROOT/b.txt']);
    expect(F.ScanProgress.failed).toEqual(['ROOT/LOCKED/']);
    expect(F.ScanProgress.done()).toContain('(読めないフォルダ 1 件を飛ばしました)');
  });
  test('一番上のフォルダそのものが読めないときは、今までどおり投げる', async () => {
    F.ScanProgress.start();
    await expect(F.getFilesFromDirectoryHandle(dir('ROOT', [file('a.txt')], true), 'ROOT/')).rejects.toMatchObject({ name: 'NotAllowedError' });
  });
  test('落とした道 (webkitGetAsEntry) も同じ', async () => {
    F.ScanProgress.start();
    const fe = (name: string) => ({ isFile: true, name, file: (res: (f: File) => void) => res(new File(['x'], name)) });
    const de = (name: string, kids: unknown[], bad = false) => ({ isDirectory: true, name, createReader() {
      let n = 0;
      return { readEntries(res: (b: unknown[]) => void, rej: (e: unknown) => void) { n++; if (n === 1) res(kids); else if (bad) rej(denied()); else res([]); } };
    } });
    const got = await F.readDropEntry(de('ROOT', [fe('a.txt'), de('LOCKED', [fe('half.txt')], true), fe('b.txt')]), 'ROOT/');
    expect(got.map(f => f.customPath)).toEqual(['ROOT/a.txt', 'ROOT/LOCKED/half.txt', 'ROOT/b.txt']);
    expect(F.ScanProgress.failed).toEqual(['ROOT/LOCKED/']);
    await expect(F.readDropEntry(de('ROOT', [fe('a.txt')], true), 'ROOT/')).rejects.toMatchObject({ name: 'NotAllowedError' });
  });
  test('件数の文は、ファイルとフォルダを分けて数える', () => {
    F.ScanProgress.start();
    F.ScanProgress.failed = ['R/a.jpg', 'R/b.jpg', 'R/X/'];
    expect(F.ScanProgress.failedText()).toBe('読めないファイル 2 件・読めないフォルダ 1 件');
    expect(F.ScanProgress.emptyText()).toContain('ファイル・フォルダ 3 件を読めませんでした');
  });
});

describe('R3 中止・失敗の案内の「読み直す」', () => {
  test('Busy.stopped: ボタンを渡すと、文の後ろに付ける。「もう一度開くと読み直します」とは書かない', () => {
    const host = document.createElement('div');
    let n = 0;
    Reopen.run = () => { n++; };
    Busy.stopped(host, '点群の読み込み', Reopen.button());
    expect(host.textContent).toBe('点群の読み込みを中止しました。 読み直す');
    (host.querySelector('.qd-reopen') as HTMLButtonElement).click();
    expect(n).toBe(1);
    const h2 = document.createElement('div');
    Busy.stopped(h2, '点群の読み込み');
    expect(h2.textContent).toBe('点群の読み込みを中止しました。ほかのファイルを開いてから戻ると読み直します');
    expect(h2.querySelector('button')).toBe(null);
  });
  test('showUnsupported: retry のときだけボタンを出し、次の案内では消す', () => {
    const v = document.createElement('div'); v.id = 'view-unsupported';
    v.innerHTML = '<div id="unsupported-main"></div><div>hint</div>';
    document.body.appendChild(v);
    try {
      let n = 0;
      Reopen.run = () => { n++; };
      showUnsupported('この図面を表示できません。', true);
      const b = v.querySelector('.qd-reopen') as HTMLButtonElement;
      expect(b && b.textContent).toBe('読み直す');
      expect(b.previousElementSibling && b.previousElementSibling.id).toBe('unsupported-main');
      b.click();
      expect(n).toBe(1);
      showUnsupported('この図面を表示できません。', true);
      expect(v.querySelectorAll('.qd-reopen').length).toBe(1);
      showUnsupported();
      expect(v.querySelector('.qd-reopen')).toBe(null);
      expect(v.style.display).toBe('flex');
    } finally { v.remove(); }
  });
});

describe('R4 読めなくなったファイルの見分け', () => {
  const gone = () => Object.assign(new Error('could not be found'), { name: 'NotFoundError' });
  test('isGoneError は NotFoundError・NotReadableError だけ', () => {
    expect(isGoneError(gone())).toBe(true);
    expect(isGoneError(Object.assign(new Error('x'), { name: 'NotReadableError' }))).toBe(true);
    expect(isGoneError(new Error('x'))).toBe(false);
    expect(isGoneError(null)).toBe(false);
  });
  test('goneErrorOf: 頭を読めなければその例外、読めれば null。ほかの失敗は null', async () => {
    const e = gone();
    const bad = { slice: () => ({ arrayBuffer: () => Promise.reject(e) }) } as unknown as Blob;
    expect(await goneErrorOf(bad)).toBe(e);
    expect(await goneErrorOf(new Blob(['abc']))).toBe(null);
    expect(await goneErrorOf({ slice: () => ({ arrayBuffer: () => Promise.reject(new Error('other')) }) } as unknown as Blob)).toBe(null);
    expect(failText('この動画', e, '再生')).toBe('この動画を再生できません。ファイルが移動・削除・変更されたかもしれません (could not be found)。');
  });
});

describe('S1 レイヤー化写真: 照合した JPEG が見えていないおそれ', () => {
  const JPEG = 'data:image/jpeg;base64,/9j/2Q==';
  const IMG = '<image width="400" height="300" href="' + JPEG + '"/>';
  const wrap = (body: string) => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="400" height="300">' + body + '</svg>';
  const check = async (body: string) => {
    const spy = vi.spyOn(PhotoAuth, 'checkJpeg').mockImplementation(async () => ({ status: 'ok', imgOk: true, dateOk: true }));
    try { return await PhotoAuth.checkSvg(wrap(body)); } finally { spy.mockRestore(); }
  };
  test('実物の形 (写真・黒板・注釈のレイヤが並ぶ。transform・opacity="1"・display="inline" あり) は OK のまま', async () => {
    const r = await check('<metadata>m</metadata><g id="dcp_org_img" transform="translate(0,0)" style="transform: scale(1); display: inline">' + IMG.replace('<image', '<image opacity="1" visibility="visible" filter="none"') + '</g>' +
      '<g id="dcp_chalkboard_img" transform="matrix(1 0 0 1 10 10)">' + IMG + '</g><g id="dcp_annotation"><path d="M0 0L9 9"/><text>注釈</text></g>');
    expect(r.status).toBe('ok');
    expect(r.note).toBeUndefined();
    expect(r.svgNotes).toBeUndefined();
  });
  test.each([
    ['レイヤの display="none"', '<g id="dcp_org_img" display="none">' + IMG + '</g>', 'display="none"'],
    ['image の visibility', '<g id="dcp_org_img">' + IMG.replace('<image', '<image visibility="hidden"') + '</g>', 'visibility="hidden"'],
    ['opacity 0', '<g id="dcp_org_img" opacity="0">' + IMG + '</g>', 'opacity="0"'],
    ['filter', '<g id="dcp_org_img" filter="url(#f)">' + IMG + '</g>', 'filter="url(#f)"'],
    ['mask', '<g id="dcp_org_img">' + IMG.replace('<image', '<image mask="url(#m)"') + '</g>', 'mask="url(#m)"'],
    ['clip-path', '<g clip-path="url(#c)"><g id="dcp_org_img">' + IMG + '</g></g>', 'clip-path="url(#c)"'],
    ['style の中の display', '<g id="dcp_org_img" style="fill: red; DISPLAY : none">' + IMG + '</g>', 'style の display: none'],
    ['style の中の opacity', '<g id="dcp_org_img">' + IMG.replace('<image', '<image style="opacity:0.01"') + '</g>', 'style の opacity: 0.01'],
    ['defs の中', '<defs><g id="dcp_org_img">' + IMG + '</g></defs>', '<defs> の中'],
    ['symbol の中', '<symbol><g id="dcp_org_img">' + IMG + '</g></symbol>', '<symbol> の中'],
    ['大きさ 0', '<g id="dcp_org_img">' + IMG.replace('width="400"', 'width="0"') + '</g>', 'width="0"'],
    ['高さ 0', '<g id="dcp_org_img">' + IMG.replace('height="300"', 'height="0px"') + '</g>', 'height="0px"']
  ])('%s → 一部未照合', async (_name, body, why) => {
    const r = await check(body);
    expect(r.status).toBe('partial');
    expect(r.note).toContain('照合した JPEG が画面に出ていないおそれがあります (写真レイヤ: ' + why + ')');
    expect(r.imgOk).toBe(true);   // 照合の結果そのものは変えない
  });
  test('黒板レイヤが隠れているときも落とす', async () => {
    const r = await check('<g id="dcp_org_img">' + IMG + '</g><g id="dcp_chalkboard_img" visibility="collapse">' + IMG + '</g>');
    expect(r.status).toBe('partial');
    expect(r.note).toContain('黒板レイヤ: visibility="collapse"');
  });
  test.each([
    ['image', '<g>' + IMG + '</g>'],
    ['feImage', '<filter id="f"><feImage href="' + JPEG + '"/></filter>'],
    ['use', '<use href="#x"/>'],
    ['foreignObject', '<foreignObject width="9" height="9"/>']
  ])('レイヤの外の %s → 一部未照合', async (_name, extra) => {
    const r = await check('<g id="dcp_org_img">' + IMG + '</g>' + extra);
    expect(r.status).toBe('partial');
    expect(r.note).toBe('写真・黒板のレイヤの外に画像があります (1 個。写真を覆っているかもしれません)');
  });
  test('style 要素・注釈レイヤの画像は、判定を変えずに注記だけ出す', async () => {
    const r = await check('<style>.a{fill:red}</style><g id="dcp_org_img">' + IMG + '</g><g id="dcp_annotation">' + IMG + '<use href="#x"/></g>');
    expect(r.status).toBe('ok');
    expect(r.svgNotes).toHaveLength(2);
    expect(r.svgNotes![0]).toContain('style 要素があります');
    expect(r.svgNotes![1]).toContain('画像が 2 個あります');
    const spy = vi.spyOn(PhotoAuth, 'check').mockResolvedValue(r);
    try {
      const h = await PhotoAuth.html({ name: 'p.svg', file: new File(['x'], 'p.svg') } as never);
      expect(h).toContain('SVG の注記');
      expect(h).toContain('CSS の指定は調べていません');
    } finally { spy.mockRestore(); }
  });
  test('不一致 (NG) は、隠れていても NG のまま', async () => {
    const spy = vi.spyOn(PhotoAuth, 'checkJpeg').mockImplementation(async () => ({ status: 'ng-img', imgOk: false, dateOk: true }));
    try { expect((await PhotoAuth.checkSvg(wrap('<g id="dcp_org_img" display="none">' + IMG + '</g>'))).status).toBe('ng-img'); } finally { spy.mockRestore(); }
  });
});

describe('S2 SVG の Blob に種類を付ける', () => {
  test('種類が空の .svg には image/svg+xml を付け、中身は変えない', async () => {
    const f = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'V0.svg');   // ZIP から開いた File と同じく種類が無い
    expect(f.type).toBe('');
    const b = Svgz.typed(f, f.name);
    expect(b.type).toBe('image/svg+xml');
    expect(await b.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(Svgz.typed(f, 'V0.SVG').type).toBe('image/svg+xml');
  });
  test('種類が付いている SVG・SVG でないものは、そのまま返す', () => {
    const s = new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }), j = new File(['x'], 'a.jpg'), z = new File(['x'], 'a.svgz');
    expect(Svgz.typed(s, s.name)).toBe(s);
    expect(Svgz.typed(j, j.name)).toBe(j);
    expect(Svgz.typed(z, z.name)).toBe(z);
  });
});

describe('S3 照合の範囲の文', () => {
  test('圧縮データより前の部分も対象外と書く', async () => {
    const spy = vi.spyOn(PhotoAuth, 'check').mockResolvedValue({ status: 'ok', imgOk: true, dateOk: true });
    try {
      const h = await PhotoAuth.html({ name: 'p.jpg', file: new File(['x'], 'p.jpg') } as never);
      expect(h).toContain('画像の大きさ・画質の表・色の指定 (圧縮データより前の部分) も照合の対象外です。');
    } finally { spy.mockRestore(); }
  });
});

describe('S4 PDF の動作・スクリプトの確かめ', () => {
  const row = (body: string) => PdfFacts.rows(PdfFacts.scan('%PDF-1.7\n' + body, true)).find(r => r[0] === '動作・スクリプト')![1];
  test.each([
    ['/S /JavaScript /JS (app.alert(1))', '/JavaScript が見つかった'],
    ['<< /JS 12 0 R >>', '/JavaScript が見つかった'],
    ['/Names << /JavaScript 7 0 R >>', '/JavaScript が見つかった'],
    ['/S /#55RI /URI (http://x)', '/URI が見つかった'],
    ['/S /#4cau#6ech', '/Launch が見つかった'],
    ['/S /GoToE', '/GoToE が見つかった'],
    ['/Subtype /RichMedia', '/RichMedia が見つかった'],
    ['/OpenAction << /S /JavaScript >>', '/JavaScript・開いたときに動く指定 (/OpenAction) が見つかった'],
    ['/OpenAction 5 0 R', '開いたときに動く指定 (/OpenAction) が見つかった'],
    ['/AA << /O 4 0 R >>', '操作のときに動く指定 (/AA) が見つかった'],
    ['/Type /EmbeddedFile', '埋め込みファイル (/EmbeddedFile) が見つかった'],
    ['/Names << /EmbeddedFiles 3 0 R >>', '埋め込みファイル (/EmbeddedFile) が見つかった']
  ])('%s', (body, want) => { expect(row(body)).toBe(want); });
  test('害の無い形は拾わない (行き先だけの OpenAction・文字列の中の #・似た名前)', () => {
    for (const body of ['/OpenAction [3 0 R /Fit]', '(a#55RI b) /S /Sound', '/AAPL:Keywords [] /JSON (x)', '/S /GoTo /D [1 0 R /Fit]']) {
      expect(row(body)).toBe('見つからない (外を参照する動作・スクリプト・自動で動く指定・埋め込みファイル)');
    }
  });
});
