// @vitest-environment happy-dom
// 【追加 0.978】UI・UX の改良 (UIUX改良案 1・2・5・14) の試験
import { afterEach, expect, test } from 'vitest';
import { FitInsets, InitialFit } from '../../src/app/base/view-prefs';
import { MdRender } from '../../src/app/formats/text/md-render';

afterEach(() => { document.body.innerHTML = ''; InitialFit.current = 'kind'; });

function rect(el: HTMLElement, r: { top: number; left: number; width: number; height: number }) {
  el.getBoundingClientRect = () => ({ top: r.top, left: r.left, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON() { return r; } }) as DOMRect;
}

test('FitInsets: 枠の下半分にある操作盤は下から、上半分にある参考図の帯は上から覆うと数える', () => {
  document.body.innerHTML = '<div id="pane"></div><div id="view-dock"></div><div id="floating-ref-container"></div><div id="page-bar" hidden></div>';
  const pane = document.getElementById('pane')!;
  rect(pane, { top: 100, left: 0, width: 1000, height: 600 });
  rect(document.getElementById('view-dock')!, { top: 640, left: 300, width: 600, height: 50 });
  rect(document.getElementById('floating-ref-container')!, { top: 100, left: 0, width: 1000, height: 80 });
  rect(document.getElementById('page-bar')!, { top: 300, left: 0, width: 10, height: 10 });
  const z = FitInsets.of(pane);
  expect(z.bottom).toBe(700 - 640 + FitInsets.GAP);
  expect(z.top).toBe(180 - 100 + FitInsets.GAP);
});

test('FitInsets: 枠の外の部品は数えず、覆う高さは枠の 35% までにする', () => {
  document.body.innerHTML = '<div id="pane"></div><div id="view-dock"></div><div id="text-tools"></div>';
  const pane = document.getElementById('pane')!;
  rect(pane, { top: 0, left: 0, width: 800, height: 400 });
  rect(document.getElementById('view-dock')!, { top: 420, left: 0, width: 300, height: 40 });   // 枠の外 (下)
  rect(document.getElementById('text-tools')!, { top: 150, left: 0, width: 300, height: 249 });   // 下半分に中心、大きすぎる
  const z = FitInsets.of(pane);
  expect(z.top).toBe(0);
  expect(z.bottom).toBeCloseTo(400 * 0.35);
  expect(FitInsets.of(null)).toEqual({ top: 0, bottom: 0 });
});

test('InitialFit: 既定は種類で選ぶ。写真・図面は全体、Word などは幅、PDF は自動', () => {
  InitialFit.current = InitialFit.norm(null);
  expect(InitialFit.current).toBe('kind');
  expect(InitialFit.pick('image').mode).toBe('both');
  expect(InitialFit.pick('tiff').mode).toBe('both');
  expect(InitialFit.cad().mode).toBe('both');
  expect(InitialFit.pick('office').mode).toBe('width');
  expect(InitialFit.pick('pdf').mode).toBe('auto');
  expect(InitialFit.nativeParam({ w: 595, h: 842 }, 1000, 600)).toBe('view=FitH');
  expect(InitialFit.nativeParam({ w: 2000, h: 600 }, 1000, 600)).toBe('view=FitH');   // 横長で枠より横長なら幅 (全体と同じ決め方)
  expect(InitialFit.nativeParam({ w: 3370, h: 2384 }, 1000, 600)).toBe('view=FitV');
  expect(InitialFit.norm('both')).toBe('both');   // 前に全体を選んで保存した人はそのまま
});

test('Markdown の相対リンクは成果品の中のファイルを開くリンクにし、外へは出さない', () => {
  // markdown-it を使わずに、解き方と通す決まりだけを見る
  expect(MdRender.REL.test('週報_第12週.txt')).toBe(true);
  expect(MdRender.REL.test('../DOC/a.pdf')).toBe(true);
  expect(MdRender.REL.test('https://example.jp/')).toBe(false);
  expect(MdRender.REL.test('javascript:alert(1)')).toBe(false);
  expect(MdRender.REL.test('//evil.example/')).toBe(false);
  expect(MdRender.REL.test('#fn1')).toBe(false);
  expect(MdRender.resolveRel('DOC/打合せメモ.md', '週報_第12週.txt')).toBe('DOC/週報_第12週.txt');
  expect(MdRender.resolveRel('DOC/打合せメモ.md', '../PHOTO/PIC/P0000001.JPG')).toBe('PHOTO/PIC/P0000001.JPG');
  expect(MdRender.resolveRel('DOC/a.md', './b%20c.txt#x')).toBe('DOC/b c.txt');
  expect(MdRender.resolveRel('a.md', '../../x.txt')).toBeNull();   // 成果品の外
});
