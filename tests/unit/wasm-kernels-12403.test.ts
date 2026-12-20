// @vitest-environment happy-dom
// 【追加 0.12403】WAV の縮小画像の波形 (見出しの読み・列ごとの高低) を rust/kernels/src/wav_peak.rs にした。
// 0.12402 の TypeScript (tests/unit/ref/thumb-extra-12403-ts.ts に凍結) と、乱数の WAV (PCM 8〜32 ビット・浮動小数・壊れた見出し・ADPCM 以外の形) で比べる
import { describe, expect, test } from 'vitest';
import { wavPeaks } from '../../src/app/shell/thumb-extra';
import { wavPeaks as refPeaks } from './ref/thumb-extra-12403-ts';

(globalThis as unknown as { window: unknown }).window ??= globalThis;
let seed = Number(process.env.KERNELS_SEED || 20261222);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const N = Number(process.env.KERNELS_FUZZ || 400);

function wav() {
  const fmt = [1, 1, 1, 3, 0xFFFE, 1][ri(6)], bits = fmt === 3 ? 32 : [8, 12, 16, 20, 24, 32, 16, 16][ri(8)], ch = 1 + ri(3);
  const bytes = (bits + 7) >> 3, align = ch * bytes + (r() < 0.1 ? ri(3) - 1 : 0), frames = r() < 0.1 ? 0 : ri(3000) + 1;
  const dataLen = frames * Math.max(align, 1) + (r() < 0.2 ? ri(5) : 0), extra = r() < 0.3 ? ri(20) : 0;
  const u = new Uint8Array(12 + 24 + extra + 8 + dataLen), dv = new DataView(u.buffer);
  const s = (o: number, t: string) => t.split('').forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); dv.setUint32(4, u.length - 8, true); s(8, 'WAVE'); s(12, 'fmt '); dv.setUint32(16, 16 + (fmt === 0xFFFE ? 24 : 0), true);
  dv.setUint16(20, fmt, true); dv.setUint16(22, ch, true); dv.setUint32(24, r() < 0.05 ? 0 : 8000, true); dv.setUint32(28, 8000 * align, true); dv.setUint16(32, align, true); dv.setUint16(34, bits, true);
  const at = 36 + (fmt === 0xFFFE ? 24 : 0);
  if (fmt === 0xFFFE) dv.setUint16(32 + 20 - 16 + 8 - 8 + 0, fmt, true);
  const big = new Uint8Array(at + extra + 8 + dataLen), bd = new DataView(big.buffer);
  big.set(u.subarray(0, Math.min(u.length, at)));
  if (fmt === 0xFFFE) bd.setUint16(32, 0, true), bd.setUint16(44, [1, 3][ri(2)], true);   // 拡張形式の中の形 (p + 32)
  big.set(new TextEncoder().encode('RIFF'), 0); bd.setUint32(4, big.length - 8, true); big.set(new TextEncoder().encode('WAVE'), 8);
  const pt = at + extra;
  if (extra) big.set(new TextEncoder().encode('junk'), at), bd.setUint32(at + 4, Math.max(0, extra - 8), true);
  big.set(new TextEncoder().encode(r() < 0.05 ? 'dat_' : 'data'), pt); bd.setUint32(pt + 4, r() < 0.1 ? 0xFFFFFFFF : dataLen, true);
  for (let i = 0; i < dataLen; i++) big[pt + 8 + i] = ri(256);
  if (fmt === 3) for (let i = 0; i + 3 < dataLen; i += 4) bd.setFloat32(pt + 8 + i, (r() - 0.5) * 2, true);
  return big;
}
describe('WAV の波形を rust/kernels に (0.12403)', () => {
  test('乱数の WAV で 0.12402 の TypeScript と同じ', async () => {
    let read = 0;
    for (let t = 0; t < N; t++) {
      const u = wav(), cols = [32, 512, 7][ri(3)];
      const a = await refPeaks(new File([u], 'a.wav'), cols), b = await wavPeaks(new File([u], 'a.wav'), cols);
      const info = JSON.stringify({ t, head: Array.from(u.subarray(0, 60)), len: u.length, cols });
      expect(!!b, info).toBe(!!a);
      if (a && b) {
        read++;
        expect(Array.from(b.lo), info).toEqual(Array.from(a.lo)); expect(Array.from(b.hi), info).toEqual(Array.from(a.hi));
        expect(b.seconds, info).toBe(a.seconds);
      }
    }
    expect(read, '読めた WAV の数').toBeGreaterThan(N / 10);   // 読めない形ばかりで同じになっていないこと
  }, 120000);
});
