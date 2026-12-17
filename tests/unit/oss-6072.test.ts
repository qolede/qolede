// 0.6072 全対応形式の OSS との突き合わせ 5 回目: 音声の方式と中の情報 (music-metadata が読む所と比べた)
// 期待の値は ffmpeg で作った見本を ffprobe で読んだ値と照らした (WAV の INFO・bext、ID3v2.3・2.4、FLAC の Vorbis コメント)
import { describe, it, expect } from 'vitest';
import { AudioTags, mpaHeader } from '../../src/app/formats/media/audio-tags';

const enc = new TextEncoder();
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (id: string, body: number[]) => [...enc.encode(id), ...le32(body.length), ...body, ...(body.length & 1 ? [0] : [])];
const SJIS_GENBA = [0x8c, 0xbb, 0x8f, 0xea];   // 「現場」の Shift_JIS
const asMap = (rows: [string, string][]) => Object.fromEntries(rows);

function wav(): Uint8Array {
  const fmt = [1, 0, 1, 0, ...le32(44100), ...le32(88200), 2, 0, 16, 0];
  const info = [...enc.encode('INFO'), ...chunk('INAM', [...enc.encode('打合せ'), 0]), ...chunk('IART', [...SJIS_GENBA, 0]), ...chunk('ICRD', [...enc.encode('2026-12-17'), 0])];
  const bext = new Array(602).fill(0);
  enc.encode('Field rec').forEach((c, i) => { bext[i] = c; });
  enc.encode('ZOOM H5').forEach((c, i) => { bext[256 + i] = c; });
  enc.encode('2026-12-0110-20-30').forEach((c, i) => { bext[320 + i] = c; });
  // data の後ろに LIST を置く (録音機はよく後ろに書く)
  const body = [...enc.encode('WAVE'), ...chunk('fmt ', fmt), ...chunk('bext', bext), ...chunk('data', new Array(100).fill(0)), ...chunk('LIST', info)];
  return Uint8Array.from([...enc.encode('RIFF'), ...le32(body.length), ...body]);
}

describe('WAV', () => {
  it('方式・INFO (Shift_JIS も)・bext を読む', async () => {
    const r = await AudioTags.read(new Blob([wav()]), 'a.wav');
    const m = asMap(r!.rows);
    expect(m['音声の方式']).toBe('WAV (PCM)・44.1 kHz・モノラル・16 ビット・706 kbps');
    expect(m['題名']).toBe('打合せ');
    expect(m['作者']).toBe('現場');
    expect(m['録音・作成の日付']).toBe('2026-12-01 10:20:30');   // bext が先にあるのでそちら
    expect(m['説明']).toBe('Field rec');
    expect(m['録音した機械・人']).toBe('ZOOM H5');
  });
  it('壊れた (途中で切れた) WAV でも例外を投げない', async () => {
    const r = await AudioTags.read(new Blob([wav().subarray(0, 40)]), 'a.wav');
    expect(r?.rows.length ?? 0).toBeGreaterThanOrEqual(0);
  });
});

function id3v23(frames: number[][]): number[] {
  const body = frames.flat();
  const size = body.length;
  return [...enc.encode('ID3'), 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127, ...body];
}
const frame = (id: string, body: number[]) => [...enc.encode(id), ...be32(body.length), 0, 0, ...body];
const utf16 = (s: string) => { const o = [0xff, 0xfe]; for (const c of s) { const u = c.charCodeAt(0); o.push(u & 255, u >> 8); } return o; };
const MPA = [0xff, 0xfb, 0x90, 0xc0];   // MPEG-1 Layer III 128 kbps 44.1 kHz モノラル

describe('MP3', () => {
  it('ID3v2.3 の文字の枠 (UTF-16・Shift_JIS)・COMM・TYER+TDAT と最初の区切り', async () => {
    const tag = id3v23([
      frame('TIT2', [1, ...utf16('題名テスト'), 0, 0]),
      frame('TPE1', [0, ...SJIS_GENBA]),
      frame('TYER', [0, ...enc.encode('2026')]),
      frame('TDAT', [0, ...enc.encode('1712')]),
      frame('COMM', [1, ...enc.encode('jpn'), 0xff, 0xfe, 0, 0, ...utf16('こめんと')]),
    ]);
    const r = await AudioTags.read(new Blob([Uint8Array.from([...tag, ...MPA, ...new Array(400).fill(0)])]), 'c.mp3');
    const m = asMap(r!.rows);
    expect(m['音声の方式']).toBe('MP3 (MPEG-1 Layer III)・44.1 kHz・モノラル・128 kbps (最初の区切り)');
    expect(m['題名']).toBe('題名テスト');
    expect(m['作者']).toBe('現場');
    expect(m['コメント']).toBe('こめんと');
    expect(m['録音・作成の日付']).toBe('2026-12-17');
  });
  it('TXXX の comment (ffmpeg が書く形)', async () => {
    const tag = id3v23([frame('TXXX', [3, ...enc.encode('comment'), 0, ...enc.encode('メモ')])]);
    const r = await AudioTags.read(new Blob([Uint8Array.from([...tag, ...MPA])]), 'x.mp3');
    expect(asMap(r!.rows)['コメント']).toBe('メモ');
  });
  it('ID3v2 が無ければ ID3v1 (末尾 128 バイト)', async () => {
    const v1 = new Array(128).fill(0);
    enc.encode('TAG').forEach((c, i) => { v1[i] = c; });
    enc.encode('Old title').forEach((c, i) => { v1[3 + i] = c; });
    enc.encode('1999').forEach((c, i) => { v1[93 + i] = c; });
    const r = await AudioTags.read(new Blob([Uint8Array.from([...MPA, ...new Array(200).fill(0), ...v1])]), 'y.mp3');
    const m = asMap(r!.rows);
    expect(m['題名']).toBe('Old title');
    expect(m['録音・作成の日付']).toBe('1999');
  });
  it('MPEG-2 Layer III 22.05 kHz の区切り', () => {
    expect(mpaHeader(Uint8Array.from([0, 0xff, 0xf3, 0x80, 0xc4]), 0)).toEqual({ ver: 'MPEG-2', layer: 3, kbps: 64, rate: 22050, mono: true });
  });
});

describe('FLAC', () => {
  it('STREAMINFO と Vorbis コメント', async () => {
    // 96 kHz・2 ch・24 ビット: 周波数 20 ビット、ch-1 3 ビット、bits-1 5 ビット
    const rate = 96000, ch = 2, bits = 24;
    const si = new Array(34).fill(0);
    si[10] = rate >> 12; si[11] = (rate >> 4) & 255; si[12] = ((rate & 15) << 4) | ((ch - 1) << 1) | ((bits - 1) >> 4); si[13] = ((bits - 1) & 15) << 4;
    const vend = enc.encode('x'), c1 = enc.encode('TITLE=FLAC題'), c2 = enc.encode('DATE=2025-01-02');
    const vc = [...le32(vend.length), ...vend, ...le32(2), ...le32(c1.length), ...c1, ...le32(c2.length), ...c2];
    const flac = [...enc.encode('fLaC'), 0, 0, 0, 34, ...si, 0x84, (vc.length >> 16) & 255, (vc.length >> 8) & 255, vc.length & 255, ...vc];
    const r = await AudioTags.read(new Blob([Uint8Array.from(flac)]), 'e.flac');
    const m = asMap(r!.rows);
    expect(m['音声の方式']).toBe('FLAC・96 kHz・ステレオ・24 ビット');
    expect(m['題名']).toBe('FLAC題');
    expect(m['録音・作成の日付']).toBe('2025-01-02');
  });
});
