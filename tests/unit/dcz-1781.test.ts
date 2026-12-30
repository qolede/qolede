// 【追加 0.1781】DynaCAD の用紙 (縮小画像の直後の記録) と、縮小画像と見比べて用紙の範囲で開くかの判定
import { expect, test } from 'vitest';
import { dczPaper } from '../../src/cad-engine/dcz/thumb';
import { dczPaperScore, dczPickPaper } from '../../src/cad-engine/dcz/paper';
import { Bounds2D, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

/** 署名・2×2 画素の DIB・用紙の記録 (u32 = 種類 | 縦置き << 16、自由なら幅・高さの double) */
function sample(kind: number, portrait = 0, wh: [number, number] | null = null) {
  const head = new TextEncoder().encode('DynaCAD21 Ver.1.00\r\n\x1a\0\x01\0\0\0図面\0\0\0\0');
  const bih = new Uint8Array(40), dv = new DataView(bih.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, 2, true); dv.setInt32(8, 2, true); dv.setUint16(12, 1, true); dv.setUint16(14, 8, true); dv.setUint32(32, 2, true);
  const rest = new Uint8Array(8 + 8 + 64), rv = new DataView(rest.buffer);   // 色の表 2 色 + 画素 2 行 (4 バイトずつ) + 用紙
  rv.setUint32(16, kind | (portrait << 16), true);
  if (wh) { rv.setFloat64(20, wh[0], true); rv.setFloat64(28, wh[1], true); }
  const out = new Uint8Array(head.length + 40 + rest.length);
  out.set(head); out.set(bih, head.length); out.set(rest, head.length + 40);
  return out;
}

test('用紙の種類: 0〜4 = A0〜A4、14 = 自由、上位 16 ビット 1 = 縦置き', () => {
  expect(dczPaper(sample(1))).toEqual({ width: 841, height: 594 });
  expect(dczPaper(sample(3, 1))).toEqual({ width: 297, height: 420 });
  expect(dczPaper(sample(14, 0, [728, 515]))).toEqual({ width: 728, height: 515 });
  expect(dczPaper(sample(9))).toBeNull();
  expect(dczPaper(new Uint8Array(4096))).toBeNull();
});

/** 幅 W・高さ H の縮小画像 (白地) に、範囲 win の中の線を黒で引いたもの */
function thumbOf(W: number, H: number, segs: number[][], win: Bounds2D) {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  const s = Math.min(W / win.width(), H / win.height());
  for (const [ax, ay, bx, by] of segs) for (let k = 0; k <= 400; k++) {
    const x = Math.floor((ax + (bx - ax) * k / 400 - win.minX) * s), y = Math.floor(H - (ay + (by - ay) * k / 400 - win.minY) * s);
    if (x >= 0 && x < W && y >= 0 && y < H) rgba.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
  }
  return { width: W, height: H, rgba };
}

test('用紙の外に写しを並べた図面は用紙の範囲、用紙を原点から離した図面は全体の範囲', () => {
  const P = new EntityProperties();
  const frame = (dx: number) => [[-400 + dx, -280, 400 + dx, -280], [400 + dx, -280, 400 + dx, 280], [400 + dx, 280, -400 + dx, 280], [-400 + dx, 280, -400 + dx, -280], [-400 + dx, -280, 400 + dx, 280]];
  const paper = new Bounds2D(-420.5, -297, 420.5, 297);
  // 用紙の中に 1 枚、右に写しが 4 枚。縮小画像は用紙の中の 1 枚
  const segs = [0, 1000, 2000, 3000, 4000].flatMap(dx => frame(dx));
  const ents = segs.map(([a, b, c, d]) => new CadLine(new Point2D(a, b), new Point2D(c, d), P));
  const ext = new Bounds2D(-400, -280, 4400, 280);
  const sc = dczPaperScore(thumbOf(192, 136, frame(0), paper), ents, paper, ext);
  expect(sc.paper).toBeGreaterThan(0.8);
  expect(dczPickPaper(sc, paper, ext)).toBe('paper');
  // 用紙が右の 1 枚 (原点から離れた所) にある図面。縮小画像はその 1 枚だけ
  const far = frame(4000), ents2 = far.map(([a, b, c, d]) => new CadLine(new Point2D(a, b), new Point2D(c, d), P));
  const ext2 = new Bounds2D(3600, -280, 4400, 280);
  const sc2 = dczPaperScore(thumbOf(192, 136, far, paper), ents2, paper, ext2);
  expect(dczPickPaper(sc2, paper, ext2)).toBeNull();
  // 縮小画像が無ければ、図形が用紙に収まるときだけ
  expect(dczPickPaper(null, paper, new Bounds2D(-400, -280, 400, 280))).toBe('paper');
  expect(dczPickPaper(null, paper, ext)).toBeNull();
  // 左下を原点に置いた用紙: 中心の 1 枚と右上の写し。縮小画像は右上の写し (0,0)-(841,594) の方
  const up = [[0, 0, 841, 0], [841, 0, 841, 594], [841, 594, 0, 594], [0, 594, 0, 0], [0, 0, 841, 594], [100, 500, 300, 500]];
  const both = frame(0).concat(up), ents3 = both.map(([a, b, c, d]) => new CadLine(new Point2D(a, b), new Point2D(c, d), P));
  const ext3 = new Bounds2D(-400, -280, 841, 594);
  const sc3 = dczPaperScore(thumbOf(192, 136, up, new Bounds2D(0, 0, 841, 594)), ents3, paper, ext3);
  expect(dczPickPaper(sc3, paper, ext3)).toBe('corner');
});
