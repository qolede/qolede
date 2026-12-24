// 【追加 0.503】点群の読み取り (src/app/formats/points/point-read.ts) の単体試験。画面の描きは画面で見る。
import { describe, expect, test } from 'vitest';
import { pcdLzf } from './pcd-lzf';
import { PointRead } from '../../src/app/formats/points/point-read';

// 凍結の laz-perf (tests/unit/ref) の Web 用の組み立ては、ブラウザーの外では動かない。Node の上では window があるふりをする
(globalThis as unknown as { window: unknown }).window = globalThis;

const file = (bytes: Uint8Array | string, name: string) => new File([bytes as BlobPart], name);

// LAS 1.2 (点形式 3: 色つき) を作る。x,y は平面直角座標のような大きな値
function makeLas(n: number, pdrf = 3, shiftColor = false) {
  const recLen = pdrf === 3 ? 34 : pdrf === 2 ? 26 : 20;
  const buf = new ArrayBuffer(227 + n * recLen);
  const dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, 2);
  dv.setUint16(94, 227, true); dv.setUint32(96, 227, true); dv.setUint32(100, 0, true);
  dv.setUint8(104, pdrf); dv.setUint16(105, recLen, true); dv.setUint32(107, n, true);
  [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  [-12000, -34000, 0].forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
  dv.setFloat64(179, -12000 + n, true); dv.setFloat64(187, -12000, true);
  dv.setFloat64(195, -34000 + n, true); dv.setFloat64(203, -34000, true);
  dv.setFloat64(211, 10, true); dv.setFloat64(219, 0, true);
  for (let i = 0; i < n; i++) {
    const o = 227 + i * recLen;
    dv.setInt32(o, i * 1000, true); dv.setInt32(o + 4, i * 1000, true); dv.setInt32(o + 8, (i % 10) * 1000, true);
    dv.setUint16(o + 12, i % 100, true);
    dv.setUint8(o + 15, i % 2 ? 2 : 6);
    if (pdrf === 3) { const k = shiftColor ? 256 : 1; dv.setUint16(o + 28, 200 * k, true); dv.setUint16(o + 30, 100 * k, true); dv.setUint16(o + 32, 50 * k, true); }
  }
  return new Uint8Array(buf);
}

describe('LAS', () => {
  test('座標・色・強度・分類を読む', async () => {
    const ps = await PointRead.read(file(makeLas(1000), 'a.las'));
    expect(ps).not.toBeNull();
    if (!ps) return;
    expect(ps.n).toBe(1000);
    expect(ps.format).toBe('LAS 1.2 (点形式 3)');
    expect(ps.min).toEqual([-12000, -34000, 0]);
    // 原点を引いた値を足し戻すと元の座標になる
    const x5 = ps.pos[5 * 3] + ps.org[0];
    expect(Math.abs(x5 - (-12000 + 5))).toBeLessThan(0.01);
    expect(ps.col).not.toBeNull();
    expect(Array.from(ps.col!.slice(0, 3))).toEqual([200, 100, 50]);
    expect(ps.cls).not.toBeNull();
    expect(ps.inten).not.toBeNull();
  });
  test('16 ビットの色は 8 ビットにする', async () => {
    const ps = await PointRead.read(file(makeLas(100, 3, true), 'a.las'));
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([200, 100, 50]);
  });
  test('上限を超える点は間引く', async () => {
    const ps = await PointRead.read(file(makeLas(10000), 'a.las'), { cap: 1000 });
    expect(ps!.n).toBeLessThanOrEqual(1000);
    expect(ps!.n).toBeGreaterThan(900);
    expect(ps!.total).toBe(10000);
  });
  test('LAS でないものはわかりやすく失敗する', async () => {
    await expect(PointRead.read(file(new Uint8Array(400), 'a.las'))).rejects.toThrow('LASF');
  });
});

describe('文字の点群', () => {
  test('CSV: 見出しと点名の列を読み飛ばし、x y z と色を取る', async () => {
    const csv = '名前,X,Y,Z,R,G,B\nA,10.5,20.5,3,255,0,0\nB,11,21,4,0,255,0\n';
    const ps = await PointRead.read(file(csv, 'a.csv'));
    expect(ps!.n).toBe(2);
    expect(ps!.min).toEqual([10.5, 20.5, 3]);
  });
  test('XYZ: 空白区切り・列が 3 つ', async () => {
    const ps = await PointRead.read(file('1 2 3\n4 5 6\n7 8 9\n', 'a.xyz'));
    expect(ps!.n).toBe(3);
    expect(ps!.col).toBeNull();
  });
  test('PTS: 先頭の点数の行を飛ばし、強度と色を取る', async () => {
    const ps = await PointRead.read(file('2\n1 2 3 100 255 0 0\n4 5 6 200 0 255 0\n', 'a.pts'));
    expect(ps!.n).toBe(2);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([255, 0, 0]);
    expect(ps!.inten).not.toBeNull();
  });
  test('数として読めない行は飛ばして知らせる', async () => {
    const ps = await PointRead.read(file('1 2 3\nx y z\n4 5 6\n', 'a.xyz'));
    expect(ps!.n).toBe(2);
    expect(ps!.notes.join('')).toContain('1 行');
  });
});

describe('PLY・PCD', () => {
  test('PLY (ASCII)', async () => {
    const ply = 'ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n1 2 3 255 0 0\n4 5 6 0 255 0\n';
    const ps = await PointRead.read(file(ply, 'a.ply'));
    expect(ps!.n).toBe(2);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([255, 0, 0]);
  });
  test('PLY (binary little endian)', async () => {
    const head = new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n');
    const body = new Float32Array([1, 2, 3, 4, 5, 6]);
    const all = new Uint8Array(head.length + 24); all.set(head); all.set(new Uint8Array(body.buffer), head.length);
    const ps = await PointRead.read(file(all, 'a.ply'));
    expect(ps!.n).toBe(2);
    expect(ps!.max).toEqual([4, 5, 6]);
  });
  test('PCD (ASCII・rgb)', async () => {
    const pcd = '# .PCD v0.7\nVERSION 0.7\nFIELDS x y z rgb\nSIZE 4 4 4 4\nTYPE F F F U\nCOUNT 1 1 1 1\nWIDTH 2\nHEIGHT 1\nPOINTS 2\nDATA ascii\n1 2 3 16711680\n4 5 6 65280\n';
    const ps = await PointRead.read(file(pcd, 'a.pcd'));
    expect(ps!.n).toBe(2);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([255, 0, 0]);
  });
  test('PCD (binary)', async () => {
    const head = new TextEncoder().encode('VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 2\nHEIGHT 1\nPOINTS 2\nDATA binary\n');
    const all = new Uint8Array(head.length + 24); all.set(head); all.set(new Uint8Array(new Float32Array([1, 2, 3, 4, 5, 6]).buffer), head.length);
    const ps = await PointRead.read(file(all, 'a.pcd'));
    expect(ps!.n).toBe(2);
    expect(ps!.max).toEqual([4, 5, 6]);
  });
  test('LZF の展開', () => {
    // 文字列 "abcabcabc": リテラル "abc" (ctrl=2) + 後方参照 (長さ 6 = len 4+2, 距離 3)
    const out = pcdLzf(new Uint8Array([2, 97, 98, 99, 4 << 5, 2]), 9)!;
    expect(new TextDecoder().decode(out)).toBe('abcabcabc');
  });
});

// LAZ: laspy + lazrs で作った実物 (tests/fixtures/points/*.laz、各 3000 点: x = -12000 + 0.5 i、色 (200,100,50)×256、分類 2 と 6)
import fs from 'node:fs';
import path from 'node:path';
const fx = (n: string) => { const b = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'points', n)); return new File([new Uint8Array(b)], n); };
// 【変更 0.910】見本 (tests/fixtures/points) はリポジトリに入れない。手元で作ってあるときだけ試す
describe.skipIf(!fs.existsSync(path.join(__dirname, '..', 'fixtures', 'points', 'plain1.laz')))('LAZ', () => {   // 【変更 0.10011】展開は laz-rs (rust/laszip)
  test.each(['plain1.laz', 'rgb3.laz', 'rgb7.laz'])('%s を展開して座標を取る', async name => {
    const ps = await PointRead.read(fx(name));
    expect(ps).not.toBeNull();
    expect(ps!.n).toBe(3000);
    expect(ps!.min[0]).toBeCloseTo(-12000, 3);
    expect(ps!.max[0]).toBeCloseTo(-12000 + 0.5 * 2999, 2);
    const x7 = ps!.pos[7 * 3] + ps!.org[0];
    expect(x7).toBeCloseTo(-12000 + 3.5, 2);
    expect(ps!.cls).not.toBeNull();
    if (name !== 'plain1.laz') expect(Array.from(ps!.col!.slice(0, 3))).toEqual([200, 100, 50]);
  });
  test('間引き', async () => {
    const ps = await PointRead.read(fx('rgb3.laz'), { cap: 500 });
    expect(ps!.n).toBeLessThanOrEqual(500);
    expect(ps!.n).toBeGreaterThan(400);
  });
});

describe('点の並びの見分け', () => {
  test('数が 3 つ以上の行が続けば点の並び', () => {
    expect(PointRead.looksLikePoints('点名,X,Y,Z\nA,1,2,3\nB,4,5,6\n')).toBe(true);
    expect(PointRead.looksLikePoints('2\n1 2 3 100\n4 5 6 200\n')).toBe(true);
  });
  test('ふつうの文章や、列の少ない表は点の並びではない', () => {
    expect(PointRead.looksLikePoints('これは説明です\nつづき\nもう一行\n')).toBe(false);
    expect(PointRead.looksLikePoints('a,b\n1,2\n3,4\n')).toBe(false);
  });
});

describe('OBJ・PTX (段階 B)', () => {
  test('OBJ: 頂点だけを点にし、0〜1 の色は 255 倍する', async () => {
    const obj = '# mesh\nv 1 2 3 1 0 0\nv 4 5 6 0 1 0\nvn 0 0 1\nvt 0 0\nf 1 2 1\n';
    const ps = await PointRead.read(file(obj, 'a.obj'));
    expect(ps!.n).toBe(2);
    expect(ps!.max).toEqual([4, 5, 6]);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([255, 0, 0]);
    expect(ps!.notes.join('')).toContain('面 1 個');
  });
  test('OBJ: 色が無ければ色なし', async () => {
    const ps = await PointRead.read(file('v 1 2 3\nv 4 5 6\n', 'a.obj'));
    expect(ps!.n).toBe(2);
    expect(ps!.col).toBeNull();
  });
  const ptx = (m: string) => '2\n1\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n' + m + '1 2 3 0.5 255 0 0\n';
  test('PTX: 行列で全体の座標へ移し、走査の見出しを読み飛ばす', async () => {
    // 平行移動 (100, 200, 300) の行列 (4 行目)
    const ps = await PointRead.read(file(ptx('1 0 0 0\n0 1 0 0\n0 0 1 0\n100 200 300 1\n').replace('2\n1\n', '1\n2\n') + '4 5 6 0.7 0 255 0\n', 'a.ptx'));
    expect(ps!.n).toBe(2);
    expect(ps!.min).toEqual([101, 202, 303]);
    expect(ps!.max).toEqual([104, 205, 306]);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([255, 0, 0]);
  });
  test('PTX: 0 0 0 の点 (計測できなかった点) は飛ばす', async () => {
    const t = '1\n2\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n0 0 0 0\n7 8 9 0.5\n';
    const ps = await PointRead.read(file(t, 'a.ptx'));
    expect(ps!.n).toBe(1);
    expect(ps!.min).toEqual([7, 8, 9]);
  });
});

describe.skipIf(!fs.existsSync(path.join(__dirname, '..', 'fixtures', 'points', 'copc7.laz')))('COPC (段階 B)', () => {
  test('全部入る上限なら、全部の節を読む', async () => {
    const ps = await PointRead.read(fx('copc7.laz'));
    expect(ps!.n).toBe(2000);
    expect(ps!.format).toContain('COPC');
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([200, 100, 50]);
    expect(ps!.notes.length).toBe(0);
  });
  test('上限が小さければ、浅い節だけを読んで知らせる', async () => {
    const ps = await PointRead.read(fx('copc7.laz'), { cap: 600 });
    expect(ps!.n).toBeGreaterThanOrEqual(300);
    expect(ps!.n).toBeLessThanOrEqual(600);
    expect(ps!.total).toBe(2000);
    expect(ps!.notes.join('')).toContain('浅い階層');
  });
});
