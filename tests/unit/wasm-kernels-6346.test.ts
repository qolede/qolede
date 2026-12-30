// 【追加 0.6346】【変更 0.10052】テキストの DXF の字句 (行に分けて群コードと値の組にする所) を rust/kernels の dxf_doc.rs で行う
// DxfReader.textDoc が、凍結した前の TypeScript の版 (tests/unit/ref/dxf-ts/dxf.ts の tokenizeText) と同じ群コードの列を作るかを比べる。
// 回数は KERNELS_FUZZ (既定 1500)。0.6346〜0.10051 は dxf_lines (行の位置だけ) と tokenizeTextKernels を比べていた。
// 1 バイト 1 文字 (windows-1252)・UTF-8 (BOM あり・なし、4 バイト文字、ファイルのバイトを渡す道と文字を UTF-8 にする道)・Shift_JIS (壊れた並びも)、
// CR LF・LF・CR だけ、前後の空白 (全角の空白・NBSP も)・16 進や -0 の群コード・空の行・999・^ ・EOF の後を入れる。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { DxfReader as RefReader } from './ref/dxf-ts/dxf';
import type { DxfCode } from '../../src/cad-engine/dxf';
import { openKernels } from '../../src/common/wasm/kernels';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 6046;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];
const R = RefReader as unknown as { tokenizeText(t: string, c: DxfCode[]): void };
const kernelCodes = (text: string, bytes: Uint8Array | null) => DxfReader.textDoc(openKernels(), text, bytes)(0, Infinity);

const CODES = ['0', '  0', '8', ' 10', '1', '3', '999', '-1', '-0', '0x1A', '12abc', '', '   ', '\u3000', '\u00a0 5', '+7', '1e3', '0010', '1234567890', '70\t', '\u3000 62'];
const VALS = ['LINE', 'EOF', 'eof', '  LAYER 1  ', '', '  ', '1.5', '日本語', ' 日本語 ', '\u3000全角\u3000', 'a^Jb', '^ ', '😀x', '\u00a0nb\u00a0', 'SECTION', 'é', '\t tab \t', '\r', '^^ ^@x^I', 'x^2', '^', ' ^J ', '\ufeff', '^a^_'];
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
function same(bytes: Uint8Array | null, text: string, tag: string) {
  const a = kernelCodes(text, bytes), b: DxfCode[] = [];
  R.tokenizeText(text, b);
  expect(a.length, tag).toBe(b.length);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i].code, b[i].code) || a[i].value !== b[i].value) expect([i, a[i]], tag).toEqual([i, b[i]]);
}

describe('kernels の dxf_doc の字句', () => {
  test('空・改行だけ・値の行の無い最後の組', () => {
    for (const t of ['', '\n', '\r\n', '0', '0\n', ' 0 \nEOF\n0\nLINE', '1\n^J^ x\n0\neof\n1\nafter', '999\nc\n8\n0\n'] ) { same(null, t, JSON.stringify(t)); same(new TextEncoder().encode(t), t, JSON.stringify(t)); }
  });
  test(`UTF-8 ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const t = makeText(rnd(60), true);
      let bytes = new TextEncoder().encode(t);
      const bom = rnd(4) === 0;
      if (bom) bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes]);
      same(rnd(2) ? (bom ? bytes.subarray(3) : bytes) : null, new TextDecoder().decode(bytes), 'i=' + i);
    }
  });
  test(`windows-1252 ${N} 回 (でたらめなバイトも)`, () => {
    for (let i = 0; i < N; i++) {
      let bytes: Uint8Array;
      if (rnd(2)) bytes = Uint8Array.from(makeText(rnd(60), false), ch => ch.charCodeAt(0));
      else { bytes = new Uint8Array(rnd(400)); for (let k = 0; k < bytes.length; k++) bytes[k] = rnd(5) === 0 ? 10 : rnd(256); }
      same(null, new TextDecoder('windows-1252').decode(bytes), 'i=' + i);
    }
  });
  test(`Shift_JIS ${N} 回 (壊れた並びも)`, () => {
    // 正しい Shift_JIS: 「日本語」「全角」= 93fa 967b 8cea / 9153 8a70、半角カナ、5C を後ろに持つ「表」95 5C
    const words = [[0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea], [0x95, 0x5c], [0xb1, 0xb2], [0x81, 0x40], [0x4c, 0x49, 0x4e, 0x45], [0x20], [0x31, 0x30], [0x0d], [0x5e, 0x4a]];
    for (let i = 0; i < N; i++) {
      const lines: number[][] = [];
      for (let k = rnd(60); k > 0; k--) { const l: number[] = []; for (let w = rnd(4); w > 0; w--) l.push(...pick(words)); if (rnd(20) === 0) l.push(pick([0x81, 0x9f, 0xe0, 0xfc, 0x80, 0xa0, 0xfd]), pick([0x0a, 0x30, 0x7f, 0x40])); lines.push(l); }
      const bytes = Uint8Array.from(lines.flatMap((l, k) => k ? [0x0a, ...l] : l));
      same(null, new TextDecoder('shift_jis').decode(bytes), 'i=' + i);
    }
  });
  test('8 MB の区切りをまたぐ大きなもの', () => {
    const t = makeText(1_500_000, true);
    same(new TextEncoder().encode(t), t, 'big');
    same(null, t, 'big-text');
  }, 120000);
});
