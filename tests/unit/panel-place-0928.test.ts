// @vitest-environment happy-dom
// 【追加 0.928】操作盤を畳む・属性とレイヤの大きさ・⚙ の「部品の位置」・開くたびに作る部品 (3D 点群の操作) の置き場
import { beforeEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PanelPlace } from '../../src/app/shell/panel-place';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const css = readFileSync(resolve(__dirname, '../../src/styles/70-polish.css'), 'utf8');

beforeEach(() => {
  localStorage.clear();
  PanelPlace.defs.clear();
  PanelPlace.places.clear();
  PanelPlace.onChange.length = 0;
  document.body.innerHTML = '<div id="workspace"><div id="content-pane">' +
    '<div id="view-dock"><div id="dock-tools"></div><div id="dock-file"></div></div>' +
    '<aside id="attr-host"><div class="attr-heading"><strong>属性</strong></div></aside>' +
    '<div id="overlay-layers"><div class="lp-head">レイヤ</div></div>' +
    '<div class="pv-wrap"></div></div></div><div id="settings-pop"></div>';
  PanelPlace.init();
});

describe('操作盤を畳む', () => {
  test('左端の入れ物に つまみ と 畳むボタン を並べる', () => {
    const h = $('dock-handle');
    expect(h.parentElement!.id).toBe('view-dock');
    expect(Array.from(h.children).map(c => c.className || c.id)).toEqual(['pp-grip', 'tb-btn']);
    expect($('dock-fold').getAttribute('aria-expanded')).toBe('true');
  });
  test('押すと畳み (可変の操作を隠す)、保存する。もう一度押すと広げる', () => {
    $('dock-fold').click();
    expect($('view-dock').classList.contains('dock-folded')).toBe(true);
    expect(localStorage.getItem('edeliv-dock-folded')).toBe('1');
    expect($('dock-fold').getAttribute('aria-label')).toBe('操作盤を広げる');
    $('dock-fold').click();
    expect($('view-dock').classList.contains('dock-folded')).toBe(false);
    expect(localStorage.getItem('edeliv-dock-folded')).toBeNull();
  });
  test('CSS: 畳んだときは可変の操作を隠し、1 段にする', () => {
    expect(css).toContain('#view-dock.dock-folded > #dock-tools { display: none !important; }');
    expect(css).toContain('#view-dock.dock-folded > #dock-handle, #view-dock.dock-folded > #dock-file { grid-row: 1; }');
  });
});

describe('属性・レイヤの大きさ', () => {
  test('内側の角を付け、保存した大きさを --pp-w / --pp-h に入れる。壊れた値は使わない', () => {
    expect($('attr-host').querySelector(':scope > .pp-size')).toBeTruthy();
    expect($('overlay-layers').querySelector(':scope > .pp-size')).toBeTruthy();
    expect($('view-dock').querySelector('.pp-size')).toBeNull();
    PanelPlace.setSize('attr', { w: 600.4, h: 300 });
    expect(localStorage.getItem('edeliv-size-attr')).toBe('600,300');
    expect($('attr-host').style.getPropertyValue('--pp-w')).toBe('600px');
    localStorage.setItem('edeliv-size-layers', 'abc');
    PanelPlace.applySize('layers');
    expect($('overlay-layers').style.getPropertyValue('--pp-w')).toBe('');
  });
  // 【追加 0.939】938-03
  test('幅だけ・高さだけの保存: 空の方は元の大きさのまま', () => {
    PanelPlace.setSize('attr', { w: null, h: 240 });
    expect(localStorage.getItem('edeliv-size-attr')).toBe(',240');
    expect(PanelPlace.getSize('attr')).toEqual({ w: null, h: 240 });
    expect($('attr-host').style.getPropertyValue('--pp-w')).toBe('');
    expect($('attr-host').style.getPropertyValue('--pp-h')).toBe('240px');
    PanelPlace.setSize('attr', { w: 500, h: null });
    expect(localStorage.getItem('edeliv-size-attr')).toBe('500,');
    expect($('attr-host').style.getPropertyValue('--pp-h')).toBe('');
    localStorage.setItem('edeliv-size-attr', ',');
    expect(PanelPlace.getSize('attr')).toBeNull();
    PanelPlace.setSize('attr', null);
    expect(localStorage.getItem('edeliv-size-attr')).toBeNull();
  });
});

describe('⚙ の「部品の位置」', () => {
  test('部品ごとの選択欄・畳む・初期値に戻す を置き、動かすと選択欄もそろう', () => {
    PanelPlace.buildSettings($('settings-pop'));
    const sels = Array.from(document.querySelectorAll<HTMLSelectElement>('#set-panel-place select'));
    expect(sels.map(s => s.dataset.ppSel)).toEqual(['dock', 'attr', 'layers', 'pv']);
    expect(sels.map(s => s.value)).toEqual(['br', 'tl', 'tr', 'tl']);
    PanelPlace.set('dock', 'tc');
    expect(sels[0].value).toBe('tc');
    sels[1].value = 'bl'; sels[1].dispatchEvent(new Event('change'));
    expect($('attr-host').dataset.place).toBe('bl');
  });
  test('「位置と大きさを初期値に戻す」で、置き場・大きさ・畳んだ状態の保存を消す', () => {
    PanelPlace.buildSettings($('settings-pop'));
    PanelPlace.set('layers', 'bc');
    PanelPlace.setSize('attr', { w: 500, h: 300 });
    PanelPlace.setFolded(true);
    $('pp-reset').click();
    expect(Object.keys(localStorage).filter(k => k.startsWith('edeliv-'))).toEqual([]);
    expect($('overlay-layers').dataset.place).toBe('tr');
    expect($('view-dock').classList.contains('dock-folded')).toBe(false);
    expect(($('pp-fold-box') as HTMLInputElement).checked).toBe(false);
  });
});

describe('開くたびに作る部品', () => {
  test('3D 点群の操作も、置き場を変えると付け直す (0.927 までは変わらなかった)', () => {
    const tools = document.createElement('div');
    tools.className = 'pv-tools';
    document.querySelector('.pv-wrap')!.appendChild(tools);
    PanelPlace.attach('pv', tools);
    expect(tools.dataset.place).toBe('tl');
    (tools.querySelector('.pp-grip') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(tools.dataset.place).toBe('tc');
  });
});
