// 【追加 0.9832】Word 97-2003・6.0 / 95 の文字位置の表 (セクション・脚注・ヘッダー・コメント) を rust/kernels/src/doc_tables.rs (doc_plcs) にした。
// readDoc の結果が、0.9831 までの TypeScript (tests/unit/ref/doc-ts.ts に凍結) と同じ (または同じ種類の例外) になるかを、
// 見本 (QD_DOC_SAMPLES = Apache POI の test-data/document など。リポジトリには入れない) と、その表 (セクション・脚注・ヘッダー・コメントと作者の名前の所と
// FIB の位置) を壊したもので比べる。回数は KERNELS_FUZZ (既定 1500)。QD_DOC_SAMPLES が無ければ tests/fixtures/poi-old の見本
// (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす) で、壊す回数は 200。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9832;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const run = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return '例外: ' + (e as Error).constructor.name; } };
/** 流れを差し替えた CFB (ほかはそのまま) */
const withStreams = (cfb: Cfb, map: Record<string, Uint8Array>): Cfb => {
  const o = Object.create(cfb) as Cfb;
  o.stream = (n: string) => map[n] ?? cfb.stream(n);
  return o;
};
const same = (cfb: Cfb, what: string) => expect(run(() => readDoc(cfb)), what).toBe(run(() => Ref.readDoc(cfb)));

/** FIB の組 (位置・長さ) を読む */
function pairs(wd: Uint8Array) {
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const w6 = dv.getUint16(2, true) < 0xC1;
  const csw = w6 ? 0 : dv.getUint16(32, true), lw = 34 + csw * 2 + 2, cslw = w6 ? 0 : dv.getUint16(lw - 2, true);
  const fl = w6 ? 0x58 : lw + cslw * 4 + 2;
  return { w6, fl, tblName: w6 ? 'WordDocument' : (dv.getUint16(10, true) & 0x0200 ? '1Table' : '0Table'),
    pair: (i: number) => fl + i * 8 + 8 <= wd.length ? { fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) } : null };
}

describe('Word の文字位置の表を Rust で読む版が凍結した TypeScript と同じ', () => {
  const POI = path.resolve(__dirname, '../fixtures/poi-old');
  const dir = process.env.QD_DOC_SAMPLES || (fs.existsSync(POI) ? POI : '');
  const tries = process.env.QD_DOC_SAMPLES ? N : Math.min(N, 200);
  test.skipIf(!dir)('見本の文書とその表を壊したもの', () => {
    const docs: { name: string; cfb: Cfb }[] = [];
    for (const f of fs.readdirSync(dir!).filter(x => /\.doc$/i.test(x)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      let cfb: Cfb; try { cfb = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); } catch { continue; }
      const wd = cfb.stream('WordDocument');
      if (!wd || wd.length < 0x200 || new DataView(wd.buffer, wd.byteOffset).getUint16(2, true) < 100) continue;
      same(cfb, f);
      docs.push({ name: f, cfb });
    }
    expect(docs.length).toBeGreaterThan(0);
    let lists = 0;
    for (let t = 0; t < tries; t++) {
      const d = docs[rnd(docs.length)];
      const wd0 = d.cfb.stream('WordDocument')!;
      const P = pairs(wd0);
      const tbl0 = d.cfb.stream(P.tblName);
      if (!tbl0) continue;
      const wd = wd0.slice(), tbl = P.w6 ? wd : tbl0.slice();
      const which = [6, 3, 11, 4, 5, 36][rnd(6)];
      const pr = P.pair(which);
      if (which === 4 && pr && pr.lcb) lists++;
      // 表の中を数か所変える
      if (pr && pr.lcb) for (let k = 1 + rnd(6); k > 0; k--) { const o = pr.fc + rnd(Math.min(pr.lcb + 600, 0x10000)); if (o < tbl.length) tbl[o] = rnd(4) ? rnd(256) : 0; }
      // ときどき FIB の位置・長さを変える
      if (!rnd(5)) { const o = P.fl + which * 8 + rnd(8); if (o < wd.length) wd[o] = rnd(256); }
      // ときどき表を短くする
      const tblCut = !rnd(8) ? tbl.subarray(0, rnd(tbl.length)) : tbl;
      const map: Record<string, Uint8Array> = P.w6 ? { WordDocument: tblCut === tbl ? wd : tblCut } : { WordDocument: wd, [P.tblName]: tblCut };
      same(withStreams(d.cfb, map), `壊したもの ${t} ${d.name} (${which})`);
    }
    console.log(`見本 ${docs.length} 個、コメントの表を壊した回 ${lists}`);
  }, 1200000);
});
