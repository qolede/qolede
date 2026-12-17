// 【追加 0.6931】TIFF の 1 ページの復号 (JPEG・WebP のほか) を rust/kernels (tiff_page.rs) に移した版が、0.6930 までの TypeScript の版
// (tests/unit/ref/tiff-decoder-ts.ts に凍結) と同じ結果 (寸法・RGBA・諸元、断るときは同じ知らせ) を返すかを比べる。
//   ・でたらめに組み立てた TIFF を KERNELS_FUZZ 回 (既定 1500)。圧縮・ビット数・サンプルの形式・色の形式・面順次・タイル・差分・
//     FillOrder・YCbCr の間引き・パレット・インク・CIELab・透明度・向き・間引いて縮める (maxOut)・切れた・壊れたデータを混ぜる
//   ・区切って渡す大きなもの (無圧縮の 1 本のストリップ、浮動小数点、向き、色の変換)
//   ・CIELab・ICCLab は L・a・b の 1,677 万通り全部 (KERNELS_LAB=1 のときだけ。累乗の計算が JS と同じかを見る)
//   ・手元の見本: KERNELS_TIFF にフォルダ (の並び、: で区切る) を渡すと、その中の .tif・.tiff を全ページ比べる (見本はリポジトリに入れない)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { TiffDecoder as RefDecoder } from './ref/tiff-decoder-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
let seed = Number(process.env.KERNELS_SEED || 6581);   // 種は KERNELS_SEED で変えられる
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];

// ---- 小さな TIFF の書き手 (リトルエンディアン・ビッグエンディアン) ----
type Tag = { tag: number; type: number; values: number[] | string };
function writeTiff(tags: Tag[], blocks: Uint8Array[], le: boolean, offTag: number, cntTag: number): ArrayBuffer {
  const parts: Uint8Array[] = [];
  let pos = 8;
  const blockOffs: number[] = [];
  for (const b of blocks) { blockOffs.push(pos); parts.push(b); pos += b.length; if (pos & 1) { parts.push(new Uint8Array(1)); pos++; } }
  const all = tags.filter(t => t.tag !== offTag && t.tag !== cntTag);
  all.push({ tag: offTag, type: 4, values: blockOffs }, { tag: cntTag, type: 4, values: blocks.map(b => b.length) });
  all.sort((a, b) => a.tag - b.tag);
  const size: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const ifdOff = pos;
  const ifdLen = 2 + all.length * 12 + 4;
  let extra = ifdOff + ifdLen;
  const buf = new ArrayBuffer(extra + all.reduce((s, t) => s + (typeof t.values === 'string' ? t.values.length + 1 : t.values.length * size[t.type]) + 2, 0) + 16);
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8[0] = u8[1] = le ? 0x49 : 0x4D; dv.setUint16(2, 42, le); dv.setUint32(4, ifdOff, le);
  let p = 8;
  for (const part of parts) { u8.set(part, p); p += part.length; }
  dv.setUint16(ifdOff, all.length, le);
  all.forEach((t, i) => {
    const e = ifdOff + 2 + i * 12;
    const bytes = typeof t.values === 'string' ? new TextEncoder().encode(t.values + '\0') : (() => {
      const vb = new Uint8Array(t.values.length * size[t.type]), vd = new DataView(vb.buffer);
      t.values.forEach((v, j) => {
        const o = j * size[t.type];
        switch (t.type) {
          case 1: vb[o] = v; break; case 6: vd.setInt8(o, v); break;
          case 3: vd.setUint16(o, v, le); break; case 8: vd.setInt16(o, v, le); break;
          case 4: vd.setUint32(o, v, le); break; case 9: vd.setInt32(o, v, le); break;
          case 11: vd.setFloat32(o, v, le); break; case 12: vd.setFloat64(o, v, le); break;
          case 5: vd.setUint32(o, Math.round(Math.abs(v) * 1000), le); vd.setUint32(o + 4, 1000, le); break;
          case 10: vd.setInt32(o, Math.round(v * 1000), le); vd.setInt32(o + 4, 1000, le); break;
        }
      });
      return vb;
    })();
    const count = typeof t.values === 'string' ? bytes.length : t.values.length;
    dv.setUint16(e, t.tag, le); dv.setUint16(e + 2, t.type, le); dv.setUint32(e + 4, count, le);
    if (bytes.length <= 4) u8.set(bytes, e + 8);
    else { if (extra & 1) extra++; dv.setUint32(e + 8, extra, le); u8.set(bytes, extra); extra += bytes.length; }
  });
  dv.setUint32(ifdOff + 2 + all.length * 12, 0, le);
  return buf.slice(0, extra);
}
// PackBits で詰める (正しいもの)
function packBits(d: Uint8Array) {
  const out: number[] = [];
  for (let i = 0; i < d.length;) {
    let r = 1;
    while (i + r < d.length && d[i + r] === d[i] && r < 128) r++;
    if (r > 1) { out.push(257 - r, d[i]); i += r; continue; }
    let j = i;
    while (j < d.length && j - i < 128 && !(j + 1 < d.length && d[j + 1] === d[j])) j++;
    if (j === i) j = i + 1;
    out.push(j - i - 1); for (let k = i; k < j; k++) out.push(d[k]);
    i = j;
  }
  return new Uint8Array(out);
}
// LZW で詰める (TIFF 5 の形)
function lzwEncode(d: Uint8Array) {
  const out: number[] = []; let acc = 0, nb = 0, width = 9;
  const put = (c: number) => { acc = (acc << width) | c; nb += width; while (nb >= 8) { out.push((acc >>> (nb - 8)) & 255); nb -= 8; } acc &= (1 << nb) - 1; };
  let dict = new Map<string, number>(), next = 258;
  put(256);
  let w = '';
  for (const b of d) {
    const wc = w + ',' + b;
    if (w === '' ) { w = String(b); continue; }
    if (dict.has(wc)) { w = wc; continue; }
    put(w.includes(',') ? dict.get(w)! : Number(w));
    dict.set(wc, next++);
    if (next + 1 >= 512 && width === 9) width = 10; else if (next + 1 >= 1024 && width === 10) width = 11; else if (next + 1 >= 2048 && width === 11) width = 12;
    if (next >= 4093) { put(256); dict = new Map(); next = 258; width = 9; }
    w = String(b);
  }
  if (w !== '') put(w.includes(',') ? dict.get(w)! : Number(w));
  put(257);
  if (nb > 0) out.push((acc << (8 - nb)) & 255);
  return new Uint8Array(out);
}
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(5) === 0 ? pick([0, 255, 128, 127]) : rnd(256); return b; };

// でたらめな TIFF を 1 つ作る
function randomTiff(): { buf: ArrayBuffer; maxOut?: number } {
  const le = rnd(3) !== 0;
  const W = 1 + rnd(40), H = 1 + rnd(40);
  let photometric = pick([0, 1, 1, 2, 2, 2, 3, 5, 6, 8, 9]);
  let bps = pick([1, 2, 4, 8, 8, 8, 16, 16, 32, 64, 24, 3, 5, 6, 7, 10, 12, 14, 31]);
  let spp = photometric === 2 || photometric === 6 || photometric === 8 || photometric === 9 ? 3 + rnd(2) : photometric === 5 ? 1 + rnd(5) : 1 + rnd(2);
  if (rnd(30) === 0) spp = 1 + rnd(6);
  let sfmt = pick([1, 1, 1, 2, 3, 4]);
  if (sfmt === 3 && rnd(4)) bps = pick([16, 24, 32, 64]);
  if (photometric === 6 && rnd(3)) { bps = 8; spp = 3; sfmt = 1; }
  if ((photometric === 8 || photometric === 9) && rnd(3)) { bps = pick([8, 16]); sfmt = 1; }
  if (photometric === 3 && rnd(2)) { bps = pick([1, 2, 4, 8, 16]); sfmt = 1; }
  const comp = pick([1, 1, 1, 32773, 5, 5, 8, 32946, 2, 3, 4, 32809, 32766, 99]);
  const planar = rnd(4) === 0 ? 2 : 1;
  const tiled = rnd(4) === 0;
  const predictor = pick([1, 1, 2, 2, 3]);
  const fill = rnd(8) === 0 ? 2 : 1;
  const tags: Tag[] = [
    { tag: 256, type: pick([3, 4]), values: [W] }, { tag: 257, type: pick([3, 4]), values: [H] },
    { tag: 258, type: 3, values: rnd(20) === 0 ? [bps, bps + 1] : Array(spp).fill(bps) },
    { tag: 259, type: 3, values: [comp] }, { tag: 262, type: 3, values: [photometric] }, { tag: 277, type: 3, values: [spp] },
  ];
  if (planar === 2 || rnd(5) === 0) tags.push({ tag: 284, type: 3, values: [planar] });
  if (predictor !== 1) tags.push({ tag: 317, type: 3, values: [predictor] });
  if (fill === 2) tags.push({ tag: 266, type: 3, values: [2] });
  if (sfmt !== 1 || rnd(5) === 0) tags.push({ tag: 339, type: 3, values: Array(spp).fill(sfmt) });
  if (comp === 3 && rnd(2)) tags.push({ tag: 292, type: 4, values: [pick([0, 1, 4, 5])] });
  if (comp === 4 && rnd(2)) tags.push({ tag: 293, type: 4, values: [pick([0, 4])] });
  const ext = rnd(3) === 0 ? [pick([0, 1, 2, 3])] : [];
  if (ext.length) tags.push({ tag: 338, type: 3, values: ext });
  if (rnd(6) === 0) tags.push({ tag: 340, type: pick([12, 11, 3, 2]) as number, values: pick([[0], [-5], [1, 2, 3], [100]]) as number[] }), tags.push({ tag: 341, type: pick([12, 3]), values: pick([[255], [1], [1000, 2], [50]]) });
  if (tags[tags.length - 1].tag === 341 && tags[tags.length - 2].type === 2) tags[tags.length - 2].values = '12';
  if (photometric === 3 && rnd(6)) {
    const ne = rnd(5) === 0 ? 1 + rnd(40) : 3 * (2 ** Math.min(bps, 8));
    tags.push({ tag: 320, type: 3, values: Array.from({ length: ne }, () => rnd(65536)) });
  }
  if (photometric === 6) {
    if (rnd(2)) tags.push({ tag: 530, type: 3, values: pick([[1, 1], [2, 1], [2, 2], [4, 2], [4, 4], [3, 1], [1, 2]]) });
    if (rnd(3) === 0) tags.push({ tag: 529, type: 5, values: pick([[0.299, 0.587, 0.114], [0.2126, 0.7152, 0.0722], [0.3, 0, 0.1]]) });
  }
  if (rnd(4) === 0) tags.push({ tag: 532, type: 5, values: pick([[0, 255, 128, 255, 128, 255], [16, 235, 16, 240, 16, 240], [0, 255, 0, 255, 0, 255], [5, 5, 3, 200, 0, 0], [0, 65535, 0, 65535, 0, 65535]]) });
  if (photometric === 5 && rnd(2)) { tags.push({ tag: 334, type: 3, values: [1 + rnd(5)] }); if (rnd(2)) tags.push({ tag: 336, type: 3, values: pick([[10, 200], [0, 255, 20, 230, 5, 250, 0, 100], [255, 0]]) }); }
  if (rnd(4) === 0) tags.push({ tag: 274, type: 3, values: [1 + rnd(8)] });
  if (rnd(6) === 0) tags.push({ tag: 42113, type: 2, values: pick(['0', '-9999', 'nan', '1e3']) });
  // ブロックの並び
  let bw = W, bh = H, across = 1, down = 1;
  if (tiled) { bw = 16 * (1 + rnd(3)); bh = 16 * (1 + rnd(3)); across = Math.ceil(W / bw); down = Math.ceil(H / bh); tags.push({ tag: 322, type: 3, values: [bw] }, { tag: 323, type: 3, values: [bh] }); }
  else { bh = 1 + rnd(H); down = Math.ceil(H / bh); tags.push({ tag: 278, type: pick([3, 4]), values: [bh] }); }
  const planes = planar === 2 ? spp : 1, cpp = planar === 2 ? 1 : spp;
  const blocks: Uint8Array[] = [];
  for (let pl = 0; pl < planes; pl++) for (let by = 0; by < down; by++) for (let bx = 0; bx < across; bx++) {
    const rows = tiled ? bh : Math.min(bh, H - by * bh);
    let size = Math.ceil(bw * cpp * bps / 8) * rows;
    if (photometric === 6 && rnd(2)) size = Math.ceil(size * 1.5);
    let d = randBytes(Math.max(0, size + (rnd(5) === 0 ? -rnd(size + 1) : 0)));
    if (bps === 32 && sfmt === 3 && rnd(2)) { const f = new Float32Array(Math.floor(d.length / 4)); for (let i = 0; i < f.length; i++) f[i] = pick([0.5, -1, 300, NaN, 1e-40, rnd(1000) / 7]); d = new Uint8Array(f.buffer); }
    if (comp === 32773) d = rnd(4) ? packBits(d) : randBytes(rnd(200));
    else if (comp === 5) d = rnd(4) ? lzwEncode(d) : randBytes(rnd(200));
    else if (comp === 8 || comp === 32946) d = rnd(4) ? new Uint8Array(rnd(2) ? zlib.deflateSync(d) : zlib.deflateRawSync(d)) : randBytes(rnd(100));
    else if (comp !== 1) d = randBytes(rnd(300));
    if (fill === 2 && rnd(2)) d = d.map(b => { let r = 0; for (let k = 0; k < 8; k++) r = (r << 1) | ((b >> k) & 1); return r; });
    blocks.push(d);
  }
  if (rnd(15) === 0) blocks.pop();
  const buf = writeTiff(tags, blocks, le, tiled ? 324 : 273, tiled ? 325 : 279);
  return { buf, maxOut: rnd(5) === 0 ? 1 + rnd(W * H) : undefined };
}

async function run(D: any, buf: ArrayBuffer, page: number, maxOut?: number) {
  try {
    const r = await D.decode(buf.slice(0), page, maxOut ? { maxOut } : undefined);
    return { ok: true, w: r.width, h: r.height, sha: sha(r.rgba), n: r.pageCount, info: JSON.stringify(r.info) };
  } catch (e: any) { return { ok: false, name: e?.constructor?.name, msg: String(e?.message) }; }
}
async function same(buf: ArrayBuffer, tag: string, page = 0, maxOut?: number) {
  const a = await run(TiffDecoder, buf, page, maxOut), b = await run(RefDecoder, buf, page, maxOut);
  expect(a, tag).toEqual(b);
  return a;
}

describe('rust/kernels の TIFF の復号 (tiff_page.rs) が 0.6930 までの TypeScript と同じ', () => {
  test(`でたらめな TIFF ${N} 個`, async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const t = randomTiff();
      const r = await same(t.buf, 'i=' + i, 0, t.maxOut);
      if (r.ok) ok++;
    }
    expect(ok).toBeGreaterThan(N / 4);   // 断る組み合わせばかりにならないこと
  }, 600_000);

  test('区切って渡す大きなもの (無圧縮の 1 本のストリップ・浮動小数点・向き・色の変換)', async () => {
    const W = 3000, H = 2500;
    for (const [photometric, spp, bps, sfmt, pred, orient] of [[2, 3, 8, 1, 1, 6], [1, 1, 16, 1, 2, 3], [1, 1, 32, 3, 1, 8], [5, 4, 8, 1, 1, 1], [8, 3, 8, 1, 1, 5], [3, 1, 8, 1, 1, 2], [2, 3, 8, 1, 2, 1]]) {
      const rowBytes = W * spp * bps / 8;
      const d = randBytes(rowBytes * H);
      if (sfmt === 3) { const f = new Float32Array(d.buffer); for (let i = 0; i < f.length; i++) f[i] = (i % 977) * 0.37 - 50; }
      const tags: Tag[] = [{ tag: 256, type: 4, values: [W] }, { tag: 257, type: 4, values: [H] }, { tag: 258, type: 3, values: Array(spp).fill(bps) },
        { tag: 259, type: 3, values: [1] }, { tag: 262, type: 3, values: [photometric] }, { tag: 277, type: 3, values: [spp] }, { tag: 278, type: 4, values: [H] },
        { tag: 339, type: 3, values: Array(spp).fill(sfmt) }, { tag: 317, type: 3, values: [pred] }, { tag: 274, type: 3, values: [orient] }];
      if (photometric === 3) tags.push({ tag: 320, type: 3, values: Array.from({ length: 768 }, (_, i) => (i * 331) & 65535) });
      await same(writeTiff(tags, [d], true, 273, 279), `photometric ${photometric} bps ${bps}`);
      await same(writeTiff(tags, [d], true, 273, 279), `photometric ${photometric} bps ${bps} 縮めて`, 0, 1_000_000);
    }
  }, 600_000);

  test.skipIf(!process.env.KERNELS_LAB)('CIELab・ICCLab の L・a・b の 1,677 万通り全部', async () => {
    const W = 4096, H = 4096, d = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) { d[3 * i] = i & 255; d[3 * i + 1] = (i >> 8) & 255; d[3 * i + 2] = i >> 16; }
    for (const photometric of [8, 9]) {
      const tags: Tag[] = [{ tag: 256, type: 4, values: [W] }, { tag: 257, type: 4, values: [H] }, { tag: 258, type: 3, values: [8, 8, 8] },
        { tag: 259, type: 3, values: [1] }, { tag: 262, type: 3, values: [photometric] }, { tag: 277, type: 3, values: [3] }, { tag: 278, type: 4, values: [H] }];
      await same(writeTiff(tags, [d], true, 273, 279), 'lab ' + photometric);
    }
  }, 900_000);

  const dirs = (process.env.KERNELS_TIFF || '').split(':').filter(Boolean);
  test.skipIf(!dirs.length)('手元の見本 (KERNELS_TIFF)', async () => {
    let n = 0;
    for (const dir of dirs) for (const f of fs.readdirSync(dir)) {
      if (!/\.tiff?$/i.test(f)) continue;
      const b = fs.readFileSync(path.join(dir, f)), buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
      const first = await same(buf, f);
      const pages = first.ok ? (first as any).n : 1;
      for (let p = 1; p < pages; p++) await same(buf, f + ' p' + p, p);
      await same(buf, f + ' 縮めて', 0, 200_000);
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 900_000);
});
