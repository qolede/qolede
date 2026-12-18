// 【追加 0.3461】MPEG-2 の動画の分け方 (formats/media/mpeg-ps) と、AC-3 の区切り・DVD の LPCM・形式の名前。
// 復号 (libmpeg2 の wasm) と MP4 への作り直しは煙試験 (tests/regress/mpeg2-smoke.mjs。見本は ffmpeg で作る)
import { describe, expect, test } from 'vitest';
import { Ac3Framer, PsDemuxer, lpcmToF32 } from '../../src/app/formats/media/mpeg-ps';
import { ac3Header } from './ref/mpeg-ps-ts';   // 【変更 0.9381】見出しの読みは rust/kernels に移した。凍結した TypeScript の版で決まりを確かめ、同じかは wasm-kernels-9381-mpeg が比べる
import type { PsAudioKind, PsLpcm } from '../../src/app/formats/media/mpeg-ps';

// MPEG-2 の包みの頭 (14 バイト、詰め物なし) と PES (MPEG-2 の見出し、PTS あり)
const PACK2 = [0, 0, 1, 0xBA, 0x44, 0, 4, 0, 4, 1, 1, 0x89, 0xC3, 0xF8];
const pts90k = (t: number) => { const v = Math.round(t * 90000); return [0x21 | ((v / 2 ** 29) & 0x0E), (v >> 22) & 0xFF, ((v >> 14) & 0xFE) | 1, (v >> 7) & 0xFF, ((v << 1) & 0xFE) | 1]; };
function pes2(id: number, payload: number[], t: number | null): number[] {
  const hdr = t === null ? [0x81, 0x00, 0] : [0x81, 0x80, 5, ...pts90k(t)];
  const len = hdr.length + payload.length;
  return [0, 0, 1, id, len >> 8, len & 0xFF, ...hdr, ...payload];
}
// MPEG-1 の包み (12 バイト) と PES (MPEG-1 の見出し)
const PACK1 = [0, 0, 1, 0xBA, 0x21, 0, 1, 0, 1, 0x80, 0x1B, 0x91];
function pes1(id: number, payload: number[]): number[] {
  const len = 1 + payload.length;
  return [0, 0, 1, id, len >> 8, len & 0xFF, 0x0F, ...payload];
}
function run(bytes: number[], cut = 0) {
  const v: number[] = [], a: { kind: PsAudioKind; b: number[]; lpcm: PsLpcm | null }[] = [], vp: (number | null)[] = [];
  const d = new PsDemuxer({ video(b, p) { v.push(...b); vp.push(p); }, audio(kind, b, _p, lpcm) { a.push({ kind, b: [...b], lpcm }); } });
  const u = new Uint8Array(bytes);
  if (cut) { d.push(u.subarray(0, cut)); d.push(u.subarray(cut)); } else d.push(u);
  d.end();
  return { v, a, vp, d };
}

describe('プログラムストリームを分ける', () => {
  const s = [...PACK2, ...pes2(0xE0, [0, 0, 1, 0xB3, 9, 9], 1), ...pes2(0xC0, [0xFF, 0xFD, 1, 2], 1.1),
    ...pes2(0xE0, [7, 8], null), ...pes2(0xE1, [5, 5], null), 0, 0, 1, 0xBE, 0, 3, 0xFF, 0xFF, 0xFF, 0, 0, 1, 0xB9];
  test('MPEG-2 の包み・PES: 映像は最初の 1 本だけ、音は MPEG Audio、時刻は秒', () => {
    const r = run(s);
    expect(r.v).toEqual([0, 0, 1, 0xB3, 9, 9, 7, 8]);
    expect(r.vp[0]).toBeCloseTo(1, 5);
    expect(r.a.map(x => [x.kind, ...x.b])).toEqual([['mpa', 0xFF, 0xFD, 1, 2]]);
    expect(r.d.skipped).toBe(0);
  });
  test('どこで切って渡しても同じ', () => {
    const all = run(s);
    for (let cut = 1; cut < s.length; cut++) {
      const r = run(s, cut);
      expect([r.v, r.a.map(x => x.b)], 'cut ' + cut).toEqual([all.v, all.a.map(x => x.b)]);
    }
  });
  test('MPEG-1 の包み・PES も読む', () => {
    const r = run([...PACK1, ...pes1(0xE0, [1, 2, 3]), ...PACK1, ...pes1(0xC0, [4])]);
    expect(r.v).toEqual([1, 2, 3]);
    expect(r.a[0].b).toEqual([4]);
  });
  test('DVD の私用ストリーム 1: AC-3 (80〜87) は頭 4 バイト、LPCM (A0〜A7) は頭 7 バイトを除き、LPCM の形を読む。字幕 (20) は使わない', () => {
    const ac3 = run([...PACK2, ...pes2(0xBD, [0x20, 9, 9], null), ...pes2(0xBD, [0x80, 1, 0, 1, 0x0B, 0x77, 5], null)]);
    expect(ac3.a).toEqual([{ kind: 'ac3', b: [0x0B, 0x77, 5], lpcm: null }]);
    const lp = run([...PACK2, ...pes2(0xBD, [0xA0, 1, 0, 1, 0, 0x01, 0x80, 0x12, 0x34], null)]);
    expect(lp.a[0].kind).toBe('lpcm');
    expect(lp.a[0].b).toEqual([0x12, 0x34]);
    expect(lp.a[0].lpcm).toEqual({ bits: 16, rate: 48000, channels: 2 });
  });
  test('壊れた所は読み飛ばして続きを読む', () => {
    const r = run([1, 2, 3, ...PACK2, 0, 0, 1, 0x05, ...pes2(0xE0, [6, 6], null)]);
    expect(r.v).toEqual([6, 6]);
    expect(r.d.skipped).toBeGreaterThan(0);
  });
  test('生の映像 (.m2v) はそのまま全部を映像に', () => {
    const r = run([0, 0, 1, 0xB3, 1, 2, 3, 4]);
    expect(r.v).toEqual([0, 0, 1, 0xB3, 1, 2, 3, 4]);
  });
});

describe('AC-3 の区切り', () => {
  // 48 kHz・192 kbps (frmsizecod 20)・2ch (acmod 2) の見出し
  const head = (fscod: number, frm: number, acmod: number) => [0x0B, 0x77, 0, 0, (fscod << 6) | frm, 8 << 3, acmod << 5];
  test('大きさ・速さ・音の数', () => {
    expect(ac3Header(new Uint8Array(head(0, 20, 2)), 0)).toEqual({ size: 768, rate: 48000, channels: 2 });
    expect(ac3Header(new Uint8Array(head(2, 20, 2)), 0)).toEqual({ size: 1152, rate: 32000, channels: 2 });
    expect(ac3Header(new Uint8Array(head(1, 0, 1)), 0)?.size).toBe(138);   // 44.1 kHz の 32 kbps は 69 語
    expect(ac3Header(new Uint8Array(head(1, 1, 1)), 0)?.size).toBe(140);   // 奇数は 1 語多い
    expect(ac3Header(new Uint8Array(head(3, 20, 2)), 0)).toBeNull();
  });
  test('5.1ch (acmod 7 と LFE)', () => {
    const h = head(0, 30, 7); h[6] |= 1;   // lfeon は acmod 7 のとき 7 バイト目の最下位
    expect(ac3Header(new Uint8Array(h), 0)?.channels).toBe(6);
  });
  test('区切りが PES をまたいでも 1 つに', () => {
    const f = [...head(0, 0, 2), ...new Array(128 - 7).fill(1)];   // 32 kbps は 128 バイト
    const fr = new Ac3Framer();
    expect(fr.push(new Uint8Array([...f, ...f.slice(0, 50)])).length).toBe(1);
    const two = fr.push(new Uint8Array(f.slice(50)));
    expect(two.length).toBe(1);
    expect([...two[0].bytes]).toEqual(f);
  });
});

describe('DVD の LPCM', () => {
  test('16 ビット 2ch は大きい方が先', () => {
    const x = lpcmToF32(new Uint8Array([0x40, 0x00, 0xC0, 0x00]), { bits: 16, rate: 48000, channels: 2 });
    expect([...x]).toEqual([0.5, -0.5]);
  });
  test('1ch は左右に同じ値', () => {
    expect([...lpcmToF32(new Uint8Array([0x20, 0x00]), { bits: 16, rate: 48000, channels: 1 })]).toEqual([0.25, 0.25]);
  });
  test('24 ビットは 2 標本ずつの上位 16 ビット', () => {
    // 2 標本 × 2ch の上位 16 ビット (8 バイト) + 下位 8 ビット × 4 (4 バイト)
    const x = lpcmToF32(new Uint8Array([0x40, 0, 0x20, 0, 0x10, 0, 0x08, 0, 1, 2, 3, 4]), { bits: 24, rate: 48000, channels: 2 });
    expect([...x]).toEqual([0.5, 0.25, 0.125, 0.0625]);
  });
});
