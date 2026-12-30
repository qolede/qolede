// 【追加 0.4303】Jw_cad の 2.5D (高さ・奥行の文字) から立体の線を作る (src/cad-engine/jww-25d)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { jww25dValues, type Jww25d } from '../../src/cad-engine/jww/solid25d';
import { ascii, base, buf, d, dw, header, line, newClass, text, w } from './jww-make';

/** 種類の混じった図形の一覧 (MFC の通し番号: 新しいクラスも図形も 1 つずつ番号を使う) */
function list(items: Array<[string, number[]]>) {
  const out: number[] = [...w(items.length)];
  const cls = new Map<string, number>();
  let n = 0;
  for (const [name, body] of items) {
    const c = cls.get(name);
    if (c === undefined) { out.push(...newClass(name)); cls.set(name, ++n); } else out.push(...w(0x8000 | c));
    out.push(...body);
    n++;
  }
  return out;
}
const flagged = (b: number[], flag: number) => { const x = b.slice(); x[x.length - 2] = flag & 255; x[x.length - 1] = flag >> 8; return x; };
const label = (s: string, x: number, y: number, layer = 0) => ['CDataMoji', text(ascii(s), { x, y, base: flagged(base({ layer, color: 5 }), 0x8000) })] as [string, number[]];
const ln = (x1: number, y1: number, x2: number, y2: number, layer = 0, color = 1) => ['CDataSen', line(x1, y1, x2, y2, base({ layer, color }))] as [string, number[]];
const pt = (x: number, y: number, layer: number, color: number) => ['CDataTen', [...base({ layer, color }), ...d(x), ...d(y), ...dw(0)]] as [string, number[]];
const circle = (x: number, y: number, r: number, layer = 0) => ['CDataEnko', [...base({ layer }), ...d(x), ...d(y), ...d(r), ...d(0), ...d(Math.PI * 2), ...d(0), ...d(1), ...dw(1)]] as [string, number[]];
const parse = async (items: Array<[string, number[]]>, scale = 100) => {
  const scales = new Array(16).fill(scale);
  const doc = await JwwReader.parse(buf([...header(600, { scale: scales }), ...list(items), ...w(0)]), 'd.jww');
  return doc._jww?.d25 as Jww25d | undefined;
};
/** 立体の線を実際の位置 (m) の [x1,y1,z1,x2,y2,z2] の並びにする (小数 3 桁) */
const segsOf = (r: Jww25d, layer?: string) => {
  const out: number[][] = [];
  for (const l of r.layers) {
    if (layer !== undefined && l.name !== layer) continue;
    for (let i = 0; i < l.segs.length; i += 6) {
      const s = Array.from(l.segs.slice(i, i + 6));
      s[0] += r.origin[0]; s[3] += r.origin[0]; s[1] += r.origin[1]; s[4] += r.origin[1];
      out.push(s.map(v => Math.round(v * 1000) / 1000 + 0));
    }
  }
  return out;
};
const has = (segs: number[][], s: number[]) => segs.some(x => x.every((v, i) => Math.abs(v - s[i]) < 1e-3) || [3, 4, 5, 0, 1, 2].every((j, i) => Math.abs(x[j] - s[i]) < 1e-3));

describe('2.5D の文字の読み方', () => {
  test('「a , b」と「a」(m を mm に)、描けない書き方は null', () => {
    expect(jww25dValues('12 , 11.8', 1000)).toEqual([12000, 11800]);
    expect(jww25dValues('14', 1000)).toEqual([14000, 14000]);
    expect(jww25dValues('-.12,-1.12', 1000)).toEqual([-120, -1120]);
    expect(jww25dValues('5 , 0', 1)).toEqual([5, 0]);
    expect(jww25dValues('0 , 1 , 2d', 1000)).toBeNull();     // 四角管
    expect(jww25dValues('0 , 90 , 5g', 1000)).toBeNull();    // 球
    expect(jww25dValues('0,21,30,0,0,1.5', 1000)).toBeNull(); // 螺旋など 3 つ以上
    expect(jww25dValues('1000.3,-.15', 1000)).toBeNull();      // 1000 m 以上 (意味の分からない書き方)
  });
});

describe('平面の高さ', () => {
  test('四角の 4 隅に「5 , 0」: 上と下の四角と縦の線 4 本 (縮尺 1/100、用紙 10 mm = 1 m)', async () => {
    const r = await parse([ln(0, 0, 10, 0), ln(10, 0, 10, 20), ln(10, 20, 0, 20), ln(0, 20, 0, 0),
      label('5 , 0', 0, 0), label('5 , 0', 10, 0), label('5 , 0', 10, 20), label('5 , 0', 0, 20)]);
    expect(r).toBeDefined();
    const s = segsOf(r!);
    expect(s).toHaveLength(12);
    expect(has(s, [0, 0, 5, 1, 0, 5])).toBe(true);     // 上の辺
    expect(has(s, [0, 0, 0, 1, 0, 0])).toBe(true);     // 下の辺
    expect(has(s, [1, 2, 0, 1, 2, 5])).toBe(true);     // 縦の線
    expect(r!.labels).toBe(4);
    expect(r!.unit).toBe('m');
    expect(r!.layers[0].on).toBe(true);
  });
  test('文字の無い端はもう一方の端の高さ、1 つの数は線 1 本 (寄棟の棟)', async () => {
    const r = await parse([ln(0, 0, 10, 0), ln(10, 0, 20, 0), label('3 , 1', 0, 0), label('14', 20, 0)]);
    const s = segsOf(r!);
    expect(has(s, [0, 0, 3, 1, 0, 3])).toBe(true);
    expect(has(s, [0, 0, 1, 1, 0, 1])).toBe(true);
    expect(has(s, [1, 0, 14, 2, 0, 14])).toBe(true);   // 端に文字の無い線は、もう一方の端 (14) の高さ
  });
  test('違うレイヤの文字は使わない。文字の無いレイヤは最初は隠す', async () => {
    const r = await parse([ln(0, 0, 10, 0, 1), label('5', 0, 0, 0), ln(0, 10, 10, 10, 0)]);
    const s1 = segsOf(r!, '0-1');
    expect(s1).toEqual([[0, 0, 0, 1, 0, 0]]);
    expect(r!.layers.find(l => l.name === '0-1')!.on).toBe(false);
    expect(r!.layers.find(l => l.name === '0-0')!.on).toBe(false);   // 文字はあるが、文字の付いた線が無い
  });
  test('円は中心の文字で筒にする (上と下の円と縦の線 4 本)', async () => {
    const r = await parse([circle(0, 0, 10), label('2.7 , 0.2', 0, 0)]);
    const s = segsOf(r!);
    expect(s).toHaveLength(48 * 2 + 4);
    expect(has(s, [1, 0, 0.2, 1, 0, 2.7])).toBe(true);
  });
  test('描けない書き方は数えて、文字が無ければ作らない', async () => {
    const r = await parse([ln(0, 0, 10, 0), label('0 , 1 , 2d', 0, 0), label('5', 10, 0)]);
    expect(r!.skipped).toBe(1);
    expect(r!.skippedSamples).toEqual(['0 , 1 , 2d']);
    expect(await parse([ln(0, 0, 10, 0)])).toBeUndefined();
  });
});

describe('立面', () => {
  test('線色 5 の線と線色 6 の点のレイヤは、立面図を平面の線の上に立てる (文字は奥行、線の向きの右が正)', async () => {
    // 平面: 立面の位置 (0,0)→(20,0)、原点 (線色 5 の点) は (0,0)。立面図の原点 (線色 6 の点) は (100,100)。
    // 立面図の線 (100,110)→(110,110) = 横 0〜1 m、高さ 1 m。奥行の文字「0 , -2」
    const r = await parse([ln(0, 0, 20, 0, 2, 5), pt(0, 0, 2, 5), pt(100, 100, 2, 6), ln(100, 110, 110, 110, 2), label('0 , -2', 100, 110, 2), label('0 , -2', 110, 110, 2),
      ln(0, 0, 0, 1, 3), label('1', 0, 0, 3)]);
    const s = segsOf(r!, '0-2');
    expect(has(s, [0, 0, 1, 1, 0, 1])).toBe(true);     // 奥行 0
    expect(has(s, [0, 2, 1, 1, 2, 1])).toBe(true);     // 奥行 -2 (向き +x の右は -y なので、負は +y)
    expect(has(s, [0, 0, 1, 0, 2, 1])).toBe(true);
    expect(s.some(x => x[2] === 0 && x[5] === 0)).toBe(false);   // 線色 5 の線 (立面の位置) は描かない
    expect(r!.layers.find(l => l.name === '0-2')!.elevation).toBe(true);
    expect(r!.layers.find(l => l.name === '0-2')!.on).toBe(true);
  });
  test('原点が線の終点なら、終点から始点の向きに並べる', async () => {
    const r = await parse([ln(0, 0, 0, 20, 4, 5), pt(0, 20, 4, 5), pt(100, 100, 4, 6), ln(100, 100, 110, 100, 4), ln(0, 0, 1, 0, 5), label('1', 0, 0, 5)]);
    const s = segsOf(r!, '0-4');
    expect(has(s, [0, 2, 0, 0, 1, 0])).toBe(true);   // (0,20) から -y へ 1 m
  });
});

// PC の見本 (Jw_cad の 2.5D の見本。リポジトリには入れない): JWW_SAMPLES=<フォルダー> のときだけ。
// Ａマンション25d.jww はレイヤ「アイソメ」に Jw_cad が描いたアイソメ図を持つ。作った線を同じ向き (方位 30°・仰角 tan = 0.5) で
// 平行投影し、Jw_cad の図の線の端の 6 割以上が 0.01 mm 以内に乗ることを確かめる (実測 66%。残りは Jw_cad の図の側で窓が 0.2 mm 上に
// ある所 (図を作った後に窓を動かしたらしい。窓を 0.2 mm 上げると 92%) と、Jw_cad が足す屋根の瓦の線)
const dir = process.env.JWW_SAMPLES;
const sample = dir ? join(dir, 'Ａマンション25d.jww') : '';
describe.skipIf(!sample || !existsSync(sample))('見本 Ａマンション25d.jww', () => {
  test('Jw_cad のアイソメ図と重なる', async () => {
    const b = readFileSync(sample);
    const doc: any = await JwwReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, 'Ａマンション25d.jww');
    const r = doc._jww.d25 as Jww25d;
    expect(r.labels).toBe(70);
    expect(r.layers.filter(l => l.elevation)).toHaveLength(6);
    // Jw_cad の図 (レイヤ「アイソメ」) の線の端 (用紙の mm)
    const all: any[] = [...doc.entities(), ...doc.paperLayouts().flatMap((p: any) => p.entitiesArr)];
    const ref: number[][] = [];
    for (const e of all) if (e._props.layerName.includes('アイソメ') && e.start) ref.push([e.start().x, e.start().y], [e.end().x, e.end().y]);
    expect(ref.length).toBeGreaterThan(1000);
    // 立体の線 (表示するレイヤ) を投影する。用紙の mm = m × 1000 / 200
    const ph = Math.PI / 6, se = Math.sqrt(0.2), ce = Math.sqrt(0.8), k = 5 * 1.5;
    const P = (x: number, y: number, z: number) => [(x * Math.cos(ph) - y * Math.sin(ph)) * k, (x * Math.sin(ph) * se + y * Math.cos(ph) * se + z * ce) * k];
    const segs: number[][] = [];
    for (const l of r.layers) if (l.on) for (let i = 0; i < l.segs.length; i += 6) segs.push([...P(l.segs[i], l.segs[i + 1], l.segs[i + 2]), ...P(l.segs[i + 3], l.segs[i + 4], l.segs[i + 5])]);
    const bb = (pts: number[][]) => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    const a = bb(segs.flatMap(s => [[s[0], s[1]], [s[2], s[3]]])), c = bb(ref);
    const tx = (c[0] + c[2]) / 2 - (a[0] + a[2]) / 2, ty = (c[1] + c[3]) / 2 - (a[1] + a[3]) / 2;
    const near = (p: number[]) => segs.some(s => {
      const ax = s[0] + tx, ay = s[1] + ty, bx = s[2] + tx, by = s[3] + ty, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L)) : 0;
      return Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy) < 0.01;
    });
    const hit = ref.filter(near).length / ref.length;
    expect(hit).toBeGreaterThan(0.6);
  });
});
