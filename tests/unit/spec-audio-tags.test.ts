// ID3v2.4 の枠の非同期化・長さの表示、ID3v1.0 の 30 字のコメント、RF64 の data の後ろの塊
import { describe, expect, test } from 'vitest';
import { AudioTags } from '../../src/app/formats/media/audio-tags';

const enc = (s: string) => Array.from(new TextEncoder().encode(s));
const sync = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const read = async (b: number[], name: string) => Object.fromEntries((await AudioTags.read(new Blob([Uint8Array.from(b)]), name))!.rows);
const mp3 = [0xff, 0xfb, 0x90, 0x00, ...new Array(200).fill(0)];

describe('音声のタグ', () => {
  test('ID3v2.4: 枠ごとの非同期化と長さの表示', async () => {
    // UTF-16 の BOM FF FE は非同期化で FF 00 FE になる
    const text = [1, 0xff, 0x00, 0xfe, 0x42, 0x30];
    const body = [...sync(5), ...text];
    const frame = [...enc('TIT2'), ...sync(body.length), 0, 0x03, ...body];
    const rows = await read([...enc('ID3'), 4, 0, 0, ...sync(frame.length), ...frame, ...mp3], 'a.mp3');
    expect(rows['題名']).toBe('あ');
  });
  test('ID3v1.0 の 30 字のコメント', async () => {
    const c = 'abcdefghijklmnopqrstuvwxyz1234';
    const tag = [...enc('TAG'), ...new Array(94).fill(0), ...enc(c), 0];
    expect((await read([...mp3, ...tag], 'a.mp3'))['コメント']).toBe(c);
  });
  test('RF64: ds64 の大きさで data を飛ばして後ろの塊を読む', async () => {
    const chunk = (id: string, b: number[], len = b.length) => [...enc(id), ...le32(len), ...b];
    const fmt = [1, 0, 1, 0, ...le32(8000), ...le32(16000), 2, 0, 16, 0];
    const info = [...enc('INFO'), ...chunk('INAM', enc('tail\0\0'))];
    const b = [...enc('RF64'), ...le32(0xffffffff), ...enc('WAVE'),
      ...chunk('ds64', [...le32(0), ...le32(0), ...le32(4), ...le32(0), ...new Array(12).fill(0)]),
      ...chunk('fmt ', fmt), ...chunk('data', [0, 0, 0, 0], 0xffffffff), ...chunk('LIST', info)];
    expect((await read(b, 'a.wav'))['題名']).toBe('tail');
  });
});
