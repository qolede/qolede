// 【追加 0.9382】MPEG の形の見分け (formats/media/mpeg-kind の mpegVideoKind・tsPacketSize・tsProbe・mpegPsStart) と、AVI の一番上のたどり (parseAvi)・
// Motion JPEG のハフマン表 (withHuffman)・PCM の音を rust/kernels に移したものが、0.9381 までの TypeScript (tests/unit/ref/mpeg-kind-ts.ts・avi-ts.ts に凍結) と
// 同じ値を返すかを比べる。見本は乱数で作る。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { mpegPsStart, mpegVideoKind, tsPacketSize, tsProbe } from '../../src/app/formats/media/mpeg-kind';
import { _aviPcmForTest, parseAvi, STD_DHT_FOR_TEST, withHuffman } from '../../src/app/formats/media/avi';
import * as RefK from './ref/mpeg-kind-ts';
import * as RefA from './ref/avi-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9382) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0));
const le32 = (v: number) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24];
const flip = (b: Uint8Array, k: number) => { for (; k > 0; k--) if (b.length) b[rnd(b.length)] ^= 1 << rnd(8); return b; };

/** MPEG の頭: 系列の見出し・拡張・包み・TS の PAT/PMT をでたらめに混ぜる */
function mpegHead(): Uint8Array {
  const out: number[] = [];
  if (rnd(3) === 0) {   // MPEG-TS
    const size = pick([188, 192, 188]);
    const pmt = 0x20 + rnd(0x1000);
    const ordered = rnd(2) === 0;
    for (let n = 1 + rnd(8), q = 0; n > 0; n--, q++) {
      const p: number[] = size === 192 ? bytesOf(4) : [];
      const r = ordered && q < 2 ? q : rnd(4);
      const pid = r === 0 ? 0 : r === 1 ? pmt : rnd(0x2000);
      p.push(0x47, (rnd(5) ? 0x40 : 0) | (pid >> 8), pid & 0xFF, pick([0x10, 0x30, 0x20, 0x10]));
      if ((p[p.length - 1] & 0x30) === 0x30) p.push(rnd(4) ? rnd(10) : rnd(256), ...bytesOf(10));
      p.push(rnd(3) ? 0 : rnd(20));   // pointer_field
      if (pid === 0) p.push(0x00, 0xB0, rnd(4) ? 13 + 4 * rnd(3) : rnd(40), ...bytesOf(5), ...[0, rnd(2), 0xE0 | (pmt >> 8), pmt & 0xFF], ...[0, 1, 0xE0 | (pmt >> 8), pmt & 0xFF]);
      else if (pid === pmt) {
        const es: number[] = [];
        for (let k = rnd(5); k > 0; k--) {
          const desc = rnd(3) ? [] : [pick([0x6A, 0x05, 0x0A]), 2, rnd(256), rnd(256)];
          es.push(pick([0x01, 0x02, 0x1B, 0x03, 0x04, 0x81, 0x06, 0x0F, 0x24, 0x10, 0xEA, 0x90]), 0xE0 | rnd(0x20), rnd(256), 0xF0, desc.length + (rnd(10) === 0 ? rnd(30) : 0), ...desc);
        }
        const len = 13 + es.length + (rnd(8) === 0 ? rnd(200) : 0);
        p.push(0x02, 0xB0 | (len >> 8 & 0x0F), len & 0xFF, ...bytesOf(5), 0xE1, 0x00, 0xF0, rnd(5) ? 0 : rnd(6), ...es);
      }
      while (p.length < size) p.push(rnd(4) ? 0xFF : rnd(256));
      out.push(...p.slice(0, size));
    }
    if (rnd(4) === 0) out.splice(0, 0, ...bytesOf(rnd(5)));
  } else {
    if (rnd(3) === 0) out.push(...bytesOf(rnd(300)));
    for (let n = 1 + rnd(6); n > 0; n--) {
      const r = rnd(5);
      if (r === 0) out.push(0, 0, 1, 0xB3, ...bytesOf(8), ...(rnd(3) ? [] : bytesOf(64)));
      else if (r === 1) out.push(0, 0, 1, 0xB5, rnd(256), ...bytesOf(rnd(10)));
      else if (r === 2) out.push(0, 0, 1, 0xBA, (rnd(3) ? 0x40 : rnd(256)), ...bytesOf(8), rnd(256), ...bytesOf(rnd(8)));
      else if (r === 3) out.push(0, 0, 1, 0xE0 + rnd(0x20), ...bytesOf(rnd(30)));
      else out.push(...bytesOf(rnd(200)));
    }
  }
  const b = new Uint8Array(out);
  flip(b, rnd(3) === 0 ? rnd(4) : 0);
  return rnd(6) === 0 ? b.subarray(0, rnd(b.length + 1)) : b;
}

/** AVI の一番上: hdrl の数と大きさ・RIFF の数・切れた所・壊れた大きさ */
function aviTop(): Uint8Array {
  const strl = () => cc('LIST').concat(le32(4 + 64), cc('strl'), cc('strh'), le32(56), cc(pick(['vids', 'auds'])), cc('MJPG'), bytesOf(12), le32(1), le32(30), bytesOf(28));
  const hdrl = (empty: boolean) => { const body = empty ? [] : strl(); const sz = rnd(30) === 0 ? pick([2 ** 23, 3, 0, 2]) : 4 + body.length; return cc('LIST').concat(le32(sz), cc('hdrl'), body); };
  const riffs: number[] = [];
  for (let r = rnd(6) === 0 ? 2 + rnd(3) : 1; r > 0; r--) {
    const body: number[] = [];
    for (let k = rnd(8); k >= 0; k--) {
      const t = rnd(7);
      if (t === 0) body.push(...hdrl(rnd(3) === 0));
      else if (t === 1) { const m = bytesOf(rnd(300)); body.push(...cc('LIST'), ...le32(4 + m.length), ...cc('movi'), ...m); }
      else if (t === 2) { const m = bytesOf(rnd(64)); body.push(...cc('idx1'), ...le32(rnd(10) ? m.length : rnd(2 ** 32)), ...m); }
      else if (t === 3) { const m = bytesOf(rnd(70000) * (rnd(10) === 0 ? 1 : 0) + rnd(100)); body.push(...cc('JUNK'), ...le32(m.length), ...m); }
      else body.push(...cc(pick(['LIST', 'JUNK', 'odml'])), ...le32(rnd(50)), ...bytesOf(rnd(60)));
      if (body.length & 1 && rnd(2)) body.push(0);
    }
    const head = riffs.length === 0 ? (rnd(30) === 0 ? cc('RIFX') : cc('RIFF')) : cc(rnd(10) ? 'RIFF' : 'LIST');
    riffs.push(...head, ...le32(rnd(15) === 0 ? rnd(2 ** 32) : 4 + body.length + rnd(2)), ...cc(riffs.length === 0 ? (rnd(30) ? 'AVI ' : 'WAVE') : 'AVIX'), ...body);
    if (rnd(4) === 0) riffs.push(0);
  }
  const b = flip(new Uint8Array(riffs), rnd(4) === 0 ? 1 + rnd(3) : 0);
  return rnd(8) === 0 ? b.subarray(0, rnd(b.length + 1)) : b;
}

const run = async (f: () => unknown) => { try { return { ok: await f() }; } catch (e) { return { err: String((e as Error)?.message ?? e) }; } };

describe('kernels の MPEG の形の見分け', () => {
  test(`作った頭 ${N * 4} 個`, () => {
    let ts = 0, kinds = 0;
    for (let i = 0; i < N * 4; i++) {
      const h = mpegHead();
      expect(mpegVideoKind(h), `i=${i}`).toBe(RefK.mpegVideoKind(h));
      expect(tsPacketSize(h), `i=${i}`).toBe(RefK.tsPacketSize(h));
      const r = RefK.tsProbe(h);
      expect(tsProbe(h), `i=${i}`).toStrictEqual(r);
      const lim = pick([h.length, 64, 0, h.length + 10, 100.5]);
      expect(mpegPsStart(h, lim), `i=${i}`).toBe(RefK.mpegPsStart(h, lim));
      if (r) ts++;
      if (RefK.mpegVideoKind(h)) kinds++;
    }
    expect(ts).toBeGreaterThan(N / 25);
    expect(kinds).toBeGreaterThan(N / 10);
  });
});

describe('kernels の AVI の一番上・ハフマン表・PCM', () => {
  test(`作った AVI ${N} 個`, async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const blob = new Blob([aviTop() as BlobPart]);
      const r = await run(() => RefA.parseAvi(blob)), g = await run(() => parseAvi(blob));
      expect(g, `i=${i}`).toStrictEqual(r);
      if ('ok' in r) ok++;
    }
    expect(ok).toBeGreaterThan(N / 10);
  });
  test('標準のハフマン表は前と同じ', () => {
    expect(STD_DHT_FOR_TEST()).toStrictEqual(RefA.STD_DHT_FOR_TEST);
  });
  test(`ハフマン表を足す JPEG ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const parts: number[] = rnd(10) ? [0xFF, 0xD8] : bytesOf(2);
      for (let k = rnd(6); k > 0; k--) {
        const m = pick([0xDB, 0xC0, 0xC4, 0xDA, 0xFF, 0xD8, 0xD0, 0x01, 0xE0, 0xFE, rnd(256)]);
        if (m === 0xFF) parts.push(0xFF);
        else if (m === 0xD8 || m === 0xD0 || m === 0x01) parts.push(0xFF, m);
        else { const body = bytesOf(rnd(20)); parts.push(0xFF, m, (body.length + 2) >> 8, rnd(15) ? (body.length + 2) & 0xFF : rnd(256), ...body); }
      }
      parts.push(...bytesOf(rnd(30)));
      const j = flip(new Uint8Array(parts), rnd(4) === 0 ? 1 : 0);
      const s = rnd(5) === 0 ? j.subarray(rnd(4)) : j;
      expect(withHuffman(s), `i=${i}`).toStrictEqual(RefA.withHuffman(s));
    }
  });
  test(`PCM の音 ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const st = { type: 'auds', handler: '', compression: '', scale: 1, rate: 1, formatTag: pick([1, 1, 2, 0x11]), bits: pick([8, 16, 24, 4]) };
      const d = new Uint8Array(bytesOf(rnd(300)));
      const s = rnd(3) === 0 ? d.subarray(1) : d;
      expect(_aviPcmForTest(st, s), `i=${i}`).toStrictEqual(RefA.pcmToS16(st, s));
    }
  });
});
