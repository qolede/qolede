// 【追加 0.1110】LZH の古い方式 -lh1- (LHarc 1.x) と -lh4- (辞書 4 KB) の展開
import { describe, expect, it } from 'vitest';
import { lzhEntries, readArchive } from '../../src/common/archive/archive';
import { lh1Decode, lh5Decode } from '../../src/common/archive/lh5';
import { buildLzh, lh1Encode, lhEncode } from '../fixtures/lzh-make.mjs';

const B = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
const text = (n: number) => { let s = ''; for (let i = 0; s.length < n; i++) s += '測点 No.' + (i % 37) + ' 地盤高 ' + (12.3 + (i % 11)).toFixed(2) + '\n'; return B(s.slice(0, n)); };
let seed = 7;
const noise = (n: number) => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
const fileOf = (u: Uint8Array, name: string) => new File([u], name);

describe('-lh1-', () => {
  it('往復 (一致の多い中身・ばらばらの中身・空・1 バイト)', () => {
    for (const d of [text(20000), noise(3000), new Uint8Array(0), B('a')]) expect(same(lh1Decode(lh1Encode(d), d.length), d)).toBe(true);
  });
  it('頻度の上限 (32,768) を越えて木を組み直しても読める', () => {
    const d = new Uint8Array([...noise(40000), ...text(5000)]);
    expect(same(lh1Decode(lh1Encode(d), d.length), d)).toBe(true);
  });
  it('最初の辞書は空白 (0x20) で、そこを指す一致も読める', () => {
    const d = B('    ABC    ABC        ');
    const enc = lh1Encode(d, true);
    expect(same(lh1Decode(enc, d.length), d)).toBe(true);
  });
  it('途中で切れていれば断る', () => {
    const d = text(5000), enc = lh1Encode(d);
    expect(() => lh1Decode(enc.subarray(0, enc.length >> 1), d.length)).toThrow(/展開できませんでした/);
  });
});

describe('-lh4-', () => {
  it('往復 (辞書 4 KB: 距離の符号の記号は 13)', () => {
    for (const d of [text(30000), noise(5000), B('a')]) expect(same(lh5Decode(lhEncode(d, 4), d.length, { np: 13, pbit: 4 }), d)).toBe(true);
  });
});

describe('書庫から取り出す', () => {
  it('-lh1-・-lh4- の中身を取り出し、CRC を確かめる', async () => {
    const a = text(9000), b = noise(2000);
    const lzh = buildLzh([{ name: ascii('old1.txt'), data: a, method: 'lh1', level: 0 }, { name: ascii('old4.bin'), data: b, method: 'lh4', level: 1 }]);
    const e = lzhEntries(lzh);
    expect(e.map(x => x.bad)).toEqual([undefined, undefined]);
    const r = await readArchive(fileOf(lzh, '古い.lzh'), '古い.lzh');
    const got = await Promise.all(r.files.map(async f => new Uint8Array(await f.arrayBuffer())));
    expect(same(got[0], a) && same(got[1], b)).toBe(true);
    expect(r.notes.join('。')).not.toContain('取り出せなかった');
  });
});
