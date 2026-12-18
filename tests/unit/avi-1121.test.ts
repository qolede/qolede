// 【追加 0.1121】AVI の読み取り (見出し・コマの位置・方式の名前)、ハフマン表を省いた Motion JPEG、IMA ADPCM
// 見本の動画は ffmpeg で作る (リポジトリに動画は入れない)。ffmpeg の無い PC では、見本を使う試験は飛ばす。
// MP4 への作り直し (WebCodecs が要る) は画面で確かめる。
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aviChunks, aviVideoName, aviAudioName, codecHint, isMjpeg, parseAvi, withHuffman } from '../../src/app/formats/media/avi';
import { imaBlock } from '../../src/app/formats/media/wav-adpcm';   // 【変更 0.3111】WAV と共通

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-avi-'));
function make(name: string, args: string[]) {
  const out = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=8000',
    '-t', '2', ...args, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return new Blob([fs.readFileSync(out)]);
}

describe('ハフマン表', () => {
  // 【変更 0.9806】標準の表は rust/kernels の jpeg_dht に移したので、表の無い最小の JPEG に足した所から取り出して確かめる
  const sos = new Uint8Array([0xFF, 0xD8, 0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
  const STD_DHT_FOR_TEST = withHuffman(sos).subarray(2, withHuffman(sos).length - 6);
  test('標準の表は 4 つで、AC の値は 162 個ずつ', () => {
    const t = STD_DHT_FOR_TEST;
    expect([t[0], t[1]]).toEqual([0xFF, 0xC4]);
    expect((t[2] << 8) | t[3]).toBe(t.length - 2);
    let p = 4; const counts: number[] = [];
    while (p < t.length) { const n = t.subarray(p + 1, p + 17).reduce((s, x) => s + x, 0); counts.push(n); p += 17 + n; }
    expect(counts).toEqual([12, 162, 12, 162]);
  });
  test('表の無い JPEG には SOS の前に足し、ある JPEG はそのまま', () => {
    const noDht = new Uint8Array([0xFF, 0xD8, 0xFF, 0xDB, 0, 4, 1, 2, 0xFF, 0xDA, 0, 2, 9, 0xFF, 0xD9]);
    const w = withHuffman(noDht);
    expect(w.length).toBe(noDht.length + STD_DHT_FOR_TEST.length);
    expect([w[8], w[9]]).toEqual([0xFF, 0xC4]);
    expect([w[8 + STD_DHT_FOR_TEST.length], w[9 + STD_DHT_FOR_TEST.length]]).toEqual([0xFF, 0xDA]);
    const has = new Uint8Array([0xFF, 0xD8, 0xFF, 0xC4, 0, 2, 0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
    expect(withHuffman(has)).toBe(has);
  });
});

describe.skipIf(!hasFfmpeg)('ffmpeg で作った AVI', () => {
  test('Motion JPEG と PCM 16 ビット: 見出し・コマ 30・音のチャンク', async () => {
    const f = make('pcm16.avi', ['-c:v', 'mjpeg', '-q:v', '5', '-c:a', 'pcm_s16le']);
    const info = await parseAvi(f);
    const v = info.streams[0], a = info.streams[1];
    expect([v.type, v.width, v.height, v.rate / v.scale, isMjpeg(v)]).toEqual(['vids', 320, 240, 15, true]);
    expect([a.type, a.formatTag, a.channels, a.sampleRate, a.bits, aviAudioName(a)]).toEqual(['auds', 1, 1, 8000, 16, 'PCM']);
    const fr = await aviChunks(f, info, 0);
    expect(fr.length).toBe(30);
    const first = new Uint8Array(await f.slice(fr[0].off, fr[0].off + 2).arrayBuffer());
    expect([...first]).toEqual([0xFF, 0xD8]);
    const au = await aviChunks(f, info, 1);
    expect(au.reduce((s, c) => s + c.size, 0)).toBe(2 * 8000 * 2);
    expect(await codecHint(f)).toBe('入れ物は AVI、映像は Motion JPEG、音は PCM');
  });
  test('idx1 が無くても movi をたどってコマを並べる', async () => {
    const f = make('noidx.avi', ['-c:v', 'mjpeg', '-an', '-write_index', '0']);
    const info = await parseAvi(f);
    if (info.idx1) return;   // この ffmpeg が idx1 を書いたときは確かめられない
    expect((await aviChunks(f, info, 0)).length).toBe(30);
  });
  test('IMA ADPCM は ffmpeg の展開とほぼ同じ標本になる (丸め方の違いで数だけずれる)', async () => {
    const f = make('ima.avi', ['-c:v', 'mjpeg', '-c:a', 'adpcm_ima_wav']);
    const info = await parseAvi(f);
    const a = info.streams[1];
    expect([a.formatTag, a.bits, aviAudioName(a)]).toEqual([0x11, 4, 'IMA ADPCM']);
    const chunks = await aviChunks(f, info, 1);
    const mine: number[] = [];
    for (const c of chunks) {
      const d = new Uint8Array(await f.slice(c.off, c.off + c.size).arrayBuffer());
      for (let p = 0; p + 4 <= d.length; p += a.blockAlign!) mine.push(...imaBlock(d.subarray(p, p + a.blockAlign!), 1, a.samplesPerBlock!));
    }
    const ref = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', path.join(dir, 'ima.avi'), '-map', '0:a', '-f', 's16le', '-']).stdout as Buffer;
    const r16 = new Int16Array(ref.buffer, ref.byteOffset, ref.length >> 1);
    const n = Math.min(mine.length, r16.length);
    expect(n).toBeGreaterThan(15000);
    let diff = 0; for (let i = 0; i < n; i++) diff = Math.max(diff, Math.abs(mine[i] - r16[i]));
    // ffmpeg は差分を ((2×nib+1)×step)>>3 で、IMA の手引き (と Windows) は足し算で出すので、丸めの差が少しある
    expect(mine[0]).toBe(r16[0]);
    expect(diff).toBeLessThan(64);
  });
  test('MPEG-4 Part 2 の AVI は方式の名前だけ出す', async () => {
    const f = make('xvid.avi', ['-c:v', 'mpeg4', '-vtag', 'XVID', '-c:a', 'libmp3lame']);
    const info = await parseAvi(f);
    expect(isMjpeg(info.streams[0])).toBe(false);
    expect(aviVideoName(info.streams[0])).toBe('MPEG-4 Part 2 (DivX・Xvid)');
    expect(await codecHint(f)).toBe('入れ物は AVI、映像は MPEG-4 Part 2 (DivX・Xvid)、音は MP3');
  });
});

describe('壊れた入力', () => {
  test('AVI でないもの・見出しの無いものは FormatError', async () => {
    await expect(parseAvi(new Blob([new Uint8Array(20)]))).rejects.toThrow('AVI ではありません');
    const b = new Uint8Array(24); b.set([82, 73, 70, 70, 16, 0, 0, 0, 65, 86, 73, 32, 74, 85, 78, 75, 4, 0, 0, 0]);
    await expect(parseAvi(new Blob([b]))).rejects.toThrow('見出し');
  });
});
