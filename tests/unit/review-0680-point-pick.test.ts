// @vitest-environment happy-dom
// 【追加 0.813】0.680 のレビューの点群測定のクリップとクリック位置。レビューの台本は 0.762 からの組み立てでは中を取り出せないので、
// 同じ条件 (視点 (0,-10,0)・近 0.02・遠 70 の透視、100×100 と 500×500 の画面) をここで作る
import { afterEach, describe, expect, test, vi } from 'vitest';
import { mat4LookAt, mat4MulF32, mat4Perspective } from '../../src/app/formats/landxml/landxml-gl';
import { PointView } from '../../src/app/formats/points/point-view';

function setup(pts: number[][], size: number, W: number) {
  const P = PointView as any;
  const cv = document.createElement('canvas');
  cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: W, height: W, right: W, bottom: W, x: 0, y: 0, toJSON() {} }) as DOMRect;
  P.canvas = cv;
  P.ps = { n: pts.length, pos: new Float32Array(pts.flat()) };
  P.vp = mat4MulF32(mat4Perspective(Math.PI / 4, 1, 0.02, 70), mat4LookAt([0, -10, 0], [0, 0, 0], [0, 0, 1]));
  P.clipAxis = -1;
  P.swap = false;
  P.size = size;
  P.picks = [];
  vi.spyOn(P, 'showMeasure').mockImplementation(() => {});
  vi.spyOn(P, 'schedule').mockImplementation(() => {});
  return P;
}

describe('点群の測定で選ぶ点', () => {
  afterEach(() => { vi.restoreAllMocks(); const P = PointView as any; P.ps = null; P.vp = null; P.canvas = null; P.picks = []; });
  test('近い切り取り面より手前の (描かれない) 点は選ばず、重なる見える点を選ぶ', () => {
    const P = setup([[0, -9.99, 0], [0, 0, 0]], 2, 100);
    P.pick(50, 50);
    expect(P.picks).toEqual([[0, 0, 0]]);
  });
  test('カーソルの真下の点を、離れた手前の点より先に選ぶ', () => {
    // 手前の A は中央から約 12 px 離れ、奥の B は真下
    const P = setup([[0.1, -5, 0], [0, 5, 0]], 2, 500);
    P.pick(250, 250);
    expect(P.picks[0][1]).toBeCloseTo(5);
  });
  test('点の上で重なっていれば手前を選ぶ。点の上に無ければ一番近い点', () => {
    let P = setup([[0, 5, 0], [0, -5, 0]], 2, 500);
    P.pick(250, 250);
    expect(P.picks[0][1]).toBeCloseTo(-5);
    P = setup([[0.1, -5, 0], [0.33, 5, 0]], 2, 500);   // どちらも点の上ではない: 近い A (約 12.1 px。B は約 13.3 px) を選ぶ
    P.pick(250, 250);
    expect(P.picks[0][1]).toBeCloseTo(-5);
  });
});
