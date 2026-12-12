// 【追加 0.3111】ADPCM の WAV (IMA ADPCM・Microsoft ADPCM) を 16 ビットの PCM に直す (formats/media/wav-adpcm)
// 見本は ffmpeg で作り、ffmpeg の展開と比べる (リポジトリに音声は入れない)。ffmpeg の無い PC では、見本を使う試験は飛ばす。
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adpcmWavHead, adpcmWavToPcm, msAdpcmBlock, readWavHead, wavCodecName, WAVE_IMA_ADPCM, WAVE_MS_ADPCM } from '../../src/app/formats/media/wav-adpcm';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-wav-'));
function make(name: string, codec: string, ch: number, rate = 8000) {
  const out = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=' + rate,
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=' + rate, '-filter_complex', ch === 2 ? '[0][1]amerge=inputs=2' : '[0]anull',
    '-t', '1.3', '-c:a', codec, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return out;
}
function ffDecode(file: string) {
  const ref = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 's16le', '-']).stdout as Buffer;
  return new Int16Array(ref.buffer.slice(ref.byteOffset, ref.byteOffset + (ref.length & ~1)));
}
async function mine(file: string) {
  const blob = new Blob([fs.readFileSync(file)]);
  const r = await adpcmWavToPcm(blob);
  const b = new Uint8Array(await r.blob.arrayBuffer());
  const h = readWavHead(b, b.length)!;
  return { h, s: new Int16Array(b.buffer.slice(h.dataAt, h.dataAt + h.dataLen)) };
}

describe.skipIf(!hasFfmpeg)('ffmpeg の展開と比べる', () => {
  for (const [codec, ch, tag, tol] of [['adpcm_ima_wav', 1, WAVE_IMA_ADPCM, 64], ['adpcm_ima_wav', 2, WAVE_IMA_ADPCM, 64], ['adpcm_ms', 1, WAVE_MS_ADPCM, 0], ['adpcm_ms', 2, WAVE_MS_ADPCM, 0]] as const) {
    test(codec + ' ' + ch + 'ch', async () => {
      const f = make(codec + ch + '.wav', codec, ch);
      const head = await adpcmWavHead(new Blob([fs.readFileSync(f)]));
      expect(head && [head.tag, head.channels, head.rate]).toEqual([tag, ch, 8000]);
      const { h, s } = await mine(f);
      expect([h.tag, h.channels, h.rate, h.bits]).toEqual([1, ch, 8000, 16]);
      const ref = ffDecode(f);
      // 長さは ffmpeg と同じ (最後の短い塊まで)
      expect(s.length).toBe(ref.length);
      let diff = 0; for (let i = 0; i < s.length; i++) diff = Math.max(diff, Math.abs(s[i] - ref[i]));
      // MS ADPCM は同じ。IMA は ffmpeg が差分を ((2×nib+1)×step)>>3 で出すので丸めの差が少しある (AVI の試験と同じ)
      expect(diff).toBeLessThanOrEqual(tol);
    });
  }
  test('PCM の WAV は直さない', async () => {
    const f = make('pcm.wav', 'pcm_s16le', 1);
    expect(await adpcmWavHead(new Blob([fs.readFileSync(f)]))).toBeNull();
  });
});

describe('見出しと塊', () => {
  test('方式の名前', () => {
    expect(wavCodecName(0x11)).toBe('IMA ADPCM');
    expect(wavCodecName(0x31)).toBe('GSM 6.10');
    expect(wavCodecName(0x1234)).toBe('方式 0x1234');
  });
  test('data の大きさが 0 (録りながら書いた) ならファイルの終わりまで', () => {
    const b = new Uint8Array(44 + 100);
    const dv = new DataView(b.buffer);
    b.set([...'RIFF'].map(c => c.charCodeAt(0)), 0); b.set([...'WAVEfmt '].map(c => c.charCodeAt(0)), 8);
    dv.setUint32(16, 16, true); dv.setUint16(20, 0x31, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true);
    b.set([...'data'].map(c => c.charCodeAt(0)), 36);
    const h = readWavHead(b, b.length)!;
    expect([h.tag, h.dataAt, h.dataLen]).toEqual([0x31, 44, 100]);
  });
  test('MS ADPCM の切れた塊は、ある所まで展開し、見出しより短ければ空', () => {
    expect(msAdpcmBlock(new Uint8Array(5), 1, 10).length).toBe(0);
    const b = new Uint8Array(7 + 2);
    b[1] = 16; // delta
    const s = msAdpcmBlock(b, 1, 100);
    expect(s.length).toBe(2 + 4);
  });
  test('壊れた fmt (塊が見出しより小さい) は展開しない', async () => {
    const b = new Uint8Array(60);
    const dv = new DataView(b.buffer);
    b.set([...'RIFF'].map(c => c.charCodeAt(0)), 0); b.set([...'WAVEfmt '].map(c => c.charCodeAt(0)), 8);
    dv.setUint32(16, 16, true); dv.setUint16(20, 0x11, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint16(32, 4, true); dv.setUint16(34, 4, true);
    b.set([...'data'].map(c => c.charCodeAt(0)), 36); dv.setUint32(40, 16, true);
    expect(await adpcmWavHead(new Blob([b]))).toBeNull();
  });
});

