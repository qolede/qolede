// 0.3931 (誤り・安定 8): 映像が MPEG-2 の MPEG-TS と、頭が切れたプログラムストリームを読む
import { describe, it, expect } from 'vitest';
import { PsDemuxer, AdtsFramer } from '../../src/app/formats/media/mpeg-ps';
import { adtsHeader } from './ref/mpeg-ps-ts';   // 【変更 0.9381】見出しの読みは rust/kernels に移した (同じかは wasm-kernels-9381-mpeg)
import { mpegPsStart, tsPacketSize, tsProbe, tsIsMpegVideo } from '../../src/app/formats/media/mpeg-kind';

/** 188 バイトの区切りを 1 つ (中身は 184 バイトまで。足りなければ適応欄で詰める) */
function pkt(pid: number, start: boolean, payload: number[]): number[] {
  const out = [0x47, (start ? 0x40 : 0) | (pid >> 8), pid & 0xFF];
  const pad = 184 - payload.length;
  if (pad <= 0) return [...out, 0x10, ...payload.slice(0, 184)];
  if (pad === 1) return [...out, 0x30, 0, ...payload];
  return [...out, 0x30, pad - 1, 0x00, ...new Array(pad - 2).fill(0xFF), ...payload];
}
function section(tableId: number, body: number[]): number[] {
  const len = body.length + 5 + 4;
  return [0, tableId, 0xB0 | (len >> 8), len & 0xFF, 0, 1, 0xC1, 0, 0, ...body, 0, 0, 0, 0];
}
const pat = () => pkt(0, true, section(0x00, [0, 1, 0xE1, 0x00]));
const pmt = (vtype: number, atype: number) => pkt(0x100, true, section(0x02, [0xE1, 0x01, 0xF0, 0x00, vtype, 0xE1, 0x01, 0xF0, 0x00, atype, 0xE1, 0x02, 0xF0, 0x00]));
const pes = (id: number, pts: number, data: number[]) => {
  const p = [0x21 | ((pts >> 29) & 0x0E), (pts >> 22) & 0xFF, ((pts >> 14) & 0xFE) | 1, (pts >> 7) & 0xFF, ((pts << 1) & 0xFE) | 1];
  return [0, 0, 1, id, 0, 0, 0x80, 0x80, 5, ...p, ...data];
};
const adts = (payload: number[]) => {
  const size = payload.length + 7;   // AAC LC・48 kHz・2 ch
  return [0xFF, 0xF1, (1 << 6) | (3 << 2) | 0, (2 << 6) | (size >> 11), (size >> 3) & 0xFF, ((size & 7) << 5) | 0x1F, 0xFC, ...payload];
};
const video = [0, 0, 1, 0xB3, 0x14, 0, 0xF0, 0x13, 0xFF, 0xFF, 0xE0, 0x18, 0, 0, 1, 0xB5, 0x14];

describe('MPEG-TS の映像と音を分ける', () => {
  const ts = new Uint8Array([...pat(), ...pmt(0x02, 0x0F), ...pkt(0x101, true, pes(0xE0, 90000, video)), ...pkt(0x102, true, pes(0xC0, 90000 + 900, adts([1, 2, 3, 4]))), ...pkt(0x101, false, [9, 9, 9])]);
  it('番組の表から映像 (MPEG-2) と音 (AAC) の PID を読む', () => {
    expect(tsPacketSize(ts)).toBe(188);
    const st = tsProbe(ts);
    expect(st).toEqual({ videoPid: 0x101, videoType: 0x02, audioPid: 0x102, audioKind: 'aac' });
    expect(tsIsMpegVideo(st)).toBe(true);
    expect(tsIsMpegVideo({ ...st!, videoType: 0x1B })).toBe(false);   // H.264 は今までどおり詰め替える (0.10771 から FFmpeg の部品)
  });
  it('区切りの中身を順に返し、時刻は PES の見出しから。どこで切って渡しても同じ', () => {
    for (const step of [1, 7, 188, 189, ts.length]) {
      const v: number[] = [], a: number[] = [], vpts: (number | null)[] = [];
      const d = new PsDemuxer({ video(b, p) { v.push(...b); vpts.push(p); }, audio(k, b) { expect(k).toBe('aac'); a.push(...b); } });
      for (let i = 0; i < ts.length; i += step) d.push(ts.subarray(i, i + step));
      d.end();
      expect(v).toEqual([...video, 9, 9, 9]);
      expect(vpts).toEqual([1, null]);
      expect(a).toEqual(adts([1, 2, 3, 4]));
      expect(d.audioKind).toBe('aac');
      expect(d.skipped).toBe(0);
    }
  });
  it('BDAV (.m2ts) の 192 バイトの区切りも', () => {
    const m2ts: number[] = [];
    for (let i = 0; i < ts.length; i += 188) m2ts.push(0, 0, 0, i / 188, ...ts.subarray(i, i + 188));
    const u = new Uint8Array(m2ts);
    expect(tsPacketSize(u)).toBe(192);
    expect(tsProbe(u)?.audioKind).toBe('aac');
    const v: number[] = [];
    const d = new PsDemuxer({ video(b) { v.push(...b); }, audio() {} });
    d.push(u); d.end();
    expect(v).toEqual([...video, 9, 9, 9]);
  });
  it('同期が外れた所は読み飛ばし、次の区切りから続ける', () => {
    const broken = new Uint8Array([...ts.subarray(0, 376 + 188), 1, 2, 3, ...ts.subarray(376 + 188)]);
    const a: number[] = [];
    const d = new PsDemuxer({ video() {}, audio(_k, b) { a.push(...b); } });
    d.push(broken); d.end();
    expect(a).toEqual(adts([1, 2, 3, 4]));
    expect(d.skipped).toBe(3);
  });
  it('MPEG Audio・AC-3 の種類', () => {
    expect(tsProbe(new Uint8Array([...pat(), ...pmt(0x02, 0x04), ...pkt(0x101, false, [])]))?.audioKind).toBe('mpa');
    expect(tsProbe(new Uint8Array([...pat(), ...pmt(0x01, 0x81), ...pkt(0x101, false, [])]))?.audioKind).toBe('ac3');
  });
});

describe('AAC の ADTS', () => {
  it('見出しから AudioSpecificConfig (LC・48 kHz・2 ch = 11 90) を作り、中身だけを返す', () => {
    const h = adtsHeader(new Uint8Array(adts([5, 6])), 0)!;
    expect([h.rate, h.channels, h.head, h.size]).toEqual([48000, 2, 7, 9]);
    expect([...h.config]).toEqual([0x11, 0x90]);
    const f = new AdtsFramer();
    const all = new Uint8Array([...adts([5, 6]), ...adts([7])]);
    expect(f.push(all.subarray(0, 12)).map(x => [...x.bytes])).toEqual([[5, 6]]);
    expect(f.push(all.subarray(12)).map(x => [...x.bytes])).toEqual([[7]]);
  });
});

describe('頭が切れたプログラムストリーム', () => {
  const pack = [0, 0, 1, 0xBA, 0x44, 0, 4, 0, 4, 1, 1, 0x89, 0xC3, 0xF8];
  it('頭の中の MPEG-2 の包みの見出し (後ろに PES が続くもの) の位置', () => {
    const h = new Uint8Array([7, 7, 0, 0, 1, 0xE0, 3, 3, ...pack, 0, 0, 1, 0xE0, 0, 3, 0x80, 0, 0, ...new Array(20).fill(0)]);
    expect(mpegPsStart(h, h.length)).toBe(8);
    expect(mpegPsStart(h, 8)).toBe(-1);
    // 包みの見出しの形だけ (後ろが続かない) は見ない
    expect(mpegPsStart(new Uint8Array([...pack, 1, 2, 3, 4, ...new Array(20).fill(0)]), 64)).toBe(-1);
  });
});
