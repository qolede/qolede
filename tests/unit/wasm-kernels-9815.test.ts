// 【追加 0.9815】SVG らしいかの見分けと下見の文字 (rust/kernels/src/svgz.rs の svg_looks・svg_skim) を、0.9814 までの TypeScript
// (tests/unit/ref/svgz-ts.ts。Svgz.looksSvg・SvgParse.skimText) と比べる。乱した SVG の文字 (属性・名前空間の宣言・href と data:・引用の
// 種類・空白・< > & と制御文字・全角・サロゲート・対になっていないサロゲート・U+FFFE・BOM・UTF-16) で同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。KERNELS_SVG=フォルダー で本物の SVG も比べる。
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SvgParse, Svgz } from '../../src/app/formats/image/svgz';
import { SVG_SKIM_VALUE_CHARS } from '../../src/common/limits';
import * as Ref from './ref/svgz-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9815) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const L = SVG_SKIM_VALUE_CHARS;
const PARTS = ['<svg', '<SVG ', '<p:svg ', '<a.b-c:svg>', '<_x:svg/', 'xmlns', 'xmlns:p', 'xmlns:a.b-c', ' = ', '=', '"', "'", 'http://www.w3.org/2000/svg',
  ' d', 'href', 'xlink:HREF', ':', '.', '-', '_', ' ', '\n', '\t', '\u3000', '\u00A0', '\uFEFF', '<', '>', '&', '\x01', '\x0B', '\uFFFE', '\uFFFF',
  '😀', '\uD800', '\uDC00', '写真', 'é', 'data:', ' DATA:', 'image/png;base64,', 'A', 'M0 0 L1 2 '];
function svg(): string {
  let s = '';
  const n = rnd(30);
  for (let i = 0; i < n; i++) s += rnd(6) ? pick(PARTS) : pick(['x', 'ab', '0 ']).repeat(rnd(L + 4));
  return s;
}
const enc = new TextEncoder();
function utf16(s: string, be: boolean) {
  const b = new Uint8Array(2 + s.length * 2);
  b[0] = be ? 0xFE : 0xFF; b[1] = be ? 0xFF : 0xFE;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[2 + i * 2 + (be ? 1 : 0)] = c & 255; b[2 + i * 2 + (be ? 0 : 1)] = c >> 8; }
  return b;
}

describe('0.9815 SVG (Rust と前の TypeScript)', () => {
  test('乱した文字の skimText と looksSvg', () => {
    for (let i = 0; i < FUZZ; i++) {
      const t = svg();
      expect(SvgParse.skimText(t), JSON.stringify(t.slice(0, 300))).toBe(Ref.skimText(t));
      for (const b of [enc.encode(t), utf16(t, false), utf16(t, true), new Uint8Array(Array.from({ length: rnd(40) }, () => rnd(256)))]) {
        expect(Svgz.looksSvg(b), JSON.stringify(t.slice(0, 300))).toBe(Ref.looksSvg(b));
      }
    }
  });
  test('決まった形', () => {
    const long = 'y'.repeat(L);
    for (const t of ['', `<g d="${long}"/>`, `<g d='${long}"/>`, `<g d="${long.slice(1)}"/>`, `a="b${long}"c="${long}"`, `x:y.z-w = \n'${long}'`,
      `xmlns:q="${long}" href="${long}" HREF=" data:${long}" b="${long}<"`, `t='a="${long}"'`, `😀d="${long}"😀e="${long}😀"`]) {
      expect(SvgParse.skimText(t)).toBe(Ref.skimText(t));
    }
    for (const t of ['<svg>', '<svg:x', '<p:svg xmlns:p = "http://www.w3.org/2000/svg">', '<p:svg xmlns:px="http://www.w3.org/2000/svg">',
      '<a.b:svg/ xmlns:a.b=\'http://www.w3.org/2000/svg"', '<aXb:svg xmlns:a.b="http://www.w3.org/2000/svg"', '<svg\u3000', '<sv', '<p:svg']) {
      expect(Svgz.looksSvg(enc.encode(t))).toBe(Ref.looksSvg(enc.encode(t)));
    }
    // 64 KB の先は見ない
    const far = enc.encode(' '.repeat(70000) + '<svg>');
    expect(Svgz.looksSvg(far)).toBe(Ref.looksSvg(far));
  });
  const dir = process.env.KERNELS_SVG;
  test.skipIf(!dir)('本物の SVG (KERNELS_SVG)', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.svgz?$/i.test(f)) files.push(p); } };
    walk(dir!);
    for (const p of files) {
      const raw = readFileSync(p), b = /z$/i.test(p) ? gunzipSync(raw) : raw, t = new TextDecoder().decode(b);
      expect(Svgz.looksSvg(raw), p).toBe(Ref.looksSvg(raw));
      expect(Svgz.looksSvg(b), p).toBe(Ref.looksSvg(b));
      const t0 = performance.now(); const r = Ref.skimText(t); const t1 = performance.now(); const n = SvgParse.skimText(t); const t2 = performance.now();
      expect(n === r, p).toBe(true);
      console.log(p.slice(dir!.length), b.length, 'T', (t1 - t0).toFixed(1), 'N', (t2 - t1).toFixed(1));
    }
    console.log('files', files.length);
  });
});
