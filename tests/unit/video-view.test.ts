// @vitest-environment happy-dom
// 【追加 0.525】動画の部品: 長さの表記と、種類の見分け
import { describe, expect, it } from 'vitest';
import { formatDuration } from '../../src/app/formats/media/video-view';
import { getFileCategory, Icons } from '../../src/app/delivery/file-kinds';

describe('動画', () => {
  it('長さの表記', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(62.4)).toBe('1:02');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(Infinity)).toBe('');
    expect(formatDuration(NaN)).toBe('');
  });
  it('拡張子から動画と見分ける', () => {
    for (const e of ['mp4', 'webm', 'mov', 'wmv']) expect(getFileCategory(e)).toBe('video');
    expect(Icons.kindOf('工事状況.MP4')).toBe('video');
    expect(getFileCategory('ts')).not.toBe('video');
  });
});
