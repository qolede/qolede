// 【追加 0.9835】Word 97-2003・6.0 / 95 の書式を当てる所 (スタイルの継承・文字スタイル・段落と文字の直接の書式・セクション) を
// rust/kernels/src/office/word/fmt.rs (doc_paras・doc_sects) にした。readDoc の結果が、0.9827 の TypeScript (tests/unit/ref/doc-ts.ts に凍結) と
// 同じ (または同じ種類の例外) になるかを、見本 (QD_DOC_SAMPLES = Apache POI の test-data/document など。リポジトリには入れない。
// 無ければ tests/fixtures/poi-old) と、その書式の所 (スタイルの表・文字と段落の FKP・SEPX) を壊したもので比べる。
// 書式は JSON から作るので名前の並びが変わりうる → 名前の順を問わずに比べる。回数は KERNELS_FUZZ (既定 1500、見本が poi-old なら 200)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9835;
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

function pairs(wd: Uint8Array) {
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const w6 = dv.getUint16(2, true) < 0xC1;
  const csw = w6 ? 0 : dv.getUint16(32, true), lw = 34 + csw * 2 + 2, cslw = w6 ? 0 : dv.getUint16(lw - 2, true);
  const fl = w6 ? 0x58 : lw + cslw * 4 + 2;
  return { w6, tblName: w6 ? 'WordDocument' : (dv.getUint16(10, true) & 0x0200 ? '1Table' : '0Table'),
    pair: (i: number) => fl + i * 8 + 8 <= wd.length ? { fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) } : null };
}
/** FKP の頁 (bin table の頁番号 × 512) */
function fkpPages(tbl: Uint8Array, pr: { fc: number; lcb: number } | null, w6: boolean) {
  const out: number[] = [];
  if (!pr || pr.lcb < 4 || pr.fc + pr.lcb > tbl.length) return out;
  const dv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
  const w = w6 ? 2 : 4, n = Math.floor((pr.lcb - 4) / (4 + w));
  for (let i = 0; i < n && i < 64; i++) { const o = pr.fc + (n + 1) * 4 + i * w; out.push((w6 ? dv.getUint16(o, true) : dv.getUint32(o, true)) * 512); }
  return out;
}

describe('Word の書式を当てる所を Rust にした版が凍結した TypeScript と同じ', () => {
  const POI = path.resolve(__dirname, '../fixtures/poi-old');
  const dir = process.env.QD_DOC_SAMPLES || (fs.existsSync(POI) ? POI : '');
  const tries = process.env.QD_DOC_SAMPLES ? N : Math.min(N, 200);
  test.skipIf(!dir)('見本の文書とその書式の所を壊したもの', () => {
    const docs: { name: string; cfb: Cfb }[] = [];
    for (const f of fs.readdirSync(dir!).filter(x => /\.doc$/i.test(x)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      let cfb: Cfb; try { cfb = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); } catch { continue; }
      const wd = cfb.stream('WordDocument');
      if (!wd || wd.length < 0x200 || new DataView(wd.buffer, wd.byteOffset).getUint16(2, true) < 100) continue;
      same(cfb, f);
      if (wd.length <= 4 << 20) docs.push({ name: f, cfb });   // 壊すのは 4 MB までの文書 (大きな文書は比べるのに時間がかかる)
    }
    expect(docs.length).toBeGreaterThan(0);
    for (let t = 0; t < tries; t++) {
      const d = docs[rnd(docs.length)];
      const wd0 = d.cfb.stream('WordDocument')!;
      const P = pairs(wd0);
      const tbl0 = d.cfb.stream(P.tblName);
      if (!tbl0) continue;
      const wd = wd0.slice(), tbl = P.w6 ? wd : tbl0.slice();
      const how = rnd(4);
      if (how === 0) {   // スタイルの表
        const pr = P.pair(1);
        if (pr && pr.lcb) for (let k = 1 + rnd(8); k > 0; k--) { const o = pr.fc + rnd(pr.lcb); if (o < tbl.length) tbl[o] = rnd(3) ? rnd(256) : [0, 0xFF, 0x80, 0x81][rnd(4)]; }
      } else if (how <= 2) {   // 文字 (12)・段落 (13) の FKP の頁の中
        const pages = fkpPages(tbl, P.pair(how === 1 ? 12 : 13), P.w6).filter(p => p + 512 <= wd.length);
        if (pages.length) for (let k = 1 + rnd(6); k > 0; k--) { const pg = pages[rnd(pages.length)]; wd[pg + rnd(511)] = rnd(3) ? rnd(256) : [0, 0xFF, 0x80, 0x81][rnd(4)]; }
      } else {   // SEPX (セクションの表が指す所)
        const pr = P.pair(6);
        if (pr && pr.lcb >= 16 && pr.fc + pr.lcb <= tbl.length) {
          const dv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength), n = Math.floor((pr.lcb - 4) / 16);
          const fc = dv.getUint32(pr.fc + (n + 1) * 4 + rnd(Math.max(1, n)) * 12 + 2, true);
          if (fc < wd.length) for (let k = 1 + rnd(5); k > 0; k--) { const o = fc + rnd(64); if (o < wd.length) wd[o] = rnd(256); }
        }
      }
      const map: Record<string, Uint8Array> = P.w6 ? { WordDocument: wd } : { WordDocument: wd, [P.tblName]: tbl };
      same(withStreams(d.cfb, map), `壊したもの ${t} ${d.name} (${how})`);
    }
  }, 1800000);
});
