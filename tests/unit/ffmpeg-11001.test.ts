// @vitest-environment happy-dom
// 【追加 0.11001】FFmpeg の部品 (rust/ffmpeg) で MPEG-TS・MP4 を MP4 に詰め替える芯 (formats/media/ffmpeg-remux)。
// 見本は ffmpeg で作る (リポジトリに動画は入れない)。ffmpeg の無い PC では詰め替えの試験は飛ばす。
// ブラウザーの AudioEncoder を使う道 (AC-3 を AAC・Opus に直す) は tests/regress/ts-remux-smoke.mjs (Chrome) で確かめる。
// ここでは AudioEncoder の代わりに、受け取った PCM の時刻と長さだけを返す偽物を置いて、受け渡しの形を確かめる。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, test } from 'vitest';
import { ffmpegModule } from '../../src/app/formats/media/ffmpeg';
import { ffRemux, PosSink, type FfRemuxJob } from '../../src/app/formats/media/ffmpeg-remux';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
function make(args: string[], name: string, t = 2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-ff-'));
  const out = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(t), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '25', ...args, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  const b = new Uint8Array(fs.readFileSync(out));
  fs.rmSync(dir, { recursive: true, force: true });
  return b;
}
const job = (u8: Uint8Array, playable: Record<string, boolean>, from: 'ts' | 'mp4' = 'ts'): FfRemuxJob => ({ size: u8.length, from, playable, read: (p, n) => u8.subarray(p, p + n) });
/** 出力の MP4 の一番上の箱と、trak の数・音の方式の 4 文字 */
async function boxes(b: Blob) {
  const u = new Uint8Array(await b.arrayBuffer()), dv = new DataView(u.buffer), top: string[] = [];
  for (let p = 0; p + 8 <= u.length;) { const n = dv.getUint32(p); top.push(String.fromCharCode(...u.subarray(p + 4, p + 8))); if (n < 8) break; p += n; }
  const s = new TextDecoder('latin1').decode(u);
  return { top, traks: s.split('trak').length - 1, s };
}

// 偽の AudioEncoder・AudioData (PCM の時刻が進むこと、符号化した区切りが MP4 に入ることを確かめる)
const times: number[] = [];
class FakeData { constructor(public o: { timestamp: number; numberOfFrames: number; data: Float32Array }) {} close() {} }
class FakeEncoder extends EventTarget {
  encodeQueueSize = 0; state = 'unconfigured';
  constructor(private cb: { output: (c: unknown, m?: unknown) => void }) { super(); }
  static async isConfigSupported() { return { supported: true }; }
  configure() { this.state = 'configured'; }
  encode(d: FakeData) {
    const { timestamp, numberOfFrames, data } = d.o;
    times.push(timestamp);
    expect(data.length).toBe(numberOfFrames * 2);
    setTimeout(() => this.cb.output({ byteLength: 6, timestamp, duration: Math.round(numberOfFrames / 0.048), copyTo: (u: Uint8Array) => u.set([0x21, 0x10, 4, 0x60, 0x8c, 0x1c]) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } }), 0);
  }
  async flush() { await new Promise(r => setTimeout(r, 5)); }
  close() { this.state = 'closed'; }
}
const g = globalThis as Record<string, unknown>;
afterEach(() => { delete g.AudioEncoder; delete g.AudioData; times.length = 0; });

describe('書き出しの置き場 (PosSink)', () => {
  test('続けての書き出し、頭と終わりの塊の中の書き直しは受け、ほかは断る', async () => {
    const s = new PosSink(4);
    const head = new Uint8Array(1 << 20).fill(1);
    expect(s.write(0, head)).toBe(true);
    expect(s.write(1 << 20, new Uint8Array([2, 2, 2, 2, 3, 3]))).toBe(true);   // 終わりの塊 (4 バイト) が埋まって部品になる
    expect(s.write(5, new Uint8Array([9]))).toBe(true);   // 頭の書き直し
    expect(s.write((1 << 20) + 5, new Uint8Array([7]))).toBe(true);   // 終わりの塊の書き直し
    expect(s.write((1 << 20) + 1, new Uint8Array([7]))).toBe(false);   // 部品にした所は書き直せない
    expect(s.write((1 << 20) + 9, new Uint8Array([7]))).toBe(false);   // 終わりより先は飛ばせない
    const u = new Uint8Array(await s.blob('video/mp4').arrayBuffer());
    expect(u.length).toBe((1 << 20) + 6);
    expect([u[5], ...u.subarray(1 << 20)]).toEqual([9, 2, 2, 2, 2, 3, 7]);
  });
});

describe('部品', () => {
  test('使う WASI の関数は芯が代わりを渡すものだけ、符号化 (encoder) は入っていない', async () => {
    const m = await ffmpegModule();
    const im = WebAssembly.Module.imports(m).map(i => i.module + '.' + i.name);
    expect(im.filter(n => n.startsWith('env.'))).toEqual(['env.qd_read', 'env.qd_write']);
    expect(im.filter(n => !n.startsWith('env.')).every(n => n.startsWith('wasi_snapshot_preview1.'))).toBe(true);
    const ex = WebAssembly.Module.exports(m).map(e => e.name);
    for (const n of ['qd_rx_open', 'qd_rx_start', 'qd_rx_step', 'qd_rx_audio', 'qd_rx_finish', 'qd_rx_close']) expect(ex).toContain(n);
    expect(fs.readFileSync('rust/ffmpeg/configure-args.txt', 'utf8')).not.toMatch(/--enable-(encoder|gpl|version3|nonfree)/);
  });
});

describe.skipIf(!hasFfmpeg)('詰め替え (ffmpeg で作った見本)', () => {
  test('AAC の MPEG-TS: 映像も音も写し、時刻は 0 から', async () => {
    const r = await ffRemux(await ffmpegModule(), job(make(['-c:a', 'aac', '-f', 'mpegts'], 'a.ts'), { aac: true }));
    const b = await boxes(r.blob);
    expect(b.top).toEqual(['ftyp', 'free', 'mdat', 'moov']);
    expect(b.traks).toBe(2);
    expect(b.s).toContain('avc1');
    expect(b.s).toContain('mp4a');
    expect(r.notes).toEqual([]);
  }, 60000);
  test('AVCHD の形 (192 バイトの区切り・AC-3 5.1ch): AudioEncoder が無ければ音を省いて知らせる', async () => {
    const r = await ffRemux(await ffmpegModule(), job(make(['-c:a', 'ac3', '-ac', '6', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'], 'a.mts'), {}));
    expect((await boxes(r.blob)).traks).toBe(1);
    expect(r.notes.join()).toMatch(/AC-3.*無音/);
  }, 60000);
  test('AC-3 を PCM にして AudioEncoder に渡し、戻った区切りを AAC として入れる (時刻は 0 から進む)', async () => {
    g.AudioEncoder = FakeEncoder; g.AudioData = FakeData;
    const r = await ffRemux(await ffmpegModule(), job(make(['-c:a', 'ac3', '-ac', '6', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'], 'a.mts'), { aac: true }));
    expect(r.notes.join()).toMatch(/AC-3.*AAC に直して/);
    const b = await boxes(r.blob);
    expect(b.traks).toBe(2);
    expect(b.s).toContain('mp4a');
    const ts = times.slice(1);   // 最初の 1 つは、MP4 の頭に書く音の頭を受け取るための無音の試し
    expect(ts[0]).toBeLessThan(50000);
    expect(ts.filter((t, i) => i > 0 && t <= ts[i - 1])).toEqual([]);
    expect(ts[ts.length - 1]).toBeGreaterThan(1.8e6);
  }, 60000);
  test('BD の LPCM も PCM にして直す', async () => {
    g.AudioEncoder = FakeEncoder; g.AudioData = FakeData;
    const r = await ffRemux(await ffmpegModule(), job(make(['-c:a', 'pcm_bluray', '-ac', '2', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'], 'a.m2ts'), { aac: true }));
    expect(r.notes.join()).toMatch(/LPCM.*AAC に直して/);
  }, 60000);
  test('途中が欠けた MPEG-TS: 同期バイトが 1 つ壊れても、欠けた所から次のキーフレームまでを飛ばして最後まで詰め替える', async () => {
    const src = make(['-c:a', 'aac', '-f', 'mpegts'], 'a.ts', 3), n = src.length / 188, keep: Uint8Array[] = [];
    for (let i = 0; i < n; i++) if (!(i >= n * 0.4 && i < n * 0.4 + 30)) keep.push(src.subarray(i * 188, i * 188 + 188));
    const u = new Uint8Array(keep.length * 188);
    keep.forEach((k, i) => u.set(k, i * 188));
    u[Math.floor(keep.length * 0.6) * 188] = 0x00;
    const r = await ffRemux(await ffmpegModule(), job(u, { aac: true }));
    expect(r.notes.join()).toMatch(/壊れた所 \(\d+ か所\) を飛ばして/);
    expect((await boxes(r.blob)).traks).toBe(2);
  }, 60000);
  test('MP4 の AC-3 (DVD から作る途中の形) を直す (fixAc3Mp4 の道)', async () => {
    g.AudioEncoder = FakeEncoder; g.AudioData = FakeData;
    const r = await ffRemux(await ffmpegModule(), job(make(['-c:a', 'ac3', '-f', 'mp4'], 'a.mp4'), { aac: true }, 'mp4'));
    expect(r.notes.join()).toMatch(/AC-3.*AAC に直して/);
  }, 60000);
  test('映像の無いもの・MPEG-TS でないもの・中止は、決まった文で断る', async () => {
    const m = await ffmpegModule();
    await expect(ffRemux(m, job(new Uint8Array(4096), {}))).rejects.toThrow(/MPEG-TS の動画として読めません/);
    await expect(ffRemux(m, job(make(['-vn', '-c:a', 'aac', '-f', 'mpegts'], 'a.ts').slice(), {}))).rejects.toThrow(/映像が見つかりません/);
    const one = make(['-c:a', 'aac', '-qp', '0', '-f', 'mpegts'], 'a.ts', 3), big = new Uint8Array(one.length * 6);   // 1 MB 読むごとに進み具合を出す
    for (let i = 0; i < 6; i++) big.set(one, i * one.length);
    expect(big.length).toBeGreaterThan(2 << 20);
    await expect(ffRemux(m, { ...job(big, { aac: true }), progress: () => true })).rejects.toMatchObject({ kind: 'abort' });
  }, 60000);
});
