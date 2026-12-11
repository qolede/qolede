// @vitest-environment happy-dom
// 【追加 0.2221】表示の欄ごと 90 度ずつ回す (base/view-turn の ViewTurn) の試験。角度の回り方、欄の大きさの入れ替え、
// 画面の座標・動きを回す前の向きに直す計算、ファイルを替えたときに戻すこと
import { afterEach, describe, expect, test } from 'vitest';
import { ViewTurn } from '../../src/app/base/view-turn';

const setup = () => {
  document.body.innerHTML = '<div id="content-pane"><div id="view-office" class="viewer-element"><svg id="s"></svg></div><pre id="view-text" class="viewer-element"></pre></div>';
  const pane = document.getElementById('content-pane')!;
  Object.defineProperty(pane, 'clientWidth', { value: 900, configurable: true });
  Object.defineProperty(pane, 'clientHeight', { value: 600, configurable: true });
  return { pane, office: document.getElementById('view-office')!, text: document.getElementById('view-text')!, svg: document.getElementById('s')! };
};
const rect = (el: Element, left: number, top: number, width: number, height: number) =>
  (el as any).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });

afterEach(() => ViewTurn.reset());

describe('ViewTurn', () => {
  test('右・左へ 90 度ずつ回り、360 で 0 に戻る', () => {
    const { office } = setup();
    ViewTurn.rotateBy(office, 90);
    expect(ViewTurn.deg).toBe(90);
    ViewTurn.rotateBy(office, -90); ViewTurn.rotateBy(office, -90);
    expect(ViewTurn.deg).toBe(270);
    ViewTurn.rotateBy(office, 90);
    expect(ViewTurn.deg).toBe(0);
    expect(office.classList.contains('qd-turn')).toBe(false);
  });
  test('横に倒すときは、欄の幅と高さを表示の欄の高さと幅にする', () => {
    const { office } = setup();
    ViewTurn.rotateBy(office, 90);
    expect(office.classList.contains('qd-turn')).toBe(true);
    expect(office.classList.contains('qd-turn-side')).toBe(true);
    expect(office.style.getPropertyValue('--qd-turn')).toBe('90deg');
    expect(office.style.getPropertyValue('--qd-turn-w')).toBe('600px');
    expect(office.style.getPropertyValue('--qd-turn-h')).toBe('900px');
    ViewTurn.rotateBy(office, 90);
    expect(office.classList.contains('qd-turn-side')).toBe(false);   // 180 度は大きさを変えない
  });
  test('ほかの欄に付け替えると前の欄からは外す。reset で 0 度に戻す', () => {
    const { office, text } = setup();
    ViewTurn.rotateBy(office, 90);
    ViewTurn.apply(text);
    expect(office.classList.contains('qd-turn')).toBe(false);
    expect(text.classList.contains('qd-turn-side')).toBe(true);
    ViewTurn.reset();
    expect(ViewTurn.deg).toBe(0);
    expect(text.classList.contains('qd-turn')).toBe(false);
    expect(ViewTurn.el).toBe(null);
  });
  test('画面の動きを回す前の向きに直す (CSS の rotate は時計回り)', () => {
    const { office, svg, text } = setup();
    expect(ViewTurn.vec(svg, 10, 3)).toEqual([10, 3]);   // 回していない
    ViewTurn.rotateBy(office, 90);
    // 90 度: 欄の右 (+x) は画面の下 (+y)。画面で右へ 10 動かすと、欄の中では上 (-y) へ 10
    expect(ViewTurn.vec(svg, 10, 0)).toEqual([0, -10]);
    expect(ViewTurn.vec(svg, 0, 10)).toEqual([10, -0]);
    expect(ViewTurn.vec(text, 10, 0)).toEqual([10, 0]);   // 回していない欄はそのまま
    ViewTurn.rotateBy(office, 90);
    expect(ViewTurn.vec(svg, 10, 3)).toEqual([-10, -3]);
    ViewTurn.rotateBy(office, 90);
    expect(ViewTurn.vec(svg, 10, 0)).toEqual([-0, 10]);
  });
  test('画面の座標を、回す前の向きの左上からの位置に直す', () => {
    const { office, svg } = setup();
    rect(svg, 100, 50, 200, 400);   // 回す前は 400×200 の図を 90 度回した外枠
    expect(ViewTurn.local(svg, 110, 60)).toEqual([10, 10]);   // 回していなければ左上からの差
    ViewTurn.rotateBy(office, 90);
    expect(ViewTurn.boxOf(svg)).toEqual([400, 200]);
    // 回す前の左上 (0,0) は、90 度回すと画面の外枠の右上に来る
    const [x, y] = ViewTurn.local(svg, 300, 50);
    expect(x).toBeCloseTo(0); expect(y).toBeCloseTo(0);
    // 真ん中は真ん中
    expect(ViewTurn.local(svg, 200, 250)).toEqual([200, 100]);
  });
});
