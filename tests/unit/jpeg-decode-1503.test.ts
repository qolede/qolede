// 【追加 0.1503】JPEG の予備の復号 (TypeScript、src/app/formats/image/jpeg-decode.ts) の試験。
// ・可逆 JPEG は、この試験の中の小さな書き手で作って、元の画素に戻ることを見る (予測 1〜7・2〜16 ビット・点変換・リスタート・間引き)。
// ・算術符号・プログレッシブ・12 ビットは、libjpeg-turbo の試験の画像を試験のときに取ってきて (リポジトリに入れない)、
//   8 ビットは開発用の @cornerstonejs/codec-libjpeg-turbo-8bit (libjpeg-turbo の WASM、0.1502 まで同梱していた) とバイト単位で比べる。
//   12 ビットは libjpeg-turbo 3.1 の djpeg の出力と同じ画素の SHA-256 と比べる。取れないとき (ネットに繋がらない PC) は飛ばす。
// ・手元の見本: JPEG_SAMPLES=<フォルダー> に、x.jpg と djpeg -pnm の x.pnm (または libjpeg で復号した x.raw: 1 行目「幅 高さ 成分数」の後に画素) を
//   置くと、全部を比べる。作った時は libjpeg-turbo の cjpeg で 707 枚 (算術符号・可逆・12/16 ビット・CMYK・YCCK・間引き 11 通り・リスタート) が同じ画素だった。
// ・壊した入力では、FormatError か途中までの絵だけ (ほかの例外を出さない)。
import { describe, expect, test } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { decodeJpeg } from '../../src/app/formats/image/jpeg-decode';
import type { JpegImage } from '../../src/app/formats/image/jpeg-decode';
import { to8bit } from '../../src/app/formats/image/jpeg-fallback';
import { FormatError } from '../../src/common/errors';

// ---- 可逆 JPEG の小さな書き手 (ハフマン、成分は間引きあり、MCU の行ごとのリスタート) ----
function encodeLossless(o: { w: number; h: number; comps: { h: number; v: number; px: Uint16Array }[]; prec: number; psv: number; pt: number; restartRows?: number }): Uint8Array {
  const out: number[] = [0xFF, 0xD8];
  const seg = (m: number, b: number[]) => out.push(0xFF, m, (b.length + 2) >> 8, (b.length + 2) & 255, ...b);
  const maxH = Math.max(...o.comps.map(c => c.h)), maxV = Math.max(...o.comps.map(c => c.v));
  const sof = [o.prec, o.h >> 8, o.h & 255, o.w >> 8, o.w & 255, o.comps.length];
  o.comps.forEach((c, i) => sof.push(i + 1, (c.h << 4) | c.v, 0));
  seg(0xC3, sof);
  // 区分 0〜16 に 5 ビットの符号 (0〜16) を当てる
  const counts = new Array(16).fill(0); counts[4] = 17;
  seg(0xC4, [0x00, ...counts, ...Array.from({ length: 17 }, (_, i) => i)]);
  const mcusX = Math.ceil(o.w / maxH), mcusY = Math.ceil(o.h / maxV);
  const single = o.comps.length === 1;
  const ri = o.restartRows ? o.restartRows * (single ? Math.ceil(o.w * o.comps[0].h / maxH) : mcusX) : 0;
  if (ri) seg(0xDD, [ri >> 8, ri & 255]);
  const sos = [o.comps.length];
  o.comps.forEach((_, i) => sos.push(i + 1, 0));
  sos.push(o.psv, 0, o.pt);
  seg(0xDA, sos);
  let acc = 0, n = 0;
  const put = (v: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) { acc = (acc << 1) | ((v >> i) & 1); if (++n === 8) { out.push(acc); if (acc === 0xFF) out.push(0); acc = 0; n = 0; } }
  };
  const flush = () => { if (n) put(0x7F, 8 - n); };
  const dims = o.comps.map(c => ({ dw: Math.ceil(o.w * c.h / maxH), dh: Math.ceil(o.h * c.v / maxV) }));
  // 予測 (jdlossls と同じ)。MCU の行の頭のリスタートで「最初の行」に戻る
  const shifted = o.comps.map(c => Uint16Array.from(c.px, v => v >> o.pt));
  const firstRowOf = o.comps.map(() => 0);   // その成分の「最初の行」の行番号
  const pred = (ci: number, x: number, y: number) => {
    const { dw } = dims[ci], s = shifted[ci];
    if (y === firstRowOf[ci]) return x === 0 ? 1 << (o.prec - o.pt - 1) : s[y * dw + x - 1];
    if (x === 0) return s[(y - 1) * dw];
    const Ra = s[y * dw + x - 1], Rb = s[(y - 1) * dw + x], Rc = s[(y - 1) * dw + x - 1];
    switch (o.psv) { case 1: return Ra; case 2: return Rb; case 3: return Rc; case 4: return Ra + Rb - Rc; case 5: return Ra + ((Rb - Rc) >> 1); case 6: return Rb + ((Ra - Rc) >> 1); default: return (Ra + Rb) >> 1; }
  };
  const code = (ci: number, x: number, y: number) => {
    const { dw, dh } = dims[ci];
    if (x >= dw || y >= dh) { put(0, 5); return; }   // MCU の端の外は差 0 (読み手は使わない)
    let d = (shifted[ci][y * dw + x] - pred(ci, x, y)) & 0xFFFF;
    if (d >= 32768) d -= 65536;
    if (d === -32768) { put(16, 5); return; }
    const a = Math.abs(d), s = a ? 32 - Math.clz32(a) : 0;
    put(s, 5);
    if (s) put(d < 0 ? d + (1 << s) - 1 : d, s);
  };
  let rst = 0;
  const rows = single ? dims[0].dh : mcusY, cols = single ? dims[0].dw : mcusX;
  for (let my = 0; my < rows; my++) {
    if (ri && my && my % o.restartRows! === 0) {
      flush(); out.push(0xFF, 0xD0 + (rst++ & 7));
      o.comps.forEach((c, ci) => { firstRowOf[ci] = single ? my : my * c.v; });
    }
    for (let mx = 0; mx < cols; mx++) {
      if (single) code(0, mx, my);
      else o.comps.forEach((c, ci) => { for (let y = 0; y < c.v; y++) for (let x = 0; x < c.h; x++) code(ci, mx * c.h + x, my * c.v + y); });
    }
  }
  flush();
  out.push(0xFF, 0xD9);
  return new Uint8Array(out);
}
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const picture = (w: number, h: number, prec: number) => Uint16Array.from({ length: w * h }, (_, i) => {
  const x = i % w, y = Math.floor(i / w), max = (1 << prec) - 1;
  return Math.min(max, Math.max(0, Math.round((x * 7 + y * 13) % (max + 1) + (rnd() - 0.5) * max * 0.2)));
});

describe('可逆 JPEG (書いて読み戻す)', () => {
  test('予測 1〜7・2〜16 ビット・点変換・リスタート・白黒', () => {
    let n = 0;
    for (const prec of [2, 4, 8, 10, 12, 16]) for (let psv = 1; psv <= 7; psv++) for (const pt of [0, 1]) for (const rs of [0, 1, 3]) {
      const w = 13, h = 11, px = picture(w, h, prec);
      const img = decodeJpeg(encodeLossless({ w, h, comps: [{ h: 1, v: 1, px }], prec, psv, pt, restartRows: rs }));
      expect([img.width, img.height, img.components, img.precision, img.colorSpace]).toEqual([w, h, 1, prec, 'gray']);
      expect([...img.data], `P${prec} psv${psv} pt${pt} rs${rs}`).toEqual([...px].map(v => (v >> pt) << pt));
      n++;
    }
    expect(n).toBe(6 * 7 * 2 * 3);
  });
  test('3 成分・間引き (2×2・2×1)・リスタート。色は変えない (RGB のまま)', () => {
    for (const [hs, vs] of [[1, 1], [2, 2], [2, 1], [1, 2]]) for (const rs of [0, 1, 2]) for (const psv of [1, 4, 7]) {
      const w = 9, h = 7, cw = Math.ceil(w / hs), ch = Math.ceil(h / vs);
      const comps = [{ h: hs, v: vs, px: picture(w, h, 8) }, { h: 1, v: 1, px: picture(cw, ch, 8) }, { h: 1, v: 1, px: picture(cw, ch, 8) }];
      const img = decodeJpeg(encodeLossless({ w, h, comps, prec: 8, psv, pt: 0, restartRows: rs }));
      expect(img.colorSpace).toBe('rgb');
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3, j = Math.floor(y / vs) * cw + Math.floor(x / hs);   // 間引いた成分は箱で広げる (可逆は fancy upsampling をしない)
        expect([img.data[i], img.data[i + 1], img.data[i + 2]], `${hs}x${vs} rs${rs} psv${psv} (${x},${y})`).toEqual([comps[0].px[y * w + x], comps[1].px[j], comps[2].px[j]]);
      }
    }
  });
  test('差 32768 (区分 16) を読む', () => {
    const px = new Uint16Array([0, 32768, 0, 65535]);
    const img = decodeJpeg(encodeLossless({ w: 4, h: 1, comps: [{ h: 1, v: 1, px }], prec: 16, psv: 1, pt: 0 }));
    expect([...img.data]).toEqual([...px]);
  });
});

describe('表示のための 8 ビット', () => {
  test('最大値で割って四捨五入する。8 ビットはそのまま', () => {
    const img = (data: Uint8Array | Uint16Array, maxval: number) => ({ data, maxval } as JpegImage);
    expect([...to8bit(img(new Uint16Array([0, 2048, 4095]), 4095))]).toEqual([0, 128, 255]);
    expect([...to8bit(img(new Uint8Array([0, 1, 3]), 3))]).toEqual([0, 85, 255]);
    const d = new Uint8Array([1, 2]);
    expect(to8bit(img(d, 255))).toBe(d);
  });
});

// ---- libjpeg-turbo の試験の画像 ----
const BASE = 'https://raw.githubusercontent.com/libjpeg-turbo/libjpeg-turbo/3.1.x/testimages/';
async function get(name: string): Promise<Uint8Array | null> {
  try { const r = await fetch(BASE + name, { signal: AbortSignal.timeout(8000) }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
}
const sha = (img: JpegImage) => crypto.createHash('sha256').update(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength)).digest('hex');
describe('libjpeg-turbo と同じ画素', async () => {
  const names = ['testimgari.jpg', 'testimgint.jpg', 'testorig.jpg', 'testorig12.jpg'];
  const files = await Promise.all(names.map(get));
  const ok = files.every(Boolean);
  test.skipIf(!ok)('8 ビット (算術符号・プログレッシブ・ふつう) は WASM の libjpeg-turbo とバイト単位で同じ', async () => {
    const req = createRequire(import.meta.url);
    const M = await req('@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasmjs')();
    for (let i = 0; i < 3; i++) {
      const b = files[i]!, img = decodeJpeg(b);
      const d = new M.JPEGDecoder(); d.getEncodedBuffer(b.length).set(b); d.decode();
      const px = new Uint8Array(d.getDecodedBuffer()); d.delete();
      expect(img.data.length, names[i]).toBe(px.length);
      expect(Buffer.from(img.data as Uint8Array).equals(Buffer.from(px)), names[i]).toBe(true);
    }
  });
  test.skipIf(!ok)('12 ビットは djpeg (libjpeg-turbo 3.1) と同じ画素', () => {
    const img = decodeJpeg(files[3]!);
    expect([img.width, img.height, img.components, img.precision, img.maxval]).toEqual([227, 149, 3, 12, 4095]);
    expect(sha(img)).toBe(TESTORIG12_SHA);
  });
  test.skipIf(!ok)('壊した入力は FormatError か途中までの絵だけ', () => {
    const lossless = encodeLossless({ w: 17, h: 9, comps: [{ h: 2, v: 2, px: picture(17, 9, 8) }, { h: 1, v: 1, px: picture(9, 5, 8) }, { h: 1, v: 1, px: picture(9, 5, 8) }], prec: 8, psv: 4, pt: 0, restartRows: 1 });
    const src = [...files.map(f => f!), lossless];
    const other: string[] = [];
    for (let it = 0; it < 3000; it++) {
      const b = src[it % src.length];
      let c: Uint8Array;
      if (rnd() < 0.3) c = b.subarray(0, Math.floor(rnd() * b.length));
      else { c = b.slice(); for (let i = 0, m = 1 + Math.floor(rnd() * 8); i < m; i++) c[Math.floor(rnd() * c.length)] = rnd() < 0.5 ? Math.floor(rnd() * 256) : 0xFF; }
      try { decodeJpeg(c, 2048 * 2048); } catch (e) { if (!(e instanceof FormatError)) other.push(String(e)); }
    }
    expect(other).toEqual([]);
  }, 120000);
});
const TESTORIG12_SHA = '180a4f675e2c0eec74a9953ac9684e0c8290f4c7d4b823c1a86e56770c80289b';

// ---- 手元の見本 ----
const SAMPLES = process.env.JPEG_SAMPLES;
describe.skipIf(!SAMPLES)('手元の見本 (JPEG_SAMPLES)', () => {
  test('x.jpg と x.pnm・x.raw が同じ画素', () => {
    const dir = SAMPLES!, files = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).sort();
    const fails: string[] = [];
    let n = 0;
    for (const f of files) {
      const base = path.join(dir, f.slice(0, -4));
      let ref: { w: number; h: number; nc: number; d: ArrayLike<number> } | null = null;
      if (fs.existsSync(base + '.pnm')) {
        const b = fs.readFileSync(base + '.pnm'), m = /^(P[56])\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(b.subarray(0, 64).toString('latin1'))!;
        const off = m[0].length, mx = +m[4], nc = m[1] === 'P6' ? 3 : 1, len = +m[2] * +m[3] * nc;
        const d = new Uint16Array(len);
        for (let i = 0; i < len; i++) d[i] = mx > 255 ? b.readUInt16BE(off + 2 * i) : b[off + i];
        ref = { w: +m[2], h: +m[3], nc, d };
      } else if (fs.existsSync(base + '.raw')) {
        const b = fs.readFileSync(base + '.raw'), nl = b.indexOf(10), [w, h, nc] = b.subarray(0, nl).toString().split(' ').map(Number);
        ref = { w, h, nc, d: b.subarray(nl + 1) };
      }
      if (!ref) continue;
      n++;
      let img: JpegImage;
      try { img = decodeJpeg(new Uint8Array(fs.readFileSync(dir + '/' + f))); } catch (e) { fails.push(f + ': ' + (e as Error).message); continue; }
      if (img.width !== ref.w || img.height !== ref.h || img.components !== ref.nc) { fails.push(f + ': 大きさ'); continue; }
      for (let i = 0; i < ref.d.length; i++) if (ref.d[i] !== img.data[i]) { fails.push(f + ': ' + i + ' 番目'); break; }
    }
    expect(fails).toEqual([]);
    expect(n).toBeGreaterThan(0);
  }, 600000);
});
