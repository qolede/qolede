// 【追加 0.9081】OLE 複合文書 (CFB) のセクタの鎖をたどる所を rust/kernels/src/cfb.rs にした src/office-core/cfb.ts が、
// 0.9080 までの TypeScript の版 (tests/unit/ref/cfb-ts.ts に凍結) と同じ結果を返すかを比べる。
// 作った複合文書 (セクタの大きさ 512・4096、続いた並び・散らした並び、ミニストリーム、入れ子の置き場所) と、それを壊したもの
// (FAT・目次のバイトを変える、輪を作る、途中で切る) で、例外の文・根の名前・入れ子の名前・全部の流れの中身・切れた流れの名前を比べる。
// 回数は KERNELS_FUZZ (既定 1500)。見本 (QD_OSAMP のフォルダの .doc・.xls・.ppt。リポジトリには入れない) があれば、それも比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/cfb';
import * as Ref from './ref/cfb-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array | null) => b ? crypto.createHash('sha256').update(b).digest('hex').slice(0, 16) + ':' + b.length : null;
let seed = 9081;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };

interface Node { name: string; type: 1 | 2; data?: Uint8Array; kids?: Node[] }
// 複合文書を作る。セクタの並びは scatter のとき散らす (鎖が続かない)
function build(shift: number, tree: Node[], scatter: boolean): Uint8Array {
  const ss = 1 << shift, ms = 64, per = ss / 4;
  // 目次の並び (根が 0)。置き場所の子は right でつなぐ
  const ents: { name: string; type: number; left: number; right: number; child: number; start: number; size: number; data?: Uint8Array }[] = [];
  ents.push({ name: 'Root Entry', type: 5, left: -1, right: -1, child: -1, start: -2, size: 0 });
  const addKids = (kids: Node[]): number => {
    let first = -1, prev = -1;
    for (const k of kids) {
      const i = ents.length;
      ents.push({ name: k.name, type: k.type, left: -1, right: -1, child: -1, start: -2, size: k.data ? k.data.length : 0, data: k.data });
      if (prev >= 0) ents[prev].right = i; else first = i;
      prev = i;
      if (k.type === 1 && k.kids) ents[i].child = addKids(k.kids);
    }
    return first;
  };
  ents[0].child = addKids(tree);
  // 小さな流れはミニストリームへ
  const miniParts: number[] = [];   // ミニ FAT
  const miniBytes: number[] = [];
  for (const e of ents) if (e.type === 2 && e.size < 4096 && e.size > 0) {
    const n = Math.ceil(e.size / ms), s0 = miniParts.length;
    for (let i = 0; i < n; i++) miniParts.push(i + 1 < n ? s0 + i + 1 : 0xFFFFFFFE);
    e.start = s0;
    const pad = new Uint8Array(n * ms); pad.set(e.data!); miniBytes.push(...pad);
  } else if (e.type === 2 && e.size === 0) e.start = 0xFFFFFFFE;
  // 大きな鎖を並べる: 目次・ミニ FAT・ミニストリーム・大きな流れ
  const chains: { bytes: Uint8Array; set: (s: number) => void }[] = [];
  const dirBytes = new Uint8Array(Math.ceil(ents.length / (ss / 128)) * ss);
  let dirStart = 0, miniFatStart = 0xFFFFFFFE;
  chains.push({ bytes: dirBytes, set: s => { dirStart = s; } });
  if (miniParts.length) {
    const mf = new Uint8Array(Math.ceil(miniParts.length * 4 / ss) * ss).fill(0xFF);
    new DataView(mf.buffer).setUint32(0, 0, true);
    miniParts.forEach((v, i) => new DataView(mf.buffer).setUint32(i * 4, v, true));
    chains.push({ bytes: mf, set: s => { miniFatStart = s; } });
    const root = Uint8Array.from(miniBytes);
    ents[0].size = root.length;
    chains.push({ bytes: root, set: s => { ents[0].start = s; } });
  }
  for (const e of ents) if (e.type === 2 && e.size >= 4096) chains.push({ bytes: e.data!, set: s => { e.start = s; } });
  const need = chains.map(c => Math.max(1, Math.ceil(c.bytes.length / ss)));
  const dataSecs = need.reduce((a, b) => a + b, 0);
  let nFat = 1;
  while (nFat * per < dataSecs + nFat) nFat++;
  if (nFat > 109) throw new Error('大きすぎる');
  const total = dataSecs + nFat;
  // セクタの番号の割り当て (FAT は頭)
  const free: number[] = [];
  for (let i = nFat; i < total; i++) free.push(i);
  if (scatter) for (let i = free.length - 1; i > 0; i--) { const j = rnd(i + 1); [free[i], free[j]] = [free[j], free[i]]; }
  const fat = new Uint32Array(nFat * per).fill(0xFFFFFFFF);
  for (let i = 0; i < nFat; i++) fat[i] = 0xFFFFFFFD;
  const file = new Uint8Array((total + 1) * ss);
  let q = 0;
  chains.forEach((c, ci) => {
    const secs = free.slice(q, q + need[ci]); q += need[ci];
    for (let i = 0; i < secs.length; i++) {
      fat[secs[i]] = i + 1 < secs.length ? secs[i + 1] : 0xFFFFFFFE;
      file.set(c.bytes.subarray(i * ss, (i + 1) * ss), (secs[i] + 1) * ss);
    }
    c.set(secs[0]);
  });
  // 目次を書く (dirBytes はもう置いたので、置いた所に直接書く)
  const dv = new DataView(file.buffer);
  const dirSecs: number[] = [];
  for (let s = dirStart; s < 0xFFFFFFFA; s = fat[s]) dirSecs.push(s);
  ents.forEach((e, i) => {
    const o = (dirSecs[Math.floor(i * 128 / ss)] + 1) * ss + (i * 128) % ss;
    const nm = e.name.slice(0, 31);
    for (let k = 0; k < nm.length; k++) dv.setUint16(o + k * 2, nm.charCodeAt(k), true);
    dv.setUint16(o + 64, (nm.length + 1) * 2, true);
    file[o + 66] = e.type;
    dv.setUint32(o + 68, e.left >>> 0, true); dv.setUint32(o + 72, e.right >>> 0, true); dv.setUint32(o + 76, e.child >>> 0, true);
    dv.setUint32(o + 116, e.start >>> 0, true); dv.setUint32(o + 120, e.size, true);
  });
  // 見出し
  [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((v, i) => { file[i] = v; });
  dv.setUint16(26, shift === 12 ? 4 : 3, true); dv.setUint16(28, 0xFFFE, true);
  dv.setUint16(30, shift, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, nFat, true); dv.setUint32(48, dirStart, true); dv.setUint32(56, 4096, true);
  dv.setUint32(60, miniFatStart, true); dv.setUint32(64, miniParts.length ? Math.ceil(miniParts.length * 4 / ss) : 0, true);
  dv.setUint32(68, 0xFFFFFFFE, true);
  for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i < nFat ? i : 0xFFFFFFFF, true);
  for (let i = 0; i < nFat; i++) for (let k = 0; k < per; k++) dv.setUint32((i + 1) * ss + k * 4, fat[i * per + k], true);
  // 4096 バイトのセクタでは見出しのセクタも 4096 バイト (残りは 0)
  return file;
}
function randTree(depth = 0): Node[] {
  const out: Node[] = [];
  const n = 1 + rnd(depth ? 3 : 6);
  for (let i = 0; i < n; i++) {
    const name = ['WordDocument', '1Table', 'Data', 'Workbook', '\u0005SummaryInformation', 'Contents', 'EmbedItems', 'x' + rnd(1000)][rnd(8)] + (rnd(3) ? '' : String(i));
    if (depth < 2 && rnd(4) === 0) out.push({ name, type: 1, kids: randTree(depth + 1) });
    else {
      const sz = [0, 1 + rnd(200), 64 + rnd(4000), 4096 + rnd(20000), 4095][rnd(5)];
      out.push({ name, type: 2, data: randBytes(sz) });
    }
  }
  return out;
}
// 読めたものの観察: 根の名前・入れ子の名前・全部の流れの中身・切れた流れの名前
function observe(read: (b: ArrayBuffer) => Cfb, bytes: Uint8Array): unknown {
  let c: Cfb;
  try { c = read(bytes.slice().buffer); } catch (e) { return { error: String((e as Error).message) }; }
  const out: unknown[] = [];
  try {
    const names = c.names();
    out.push(names);
    for (const n of names) out.push([n, c.has(n), sha(c.stream(n))]);
    const walk = (path: string[], depth: number) => {
      if (depth > 3) return;
      const kids = c.sub(...path);
      out.push([path.join('/'), kids]);
      for (const k of kids) { out.push([path.concat(k).join('/'), sha(c.at(...path, k))]); walk(path.concat(k), depth + 1); }
    };
    walk([], 0);
    out.push(['short', c.short?.()]);
  } catch (e) { out.push({ error: String((e as Error).message) }); }
  return out;
}
const same = (bytes: Uint8Array, label: string) => expect(observe(readCfb, bytes), label).toEqual(observe(Ref.readCfb as (b: ArrayBuffer) => Cfb, bytes));

describe('kernels の cfb_chain', () => {
  test(`作った複合文書 ${N} 回 (壊したものも)`, () => {
    for (let i = 0; i < N; i++) {
      let f: Uint8Array;
      try { f = build(rnd(4) ? 9 : 12, randTree(), !!rnd(2)); } catch { continue; }
      const r = rnd(8);
      if (r === 1) f = f.subarray(0, rnd(f.length + 1));   // 途中で切る
      else if (r === 2) for (let k = 1 + rnd(6); k > 0; k--) f[512 + rnd(f.length - 512)] = rnd(256);   // 中のバイトを変える
      else if (r === 3) {   // FAT の 1 つを自分・前・でたらめに向ける (輪・表の外)
        const ss = 1 << new DataView(f.buffer, f.byteOffset).getUint16(30, true);
        const k = rnd(ss / 4), dv = new DataView(f.buffer, f.byteOffset);
        dv.setUint32(ss + k * 4, [k, Math.max(0, k - 1), rnd(0xFFFFFFFF), 0xFFFFFFF0 + rnd(16), rnd(64)][rnd(5)] >>> 0, true);
      } else if (r === 4) for (let k = 1 + rnd(4); k > 0; k--) f[rnd(Math.min(f.length, 512))] = rnd(256);   // 見出しを変える
      same(f, 'i=' + i + ' r=' + r);
    }
  });
});

const DIR = process.env.QD_OSAMP || '/tmp/osamp';
const samples = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => /\.(doc|xls|ppt|jtd|jtdc|vsd|mpp)$/i.test(f)).sort() : [];
describe.skipIf(!samples.length)('見本の複合文書 (外のフォルダ)', () => {
  for (const f of samples) test(f, () => {
    const b = new Uint8Array(fs.readFileSync(path.join(DIR, f)));
    same(b, f);
    same(b.subarray(0, Math.floor(b.length * 0.6)), f + ' (6 割で切った)');
  }, 120000);
});
