// @vitest-environment happy-dom
// 【追加 0.4561】72 回目のコード全体レビュー (速さ 2/2)。
//   R1 WAV の波形 (一覧の縮小画像): 音のデータが 16 MB 以下なら 512 か所を別々に読まず 1 回で読む。拾う所と値は今までと同じ
import { describe, expect, test, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wavPeaks } from '../../src/app/shell/thumb-extra';
import { adpcmBlock, readWavHead } from '../../src/app/formats/media/wav-adpcm';

(globalThis as unknown as { window: unknown }).window ??= globalThis;

/** PCM の WAV (bits 16 または 24、ch チャンネル) */
function pcm(bits: 16 | 24, ch: number, frames: number) {
  const bytes = bits / 8, align = bytes * ch, buf = new ArrayBuffer(44 + frames * align), dv = new DataView(buf);
  const s = (o: number, t: string) => t.split('').forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); dv.setUint32(4, 36 + frames * align, true); s(8, 'WAVE'); s(12, 'fmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000 * align, true);
  dv.setUint16(32, align, true); dv.setUint16(34, bits, true); s(36, 'data'); dv.setUint32(40, frames * align, true);
  for (let f = 0; f < frames; f++) for (let c = 0; c < ch; c++) {
    const v = Math.round(Math.sin(f / (5 + c * 3)) * (0.2 + 0.7 * (f % 977) / 977) * (bits === 16 ? 32767 : 8388607));
    const o = 44 + f * align + c * bytes;
    if (bits === 16) dv.setInt16(o, v, true); else { dv.setUint8(o, v & 255); dv.setUint8(o + 1, (v >> 8) & 255); dv.setInt8(o + 2, v >> 16); }
  }
  return new Uint8Array(buf);
}
/** 0.4541 までの拾い方 (か所ごとに読む) */
function oldPcmPeaks(u: Uint8Array, bits: 16 | 24, ch: number, cols: number) {
  const bytes = bits / 8, align = bytes * ch, frames = (u.length - 44) / align, dv = new DataView(u.buffer);
  const lo = new Float32Array(cols), hi = new Float32Array(cols);
  const per = Math.max(1, Math.min(Math.floor(frames / cols), 2048));
  for (let c = 0; c < cols; c++) {
    const f0 = Math.floor(c * frames / cols), a = 44 + f0 * align, b = 44 + Math.min(frames, f0 + per) * align;
    let mn = 0, mx = 0;
    for (let o = a; o + bytes <= b; o += align) {
      const v = bits === 16 ? dv.getInt16(o, true) / 32768 : (dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getInt8(o + 2) << 16)) / 8388608;
      if (v < mn) mn = v; if (v > mx) mx = v;
    }
    lo[c] = mn; hi[c] = mx;
  }
  return { lo, hi };
}

describe('R1 WAV の波形を 1 回で読む', () => {
  test.each([[16, 1, 50000], [16, 2, 123457], [24, 2, 30001], [24, 1, 300]] as const)('%i ビット %i ch %i 標本: 今までと同じ値', async (bits, ch, frames) => {
    const u = pcm(bits, ch, frames);
    const spy = vi.spyOn(Blob.prototype, 'slice');
    const w = await wavPeaks(new File([u], 'a.wav'), 512);
    const n = spy.mock.calls.length;
    spy.mockRestore();
    const ref = oldPcmPeaks(u, bits, ch, 512);
    expect(Array.from(w!.lo)).toEqual(Array.from(ref.lo));
    expect(Array.from(w!.hi)).toEqual(Array.from(ref.hi));
    expect(n).toBeLessThanOrEqual(3);   // 頭と音のデータの 2 回 (0.4541 までは 513 回)
  });
  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  test.skipIf(!hasFfmpeg)('IMA ADPCM も今までと同じ値 (塊ごとに展開して拾う)', async () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qd-4561-')), 'a.wav');
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=8000', '-t', '3', '-c:a', 'adpcm_ima_wav', out]);
    expect(r.status).toBe(0);
    const u = new Uint8Array(fs.readFileSync(out));
    const w = await wavPeaks(new File([u], 'a.wav'), 64);
    const h = readWavHead(u, u.length)!;
    const blocks = Math.floor((h.dataLen + h.blockAlign - 1) / h.blockAlign);
    for (let c = 0; c < 64; c++) {
      const off = h.dataAt + Math.floor(c * blocks / 64) * h.blockAlign;
      const s = adpcmBlock(h, u.slice(off, Math.min(h.dataAt + h.dataLen, off + h.blockAlign)));
      let mn = 0, mx = 0;
      for (let i = 0; i < s.length; i += h.channels) { const v = s[i] / 32768; if (v < mn) mn = v; if (v > mx) mx = v; }
      expect([w!.lo[c], w!.hi[c]]).toEqual([Math.fround(mn), Math.fround(mx)]);
    }
  });
});
