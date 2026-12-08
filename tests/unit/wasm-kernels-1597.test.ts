// 【追加 0.1597】rust/kernels (WebAssembly) の文字の点群の速い道 (text_points) が、0.1596 までの TypeScript
// (tests/unit/ref の textFields・fieldNum・numberAtBytes) と同じ欄・同じ数・同じ行の扱いをすることを、でたらめな行で確かめる。
// 数は Number() と 1 ビットまで (−0 も) 同じであること。
import { describe, expect, test } from 'vitest';
import { takeResult, withKernels } from '../../src/common/kernels';
import { fieldNum, textFields } from './ref/text-fields-ts';
import { numberAtBytes } from './ref/num-text-ts';

let seed = 1597;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T,>(a: readonly T[]) => a[rnd(a.length)];
const enc = new TextEncoder();
/** text_points を 1 度呼ぶ (状態も返す) */
function run(buf: Uint8Array, nl: number, delim: number, cols: number[], skip: number, lineNo: number, k: number, last: boolean) {
  return withKernels((km, put) => {
    const b = put(buf), c = put(new Uint8Array(Int32Array.from(cols).buffer));
    const n = km.text_points(b.ptr, b.len, 0, nl, delim, c.ptr, skip, lineNo, k, last ? 1 : 0, 1e9) >>> 0;
    return { rec: Array.from(new Float64Array(takeResult(km).buffer, 0, n * 10)), next: km.text_state(0), skip: km.text_state(1), lineNo: km.text_state(2) };
  });
}
/** max 行ずつ呼んで、つないだもの (上限で止めた所から続ける) */
function runBatched(buf: Uint8Array, nl: number, delim: number, cols: number[], skip: number, lineNo: number, k: number, last: boolean, max: number) {
  return withKernels((km, put) => {
    const b = put(buf), c = put(new Uint8Array(Int32Array.from(cols).buffer));
    const rec: number[] = [];
    let a = 0;
    for (;;) {
      const n = km.text_points(b.ptr, b.len, a, nl, delim, c.ptr, skip, lineNo, k, last ? 1 : 0, max) >>> 0;
      rec.push(...new Float64Array(takeResult(km).buffer, 0, n * 10));
      a = km.text_state(0); skip = km.text_state(1); lineNo = km.text_state(2);
      if (km.text_state(3) !== 1) return { rec, next: a, skip, lineNo };
    }
  });
}
/** 0.1596 の readText の行の扱い (飛ばす・空行・番号・間引き・textFields・fastProc) を同じ形の記録にする */
function old(buf: Uint8Array, nl: number, delim: number, cols: number[], skip: number, lineNo: number, k: number, last: boolean) {
  const rec: number[] = [];
  let a = 0, p: number;
  const line = (ls: number, le: number) => {
    if (skip > 0) { skip--; return; }
    if (ls === le || (le - ls === 1 && buf[ls] === 13)) return;
    const idx = lineNo++;
    if (k > 1 && idx % k !== 0) return;
    const nf = textFields(buf, ls, le, delim);
    if (!nf) { rec.push(2, ls, le, 0, 0, 0, 0, 0, 0, 0); return; }
    const [cx, cy, cz] = cols;
    const r = (q: number) => textFieldsRange(q);
    if (cx >= nf || r(cx)[0] === r(cx)[1] || cy >= nf || r(cy)[0] === r(cy)[1] || cz >= nf || r(cz)[0] === r(cz)[1]) { rec.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1); return; }
    const x = numberAtBytes(buf, r(cx)[0], r(cx)[1]), y = numberAtBytes(buf, r(cy)[0], r(cy)[1]), z = numberAtBytes(buf, r(cz)[0], r(cz)[1]);
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) { rec.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1); return; }
    rec.push(0, x, y, z, ...cols.slice(3).map(q => fieldNum(buf, q, nf)), 0);
  };
  while ((p = buf.indexOf(nl, a)) >= 0) { line(a, p); a = p + 1; }
  if (last && a < buf.length) { line(a, buf.length); a = buf.length; }
  return { rec, next: a, skip, lineNo };
}
import { textFieldRange as textFieldsRange } from './ref/text-fields-ts';
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

describe('kernels の文字の点群の速い道', () => {
  test('でたらめな行 (区切り・空白・空欄・数でない欄・桁の多い数・指数) 3,000 組', () => {
    const nums = () => pick([
      () => (rnd(2000000) / 1000 - 1000).toFixed(rnd(6)), () => String(rnd(100)), () => '-0', () => '+.5', () => '1.', () => '.e1', () => '1e', () => '1e400',
      () => '1.2.3', () => '12345678901234567890.5', () => '0.' + '1'.repeat(rnd(25)), () => rnd(10) + 'e' + (rnd(2) ? '-' : '+') + rnd(400), () => '--1', () => '-', () => 'e5',
      () => '1E-5', () => '123456789012345', () => '1234567890123456', () => '9007199254740993', () => '', () => 'x', () => '"5"', () => '1 2', () => '٣',
    ])();
    for (let r = 0; r < 3000; r++) {
      const d = pick([' ', ',', '\t', ';']), delim = d === ' ' ? -1 : d.charCodeAt(0);
      const lines: string[] = [];
      for (let i = 0; i < 1 + rnd(30); i++) {
        let l = Array.from({ length: 1 + rnd(8) }, nums).join(rnd(5) ? d : d + d);
        if (!rnd(6)) l = pick([' ', '\t', '  ']) + l + pick([' ', '\t', '\r', d, '']);
        if (!rnd(15)) l = pick(['', '\r']);
        lines.push(l);
      }
      const nl = rnd(5) ? 10 : 13;
      const text = lines.join(String.fromCharCode(nl)) + (rnd(2) ? String.fromCharCode(nl) : '');
      const buf = enc.encode(text);
      const cols = [0, 1, 2, rnd(2) ? 3 : -1, rnd(2) ? 4 : -1, rnd(2) ? 5 : -1, rnd(2) ? 6 : -1, rnd(3) ? -1 : 9];
      const skip = rnd(3) ? 0 : rnd(3), lineNo = rnd(5), k = pick([1, 1, 2, 3]), last = rnd(2) === 0;
      const a = run(buf, nl, delim, cols, skip, lineNo, k, last), b = old(buf, nl, delim, cols, skip, lineNo, k, last);
      expect(same(a.rec, b.rec), 'r=' + r + ' ' + JSON.stringify(text)).toBe(true);
      expect([a.next, a.skip, a.lineNo]).toEqual([b.next, b.skip, b.lineNo]);
      const c = runBatched(buf, nl, delim, cols, skip, lineNo, k, last, 1 + rnd(4));
      expect(same(c.rec, b.rec) && c.next === b.next && c.lineNo === b.lineNo && c.skip === b.skip, 'batched r=' + r).toBe(true);
    }
  });
});
