// 【追加 0.9401】zip-wasm-compare.mjs が Chrome の中で動かす所 (rolldown でまとめる)。
// ZIP の Deflate の展開を、部品 (rust/kernels の zip_inflate) と 0.9400 までの道 (ブラウザー内蔵の DecompressionStream) で比べる。
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';
import { ZipReader } from '../../src/common/archive/zip';
import type { ZipEntry } from '../../src/common/archive/zip';
import { inflateStreamTs } from '../unit/ref/zip-inflate-ts';

const w = window as any;
w.provide = (b64: string) => provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>);
const outcome = (f: () => Uint8Array | Promise<Uint8Array>): Promise<string> =>
  Promise.resolve().then(f).then(r => {
    if (!r) return 'null';
    let h = 0x811c9dc5;
    for (let i = 0; i < r.length; i++) h = Math.imul(h ^ r[i], 16777619);
    return 'ok ' + r.length + ' ' + (h >>> 0).toString(16);
  }, e => 'ERR ' + e.constructor.name + ' ' + e.message + ((e as any).tooLarge ? ' tooLarge' : ''));
/** 1 つの圧縮データを、読み方 (全体・先頭だけ・上限) ごとに比べる。違いの説明の並び (同じなら空) */
w.cmp = async (b64: string, uSize: number, crc: number | null): Promise<string[]> => {
  const raw = base64ToBytes(b64);
  const entry: ZipEntry = { name: 'x', method: 8, cSize: raw.length, uSize, lho: 0, encrypted: false, ...(crc === null ? {} : { crc }) };
  const bad: string[] = [];
  // 壊れたデータ (終わりまで展開すると壊れている・途中で切れている・後ろに余分なバイト) か
  const BROKEN = 'ERR FormatError ZIP 書庫の中身が壊れているか、途中で切れていて展開できません (x)。';
  const corrupt = (await outcome(() => ZipReader._inflateKernels(raw, { ...entry, uSize: 0 }, 0, 0))) === BROKEN;
  let allowed = 0;
  for (const [want, maxBytes] of [[0, 0], [1, 0], [100, 0], [4096, 0], [0, 50], [0, 100000]]) {
    const a = await outcome(() => inflateStreamTs(raw, entry, want, maxBytes));
    const b = await outcome(() => ZipReader._inflateKernels(raw, entry, want, maxBytes));
    if (a === b) continue;
    // 決めた違い: 壊れたデータは、今は必ず「壊れている」。前は内蔵の展開の区切り (64 KB ずつ) しだいで、先頭だけ読めたり、
    // 上限を超えた知らせになったりした
    if (corrupt && b === BROKEN && (a.startsWith('ok ') || a.includes('tooLarge') || a.includes('記録と合いません'))) { allowed++; continue; }
    bad.push(`want=${want} max=${maxBytes} uSize=${uSize}\n  前 ${a}\n  今 ${b}`);
  }
  if (allowed) bad.unshift('allowed:' + allowed);
  return bad;
};
/** 速さ (ミリ秒、n 回の平均) */
w.bench = async (b64: string, uSize: number, n: number) => {
  const raw = base64ToBytes(b64);
  const entry: ZipEntry = { name: 'x', method: 8, cSize: raw.length, uSize, lho: 0, encrypted: false };
  const time = async (f: () => unknown) => { await f(); const t0 = performance.now(); for (let i = 0; i < n; i++) await f(); return (performance.now() - t0) / n; };
  return { stream: await time(() => inflateStreamTs(raw, entry, 0, 0)), kernels: await time(() => ZipReader._inflateKernels(raw, entry, 0, 0)) };
};
