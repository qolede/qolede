// 【追加 0.9781】点群の間引き・決まった長さの記録の読み・PCD の LZF を rust/kernels (pts.rs) に移したものが、0.9780 までの TypeScript
// (tests/unit/ref/point-read-ts.ts に凍結) と同じ点群を返すかを比べる。LAS (点形式 0〜10・除外の印・8/16 ビットの色)・PLY (2 進の
// 型と向きを混ぜたもの・文字)・PCD (ascii・binary・binary_compressed)・文字の点群・OBJ・PTX と、一覧の縮小画像の sampleLas を、
// 上限 (cap) を小さくして乱数の入れ替えも通る形で作って読み、位置・色・強度・分類・原点・範囲・知らせを 1 ビットまで比べる
// (例外になるものは例外の種類と文を比べる)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
// KERNELS_LAZ=フォルダー (; 区切り) で実物の .las・.laz も比べる (見本はリポジトリに入れない。laspy・lazrs で作れる)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pcdLzf } from './pcd-lzf';
import { PointRead, sampleLas } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/point-read-ts';

(globalThis as unknown as { window: unknown }).window = globalThis;
const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9781) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const file = (b: Uint8Array, name: string) => new File([b as BlobPart], name);
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const num = (v: number) => Object.is(v, -0) ? '-0' : String(v);

type PS = Awaited<ReturnType<typeof PointRead.read>>;
function fp(ps: PS): string {
  if (!ps) return 'null';
  return JSON.stringify({
    n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
    org: ps.org.map(num), min: ps.min.map(num), max: ps.max.map(num), format: ps.format, notes: ps.notes, cs: ps.cs ?? null,
    images: ps.images ? ps.images.length : null,
  });
}
async function both(f: () => Promise<PS>, g: () => Promise<PS>): Promise<[string, string]> {
  const run = async (h: () => Promise<PS>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
  return [await run(f), await run(g)];
}

// ---- 作る ----
const randBytes = (n: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = rnd(256); return u; };
const POINT_LEN: Record<number, number> = { 0: 20, 1: 28, 2: 26, 3: 34, 4: 57, 5: 63, 6: 30, 7: 36, 8: 38, 9: 59, 10: 67 };
const RGB_AT: Record<number, number> = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };
function makeLas(): Uint8Array {
  const pdrf = rnd(11), minor = pick([0, 1, 2, 3, 4, 4]), recLen = POINT_LEN[pdrf] + pick([0, 0, 0, 3]);
  const hs = minor >= 4 ? 375 : 227;
  const n = pick([0, 1, 2, 5, 40, 300, 1500]);
  const cut = rnd(6) === 0 ? rnd(recLen * 2) : 0;
  const buf = new ArrayBuffer(hs + n * recLen + 8), dv = new DataView(buf), u = new Uint8Array(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, minor); dv.setUint16(94, hs, true); dv.setUint32(96, hs, true);
  dv.setUint8(104, pdrf); dv.setUint16(105, recLen, true); dv.setUint32(107, rnd(5) === 0 ? n + rnd(5) : n, true);
  const sc = [pick([0.001, 0.01, 1, 1e-7, 1e30]), pick([0.001, 0.5]), pick([0.01, 0.001])];
  const off = [pick([0, -45000.5, 1e9, 3e38]), pick([0, 120000]), pick([0, 10])];
  sc.forEach((v, i) => dv.setFloat64(131 + i * 8, v, true)); off.forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
  const big = rnd(2) === 0, w = rnd(3) === 0;
  for (let i = 0; i < n; i++) {
    const o = hs + i * recLen;
    u.set(randBytes(recLen), o);
    if (rnd(3)) { dv.setInt32(o, rnd(200000) - 100000, true); dv.setInt32(o + 4, rnd(200000), true); dv.setInt32(o + 8, rnd(5000), true); }
    const rgb = RGB_AT[pdrf];
    if (rgb !== undefined && !big) for (let q = 0; q < 3; q++) dv.setUint16(o + rgb + q * 2, rnd(rnd(20) ? 256 : 65536), true);
    if (!w) dv.setUint8(o + 15, dv.getUint8(o + 15) & (pdrf < 6 ? 0x7f : 0xfb));
  }
  // 見出しの範囲: 正しい・0 のまま・でたらめ
  const k = rnd(3);
  if (k === 0) [[179, 1e9], [187, -1e9], [195, 1e9], [203, -1e9], [211, 1e9], [219, -1e9]].forEach(([a, v]) => dv.setFloat64(a, v, true));
  else if (k === 1) for (let a = 179; a < 227; a += 8) dv.setFloat64(a, (rnd(2000) - 1000) * 37.5, true);
  return u.subarray(0, Math.max(hs, buf.byteLength - 8 - cut));
}
const PLY_T = ['char', 'uchar', 'short', 'ushort', 'int', 'uint', 'float', 'double', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'float32', 'float64'];
const PLY_SZ: Record<string, number> = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
function setVal(dv: DataView, at: number, t: string, v: number, le: boolean) {
  switch (PLY_SZ[t] + (t.includes('float') || t === 'double' ? 'f' : t.startsWith('u') ? 'u' : 'i')) {
    case '1i': dv.setInt8(at, v); break; case '1u': dv.setUint8(at, v); break;
    case '2i': dv.setInt16(at, v, le); break; case '2u': dv.setUint16(at, v, le); break;
    case '4i': dv.setInt32(at, v, le); break; case '4u': dv.setUint32(at, v, le); break;
    case '4f': dv.setFloat32(at, v, le); break; default: dv.setFloat64(at, v, le);
  }
}
function makePly(): Uint8Array {
  const names = ['x', 'y', 'z'];
  if (rnd(2)) names.push(...pick([['red', 'green', 'blue'], ['r', 'g', 'b'], ['diffuse_red', 'diffuse_green', 'diffuse_blue'], ['red', 'green']]));
  if (rnd(2)) names.push(pick(['intensity', 'scalar_intensity']));
  if (rnd(3) === 0) names.push('nx');
  for (let i = names.length - 1; i > 0; i--) { const j = rnd(i + 1); [names[i], names[j]] = [names[j], names[i]]; }
  const types = names.map(() => pick(PLY_T));
  const n = pick([0, 1, 3, 50, 400, 2000]);
  const fmt = pick(['binary_little_endian', 'binary_big_endian', 'ascii']);
  const le = fmt !== 'binary_big_endian';
  const pre = rnd(4) === 0;   // 頂点の前の要素
  let head = 'ply\nformat ' + fmt + ' 1.0\n';
  if (pre) head += 'element camera 2\nproperty float a\nproperty uchar b\n';
  head += 'element vertex ' + (rnd(6) === 0 ? n + rnd(10) : n) + '\n' + names.map((nm, q) => 'property ' + types[q] + ' ' + nm + '\n').join('') + 'end_header\n';
  const h = new TextEncoder().encode(head);
  const rec = types.reduce((a, t) => a + PLY_SZ[t], 0);
  const val = (t: string) => t.includes('float') || t === 'double' ? (rnd(10) === 0 ? pick([NaN, Infinity, 1e39, -0]) : (rnd(2000000) - 1000000) / 37) : t.startsWith('u') ? rnd(2 ** (8 * PLY_SZ[t]) - 1) : rnd(2 ** (8 * PLY_SZ[t] - 1)) * (rnd(2) ? 1 : -1);
  if (fmt === 'ascii') {
    let body = pre ? '1.5 3\n2 4\n' : '';
    for (let i = 0; i < n; i++) body += types.map(t => String(t.includes('float') || t === 'double' ? val(t) : val(t))).join(' ') + '\n';
    const b = new TextEncoder().encode(body);
    const u = new Uint8Array(h.length + b.length); u.set(h); u.set(b, h.length); return u;
  }
  const preLen = pre ? 2 * 5 : 0;
  const buf = new ArrayBuffer(h.length + preLen + n * rec), dv = new DataView(buf), u = new Uint8Array(buf); u.set(h);
  if (pre) u.set(randBytes(preLen), h.length);
  for (let i = 0; i < n; i++) { let at = h.length + preLen + i * rec; types.forEach(t => { setVal(dv, at, t, val(t), le); at += PLY_SZ[t]; }); }
  return u.subarray(0, buf.byteLength - (rnd(6) === 0 ? rnd(rec * 3) : 0));
}
/** LZF に詰める (字のままと、前に出た 3 バイト以上の繰り返しを参照で) */
function lzf(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let lit: number[] = [];
  const flush = () => { while (lit.length) { const n = Math.min(32, lit.length); out.push(n - 1, ...lit.slice(0, n)); lit = lit.slice(n); } };
  let i = 0;
  while (i < src.length) {
    let best = 0, bo = 0;
    for (let b = 1; b <= Math.min(8191, i) && b < 300; b++) {
      let l = 0; while (i + l < src.length && l < 264 && src[i - b + l] === src[i + l]) l++;
      if (l > best) { best = l; bo = b; }
    }
    if (best >= 3) {
      flush();
      const len = best - 2, off = bo - 1;
      if (len < 7) out.push((len << 5) | (off >> 8), off & 255); else out.push((7 << 5) | (off >> 8), len - 7, off & 255);
      i += best;
    } else lit.push(src[i++]);
  }
  flush();
  return Uint8Array.from(out);
}
function makePcd(): Uint8Array {
  const fields = ['x', 'y', 'z'];
  if (rnd(2)) fields.push(pick(['rgb', 'rgba']));
  if (rnd(2)) fields.push('intensity');
  if (rnd(3) === 0) fields.push('normal_x');
  for (let i = fields.length - 1; i > 0; i--) { const j = rnd(i + 1); [fields[i], fields[j]] = [fields[j], fields[i]]; }
  const ty = fields.map(f => f === 'rgb' || f === 'rgba' ? pick([['F', 4], ['U', 4]]) : pick([['F', 4], ['F', 8], ['U', 1], ['U', 2], ['U', 4], ['I', 1], ['I', 2], ['I', 4]])) as [string, number][];
  const n = pick([0, 1, 7, 100, 900]);
  const data = pick(['ascii', 'binary', 'binary', 'binary_compressed', 'binary_compressed']);
  const head = '# .PCD v0.7\nVERSION 0.7\nFIELDS ' + fields.join(' ') + '\nSIZE ' + ty.map(t => t[1]).join(' ') + '\nTYPE ' + ty.map(t => t[0]).join(' ') + '\nCOUNT ' + fields.map(() => 1).join(' ') + '\nWIDTH ' + n + '\nHEIGHT 1\nPOINTS ' + (rnd(6) === 0 ? n + 3 : n) + '\nDATA ' + data + '\n';
  const h = new TextEncoder().encode(head);
  const rec = ty.reduce((a, t) => a + t[1], 0);
  const raw = new ArrayBuffer(n * rec), dv = new DataView(raw);
  const vals: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    ty.forEach(([t, s], q) => {
      let v = t === 'F' ? (rnd(12) === 0 ? pick([NaN, Infinity]) : (rnd(2000000) - 1000000) / 64) : t === 'U' ? rnd(2 ** (8 * s) - 1) : rnd(2 ** (8 * s - 1)) * (rnd(2) ? 1 : -1);
      if (t === 'F' && s === 4 && (fields[q] === 'rgb' || fields[q] === 'rgba')) { const u = new Uint32Array([rnd(2 ** 32)]); v = new Float32Array(u.buffer)[0]; }
      row.push(v);
      const at = data === 'binary_compressed' ? ty.slice(0, q).reduce((a, tt) => a + tt[1] * n, 0) + i * s : i * rec + ty.slice(0, q).reduce((a, tt) => a + tt[1], 0);
      const kind = t === 'F' ? (s === 4 ? 'float' : 'double') : (t === 'U' ? 'u' : '') + ['', 'int8', 'int16', '', 'int32'][s].replace(/^int/, 'int');
      setVal(dv, at, t === 'F' ? (s === 4 ? 'float' : 'double') : t === 'U' ? ['', 'uchar', 'ushort', '', 'uint'][s] : ['', 'char', 'short', '', 'int'][s], v, true);
      void kind;
    });
    vals.push(row);
  }
  let body: Uint8Array;
  if (data === 'ascii') body = new TextEncoder().encode(vals.map(r => r.join(' ')).join('\n') + (rnd(2) ? '\n' : ''));
  else if (data === 'binary') body = new Uint8Array(raw).subarray(0, raw.byteLength - (rnd(6) === 0 ? rnd(rec * 2) : 0));
  else {
    let c = lzf(new Uint8Array(raw));
    if (rnd(8) === 0 && c.length) { c = c.slice(); c[rnd(c.length)] ^= 0xff; }
    body = new Uint8Array(8 + c.length);
    new DataView(body.buffer).setUint32(0, c.length, true); new DataView(body.buffer).setUint32(4, raw.byteLength + (rnd(10) === 0 ? 5 : 0), true);
    body.set(c, 8);
  }
  const u = new Uint8Array(h.length + body.length); u.set(h); u.set(body, h.length); return u;
}
function makeText(): [Uint8Array, string] {
  const n = pick([1, 20, 500, 3000]);
  const kind = pick(['xyz', 'csv', 'pts', 'txt']);
  const d = kind === 'csv' ? ',' : pick([' ', '\t']);
  let s = kind === 'pts' ? n + '\n' : rnd(2) ? ['x', 'y', 'z', 'r', 'g', 'b'].join(d) + '\n' : '';
  for (let i = 0; i < n; i++) s += [(rnd(1e6) - 5e5) / 100, rnd(1e6) / 1000, rnd(5000) / 10, rnd(256), rnd(256), rnd(rnd(5) ? 256 : 65536)].join(d) + (rnd(30) === 0 ? 'x' : '') + '\n';
  return [new TextEncoder().encode(s), 'a.' + kind];
}
function makeObj(): Uint8Array {
  let s = '# obj\n';
  const n = pick([1, 30, 900]);
  for (let i = 0; i < n; i++) s += 'v ' + (rnd(1e5) / 7) + ' ' + (rnd(1e5) / 9) + ' ' + (rnd(100) / 3) + (rnd(2) ? ' ' + rnd(100) / 100 + ' 0.5 1' : '') + '\n';
  return new TextEncoder().encode(s);
}
function makePtx(): Uint8Array {
  const c = 3 + rnd(5), r = 2 + rnd(4);
  let s = c + '\n' + r + '\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n10 20 30 1\n';
  for (let i = 0; i < c * r; i++) s += (rnd(1000) / 10) + ' ' + (rnd(1000) / 10) + ' ' + (rnd(100) / 10) + ' ' + (rnd(100) / 100) + (rnd(2) ? ' ' + rnd(256) + ' ' + rnd(256) + ' ' + rnd(256) : '') + '\n';
  return new TextEncoder().encode(s);
}

describe('点群の読み取り (rust/kernels の pts.rs) が 0.9780 までの TypeScript と同じ', () => {
  test('LZF の展開 (部品の pts_lzf と凍結の TypeScript)', () => {
    for (let t = 0; t < 200; t++) {
      const raw = randBytes(rnd(3000)); for (let i = 0; i + 8 < raw.length; i += 1 + rnd(20)) raw.copyWithin(i, rnd(i + 1), rnd(i + 1) + rnd(8));
      const c = lzf(raw);
      expect(pcdLzf(c, raw.length)).toEqual(raw);
      expect(Ref.PointRead.lzf(c, raw.length)).toEqual(raw);
    }
  });
  test('作った点群 ' + N + ' 個', async () => {
    let diff = 0;
    const seen: Record<string, number> = {};   // 形式ごとの 読めた・null・例外 の数 (作り方が偏って読めないものばかりにならないか)
    for (let t = 0; t < N; t++) {
      const which = t % 7;
      let u: Uint8Array, name: string;
      if (which === 0 || which === 1) { u = makeLas(); name = 'a.las'; }
      else if (which === 2) { u = makePly(); name = 'a.ply'; }
      else if (which === 3) { u = makePcd(); name = 'a.pcd'; }
      else if (which === 4) { [u, name] = makeText(); }
      else if (which === 5) { u = makeObj(); name = 'a.obj'; }
      else { u = makePtx(); name = 'a.ptx'; }
      const cap = pick([undefined, 7, 50, 333, 1000]);
      const [a, b] = await both(() => PointRead.read(file(u, name), { cap }), () => Ref.PointRead.read(file(u, name), { cap }));
      if (a !== b) { diff++; if (diff < 4) expect({ t, name, cap, a }).toEqual({ t, name, cap, a: b }); }
      const key = name + ' ' + (a.startsWith('ERR') ? 'err' : a === 'null' ? 'null' : 'ok');
      seen[key] = (seen[key] || 0) + 1;
      if (which === 1) {
        const c2 = pick([5, 40, 500]), bl = pick([1, 3, 8]);
        const [x, y] = await both(() => sampleLas(file(u, name), c2, bl), () => Ref.sampleLas(file(u, name), c2, bl));
        if (x !== y) { diff++; if (diff < 4) expect({ t, x }).toEqual({ t, x: y }); }
      }
    }
    expect(diff).toBe(0);
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    for (const ext of ['las', 'ply', 'pcd', 'obj', 'ptx']) expect(seen['a.' + ext + ' ok'] || 0).toBeGreaterThan(N / 7 / 4);
  }, 600000);
  const dirs = (process.env.KERNELS_LAZ || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の .las・.laz (KERNELS_LAZ)', async () => {
    let n = 0;
    for (const d of dirs) for (const f of fs.readdirSync(d)) {
      if (!/\.(las|laz)$/i.test(f)) continue;
      const u = new Uint8Array(fs.readFileSync(path.join(d, f)));
      for (const cap of [undefined, 1000, 37]) {
        const [a, b] = await both(() => PointRead.read(file(u, f), { cap }), () => Ref.PointRead.read(file(u, f), { cap }));
        // 【変更 0.10011】laz-perf が読めなかった LAZ (波形つき・塊の表が無いもの) は laz-rs で読めるようになった。それは wasm-laszip-10011 で同じ点の LAS と比べる
        if (b.startsWith('ERR') && !a.startsWith('ERR') && /\.laz$/i.test(f)) continue;
        expect({ f, cap, a }).toEqual({ f, cap, a: b });
      }
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 600000);
});
