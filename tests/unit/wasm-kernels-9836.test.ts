// 【追加 0.9836】Word 97-2003・6.0 / 95 の本文の文字を、ふつうの文字の続きと 1 文字ずつ見る文字 (欄の印・図・脚注・改ページ・
// ノーブレークスペース・記号・私用領域・2 バイトの字など) に分けるのを rust/kernels/src/office/word/fmt.rs (doc_paras の字句) にした。
// readDoc の結果が 0.9827 の TypeScript (tests/unit/ref/doc-ts.ts に凍結) と同じ (または同じ種類の例外) になるかを、見本
// (QD_DOC_SAMPLES。無ければ tests/fixtures/poi-old) の本文の所 (fcMin〜fcMac) に特別な文字を書き込んだもので比べる。回数は KERNELS_FUZZ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9836;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
/** 2 つの値が同じか (物の中の名前の順は問わない。undefined の名前は無いのと同じ)。違えば違う所の道筋、同じなら null */
function diff(x: unknown, y: unknown, at = ''): string | null {
  if (x === y || (Number.isNaN(x) && Number.isNaN(y))) return null;
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return at + ': ' + String(x) + ' ≠ ' + String(y);
  if (Array.isArray(x) !== Array.isArray(y)) return at + ': 並びと物';
  if (Array.isArray(x)) {
    const ya = y as unknown[];
    if (x.length !== ya.length) return at + ': 長さ ' + x.length + ' ≠ ' + ya.length;
    for (let i = 0; i < x.length; i++) { const d = diff(x[i], ya[i], at + '[' + i + ']'); if (d) return d; }
    return null;
  }
  if (x instanceof Uint8Array || y instanceof Uint8Array) return x instanceof Uint8Array && y instanceof Uint8Array && Buffer.from(x).equals(Buffer.from(y)) ? null : at + ': バイト';
  const xo = x as Record<string, unknown>, yo = y as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter(k => o[k] !== undefined);
  const kx = keys(xo).sort(), ky = keys(yo).sort();
  if (kx.join() !== ky.join()) return at + ': 名前 ' + kx.join() + ' ≠ ' + ky.join();
  for (const k of kx) { const d = diff(xo[k], yo[k], at + '.' + k); if (d) return d; }
  return null;
}
const run = (f: () => unknown): { v?: unknown; e?: string } => { try { return { v: f() }; } catch (e) { return { e: (e as Error).constructor.name }; } };
const withStreams = (cfb: Cfb, map: Record<string, Uint8Array>): Cfb => {
  const o = Object.create(cfb) as Cfb;
  o.stream = (n: string) => map[n] ?? cfb.stream(n);
  return o;
};
const same = (cfb: Cfb, what: string) => {
  const a = run(() => readDoc(cfb)), b = run(() => Ref.readDoc(cfb));
  expect(a.e ?? '', what).toBe(b.e ?? '');
  if (!a.e) expect(diff(a.v, b.v), what).toBeNull();
};

const SPECIAL = [0x13, 0x14, 0x15, 0x01, 0x02, 0x05, 0x07, 0x08, 0x09, 0x0B, 0x0C, 0x0D, 0x0E, 0x1E, 0x1F, 0x00, 0xA0, 0x28, 0x20, 0x41,
  0xF041, 0xF0FF, 0xF100, 0xD800, 0xDC00, 0x82A0, 0x3000, 0x2FFF, 0xFFFF];

describe('Word の本文の字句を Rust で分けた版が凍結した TypeScript と同じ', () => {
  const POI = path.resolve(__dirname, '../fixtures/poi-old');
  const dir = process.env.QD_DOC_SAMPLES || (fs.existsSync(POI) ? POI : '');
  const tries = process.env.QD_DOC_SAMPLES ? N : Math.min(N, 200);
  test.skipIf(!dir)('見本の文書の本文に特別な文字を書き込んだもの', () => {
    const docs: { name: string; cfb: Cfb }[] = [];
    for (const f of fs.readdirSync(dir!).filter(x => /\.doc$/i.test(x)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      let cfb: Cfb; try { cfb = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); } catch { continue; }
      const wd = cfb.stream('WordDocument');
      if (!wd || wd.length < 0x200 || wd.length > 4 << 20 || new DataView(wd.buffer, wd.byteOffset).getUint16(2, true) < 100) continue;
      docs.push({ name: f, cfb });
    }
    expect(docs.length).toBeGreaterThan(0);
    for (let t = 0; t < tries; t++) {
      const d = docs[rnd(docs.length)];
      const wd = d.cfb.stream('WordDocument')!.slice();
      const dv = new DataView(wd.buffer);
      const f0 = dv.getUint32(0x18, true), f1 = Math.min(dv.getUint32(0x1C, true), wd.length - 2);
      if (!(f1 > f0)) continue;
      for (let k = 1 + rnd(12); k > 0; k--) {
        const o = f0 + rnd(f1 - f0), u = SPECIAL[rnd(SPECIAL.length)];
        if (rnd(2)) dv.setUint16(o, u, true); else wd[o] = u & 0xFF;
        if (rnd(3) === 0) for (let j = 1; j < 1 + rnd(40) && o + j < f1; j++) wd[o + j] = 0x20 + rnd(0x5F);
      }
      same(withStreams(d.cfb, { WordDocument: wd }), `書き込んだもの ${t} ${d.name}`);
    }
  }, 1800000);
});
