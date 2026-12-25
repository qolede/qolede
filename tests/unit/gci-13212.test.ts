// 【追加 0.13212】一太郎に貼った花子の図の控え (JSSnapShot32) の、曲線・数式の線・線種・切り抜きの範囲
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd';

const i32 = (...v: number[]) => v.flatMap(x => [x & 255, x >> 8 & 255, x >> 16 & 255, x >> 24 & 255]);
const rec = (type: number, ...v: number[]) => [...i32(8 + v.length * 4, type), ...i32(...v)];
function shot(recs: number[][]) {
  const body = recs.flat(), b = new Uint8Array(128 + body.length), v = new DataView(b.buffer);
  b.set([...'JSSnapShot32'].map(c => c.charCodeAt(0))); b.set([71, 67, 73], 44); b.set(body, 128);
  v.setUint32(36, b.length - 32, true); v.setUint32(56, recs.length, true); v.setUint32(60, b.length - 128, true); v.setUint32(72, 600, true); v.setUint32(76, 400, true);
  return b;
}
const svg = (...recs: number[][]): string => Jtd.gciSvg(shot(recs))!.svg;
const pen = (id: number, color: number, w: number) => rec(112, 28, id, color, w, 0, 0, 0, 0, 0);
const fill = (id: number, color: number) => rec(130, 28, id, color, 0xffffff, 0, 16, 0, 0, 0);
const line = rec(194, 1, 2, 3, 4);

describe('0.13212 花子の図の控え (GCI)', () => {
  test('数式の根号: 76〜77 の曲線で囲んだ所を塗り、198 の曲線はペンで描く', () => {
    const s = svg(pen(16, 0, 1), fill(17, 0xff), rec(96, 16, 0), rec(96, 17, 0), rec(198, 4, 32, 1, 0, 0, 1, 1, 2, 2, 3, 3),
      rec(76), rec(208, 10, 20), rec(215, 6, 48, 11, 21, 12, 22, 13, 23, 14, 24, 15, 25, 16, 26), rec(208, 30, 40), rec(77));
    expect(s).toContain('<path d="M0 0C1 1 2 2 3 3" fill="none" stroke="#000000" stroke-width="1.00"/>');
    expect(s).toContain('<path d="M10 20C11 21 12 22 13 23C14 24 15 25 16 26M30 40" fill="#ff0000"/>');
  });
  test('76〜77 の外の線は 209 で描く。1 なら閉じて塗る', () => {
    expect(svg(rec(208, 1, 2), rec(212, 3, 4), rec(212, 5, 6), rec(209, 0))).toContain('<path d="M1 2L3 4L5 6" fill="none" stroke=');
    expect(svg(rec(208, 1, 2), rec(212, 3, 4), rec(212, 5, 6), rec(209, 1))).toContain('<path d="M1 2L3 4L5 6Z" fill="#ffffff" stroke=');
  });
  test('数式の分数の横線は、178 の太さで描く', () => {
    expect(svg(rec(178, 40, 16, 0, 0, 20, 0, 0, 0, 20, 0, 1, 0), rec(96, 16, 0), rec(202, 40, 46, 319, 46))).toContain('<line x1="40" y1="46" x2="319" y2="46" stroke="#000000" stroke-width="20.00"/>');
  });
  test('104〜105 の切り抜きの範囲は線にしない', () => {
    const box = rec(195, 5, 40, 1, 0, 0, 9, 0, 9, 9, 0, 9, 0, 0);
    expect(svg(rec(104), box, rec(105, 21), line)).not.toContain('<polyline');
    expect(svg(rec(104), rec(105, 21), box)).toContain('<polyline');
    expect(Jtd.gciSvg(shot([rec(104), box, rec(105, 21)]))).toBeNull();
  });
  test('線種: 破線・鎖線の長さは目盛り (+16) の倍数、-1 と 0 は実線', () => {
    const dash = (...v: number[]) => /stroke-dasharray="([^"]*)"/.exec(svg(rec(40, 1, 10, 1, 10, 1), rec(117, ...v), line))?.[1];
    expect([0, 1, 2, 3, 4].map(k => dash(16, k, 40, 0, 0))).toEqual([undefined, '3 2', '8.00 8.00', '68.00 4.00 4.00 4.00', '60.00 4.00 4.00 4.00 4.00 4.00']);
    expect(dash(20, -1, 40, 1, 16, 16)).toBeUndefined();
    expect(dash(16, 3, 0, 0, 0)).toBeUndefined();
  });
  test('115 の太さは、ペンの太さが 0 のときに使う', () => {
    const w = (...r: number[][]) => /stroke-width="([^"]*)"/.exec(svg(rec(40, 1, 10, 1, 10, 1), ...r, line))?.[1];
    const p = (width: number) => rec(163, 28, 1, 0, width, 0, 0, 0, 0, 0);
    expect([w(rec(115, 20), p(0)), w(p(0), rec(115, 20)), w(rec(115, 20), p(50)), w(rec(115, 20), p(0), rec(115, 0))]).toEqual(['2.00', '2.00', '5.00', '0.60']);
  });
  test('白黒の画像 (199) を、選んだ切り抜きの範囲で切って置く', () => {
    // 10×2 画素、1 行 2 バイト、色の表は黒と白
    const img = rec(199, 0, 0, 100, 50, 76, 0, 0, 0, 0, 10, 2, 2, 0, 1, 0, 0, 64, 72, 0, 0, 0, 0, 0xffffff, 0x3f00c0ff);
    const box = (id: number, x0: number, y0: number, x1: number, y1: number) => [rec(104), rec(195, 5, 40, 1, x0, y0, x1, y0, x1, y1, x0, y1, x0, y0), rec(105, id), rec(48, id)];
    const s = svg(rec(40, 1, 10, 1, 10, 1), rec(36, -1000, 0, 1), ...box(21, -1000, 0, 2000, 900), ...box(22, 0, 100, 1000, 400), rec(23), rec(40, 10, 1, 10, 1, 1), rec(36, 0, 0, 1), img, rec(24), rec(194, 0, 0, 1000, 0));
    expect(s).toContain('<svg x="100" y="10" width="100.00" height="30.00" viewBox="100 10 100.00 30.00" overflow="hidden"><image x="100" y="0" width="100.00" height="50.00"');
    expect(s).toContain('<line x1="100" y1="0" x2="200" y2="0"');   // 24 で座標が戻る
    const bmp = Buffer.from(/base64,([^"]*)"/.exec(s)![1], 'base64');
    expect([bmp.length, bmp.readUInt32LE(10), bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28)]).toEqual([70, 62, 10, -2, 1]);
    expect([...bmp.subarray(54)]).toEqual([0, 0, 0, 0, 255, 255, 255, 0, 0xff, 0xc0, 0, 0, 0, 0x3f, 0, 0]);
    expect(svg(line, img.slice(0, 60).concat(Array(20).fill(0)))).not.toContain('<image');
  });
  test('点の数が合わない曲線・始まりの無い線・切れた控えでも止まらない', () => {
    expect(svg(line, rec(215, 3, 24, 1, 1, 2, 2, 3, 3), rec(212, 1, 1), rec(209, 1), rec(198, 5, 40, 1, 0, 0), rec(208, 1, 1), rec(215, 9999999, 0))).not.toContain('<path');
    const good = shot([pen(16, 0, 1), rec(96, 16, 0), rec(76), rec(208, 1, 2), rec(215, 3, 24, 1, 1, 2, 2, 3, 3), rec(77)]);
    for (let n = 0; n < good.length; n += 3) try { Jtd.gciSvg(good.slice(0, n)); } catch (e) { expect(e).toBeInstanceOf(Error); }
  });
});
