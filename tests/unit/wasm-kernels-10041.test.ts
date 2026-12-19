// 【追加 0.10041】rust/kernels の文字コードを encoding_rs (textdec.rs) に換えた。0.10031 までは Shift_JIS だけ自前の表、ほかは JS の TextDecoder を呼んでいた。
// ブラウザの TextDecoder と同じ字かは tests/regress/textdec-compare.mjs (Chrome・Edge) が確かめる。ここでは:
//   ・比べる試験で凍結した TS に渡す「ブラウザと同じ字の TextDecoder」(ref/textdecoder-whatwg.ts) が、部品 (encoding_rs) と同じ字であること
//     (これで「部品 = ブラウザ」「試験の読み手 = 部品」がつながる)
//   ・JS の文字コードの呼び戻し (js_td など) が部品から消えたこと
// 回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { decodeCharset } from '../../src/common/mime';
import { whatwgDecode } from './ref/textdecoder-whatwg';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 10041;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('文字コード (encoding_rs)', () => {
  test('試験の読み手 (ブラウザと同じ字) と部品が、1 バイト・2 バイトの全部と乱数で同じ', () => {
    for (const label of ['shift_jis', 'euc-jp', 'iso-2022-jp', 'big5', 'euc-kr', 'windows-874', 'ibm866']) {
      const cases: Uint8Array[] = [];
      for (let a = 0; a < 256; a++) cases.push(Uint8Array.of(a));
      if (label !== 'iso-2022-jp' && !label.startsWith('windows') && label !== 'ibm866') for (let a = 0x80; a < 256; a++) for (let b = 0; b < 256; b++) cases.push(Uint8Array.of(a, b));
      if (label === 'euc-jp') for (let a = 0xA1; a < 0xFF; a++) for (let b = 0xA0; b < 0x100; b++) cases.push(Uint8Array.of(0x8F, a, b));
      for (let q = 0; q < N * 4; q++) {
        const u = new Uint8Array(1 + rnd(12));
        for (let i = 0; i < u.length; i++) u[i] = rnd(4) ? 0x80 + rnd(128) : rnd(5) ? rnd(128) : 0x1B;
        if (label === 'iso-2022-jp' && rnd(2)) for (let i = 0; i + 2 < u.length; i += 3) if (rnd(2)) u.set([[0x1B, 0x24, 0x42], [0x1B, 0x28, 0x42], [0x1B, 0x28, 0x49], [0x1B, 0x28, 0x4A]][rnd(4)], i);
        cases.push(u);
      }
      for (const u of cases) expect(decodeCharset(u, label), label + ' ' + hex(u)).toBe(whatwgDecode(label, u));
    }
  });
  test('部品は JS の TextDecoder を呼ばない (js_td・js_td_enc・js_td8・js_text_take が無い)', () => {
    const b64 = fs.readFileSync(path.join(__dirname, '../../src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');
    const imports = WebAssembly.Module.imports(new WebAssembly.Module(Buffer.from(b64, 'base64'))).map(x => x.name);
    for (const n of ['js_td', 'js_td_enc', 'js_td8', 'js_text_take']) expect(imports).not.toContain(n);
  });
});
