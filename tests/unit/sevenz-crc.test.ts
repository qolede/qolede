// @vitest-environment happy-dom
// 【追加】7z の中身の CRC。中身の壊れた書庫を「取れた」にしない (zesven の順に読む道は CRC を確かめず、化けた中身が出た)
import { describe, expect, it } from 'vitest';
import '../../src/common/wasm/sevenz-pack';
import { sevenzExtract } from '../../src/common/archive/sevenz';

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b: number[]) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const le = (n: number, k: number) => Array.from({ length: k }, (_, i) => Math.floor(n / 256 ** i) % 256);

/** 詰めた流れ 1 本・方式 1 つ・ファイル 1 つ (a.bin) の .7z。crcOf は目次に書く CRC の元 */
function make(method: number[], pack: number[], crcOf: number[], props?: number[]) {
  const coder = [method.length | (props ? 0x20 : 0), ...method, ...(props ? [props.length, ...props] : [])];
  const name = [...'a.bin\0'].flatMap(c => le(c.charCodeAt(0), 2));
  const head = [1, 4, 6, 0, 1, 9, pack.length, 0, 7, 0x0B, 1, 0, 1, ...coder, 0x0C, crcOf.length, 0x0A, 1, ...le(crc(crcOf), 4), 0, 8, 0, 0,
    5, 1, 0x11, name.length + 1, 0, ...name, 0, 0];
  const start = [...le(pack.length, 8), ...le(head.length, 8), ...le(crc(head), 4)];
  return Uint8Array.from([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0, 4, ...le(crc(start), 4), ...start, ...pack, ...head]);
}
const DATA = [...new TextEncoder().encode('測点 No.1 地盤高 12.30')];
const BAD = DATA.map((x, i) => (i === 7 ? x ^ 1 : x));
const zstd = (d: number[]) => [0x28, 0xB5, 0x2F, 0xFD, 0x20, d.length, ...le(d.length << 3 | 1, 3), ...d];   // 圧縮しない塊 1 つの Zstandard
const run = async (b: Uint8Array) => (await sevenzExtract(b, 1 << 20, 1 << 20)).map(o => [o.why, [...o.data]]);

describe('7z の中身の CRC', () => {
  it('無圧縮', async () => {
    expect(await run(make([0], DATA, DATA))).toEqual([[0, DATA]]);
    expect(await run(make([0], BAD, DATA))).toEqual([[1, []]]);
  });
  it('Zstandard (塊を自分で展開する道)', async () => {
    expect(await run(make([4, 0xF7, 0x11, 1], zstd(DATA), DATA))).toEqual([[0, DATA]]);
    expect(await run(make([4, 0xF7, 0x11, 1], zstd(BAD), DATA))).toEqual([[1, []]]);
  });
});

// 見出しの辞書の大きさが 4 GB でも、出る大きさより大きくは確保しない (sevenz-rust2 の used_dict_size。見直し 5 セット目の直しと同じ守り)
describe('7z の見出しの大きな辞書', () => {
  const lzma2 = (d: number[]) => [1, ...[(d.length - 1) >> 8, (d.length - 1) & 255], ...d, 0];   // 圧縮しない塊 1 つの LZMA2
  it('LZMA2 の辞書 4 GB', async () => {
    expect(await run(make([0x21], lzma2(DATA), DATA, [40]))).toEqual([[0, DATA]]);
  });
  it('LZMA の辞書 4 GB (壊れた中身でも止まらない)', async () => {
    const out = await run(make([3, 1, 1], [0, 0, 0, 0, 0, 0, 0, 0], DATA, [0x5D, 255, 255, 255, 255]));
    expect(out).toEqual([[1, []]]);
  });
});
