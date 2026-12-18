// 【追加 0.9381】MPEG のプログラムストリーム・MPEG-TS の分け方 (PsDemuxer)、AC-3・ADTS の区切り (Ac3Framer・AdtsFramer)、DVD の LPCM (lpcmToF32) を
// rust/kernels の demux.rs に移したものが、0.9380 までの TypeScript (tests/unit/ref/mpeg-ps-ts.ts に凍結) と同じものを同じ順に返すかを比べる。
// 見本は乱数で作る (包み・PES の MPEG-1/2・私用ストリーム・PAT/PMT・同期の外れ・切れた区切り・ゴミ・ビットの反転)。渡し方 (区切りの位置) も乱数で、両方に同じに渡す。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import * as New from '../../src/app/formats/media/mpeg-ps';
import * as Ref from './ref/mpeg-ps-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9381) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

// ---- 見本 ----
const pts5 = (v: number, mark: number) => [mark | ((Math.floor(v / 2 ** 30) & 7) << 1) | 1, (v >> 22) & 0xFF, ((v >> 14) & 0xFE) | 1, (v >> 7) & 0xFF, ((v << 1) & 0xFE) | 1];
function pesHeader2(): number[] {
  const r = rnd(4);
  if (r === 0) return [0x81, 0x00, 0];
  if (r === 1) { const v = rnd(2 ** 31) * 4 + rnd(4); return [0x81, 0x80, 5, ...pts5(v, 0x20)]; }
  if (r === 2) { const v = rnd(2 ** 31); return [0x81, 0xC0, 10, ...pts5(v, 0x30), ...pts5(v, 0x10)]; }
  const hl = rnd(20); return [0x80 | rnd(64), rnd(256), hl, ...bytesOf(Math.min(hl, rnd(24)))];
}
function pesHeader1(): number[] {
  const h: number[] = [];
  for (let i = rnd(20) - 10; i > 0; i--) h.push(0xFF);
  if (rnd(3) === 0) h.push(0x40 | rnd(64), rnd(256));
  const r = rnd(4);
  if (r === 0) h.push(...pts5(rnd(2 ** 31), 0x20));
  else if (r === 1) h.push(...pts5(rnd(2 ** 31), 0x30), ...pts5(rnd(2 ** 31), 0x10));
  else if (r === 2) h.push(0x0F);
  else h.push(rnd(256));
  return h;
}
function payload(id: number): number[] {
  const n = rnd(5) === 0 ? rnd(3000) : rnd(300);
  if (id === 0xBD) {
    const sub = pick([0x80, 0x81, 0x87, 0xA0, 0xA1, 0xA7, 0x20, 0x88, rnd(256)]);
    return [sub, ...bytesOf(Math.min(n, rnd(10))), ...bytesOf(n)];
  }
  return bytesOf(n);
}
function pes(): number[] {
  const id = pick([0xE0, 0xE0, 0xE1, 0xEF, 0xC0, 0xC0, 0xC1, 0xDF, 0xBD, 0xBD, 0xBB, 0xBE, 0xBF, 0xBC, rnd(256)]);
  const hdr = rnd(2) ? pesHeader2() : pesHeader1();
  const body = [...hdr, ...payload(id)];
  let len = body.length;
  if (rnd(15) === 0) len = rnd(65536);   // 長さの欄が合わない
  return [0, 0, 1, id, (len >> 8) & 0xFF, len & 0xFF, ...body.slice(0, rnd(10) === 0 ? rnd(body.length + 1) : body.length)];
}
function pack(): number[] {
  if (rnd(2)) return [0, 0, 1, 0xBA, 0x44 | rnd(4), ...bytesOf(8), 0xF8 | rnd(8), ...bytesOf(rnd(8))];
  return [0, 0, 1, 0xBA, 0x21, ...bytesOf(7)];
}
function programStream(): Uint8Array {
  const out: number[] = rnd(4) === 0 ? [] : pack();
  const n = 1 + rnd(40);
  for (let i = 0; i < n; i++) {
    const r = rnd(12);
    if (r === 0) out.push(...pack());
    else if (r === 1) out.push(...bytesOf(rnd(50)));
    else if (r === 2) out.push(0, 0, 1, 0xB9);
    else if (r === 3) out.push(0, 0, 1, rnd(0xBB));
    else out.push(...pes());
  }
  return flip(new Uint8Array(out));
}
// ---- MPEG-TS ----
function tsPacket(pid: number, start: boolean, body: number[], size: 188 | 192): number[] {
  const p = new Array(188).fill(0xFF);
  p[0] = 0x47; p[1] = (rnd(30) === 0 ? 0x80 : 0) | (start ? 0x40 : 0) | ((pid >> 8) & 0x1F); p[2] = pid & 0xFF;
  const afc = pick([1, 1, 1, 3, 3, 2, 0]);
  p[3] = (afc << 4) | rnd(16);
  let k = 4;
  if (afc === 3 || afc === 2) { const al = rnd(5) === 0 ? rnd(256) : rnd(20); p[4] = al; k = 5 + al; }
  for (let i = 0; i < body.length && k + i < 188; i++) p[k + i] = body[i];
  return size === 192 ? [...bytesOf(4), ...p] : p;
}
function pat(pmtPid: number): number[] {
  const sec = [0x00, 0xB0, 13, 0, 1, 0xC1, 0, 0, ...(rnd(3) === 0 ? [0, 0, 0xE0, 0x10] : []), 0, 1, 0xE0 | (pmtPid >> 8), pmtPid & 0xFF, 0, 0, 0, 0];
  sec[2] = rnd(10) === 0 ? rnd(256) : sec.length - 3;
  return [rnd(8) === 0 ? rnd(4) : 0, ...sec];
}
function pmt(v: number, a: number): number[] {
  const es: number[] = [];
  const add = (type: number, pid: number, desc: number[]) => es.push(type, 0xE0 | (pid >> 8), pid & 0xFF, 0xF0, desc.length, ...desc);
  if (rnd(3) === 0) add(pick([0x06, 0x86, 0x15]), 0x300, rnd(2) ? [0x6A, 1, 0] : [0x0A, 4, 0x6A, 0x6A, 0, 0]);
  add(pick([0x01, 0x02, 0x1B, 0x24, 0x10, 0xEA, 0x99]), v, []);
  add(pick([0x03, 0x04, 0x81, 0x06, 0x0F, 0x11]), a, rnd(2) ? [0x6A, 1, 0] : []);
  if (rnd(3) === 0) add(0x0F, 0x400, []);
  const pil = rnd(4) === 0 ? 4 : 0;
  const sec = [0x02, 0xB0, 0, 0, 1, 0xC1, 0, 0, 0xE1, 0x00, 0xF0, pil, ...bytesOf(pil), ...es, 0, 0, 0, 0];
  sec[2] = rnd(10) === 0 ? rnd(256) : sec.length - 3;
  return [0, ...sec];
}
function transportStream(): Uint8Array {
  const size: 188 | 192 = rnd(2) ? 188 : 192;
  const pmtPid = 0x100 + rnd(16), v = 0x1E0 + rnd(4), a = 0x1C0 + rnd(4);
  const out: number[] = [];
  const n = 3 + rnd(60);
  for (let i = 0; i < n; i++) {
    const r = rnd(20);
    if (r === 0 || i === 0) out.push(...tsPacket(0, true, pat(pmtPid), size));
    else if (r === 1 || i === 1) out.push(...tsPacket(pmtPid, true, pmt(v, a), size));
    else if (r === 2) out.push(...bytesOf(rnd(200)));   // 同期の外れ
    else {
      const pid = pick([v, v, a, a, 0x1FFF, rnd(8192)]), start = rnd(3) === 0;
      const body = start ? [0, 0, 1, pick([0xE0, 0xC0, 0xBD]), 0, 0, ...(rnd(2) ? pesHeader2() : pesHeader1()), ...bytesOf(200)] : bytesOf(188);
      if (start && rnd(10) === 0) body[2] = 7;
      out.push(...tsPacket(pid, start, body, size));
    }
  }
  if (rnd(3) === 0) out.splice(out.length - rnd(150));
  return flip(new Uint8Array(out));
}
function flip(b: Uint8Array): Uint8Array {
  if (rnd(3) === 0) for (let k = rnd(4); k > 0 && b.length; k--) b[rnd(b.length)] ^= 1 << rnd(8);
  return b;
}

type Ev = string;
function run(D: typeof New.PsDemuxer | typeof Ref.PsDemuxer, b: Uint8Array, cuts: number[]): { ev: Ev[]; tail: unknown[] } {
  const ev: Ev[] = [];
  const d = new D({
    video(x: Uint8Array, p: number | null) { ev.push('v ' + x.length + ' ' + sha(x) + ' ' + p); },
    audio(k: string, x: Uint8Array, p: number | null, l: unknown) { ev.push('a ' + k + ' ' + x.length + ' ' + sha(x) + ' ' + p + ' ' + JSON.stringify(l)); },
  });
  let at = 0;
  for (const c of cuts) { d.push(b.subarray(at, c)); at = c; }
  d.push(b.subarray(at));
  d.end();
  return { ev, tail: [d.videoId, d.audioId, d.audioKind, d.skipped] };
}
const cutsOf = (n: number) => { const c: number[] = []; for (let k = rnd(6); k > 0; k--) c.push(rnd(n + 1)); return c.sort((x, y) => x - y); };

describe('kernels の demux (MPEG-PS・MPEG-TS の分け方)', () => {
  test(`プログラムストリーム ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const b = programStream(), cuts = cutsOf(b.length);
      const r = run(Ref.PsDemuxer, b, cuts), g = run(New.PsDemuxer, b, cuts);
      expect(g, `i=${i}`).toEqual(r);
    }
  });
  test(`MPEG-TS ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const b = transportStream(), cuts = cutsOf(b.length);
      const r = run(Ref.PsDemuxer, b, cuts), g = run(New.PsDemuxer, b, cuts);
      expect(g, `i=${i}`).toEqual(r);
    }
  });
  test('生の映像 (.m2v) と短すぎる入力', () => {
    for (const b of [new Uint8Array([0, 0, 1, 0xB3, ...bytesOf(1000)]), new Uint8Array(3), new Uint8Array([0, 0, 1]), new Uint8Array(0), new Uint8Array(bytesOf(500))]) {
      expect(run(New.PsDemuxer, b, [])).toEqual(run(Ref.PsDemuxer, b, []));
      expect(run(New.PsDemuxer, b, [1, 2])).toEqual(run(Ref.PsDemuxer, b, [1, 2]));
    }
  });
});

// ---- AC-3・ADTS ----
function ac3Frame(): number[] {
  const fscod = rnd(8) === 0 ? 3 : rnd(3), frm = rnd(10) === 0 ? 38 + rnd(26) : rnd(38);
  const words = fscod === 0 ? 2 * [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640][frm >> 1] : 200;
  const f = [0x0B, 0x77, rnd(256), rnd(256), (fscod << 6) | frm, (rnd(14) << 3) | rnd(8), rnd(256)];
  return [...f, ...bytesOf(Math.min(words * 2, 4000) - 7)];
}
function adtsFrame(): number[] {
  const size = 7 + rnd(400);
  const prot = rnd(4) ? 1 : 0;
  const h = [0xFF, 0xF0 | (rnd(2) << 3) | prot, (rnd(4) << 6) | (rnd(16) << 2) | rnd(2), (rnd(4) << 6) | ((size >> 11) & 3), (size >> 3) & 0xFF, ((size & 7) << 5) | 0x1F, 0xFC | (rnd(6) === 0 ? rnd(4) : 0)];
  return [...h, ...bytesOf(size - 7)];
}
function framed(kind: 0 | 1): Uint8Array {
  const out: number[] = [];
  for (let k = rnd(30); k >= 0; k--) {
    if (rnd(8) === 0) out.push(...bytesOf(rnd(30)));
    out.push(...(kind ? adtsFrame() : ac3Frame()));
  }
  if (rnd(3) === 0) out.push(...bytesOf(rnd(20000)));   // 長いゴミ (8 KB を超える残り)
  return flip(new Uint8Array(out));
}
describe('kernels の audio_frames (AC-3・ADTS の区切り) と lpcm_f32', () => {
  for (const kind of [0, 1] as const) {
    test(`${kind ? 'ADTS' : 'AC-3'} ${N} 個`, () => {
      for (let i = 0; i < N; i++) {
        const b = framed(kind), cuts = cutsOf(b.length);
        const r = kind ? new Ref.AdtsFramer() : new Ref.Ac3Framer(), g = kind ? new New.AdtsFramer() : new New.Ac3Framer();
        let at = 0;
        for (const c of [...cuts, b.length]) {
          const x = b.subarray(at, c); at = c;
          const fr = (r.push(x) as { bytes: Uint8Array }[]).map(f => ({ ...f, bytes: sha(f.bytes) }));
          const fg = (g.push(x) as { bytes: Uint8Array }[]).map(f => ({ ...f, bytes: sha(f.bytes) }));
          expect(fg, `i=${i}`).toEqual(fr);
        }
      }
    });
  }
  test(`LPCM ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const f = { bits: pick([16, 20, 24, 0, 12]), rate: 48000, channels: 1 + rnd(8) };
      const b = new Uint8Array(bytesOf(rnd(400)));
      const r = Ref.lpcmToF32(b, f), g = New.lpcmToF32(b, f);
      expect(g.length, `i=${i}`).toBe(r.length);
      expect(Buffer.from(g.buffer, g.byteOffset, g.byteLength).equals(Buffer.from(r.buffer, r.byteOffset, r.byteLength)), `i=${i}`).toBe(true);
    }
  });
});
