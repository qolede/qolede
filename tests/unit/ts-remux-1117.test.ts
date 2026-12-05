// @vitest-environment happy-dom
// 【追加 0.1117】AVCHD の .mts・.m2ts (MPEG-TS) を MP4 に詰め替える (formats/media/ts-remux)。
// 見本の動画は ffmpeg で作る (リポジトリに動画は入れない)。ffmpeg の無い PC では、詰め替えの試験は飛ばす。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { BlobSink, TS_VIDEO_EXT, remuxTs } from '../../src/app/formats/media/ts-remux';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
function make(args: string[], name: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-ts-'));
  const out = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30000/1001',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...args, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  const b = new Blob([fs.readFileSync(out)]);
  fs.rmSync(dir, { recursive: true, force: true });
  return b;
}
const text = async (b: Blob) => new TextDecoder('latin1').decode(new Uint8Array(await b.arrayBuffer()));

describe('詰め替えの部品', () => {
  test('対象は .mts・.m2ts', () => {
    expect(['mts', 'MTS', 'm2ts'].every(e => TS_VIDEO_EXT.test(e))).toBe(true);
    expect(['ts', 'mp4', 'mpg'].some(e => TS_VIDEO_EXT.test(e))).toBe(false);
  });
  test('BlobSink: 続けての書き出しは部品に、最初の部品の中の書き直しは受け、ほかの位置は断る', async () => {
    const s = new BlobSink();
    s.write({ type: 'write', data: new Uint8Array([1, 2, 3, 4]), position: 0 });
    s.write({ type: 'write', data: new Uint8Array([5, 6]), position: 4 });
    s.write({ type: 'write', data: new Uint8Array([9, 9]), position: 1 });
    expect([...new Uint8Array(await s.blob('video/mp4').arrayBuffer())]).toEqual([1, 9, 9, 4, 5, 6]);
    expect(() => s.write({ type: 'write', data: new Uint8Array([0]), position: 4 })).toThrow();
  });
});

describe.skipIf(!hasFfmpeg)('MPEG-TS を MP4 に (ffmpeg で作った見本)', () => {
  test('AVCHD の形 (192 バイトの区切り・HDMV・AC-3): 映像は写し、AC-3 は省いて知らせる', async () => {
    const src = make(['-c:a', 'ac3', '-f', 'mpegts', '-mpegts_m2ts_mode', '1'], '00000.MTS');
    expect(new Uint8Array(await src.slice(0, 5).arrayBuffer())[4]).toBe(0x47);
    const r = await remuxTs(src);
    const s = await text(r.blob);
    expect(s).toContain('ftyp');
    expect(s).toContain('avc1');
    expect(s).not.toContain('ac-3');
    expect(r.notes.join()).toMatch(/AC-3.*無音/);
    const inp = new Input({ source: new BlobSource(r.blob), formats: ALL_FORMATS });
    expect(await inp.computeDuration()).toBeGreaterThan(1.9);
    const v = await inp.getPrimaryVideoTrack();
    expect([v!.displayWidth, v!.displayHeight]).toEqual([320, 240]);
  }, 60000);
  test('止める (stale) と AbortError', async () => {
    const src = make(['-an', '-f', 'mpegts'], 'plain.mts');
    await expect(remuxTs(src, { stale: () => true })).rejects.toMatchObject({ name: 'AbortError' });
  }, 60000);
  test('MPEG-TS でないものは断る', async () => {
    await expect(remuxTs(new Blob([new Uint8Array(4096)]))).rejects.toThrow(/MPEG-TS|映像/);
  });
});
