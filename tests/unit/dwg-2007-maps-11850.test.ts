// 【追加 0.11332】DWG R2007 のファイルの頭の値・ページの表・区画の表の読みを rust/kernels の dwg_maps.rs に移した答え合わせ。凍結した前の
//   TypeScript (tests/unit/ref/dwg-2007-maps-ts.ts の readFileHeader) と、乱数の頭・ページの表・区画の表で、ページの表・区画を組み立てる呼び出しの
//   並び・投げる誤りが同じか比べる (RS の並べ替え・ページの読み・区画の組み立ては差し替えて記録だけ)。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { FormatError } from '../../src/common/errors';
import { readFileHeaderTs } from './ref/dwg-2007-maps-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11850) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const W64 = (o: number[], v: bigint) => { for (let i = 0n; i < 8n; i++) o.push(Number((BigInt.asUintN(64, v) >> (8n * i)) & 255n)); };
const BIG = [0n, 1n, -1n, 2n, 7n, 0x100n, (1n << 53n) + 1n, (1n << 62n), -(1n << 63n), (1n << 63n) - 1n];
const NAMES = ['AcDb:AcDbObjects', 'AcDb:Handles', 'AcDb:Header', 'AcDb:Classes', 'AcDb:SummaryInfo', 'AcDb:AppInfo', 'AcDb:Preview', '', 'AcDb:\0Header', 'AcDb:Hé'];
const u16 = (s: string) => { const o: number[] = []; for (const c of s) { const x = c.charCodeAt(0); o.push(x & 255, x >> 8); } return o; };

function header(ids: bigint[]) {
  const fh: number[] = new Array(272).fill(0);
  const put = (at: number, v: bigint) => { const b: number[] = []; W64(b, v); b.forEach((x, i) => { fh[at + i] = x; }); };
  put(56, rnd() % 6 === 0 ? pick(BIG) : BigInt(rnd() % 0x400));
  for (const at of [80, 88, 24, 176, 200, 216]) put(at, rnd() % 6 === 0 ? pick(BIG) : BigInt(rnd() % 0x300));
  put(192, rnd() % 12 === 0 ? pick(BIG) : pick(ids));
  const rs = new Uint8Array(717);
  rs.set(fh.slice(0, rnd() % 12 === 0 ? 200 : 272), 32);   // 頭の値の 8 つ目が足りないことも (圧縮の長さ 0 なら 272 バイト分を切り出す)
  return { rs, short: false };
}
function pageMap() {
  const o: number[] = [];
  const n = rnd() % 8;
  for (let i = 0; i < n; i++) { W64(o, rnd() % 6 === 0 ? pick(BIG) : BigInt(0x40 + rnd() % 0x200)); W64(o, rnd() % 10 === 0 ? pick(BIG) : BigInt(1 + rnd() % 6)); }
  if (rnd() % 5 === 0) o.length = Math.max(0, o.length - 1 - rnd() % 12);
  return Uint8Array.from(o);
}
function secMap() {
  const o: number[] = [];
  let lastName = -1;
  const n = rnd() % 6;
  for (let i = 0; i < n; i++) {
    const name = u16(pick(NAMES)).concat(rnd() % 8 === 0 ? [0x41] : []);
    const pc = rnd() % 10 === 0 ? pick(BIG) : BigInt(rnd() % 4);
    const head: bigint[] = [BigInt(rnd() % 0x400), 0n, rnd() % 6 === 0 ? 1n : pick([0n, 2n, 1n << 60n]), 0n, BigInt(rnd() % 10 === 0 ? 2000 : name.length), 0n, pick([1n, 4n, 0n]), pc];
    if (rnd() % 12 === 0) head[4] = -1n;
    for (const v of head) W64(o, v);
    lastName = o.length;
    o.push(...name);
    for (let k = 0; k < Math.min(Number(pc > 6n ? 6n : pc < 0n ? 0n : pc), 6); k++) for (const v of [BigInt((rnd() % 4) * 0x40), 0n, BigInt(1 + rnd() % 8), BigInt(rnd() % 0x80), BigInt(rnd() % 0x60), 0n, 0n]) W64(o, rnd() % 15 === 0 ? pick(BIG) : v);
  }
  if (rnd() % 8 === 0) {   // 名前の長さの上限の前後 (1024 バイトまでは読む)
    const nl = pick([1022, 1024, 1026]);
    for (const v of [0x10n, 0n, 0n, 0n, BigInt(nl), 0n, 1n, 0n]) W64(o, v);
    for (let k = 0; k < nl; k++) o.push(k & 1 ? 0 : 0x41 + (k >> 1) % 26);
  }
  if (rnd() % 10 === 0) {   // 表がちょうど区画の見出し (64 バイト) で終わり、ページは表の外
    for (const v of [0x10n, 0n, 0n, 0n, 0n, 0n, 1n, 1n]) W64(o, v);
    return Uint8Array.from([...o, ...new Array(64).fill(1)]).subarray(0, o.length);
  }
  if (rnd() % 6 === 0 && lastName >= 0) {   // 最後の名前の途中で表が終わり、名前の残りは置き場の中にある
    const all = Uint8Array.from(o);
    return all.subarray(0, lastName + rnd() % 8);
  }
  if (rnd() % 4 === 0) o.length = Math.max(0, o.length - rnd() % 80);
  const tail = rnd() % 3 === 0 ? Array.from({ length: rnd() % 60 }, () => rnd() & 255) : [];
  const buf = Uint8Array.from([...o, ...tail]);
  return buf.subarray(0, o.length);   // 名前は表の外 (置き場の中) にはみ出すことがある
}

function run(hdr: Uint8Array, pm: Uint8Array, sm: Uint8Array, fileLen: number, old: boolean) {
  // 【変更 0.11411】戻した頭 (hdr) が RS(3, 239) の並べ替えで出てくるようにファイルの 0x80 から置く (0.11401 までは Dwg2007Parser.decodeRs を差し替えた)
  const buf = new Uint8Array(fileLen);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 239; j++) { const at = 0x80 + i + j * 3; if (at < 0x80 + 0x3D8 && at < fileLen) buf[at] = hdr[i * 239 + j]; }
  const p = new Dwg2007Parser(buf.buffer);
  const log: unknown[] = [];
  let sys = 0;
  (p as any).readSystemPage = (c: unknown, u: unknown, r: unknown, off: unknown) => { log.push(['sys', Number(c), Number(u), Number(r), Number(off)]); return sys++ ? sm : pm; };
  (p as any).readDataSection = (pages: { pId: number }[], size: number, raw = false) => {
    log.push(['data', JSON.stringify(pages), size, raw]);
    if (pages.some(q => q.pId === 5)) throw new FormatError('壊れたページ');
    return new Uint8Array([pages.length]);
  };
  (p as any).readClasses = (d: unknown) => { log.push(['classes', d]); };
  (p as any).scanObjectTypes = () => { log.push(['scan']); };
  let out: string;
  try { (old ? readFileHeaderTs : p.readFileHeader).call(p); out = 'ok'; } catch (e) { out = (e as Error).constructor.name + ':' + (e as Error).message; }
  return { out, log, pages: [...p.pagesMap].map(([k, v]) => [k, v.off, Number(v.s)]), info: p.infoSections, obj: p.objectsData, objMap: [...p.objectMap] };
}

describe('DWG R2007 の表 (0.11332)', () => {
  beforeAll(useBrowserTextDecoder);
  afterAll(restoreTextDecoder);
  test('前の TypeScript と同じ', () => {
    let built = 0, errs = 0;
    const spies = [vi.spyOn(DwgHelpers, 'readHeaderVars').mockImplementation(() => ({}) as any), vi.spyOn(DwgHelpers, 'parseHandlesSection').mockImplementation(((d: Uint8Array, m: Map<bigint, number>) => { m.set(BigInt(d[0]), 1); }) as any)];
    try {
      for (let i = 0; i < N; i++) {
        const ids = [1n, 2n, 3n, 4n, 5n, 6n];
        const { rs } = header(ids);
        const pm = pageMap(), sm = secMap(), fl = pick([0x480, 0x2000, 0x10000, 0x10000]);
        const a = run(rs, pm, sm, fl, true), b = run(rs, pm, sm, fl, false);
        expect(b, String(i)).toEqual(a);
        if (a.log.some(x => (x as unknown[])[0] === 'data')) built++;
        if (a.out !== 'ok') errs++;
      }
    } finally { for (const s of spies) s.mockRestore(); }
    expect(built).toBeGreaterThan(N / 15);
    expect(errs).toBeGreaterThan(N / 10);
  });
});
