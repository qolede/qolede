// @vitest-environment happy-dom
// 【追加 0.903】0.877 のレビュー (キーボード操作とアクセシビリティの K1〜K14) の直しを確かめる。
// キーを実際に押して確かめる所 (K2 のヘルプの送り・K3・K4・K5・K7・K9 の画面での動き、既存のキー) は Playwright で確かめた (docs/changes/0903.md)
import { flattenCss } from './css-flat';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

// shell/toolbar は読み込むときに #custom-tooltip を引くので、先に部品を置く
vi.hoisted(() => {
  document.body.innerHTML = ['attr-toggle-btn', 'overlay-attr', 'fullscreen-btn', 'tb-search-clear', 'nav-prev', 'nav-next', 'custom-tooltip']
    .map(id => '<div id="' + id + '"></div>').join('') + '<input id="tb-search">';
});
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: vi.fn(), Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));

import { Busy } from '../../src/app/base/busy';
import { choiceOwnsKey, focusFirstShown, holdNavKeys, isTypingTarget, showToast, trapTab } from '../../src/app/base/prelude';
import { LayerPanel } from '../../src/app/shell/layer-page-bars';
import { helpIsOpen, toggleHelp } from '../../src/app/shell/toolbar';
import { PrintUi } from '../../src/app/shell/print';

const ROOT = resolve(__dirname, '../..');
const src = (p: string) => p.endsWith('.css') ? flattenCss(readFileSync(resolve(ROOT, p), 'utf8')) : readFileSync(resolve(ROOT, p), 'utf8');   // 【変更 0.1250】CSS は入れ子をほどいて見る
// happy-dom は配置を計算しないので、「画面に出ている」(getClientRects が空でない) を作る
const shownAll = () => vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as any);
const kd = (key: string, o: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o });
const mk = (html: string) => { const d = document.createElement('div'); d.innerHTML = html; document.body.appendChild(d); return d; };

afterEach(() => { vi.restoreAllMocks(); document.getElementById('qd-test')?.remove(); });

describe('K6 チェックボックス・ラジオボタンは、打ち込む欄の扱いにしない', () => {
  test('isTypingTarget: 文字の欄・複数行・選択欄・編集できる領域だけが真', () => {
    const d = mk('<input id="t1"><input id="t2" type="search"><input id="c" type="checkbox"><input id="r" type="radio"><input id="g" type="range">' +
      '<button id="b"></button><textarea id="ta"></textarea><select id="s"></select><div id="ce" contenteditable="true"></div>');
    d.id = 'qd-test';
    const $ = (id: string) => document.getElementById(id);
    expect(isTypingTarget($('t1'))).toBe(true);
    expect(isTypingTarget($('t2'))).toBe(true);
    expect(isTypingTarget($('ta'))).toBe(true);
    expect(isTypingTarget($('s'))).toBe(true);
    expect(isTypingTarget($('c'))).toBe(false);
    expect(isTypingTarget($('r'))).toBe(false);
    expect(isTypingTarget($('g'))).toBe(false);
    expect(isTypingTarget($('b'))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
  test('choiceOwnsKey: チェックボックスは Space・Enter だけ、ラジオは矢印も、つまみは送りのキーも部品に任せる', () => {
    const d = mk('<input id="c" type="checkbox"><input id="r" type="radio"><input id="g" type="range"><input id="t">');
    d.id = 'qd-test';
    const $ = (id: string) => document.getElementById(id);
    expect(choiceOwnsKey($('c'), ' ')).toBe(true);
    expect(choiceOwnsKey($('c'), 'ArrowRight')).toBe(false);   // ← → はファイルの送りへ通す (0.902 までは止まった)
    expect(choiceOwnsKey($('c'), 'h')).toBe(false);
    expect(choiceOwnsKey($('r'), 'ArrowRight')).toBe(true);
    expect(choiceOwnsKey($('g'), 'PageDown')).toBe(true);
    expect(choiceOwnsKey($('t'), ' ')).toBe(false);            // 文字の欄は別の枝 (isTypingTarget) で止める
  });
  test('全体のキー操作と標準 PDF のキーは、INPUT を丸ごと止める形をやめた', () => {
    const s = src('src/app/shell/start.ts');
    expect(s).not.toMatch(/tag === 'INPUT' \|\| tag === 'TEXTAREA'/);
    expect(s).not.toMatch(/\/\^\(INPUT\|SELECT\|TEXTAREA\)\$\/\.test/);
    expect(s.match(/isTypingTarget\(e\.target\)/g)!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('K2・K3 全面の窓の中で Tab を回す (trapTab)', () => {
  const setup = () => {
    shownAll();
    const box = mk('<button id="a1">1</button><button id="a2" disabled>x</button><div id="a3" tabindex="0"></div><button id="a4">4</button>');
    box.id = 'qd-test';
    const out = mk('<button id="o1">外</button>');
    out.id = 'qd-test-out';
    return { box, out: out.querySelector('button') as HTMLButtonElement, $: (id: string) => document.getElementById(id) as HTMLElement };
  };
  afterEach(() => { document.getElementById('qd-test-out')?.remove(); });
  test('最後の次は最初へ、最初で Shift+Tab は最後へ。途中は止めない (ブラウザーに任せる)', () => {
    const { box, $ } = setup();
    $('a4').focus();
    let e = kd('Tab'); trapTab(e, box);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe($('a1'));
    e = kd('Tab', { shiftKey: true }); trapTab(e, box);
    expect(document.activeElement).toBe($('a4'));
    $('a1').focus();
    e = kd('Tab'); trapTab(e, box);
    expect(e.defaultPrevented).toBe(false);   // 1 → 3 (無効の 2 は飛ばす) はブラウザーが送る
  });
  test('フォーカスが窓の外 (中の文字を押した後の body など) にあれば、最初の部品へ入れる', () => {
    const { box, out, $ } = setup();
    out.focus();
    const e = kd('Tab'); trapTab(e, box);
    expect(document.activeElement).toBe($('a1'));
  });
  test('Tab 以外のキーは何もしない', () => {
    const { box, $ } = setup();
    $('a4').focus();
    const e = kd('ArrowRight'); trapTab(e, box);
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe($('a4'));
  });
  test('全体のキー操作は、ヘルプ・読み取り結果の一覧が出ている間はキーを裏へ渡さない', () => {
    const s = src('src/app/shell/start.ts');
    expect(s).toMatch(/if \(helpIsOpen\(\)\) \{ helpKey\(e\); return; \}/);
    // 【変更 0.1851】一覧・窓の扱いは表 (OVERLAY_KEYS) にまとめた (32 回目のレビュー RF1)。動きは tests/unit/review-1851.test.ts と煙試験 dialog-1245
    expect(s).toMatch(/\{ open: \(\) => ReadLogView\.isOpen\(\), close: \(\) => ReadLogView\.hide\(\), el: \(\) => ReadLogView\.el \}/);
    expect(s).toMatch(/const ov = OVERLAY_KEYS\.find\(o => o\.open\(\)\);\s*if \(ov\) \{[\s\S]{0,300}ov\.close\(\)[\s\S]{0,120}return;/);
  });
});

describe('K2 ヘルプは開くとフォーカスを「×」へ移し、閉じると元へ戻す', () => {
  test('toggleHelp', () => {
    const d = mk('<button id="tb-help-t">？</button><div id="overlay-help" style="display:none"><span id="help-close" tabindex="0">×</span></div>');
    d.id = 'qd-test';
    const back = document.getElementById('tb-help-t') as HTMLElement;
    back.focus();
    toggleHelp();
    expect(helpIsOpen()).toBe(true);
    expect(document.activeElement?.id).toBe('help-close');
    toggleHelp();
    expect(helpIsOpen()).toBe(false);
    expect(document.activeElement).toBe(back);
  });
  test('ヘルプは名前の付いた dialog (aria-modal)', () => {
    // 【変更 0.1245】<dialog> にして showModal で開く (0.1244 までは div に role=dialog・aria-modal)
    expect(src('src/html/04-app-screen.html')).toMatch(/<dialog id="overlay-help" aria-label="操作のヘルプ">/);
  });
});

describe('K1 閉じたレイヤの欄に Tab を止めない', () => {
  test('欄の中にフォーカスがあるときに閉じると、「レイヤ」のボタンへ戻す', () => {
    shownAll();
    const d = mk('<button id="layer-toggle-btn" class="active">レイヤ</button><div id="overlay-layers" class="show"><button id="lp-in">全非表示</button></div>');
    d.id = 'qd-test';
    LayerPanel.open = true;
    (document.getElementById('lp-in') as HTMLElement).focus();
    LayerPanel.hide();
    expect(LayerPanel.open).toBe(false);
    expect(document.getElementById('overlay-layers')!.classList.contains('show')).toBe(false);
    expect(document.activeElement?.id).toBe('layer-toggle-btn');
  });
  test('欄の外にフォーカスがあるときは動かさない', () => {
    shownAll();
    const d = mk('<button id="layer-toggle-btn">レイヤ</button><div id="overlay-layers" class="show"><button>全非表示</button></div><button id="else">別</button>');
    d.id = 'qd-test';
    LayerPanel.open = true;
    (document.getElementById('else') as HTMLElement).focus();
    LayerPanel.hide();
    expect(document.activeElement?.id).toBe('else');
  });
  test('閉じている間は visibility: hidden (閉じる動きの後)', () => {
    const css = src('src/styles/40-layers-ref-strip.css');
    const closed = css.match(/#overlay-layers \{[\s\S]*?\n {6}\}/)![0];
    expect(closed).toMatch(/visibility: hidden;/);
    expect(closed).toMatch(/visibility 0s \.25s/);
    expect(css).toMatch(/#overlay-layers\.show \{[\s\S]*?visibility: visible;/);
  });
});

describe('K4 閉じた引き出しに Tab を止めない。Esc で閉じる', () => {
  test('CSS: 閉じた引き出しは visibility: hidden、開いたら visible', () => {
    const css = src('src/styles/60-touch-ui.css');
    expect(css).toMatch(/body\.tree-drawer #sidebar \{[\s\S]*?visibility: hidden;[\s\S]*?transition: transform \.2s ease, visibility 0s \.2s;/);
    expect(css).toMatch(/body\.tree-drawer\.tree-open #sidebar \{[^}]*visibility: visible;/);
  });
  test('閉じるときにフォーカスを「ツリー」へ戻す・Tab で幕の裏へ出たら閉じる・Esc の枝', () => {
    const t = src('src/app/shell/touch-ui.ts');
    expect(t).toMatch(/focusInside\(document\.getElementById\('sidebar'\)\)\) \{\s*if \(!focusFirstShown\('tb-tree', 'tb-more'\)\)/);
    expect(t).toMatch(/pageEl\('sidebar'\)\.addEventListener\('focusout'/);
    expect(src('src/app/shell/start.ts')).toMatch(/else if \(TouchUi\.drawer && document\.body\.classList\.contains\('tree-open'\)\) TouchUi\.setDrawerOpen\(false\);/);
  });
  test('focusFirstShown: 見えない部品は飛ばして次へ', () => {
    const d = mk('<button id="ff1" hidden>1</button><button id="ff2">2</button>');
    d.id = 'qd-test';
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) { return (this.hidden ? [] : [{}]) as any; });
    expect(focusFirstShown('ff1', 'ff2')).toBe(true);
    expect(document.activeElement?.id).toBe('ff2');
    expect(focusFirstShown('none')).toBe(false);
  });
});

describe('K5 起動画面のあいだは裏の本体に Tab を止めない', () => {
  test('本体は inert で始まり、成果品を読み込んだら外す', () => {
    expect(src('src/html/04-app-screen.html')).toMatch(/<div id="workspace" inert>/);
    expect(src('src/app/shell/tree-view.ts')).toMatch(/pageEl\('workspace'\)\.removeAttribute\('inert'\)/);
  });
});

describe('K7 長い文書をキーで送れる', () => {
  test('文字の表示領域は Tab で止まれて名前がある。全体のキー操作に ↑↓・End の送りがある', () => {
    expect(src('src/html/04-app-screen.html')).toMatch(/<pre id="view-text" class="viewer-element" tabindex="0" aria-label="[^"]+"><\/pre>/);
    const s = src('src/app/shell/start.ts');
    expect(s).toMatch(/if \(PageBar\.step\(1\) \|\| scrollViewByKey\(e\)\) e\.preventDefault\(\);/);
    expect(s).toMatch(/case 'ArrowDown':\s*case 'ArrowUp':\s*case 'End':\s*if \(scrollViewByKey\(e\)\) e\.preventDefault\(\);/);
  });
});

describe('K8・K9 印刷・設定の欄', () => {
  test('holdNavKeys: 欄の中の送りのキーを裏へ渡さない (Ctrl 付き・ほかのキーは渡す)', () => {
    const d = mk('<div id="hold"><input type="checkbox" id="hc"></div>');
    d.id = 'qd-test';
    const pop = document.getElementById('hold') as HTMLElement;
    holdNavKeys(pop);
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key + (e.ctrlKey ? '+c' : ''));
    window.addEventListener('keydown', spy);
    try {
      const c = document.getElementById('hc') as HTMLElement;
      for (const k of ['ArrowRight', ' ', 'PageDown', 'Backspace']) c.dispatchEvent(kd(k));
      c.dispatchEvent(kd('p', { ctrlKey: true }));
      c.dispatchEvent(kd('Escape'));
      expect(seen).toEqual(['p+c', 'Escape']);
    } finally { window.removeEventListener('keydown', spy); }
  });
  test('印刷の欄: 閉じると、欄の中にあったフォーカスを開く前の所へ戻す', () => {
    shownAll();
    const d = mk('<button id="tb-print-t">印刷</button><div id="print-pop-t"><button id="pr-go-t">印刷…</button></div>');
    d.id = 'qd-test';
    const popBak = PrintUi.pop, btnBak = PrintUi.btn;
    try {
      PrintUi.pop = document.getElementById('print-pop-t');
      PrintUi.btn = document.getElementById('tb-print-t');
      PrintUi.backFocus = PrintUi.btn;
      (document.getElementById('pr-go-t') as HTMLElement).focus();
      PrintUi.close();
      expect(PrintUi.pop.hidden).toBe(true);
      expect(document.activeElement?.id).toBe('tb-print-t');
      expect(PrintUi.btn.getAttribute('aria-expanded')).toBe('false');
    } finally { PrintUi.pop = popBak; PrintUi.btn = btnBak; }
  });
  test('印刷の欄: 用紙を変えて作り直した後は同じ選択欄へ、外で送りのキーを押したら閉じる', () => {
    const p = src('src/app/shell/print.ts');
    expect(p).toMatch(/querySelector\('\[data-pref="recPaper"\]'\) as HTMLElement \| null;\s*if \(again\) again\.focus\(\);/);
    expect(p).toMatch(/NAV_KEYS\.includes\(e\.key\) && !focusInside\(PrintUi\.pop\)/);
  });
  test('設定の欄: 開いたら「×」へ、送りのキーを止め、Tab で外へ出たら閉じる', () => {
    const t = src('src/app/shell/touch-ui.ts');
    expect(t).toMatch(/if \(open && x\) x\.focus\(\);/);
    expect(t).toMatch(/holdNavKeys\(pop\);\s*pop\.addEventListener\('focusout'/);
  });
});

describe('K11 知らせを読み上げに届ける。待ちの経過の秒は読み上げない', () => {
  test('トーストの入れ物は role=status・aria-live=polite、失敗の知らせは role=alert', () => {
    vi.useFakeTimers();
    try {
      document.getElementById('toast-container')?.remove();
      showToast('読めませんでした');
      showToast('調べ終わると印刷できます', 'warning');
      const c = document.getElementById('toast-container')!;
      expect(c.getAttribute('role')).toBe('status');
      expect(c.getAttribute('aria-live')).toBe('polite');
      const [err, warn] = Array.from(c.children);
      expect(err.getAttribute('role')).toBe('alert');
      expect(warn.getAttribute('role')).toBe(null);
      vi.runAllTimers();
    } finally { vi.useRealTimers(); document.getElementById('toast-container')?.remove(); }
  });
  test('待ちの表示の経過の秒は aria-hidden', () => {
    const host = document.createElement('div');
    host.id = 'qd-test';
    document.body.appendChild(host);
    const b = Busy.show(host, '読み込んでいます');
    expect(host.querySelector('.qd-busy-time')!.getAttribute('aria-hidden')).toBe('true');
    b.done();
  });
});

describe('K12 文字のコントラスト 4.5:1 (ライト・ダーク)', () => {
  const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (c: number[], a: number, bg: number[]) => c.map((v, i) => v * a + bg[i] * (1 - a));
  const W = [255, 255, 255], K = [0, 0, 0];
  test('参考図・写真に戻るのボタン: 白い写真の上でも黒い写真の上でも 4.5 以上', () => {
    const css = src('src/styles/40-layers-ref-strip.css');
    for (const sel of ['\\.floating-ref-btn \\{', '\\.floating-ref-btn\\.is-back \\{']) {
      const m = css.match(new RegExp(sel + '[\\s\\S]*?background: rgba\\((\\d+), (\\d+), (\\d+), ([\\d.]+)\\)'))!;
      const c = [+m[1], +m[2], +m[3]], a = +m[4];
      expect(ratio(W, over(c, a, W))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(W, over(c, a, K))).toBeGreaterThanOrEqual(4.5);
    }
  });
  test('信憑性の「対象外」・設定と印刷の注記・控えめな字・押した状態のボタン (黒)', () => {
    const ref = src('src/styles/40-layers-ref-strip.css'), touch = src('src/styles/60-touch-ui.css'), pol = src('src/styles/70-polish.css');
    const none = ref.match(/tr\.auth-none td:nth-child\(3\) \{ color: (#[0-9a-f]{6}); \}/)![1];
    expect(ratio(rgb(none), W)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(none), rgb('#eef5ff'))).toBeGreaterThanOrEqual(4.5);   // 指した行
    for (const re of [/#settings-pop \.set-keep \{[^}]*color: (#[0-9a-f]{6})/, /#settings-pop \.set-note \{[^}]*color: (#[0-9a-f]{6})/, /#print-pop \.set-note \{[^}]*color: (#[0-9a-f]{6})/])
      expect(ratio(rgb(touch.match(re)![1]), W)).toBeGreaterThanOrEqual(4.5);
    const white = pol.match(/body\[data-theme="white"\] \{([\s\S]*?)\n {6}\}/)![1];
    const sub = white.match(/--c-sub: (#[0-9a-f]{6});/)![1];
    expect(white).toMatch(/--c-chrome: #eceff1;/);
    expect(ratio(rgb(sub), rgb('#eceff1'))).toBeGreaterThanOrEqual(4.5);   // 白い配色の操作欄の地
    const black = pol.match(/:root, body\[data-theme="black"\] \{[\s\S]*?--c-accent: (#[0-9a-f]{6});/)![1];
    expect(ratio(W, rgb(black))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('K10・K13・K14 の CSS', () => {
  test('K13: Markdown・文字の表示領域にフォーカスの印。図面の canvas は role=img、写真は alt を付ける', () => {
    expect(src('src/styles/70-polish.css')).toMatch(/#view-md:focus-visible, #view-text:focus-visible[^{]*\{ outline: 2px solid/);
    const h = src('src/html/04-app-screen.html');
    expect(h).toMatch(/<canvas id="view-cad-drawing" class="viewer-element" role="img" aria-label="図面"><\/canvas>/);
    expect(src('src/app/shell/show-preview.ts')).toMatch(/viewImageEl\.alt = fileData\.name \|\| '';/);
    expect(src('src/app/delivery/record-table.ts')).toMatch(/<img data-file-index="\$\{i\}" alt="" \/>/);
  });
  test('K10: 指の画面で、形式で絞るボタン・状態表示のボタン・ページ送り・信憑性の選択欄を大きくする', () => {
    const coarse = src('src/styles/70-polish.css').match(/K10[\s\S]*?@media \(pointer: coarse\) \{([\s\S]*?)\n {6}\}/)![1];
    for (const sel of ['.search-kind', '#sb-formats', '#auth-cols', '#page-bar button', '.lp-actions button', '.lp-solo']) expect(coarse).toContain(sel);
  });
  test('K14: 設定・印刷の欄の高さはツールバーの高さを引く。高さの小さい画面では参考図のボタンを横に並べる', () => {
    // 【変更 0.1675】設定と印刷のパネルの同じ形は 1 つの規則 (#settings-pop, #print-pop) に書く (0.1674 までは 2 つ)
    expect(src('src/styles/60-touch-ui.css')).toMatch(/#settings-pop, #print-pop \{[^}]*max-height: calc\(100dvh - 48px \* var\(--tb-scale\) - 10px\);/);
    expect(src('src/styles/70-polish.css')).toMatch(/@media \(max-height: 480px\) \{\s*#floating-ref-container \{ flex-direction: row;/);
  });
});
