// @vitest-environment happy-dom
// 【追加 0.11971】点群の断面図・地図重ね・比べ・色の段・文字の点群と、JPEG の色の換算・TIFF の JPEG ブロックの合わせを rust/kernels に移した版が、
// 0.11951 の TypeScript (tests/unit/ref/points-11971・tiff-11971 に凍結) と 1 ビットまで同じかを比べる。
// 回数は KERNELS_FUZZ (既定 300)、種は KERNELS_SEED。
import { describe, expect, test, vi } from 'vitest';

/** 地図の部品 (Leaflet) の代わり: 大きさ・拡大・左上だけを返す */
const view = vi.hoisted(() => ({ W: 300, H: 200, zoom: 14, x: 0, y: 0 }));
vi.mock('leaflet', () => {
  const map = {
    getContainer: () => document.createElement('div'), getSize: () => ({ x: view.W, y: view.H }), getZoom: () => view.zoom, getPixelBounds: () => ({ min: { x: view.x, y: view.y } }),
    fitBounds: () => map, on: () => map, remove: () => {}, addLayer: () => map,
  };
  const layer = { addTo: () => layer, remove: () => {} };
  const L = { map: () => map, tileLayer: () => layer, latLngBounds: (...a: unknown[]) => a, control: { attribution: () => layer } };
  return { default: L, ...L };
});

import { ProfileView, extractBand } from '../../src/app/formats/points/point-profile';
import type { ProfilePaint } from '../../src/app/formats/points/point-profile';
import { PointMap } from '../../src/app/formats/points/point-map';
import type { PointColor } from '../../src/app/formats/points/point-map';
import * as Style from '../../src/app/formats/points/point-style';
import * as Cmp from '../../src/app/formats/points/point-compare';
import { PointRead } from '../../src/app/formats/points/point-read';
import type { PointSet } from '../../src/app/formats/points/point-read';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
import { decodeJpegRgba } from '../../src/common/jpeg-decode';
import { decodeJpeg } from '../../src/common/jpeg-decode';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import * as RProfile from './ref/points-11971/point-profile';
import * as RMap from './ref/points-11971/point-map';
import * as RStyle from './ref/points-11971/point-style';
import * as RCmp from './ref/points-11971/point-compare';
import * as RRead from './ref/points-11971/point-read';
import * as RJpeg from './ref/tiff-11971/jpeg-fallback';
import * as RTiff from './ref/tiff-11971/tiff-decoder';
import { encodeLossless } from './jpeg-lossless';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11971) >>> 0;
const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const rnd = (n: number) => Math.floor(next() * n);
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)]!;
const bits = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const sameBits = (a: ArrayBufferView, b: ArrayBufferView) => a.byteLength === b.byteLength && bits(a).equals(bits(b));
const f32 = (n: number, f: () => number) => Float32Array.from({ length: n }, f);

// ---- 描きの受け皿 (画素と、線・文字の呼び出しを記録する) ----
class FakeImage { data: Uint8ClampedArray; width: number; height: number;
  constructor(a: Uint8ClampedArray | number, w: number, h?: number) { if (typeof a === 'number') { this.width = a; this.height = w; this.data = new Uint8ClampedArray(a * w * 4); } else { this.data = a; this.width = w; this.height = h!; } } }
vi.stubGlobal('ImageData', FakeImage);
vi.stubGlobal('requestAnimationFrame', () => 1);
function canvas(W: number, H: number) {
  const log: string[] = []; const got: { img: FakeImage | null } = { img: null };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_, k: string) => k === 'createImageData' ? (w: number, h: number) => new FakeImage(w, h) : k === 'putImageData' ? (i: FakeImage) => { got.img = i; } : k === 'measureText' ? (t: string) => ({ width: t.length * 6 })
      : (...a: unknown[]) => { log.push(k + '(' + a.join() + ')'); },
    set: (_, k: string, v) => { log.push(k + '=' + String(v)); return true; },
  });
  return { cv: { clientWidth: W, clientHeight: H, width: 0, height: 0, style: {}, getContext: () => ctx } as unknown as HTMLCanvasElement, log, got };
}

/** 作った点群 */
function cloud(n: number): PointSet {
  const w = pick([1, 50, 4000]), org = [rnd(20000) - 10000 + next(), rnd(20000) - 10000 + next(), next() * 100];
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = (next() - 0.5) * w; pos[i * 3 + 1] = (next() - 0.5) * w * pick([1, 1, 0.1]); pos[i * 3 + 2] = (next() - 0.5) * 20 + (rnd(200) ? 0 : 500); }
  const min = [0, 1, 2].map(a => { let v = Infinity; for (let i = 0; i < n; i++) v = Math.min(v, pos[i * 3 + a]! + org[a]!); return v; });
  const max = [0, 1, 2].map(a => { let v = -Infinity; for (let i = 0; i < n; i++) v = Math.max(v, pos[i * 3 + a]! + org[a]!); return v; });
  return { n, total: n, pos, org, min, max, col: rnd(2) ? Uint8Array.from({ length: n * 3 }, () => rnd(256)) : null, inten: rnd(2) ? f32(n, () => rnd(20) ? next() : pick([0, 1, NaN, 2, -1])) : null,
    cls: rnd(2) ? Uint8Array.from({ length: n }, () => rnd(8) ? rnd(20) : rnd(256)) : null, format: '', notes: [] } as unknown as PointSet;
}

describe('点群 (0.11951 の TypeScript と同じ)', () => {
  test('色の段・差の色・範囲・分類の数え', () => {
    for (let r = 0; r < N * 10; r++) { const t = pick([next(), next() * 3 - 1, rnd(5) / 4, 0, 1]); expect(Style.rampRgb(t)).toEqual(RStyle.rampRgb(t)); }
    for (let r = 0; r < N * 10; r++) { const tol = pick([0.05, 0.03, 1, next()]), d = pick([next() * 4 * tol - 2 * tol, tol, -tol, 0, 3e38, Math.fround(3e38)]); expect(Cmp.diffRgb(d, tol)).toEqual(RCmp.diffRgb(d, tol)); }
    for (let r = 0; r < N; r++) {
      const n = rnd(400), stride = 1 + rnd(3), off = rnd(stride), v = f32(n * stride, () => pick([next(), next() * 100, NaN, Infinity, -Infinity, 5]));
      const lo = pick([0, 5, -3, next()]), hi = pick([lo, lo + next(), 100, lo - 1]), a = pick([0.02, 0.005, 0, 0.5]);
      expect(Style.percentileRange(v, n, stride, off, lo, hi, a, a)).toEqual(RStyle.percentileRange(v, n, stride, off, lo, hi, a, a));
      const cls = rnd(4) ? Uint8Array.from({ length: n }, () => rnd(256)) : null;
      expect(Style.classCounts(cls, n, rnd(2) ? v : undefined)).toEqual(RStyle.classCounts(cls, n));
    }
  });
  test('断面図の合わせ・押した点・画素・線', () => {
    let drawn = 0;
    for (let r = 0; r < N; r++) {
      const n = pick([1, 5, 150, 3000]), ps = cloud(n), W = 20 + rnd(300), H = 20 + rnd(200), dpr = pick([1, 1, 1.25, 2, 3]);
      vi.stubGlobal('devicePixelRatio', dpr);
      const w = Math.max(...ps.max.map((v, a) => a < 2 ? v - ps.min[a]! : 0)), A = [-w / 2, 0, 0], B = [w / 2, rnd(3) ? 0 : w / 3, 0];
      const band = extractBand(ps.pos, n, A, B, pick([0.5, 5, 1000])), L = Math.hypot(B[0]! - A[0]!, B[1]! - A[1]!);
      const mode = rnd(5) as ProfilePaint['mode'], tol = 0.05, diff = rnd(5) ? f32(n, () => rnd(6) ? next() * 0.2 - 0.1 : 3e38) : null;
      const real = mode === 0 && !ps.col ? 1 : mode;   // 色の無い点群の RGB は高さで (point-view.ts と同じ)
      const [lo, hi] = rnd(3) ? [ps.min[2]!, ps.max[2]!] : [0, 1];
      const old = (i: number): [number, number, number] => {   // 0.11951 の point-view.ts の pointColor
        if (mode === 4) return RCmp.diffRgb(diff ? diff[i]! : RCmp.NO_DIFF, tol);
        if (mode === 0 && ps.col) return [ps.col[i * 3]!, ps.col[i * 3 + 1]!, ps.col[i * 3 + 2]!];
        if (mode === 3) return RStyle.classColor(ps.cls ? ps.cls[i]! : 0);
        const span = Math.max(hi - lo, 1e-9);
        if (mode === 2) { const g = Math.round((Math.max(0, Math.min(1, ((ps.inten ? ps.inten[i]! : 0.5) - lo) / span)) * 0.9 + 0.1) * 255); return [g, g, g]; }
        return RStyle.rampRgb((ps.pos[i * 3 + 2]! + ps.org[2]! - lo) / span);
      };
      const data = real === 4 ? diff : real === 0 ? ps.col : real === 3 ? ps.cls : real === 2 ? ps.inten : null;
      const both = { unit: 'm', org: ps.org, title: () => '題', dark: () => r % 2 === 0, surface: undefined };
      const make = (P: { prototype: object }, o: object) => {
        const c = canvas(W, H), v = Object.assign(Object.create(P.prototype), { cv: c.cv, info: {}, band, L, picks: [], raf: 1, k: 1, vex: pick([1]), cx: 0, cz: 0, o: { ...both, ...o } }) as ProfileView;
        return { v, c };
      };
      const a = make(ProfileView, { pos: ps.pos, paint: () => ({ mode: real, data, lo, hi, tol, table: Style.classTable(new Set()) }) }), b = make(RProfile.ProfileView, { color: old });
      const vex = pick([1, 2, 20]), zoom = pick([1, 1, 3, 50]), dx = (next() - 0.5) * w * 0.2;
      for (const { v } of [a, b]) { v.vex = vex; v.fit(); }
      expect([a.v.k, a.v.cx, a.v.cz]).toEqual([b.v.k, b.v.cx, b.v.cz]);
      for (const { v } of [a, b]) { v.k *= zoom; v.cx += dx; }
      for (let q = 0; q < 6; q++) { const x = rnd(W), y = rnd(H); a.v.pickAt(x, y); b.v.pickAt(x, y); expect(a.v.picks).toEqual(b.v.picks); }
      a.v.draw(); b.v.draw();
      expect(sameBits(a.c.got.img!.data, b.c.got.img!.data), 'r=' + r + ' mode=' + mode).toBe(true);
      expect(a.c.log).toEqual(b.c.log);
      const p = new Uint32Array(a.c.got.img!.data.buffer); if (p.some(v => v !== p[0])) drawn++;
    }
    expect(drawn).toBeGreaterThan(N / 3);
  });
  test('地図重ねの間引き・位置・色・画素・断り', () => {
    let ok = 0;
    for (let r = 0; r < N; r++) {
      const n = r === 0 ? 700_001 : pick([1, 7, 300, 2000]), ps = cloud(n), zone = 1 + rnd(19), swap = rnd(3) === 0, mode = pick<PointColor>(['rgb', 'height', 'inten', 'class']);
      if (rnd(12) === 0) { const d = pick([3e6, 1e7, 1e9]); ps.min[0]! += d; ps.max[0]! += d; ps.org[0]! += d; }
      const run = (C: typeof PointMap): PointMap | string => { try { return new C(document.createElement('div'), ps, zone, swap, mode); } catch (e) { return String(e); } };
      const a = run(PointMap), b = run(RMap.PointMap as unknown as typeof PointMap);
      if (typeof a === 'string' || typeof b === 'string') { expect(a).toBe(b); continue; }
      ok++;
      for (const k of ['idx', 'mx', 'my', 'rgb'] as const) expect(sameBits(a[k], b[k]), k + ' r=' + r).toBe(true);
      const m2 = pick<PointColor>(['rgb', 'height', 'inten', 'class']);
      const ex = (ps.min[0]! + ps.max[0]!) / 2, ey = (ps.min[1]! + ps.max[1]!) / 2, [lat, lon] = swap ? PlaneCoords.toLatLon(zone, ex, ey) : PlaneCoords.toLatLon(zone, ey, ex);
      view.W = 40 + rnd(300); view.H = 40 + rnd(300); view.zoom = pick([10, 14, 17.25, 21]);
      const s = 256 * 2 ** view.zoom;
      view.x = Math.round((lon + 180) / 360 * s - view.W / 2); view.y = Math.round((1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2 * s - view.H / 2);
      const clip = rnd(2) ? { axis: rnd(4) - 1, lo: -5, hi: 3 } : null;
      const imgs = [a, b].map(m => { m.recolor(m2); m.clip = clip; const c = canvas(view.W, view.H); m.cv = c.cv; m.draw(); return c.got.img!.data; });
      expect(sameBits(a.rgb, b.rgb)).toBe(true);
      expect(sameBits(imgs[0]!, imgs[1]!), 'draw r=' + r).toBe(true);
    }
    expect(ok).toBeGreaterThan(N / 2);
  });
  test('面・点群との比べ (向きの見分け・面の高さ・差)', () => {
    for (let r = 0; r < N; r++) {
      const m = 2 + rnd(12), pts: number[] = [], tri: number[] = [], step = 5 + rnd(20);
      for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) pts.push(i * step + next(), j * step * 0.5 + next(), rnd(30) ? next() * 10 : NaN);
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = j * (m + 1) + i; if (rnd(8)) tri.push(a, a + 1, a + m + 1); if (rnd(8)) tri.push(a + 1, a + m + 2, a + m + 1); }
      if (!tri.length) continue;
      const P = Float64Array.from(pts), T = Uint32Array.from(tri), a = new Cmp.TinIndex(P, T), b = new RCmp.TinIndex(P, T);
      const n = 1 + rnd(500), org = [rnd(20), rnd(20), 1.5], flipped = rnd(2), pos = f32(n * 3, () => 0);
      for (let i = 0; i < n; i++) { const x = next() * m * step * 1.2, y = next() * m * step * 0.6; pos[i * 3] = flipped ? y : x; pos[i * 3 + 1] = flipped ? x : y; pos[i * 3 + 2] = next() * 9; }
      for (let q = 0; q < 20; q++) { const x = pick([next() * m * step, NaN, 0, -1]), y = next() * m * step * 0.6; expect(a.zAt(x, y)).toBe(b.zAt(x, y)); }
      const sample = pick([10, 4000]), fl = Cmp.detectFlip(pos, n, org, a, sample);
      expect(fl).toEqual(RCmp.detectFlip(pos, n, org, b, sample));
      const i0 = rnd(n), i1 = i0 + rnd(n - i0 + 1), order = rnd(2) ? Cmp.cellOrder(pos, n, a.cell, fl.flip) : undefined;
      const two = () => [new Float32Array(n).fill(7), new Float32Array(n).fill(7)] as const;
      let [x, y] = two();
      Cmp.surfaceDiffRange(pos, org, a, fl.flip, x, i0, i1, order); RCmp.surfaceDiffRange(pos, org, b, fl.flip, y, i0, i1, order);
      expect(sameBits(x, y)).toBe(true);
      expect(sameBits(Cmp.surfaceDiff(pos, n, org, a, fl.flip)!, RCmp.surfaceDiff(pos, n, org, b, fl.flip)!)).toBe(true);
      const ref = pos.map(v => v + (next() - 0.5)), cell = pick([1, 5, 30]);
      const ga = new Cmp.HeightGrid(ref, n, org, cell), gb = new RCmp.HeightGrid(ref, n, org, cell);
      [x, y] = two(); Cmp.cloudDiffRange(pos, org, ga, x, i0, i1); RCmp.cloudDiffRange(pos, org, gb, y, i0, i1); expect(sameBits(x, y)).toBe(true);
      const na = new Cmp.NearIndex(ref, n, org, cell), nb = new RCmp.NearIndex(ref, n, org, cell);
      [x, y] = two(); Cmp.c2cRange(pos, org, na, 4, x, i0, i1, order); RCmp.c2cRange(pos, org, nb, 4, y, i0, i1, order); expect(sameBits(x, y)).toBe(true);
    }
  });
  test('文字の点群 (区切り・引用符・点名・色の幅・切れた UTF-8・改行)', async () => {
    let ok = 0, slow = 0;
    const fp = (p: PointSet | null) => p && { ...p, pos: [...bits(p.pos)].join(), col: p.col && [...p.col].join(), inten: p.inten && [...bits(p.inten)].join(), cls: p.cls && [...p.cls].join() };
    for (let r = 0; r < N * 2; r++) {
      const d = pick([',', ',', ' ', '\t', ';', ' , ']), nl = pick(['\n', '\n', '\r\n', '\r']), names = rnd(3) === 0, head = pick(['x,y,z', 'name,x,y,z,r,g,b', 'X,Y,Z,Intensity,Class', '点名,x,y,z', 'e,n,h,red,green,blue,intensity,classification']).split(',');
      const nc = names ? head.length : 3 + rnd(6), colorMax = pick([1, 255, 255, 65535, 300]), label = !names && rnd(3) === 0;
      const cell = (c: number): string => {
        const h = names ? head[c]! : '';
        if (/name|点名/.test(h) || (label && c === 0)) return pick(['P' + rnd(99), '"Bench, ' + rnd(9) + '"', '"a""b' + d + '"', '測点' + rnd(9), '', '"12"']);
        if (rnd(60) === 0) return pick(['', ' ', 'x', 'Infinity', '-Infinity', '1e400', '0x10', '"3.5"', '　7　', '\u00a05', '1 2', '--1', '1.2.3', '\ufeff4', '"', '٣', '1_0', '+.5e1', 'NaN', '1e-7']);
        if (c < 3 + (label ? 1 : 0) || /^[xyzenh]$/i.test(h)) return pick([(next() * 2000 - 1000).toFixed(rnd(5)), String(rnd(1000)), (next() * 1e-3).toExponential(3)]);
        return colorMax === 1 && rnd(3) ? next().toFixed(3) : String(rnd(colorMax + 1));
      };
      let s = rnd(10) ? '' : '\ufeff';
      if (names) s += head.join(d.trim() || d) + nl;
      if (rnd(15) === 0) s += rnd(50) + nl;
      const rows = 1 + rnd(60);
      for (let i = 0; i < rows; i++) s += (rnd(20) ? '' : pick([' ', '\t', nl])) + Array.from({ length: rnd(25) ? nc : rnd(nc + 2) }, (_, c) => cell(c)).join(d) + (rnd(12) ? '' : pick([' ', '\t', d])) + (i < rows - 1 || rnd(2) ? nl : '');
      let b = new TextEncoder().encode(s);
      if (rnd(8) === 0) b = b.slice(0, b.length - rnd(Math.min(b.length, 9)));
      if (rnd(12) === 0) { b = b.slice(); b[rnd(b.length)] = pick([0x80, 0xE3, 0xFF, 34, 0]); }
      if (rnd(10) === 0) { const t = '測'; b = new Uint8Array([...b, ...new TextEncoder().encode(t).slice(0, 1 + rnd(3))]); }
      const f = () => new File([b as BlobPart], 'a.' + pick(['csv', 'xyz', 'txt', 'pts'])), file = f(), cap = pick([5, 20, 1e6]);
      const get = async (R: typeof PointRead) => { try { return fp(await R.read(file, { cap })); } catch (e) { return (e as Error).name + ': ' + (e as Error).message; } };
      const a = await get(PointRead), o = await get(RRead.PointRead as unknown as typeof PointRead);
      expect(a, 'r=' + r + ' ' + JSON.stringify(s.slice(0, 300))).toEqual(o);
      if (a && typeof a !== 'string') { ok++; if (/["測点　]/.test(s)) slow++; }
    }
    expect(ok).toBeGreaterThan(N); expect(slow).toBeGreaterThan(N / 10);
  });
});

/** でたらめな可逆 JPEG */
function randomJpeg(w: number, h: number, nc: number, prec: number) {
  const px = () => Uint16Array.from({ length: w * h }, () => rnd(4) ? rnd(2 ** prec) : pick([0, 2 ** prec - 1]));
  return encodeLossless({ w, h, comps: Array.from({ length: nc }, () => ({ h: 1, v: 1, px: px() })), prec, psv: 1 + rnd(7), pt: 0 });
}
describe('JPEG・TIFF (0.11951 の TypeScript と同じ)', () => {
  test('復号した JPEG の色の換算', () => {
    for (let r = 0; r < N; r++) {
      const w = 1 + rnd(20), h = 1 + rnd(20), nc = pick([1, 3, 4]), b = randomJpeg(w, h, nc, 2 + rnd(15)), im = decodeJpeg(b);
      const a = decodeJpegRgba(b, 1e9), o = RJpeg.jpegToRgba(RJpeg.to8bit(im), im.width, im.height, im.components);
      expect([a.width, a.height]).toEqual([w, h]);
      expect(sameBits(a.data, o)).toBe(true);
      const p = pick([1, 2, 5, 6]), t = decodeJpegRgba(b, 1e9, { ink: true, cmyk: p === 5 }), u = RTiff.kernelJpegRgba(b, p, 1e9);
      expect(sameBits(t.data, u.data)).toBe(true);
    }
    expect(() => decodeJpegRgba(new Uint8Array(9), 1)).toThrow('JPEG を読めませんでした');
  });
  test('JPEG・WebP の TIFF のブロックの合わせ (面順次・間引き・白黒反転・透明度・YCbCr)', async () => {
    // ブラウザーの復号の代わり: 頭の 2 バイトを幅・高さとし、残りの種からでたらめな絵を作る
    vi.stubGlobal('createImageBitmap', async (bl: Blob) => {
      const d = new Uint8Array(await bl.arrayBuffer()), w = d[0]!, h = d[1]!;
      if (!w || !h) throw new DOMException('x', 'InvalidStateError');
      return { width: w, height: h, close() {}, px: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => Math.imul(i + d[2]!, 2654435761) >>> 24) };
    });
    vi.stubGlobal('OffscreenCanvas', class { im: { px: Uint8ClampedArray } | null = null;
      getContext() { return { drawImage: (b: { px: Uint8ClampedArray }) => { this.im = b; }, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: this.im!.px }) }; } });
    let ok = 0;
    for (let r = 0; r < N; r++) {
      const W = 1 + rnd(50), H = 1 + rnd(50), ph = pick([0, 1, 2, 2, 6, 5]), planar = rnd(3) === 0 ? 2 : 1, spp = pick([1, 2, 3, 3, 4]), comp = pick([7, 7, 7, 50001]), tiled = rnd(2) === 0;
      const bw = tiled ? 16 * (1 + rnd(2)) : W, bh = tiled ? 16 : 1 + rnd(H), sub = [pick([1, 2]), pick([1, 2])], ext = pick([[], [0], [1], [2]]);
      const nb = (tiled ? Math.ceil(W / bw) : 1) * Math.ceil(H / bh) * (planar === 2 ? spp : 1);
      const blocks = Array.from({ length: nb }, () => {
        if (comp === 7 && rnd(5) === 0) return randomJpeg(bw, bh, planar === 2 ? 1 : pick([1, 3, 4]), pick([8, 12]));
        return new Uint8Array([rnd(15) ? bw : rnd(60), rnd(15) ? bh : rnd(60), rnd(256), 0]);
      });
      const tags: [number, number, number[]][] = [[256, 4, [W]], [257, 4, [H]], [258, 3, Array(spp).fill(8)], [259, 3, [comp]], [262, 3, [ph]], [277, 3, [spp]], [284, 3, [planar]]];
      if (tiled) tags.push([322, 4, [bw]], [323, 4, [bh]]); else tags.push([278, 4, [bh]]);
      if (ext.length) tags.push([338, 3, ext]);
      if (ph === 6 && rnd(2)) tags.push([530, 3, sub]);
      if (rnd(5) === 0) tags.push([274, 3, [1 + rnd(8)]]);
      const buf = tiff(tags, blocks, tiled ? 324 : 273, tiled ? 325 : 279), opt = rnd(3) ? undefined : { maxOut: 1 + rnd(W * H) };
      const get = async (D: typeof TiffDecoder) => { try { const x = await D.decode(buf, 0, opt as never); return { ...x, rgba: Buffer.from(x.rgba).toString('hex') }; } catch (e) { return (e as Error).name + ': ' + (e as Error).message; } };
      const a = await get(TiffDecoder), b = await get(RTiff.TiffDecoder as unknown as typeof TiffDecoder);
      expect(JSON.stringify(a) === JSON.stringify(b), JSON.stringify(tags) + (typeof a === 'string' ? a : '') + (typeof b === 'string' ? b : '')).toBe(true);
      if (typeof a !== 'string') ok++;
    }
    expect(ok).toBeGreaterThan(N / 3);
  });
});
/** 小さな TIFF (リトルエンディアン) */
function tiff(tags: [number, number, number[]][], blocks: Uint8Array[], offTag: number, cntTag: number): ArrayBuffer {
  let at = 8; const offs = blocks.map(b => { const o = at; at += b.length + (b.length & 1); return o; });
  const all = [...tags, [offTag, 4, offs], [cntTag, 4, blocks.map(b => b.length)]] as [number, number, number[]][];
  all.sort((a, b) => a[0] - b[0]);
  const ifd = at; let extra = ifd + 6 + all.length * 12;
  const buf = new ArrayBuffer(extra + all.reduce((s, t) => s + t[2].length * 4 + 4, 0)), v = new DataView(buf), u = new Uint8Array(buf);
  u.set([0x49, 0x49, 42, 0]); v.setUint32(4, ifd, true); blocks.forEach((b, i) => u.set(b, offs[i]));
  v.setUint16(ifd, all.length, true);
  all.forEach(([tag, type, vals], i) => {
    const e = ifd + 2 + i * 12, sz = type === 3 ? 2 : 4; let p = e + 8;
    v.setUint16(e, tag, true); v.setUint16(e + 2, type, true); v.setUint32(e + 4, vals.length, true);
    if (vals.length * sz > 4) { v.setUint32(p, extra, true); p = extra; extra += vals.length * 4; }
    vals.forEach((x, j) => sz === 2 ? v.setUint16(p + j * 2, x, true) : v.setUint32(p + j * 4, x, true));
  });
  return buf;
}
