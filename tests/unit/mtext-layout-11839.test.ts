// 【追加 0.11141】MTEXT の組み版 (layoutMtext) を rust/kernels の cad_mtext.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/mtext-layout-ts.ts) と乱数の段落で、置いた字の並び (物の分け合いも)・幅・高さ・行の数と、
//   字の幅を測る関数の呼ばれ方 (順と引数) が同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { estimateMeasure, layoutMtext } from '../../src/cad-engine/common/mtext-layout';
import { layoutMtext as ref } from './ref/mtext-layout-ts';
import type { MtItem, MtPara, MtStyle } from '../../src/cad-engine/common/mtext';
import { parseMtext } from '../../src/cad-engine/common/mtext';

const N = Number(process.env.KERNELS_FUZZ || 4000);
let seed = Number(process.env.KERNELS_SEED || 11839) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TXT = ['ab', 'Word', 'x', '1', '12.5', ' ', ' ', '\u3000', 'あ', '漢字', '、', '。', '「', '」', 'ー', 'ッ', '(', ')', '\ud800', '\ud83d\ude00', 'ｱ', '.', '%', '%%', 'Long-word-without-space', 'aaaaaaaaaaaaaaaaaaaa', '\uac00', '\u2e80', '\uff61'];

function style(): MtStyle {
  return { h: pick([1, 1, 0.5, 2, 0, NaN]), wf: pick([1, 1, 0.8, 0, -1, 2]), trk: pick([1, 1, 1.2, 0, 0.75]), obl: 0, aci: null, rgb: null, font: null, bold: false, italic: false, ul: false, ol: false, st: false } as unknown as MtStyle;
}
function paras(): MtPara[] {
  const sts = Array.from({ length: 1 + (rnd() % 4) }, style);
  const out: MtPara[] = [];
  const np = rnd() % 5;
  for (let p = 0; p < np; p++) {
    const items: MtItem[] = [];
    const ni = rnd() % 9;
    for (let i = 0; i < ni; i++) {
      const st = pick(sts), r = rnd() % 10;
      if (r < 7) { let s = ''; const n = rnd() % 9; for (let j = 0; j < n; j++) s += pick(TXT); items.push({ k: 'text', s, st }); }
      else if (r < 8) items.push({ k: 'tab', st });
      else items.push({ k: 'stack', a: pick(['1', '12', '', 'あ', 'xy']), b: pick(['2', '', '345', '漢']), kind: pick(['', '^', '/', '#'] as const), st });
    }
    const tabs = Array.from({ length: rnd() % 4 }, () => ({ at: pick([0, 1, 2.5, 4, 6, 10, -1]), kind: pick(['l', 'c', 'r', 'x'] as const) as 'l' }));
    out.push({ props: { indent: pick([0, 0, -1, 0.5, 2]), left: pick([0, 0, 1, 0.5]), right: pick([0, 0, 1, 3]), align: pick([0, 0, 1, 2, 3, 4, 5, NaN]), tabs }, items, column: rnd() % 4 === 0 });
  }
  return out;
}
function opts() {
  const columns = rnd() % 3 === 0 ? {
    type: pick([0, 1, 2]), count: pick([1, 2, 3]), width: pick([0, 10, 30, 6]), gutter: pick([0, 2]),
    heights: pick([[], [5], [10, 20], [0], [3, NaN]]), auto: rnd() % 2 === 0,
  } : pick([null, undefined]);
  return {
    h: pick([2.5, 2.5, 1, 0, -1, 10, NaN]), width: pick([0, 5, 20, 50, 3, 12, NaN]), spacing: pick([1.2, 1.5, 0.8]), hAlign: pick([1, 2, 3]),
    columns, defHeight: pick([undefined, 0, 8, 30]),
  };
}
function ser(v: unknown, seen: Map<object, string>): unknown {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v;
  if (v === undefined) return '<undef>';
  if (v === null || typeof v !== 'object') return v;
  const s = seen.get(v);
  if (s !== undefined) return '[seen ' + s + ']';
  seen.set(v, String(seen.size));
  if (Array.isArray(v)) return v.map(x => ser(x, seen));
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) o[k] = ser((v as Record<string, unknown>)[k], seen);
  return [Object.keys(v), o];
}
type Measure = (s: string, st: MtStyle, h: number) => number;
const custom = (log: unknown[]): Measure => (s, st, h) => {
  log.push([s, ser(st, new Map()), h]);
  return (s.length * 0.55 + (s.charCodeAt(0) % 3) * 0.1) * h * (st.wf > 0 ? st.wf : 1) + st.h * 0.01;
};
function run(f: typeof layoutMtext, ps: MtPara[], o: ReturnType<typeof opts>, m: number) {
  const log: unknown[] = [];
  const measure = m === 0 ? estimateMeasure : custom(log);
  let out: unknown;
  try { out = f(ps, { ...o, measure } as Parameters<typeof layoutMtext>[1]); } catch (e) { out = 'E:' + (e as Error).message; }
  const seen = new Map<object, string>();
  ser(ps, seen);   // 入力の物に先に番号を付け、置いた字の並びが同じ物を指すかも比べる
  return JSON.stringify([ser(out, seen), log]);
}

describe('MTEXT の組み版 (0.11141)', () => {
  test('乱数の段落で前の TypeScript と同じ (見積もりの幅・JS の測り方)', () => {
    let diff = 0, first = '';
    for (let i = 0; i < N; i++) {
      const ps = paras(), o = opts(), m = rnd() % 2;
      const a = run(layoutMtext, ps, o, m), b = run(ref, ps, o, m);
      if (a !== b) { diff++; if (!first) first = `#${i}\n${a}\n${b}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
  });
  test('parseMtext で読んだ文字でも同じ', () => {
    const TOK = ['\\P', '\\N', '\\~', '\\H2x;', '\\W0.5;', '\\T1.5;', '\\pi1,l2,r1,t2,c4,r8;', '\\pqc;', '\\pqr;', '\\pqj;', '\\pqd;', '\\pxqc;', '\\S1^2;', '\\S3#4;', '\\S5/6;',
      '{', '}', '\\C1;', '\\Q15;', '^I', '\t', 'abc ', 'def', '漢字の文', '「かっこ」', 'ー', ' ', 'a-very-long-english-word', '。', '\\fArial|b1;'];
    let diff = 0, first = '';
    for (let i = 0; i < N; i++) {
      let s = '';
      const n = rnd() % 14;
      for (let j = 0; j < n; j++) s += pick(TOK);
      const ps = parseMtext(s, undefined, undefined, pick([2.5, 1])), o = opts(), m = rnd() % 2;
      const a = run(layoutMtext, ps, o, m), b = run(ref, ps, o, m);
      if (a !== b) { diff++; if (!first) first = `#${i} ${JSON.stringify(s)}\n${a}\n${b}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
  });
  test('折り返しと字のまとめの許容差の境目でも同じ', () => {
    // 字の幅を字数そのものにし、行の幅 8 の前後をわずかにずらす (折り返しの 1e-9、両端揃えの隙間と同じ書式の字のまとめの 1e-6 × 高さ)
    const st = { ...style(), h: 1, wf: 1, trk: 1 } as MtStyle, m = (s: string) => s.length;
    let diff = 0, first = '';
    for (const e of [0, 1e-12, 1e-9, 2e-9, 1e-7, 1e-6, 4e-6, 1e-5, 1e-4, 1e-3, 1e-2]) {
      for (const sign of [1, -1]) for (const align of [0, 4, 5]) for (const h of [1, 0.5, 3]) {
        const ps: MtPara[] = [{ props: { indent: 0, left: 0, right: 0, align, tabs: [] }, items: [{ k: 'text', s: 'aa bb cc', st }, { k: 'text', s: ' dd', st }], column: false }];
        const o = { h, width: 11 + sign * e * h, spacing: 1.2, hAlign: 1, measure: m };
        const A = JSON.stringify(ser(layoutMtext(ps, o as never), new Map())), B = JSON.stringify(ser(ref(ps, o as never), new Map()));
        if (A !== B) { diff++; if (!first) first = `${e} ${sign} ${align} ${h}\n${A}\n${B}`; }
      }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
  });
});
