// @vitest-environment happy-dom
// 【追加 0.12323】7z の中の Zstandard (方式 04F71101)。前に BCJ・Delta が付いた形も。書庫はその場で組み立てる
import { describe, expect, test } from 'vitest';
import '../../src/common/wasm/sevenz-pack';
import { sevenzList } from '../../src/common/archive/sevenz';
import { readArchive } from '../../src/common/archive/archive';

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b: number[]) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const le = (n: number, k: number) => Array.from({ length: k }, (_, i) => Math.floor(n / 256 ** i) % 256);
/** 圧縮しない塊 1 つの Zstandard */
const zstd = (d: number[]) => [0x28, 0xB5, 0x2F, 0xFD, 0x20, d.length, ...le(d.length << 3 | 1, 3), ...d];
/** 中身 1 つの .7z。pre は Zstandard の後に通す前処理 (方式の番号と設定) */
function make(plain: number[], coded: number[], pre?: { id: number[]; props?: number[] }) {
  const pack = zstd(coded);
  const coder = (id: number[], p?: number[]) => [id.length | (p ? 0x20 : 0), ...id, ...(p ? [p.length, ...p] : [])];
  const folder = pre ? [2, ...coder(pre.id, pre.props), ...coder([4, 0xF7, 0x11, 1]), 0, 1] : [1, ...coder([4, 0xF7, 0x11, 1])];   // つなぎ: 前処理の入口 ← Zstandard の出口
  const name = [...'a.bin\0'].flatMap(c => le(c.charCodeAt(0), 2));
  const head = [1, 4, 6, 0, 1, 9, pack.length, 0, 7, 0x0B, 1, 0, ...folder, 0x0C, ...(pre ? [plain.length] : []), plain.length, 0x0A, 1, ...le(crc(plain), 4), 0, 8, 0, 0,
    5, 1, 0x11, name.length + 1, 0, ...name, 0, 0];
  const start = [...le(pack.length, 8), ...le(head.length, 8), ...le(crc(head), 4)];
  return Uint8Array.from([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0, 4, ...le(crc(start), 4), ...start, ...pack, ...head]);
}
const read = async (b: Uint8Array) => {
  const r = await readArchive(new File([b as BlobPart], 'x.7z', { lastModified: 1 }), 'x.7z');
  return Promise.all(r.files.map(async f => [f.customPath, [...new Uint8Array(await f.arrayBuffer())]] as const));
};
const DATA = [...new TextEncoder().encode('測点 No.1 地盤高 12.30')];

describe('7z の Zstandard (0.12323)', () => {
  test('前処理なし', async () => {
    const b = make(DATA, DATA);
    expect((await sevenzList(b)).map(e => [e.name, e.size])).toEqual([['a.bin', DATA.length]]);
    expect(await read(b)).toEqual([['x.7z/a.bin', DATA]]);
  });
  test('x86 の BCJ: CALL の先が相対に戻る', async () => {
    const plain = [...Array(10).fill(0x90), 0xE8, 0x10, 0, 0, 0, ...Array(10).fill(0x90)];
    const coded = plain.slice(); coded[11] = 0x10 + 15;   // 位置 10 の CALL の次は 15
    expect(await read(make(plain, coded, { id: [3, 3, 1, 3] }))).toEqual([['x.7z/a.bin', plain]]);
  });
  test('Delta', async () => {
    const plain = [10, 20, 12, 22, 15, 25], coded = [10, 20, 2, 2, 3, 3];
    expect(await read(make(plain, coded, { id: [3], props: [1] }))).toEqual([['x.7z/a.bin', plain]]);
  });
  test('壊れた中身は取り出せない', async () => {
    const b = make(DATA, DATA); b[32 + 12] ^= 1;
    const r = await readArchive(new File([b as BlobPart], 'x.7z', { lastModified: 1 }), 'x.7z').catch(e => e);
    expect(r instanceof Error || r.notes.length > 0 || r.files.length === 0).toBe(true);
  });
});
