// 【追加 0.11142】DWG の拡張データの MTEXT の段組みの読み (annot.ts の mtextColumnsOf) を rust/kernels の cad_annot.rs (mtext_cols、DXF と共通) に
//   移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/annot-ts.ts の readMtextColumns) と乱数の群コードの並びで、MTEXT に付いた
//   幅・段組み・高さと、続きの段へ渡す表が同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { mtextColumnsOf } from '../../src/cad-engine/common/annot';
import { mtextColumnsOf as ref } from './ref/annot-ts';
import type { CadMtext } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 20000);
let seed = Number(process.env.KERNELS_SEED || 11840) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const CODES = [75, 76, 78, 79, 48, 49, 50, 46, 101, 1001, 1000, 1070, 1040, 1005, 71, 72, 44, 45, 73, 74, 41, 1, 10];
const NAMES = ['ACAD_MTEXT_COLUMN_INFO_BEGIN', ' ACAD_MTEXT_DEFINED_HEIGHT_BEGIN ', 'ACAD_MTEXT_COLUMNS_BEGIN', '\u00a0ACAD_MTEXT_COLUMNS_BEGIN', 'ACAD_MTEXT_COLUMN_INFO_END', 'ACAD', 'x'];
const VALS = ['0', '1', '2', '3', '75', '76', '78', '79', '48', '49', '50', '46', '1.5', '-2', '10', '0x32', ' 12 ', '\u300020', '1e3', 'NaN', 'Infinity', '', 'abc', '3.5e', '1F', '1f2', ' 2a', '\ud800', '５'];
function codes() {
  const out: { code: number; value: string }[] = [];
  const n = rnd() % 24;
  for (let i = 0; i < n; i++) {
    const r = rnd() % 10;
    if (r < 2) out.push({ code: 1000, value: pick(NAMES) });
    else if (r < 5) { out.push({ code: 1070, value: pick(VALS) }); out.push({ code: pick([1070, 1040, 1070]), value: pick(VALS) }); }
    else if (r < 6) out.push({ code: 1005, value: pick(['1a', ' 2B ', 'ff', '']) });
    else out.push({ code: pick(CODES), value: pick(VALS) });
  }
  return out;
}
function run(f: typeof mtextColumnsOf, cs: { code: number; value: string }[], st: { handle: string; own: boolean; defH0: number; refW: number }) {
  const mt = { refW: st.refW, _props: { handle: 'AB' } } as unknown as CadMtext;
  const map = new Map<string, { width: number; defH: number }>();
  if (st.own) map.set('AB', { width: 7, defH: pick([0, 5, NaN]) });
  let err = '';
  try { f(cs, mt, map, st.handle || undefined, st.defH0); } catch (e) { err = (e as Error).message; }
  return JSON.stringify([err, mt, [...map]], (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : Object.is(v, -0) ? '-0' : v));
}
describe('MTEXT の段組みの読み (0.11142)', () => {
  test('乱数の拡張データで前の TypeScript と同じ', () => {
    let diff = 0, first = '';
    for (let i = 0; i < N; i++) {
      const cs = codes();
      const st = { handle: pick(['', 'ab', 'CD']), own: rnd() % 3 === 0, defH0: pick([NaN, 0, 4, -1]), refW: pick([0, 12]) };
      const sv = seed;   // run の中の乱数 (続きの段の表) を両方で同じにする
      const a = run(mtextColumnsOf, cs, st);
      seed = sv;
      const b = run(ref, cs, st);
      if (a !== b) { diff++; if (!first) first = `#${i} ${JSON.stringify(cs)}\n${a}\n${b}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
  });
});
