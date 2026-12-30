// 【追加 0.9891】一太郎の埋め込みの画像 (JPEG・PNG・GIF・EMF・DIB)・JSSnapShot32 の画像と文字・その線と図形と文字の SVG (gciSvg)・
// 埋め込みと枠の組 (linkAnchors) を rust/kernels (jtd_pic.rs) に移したものが、0.9861 までの TypeScript (tests/unit/ref/jtd-ts.ts に凍結) と
// 同じ物を返すかを比べる。比べ方は jtd-compare.ts の fp (鍵の順・型付き配列の中身まで)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import type { JtdToken } from '../../src/office-core/jtd/entry';
import * as RefJtd from './ref/jtd-ts';
import { canon, run } from './jtd-compare';
import { crc32 } from '../../src/common/archive/crc32';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9891) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const bytes = (n: number) => Array.from({ length: n }, () => rnd(256));
/** ときどき 1〜3 バイトを壊す・切る・足す */
const spoil = (a: number[]) => {
  if (!rnd(4)) for (let k = 1 + rnd(3); k > 0 && a.length; k--) a[rnd(a.length)] = rnd(256);
  if (!rnd(8)) a.length = rnd(a.length + 1);
  if (!rnd(10)) a.push(...bytes(1 + rnd(20)));
  return a;
};

function same(tag: string, a: () => unknown, b: () => unknown) {
  const x = run(a), y = run(b);
  if (x === y) return;
  let where = '';
  try {
    const p = canon(a()), q = canon(b());
    for (let i = 0; i < Math.max(p.length, q.length); i++) if (p[i] !== q[i]) { where = '\n新 ' + p[i] + '\n前 ' + q[i]; break; }
  } catch { /* どちらかが例外 */ }
  expect(x + where, tag).toBe(y);
}

// ---- 埋め込みの画像 ----
function jpeg(): number[] {
  const seg = (m: number, body: number[]) => [0xff, m, ...be16(body.length + 2), ...body];
  const out = [0xff, 0xd8];
  for (let k = rnd(4); k > 0; k--) out.push(...seg(pick([0xe0, 0xe1, 0xdb, 0xc4, 0xfe]), bytes(rnd(30))));
  if (rnd(8)) out.push(...seg(pick([0xc0, 0xc0, 0xc1, 0xc2, 0xc3]), [8, ...be16(pick([1, 16, 600, 0, 7000])), ...be16(pick([1, 16, 800, 0, 9000])), 3, ...bytes(9)].slice(0, pick([15, 15, 5]))));
  if (!rnd(6)) out.push(0xff, pick([0xd0, 0x01, 0xff, 0x00, 0xd9]));
  if (rnd(8)) out.push(...seg(0xda, [3, ...bytes(9)].slice(0, pick([10, 10, 3]))));
  out.push(...bytes(rnd(60)));
  if (rnd(3)) out.push(0xff, 0xd9);
  return out;
}
function png(): number[] {
  const chunk = (t: string, d: number[]) => { const c = new Uint8Array([...ascii(t), ...d]); return [...be32(d.length), ...c, ...be32(rnd(15) ? crc32(c) : rnd(2 ** 32))]; };
  const out = [137, 80, 78, 71, 13, 10, 26, 10];
  if (rnd(10)) out.push(...chunk('IHDR', [...be32(pick([1, 30, 0, 9000])), ...be32(pick([1, 20, 0, 9000])), 8, 2, 0, 0, 0].slice(0, rnd(10) ? 13 : 12)));
  for (let k = rnd(3); k > 0; k--) out.push(...chunk(pick(['tEXt', 'IDAT', 'IDAT', 'gAMA', 'IHDR']), bytes(rnd(30))));
  if (rnd(8)) out.push(...chunk('IEND', rnd(10) ? [] : [1]));
  return out;
}
function gif(): number[] {
  const w = pick([1, 10, 300, 0]), h = pick([1, 10, 200, 0]);
  const gct = rnd(2) ? 0x80 | rnd(8) : 0;
  const out = [...ascii(pick(['GIF89a', 'GIF87a'])), ...le16(w), ...le16(h), gct, 0, 0];
  if (gct) out.push(...bytes(3 * 2 ** ((gct & 7) + 1)));
  const blocks = () => { const o: number[] = []; for (let k = rnd(3); k > 0; k--) { const n = 1 + rnd(20); o.push(n, ...bytes(n)); } o.push(0); return o; };
  for (let k = 1 + rnd(3); k > 0; k--) {
    if (rnd(3)) out.push(0x21, pick([0xf9, 0xfe, 0xff]), ...blocks());
    else {
      const lct = rnd(3) ? 0 : 0x80 | rnd(3);
      out.push(0x2c, ...le16(rnd(3)), ...le16(rnd(3)), ...le16(Math.max(1, w - 2 - rnd(3))), ...le16(Math.max(1, h - 2 - rnd(3))), lct);
      if (lct) out.push(...bytes(3 * 2 ** ((lct & 7) + 1)));
      out.push(pick([2, 8, 1, 9]), ...blocks());
    }
  }
  if (rnd(8)) out.push(0x3b);
  return out;
}
function emf(): number[] {
  const W = 100 + rnd(900), H = 100 + rnd(900);
  const head = [...le32(1), ...le32(108), ...le32(0), ...le32(0), ...le32(W), ...le32(H), ...le32(0), ...le32(0), ...le32(W * 10), ...le32(H * 10), ...ascii(' EMF'),
    ...le32(0x10000), ...le32(0), ...le32(3), ...le16(0), ...le16(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1024), ...le32(768), ...le32(320), ...le32(240), ...le32(0), ...le32(0), ...le32(0)];
  while (head.length < 108) head.push(0);
  const recs: number[] = [];
  for (let k = rnd(4); k > 0; k--) recs.push(...le32(43), ...le32(24), ...le32(rnd(W)), ...le32(rnd(H)), ...le32(rnd(W)), ...le32(rnd(H)));   // 長方形
  recs.push(...le32(14), ...le32(20), ...le32(0), ...le32(0), ...le32(20));
  const all = [...head, ...recs];
  all.splice(48, 4, ...le32(all.length));
  return all;
}
/** /EmbedItems/Embedding N/Contents の形 (頭・元の場所・中身) */
function contents(): Uint8Array {
  const L = pick([0, 4, 30, 255, rnd(60)]), n = pick([0, 0, 0, 1, 2, 5]);
  const r = rnd(10);
  const body = r < 3 ? jpeg() : r < 5 ? png() : r < 7 ? gif() : r < 9 ? emf() : bytes(rnd(120));
  const start = 42 + L + 24 * n;
  const head = bytes(start);
  head.splice(0, 4, pick([9, 9, 4, 7, 8, 3, 10]), rnd(12) ? 0 : 1, rnd(12) ? 1 : 0, 0);
  head[16] = L;
  head.splice(19 + L, 4, ...le32(n));
  if (rnd(6)) head.splice(start - 4, 4, ...le32(rnd(10) ? body.length : pick([0, body.length + 5, 3])));
  else { head.splice(start - 4, 4, ...le32(0)); head.push(...le32(rnd(10) ? body.length : body.length + 9)); }
  return new Uint8Array(spoil([...head, ...body]));
}
/** DIB\0 の頭 + BITMAPINFOHEADER + パレット・マスク + 画素 */
function dib(): Uint8Array {
  const bits = pick([1, 4, 8, 16, 24, 32, 2]), comp = pick([0, 0, 3, 1]), w = pick([1, 3, 17, 0, -2, 40]), h = pick([1, 5, -5, 0, 30]);
  const used = pick([0, 0, 2, 300]);
  const head = [...ascii('DIB\0'), ...bytes(28), ...le32(rnd(10) ? 40 : 12), ...le32(w), ...le32(h), ...le16(rnd(10) ? 1 : 2), ...le16(bits), ...le32(comp), ...bytes(12), ...le32(used), ...bytes(4)];
  const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
  const rest = bytes((comp === 3 ? 12 : 0) + colors * 4 + Math.ceil(Math.max(0, w) * bits / 32) * 4 * Math.abs(h) + pick([0, 0, 3, -1]));
  return new Uint8Array(spoil([...head, ...rest]));
}

// ---- JSSnapShot32 ----
const TEXT_UNITS = [0x41, 0x3042, 0x20, 0x26, 0x3c, 0x22, 0x27, 0xff76, 0x7e, 0x5, 0xd83d, 0xde00, 0xd800, 0x3000, 0x31];
const rec = (type: number, body: number[]) => { while ((body.length + 8) % 4) body.push(0); return [...le32(body.length + 8), ...le32(type), ...body]; };
const i32 = (v: number) => le32(v | 0);
const utf16 = (u: number[]) => u.flatMap(le16);
/** 【追加 0.12381】多角形と楕円の塗り・線の有無は、前の TypeScript と変えた (gci-12301.test.ts) ので、比べる前に外す */
const shape = (g: { svg: string } | null) => g && { ...g, svg: g.svg.replace(/(<(?:polyline|ellipse) [^>]*?) fill=.*?\/>/g, '$1/>') };
const NEW_TYPES = new Set([23, 24, 48, 104, 105, 112, 115, 117, 136, 157, 130, 178, 198, 202, 208, 209, 212, 215]);
function snapRecord(): number[] {
  const t = rnd(24);
  if (t === 0) return rec(155, [...bytes(32), ...utf16(Array.from({ length: rnd(34) }, () => pick([0x4d, 0xff33, 0x660e, 0x3c, 0x1, 0x20]))), 0, 0, ...bytes(rnd(4))]);
  if (t === 1) {   // 書体の物
    const body = bytes(192);
    body.splice(4, 4, ...le32(rnd(4)));   // +12 番号
    body.splice(20, 4, ...le32(pick([24, 24, 0, 300])));   // +28 書体の領域
    body.splice(28, 4, ...le32(pick([120, 120, 0, 900])));   // +36 書式の領域
    body.splice(60, 66, ...utf16(Array.from({ length: 32 }, (_, i) => i < 3 + rnd(10) ? pick([0x4d, 0x660e, 0x41]) : 0)), 0, 0);
    body.splice(136, 4, ...i32(pick([350, 0, -5, 1200])));
    body.splice(156, 4, ...i32(pick([0, 900, -450])));
    return rec(148, body);
  }
  if (t === 2) return rec(pick([96, 101]), [...le32(rnd(4))]);
  if (t === 3) return rec(159, [...bytes(12), ...i32(pick([350, 0, 100, -3])), ...bytes(16), ...i32(pick([0, 900, 1800, 15]))]);
  if (t === 4) return rec(36, [...i32(rnd(2000) - 500), ...i32(rnd(2000) - 500)]);
  if (t === 5) return rec(40, [...i32(pick([1, 2, 3, 0, -1])), ...i32(pick([1, 2, 3, 0, 7])), ...i32(pick([1, 2, 3, -2])), ...i32(pick([1, 2, 3, 0]))]);
  if (t === 6) return rec(163, [...bytes(8), ...le32(pick([0xffffff, 0x0000ff, rnd(2 ** 24)])), ...i32(pick([0, 1, 5, 40]))]);
  if (t === 7) return rec(165, [...bytes(8), ...le32(rnd(2 ** 24))]);
  if (t === 8) return rec(113, [...le32(pick([0xffffff, rnd(2 ** 24)]))]);
  if (t === 9) return rec(117, [...bytes(4), ...i32(rnd(3) % 2)]);   // 【変更 0.12301】2 (点線) は読むようになり、前の TypeScript と違う
  if (t === 10) return rec(pick([76, 77]), []);
  if (t === 11) return rec(79, [...bytes(4), ...i32(pick([18, 0, 40]))]);
  if (t === 12) { const c = rnd(4); return rec(193, [...le32(c + (rnd(6) ? 0 : 3)), ...bytes(4), ...Array.from({ length: c }, () => [...i32(rnd(3000)), ...i32(rnd(3000))]).flat()]); }
  if (t === 13) return rec(194, [...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(pick([rnd(3000), 2 ** 31 - 1]))]);
  if (t === 14) {
    const c = pick([2, 3, 4, 1, 6]), pts = Array.from({ length: c }, () => [rnd(3000), rnd(3000)]);
    if (rnd(2)) pts[c - 1] = pts[0].slice();
    return rec(195, [...le32(c + (rnd(8) ? 0 : 2)), ...bytes(8), ...pts.flatMap(q => [...i32(q[0]), ...i32(q[1])])]);
  }
  if (t === 15) {
    const z = [0, 0, 0, 0];   // 【変更 0.12381】弧の端の求め方は直した (gci-12301.test.ts)
    return rec(197, [...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...z.flatMap(i32)]);
  }
  if (t < 19) {   // 文字
    const n = 1 + rnd(6), units = Array.from({ length: n }, () => pick(TEXT_UNITS)), tb = Math.ceil(n * 2 / 4) * 4, adv = rnd(4) ? n * 4 : 0;
    const body = [...i32(pick([100, 200, 300, rnd(3000)])), ...i32(pick([50, 50, 80, rnd(3000)])), ...bytes(8), ...le32(tb), ...le32(n), ...le32(adv), ...bytes(8), ...utf16(units)];
    while (body.length < 36 + tb) body.push(0);
    for (let i = 0; i < adv / 4; i++) body.push(...i32(pick([100, 50, 0, -20])));
    return rec(200, body);
  }
  if (t < 22) {   // 画像
    const bits = pick([8, 24, 32, 16]), w = 1 + rnd(9), h = 1 + rnd(7), stride = Math.ceil(w * bits / 8) + pick([0, 0, 1, 3]), po = 60, px = bits === 8 ? 60 + 1024 : 60;
    const data = px + stride * h;
    const area = bytes(data);
    area.splice(16, 4, ...i32(rnd(10) ? w : 0)); area.splice(20, 4, ...i32(h)); area.splice(24, 4, ...le32(stride)); area.splice(32, 4, ...le32(bits));
    area.splice(44, 4, ...le32(po)); area.splice(48, 4, ...le32(rnd(10) ? px : px + 4));
    return rec(199, [...bytes(16), ...le32(data), ...area]);
  }
  const type = rnd(300);   // 【変更 0.12301】新しく読む命令は、前の TypeScript と比べない (gci-12301.test.ts)
  return rec(NEW_TYPES.has(type) ? type + 300 : type, bytes(rnd(20)));
}
function snapshot(): Uint8Array {
  const recs: number[][] = Array.from({ length: rnd(25) }, snapRecord);
  const body = recs.flat();
  const head = [...ascii('JSSnapShot32'), ...bytes(32)];
  head.push(...ascii('GCI\0'));
  while (head.length < 128) head.push(0);
  const total = 128 + body.length;
  const W = pick([3000, 1000, 0, 200000, 500]), H = pick([3000, 800, 0, 100]);
  head.splice(36, 4, ...le32(total - 32)); head.splice(56, 4, ...le32(recs.length + (rnd(15) ? 0 : 1))); head.splice(60, 4, ...le32(total - 128));
  head.splice(72, 4, ...le32(W)); head.splice(76, 4, ...le32(H));
  const all = [...head, ...body];
  if (!rnd(12)) all[rnd(all.length)] = rnd(256);
  return new Uint8Array(all);
}

// ---- 埋め込みと枠の組 ----
function linkCase() {
  const count = rnd(5), frames = rnd(5);
  const refs = Array.from({ length: frames }, () => rnd(4));
  const sizes = refs.map(() => [pick([1000, 5000, 0]), pick([800, 3000])]);
  const frame = [...bytes(14), ...be16(frames)];
  refs.forEach((r, i) => frame.push(...be16(rnd(15) ? 0x102 : 0x101), ...be16(56), ...bytes(2), ...be16(r), ...bytes(18), ...be32(rnd(5000) - 1000), ...be32(rnd(5000)), ...be32(sizes[i][0]), ...be32(sizes[i][1]), ...bytes(18)));
  const info = [...le32(count), ...bytes(12)];
  for (let i = 0; i < count; i++) {
    const name = pick(['', 'HANAKO.Document.12', 'JS.PictureCtrl.1', 'Excel.Sheet.8', '\ufeffJS.PictureCtrl.1', 'JS.PictureCtrl.1\0\0']);
    const nb = utf16([...name].map(c => c.charCodeAt(0)));
    const k = rnd(Math.max(1, frames)), f = sizes[k] || [100, 100];
    info.push(...bytes(8), ...le32(i + rnd(2)), ...bytes(30), ...le32(nb.length + (rnd(15) ? 0 : 1)), ...nb, ...le32(refs[k] ?? rnd(4)), ...le32(f[0] + pick([0, 5, 300, 20000])), ...le32(f[1] + pick([0, 9])), ...bytes(68));
  }
  if (!rnd(12)) info.push(1);
  const ims = Array.from({ length: rnd(4) }, (_, i) => ({ width: 1, height: 1, data: new Uint8Array(0), n: i, placement: null }));
  const vecs = Array.from({ length: rnd(3) }, (_, i) => ({ format: 'emf', width: 1, height: 1, svg: '', texts: [], unsupportedRecords: [], n: i, geometry: null }));
  const toks: JtdToken[] = Array.from({ length: rnd(6) }, () => (rnd(4) ? { kind: 'imageAnchor', frameRef: rnd(4), byteStart: rnd(900) } : { kind: 'text', text: 'あ' }) as JtdToken);
  return { info: new Uint8Array(info), frame: new Uint8Array(frame), ims, vecs, toks };
}

describe('0.9891 一太郎の埋め込みの画像と図 (jtd_pic)', () => {
  test('embeddedJpeg・embeddedImage・embeddedDib', () => {
    for (let k = 0; k < N; k++) {
      const c = contents();
      // 【変更 0.12381】前の TypeScript が読めた物だけ比べる。読めなかった物のうち、長さの欄が別の所にある物は今は読む (jtd-picture-12381.test.ts)
      if (RefJtd.Jtd.embeddedJpeg(c)) same('embeddedJpeg ' + k, () => Jtd.embeddedJpeg(c), () => RefJtd.Jtd.embeddedJpeg(c));
      if (RefJtd.Jtd.embeddedImage(c)) same('embeddedImage ' + k, () => Jtd.embeddedImage(c), () => RefJtd.Jtd.embeddedImage(c));
      const d = dib();
      same('embeddedDib ' + k, () => Jtd.embeddedDib(d), () => RefJtd.Jtd.embeddedDib(d));
    }
  });
  test('snapshot32・gciSvg', () => {
    for (let k = 0; k < N; k++) {
      const s = snapshot();
      same('snapshot32 ' + k, () => Jtd.snapshot32(s), () => RefJtd.Jtd.snapshot32(s));
      if (RefJtd.Jtd.snapshot32(s)) same('gciSvg ' + k, () => shape(Jtd.gciSvg(s)), () => shape(RefJtd.Jtd.gciSvg(s)));   // 前の TypeScript は長さ 0 のレコードで止まらないので、読み取りと同じく snapshot32 が通ったものだけ
    }
    same('gciSvg 短い', () => Jtd.gciSvg(new Uint8Array(40)), () => RefJtd.Jtd.gciSvg(new Uint8Array(40)));
  });
  test('linkAnchors', () => {
    for (let k = 0; k < N; k++) {
      const a = linkCase();
      const b = structuredClone(a);
      Jtd.linkAnchors(a.info, a.frame, a.ims as never, a.toks, a.vecs as never);
      RefJtd.Jtd.linkAnchors(b.info, b.frame, b.ims as never, b.toks, b.vecs as never);
      same('linkAnchors ' + k, () => [a.ims, a.vecs], () => [b.ims, b.vecs]);
    }
  });
});
