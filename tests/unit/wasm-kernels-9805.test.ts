// 【追加 0.9805】MPEG の見分け (mpeg-kind.ts → rust/kernels の mpeg_kind.rs) と MPEG-2 の 1 コマの画素の写し (mpeg2.ts の onFrame → rust/mpeg2 の v_i420) が、
// 0.9804 までの TypeScript (tests/unit/ref/mpeg-kind-ts.ts・mpeg2-frame-ts.ts に凍結) と同じ結果かを比べる。
// 見本は乱数で作る (系列の見出しと拡張・量子化の表・切れた頭、TS の 188・192 の区切りと PAT・PMT・記述子・壊れた長さ、MPEG-2 の包み、ゴミ)。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import * as New from '../../src/app/formats/media/mpeg-kind';
import * as Ref from './ref/mpeg-kind-ts';
import { frameI420, type SeqPlanes } from './ref/mpeg2-frame-ts';
import { unpackGzipBase64 } from '../../src/common/base64';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9805) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));

// ---- MPEG の頭 ----
function videoHead(): number[] {
  const out: number[] = bytesOf(rnd(4) === 0 ? rnd(400) : rnd(20));
  for (let k = 1 + rnd(3); k > 0; k--) {
    out.push(0, 0, 1, 0xB3, ...bytesOf(8));
    if (rnd(3) === 0) out.push(...bytesOf(64));
    if (rnd(3) === 0) out.push(...bytesOf(64));
    out.push(...bytesOf(rnd(4) === 0 ? rnd(200) : rnd(6)).map(v => v === 1 ? 2 : v));
    const r = rnd(5);
    if (r === 0) out.push(0, 0, 1, 0xB5, (1 << 4) | rnd(16));
    else if (r === 1) out.push(0, 0, 1, 0xB5, rnd(256));
    else if (r === 2) out.push(0, 0, 1, 0xB8);
    else if (r === 3) out.push(0, 0, 1, rnd(256), rnd(256));
    out.push(...bytesOf(rnd(30)));
  }
  return out.slice(0, rnd(6) === 0 ? rnd(out.length + 1) : out.length);
}
let clean = false;   // 壊さない TS (番組の表まで読める見本を増やす)
function tsPacket(pid: number, pusi: boolean, body: number[], size: number): number[] {
  const afc = clean ? pick([1, 1, 3]) : pick([1, 1, 1, 3, 2, 0]);
  const p: number[] = [];
  if (size === 192) p.push(...bytesOf(4));
  p.push(!clean && rnd(12) === 0 ? rnd(256) : 0x47, (pusi ? 0x40 : 0) | ((pid >> 8) & 0x1F) | (rnd(8) === 0 ? 0x80 : 0), pid & 0xFF, (afc << 4) | rnd(16));
  if (afc === 3) { const al = !clean && rnd(4) === 0 ? rnd(256) : rnd(8); p.push(al, ...bytesOf(Math.min(al, 183))); }
  p.push(...body);
  while (p.length < size) p.push(0xFF);
  return p.slice(0, size);
}
function pat(pmt: number): number[] {
  const progs: number[] = [];
  for (let k = rnd(4); k > 0; k--) progs.push(0, 0, 0xE0 | rnd(32), rnd(256));
  progs.push(rnd(3) ? 0 : rnd(256), 1 + rnd(255), 0xE0 | ((pmt >> 8) & 0x1F), pmt & 0xFF);
  const len = rnd(10) === 0 ? rnd(4096) : 5 + progs.length + 4;
  return [rnd(4) === 0 ? rnd(4) : 0, 0x00, 0xB0 | ((len >> 8) & 0x0F), len & 0xFF, 0, 1, 0xC1, 0, 0, ...progs, ...bytesOf(4)];
}
function pmtBody(): number[] {
  const es: number[] = [];
  for (let k = rnd(5); k > 0; k--) {
    const type = pick([0x01, 0x02, 0x1B, 0x24, 0x10, 0xEA, 0x03, 0x04, 0x81, 0x06, 0x0F, rnd(256)]);
    const desc: number[] = [];
    for (let d = rnd(3); d > 0; d--) { const t = pick([0x6A, 0x0A, rnd(256)]); const l = rnd(6); desc.push(t, l, ...bytesOf(l)); }
    const el = rnd(10) === 0 ? rnd(4096) : desc.length;
    es.push(type, 0xE0 | rnd(32), rnd(256), 0xF0 | ((el >> 8) & 0x0F), el & 0xFF, ...desc);
  }
  const pil = rnd(5) === 0 ? rnd(8) : 0;
  const len = rnd(10) === 0 ? rnd(4096) : 9 + pil + es.length + 4;
  return [rnd(4) === 0 ? rnd(4) : 0, rnd(10) === 0 ? rnd(256) : 0x02, 0xB0 | ((len >> 8) & 0x0F), len & 0xFF, 0, 1, 0xC1, 0, 0, 0xE1, 0, 0xF0 | (pil >> 8), pil & 0xFF, ...bytesOf(pil), ...es, ...bytesOf(4)];
}
function tsHead(): number[] {
  const size = pick([188, 192]);
  const pmt = rnd(3) === 0 ? rnd(8192) : 0x100 + rnd(16);
  const out: number[] = [];
  clean = rnd(2) === 0;
  if (clean) out.push(...tsPacket(0, true, pat(pmt), size), ...tsPacket(pmt, true, pmtBody(), size));
  for (let k = 2 + rnd(12); k > 0; k--) {
    const r = rnd(5);
    if (r === 0) out.push(...tsPacket(0, rnd(5) > 0, pat(pmt), size));
    else if (r === 1) out.push(...tsPacket(pmt, rnd(5) > 0, pmtBody(), size));
    else out.push(...tsPacket(rnd(8192), rnd(2) === 0, bytesOf(184), size));
  }
  return out.slice(0, rnd(5) === 0 ? rnd(out.length + 1) : out.length);
}
function psHead(): number[] {
  const out: number[] = bytesOf(rnd(4) === 0 ? rnd(600) : rnd(30));
  for (let k = 1 + rnd(3); k > 0; k--) {
    out.push(0, 0, 1, 0xBA, rnd(2) ? 0x44 | rnd(4) : rnd(256), ...bytesOf(8));
    const st = rnd(4) === 0 ? rnd(256) : 0xF8 | rnd(8);
    out.push(st, ...bytesOf(st & 7));
    if (rnd(3)) out.push(0, 0, 1, pick([0xBA, 0xBB, 0xE0, 0xC0, 0xBD, rnd(256)]));
    out.push(...bytesOf(rnd(40)));
  }
  return out.slice(0, rnd(6) === 0 ? rnd(out.length + 1) : out.length);
}
function sample(): Uint8Array {
  const r = rnd(5);
  const a = r === 0 ? videoHead() : r === 1 ? tsHead() : r === 2 ? psHead() : r === 3 ? [...psHead(), ...videoHead()] : bytesOf(rnd(600));
  if (rnd(4) === 0) for (let k = rnd(6); k > 0 && a.length; k--) a[rnd(a.length)] = rnd(256);
  return new Uint8Array(a);
}

describe('MPEG の見分け (mpeg_kind.rs) が 0.9804 の TypeScript と同じ', () => {
  test('乱した頭', () => {
    let kinds = 0, ts = 0, probe = 0, ps = 0;
    for (let i = 0; i < N; i++) {
      const h = sample();
      const k = New.mpegVideoKind(h);
      expect(k, 'kind ' + i).toBe(Ref.mpegVideoKind(h));
      if (k) kinds++;
      const s = New.tsPacketSize(h);
      expect(s, 'size ' + i).toBe(Ref.tsPacketSize(h));
      if (s) ts++;
      const p = New.tsProbe(h);
      expect(p, 'probe ' + i).toEqual(Ref.tsProbe(h));
      if (p) probe++;
      expect(New.tsIsMpegVideo(p)).toBe(Ref.tsIsMpegVideo(p));
      for (const lim of [h.length, rnd(h.length + 50), rnd(1000) + 0.5, NaN, -5, Infinity]) {
        const q = New.mpegPsStart(h, lim);
        expect(q, 'psStart ' + i + ' ' + lim).toBe(Ref.mpegPsStart(h, lim));
        if (q >= 0) ps++;
      }
    }
    console.log('種類が分かった ' + kinds + '・TS ' + ts + '・番組の表 ' + probe + '・切れた PS ' + ps);
    expect(kinds).toBeGreaterThan(N / 10);
    expect(probe).toBeGreaterThan(N / 50);
    expect(ps).toBeGreaterThan(N / 20);
  });
  test('空・短い入力', () => {
    for (let n = 0; n < 30; n++) {
      const h = new Uint8Array(n).fill(0x47);
      expect(New.mpegVideoKind(h)).toBe(Ref.mpegVideoKind(h));
      expect(New.tsPacketSize(h)).toBe(Ref.tsPacketSize(h));
      expect(New.tsProbe(h)).toEqual(Ref.tsProbe(h));
      expect(New.mpegPsStart(h, n)).toBe(Ref.mpegPsStart(h, n));
    }
  });
});

// ---- MPEG-2 の 1 コマ ----
interface M2 { memory: WebAssembly.Memory; alloc(n: number): number; v_i420(...a: number[]): void }
async function mpeg2(): Promise<M2> {
  const txt = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/mpeg2/mpeg2.wasm.br.b64.txt'), 'utf8');
  const bytes = await unpackGzipBase64(txt.replace(/\s+/g, ''));
  return (await WebAssembly.instantiate(bytes)).instance.exports as unknown as M2;
}

describe('MPEG-2 の 1 コマの写し (rust/mpeg2 の v_i420) が 0.9804 の TypeScript と同じ', () => {
  test('乱した大きさ・形', async () => {
    const m = await mpeg2();
    const OUT = 1 << 20;
    const out = m.alloc(OUT) >>> 0;
    const base = m.memory.grow(64) * 65536;   // 増やした所 (4 MB) に面を置く。割り当てには使われない
    const end = m.memory.buffer.byteLength;
    let n = 0, edge = 0;
    for (let i = 0; i < N / 3; i++) {
      const fmt = pick([420, 420, 422, 444, 0]);
      const stride = rnd(8) === 0 ? pick([0, 1, rnd(64)]) : 16 * (1 + rnd(30));
      const codedH = rnd(10) === 0 ? pick([0, 1, rnd(40)]) : 16 * (1 + rnd(24));
      const cw = fmt === 444 ? stride : fmt === 0 ? rnd(400) : stride >> 1, ch = fmt === 420 ? codedH >> 1 : fmt === 0 ? rnd(400) : codedH;
      const sh = rnd(10) === 0 ? pick([0, 1, rnd(5)]) : Math.max(0, codedH - rnd(16));
      const sw = Math.max(0, stride - rnd(16));
      const evenW = rnd(10) === 0 ? rnd(400) & ~1 : sw & ~1, evenH = rnd(10) === 0 ? rnd(400) & ~1 : sh & ~1;
      const w = Math.min(evenW, sw & ~1), h = Math.min(evenH, sh & ~1);
      const imgLen = evenW * evenH * 3 / 2;
      if (imgLen > OUT) continue;
      const ySize = stride * codedH, cSize = cw * ch;
      // 面はふつう増やした所の中。ときどきメモリーの終わり近くに置いて外を読ませる
      const nearEnd = rnd(8) === 0;
      const Y = nearEnd ? end - rnd(ySize + 1) : base + rnd(1000);
      const Cb = nearEnd ? end - rnd(cSize + 1) : base + 1000 + ySize + rnd(100);
      const Cr = nearEnd ? end - rnd(cSize + 1) : base + 1200 + ySize + cSize + rnd(100);
      if (nearEnd) edge++;
      const mem = new Uint8Array(m.memory.buffer);
      for (const [s0, len] of [[Y, ySize + stride], [Cb, cSize + cw], [Cr, cSize + cw]]) for (let p = Math.max(base, s0 - stride); p < Math.min(end, s0 + len); p++) mem[p] = rnd(256);
      const pre = new Uint8Array(imgLen).map(() => rnd(256));   // 前のコマの値 (写さない所に残る)
      const sq: SeqPlanes = { h: sh, stride, cw, ch, codedH };
      const inter = rnd(2) === 0;
      const ref = pre.slice();
      frameI420(mem, Y, Cb, Cr, sq, w, h, inter, ref);
      mem.set(pre, out);
      m.v_i420(Y, Cb, Cr, stride, sh, cw, ch, codedH, w, h, inter ? 1 : 0, out, imgLen);
      const got = new Uint8Array(m.memory.buffer, out, imgLen);
      expect(Buffer.compare(Buffer.from(got), Buffer.from(ref)), 'frame ' + i + ' ' + JSON.stringify({ fmt, stride, codedH, cw, ch, sh, w, h, inter, nearEnd })).toBe(0);
      n++;
    }
    console.log('コマ ' + n + ' (メモリーの終わり近く ' + edge + ')');
    expect(n).toBeGreaterThan(N / 6);
  });
});
