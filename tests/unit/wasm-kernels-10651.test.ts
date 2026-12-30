// 【追加 0.10651】一太郎の図形 (/FigureData の FDMVector) を SVG にする所 (JtdFig.figures) と /Frame の種類 4 の枠に結ぶ所 (JtdFig.frameFigures) を
// rust/kernels (jtd_fig.rs) に移したものが、0.10650 までの TypeScript (tests/unit/ref/jtd-figure-ts.ts に凍結) と同じ物を返すかを比べる。
// 比べ方は jtd-compare.ts の fp (鍵の順・指し合う所まで)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { JtdFig } from '../../src/office-core/jtd/figure';
import type { JtdxFrame } from '../../src/office-core/jtd/jtdx';
import * as RefFig from './ref/jtd-figure-ts';
import { canon, run } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10651) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const bytes = (n: number) => Array.from({ length: n }, () => rnd(256));

function same(tag: string, a: () => unknown, b: () => unknown) {
  const x = run(a), y = run(b);
  if (x === y) return;
  let where = '';
  try {
    const p = canon(a()), q = canon(b());
    for (let i = 0; i < Math.max(p.length, q.length); i++) if (p[i] !== q[i]) { where = '\n新 ' + p[i]?.slice(0, 300) + '\n前 ' + q[i]?.slice(0, 300); break; }
  } catch { /* どちらかが例外 */ }
  expect(x.slice(0, 200) + where, tag).toBe(y.slice(0, 200));
}

const coord = () => pick([0, 10, 100, 400, -50, 2000, rnd(4000), -rnd(4000), 0x7fffffff, -0x80000000, 3999999]);
const color = () => pick([0, 0x00ffffff, 0x000000ff, rnd(0x7fffffff)]);
/** 輪郭 (印 2 バイト、種類、長さ (種類の語から)、線の印、太さ、色、…) */
function outline(): number[] {
  const t = pick([0x6004, 0x6006, 0x6009, 0x6009, 0x6306, 0x6309, 0x6001, 0x1234]);
  const head = (len: number) => [0, 0, ...le16(t), ...be16(len), ...be16(pick([0, 0, 0x8000, rnd(65536)])), ...be16(pick([0, 1, 10, 400, 401, 8])), ...be32(color())];
  let rest: number[];
  if (t === 0x6004) rest = [0, 0, ...be32(coord()), ...be32(coord()), ...be16(rnd(2) ? rnd(300) : 0), ...be16(rnd(300))];
  else {
    const n = pick([0, 1, 2, 3, 4, 7, rnd(20)]);
    rest = [...be32(rnd(12) ? n : pick([-1, n + 5, 1000000])), ...Array.from({ length: n }, () => [...be32(coord()), ...be32(coord())]).flat()];
    if (t & 1) {   // 曲線: 制御の向き 2 × (n − 1) と印
      if (rnd(6)) rest.push(...Array.from({ length: Math.max(0, 2 * (n - 1)) }, () => [...be32(rnd(3) ? 0 : coord() >> 4), ...be32(rnd(3) ? 0 : coord() >> 4)]).flat());
      if (rnd(4)) rest.push(...Array.from({ length: Math.max(0, n - 1) }, () => pick([0x30, 0x31, 0x02, 0x32, 0, 0x10])));
    }
  }
  const len = 12 + rest.length;
  return [...head(rnd(10) ? len : pick([0, 4, len - 3, len + 40])), ...rest];
}
/** 図形のレコード 1 つ (深さ d) */
function record(d: number): number[] {
  const r = rnd(d > 2 ? 4 : 7);
  const fix = (ty: number, count: number, body: number[]) => {
    const len = 8 + body.length;
    return [1, 0, ...le16(ty), ...be16(rnd(15) ? len : pick([4, len - 2, len + 9])), ...be16(count), ...body];
  };
  if (r === 0) {   // 形 600a
    const m = 1 + rnd(3), outs = Array.from({ length: m }, () => outline());
    const box = [coord(), coord(), coord(), coord()];
    let off = 8 + 36 + 2 * m;
    const offs: number[] = [];
    for (const o of outs) { offs.push(rnd(12) ? off : rnd(200)); off += o.length; }
    const pat = pick([0, 0, 5, 256, 3, -1]);
    return fix(0x600a, pick([1, m, 0x8001]), [...le32(0), ...le32(pat), ...le16(pick([0, 8, 20, 500, 3])), 0, 0, ...box.flatMap(be32), ...be32(color()), ...be32(color()), ...offs.flatMap(be16), ...outs.flat()]);
  }
  if (r === 1) {   // 線 6001・6301・6005
    const t = pick([0x6001, 0x6301, 0x6101, 0x6005, 0x6305]);
    if ((t & 0xff) === 1) return fix(t, pick([0, 0x8000]), [...be16(pick([0, 10, 500])), ...be32(color()), 0, 0, ...[coord(), coord(), coord(), coord()].flatMap(be32)]);
    const k = pick([0, 1, 2, 3, 6]);
    return fix(t, pick([0, 0x8000]), [...be16(pick([0, 10, 500])), ...be32(color()), ...be32(rnd(10) ? k : k + 3), ...Array.from({ length: k }, () => [...be32(coord()), ...be32(coord())]).flat()]);
  }
  if (r === 2) {   // 輪郭そのもの (6004・6006・6009 の記録)
    const o = outline();
    return fix(o[2] | o[3] << 8, pick([0, 0x8000]), o.slice(6));
  }
  if (r === 3) {   // テクスチャ 600f (FDMBitmap の位置と長さは texAt・texLen)
    const out = [1, 0, ...le16(0x600f), ...be16(34), ...be32(coord()), ...be32(coord()), ...be32(coord()), ...be32(coord()), 0, 0, 0, 0, ...be32(rnd(8) ? 0 : rnd(100)), ...be32(rnd(8) ? texLen : rnd(5000))];
    return out;
  }
  if (r === 4 || r === 5) {   // 組 600b
    const kids = Array.from({ length: rnd(4) }, () => record(d + 1));
    let off = 8 + 44 + 2 * kids.length;
    const offs: number[] = [];
    for (const k of kids) { offs.push(rnd(10) ? off : pick([0, 8, 1000, 8 + 44])); off += k.length; }
    return fix(0x600b, pick([kids.length, kids.length + 2, 0]), [...bytes(12).map(() => 0), ...[coord(), coord(), coord(), coord()].flatMap(be32), ...new Array(16).fill(0), ...offs.flatMap(be16), ...kids.flat()]);
  }
  return bytes(rnd(20));
}
let texLen = 0;
/** FDMBitmap: 24 ビットの絵 (頭 32 バイト) */
function bitmap(): Uint8Array {
  const w = pick([1, 2, 3, 5, 0, 5000]), h = pick([1, 2, 4, 0]), st = rnd(6) ? (w * 3 + rnd(3)) : 1, at = 32;
  const head = [...new Array(16).fill(0), ...be16(w), ...be16(h), ...be16(st), ...be16(rnd(8) ? 24 : 32), 0, 0, 0, 0, ...be32(rnd(10) ? at : -5)];
  const px = bytes(Math.min(st * h, 200) + (rnd(5) ? 0 : -1));
  const all = [...head, ...px];
  texLen = all.length;
  return new Uint8Array(all);
}
function vector(): Uint8Array {
  const all: number[] = [];
  for (let k = rnd(5) ? 1 + rnd(4) : rnd(20); k > 0; k--) {
    all.push(...record(0));
    if (!rnd(3)) {   // 形の中の線 (手前の形の外形で描いたもの alt を作る): 外形 0,0〜1000,800 の形と、その中の線
      const sq = [0, 0, ...le16(0x6006), ...be16(44), 0, 0, 0, 8, ...be32(0), ...be32(4), ...[0, 0, 1000, 0, 1000, 800, 0, 800].flatMap(be32)];
      all.push(1, 0, ...le16(0x600a), ...be16(8 + 38 + sq.length), ...be16(1), ...le32(0), ...le32(0), ...le16(8), 0, 0, ...[pick([0, -5]), 0, 1000, pick([800, 805])].flatMap(be32), ...be32(0xffffff), ...be32(0xff), ...be16(8 + 38), ...sq);
      all.push(1, 0, ...le16(pick([0x6001, 0x6005])), ...be16(8 + 2 + 4 + 2 + 16 + 4), ...be16(0), ...be16(10), ...be32(0xff00), 0, 0, ...[rnd(1000), rnd(800), rnd(1000), rnd(800)].flatMap(be32), 0, 0, 0, 0);
    }
  }
  if (!rnd(6)) for (let k = 1 + rnd(3); k > 0 && all.length; k--) all[rnd(all.length)] = rnd(256);
  return new Uint8Array(all);
}

// 【追加 0.12581】色の変わる塗り (模様 256) の形は、輪郭の太さが 0 でなければ線を引くようにしたので、前の TypeScript と比べない (jtd-press-12581.test.ts で確かめる)
//   点の模様の形も、地を塗るようにしたので比べない
const grad = (f: () => unknown) => { try { const t = JSON.stringify(f()); return t.includes('url(#g') || t.includes('<circle cx=\\"6\\"'); } catch { return false; } };
// 【追加 0.12581】一番外側の楕円 (6004) を絵にするようにしたので、それのある並びは前の TypeScript と比べない (jtd-press-12581.test.ts で確かめる)
const topEllipse = (v: Uint8Array) => { for (let o = 0; o + 8 <= v.length;) { const ln = v[o + 4] << 8 | v[o + 5]; if (ln < 8 || o + ln > v.length) break; if (((v[o + 2] | v[o + 3] << 8) & 0xfcff) === 0x6004) return true; o += ln; } return false; };
// 【追加 0.12671】形の輪郭の線種を描くようにしたので、破線の付いた結果は前の TypeScript と比べない (jtd-press-12671.test.ts で確かめる)
const dashed = (f: () => unknown) => { try { return JSON.stringify(f()).includes('stroke-dasharray'); } catch { return false; } };
const cov: Record<string, number> = {};
afterAll(() => { if (process.env.COV10651) writeFileSync('/tmp/cov10651.json', JSON.stringify(cov)); });
describe('0.10651 一太郎の図形 (JtdFig.figures・frameFigures)', () => {
  test('図形の SVG が同じ', () => {
    for (let k = 0; k < N; k++) {
      const bm = rnd(3) ? bitmap() : null, v = vector();
      if (topEllipse(v) || grad(() => RefFig.JtdFig.figures(v, bm)) || dashed(() => JtdFig.figures(v, bm))) continue;
      same('figures ' + k, () => JtdFig.figures(v, bm), () => RefFig.JtdFig.figures(v, bm));
      if (process.env.COV10651) for (const g of RefFig.JtdFig.figures(v, bm)) for (const [key, re] of [['tex', /url\(#t/], ['curve', /C-?\d/], ['grad', /url\(#g/], ['stripe', /rotate\(45\)/], ['dots', /<circle/], ['ellipse', /a\d+ \d+ 0 1 0/], ['gap', /fill="none" stroke=.*M/], ['line', /stroke-linecap/]] as const) if (re.test(g.svg)) cov[key] = (cov[key] || 0) + 1;
      if (process.env.COV10651) for (const g of RefFig.JtdFig.figures(v, bm)) if (g.alt) cov.alt = (cov.alt || 0) + 1;
    }
  });
  test('枠に結ぶ図形が同じ', () => {
    for (let k = 0; k < N / 2; k++) {
      const stores: [number | null, Uint8Array, Uint8Array | null][] = Array.from({ length: 1 + rnd(3) }, () => [rnd(2) ? null : rnd(3), vector(), rnd(3) ? bitmap() : null]);
      const figs = stores.flatMap(([, v, bm]) => RefFig.JtdFig.figures(v, bm));
      const frames: JtdxFrame[] = Array.from({ length: rnd(8) }, (_, i) => {
        const g = figs.length && rnd(4) ? pick(figs) : null;
        const [w, h] = g ? (g.alt && rnd(3) === 0 ? [g.alt[0], g.alt[1]] : [g.w + rnd(41) - 20, g.h + rnd(5)]) : [rnd(3000), rnd(3000)];
        return { id: rnd(6) ? i : rnd(4), kind: rnd(6) ? 4 : pick([1, 2]), item: rnd(5), x: 0, y: 0, w, h, fixed: false, onText: false, wrap: 0 };
      });
      const boxAnchors: [number, number[]][] = Array.from({ length: rnd(3) }, () => [rnd(3), Array.from({ length: rnd(3) }, () => rnd(8))]);
      if (process.env.COV10651) { const r = RefFig.JtdFig.frameFigures(frames, stores, boxAnchors); cov.framed = (cov.framed || 0) + r.length; cov.framedLayout = (cov.framedLayout || 0) + r.filter(x => x.layout !== null).length; }
      if (stores.some(st => topEllipse(st[1])) || grad(() => RefFig.JtdFig.frameFigures(frames, stores, boxAnchors)) || dashed(() => JtdFig.frameFigures(frames, stores, boxAnchors))) continue;
      same('frameFigures ' + k, () => JtdFig.frameFigures(frames, stores, boxAnchors), () => RefFig.JtdFig.frameFigures(frames, stores, boxAnchors));
    }
  });
});
