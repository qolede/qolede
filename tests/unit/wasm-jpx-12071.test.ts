// 【追加 0.12071】大きな JPEG 2000 を縮めた解像度で復号する部品 (rust/jpx = rusty_jpx) を、0.14600 までの部品 (OpenJPEG、開発用の
// @cornerstonejs/codec-openjpeg) と比べる。見本は同じ包みの符号化の版で試験のときに作る (リポジトリに入れない)。
// 可逆 (5/3) は画素が同じ。非可逆 (9/7) は丸めの違いで 1 まで (16 ビットは 4 まで)。成分が 2・4 の画像は OpenJPEG の部品は
// 復号に失敗するので、元の画素と比べる。壊した入力では FormatError・UserError だけ。
import { describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';
import { decodeReduced } from '../../src/app/formats/image/jpx-reduce';
import { FormatError, UserError } from '../../src/common/errors';

const req = createRequire(import.meta.url);
// 成分 2 (灰色 + 透明) と 4 (RGBA) の小さな可逆のコードストリーム (40×24、Pillow 13 で作った。画素は下の式)
const LA = '/0//UQAsAAAAAAAoAAAAGAAAAAAAAAAAAAAAKAAAABgAAAAAAAAAAAACBwEBBwEB/1IADAAAAAEAAwQEAAH/XAANQEBISFBISFBISFD/ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjT/kAAKAAAAAAPCAAH/k9+AkAaysZdvWewmMZHCKRUudB6cf9+AiAaMsts8XDgdDC2jHDjv+qD6x9ofPwE4faIgIo1R8Lmx7F7NzVfxHX/lEly2k8iS4Hd3eJgmmXyYHgweKQxT+uaXCcHPP2wt+tXga/9/w+oOn4CUfgKACwgJUwvjChXjdQTRfcALTfFWg0rgOkWgZ8LPOdtzyWMPeWdGfO9NUssT6PrmrYTSVRP/f8fabX5nkfgdADYZ/DSPanQo0IoZwt2qZ+Ny9FnZhLB6W+jribUHe8LMnejXYTt/o4rXKMiG9fhEgpYSTMRbf2E20VmRwRi2TmkoHCzt3ZwVs/rQekoaLeQF3qUaHaXoX2fcQZepwS8+aA+E8kztdkTKIBp/7QsE5WJDmSyxmiJPK8PHFv9HUGayw2P25cbeYTZVLU7TSFtxKfcHRPdf9CgrIiQWAZoMWBYKYSbcXVkwQbFEB6/H2m0/A9j8DsAnYGykZskGJ7uLq76pKFGMPTny/jljrUFeVrnjYWJ43MEJmMZAvBQep0N/LNeQWhHXDQ7Vig8ZPB+85qd1/RitbP9M4taW48qRLxylztiOTC9xhYhwg9heY3BKWJziR3EhO+BhJ/ghU+FOiBe3lw9BiMzPAQv8tlDlKzDKxR21VRGUQ5unjZsGcxNyaPqml7YQApq7qfUwygPhCqwTVm+0k+DZH4nYw4AQ6iyfNvjPwTZ+CvH4E4CTxDlk+FqYk5MBS8LftOKej7PrkyiZcCs07GqbMx7FDB++p3TbRflOkLL6ZGPSvTJhycTyKhuSlp0UZbs/r1QC/0NbUISBiqiDmh928TlFnYBaecDkPHluDLoT9Do1fmV4RKcH2emO0/r8WdJV0gJsRSHEu/oXRii9tzBV0L8wBdavLQcHOEej8042G4s88vLXySi7qjFQOFStaCSrNQhAciOlxzQkxaK+JqFuat37KY9Jd7F9agTRUZaB/bw8+dn9Tur/f/27V3//f8fakT8FKfmXgDPmZtDN+8IkvFHtvC9Ru0z2ISOC8sZ4ZbIi3DyyggD7SbseiAD8ef2q9afBa+Skc9QUy7LQ2GLE+cbllGW//zwiMoPCQBP/fzQmMPFKpgO0k3TN9HnhlDomIscYnDNnc51QI/9oMDRuu2lZuSjgwPCOM78fHK9iKLwRlrkow6SbdeWV388euN2g4ZLQ/2vqzlCCA828d+fXJT9yb4C8ccMos3o7scCJu4dHA7+7SOI+D4F2yE68VQ9zzCVGtsv/jRf/f/9//3//f//Z';
const RGBA = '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';
let seed = 5;
const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n);

async function encode(w: number, h: number, comps: number, bits: number, lossy: boolean): Promise<{ cs: Uint8Array; px: Uint16Array }> {
  const M = await req('@cornerstonejs/codec-openjpeg/wasmjs')({ print() { /* 黙らせる */ }, printErr() { /* 黙らせる */ } });
  const e = new M.J2KEncoder();
  const buf = e.getDecodedBuffer({ width: w, height: h, bitsPerSample: bits, componentCount: comps, isSigned: false });
  const v = bits > 8 ? new Uint16Array(buf.buffer, buf.byteOffset, buf.length / 2) : buf;
  const top = 2 ** bits - 1, px = new Uint16Array(w * h * comps);
  for (let i = 0; i < px.length; i++) {
    const c = i % comps, p = (i - c) / comps, x = p % w, y = Math.floor(p / w);
    px[i] = v[i] = Math.min(top, Math.round((x / w + y / h) / 2 * top * (c % 2 ? 0.6 : 0.9)) + rnd(Math.max(2, top >> 4)));
  }
  e.setDecompositions(4);
  if (lossy) e.setQuality(false, 0.02);
  e.encode();
  const cs = new Uint8Array(e.getEncodedBuffer());
  e.delete();
  return { cs, px };
}
async function oj(cs: Uint8Array, level: number): Promise<Uint8Array> {
  const D = await req('@cornerstonejs/codec-openjpeg/decodewasmjs')({ print() { /* 黙らせる */ }, printErr() { /* 黙らせる */ } });
  const d = new D.J2KDecoder();
  d.getEncodedBuffer(cs.length).set(cs);
  d.decodeSubResolution(level, 0);
  const px = new Uint8Array(d.getDecodedBuffer());
  d.delete();
  return px;
}
const samples = (b: Uint8Array, bits: number) => bits > 8 ? Array.from({ length: b.length / 2 }, (_, i) => b[2 * i] | b[2 * i + 1] << 8) : Array.from(b);
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

describe('rusty_jpx と OpenJPEG の部品', () => {
  test('成分 1・3、8・12・16 ビット、段 0〜3', async () => {
    let n = 0;
    for (const [w, h] of [[65, 33], [317, 211]]) for (const [comps, bits] of [[1, 8], [1, 12], [1, 16], [3, 8]]) for (const lossy of [false, true]) {
      const { cs } = await encode(w, h, comps, bits, lossy);
      for (let level = 0; level < 4; level++) {
        const a = await oj(cs, level), b = await decodeReduced(cs, level);
        const name = `${w}x${h} c${comps} b${bits} lossy${lossy} l${level}`;
        expect([b.width, b.height, b.components, b.data.length], name).toEqual([Math.ceil(w / 2 ** level), Math.ceil(h / 2 ** level), comps, a.length]);
        const d = maxDiff(samples(a, bits), samples(b.data, bits));
        expect(d, name).toBeLessThanOrEqual(!lossy ? 0 : bits > 8 ? 4 : 1);
        n++;
      }
    }
    expect(n).toBe(2 * 4 * 2 * 4);
  });
  test('成分 2・4 (透明つき・CMYK) は可逆で元の画素に戻る (0.14600 までの部品は失敗していた)', async () => {
    for (const [comps, b64] of [[2, LA], [4, RGBA]] as const) {
      const cs = new Uint8Array(Buffer.from(b64, 'base64'));
      const want = Array.from({ length: 40 * 24 * comps }, (_, i) => {
        const c = i % comps, p = (i - c) / comps, x = p % 40, y = Math.floor(p / 40);
        return ((x * (c + 3) + y * (7 - c)) * 3) % 256;
      });
      const r = await decodeReduced(cs, 0);
      expect([r.width, r.height, r.components]).toEqual([40, 24, comps]);
      expect(Array.from(r.data)).toEqual(want);
      const half = await decodeReduced(cs, 1);
      expect([half.width, half.height, half.data.length]).toEqual([20, 12, 20 * 12 * comps]);
      await expect(oj(cs, 0)).rejects.toBeDefined();
    }
  });
  test('壊した入力は絵か FormatError・UserError だけ', async () => {
    const { cs } = await encode(200, 150, 3, 8, true);
    let ok = 0, ng = 0;
    for (let i = 0; i < 600; i++) {
      let c = new Uint8Array(cs);
      if (i % 2) c = c.subarray(0, rnd(c.length));
      else for (let k = rnd(5); k >= 0; k--) c[rnd(c.length)] ^= 1 << rnd(8);
      try { const r = await decodeReduced(c, rnd(3)); expect(r.data.length).toBe(r.width * r.height * r.components * (r.data.length > r.width * r.height * r.components ? 2 : 1)); ok++; }
      catch (e) { expect(e instanceof FormatError || e instanceof UserError, String(e)).toBe(true); ng++; }
    }
    expect(ok + ng).toBe(600);
    expect(ok).toBeGreaterThan(100);
  });
});
