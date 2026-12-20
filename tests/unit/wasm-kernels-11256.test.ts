// @vitest-environment happy-dom
// 【追加 0.11256】JPEG の区画の切り分け (scanJpeg) と DCPMI の値の拾い出し (dcpmiHashes) を rust/kernels/src/jpeg_scan.rs にした。
// 0.11255 の TypeScript (tests/unit/ref/photo-auth-11256-ts.ts に凍結) と、乱数の JPEG の頭 (区画の並び・壊れた長さ・印の飛ばし・DCPMI の 16 進が 63・64・65 桁・
// 値の無い区画が前にある・頭が 64 KB を超える) で同じ結果かを比べる
import { describe, expect, test } from 'vitest';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { PhotoAuth as Ref } from './ref/photo-auth-11256-ts';

let seed = Number(process.env.KERNELS_SEED || 20261225);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const T = Number(process.env.KERNELS_FUZZ || 3000);
const HEX = '0123456789abcdefABCDEF';
const enc = (s: string) => Array.from(new TextEncoder().encode(s));

function hexRun(len: number) { let s = ''; for (let i = 0; i < len; i++) s += HEX[ri(HEX.length)]; return s; }
function dcpmi(): number[] {
  const out = enc('DCPMI'); if (r() < 0.95) out.push(0); else out.push(1);
  const n = ri(4);
  for (let i = 0; i < n; i++) { out.push(...enc(pick(['', ' ', '\0', 'x', '=']))); out.push(...enc(hexRun(pick([63, 64, 64, 64, 65, 128, 10])))); }
  if (r() < 0.2) out.push(...enc('zz'));
  return out;
}
function jpeg(): Uint8Array {
  const b: number[] = r() < 0.03 ? [0xFF, 0xD9] : [0xFF, 0xD8];
  const nseg = ri(8);
  for (let i = 0; i < nseg; i++) {
    const kind = ri(12);
    if (kind === 0) { b.push(0xFF, 0xFF); continue; }
    if (kind === 1) { b.push(0xFF, pick([0x01, 0xD0, 0xD3, 0xD7, 0xD8])); continue; }
    if (kind === 2) { b.push(r() < 0.5 ? 0xFE : 0xC0, ri(256), 0, ri(5)); continue; }
    const m = kind < 7 ? 0xE0 + ri(16) : pick([0xDB, 0xC0, 0xC4, 0xFE, 0xE1, 0xE5, 0xE5]);
    const body = kind % 2 === 0 ? dcpmi() : Array.from({ length: ri(40) }, () => ri(256));
    if (r() < 0.05) body.push(...new Array(70000).fill(0x41));
    const len = body.length + 2 + (r() < 0.05 ? ri(7) - 3 : 0);
    b.push(0xFF, m, (len >> 8) & 255, len & 255, ...body);
  }
  if (r() < 0.7) b.push(0xFF, 0xDA, 0, 4, 1, 2);
  else if (r() < 0.5) b.push(0xFF, 0xD9);
  if (r() < 0.5) for (let i = 0; i < ri(200); i++) b.push(ri(256));
  const u = Uint8Array.from(b);
  return r() < 0.1 ? u.subarray(0, ri(u.length + 1)) : u;
}
describe('JPEG の区画と DCPMI を rust/kernels に (0.11256)', () => {
  test('乱数の JPEG で 0.11255 の TypeScript と同じ', () => {
    let some = 0;
    for (let t = 0; t < T; t++) {
      const u = jpeg();
      const a = Ref.scanJpeg(u), b = PhotoAuth.scanJpeg(u);
      expect(b).toEqual(a);
      if (a) {
        const x = Ref.dcpmiHashes(a.appn), y = PhotoAuth.dcpmiHashes(a.appn);
        expect(y).toEqual(x);
        if (x.found) some++;
      }
    }
    expect(some).toBeGreaterThan(T / 20);
  });
});
