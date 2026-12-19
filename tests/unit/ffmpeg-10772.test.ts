// @vitest-environment happy-dom
// 【追加 0.10772】作り直した動画を MP4 にまとめる所 (formats/media/mp4-writer。FFmpeg の部品の qd_mux_*・qd_swr_*)。
// 見本の H.264・AAC は ffmpeg で作る (リポジトリに動画は入れない)。ffmpeg の無い PC では飛ばす。
// ブラウザーの VideoEncoder・AudioEncoder を通す道は tests/regress の mpeg1-smoke・mpeg2-smoke・video-smoke (Chrome) で確かめる。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, test } from 'vitest';
import { AudioTrackEncoder, Mp4Writer, audioBitrate, videoBitrate } from '../../src/app/formats/media/mp4-writer';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
function tmp(f: (dir: string) => Uint8Array) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-mux-'));
  try { return f(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function ff(args: string[], name: string) {
  return tmp(dir => {
    const out = path.join(dir, name);
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]);
    if (r.status !== 0) throw new Error(String(r.stderr));
    return new Uint8Array(fs.readFileSync(out));
  });
}
async function probe(b: Blob) {
  const d = new Uint8Array(await b.arrayBuffer());
  return JSON.parse(String(tmp(dir => {
    const f = path.join(dir, 'o.mp4');
    fs.writeFileSync(f, d);
    return new TextEncoder().encode(spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-count_packets', f], { encoding: 'utf8' }).stdout);
  }).reduce((s, c) => s + String.fromCharCode(c), '')));
}
/** Annex B の H.264 を、長さ前置きのコマと avcC に分ける (B フレームなし、1 コマ 1 スライス) */
function splitH264(u: Uint8Array) {
  const nals: Uint8Array[] = [];
  let s = -1;
  for (let i = 0; i + 3 <= u.length; i++) {
    if (u[i] === 0 && u[i + 1] === 0 && u[i + 2] === 1) {
      if (s >= 0) nals.push(u.subarray(s, i > 0 && u[i - 1] === 0 ? i - 1 : i));
      s = i + 3; i += 2;
    }
  }
  if (s >= 0) nals.push(u.subarray(s));
  let sps: Uint8Array | null = null, pps: Uint8Array | null = null;
  const frames: { d: Uint8Array; key: boolean }[] = [];
  for (const n of nals) {
    const t = n[0] & 31;
    if (t === 7) sps = n; else if (t === 8) pps = n;
    else if (t === 1 || t === 5) {
      const d = new Uint8Array(4 + n.length);
      new DataView(d.buffer).setUint32(0, n.length);
      d.set(n, 4);
      frames.push({ d, key: t === 5 });
    }
  }
  const avcC = new Uint8Array([1, sps![1], sps![2], sps![3], 0xFF, 0xE1, sps!.length >> 8, sps!.length & 255, ...sps!, 1, pps!.length >> 8, pps!.length & 255, ...pps!]);
  return { avcC, frames };
}
/** ADTS の AAC を生の区切りに */
function splitAdts(u: Uint8Array) {
  const out: Uint8Array[] = [];
  for (let p = 0; p + 7 <= u.length;) {
    const n = ((u[p + 3] & 3) << 11) | (u[p + 4] << 3) | (u[p + 5] >> 5), h = u[p + 1] & 1 ? 7 : 9;
    out.push(u.subarray(p + h, p + n));
    p += n;
  }
  return out;
}

describe('ビットレート (mediabunny と同じ式)', () => {
  test('とても高い > 高い、VP9 は H.264 より少ない、大きい画ほど多い', () => {
    expect(videoBitrate('avc', 1920, 1080, 'very-high')).toBeGreaterThan(videoBitrate('avc', 1920, 1080, 'high'));
    expect(videoBitrate('vp9', 1920, 1080, 'high')).toBeLessThan(videoBitrate('avc', 1920, 1080, 'high'));
    expect(videoBitrate('avc', 640, 480, 'high')).toBeLessThan(videoBitrate('avc', 1920, 1080, 'high'));
    expect([96000, 128000, 160000, 192000]).toContain(audioBitrate('aac', 2, 'high'));
  });
});

describe.skipIf(!hasFfmpeg)('Mp4Writer (FFmpeg の部品の mp4 の書き出し)', () => {
  test('H.264 と AAC を写してまとめる: 長さ・コマの数・画素の縦横比 (pasp)', async () => {
    const h264 = splitH264(ff(['-f', 'lavfi', '-i', 'testsrc2=size=720x480:rate=25', '-t', '2', '-c:v', 'libx264', '-bf', '0', '-g', '25', '-pix_fmt', 'yuv420p', '-f', 'h264'], 'v.h264'));
    const aac = splitAdts(ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '2', '-ac', '2', '-c:a', 'aac', '-f', 'adts'], 'a.aac'));
    expect(h264.frames.length).toBe(50);
    const mp4 = await Mp4Writer.create();
    try {
      const v = mp4.addVideo('avc', 720, 480, [32, 27]);
      const a = mp4.addAudio('aac', 48000, 2, null);
      // 頭がそろう前の区切りは溜めて、そろってから書く
      h264.frames.forEach((f, i) => { mp4.packet(v, f.d, i * 40000, 40000, f.key); if (i === 0) mp4.setDescription(v, h264.avcC); });
      aac.forEach((d, i) => { mp4.packet(a, d, Math.round(i * 1024 / 0.048), Math.round(1024 / 0.048), true); if (i === 0) mp4.setAudioFormat(a, 48000, 2, new Uint8Array([0x11, 0x90])); });
      const p = await probe(mp4.finish());
      const vs = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video'), as = p.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
      expect([vs.codec_name, vs.width, vs.height, vs.sample_aspect_ratio, Number(vs.nb_read_packets)]).toEqual(['h264', 720, 480, '32:27', 50]);
      expect([as.codec_name, Number(as.sample_rate), as.channels]).toEqual(['aac', 48000, 2]);
      expect(Number(p.format.duration)).toBeGreaterThan(1.9);
      expect(Number(p.format.duration)).toBeLessThan(2.2);
    } finally { mp4.close(); }
  }, 60000);
  test('区切りが 1 つも来なかった流れは書かない', async () => {
    const aac = splitAdts(ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1', '-ac', '2', '-c:a', 'aac', '-f', 'adts'], 'a.aac'));
    const mp4 = await Mp4Writer.create();
    try {
      mp4.addAudio('ac3', 48000, 2, null);
      const a = mp4.addAudio('aac', 48000, 2, new Uint8Array([0x11, 0x90]));
      aac.forEach((d, i) => mp4.packet(a, d, Math.round(i * 1024 / 0.048), Math.round(1024 / 0.048), true));
      const p = await probe(mp4.finish());
      expect(p.streams.map((s: { codec_name: string }) => s.codec_name)).toEqual(['aac']);
    } finally { mp4.close(); }
  }, 60000);
});

// 偽の AudioEncoder・AudioData (48 kHz に直した標本の数と時刻を確かめる)
const got: { ts: number; n: number }[] = [];
class FakeData { o: { timestamp: number; numberOfFrames: number; numberOfChannels: number; sampleRate: number; data: Float32Array }; constructor(o: FakeData['o']) { this.o = o; } close() {} }
class FakeEncoder extends EventTarget {
  encodeQueueSize = 0; state = 'unconfigured';
  cb: { output: (c: unknown, m?: unknown) => void };
  constructor(cb: FakeEncoder['cb']) { super(); this.cb = cb; }
  configure() { this.state = 'configured'; }
  encode(d: FakeData) {
    const { timestamp, numberOfFrames, numberOfChannels, sampleRate, data } = d.o;
    expect([numberOfChannels, sampleRate, data.length]).toEqual([2, 48000, numberOfFrames * 2]);
    got.push({ ts: timestamp, n: numberOfFrames });
    this.cb.output({ byteLength: 6, timestamp, duration: Math.round(numberOfFrames / 0.048), copyTo: (u: Uint8Array) => u.set([0x21, 0x10, 4, 0x60, 0x8c, 0x1c]) },
      { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } });
  }
  async flush() {}
  close() { this.state = 'closed'; }
}
const g = globalThis as Record<string, unknown>;
afterEach(() => { delete g.AudioEncoder; delete g.AudioData; got.length = 0; });

describe('AudioTrackEncoder (FFmpeg の swresample で 48 kHz の 2ch にしてから符号化)', () => {
  test('22.05 kHz の 1ch の s16 を 1 秒ずつ 2 回: 出る標本は約 96000、時刻は途切れない。0.5 秒飛んだら時刻を合わせ直す', async () => {
    g.AudioEncoder = FakeEncoder; g.AudioData = FakeData;
    const mp4 = await Mp4Writer.create();
    try {
      const enc = new AudioTrackEncoder(mp4, 'aac', { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
      const s = new Int16Array(22050).map((_, i) => Math.round(8000 * Math.sin(i / 10)));
      await enc.add(s, 1, 22050, 0);
      await enc.add(s, 1, 22050, 1);
      const n1 = got.reduce((a, b) => a + b.n, 0);
      await enc.add(new Float32Array(48000 * 2), 2, 48000, 2.5);
      await enc.close();
      const total = got.reduce((a, b) => a + b.n, 0);
      expect(Math.abs(total - 48000 * 3)).toBeLessThan(200);
      expect(n1).toBeGreaterThan(90000);
      for (let i = 1; i < got.length; i++) expect(got[i].ts).toBeGreaterThan(got[i - 1].ts);
      const jump = got.find(x => x.ts >= 2.4e6);
      expect(jump && Math.abs(jump.ts - 2.5e6)).toBeLessThan(1000);
      expect(Number((await probe(mp4.finish())).format.nb_streams)).toBe(1);
    } finally { mp4.close(); }
  }, 60000);
});
