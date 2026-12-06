// @vitest-environment happy-dom
// 【追加 0.926】部品の置き場 (PanelPlace): 6 か所への吸い付き・矢印キー・積み方・保存と初期値に戻す
import { flattenCss } from './css-flat';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PanelPlace, PLACES, nearestPlace, stackOffsets, stepPlace } from '../../src/app/shell/panel-place';
import { clearSavedPrefs } from '../../src/app/base/view-prefs';

const css = flattenCss(readFileSync(resolve(__dirname, '../../src/styles/70-polish.css'), 'utf8'));   // 【変更 0.1250】入れ子をほどいて見る
const kd = (key: string) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

beforeEach(() => {
  localStorage.clear();
  PanelPlace.defs.clear();
  PanelPlace.places.clear();
  document.body.innerHTML = '<div id="workspace"><div id="content-pane">' +
    '<aside id="attr-host"><div class="attr-heading"><strong>属性</strong><button id="attr-close">閉じる</button></div></aside>' +
    '<div id="overlay-layers"><div class="lp-head">レイヤ</div></div></div></div>';
});
afterEach(() => { vi.restoreAllMocks(); });

describe('置き場の決め方', () => {
  test('横は 3 等分、縦は 2 等分で、近い置き場に吸い付く', () => {
    expect(nearestPlace(10, 10, 900, 600)).toBe('tl');
    expect(nearestPlace(450, 10, 900, 600)).toBe('tc');
    expect(nearestPlace(890, 290, 900, 600)).toBe('tr');
    expect(nearestPlace(10, 310, 900, 600)).toBe('bl');
    expect(nearestPlace(450, 590, 900, 600)).toBe('bc');
    expect(nearestPlace(899, 599, 900, 600)).toBe('br');
  });
  test('矢印キーは隣の置き場へ。端では止まる', () => {
    expect(stepPlace('tl', 'ArrowRight')).toBe('tc');
    expect(stepPlace('tc', 'ArrowRight')).toBe('tr');
    expect(stepPlace('tr', 'ArrowRight')).toBe('tr');
    expect(stepPlace('tr', 'ArrowDown')).toBe('br');
    expect(stepPlace('bl', 'ArrowLeft')).toBe('bl');
    expect(stepPlace('bc', 'ArrowUp')).toBe('tc');
  });
  test('同じ置き場の部品は端から順に積む。見えていない部品は場所を取らない', () => {
    expect(stackOffsets([{ edge: 12, h: 44, shown: true }, { edge: 15, h: 300, shown: true }])).toEqual([12, 64]);
    expect(stackOffsets([{ edge: 12, h: 44, shown: false }, { edge: 15, h: 300, shown: true }])).toEqual([12, 15]);
    expect(stackOffsets([{ edge: 8, h: 30, shown: true }, { edge: 15, h: 10, shown: true }, { edge: 15, h: 10, shown: true }])).toEqual([8, 46, 64]);
  });
});

describe('登録・保存・初期値に戻す', () => {
  const reg = () => {
    PanelPlace.register({ name: 'attr', label: '属性', def: 'tl', prio: 50, edge: 15, el: () => document.getElementById('attr-host'), head: el => el.querySelector('.attr-heading') });
    PanelPlace.register({ name: 'layers', label: 'レイヤ', def: 'tr', prio: 40, edge: 15, el: () => document.getElementById('overlay-layers'), head: el => el.querySelector('.lp-head') });
  };
  test('つまみを見出しの先頭に入れ、初期値の置き場を付ける', () => {
    reg();
    const host = document.getElementById('attr-host')!;
    const g = host.querySelector('.attr-heading > .pp-grip') as HTMLButtonElement;
    expect(g).toBeTruthy();
    expect(g.type).toBe('button');
    expect(g.getAttribute('aria-label')).toContain('左上');
    expect(host.dataset.place).toBe('tl');
    expect(document.getElementById('overlay-layers')!.dataset.place).toBe('tr');
  });
  test('矢印キーで動かすと保存し、ファイル送りのキーには渡さない', () => {
    reg();
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    const g = document.querySelector('#attr-host .pp-grip') as HTMLElement;
    g.dispatchEvent(kd('ArrowRight'));
    g.dispatchEvent(kd('ArrowDown'));
    expect(document.getElementById('attr-host')!.dataset.place).toBe('bc');
    expect(localStorage.getItem('edeliv-place-attr')).toBe('bc');
    expect(seen).not.toHaveBeenCalled();
    expect(document.getElementById('pp-live')!.textContent).toContain('下の中央');
    window.removeEventListener('keydown', seen);
  });
  test('保存した置き場を次回も使う。初期値に戻すとキーを消す', () => {
    localStorage.setItem('edeliv-place-layers', 'bl');
    localStorage.setItem('edeliv-place-attr', 'zz');   // 壊れた値は初期値
    reg();
    expect(document.getElementById('overlay-layers')!.dataset.place).toBe('bl');
    expect(document.getElementById('attr-host')!.dataset.place).toBe('tl');
    PanelPlace.resetAll();
    expect(localStorage.getItem('edeliv-place-layers')).toBeNull();
    expect(document.getElementById('overlay-layers')!.dataset.place).toBe('tr');
  });
  test('⚙ の「すべて初期値に戻す」(edeliv- のキーを消す) の対象になる', () => {
    reg();
    PanelPlace.set('attr', 'br');
    expect(localStorage.getItem('edeliv-place-attr')).toBe('br');
    clearSavedPrefs();
    expect(localStorage.getItem('edeliv-place-attr')).toBeNull();
  });
  test('描き直しでつまみが消えても入れ直す (レイヤ)', async () => {
    reg();
    const lp = document.getElementById('overlay-layers')!;
    lp.innerHTML = '<div class="lp-head">レイヤ 2</div>';
    await new Promise(r => setTimeout(r, 0));
    expect(lp.querySelectorAll('.lp-head > .pp-grip').length).toBe(1);
  });
});

describe('CSS', () => {
  test('6 か所の置き方は内容の中だけに効き、⚙ で外に出した部品ではつまみを隠す', () => {
    for (const p of ['^="t"', '^="b"', '$="l"', '$="r"', '$="c"']) expect(css).toContain('#content-pane [data-pp][data-place' + p + ']');
    expect(css).toContain('#viewer-shelf .pp-grip { display: none; }');
    expect(PLACES.length).toBe(6);
  });
  test('つまみは指で押せる大きさ (44px)。印刷には出さない', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{ \.pp-grip \{ width: 44px; height: 44px; \} \}/);
    expect(css).toMatch(/@media print \{ \.pp-grip, \.pp-veil \{ display: none !important; \} \}/);
  });
});
