// 【追加 0.3112】3GP の H.263・AMR の名前 (再生できない動画の知らせに出す、formats/media/avi の mp4SampleCodes)
// 見本は ffmpeg で作る (リポジトリに動画は入れない)。ffmpeg の無い PC では飛ばす。
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mp4SampleCodes } from '../../src/app/formats/media/avi';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-3gp-'));
describe.skipIf(!hasFfmpeg)('MP4・3GP の標本の記述', () => {
  test('H.263 と AMR の 3GP', async () => {
    const out = path.join(dir, 'h263.3gp');
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=176x144:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=8000',
      '-t', '1', '-c:v', 'h263', '-c:a', 'aac', out]);
    if (r.status !== 0) throw new Error(String(r.stderr));
    const m = await mp4SampleCodes(new Blob([fs.readFileSync(out)]));
    expect(m && m.brand.startsWith('3g')).toBe(true);
    expect(m!.codes).toEqual(expect.arrayContaining(['s263', 'mp4a']));
  });
  test('MP4 でないものは null', async () => {
    expect(await mp4SampleCodes(new Blob([new Uint8Array(100)]))).toBeNull();
  });
});
