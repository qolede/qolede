// @vitest-environment happy-dom
// 【追加 0.927】操作盤も 6 か所に置ける。ページ送り・文字の帯・参考図のボタン・3D の情報は、それに付いて動く
import { flattenCss } from './css-flat';
import { beforeEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PanelPlace, stackOffsets } from '../../src/app/shell/panel-place';

const read = (p: string) => flattenCss(readFileSync(resolve(__dirname, '../..', p), 'utf8'));   // 【変更 0.1250】入れ子をほどいて見る
const $ = (id: string) => document.getElementById(id) as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  PanelPlace.defs.clear();
  PanelPlace.places.clear();
  document.body.innerHTML = '<div id="workspace"><div id="viewer-column"><div id="content-pane">' +
    '<div id="page-bar"></div><div id="text-tools" hidden></div><div id="floating-ref-container"></div>' +
    '<div id="view-dock"><div id="dock-tools"></div><div id="dock-file"></div></div>' +
    '<div class="pv-wrap"><div class="pv-info"></div><div class="pv-hint"></div></div>' +
    '</div><div id="viewer-shelf"></div></div></div>';
  PanelPlace.register({ name: 'dock', label: '操作盤', def: 'br', prio: 0, edge: 12, el: () => $('view-dock'), head: el => el });
});

describe('付いて動く部品の置き場', () => {
  test('初期値: 操作盤は右下。ページ送り・文字の帯・参考図のボタンも右下、3D の情報は左下と右下', () => {
    PanelPlace.followers();
    expect($('view-dock').dataset.place).toBe('br');
    expect($('page-bar').dataset.place).toBe('br');
    expect($('text-tools').dataset.place).toBe('br');
    expect($('floating-ref-container').dataset.place).toBe('br');
    expect((document.querySelector('.pv-info') as HTMLElement).dataset.place).toBe('bl');
    expect((document.querySelector('.pv-hint') as HTMLElement).dataset.place).toBe('br');
    expect($('content-pane').classList.contains('pp-dock-top')).toBe(false);
  });
  test('操作盤を上に置くと、ページ送りは同じ置き場、参考図のボタンは右下に残る。内容に pp-dock-top を付ける', () => {
    PanelPlace.set('dock', 'tl');
    PanelPlace.followers();
    expect($('page-bar').dataset.place).toBe('tl');
    expect($('text-tools').dataset.place).toBe('tl');
    expect($('floating-ref-container').dataset.place).toBe('br');
    expect($('content-pane').classList.contains('pp-dock-top')).toBe(true);
  });
  test('操作盤を左下に置くと、参考図のボタンも左下に積む', () => {
    PanelPlace.set('dock', 'bl');
    const f = PanelPlace.followers();
    expect($('floating-ref-container').dataset.place).toBe('bl');
    const order = f.filter(m => m.place === 'bl').sort((a, b) => a.prio - b.prio).map(m => m.el.id || m.el.className);
    expect(order).toEqual(['view-dock', 'page-bar', 'text-tools', 'floating-ref-container', 'pv-info']);
  });
  test('操作盤が無い (隠れている) ときは、ページ送りは下の中央、文字の帯は右下', () => {
    $('view-dock').hidden = true;
    PanelPlace.set('dock', 'tl');
    PanelPlace.followers();
    expect($('page-bar').dataset.place).toBe('bc');
    expect($('text-tools').dataset.place).toBe('br');
  });
  test('⚙ で内容の外 (下の棚) に出した部品は並べない', () => {
    for (const id of ['view-dock', 'page-bar', 'text-tools']) $('viewer-shelf').appendChild($(id));
    const f = PanelPlace.followers();
    expect(f.map(m => m.el.id).filter(Boolean)).toEqual(['floating-ref-container']);
    expect($('floating-ref-container').dataset.place).toBe('br');
  });
});

describe('積み方', () => {
  test('横の範囲が重なる相手の内側にだけ積む (横に長い操作盤は隣の置き場にもかかる)', () => {
    const dock = { edge: 12, h: 44, shown: true, x0: 400, x1: 1260 };
    const attrLeft = { edge: 15, h: 300, shown: true, x0: 371, x1: 821 };
    const attrFar = { edge: 15, h: 300, shown: true, x0: 0, x1: 360 };
    expect(stackOffsets([dock, attrLeft])).toEqual([12, 64]);
    expect(stackOffsets([dock, attrFar])).toEqual([12, 15]);
  });
});

describe('CSS', () => {
  const polish = read('src/styles/70-polish.css'), touch = read('src/styles/60-touch-ui.css'), viewers = read('src/styles/30-viewers.css');
  test('「操作盤は右下」を前提に上へ逃がす古い決まりを消した', () => {
    for (const css of [polish, touch, viewers]) {
      expect(css).not.toMatch(/:has\(#view-dock:not\(\[hidden\]\)\)[^{]*#page-bar\.show[^{]*\{/);
      expect(css).not.toMatch(/:has\(#view-dock:not\(\[hidden\]\)\)[^{]*#floating-ref-container[^{]*\{/);
      expect(css).not.toMatch(/:has\(#view-dock:not\(\[hidden\]\)\) \.pv-(info|hint)/);
    }
  });
  test('操作盤の並びは つまみ | 可変の操作 | 送り。2 段のときは 2 段目に つまみ と 送り (0.928 からつまみは #dock-handle の中)', () => {
    expect(polish).toContain('grid-template-columns: auto minmax(0, 1fr) auto;');
    expect(polish).toContain('#view-dock.dock-stacked > #dock-handle { grid-column: 1; grid-row: 2; }');
  });
  test('操作盤を上に置いたときは、動画・音声と文字の上を空ける', () => {
    expect(viewers).toContain('#content-pane.pp-dock-top #view-video, #content-pane.pp-dock-top #view-audio');
    expect(viewers).toMatch(/padding: max\(24px, calc\(var\(--cover-top, 0px\) \+ 12px\)\) 28px/);
  });
});
