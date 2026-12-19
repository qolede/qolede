// 【追加 0.10902】GPU (WebGL2) に送る図面のかけら (rust/kernels/src/cad_gl.rs の cad_gl_build) の試験。
// 描く絵そのものは本物のブラウザーで canvas の絵と見比べる (試験の環境には WebGL2 が無い)。ここでは並びの形と数を確かめる。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/kernels';
import { rgba } from '../../src/app/formats/cad/cad-gl';

const S = 16;
type Ent = number[];
const head = (kind: number, pat = -1, lt = 0) => [kind, 0, -1e9, -1e9, 1e9, 1e9, 0.25, pat, 1, lt];

function build(ents: Ent[], dashes: number[][] = [], lod = 10) {
  const k = openKernels();
  const put = (a: Float64Array | Uint32Array) => { const p = k.alloc8(Math.max(8, a.byteLength)) >>> 0; new Uint8Array(k.memory.buffer, p, a.byteLength).set(new Uint8Array(a.buffer)); return p; };
  const data = new Float64Array(ents.flat()), le = new Uint32Array([ents.length]);
  const dd = new Float64Array(dashes.flatMap(d => [d.length, ...d]));
  const id = k.cad_draw_scene(put(data), data.length, ents.length, put(le), 1, put(dd), dd.length);
  expect(id).toBeGreaterThanOrEqual(0);
  const n = k.cad_gl_build(id, lod, 0, 0);
  const inst = Array.from(new Float32Array(k.memory.buffer, k.cad_gl_inst_ptr() >>> 0, k.cad_gl_inst_len() >>> 0));
  const js = Array.from(new Uint32Array(k.memory.buffer, k.cad_gl_js_ptr() >>> 0, k.cad_gl_js_len() >>> 0));
  k.cad_gl_release();
  k.cad_draw_free(id);
  const list = [];
  for (let i = 0; i < n; i++) list.push(inst.slice(i * S, i * S + S));
  return { n, list, js };
}

describe('0.10902 GPU に送る図面のかけら', () => {
  test('線は線分 1 つ、JS で描く図形は描く順の所を返す', () => {
    const r = build([[...head(1), 0, 0, 10, 0], [...head(0)], [...head(1), 0, 5, 10, 5]]);
    expect(r.n).toBe(2);
    expect(r.list[0].slice(4, 8)).toEqual([0, 0, 10, 0]);
    expect(r.js).toEqual([1, 1]);   // かけら 1 の前に図形 1
  });
  test('円は円周の上の点を結んで閉じ、つなぎ目の印が付く', () => {
    const r = build([[...head(2), 3, 4, 5]], [], 20);
    expect(r.n).toBeGreaterThan(16);
    for (const q of r.list) {
      expect(Math.hypot(q[4] - 3, q[5] - 4)).toBeCloseTo(5, 4);
      expect(q[15]).toBe(3);
    }
    const a = r.list[0], b = r.list[r.n - 1];
    expect(b[6]).toBeCloseTo(a[4], 4); expect(b[7]).toBeCloseTo(a[5], 4);
    // 弦と弧の隔たりは画面の上で 0.2 画素以下
    const chord = Math.hypot(a[6] - a[4], a[7] - a[5]);
    expect(5 * 20 * (1 - Math.cos(Math.asin(chord / 2 / 5)))).toBeLessThanOrEqual(0.2001);
  });
  test('円弧は canvas と同じ向き・回る量 (左回り 0→90 度、右回り 0→90 度は 270 度)', () => {
    const ccw = build([[...head(3), 0, 0, 1, 0, 90, 0]], [], 100);
    const f = ccw.list[0], l = ccw.list[ccw.n - 1];
    expect([f[4], f[5]].map(v => +v.toFixed(4))).toEqual([1, 0]);
    expect(l[6]).toBeCloseTo(0, 4); expect(l[7]).toBeCloseTo(1, 4);
    expect(f[15]).toBe(2); expect(l[15]).toBe(1);   // 両端は切りっぱなし、中はつなぎ目
    const cw = build([[...head(3), 0, 0, 1, 0, 90, 1]], [], 100);
    expect(cw.n).toBeGreaterThan(ccw.n * 2.5);
    expect(cw.list[0][7]).toBeLessThan(0);   // 下へ回る
  });
  test('破線の線がつながれば、次の線の破線の始まりは前の線の長さ', () => {
    const r = build([[...head(1, 0, 7), 0, 0, 3, 4], [...head(1, 0, 7), 3, 4, 3, 10], [...head(1, 0, 8), 3, 10, 3, 20]], [[1, -1]]);
    expect(r.list.map(q => q[13])).toEqual([0, 5, 0]);   // 3 本目は線種の名前が違うので始め直す
  });
  test('ふくらみのある折れ線: 弧の端は頂点、破線は頂点をまたいで続く', () => {
    const r = build([[...head(4, 0), 0, 0, 3, 0, 0, 1, 10, 0, 0, 10, 10, 0]], [[1, -1]], 50);
    const first = r.list[0], last = r.list[r.n - 1];
    expect([first[4], first[5]]).toEqual([0, 0]);
    expect(last[6]).toBeCloseTo(10, 4); expect(last[7]).toBeCloseTo(10, 4);
    for (let i = 1; i < r.n; i++) expect(r.list[i][13]).toBeGreaterThan(r.list[i - 1][13]);
    // 半円の頂上 (5, -5) を通る (ふくらみ 1 は右回りでなく、図面の下へふくらむ)
    expect(Math.min(...r.list.map(q => q[5]))).toBeCloseTo(-5, 2);
  });
  test('SOLID: 交わらない 4 角形は 1 つ、蝶の形は交点で 2 つの三角形', () => {
    // 場面には描く順 (p1 → p2 → p4 → p3) で並べてある
    const sq = build([[...head(5), 0, 0, 1, 0, 1, 1, 0, 1]]);   // 正方形
    expect(sq.n).toBe(1);
    const dent = build([[...head(5), 0, 0, 4, 0, 1, 1, 0, 4]]);   // へこんだ 4 角形 (1,1 がへこみ)
    expect(dent.n).toBe(1);
    expect(dent.list[0].slice(4, 12)).toEqual([0, 0, 4, 0, 1, 1, 0, 4]);   // へこみ (1,1) を通る対角線 (0,0)-(1,1) で分ける (外を通る (4,0)-(0,4) ではない)
    const dent2 = build([[...head(5), 4, 0, 1, 1, 0, 4, 0, 0]]);   // 同じ形を 1 つずらした順
    expect(dent2.list[0].slice(4, 12)).toEqual([1, 1, 0, 4, 0, 0, 4, 0]);
    const x = build([[...head(5), 0, 0, 1, 1, 1, 0, 0, 1]]);   // 0,0 → 1,1 → 1,0 → 0,1 は蝶の形
    expect(x.n).toBe(2);
    expect(x.list[0].slice(4, 6).map(v => +v.toFixed(4))).toEqual([0.5, 0.5]);
  });
  test('WIPEOUT は背景の色の塗りと枠の線分', () => {
    const r = build([[...head(6), 1, 4, 0, 0, 4, 0, 4, 3, 0, 3]]);
    expect(r.list.filter(q => q[0] === 3).length).toBe(2);
    expect(r.list.filter(q => q[0] === 0).length).toBe(4);
  });
  test('色の文字を 0〜255 の 4 つに', () => {
    expect(rgba('#ff8000')).toEqual([255, 128, 0, 255]);
    expect(rgba('#f80')).toEqual([255, 136, 0, 255]);
    expect(rgba('rgba(0,255,0,0.643)')).toEqual([0, 255, 0, 164]);
    expect(rgba('rgb(1, 2, 3)')).toEqual([1, 2, 3, 255]);
  });
});
