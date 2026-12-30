// 【追加 0.1597】rust/kernels (WebAssembly) の文字の点群の速い道 が、0.1596 までの TypeScript
// (tests/unit/ref の textFields・fieldNum・numberAtBytes) と同じ欄・同じ数・同じ行の扱いをすることを、でたらめな行で確かめる。
// 数は Number() と 1 ビットまで (−0 も) 同じであること。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { fieldNum, textFields } from './ref/text-fields-ts';
import { numberAtBytes } from './ref/num-text-ts';

let seed = 1597;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T,>(a: readonly T[]) => a[rnd(a.length)];
const enc = new TextEncoder();
/** 1 行ずつ部品 (textpts_begin・textpts_feed) に読ませ、読めた点の数・読めない行の数・行の番号と、点の値 (x・y・z は 1 ビットまで、強度は f32、分類は u8) を返す */
function run(line: Uint8Array, nl: number, delim: number, cols: number[]) {
  const k = openKernels(), put = (b: Uint8Array) => { const p = k.alloc8(Math.max(1, b.length)) >>> 0; new Uint8Array(k.memory.buffer, p, b.length).set(b); return p; };
  k.pts_new(10, 10, 0, 1, 1);
  k.textpts_begin(nl, delim, put(new Uint8Array(Int32Array.from(cols).buffer)), 0, 1, 1, 0);
  k.textpts_feed(put(line), line.length, 0); k.textpts_feed(0, 0, 1);
  return { n: k.pts_state(0), lines: k.textpts_state(0), bad: k.textpts_state(1), min: [1, 2, 3].map(i => k.pts_state(i)), col: k.textpts_state(2) };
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
  // 【変更 0.11971】行ごとの記録を返す口 (text_points) をなくし、読んだ点をそのまま間引きに足すようにしたので、1 行ずつ読ませて値を比べる (行の並び・間引き・色は wasm-kernels-11971)
  test('でたらめな行 (区切り・空白・空欄・数でない欄・桁の多い数・指数) 3,000 行', () => {
    const nums = () => pick([
      () => (rnd(2000000) / 1000 - 1000).toFixed(rnd(6)), () => (rnd(2000000) / 1000 - 1000).toFixed(rnd(6)), () => String(rnd(100)), () => '-0', () => '+.5', () => '1.', () => '1E-5', () => '9007199254740993',
      () => '12345678901234567890.5', () => '0.' + '1'.repeat(rnd(25)), () => rnd(10) + 'e' + (rnd(2) ? '-' : '+') + rnd(400), () => pick(['.e1', '1e', '1e400', '1.2.3', '--1', '-', 'e5', '', '1 2']), () => '123456789012345', () => '1234567890123456',
    ])();
    let read = 0;
    for (let r = 0; r < 3000; r++) {
      const d = pick([' ', ',', '\t', ';']), delim = d === ' ' ? -1 : d.charCodeAt(0), nl = rnd(5) ? 10 : 13;
      let l = Array.from({ length: rnd(9) ? 3 + rnd(6) : rnd(3) }, nums).join(rnd(5) ? d : d + d);
      if (!rnd(6)) l = pick([' ', '\t', '  ']) + l + pick([' ', '\t', d, '']);
      const buf = enc.encode(l + String.fromCharCode(nl)), cols = [0, 1, 2, rnd(2) ? 3 : -1, rnd(2) ? 4 : -1, rnd(2) ? 5 : -1, 3, -1];
      const a = run(buf, nl, delim, cols), b = old(buf, nl, delim, cols, 0, 0, 1, false), kind = b.rec[0];
      expect(a.lines, l).toBe(b.lineNo);
      if (kind === 2 || kind === undefined) continue;
      expect([a.n, a.bad], l).toEqual(kind === 0 ? [1, 0] : [0, 1]);
      if (kind === 0) { read++; expect(same(a.min, b.rec.slice(1, 4)), l).toBe(true); expect(a.col).toBe(Math.max(0, ...b.rec.slice(4, 7).map(Math.round).filter(v => v > 0))); }
    }
    expect(read).toBeGreaterThan(1000);
  });
});
