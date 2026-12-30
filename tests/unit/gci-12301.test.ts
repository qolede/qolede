// 【追加 0.12301】一太郎に貼った花子の図の控え (JSSnapShot32) の、曲線・数式の線・線種・切り抜きの範囲
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { readJtd } from '../../src/office-core/jtd/read';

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

describe('0.12301 花子の図の控え (GCI)', () => {
  test('数式の根号: 76〜77 の曲線で囲んだ所を塗り、198 の曲線はペンで描く', () => {
    const s = svg(pen(16, 0, 1), fill(17, 0xff), rec(96, 16, 0), rec(96, 17, 0), rec(198, 4, 32, 1, 0, 0, 1, 1, 2, 2, 3, 3),
      rec(76), rec(208, 10, 20), rec(215, 6, 48, 11, 21, 12, 22, 13, 23, 14, 24, 15, 25, 16, 26), rec(208, 30, 40), rec(77));
    expect(s).toContain('<path d="M0 0C1 1 2 2 3 3" fill="none" stroke="#000000" stroke-width="1.00"/>');
    expect(s).toContain('<path d="M10 20C11 21 12 22 13 23C14 24 15 25 16 26M30 40" fill="#ff0000"/>');
  });
  test('76〜77 の外の線は 209 で描く。1 なら閉じて塗る', () => {
    expect(svg(rec(208, 1, 2), rec(212, 3, 4), rec(212, 5, 6), rec(209, 0))).toContain('<path d="M1 2L3 4L5 6" fill="none" stroke=');
    expect(svg(rec(208, 1, 2), rec(212, 3, 4), rec(212, 5, 6), rec(209, 1))).toContain('<path d="M1 2L3 4L5 6Z" fill="none" stroke=');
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
  test('0.12381: 165 の色は 0 が白、FFFFFF が黒。76〜77 の外の図形は塗らない', () => {
    const brush = (c: number) => rec(165, 28, 1, c, c, 1, 0, 0, 0, 0), ring = rec(197, 0, 0, 0, 20, 20, 0, 0, 0, 0, 0, 2), box = rec(195, 4, 32, 1, 0, 0, 9, 0, 9, 9, 0, 0);
    const s = svg(brush(0), rec(76), ring, rec(77), brush(0xffffff), rec(76), box, rec(77), ring, box);
    expect([...s.matchAll(/<(\w+) [^>]*fill="([^"]*)" stroke="([^"]*)"/g)].map(m => m.slice(1))).toEqual([['ellipse', '#ffffff', 'none'], ['polyline', '#000000', 'none'], ['ellipse', 'none', '#000000'], ['polyline', 'none', '#000000']]);
    const d = svg(rec(136, 43), rec(76), box, rec(77), rec(136, 16), rec(76), box, rec(77));
    expect([d.split('url(#dot)').length, d.split('<pattern').length]).toEqual([2, 2]);
  });
  test('0.12381: 縦長の弧の端は、書いてある点に来る', () => {
    // 中心 (0, 0)、半径 80・153。始点 (80, 0) から (67.9, 81) へ
    const d = /<path d="M([^"]*)"/.exec(svg(rec(40, 1, 10, 1, 10, 1), rec(197, -800, -1530, -800, 1530, 800, -1530, 800, 0, 679, 810, 0)))![1];
    const [a, b] = [d.split(' ')[0], d.split(' ').at(-1)!].map(q => q.split(',').map(Number));
    expect(a).toEqual([80, 0]);
    expect(Math.abs(b[0] - 67.9)).toBeLessThan(0.2); expect(Math.abs(b[1] - 81)).toBeLessThan(0.2);
  });
  test('0.12381: 文字揃え 0 の字は、座標を左上として置く', () => {
    const size = [...i32(60, 159), ...i32(56, 56, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0)];
    const ch = rec(200, 370, 90, 0, 0, 4, 1, 0, 0, 0, 0x33);
    const align = (a: number) => rec(157, 32, 32, 0, 0, 0, 0, a, 0);
    expect(svg(align(0), size, ch)).toContain('<text x="370" y="175.4" font-size="100.00" fill="#000000" text-anchor="start">3</text>');
    expect(svg(align(224), size, ch)).toContain('<text x="370" y="90" font-size="100.00" fill="#000000" text-anchor="middle" dominant-baseline="central">3</text>');
  });
  test('0.12381: 枠の縦横の比に合わせて横だけ伸ばし、字と線の太さは伸ばさない', () => {
    const u16 = (n: number) => [n >> 8 & 255, n & 255], u32 = (n: number) => [...u16(n >>> 16), ...u16(n)], zero = (n: number) => Array<number>(n).fill(0);
    const read = (w: number, h: number) => {
      const frame = [...zero(14), ...u16(1), ...u16(0x102), ...u16(56), ...zero(2), ...u16(3), ...zero(18), ...u32(0), ...u32(0), ...u32(w), ...u32(h), ...zero(18)];
      const info = [...i32(1), ...zero(12), ...zero(8), ...i32(7), ...zero(30), ...i32(0), ...i32(3, w, h), ...zero(68)];
      const shotted = shot([rec(163, 28, 1, 0, 4, 0, 0, 0, 0, 0), rec(194, 100, 10, 200, 10)]);
      const link: any = { info: new Uint8Array(info), frame: new Uint8Array(frame), box: null, figs: [], bg: null, note: null };
      const text = [0x3042, 10], ascii = (t: string) => [...t].map(c => c.charCodeAt(0));
      const body = new Uint8Array([...ascii('SsmgV.01'), ...zero(12), ...ascii('TextV.01'), ...u32(text.length), ...text.flatMap(u16)]);
      return (readJtd as any)(body, false, null, [], link, [{ n: 7, bytes: shotted }], null, null, null, null).vectors[0];
    };
    expect([read(600, 400).width, read(900, 400).width]).toEqual([600, 900]);
    expect(read(900, 400).svg).toContain('<line x1="150" y1="10" x2="300" y2="10" stroke="#000000" stroke-width="4.00"/>');
  });
});
