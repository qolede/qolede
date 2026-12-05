// @vitest-environment happy-dom
// 【追加 0.996】⚙・「…」・印刷の欄を押したボタンのすぐ下に出す (anchorPop)、ツールバーのボタンを幅に応じて「…」へ移す順、
// 写真を合わせる前の大きさで描かない (ImageView.settle) の試験
import fs from 'node:fs';
import { afterEach, expect, test } from 'vitest';
import { anchorPop } from '../../src/app/base/prelude';

afterEach(() => { document.body.innerHTML = ''; });

function rect(el: HTMLElement, r: { top: number; left: number; width: number; height: number }) {
  el.getBoundingClientRect = () => ({ top: r.top, left: r.left, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON() { return r; } }) as DOMRect;
  el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
}
function setup(btnLeft: number, popWidth: number) {
  document.body.innerHTML = '<button id="b">⚙</button><div id="p"></div>';
  const b = document.getElementById('b')!, p = document.getElementById('p')!;
  rect(b, { top: 4, left: btnLeft, width: 60, height: 30 });
  Object.defineProperty(p, 'offsetWidth', { configurable: true, get: () => popWidth });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, get: () => 1366 });
  return { b, p };
}

test('anchorPop: ボタンの左端にそろえて、ボタンのすぐ下に出す', () => {
  const { b, p } = setup(500, 450);
  anchorPop(p, b);
  expect(p.style.left).toBe('500px');
  expect(p.style.top).toBe('38px');
  expect(p.style.right).toBe('auto');
});

test('anchorPop: 窓の右へはみ出すときはボタンの右端にそろえ、それでもはみ出せば窓の中へ寄せる', () => {
  let { b, p } = setup(1100, 450);
  anchorPop(p, b);
  expect(p.style.left).toBe((1160 - 450) + 'px');
  ({ b, p } = setup(100, 1500));
  anchorPop(p, b);
  expect(p.style.left).toBe('8px');
});

test('anchorPop: ボタンが見えていなければ CSS の既定の位置に戻す', () => {
  const { b, p } = setup(500, 450);
  anchorPop(p, b);
  b.getClientRects = () => [] as unknown as DOMRectList;
  anchorPop(p, b);
  expect(p.style.left).toBe('');
  expect(p.style.top).toBe('');
});

test('ツールバー: 幅に収まらないときだけ移す。信憑性確認は早めに、閲覧履歴を進むは最後に移す。「？」が右端', () => {
  const src = fs.readFileSync('src/app/shell/touch-ui.ts', 'utf8');
  const m = src.match(/FOLDED: \[([^\]]*)\]/);
  expect(m).toBeTruthy();
  const order = m![1].split(',').map(s => s.trim().replace(/'/g, ''));
  expect(order[order.length - 1]).toBe('btn-forward');
  expect(order.indexOf('tb-auth')).toBeLessThan(order.indexOf('tb-root'));
  expect(src).toMatch(/for \(const el of folded\) \{\s*if \(!overflow\(\)\) break;/);
  expect(src).toMatch(/helpBtn\.before\(more\)/);
  expect(src).not.toMatch(/TouchUI\.FOLDED\.forEach\(id => \{ const el = document\.getElementById\(id\); if \(el\) el\.classList\.add\('tb-folded'\)/);
});

test('写真: src を入れた直後 (描く前) に合わせ、前の写真を残している間は reset で大きさを変えない', () => {
  const src = fs.readFileSync('src/app/shell/gallery.ts', 'utf8');
  expect(src).toMatch(/new MutationObserver\(\(\) => ImageView\.settle\(\)\)\.observe\(ImageView\.el, \{ attributes: true, attributeFilter: \['src'\] \}\)/);
  expect(src).toMatch(/if \(!ImageHold\.isHolding\(\)\) ImageView\.apply\(\);\n  \},/);
  const css = fs.readFileSync('src/styles/70-polish.css', 'utf8');
  expect(css).toMatch(/img#view-image\.qd-fitting \{ visibility: hidden; \}/);
});
