// @vitest-environment happy-dom
// 【追加 0.902】0.877 のレビュー (UI/UX の U1〜U12) の直しを確かめる。
// 画面の配置だけの直し (U3 の縮め方と「…」の入口・U4・U5・U8・U12) は Playwright で確かめた (docs/changes/0902.md)
import { afterEach, describe, expect, test, vi } from 'vitest';
import { coveredByOverlay } from '../../src/app/base/prelude';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { AppState } from '../../src/app/base/app-state';
import { ReadLog } from '../../src/app/base/read-log';
import { EMPTY_FILE_TEXT } from '../../src/app/formats/text/text-view';
import { showUnsupported } from '../../src/app/shell/unsupported';
import { CadEmpty } from '../../src/app/formats/cad/cad-empty';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { TreeView } from '../../src/app/shell/tree-view';
import type { TreeNode } from '../../src/app/shell/tree-view';
import { ReadLogView } from '../../src/app/shell/read-log-view';
import { StatusBar } from '../../src/app/shell/status-bar';
import { PrintUi } from '../../src/app/shell/print';

afterEach(() => { document.body.innerHTML = ''; CadEmpty.shown = false; vi.restoreAllMocks(); });

describe('U1 名前で検索は、実際のファイル名でも当たる', () => {
  const node = (id: string, text: string, o: Partial<TreeNode> = {}): TreeNode =>
    ({ id, text, isFolder: false, isGroup: false, offSpec: false, depth: 1, parent: 0, hasKids: false, collapsed: false, match: true, ...o });
  const setup = () => {
    const nodes = [node('root', '写真 <PHOTO>', { isFolder: true, hasKids: true, parent: -1, depth: 0 }), node('f1', '[施工状況写真] 護岸工'), node('f2', '休工届の提出：鏡')];
    const files = [{ id: 'root', name: 'PHOTO', type: 'folder' }, { id: 'f1', name: 'P0000001.JPG', type: 'image' }, { id: 'f2', name: 'M0001_01.PDF', type: 'doc' }];
    const oldFiles = AppState.files, oldMap = AppState.fileIdMap, oldNodes = TreeView.nodes;
    (AppState as any).files = files;
    AppState.fileIdMap = new Map(files.map((f, i) => [f.id, i]));
    TreeView.nodes = nodes;
    return { nodes, restore: () => { (AppState as any).files = oldFiles; AppState.fileIdMap = oldMap; TreeView.nodes = oldNodes; TreeView.filterText = ''; } };
  };
  test('fileNameOf: ファイルの行は小文字のファイル名、フォルダ・分類の行は空', () => {
    const { nodes, restore } = setup();
    try {
      expect(TreeView.fileNameOf(nodes[1])).toBe('p0000001.jpg');
      expect(TreeView.fileNameOf(nodes[0])).toBe('');
      expect(TreeView.fileNameOf(node('none', '記録の無い行'))).toBe('');
    } finally { restore(); }
  });
  test('filter: 表題しか出ていない行が、ファイル名 (大文字・小文字を問わず) で当たる。表題でも今までどおり当たる', () => {
    const { nodes, restore } = setup();
    vi.spyOn(TreeView, 'rebuild').mockImplementation(() => undefined as any);
    vi.spyOn(TreeView, 'showHits').mockImplementation(() => undefined as any);
    const run = (q: string) => { try { TreeView.filter(q); } catch (e) { /* 画面の更新 (状態表示など) は、この試験では見ない */ } return nodes.filter(n => !n.hasKids && n.match).map(n => n.id); };
    try {
      expect(run('p0000001')).toEqual(['f1']);
      expect(run('M0001')).toEqual(['f2']);
      expect(run('休工')).toEqual(['f2']);
      expect(run('zzzz')).toEqual([]);
    } finally { restore(); }
  });
});

describe('U2 図面は、枠の大きさが変わったら「全体」に合わせ直す', () => {
  const make = () => {
    const r: any = Object.create(CadRenderer.prototype);
    const size = { w: 1000, h: 600 };
    const bounds = { minX: 0, maxX: 200, minY: 0, maxY: 100, width: () => 200, height: () => 100 };
    Object.assign(r, { doc: { effectiveBounds: () => bounds }, view: { scale: 1, tx: 0, ty: 0 }, rot: 0, fitScale: 1, isThumbnail: false, _viewBounds: null,
      canvas: { get clientWidth() { return size.w; }, get clientHeight() { return size.h; } }, _resizeCanvas: () => {}, draw() { r._lastVsize = { ...size }; } });
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => { f(); return 0; });
    return { r, size };
  };
  afterEach(() => { vi.unstubAllGlobals(); });
  test('全体で見ていたときは、狭めても広げても全体のまま (倍率も基準も新しい枠のもの)', () => {
    const { r, size } = make();
    r.fitToScreen();
    expect(r.view.scale).toBeCloseTo(1000 * 0.96 / 200);
    expect(r._isFitted(size)).toBe(true);
    size.w = 500; size.h = 400;
    r._onResize();
    expect(r.view.scale).toBeCloseTo(500 * 0.96 / 200);
    expect(r.fitScale).toBeCloseTo(r.view.scale);
    expect(r.view.tx).toBeCloseTo(250 - 100 * r.view.scale);   // 図面の中心が枠の中心
    expect(r._isFitted(size)).toBe(true);
    size.w = 1600; size.h = 900;
    r._onResize();
    expect(r.view.scale).toBeCloseTo(1600 * 0.96 / 200);
  });
  test('自分で拡大していたときは倍率を変えず中心を保ち、「全体の N%」の基準だけ直す', () => {
    const { r, size } = make();
    r.fitToScreen();
    r.zoomBy(2);
    const scale = r.view.scale, tx = r.view.tx;
    size.w = 500; size.h = 400;
    r._onResize();
    expect(r.view.scale).toBeCloseTo(scale);
    expect(r.view.tx).toBeCloseTo(tx + (500 - 1000) / 2);
    expect(r.fitScale).toBeCloseTo(500 * 0.96 / 200);
  });
  test('倍率が全体と同じでも、動かしていたら合わせ直さない', () => {
    const { r, size } = make();
    r.fitToScreen();
    r.view.tx += 80;
    expect(r._isFitted(size)).toBe(false);
  });
});

describe('U3 状態表示の警告は、種類のすぐ後ろへ寄せる', () => {
  const S = StatusBar.SEP;
  test('警告の項目だけを前へ。ほかの順は変えない', () => {
    const s = ['種類 DXF', 'サイズ 4 B', '更新日 2023/11/14', '<span class="sb-k sb-warn">表示できる図形がありません</span>', '<span class="sb-k">レイヤ</span> 2', '<span class="sb-k sb-warn">読み飛ばし</span> 3'].join(S);
    expect(StatusBar.warnFirst(s).split(S)).toEqual(['種類 DXF', '<span class="sb-k sb-warn">表示できる図形がありません</span>', '<span class="sb-k sb-warn">読み飛ばし</span> 3',
      'サイズ 4 B', '更新日 2023/11/14', '<span class="sb-k">レイヤ</span> 2']);
  });
  test('警告が無い・種類の欄だけに警告があるときは、そのまま', () => {
    const a = ['種類 PDF', 'サイズ 1 KB', '更新日 2023/11/14'].join(S);
    expect(StatusBar.warnFirst(a)).toBe(a);
    const b = ['種類 PDF <span class="sb-k sb-warn">⚠ 拡張子と中身が違う</span>', 'サイズ 1 KB', '更新日 2023/11/14'].join(S);
    expect(StatusBar.warnFirst(b)).toBe(b);
  });
  test('諸元の全文をツールチップに入れる', () => {
    const el = document.createElement('span');
    el.innerHTML = '<span class="sb-k">種類</span> DXF' + S + '<span class="sb-k">サイズ</span> 4 B';
    StatusBar._title(el);
    expect(el.title).toBe('種類 DXF│サイズ 4 B');
    el.textContent = '';
    StatusBar._title(el);
    expect(el.hasAttribute('title')).toBe(false);
  });
});

describe('U6 形式の一覧の件数と説明は、表に合わせる', () => {
  test('形式の照合だけのときは、表示した行の数と「全ファイルの先頭を調べた」', () => {
    ReadLog.clear();
    for (let i = 0; i < 5; i++) ReadLog.put('R/a' + i + '.sfc', 'a' + i + '.sfc', '', 'format', ['SXF: 対象外'], false);
    ReadLog.put('R/x.pdf', 'x.pdf', '', 'format', ['拡張子と中身が違う'], true);
    ReadLog.put('R/y.dxf', 'y.dxf', '', 'cad', ['解析中に 3 件を読み飛ばした'], true);
    ReadLogView.el = null;
    try {
      ReadLogView.show('format');
      expect(document.getElementById('readlog-summary')!.textContent).toBe('6 ファイル (うち問題のあるもの 1)');
      expect(document.getElementById('readlog-note')!.textContent).toBe(ReadLogView.NOTE_FORMAT);
      expect(document.querySelectorAll('#readlog-tbody tr').length).toBe(6);
      ReadLogView.formatOnly = false;
      ReadLogView.render();
      expect(document.getElementById('readlog-summary')!.textContent).toBe('2 ファイル (うち問題のあるもの 2)');
      expect(document.getElementById('readlog-note')!.textContent).toBe(ReadLogView.NOTE_ALL);
    } finally { ReadLogView.hide(); ReadLogView.el = null; ReadLog.clear(); }
  });
});

describe('U7 下位合計は、ファイルだけを数える', () => {
  test('中身の無い分類・空のフォルダは数えない', () => {
    const keep = { c: TreeMode.childIds, p: TreeMode.parentIds, l: TreeMode.leafCounts };
    try {
      TreeMode._indexChildren([{ id: 'meet', text: '打合せ簿', icon: '📁', children: [
        { id: 'g1', text: '指示', icon: '📁', isGroup: true },
        { id: 'g2', text: '協議', icon: '📁', isGroup: true, children: [{ id: 'f1', text: 'a.pdf' }, { id: 'f2', text: 'b.pdf' }] },
        { id: 'd1', text: '空のフォルダ', icon: '📁' },
        { id: 'f3', text: 'MEET.XML' }
      ] }]);
      expect(TreeMode.leafCounts.get('meet')).toBe(3);   // 0.901 までは 5
      expect(TreeMode.leafCounts.get('g2')).toBe(2);
      expect(TreeMode.leafCounts.get('g1')).toBe(0);
      expect(TreeMode.childIds.get('meet')).toEqual(['g1', 'g2', 'd1', 'f3']);   // 直下の数え方は変えない
    } finally { TreeMode.childIds = keep.c; TreeMode.parentIds = keep.p; TreeMode.leafCounts = keep.l; }
  });
});

describe('U9 図形の無い図面・空のファイルの案内', () => {
  const mount = () => { document.body.innerHTML = '<div id="view-unsupported"><div id="unsupported-main"></div></div>'; };
  const src = (n: number, parsed = 0, warn: { count?: number; solids?: number } | null = null, rasters: { file?: string }[] = []) =>
    ({ doc: { entities: () => new Array(parsed), parseWarn: warn, _sxfRasters: rasters }, drawableCount: () => n });
  test('文: 要素が 1 つも無ければ「図形が 1 つもありません」。読み飛ばし・3D があれば、その数を書く', () => {
    expect(CadEmpty.text(0, 0, 0)).toBe('この図面には図形が 1 つもありません (空の図面か、壊れている可能性があります)。');
    expect(CadEmpty.text(0, 0, 0)).not.toContain('3D');
    expect(CadEmpty.text(5, 0, 0)).toContain('3D 主体の図面など');
    expect(CadEmpty.text(0, 12, 0)).toContain('解析中に 12 件を読み飛ばしています。');
    expect(CadEmpty.text(3, 0, 1200)).toContain('3D のソリッド・サーフェス・メッシュが 1,200 個あり');
  });
  test('isEmpty: 図形があれば出さない。ラスタのある SXF は (後から描かれるので) 出さない。読み込み前も出さない', () => {
    expect(CadEmpty.isEmpty(src(0))).toBe(true);
    expect(CadEmpty.isEmpty(src(3))).toBe(false);
    expect(CadEmpty.isEmpty(src(0, 0, null, [{ file: 'a.tif' }]))).toBe(false);
    expect(CadEmpty.isEmpty(src(0, 0, null, [{}]))).toBe(true);
    expect(CadEmpty.isEmpty({ doc: null, drawableCount: () => 0 })).toBe(false);
    expect(CadEmpty.isEmpty(null)).toBe(false);
  });
  test('sync: 案内を図面に重ねて出し、図形のあるシートへ移ったら消す。変わったときだけ知らせる', () => {
    mount();
    const host = document.getElementById('view-unsupported')!;
    let n = 0;
    const old = CadEmpty.onChange;
    CadEmpty.onChange = () => { n++; };
    try {
      CadEmpty.sync(src(0));
      expect(host.style.display).toBe('flex');
      expect(host.classList.contains('vu-over')).toBe(true);
      expect(document.getElementById('unsupported-main')!.textContent).toContain('図形が 1 つもありません');
      expect(host.querySelector('.qd-reopen')).toBeNull();
      expect(n).toBe(1);
      CadEmpty.sync(src(0));
      expect(n).toBe(1);
      CadEmpty.sync(src(4));
      expect(host.style.display).toBe('none');
      expect(host.classList.contains('vu-over')).toBe(false);
      expect(n).toBe(2);
    } finally { CadEmpty.onChange = old; }
  });
  test('ふつうの案内 (対応していない・読み込みの失敗) は重ねない形に戻し、sync で消さない', () => {
    mount();
    const host = document.getElementById('view-unsupported')!;
    const old = CadEmpty.onChange;
    CadEmpty.onChange = null;
    try {
      CadEmpty.sync(src(0));
      showUnsupported('この図面を表示できません。');
      expect(host.classList.contains('vu-over')).toBe(false);
      CadEmpty.sync(src(2));
      expect(host.style.display).toBe('flex');
    } finally { CadEmpty.onChange = old; }
  });
  test('0 バイトのファイルの文', () => { expect(EMPTY_FILE_TEXT).toBe('空のファイルです (0 バイト)。'); });
});

describe('U10 全面の窓が開いているあいだは、下のパネルが Esc を取らない', () => {
  test('ヘルプ・信憑性確認の一覧・読み取り結果の一覧のどれかが出ていれば true', () => {
    document.body.innerHTML = '<div id="overlay-help" style="display: none"></div><div id="overlay-auth" style="display: none"></div><div id="overlay-readlog" hidden></div>';
    expect(coveredByOverlay()).toBe(false);
    document.getElementById('overlay-help')!.style.display = 'flex';
    expect(coveredByOverlay()).toBe(true);
    document.getElementById('overlay-help')!.style.display = 'none';
    document.getElementById('overlay-readlog')!.hidden = false;
    expect(coveredByOverlay()).toBe(true);
    document.getElementById('overlay-readlog')!.hidden = true;
    document.getElementById('overlay-auth')!.style.display = 'flex';
    expect(coveredByOverlay()).toBe(true);
  });
});

describe('U11 印刷できないときの文', () => {
  test('ファイルを開いているときは「ファイルを開いてから」と言わない', () => {
    expect(PrintUi.noneText({ id: 'a', name: 'a.laz', type: 'points' } as any)).toContain('この表示は印刷できません');
    expect(PrintUi.noneText({ id: 'a', name: 'a.laz', type: 'points' } as any)).not.toContain('ファイルを開いてから');
    expect(PrintUi.noneText(null)).toContain('ファイルを開いてから印刷してください');
    expect(PrintUi.noneText({ id: 'd', name: 'PHOTO', type: 'folder' } as any)).toContain('ファイルを開いてから');
  });
});
