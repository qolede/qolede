// 【追加 0.9381】AVI の見出し (hdrl) とチャンクの位置の並び (idx1・movi) を rust/kernels の avi.rs に移したもの (formats/media/avi の parseAvi・aviChunks) が、
// 0.9380 までの TypeScript (tests/unit/ref/avi-ts.ts に凍結) と同じ流れの一覧・同じチャンクの位置を返すか、同じ知らせで断るかを比べる。
// 見本は乱数で作る (strl の数と順・strh/strf の大きさ・入れ子の LIST・rec の LIST・idx1 の相対と絶対・AVI 2.0 の AVIX・64 KB を超えるチャンク・
// 切れたファイル・ビットの反転)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { aviChunks, parseAvi } from '../../src/app/formats/media/avi';
import * as Ref from './ref/avi-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9381) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));
const app = (a: number[], b: number[]) => { for (const x of b) a.push(x); };   // push(...b) は大きいと積みがあふれる
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0));
const le32 = (v: number) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24];
const le16 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF];
const chunk = (id: string | number[], body: number[], lie = false) => {
  const size = lie && rnd(3) === 0 ? rnd(2 ** 32) : body.length;
  return [...(typeof id === 'string' ? cc(id) : id), ...le32(size), ...body, ...(body.length & 1 ? [0] : [])];
};
const list = (kind: string, body: number[]) => chunk('LIST', [...cc(kind), ...body]);

function strl(): number[] {
  const vid = rnd(2) === 0;
  const parts: number[][] = [];
  const strh = () => chunk('strh', [...cc(pick(['vids', 'auds', 'txts', 'mids'])), ...cc(pick(['MJPG', 'XVID', '\0\0\0\0', 'dvsd'])), ...bytesOf(12), ...le32(rnd(3) ? 1 + rnd(1001) : 0), ...le32(rnd(60000)), ...bytesOf(rnd(4) ? 28 : 0)].slice(0, pick([56, 28, 27, 40])), rnd(20) === 0);
  const strfV = () => chunk('strf', [...le32(40), ...le32(rnd(2) ? 640 : 2 ** 32 - 480), ...le32(rnd(2) ? 480 : 2 ** 32 - 480), ...le16(1), ...le16(24), ...(rnd(3) ? cc(pick(['MJPG', 'DIVX', 'H\0\0\0'])) : le32(0)), ...bytesOf(20)].slice(0, pick([40, 20, 19])), rnd(20) === 0);
  const strfA = () => chunk('strf', [...le16(pick([1, 0x11, 0x55, 2, 0xFFFE])), ...le16(rnd(8)), ...le32(pick([8000, 22050, 44100, 48000])), ...le32(rnd(100000)), ...le16(rnd(2048)), ...le16(pick([4, 8, 16])), ...le16(2), ...le16(rnd(2048))].slice(0, pick([20, 18, 16, 14, 13])), rnd(20) === 0);
  parts.push(strh());
  parts.push(vid ? strfV() : strfA());
  if (rnd(5) === 0) parts.push(rnd(2) ? strh() : rnd(2) ? strfV() : strfA());
  if (rnd(6) === 0) parts.push(list('strl', [...strh(), ...strfV()]));   // strl の中の strl (たどらない)
  if (rnd(4) === 0) parts.push(chunk('strn', cc('name\0')));
  if (rnd(8) === 0) parts.reverse();
  return list('strl', parts.flat());
}
function hdrl(): number[] {
  const parts = [chunk('avih', bytesOf(56))];
  for (let k = rnd(4); k >= 0; k--) parts.push(strl());
  if (rnd(5) === 0) parts.push(chunk('JUNK', bytesOf(rnd(100))));
  return list('hdrl', parts.flat());
}
interface Built { bytes: number[]; idx: number[][] }
function movi(base: number): Built {
  const out: number[] = [], idx: number[][] = [];
  const add = (name: string, size: number) => {
    const at = base + 4 + out.length;   // 'movi' の後からの位置
    idx.push([...cc(name), ...le32(0x10), ...le32(at), ...le32(size)]);
    app(out, chunk(name, bytesOf(size)));
  };
  for (let k = rnd(40); k > 0; k--) {
    const r = rnd(10);
    const big = rnd(30) === 0 ? 65536 + rnd(70000) : rnd(400);
    if (r < 4) add(pick(['00dc', '00db', '00dc']), rnd(15) === 0 ? 0 : big);
    else if (r < 7) add(pick(['01wb', '01wb', '02wb']), rnd(300));
    else if (r === 7) {   // rec の LIST
      const inner: number[] = [];
      for (let j = rnd(4); j > 0; j--) inner.push(...chunk(pick(['00dc', '01wb']), bytesOf(rnd(300))));
      app(out, list('rec ', inner));
    } else if (r === 8) out.push(...chunk('JUNK', bytesOf(rnd(200))));
    else out.push(...chunk(pick(['ix00', '00pc', 'xxxx']), bytesOf(rnd(50))));
  }
  return { bytes: out, idx };
}
function avi(): Uint8Array {
  const h = hdrl();
  const pre = 12 + h.length;
  const mv = movi(rnd(2) ? 0 : pre + 8);   // idx1 の位置は movi から (0) かファイルの頭から
  const mvList = list('movi', mv.bytes);
  const idx = rnd(4) ? chunk('idx1', mv.idx.flat().slice(0, rnd(8) === 0 ? rnd(mv.idx.length * 16) : undefined)) : [];
  let body = [...h, ...(rnd(5) === 0 ? chunk('JUNK', bytesOf(rnd(3000))) : []), ...mvList, ...idx];
  if (rnd(8) === 0) body = [...body, ...list('odml', bytesOf(10))];
  const riff = [...cc('RIFF'), ...le32(4 + body.length), ...cc('AVI '), ...body];
  // AVI 2.0 の続き (AVIX)
  for (let k = rnd(4) === 0 ? 1 + rnd(2) : 0; k > 0; k--) {
    const m = movi(0);
    const x = list('movi', m.bytes);
    app(riff, [...cc('RIFF'), ...le32(4 + x.length), ...cc('AVIX'), ...x]);
  }
  const b = new Uint8Array(riff);
  if (rnd(3) === 0) for (let k = 1 + rnd(5); k > 0; k--) b[rnd(b.length)] ^= 1 << rnd(8);
  return rnd(8) === 0 ? b.subarray(0, rnd(b.length)) : b;
}

const run = async (f: () => Promise<unknown>) => { try { return { ok: await f() }; } catch (e) { return { err: String((e as Error)?.message ?? e) }; } };

describe('kernels の avi (AVI の見出しとチャンクの位置)', () => {
  test(`作った AVI ${N} 個`, async () => {
    let chunks = 0;
    for (let i = 0; i < N; i++) {
      const blob = new Blob([avi() as BlobPart]);
      const r = await run(() => Ref.parseAvi(blob)), g = await run(() => parseAvi(blob));
      expect(g, `i=${i}`).toStrictEqual(r);
      if (!('ok' in r)) continue;
      const info = r.ok as Awaited<ReturnType<typeof parseAvi>>;
      for (let n = 0; n < Math.max(1, info.streams.length) + 1; n++) {
        const rc = await run(() => Ref.aviChunks(blob, info, n)), gc = await run(() => aviChunks(blob, info, n));
        expect(gc, `i=${i} n=${n}`).toStrictEqual(rc);
        if ('ok' in rc) chunks += (rc.ok as unknown[]).length;
      }
    }
    expect(chunks).toBeGreaterThan(N);
  });
});
