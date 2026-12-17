// 【追加 0.6346】テキストの DXF の行分けを rust/kernels の dxf_lines で行う DxfReader.tokenizeTextKernels が、TypeScript の版
// (DxfReader.tokenizeText。0.6345 までの parse の中身をそのまま移したもの) と同じ群コードの列を作るかを比べる。回数は KERNELS_FUZZ (既定 1500)。
// 1 バイト 1 文字 (windows-1252)・UTF-8 (BOM あり・なし、4 バイト文字)・Shift_JIS (壊れた並びは false を返すこと)、CR LF・LF・CR だけ、
// 前後の空白 (全角の空白・NBSP も)・16 進や -0 の群コード・空の行・999・^ ・EOF の後・区切りをまたぐもの (区切りを小さくして) を入れる。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import type { DxfCode } from '../../src/cad-engine/dxf';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 6046;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];
const R = DxfReader as unknown as {
  tokenizeText(t: string, c: DxfCode[]): void;
  tokenizeTextKernels(b: Uint8Array, t: string, m: number, c: DxfCode[], cb?: number, cp?: number): boolean;
};

const CODES = ['0', '  0', '8', ' 10', '1', '3', '999', '-1', '-0', '0x1A', '12abc', '', '   ', '\u3000', '\u00a0 5', '+7', '1e3', '0010', '1234567890', '70\t', '\u3000 62'];
const VALS = ['LINE', 'EOF', 'eof', '  LAYER 1  ', '', '  ', '1.5', '日本語', ' 日本語 ', '\u3000全角\u3000', 'a^Jb', '^ ', '😀x', '\u00a0nb\u00a0', 'SECTION', 'é', '\t tab \t', '\r'];
function makeText(pairs: number, unicode: boolean) {
  const nl = pick(['\r\n', '\n', '\n', '\r\n']);
  const parts: string[] = [];
  for (let i = 0; i < pairs; i++) {
    let c = pick(CODES), v = pick(VALS);
    if (!unicode) { c = c.replace(/[^\x00-\xff]/g, ' '); v = v.replace(/[^\x00-\xff]/g, 'x'); }
    parts.push(c + (rnd(10) === 0 ? '\r' : ''), v);
    if (rnd(30) === 0) parts.push(pick(['', ' ', '\r']));
  }
  let t = parts.join(nl);
  if (rnd(2)) t += nl;
  return t;
}
function same(bytes: Uint8Array, text: string, mode: number, tag: string, cb?: number, cp?: number) {
  const a: DxfCode[] = [], b: DxfCode[] = [];
  const ok = R.tokenizeTextKernels(bytes, text, mode, a, cb, cp);
  R.tokenizeText(text, b);
  expect(ok, tag).toBe(true);
  expect(a.length, tag).toBe(b.length);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i].code, b[i].code) || a[i].value !== b[i].value) expect([i, a[i]], tag).toEqual([i, b[i]]);
}

describe('kernels の dxf_lines', () => {
  test(`UTF-8 ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const t = makeText(rnd(60), true);
      let bytes = new TextEncoder().encode(t);
      if (rnd(4) === 0) bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes]);
      same(bytes, new TextDecoder().decode(bytes), 1, 'i=' + i, rnd(3) ? undefined : 1 + rnd(64), rnd(3) ? undefined : 1 + rnd(5));
    }
  });
  test(`windows-1252 ${N} 回 (でたらめなバイトも)`, () => {
    for (let i = 0; i < N; i++) {
      let bytes: Uint8Array;
      if (rnd(2)) bytes = Uint8Array.from(makeText(rnd(60), false), ch => ch.charCodeAt(0));
      else { bytes = new Uint8Array(rnd(400)); for (let k = 0; k < bytes.length; k++) bytes[k] = rnd(5) === 0 ? 10 : rnd(256); }
      same(bytes, new TextDecoder('windows-1252').decode(bytes), 0, 'i=' + i, rnd(3) ? undefined : 1 + rnd(64), rnd(3) ? undefined : 1 + rnd(5));
    }
  });
  test(`Shift_JIS ${N} 回 (壊れた並びは false)`, () => {
    // 正しい Shift_JIS: 「日本語」「全角」= 93fa 967b 8cea / 9153 8a70、半角カナ、5C を後ろに持つ「表」95 5C
    const words = [[0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea], [0x95, 0x5c], [0xb1, 0xb2], [0x81, 0x40], [0x4c, 0x49, 0x4e, 0x45], [0x20], [0x31, 0x30], [0x0d]];
    let falses = 0;
    for (let i = 0; i < N; i++) {
      const lines: number[][] = [];
      for (let k = rnd(60); k > 0; k--) { const l: number[] = []; for (let w = rnd(4); w > 0; w--) l.push(...pick(words)); if (rnd(20) === 0) l.push(pick([0x81, 0x9f, 0xe0, 0xfc, 0x80, 0xa0, 0xfd]), pick([0x0a, 0x30, 0x7f, 0x40])); lines.push(l); }
      const bytes = Uint8Array.from(lines.flatMap((l, k) => k ? [0x0a, ...l] : l));
      const text = new TextDecoder('shift_jis').decode(bytes);
      const a: DxfCode[] = [], b: DxfCode[] = [];
      const ok = R.tokenizeTextKernels(bytes, text, 2, a, rnd(3) ? undefined : 1 + rnd(64));
      R.tokenizeText(text, b);
      if (!ok) { falses++; continue; }
      expect(a, 'i=' + i).toEqual(b);
    }
    expect(falses).toBeLessThan(N);
  });
  test('8 MB の区切りをまたぐ大きなもの', () => {
    const t = makeText(1_500_000, true);
    const bytes = new TextEncoder().encode(t);
    same(bytes, t, 1, 'big');
  }, 120000);
});
