// 【追加 0.11972】0.11951 までの TypeScript の凍結した写し (試験 wasm-kernels-11972 が rust/kernels の view_calc.rs と比べる)。直さないこと。
//   sxf-raster.ts の maskFrom、thumbnails.ts の CadEarlyThumb.fit、landxml-draw.ts の toGl・小さな面の辺と頂点・scene、landxml-gl.ts の格子と補間、
//   shapefile-view.ts の scene3d、geo-map.ts の fromGeoJson の toLL、geo-overlay.ts の drawDm の形作り、dm-view.ts の pick、sxf-attr-pick.ts の pick。ios/convert.ts は ios-convert.ts
import { CadArc, CadCircle, CadLine, CadPoint, CadPolyline, CadText } from '../../../../src/cad-engine/index';
import { segDist } from '../../../../src/cad-engine/common/pick';
import { PlaneCoords } from '../../../../src/app/formats/geo/plane-coords';
import { LANDXML_TIN_EDGES, POINT_MAP_GRID_CELL, POINT_MAP_GRID_MAX } from '../../../../src/common/limits';
import type { GlTin, Scene, SceneLine } from '../../../../src/app/formats/landxml/landxml-gl';
type P2 = [number, number];
type Pos = [number, number];
/* eslint-disable */

export const Px = {
  maskFrom(d: Uint8ClampedArray) {
    for (let i = 0; i < d.length; i += 4) {
      const a = 255 - Math.round((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000);
      d[i] = d[i + 1] = d[i + 2] = 0;
      d[i + 3] = a;
    }
  },
  fit(t: { width: number; height: number; rgba: Uint8ClampedArray }, size: number): ImageData {
    const out = new ImageData(size, size), d = out.data;
    d.fill(255);
    const k = Math.min(size / t.width, size / t.height), w = Math.max(1, Math.round(t.width * k)), h = Math.max(1, Math.round(t.height * k));
    const ox = (size - w) >> 1, oy = (size - h) >> 1, sw = t.width, sh = t.height, s = t.rgba;
    // 【変更 0.2181】横の位置・重みは列ごとに 1 回だけ求める (0.2161 までは行ごとに同じ計算をしていた。DynaCAD 538 件の一覧で 0.17 秒)。
    //   1 画素ごとの式と順は同じなので、出る画素も同じ
    const X0 = new Int32Array(w), X1 = new Int32Array(w), WX = new Float64Array(w);
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / k - 0.5)), x0 = Math.floor(fx);
      X0[x] = x0 * 4; X1[x] = Math.min(sw - 1, x0 + 1) * 4; WX[x] = fx - x0;
    }
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / k - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), wy = fy - y0;
      const r0 = y0 * sw * 4, r1 = y1 * sw * 4;
      let o = ((oy + y) * size + ox) * 4;
      for (let x = 0; x < w; x++, o += 4) {
        const wx = WX[x], a = r0 + X0[x], b = r0 + X1[x], c = r1 + X0[x], e = r1 + X1[x];
        d[o] = (s[a] * (1 - wx) + s[b] * wx) * (1 - wy) + (s[c] * (1 - wx) + s[e] * wx) * wy;
        d[o + 1] = (s[a + 1] * (1 - wx) + s[b + 1] * wx) * (1 - wy) + (s[c + 1] * (1 - wx) + s[e + 1] * wx) * wy;
        d[o + 2] = (s[a + 2] * (1 - wx) + s[b + 2] * wx) * (1 - wy) + (s[c + 2] * (1 - wx) + s[e + 2] * wx) * wy;
      }
    }
    return out;
  },
};

export function toGl(t: { pts: { get(i: number): number }; faces: { get(i: number): number; n: number }; n: number }, org: P2, zmin: number): GlTin | null {
    if (t.n < 3 || t.faces.n < 3) return null;
    const pos = new Float32Array(t.n * 3);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.n; i++) {
      const raw = t.pts.get(i * 3 + 2), z = raw === raw ? raw - zmin : 0;
      pos[i * 3] = t.pts.get(i * 3) - org[0];
      pos[i * 3 + 1] = -(t.pts.get(i * 3 + 1) - org[1]);
      pos[i * 3 + 2] = z;
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
    const idx = new Uint32Array(t.faces.n);
    for (let i = 0; i < idx.length; i++) idx[i] = t.faces.get(i);
    return { pos, idx, zmin: lo, zmax: hi, nPts: t.n, nTri: idx.length / 3 };
  }

interface Pt { id: string; p: P2; z: number }
export function smallTin(surfPts: Pt[][], faces: string[][][], org: P2, drawTin: boolean, hasTin: boolean, max = LANDXML_TIN_EDGES) {
    const notes: string[] = [];
    let tin = '';
    if (drawTin) {
      const seen = new Set<string>();
      const parts: string[] = [];
      surfPts.forEach((ps, si) => {
        const idx = new Map<string, P2>();
        for (const q of ps) idx.set(q.id, q.p);
        for (const f of faces[si]) {
          for (let e = 0; e < 3; e++) {
            const a = f[e], b = f[(e + 1) % 3];
            const key = si + ':' + (a < b ? a + '/' + b : b + '/' + a);
            if (seen.has(key)) continue;
            seen.add(key);
            const pa = idx.get(a), pb = idx.get(b);
            if (!pa || !pb) continue;
            // 【変更 0.796】小数 4 桁 (0.1 mm) にする。0.762 までは 2 桁 (1 cm) で、4 mm の辺が潰れた (0.680 のレビューの LandXML の面の精度)
            parts.push('M' + (pa[0] - org[0]).toFixed(4) + ' ' + (-(pa[1] - org[1])).toFixed(4) + 'L' + (pb[0] - org[0]).toFixed(4) + ' ' + (-(pb[1] - org[1])).toFixed(4));
            if (parts.length >= max) break;
          }
          if (parts.length >= max) break;
        }
      });
      if (parts.length >= max) notes.push('三角形が多いので、辺は先頭の 12 万本だけ描いています');
      tin = parts.join('');
    }
    // 小さな面は、ここで WebGL 用の頂点・三角形にもする (大きな面は流し読みで作る)。高さは最低を 0 にする
    const gl: GlTin[] = [];
    let zBase = 0, glZ: [number, number] = [0, 1];
    if (hasTin) {
      let zmin = Infinity, zmax = -Infinity;
      for (const ps of surfPts) for (const q of ps) { if (q.z < zmin) zmin = q.z; if (q.z > zmax) zmax = q.z; }   // NaN は比べて外れる
      if (!Number.isFinite(zmin)) { zmin = 0; zmax = 0; }   // 高さの無い面 (2 次元の TIN)
      zBase = zmin;
      glZ = [0, Math.max(zmax - zmin, 1e-6)];
      surfPts.forEach((ps, si) => {
        if (ps.length < 3 || !faces[si].length) return;
        const index = new Map<string, number>();
        const pos = new Float32Array(ps.length * 3);
        ps.forEach((q, i) => { index.set(q.id, i); pos[i * 3] = q.p[0] - org[0]; pos[i * 3 + 1] = -(q.p[1] - org[1]); pos[i * 3 + 2] = q.z === q.z ? q.z - zmin : 0; });
        const idx: number[] = [];
        for (const f of faces[si]) {
          const a = index.get(f[0]), b = index.get(f[1]), c = index.get(f[2]);
          if (a !== undefined && b !== undefined && c !== undefined) idx.push(a, b, c);
        }
        if (idx.length) gl.push({ pos, idx: Uint32Array.from(idx), zmin: 0, zmax: glZ[1], nPts: ps.length, nTri: idx.length / 3 });
      });
    }
    return { tin, notes, gl, glZ, zBase };
}

export function scene(m: any): Scene {
    const [ox, oy] = m.org;
    const w = m.planBox ? Math.max(m.planBox.x1 - ox, 1) : 1, h = m.planBox ? Math.max(m.planBox.y1 - oy, 1) : 1;
    const lines: SceneLine[] = [];
    let z0 = m.gl.length ? m.glZ[0] : Infinity, z1 = m.gl.length ? m.glZ[1] : -Infinity;
    for (const a of m.aligns) {
      if (a.plan.length < 2) continue;
      const pf = a.profs.find((p: any) => !p.ground);
      let z: number[] | null = null;
      if (pf?.pts.length) {
        const pts = pf.pts.toSorted((p: P2, q: P2) => p[0] - q[0]);
        // 【変更 0.506】測点は増える一方なので、探す位置を前へ進めるだけにする (線の点 × 縦断の点の 2 乗にしない)
        let k = 1;
        z = a.plan.map((_: unknown, i: number) => {
          const sta = a.staStart + a.cum[i];
          if (sta <= pts[0][0]) return pts[0][1];
          while (k < pts.length && sta > pts[k][0]) k++;
          if (k >= pts.length) return pts[pts.length - 1][1];
          const t = (sta - pts[k - 1][0]) / ((pts[k][0] - pts[k - 1][0]) || 1);
          return pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t;
        });
        for (const v of z) { z0 = Math.min(z0, v - m.zBase); z1 = Math.max(z1, v - m.zBase); }
      }
      lines.push({ name: a.name, en: a.plan, z });
    }
    for (const c of m.cg) if (c.z !== null) { z0 = Math.min(z0, c.z - m.zBase); z1 = Math.max(z1, c.z - m.zBase); }
    if (!Number.isFinite(z0) || !Number.isFinite(z1)) { z0 = 0; z1 = 1; }
    return {
      org: m.org, zBase: m.zBase, tins: m.gl, zr: m.gl.length ? m.glZ : [z0, z1], box: { w, h, z0, z1 },
      lines, cg: m.cg.map((c: any) => ({ name: c.name, code: c.code, e: c.p[0], n: c.p[1], z: c.z })),
      zone: m.cs.zone, datum: m.cs.datum, csText: m.cs.text
    };
}

const R_MERC = 6378137;
const mercX = (lon: number) => R_MERC * lon * Math.PI / 180;
const mercY = (lat: number) => R_MERC * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
export class MapPos { m0: P2 = [0, 0]; secLat = 1.2; tins: GlTin[] = [];
  constructor(scene: { org: P2; box: { w: number; h: number }; zone: number; tins: GlTin[] }) {
    const zone = scene.zone, [ox, oy] = scene.org, { w, h } = scene.box;
    const gN = (len: number) => Math.min(POINT_MAP_GRID_MAX, Math.max(17, Math.ceil(len / POINT_MAP_GRID_CELL) + 1));
    const GX = gN(w), GY = gN(h);
    const gx = new Float64Array(GX * GY), gy = new Float64Array(GX * GY);
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const [lat, lon] = PlaneCoords.toLatLon(zone, oy + h * j / (GY - 1), ox + w * i / (GX - 1));
      gx[j * GX + i] = mercX(lon); gy[j * GX + i] = mercY(lat);
    }
    const [cLat, cLon] = PlaneCoords.toLatLon(zone, oy + h / 2, ox + w / 2);
    this.m0 = [mercX(cLon), mercY(cLat)];   // 【変更 0.814】格子の真ん中の点の代わりに、範囲の真ん中を直接変換する
    this.secLat = 1 / Math.cos(cLat * Math.PI / 180);
    const interp = (e: number, n: number): P2 => {   // 格子に求めておいた値から、間の位置の値を補間する
      const u = Math.min(GX - 1.000001, Math.max(0, (e - ox) / (w || 1) * (GX - 1))), v = Math.min(GY - 1.000001, Math.max(0, (n - oy) / (h || 1) * (GY - 1)));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      const a = j * GX + i;
      const x = gx[a] * (1 - fu) * (1 - fv) + gx[a + 1] * fu * (1 - fv) + gx[a + GX] * (1 - fu) * fv + gx[a + GX + 1] * fu * fv;
      const y = gy[a] * (1 - fu) * (1 - fv) + gy[a + 1] * fu * (1 - fv) + gy[a + GX] * (1 - fu) * fv + gy[a + GX + 1] * fu * fv;
      return [x, y];
    };
      const tins: GlTin[] = scene.tins.map(t => {
        const pos = new Float32Array(t.pos.length);
        for (let i = 0; i < t.nPts; i++) {
          const [mx, my] = interp(t.pos[i * 3] + ox, oy - t.pos[i * 3 + 1]);
          pos[i * 3] = mx - this.m0[0]; pos[i * 3 + 1] = my - this.m0[1]; pos[i * 3 + 2] = t.pos[i * 3 + 2];
        }
        return { ...t, pos };
      });
      this.tins = tins;
  }
}

export function scene3d(d: { lines: number[][][]; tris: number[][]; pts: number[][] }, geographic: boolean): Scene | null {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const all = (f: (p: number[]) => void) => { for (const l of d.lines) l.forEach(f); d.tris.forEach(f); d.pts.forEach(f); };   // すべての点に f を当てる
    all(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); });
    if (!(x0 <= x1)) return null;
    const lat = (y0 + y1) / 2 * Math.PI / 180;
    const kx = geographic ? 111320 * Math.cos(lat) : 1, ky = geographic ? 110574 : 1;
    const E = (p: number[]) => (p[0] - x0) * kx, N = (p: number[]) => (p[1] - y0) * ky;   // 左下からの東・北の距離 (経緯度ならおよその m に)
    const lines = d.lines.map((l, i) => ({ name: String(i), en: l.map(p => [E(p), N(p)] as [number, number]), z: l.map(p => p[2]) }));
    const cg = d.pts.map((p, i) => ({ name: String(i), code: '', e: E(p), n: N(p), z: p[2] }));
    const tins: GlTin[] = [];
    if (d.tris.length >= 3) {
      const n = d.tris.length - d.tris.length % 3, pos = new Float32Array(n * 3), idx = new Uint32Array(n);
      for (let i = 0; i < n; i++) { const p = d.tris[i]; pos[i * 3] = E(p); pos[i * 3 + 1] = -N(p); pos[i * 3 + 2] = p[2] - z0; idx[i] = i; }
      tins.push({ pos, idx, zmin: 0, zmax: z1 - z0, nPts: n, nTri: n / 3 });
    }
    const zr = Math.max(z1 - z0, 1e-6);
    return { org: [0, 0], zBase: z0, tins, zr: [0, zr], box: { w: Math.max((x1 - x0) * kx, 1e-6), h: Math.max((y1 - y0) * ky, 1e-6), z0: 0, z1: zr, x0: 0, y0: 0 },
      lines, cg, zone: null, datum: '', csText: '' };
}

export function toLLOf(zone: number, opts: { swap?: boolean }) {
    let outside = 0;
    const toLL = (a: number[]): number[] | null => {
      // GeoJSON は 東 (Y)・北 (X) の順。X↔Y を選んだら 北・東 の順とみる
      const [lat, lon] = opts.swap ? PlaneCoords.toLatLon(zone, a[0], a[1]) : PlaneCoords.toLatLon(zone, a[1], a[0]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154) return a.length > 2 ? [lon, lat, ...a.slice(2)] : [lon, lat];
      outside++;
      return null;
    };
    return { toLL, outside: () => outside };
}

export function toLatLng(crs: { kind: string }, zone: number | null, x: number, y: number): [number, number] | null {
  if (crs.kind === 'geo') return [y, x];
  if (crs.kind !== 'plane' || !zone) return null;
  const r = PlaneCoords.toLatLon(zone, y, x);   // 引数は (X 北, Y 東)
  return Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] >= 20 && r[0] <= 46 && r[1] >= 122 && r[1] <= 154 ? r : null;
}

export function dmShapes(ents: any[], m: any, crs: { kind: string }, zone: number | null) {
    let outside = 0;
    const conv = (x: number, y: number): [number, number] | null => { const p = toLatLng(crs, zone, x, y); if (!p) { outside++; return null; } return [p[1], p[0]]; };
    const byElem = new Map<number, any[]>();
    // 図形の番号 k ごとに、地図の部品を並べる
    const put = (k: number, g: any) => { let a = byElem.get(k); if (!a) byElem.set(k, a = []); a.push(g); };
    for (const e of ents) {
      const k = Number(e.properties().handle);
      if (!Number.isInteger(k) || k < 0) continue;
      if (e instanceof CadPolyline) {
        const vs = e.vertices().map((v: any) => conv(v.point.x, v.point.y)).filter((p: any): p is [number, number] => !!p);
        if (vs.length < 2) continue;
        if (e.closed() && vs.length >= 3 && m.elems[k] && m.elems[k].t === 'E1') put(k, { type: 'Polygon', coordinates: [vs.concat([vs[0]])] });
        else put(k, { type: 'LineString', coordinates: e.closed() ? vs.concat([vs[0]]) : vs });
      } else if (e instanceof CadLine) {
        const a = conv(e.start().x, e.start().y), b = conv(e.end().x, e.end().y);
        if (a && b) put(k, { type: 'LineString', coordinates: [a, b] });
      } else if (e instanceof CadCircle || e instanceof CadArc) {
        const c = e.center(), rr = e.radius();
        const a0 = e instanceof CadArc ? e.startAngle() : 0;
        let a1 = e instanceof CadArc ? e.endAngle() : 360;
        if (a1 <= a0) a1 += 360;
        const n = Math.max(8, Math.min(64, Math.ceil((a1 - a0) / 10)));
        const vs: [number, number][] = [];
        for (let q = 0; q <= n; q++) { const t = (a0 + (a1 - a0) * q / n) * Math.PI / 180; const p = conv(c.x + rr * Math.cos(t), c.y + rr * Math.sin(t)); if (p) vs.push(p); }
        if (vs.length >= 2) put(k, { type: 'LineString', coordinates: vs });
      } else if (e instanceof CadPoint) {
        const p = conv(e.pos.x, e.pos.y);
        if (p) put(k, { type: 'Point', coordinates: p });
      }
    }
    const feats: any[] = [];
    for (const [k, gs] of byElem) feats.push({ type: 'Feature', properties: { k }, geometry: gs.length === 1 ? gs[0] : { type: 'GeometryCollection', geometries: gs } });
    return { feats, outside };
}

interface DmState { byElem: Map<number, any[]>; meta: any }
export function dmPick(st: DmState, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    let best = -1, bestD = tol;
    let inBest = -1, inArea = Infinity;
    for (const [k, ents] of st.byElem) {
      for (const e of ents) {
        if (!visible(e.properties().layerName)) continue;
        let d = Infinity;
        if (e instanceof CadPoint) d = Math.hypot(e.pos.x - wx, e.pos.y - wy);
        else if (e instanceof CadText) d = Math.hypot(e.pos.x - wx, e.pos.y - wy);
        else if (e instanceof CadLine) d = segDist(wx, wy, e.start().x, e.start().y, e.end().x, e.end().y);
        else if (e instanceof CadCircle || e instanceof CadArc) d = Math.abs(Math.hypot(e.center().x - wx, e.center().y - wy) - e.radius());
        else if (e instanceof CadPolyline) {
          const vs = e.vertices(), n = vs.length, closed = e.closed();
          let c = 0, area = 0;
          for (let i = 0; i < n - (closed ? 0 : 1); i++) {
            const a = vs[i].point, b = vs[(i + 1) % n].point;
            d = Math.min(d, segDist(wx, wy, a.x, a.y, b.x, b.y));
            if (closed) {
              if ((a.y > wy) !== (b.y > wy) && wx < (b.x - a.x) * (wy - a.y) / (b.y - a.y) + a.x) c++;
              area += a.x * b.y - b.x * a.y;
            }
          }
          if (closed && (c & 1) && st.meta.elems[k] && st.meta.elems[k].t === 'E1' && Math.abs(area) / 2 < inArea) { inArea = Math.abs(area) / 2; inBest = k; }
        }
        if (d <= bestD) { bestD = d; best = k; }
      }
    }
    return best >= 0 ? best : inBest;
}

const inside = (px: number, py: number, v: Array<{ x: number; y: number }>) => {
  let c = false;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    if ((v[i].y > py) !== (v[j].y > py) && px < (v[j].x - v[i].x) * (py - v[i].y) / (v[j].y - v[i].y) + v[i].x) c = !c;
  }
  return c;
};
interface SxfAttrGroup { ents: any[]; box: any }
type CadEntity = any;
export const SxfAttrPick = {
  dist(e: CadEntity, x: number, y: number): number {
    if (e instanceof CadLine) return segDist(x, y, e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y);
    if (e instanceof CadPolyline) {
      const v = e.verticesArr.map((q: any) => q.point);
      if (v.length >= 3 && e.closedFlag && inside(x, y, v)) return 0;
      let m = Infinity;
      for (let i = 1; i < v.length; i++) m = Math.min(m, segDist(x, y, v[i - 1].x, v[i - 1].y, v[i].x, v[i].y));
      if (e.closedFlag && v.length > 2) m = Math.min(m, segDist(x, y, v[v.length - 1].x, v[v.length - 1].y, v[0].x, v[0].y));
      return m;
    }
    const b = e.bounds();
    if (!Number.isFinite(b.minX)) return Infinity;
    return Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minY - y, 0, y - b.maxY));
  },
  pick(groups: SxfAttrGroup[], x: number, y: number, tol: number): SxfAttrGroup | null {
    let best: SxfAttrGroup | null = null, bd = Infinity, ba = Infinity;
    for (const g of groups) {
      const b = g.box!;
      if (x < b.minX - tol || x > b.maxX + tol || y < b.minY - tol || y > b.maxY + tol) continue;
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      for (const e of g.ents) {
        const d = SxfAttrPick.dist(e, x, y);
        if (d > tol) continue;
        if (d < bd - 1e-9 || (Math.abs(d - bd) <= 1e-9 && area < ba)) { best = g; bd = d; ba = area; }
      }
    }
    return best;
  }
};

export function wavCols(ch: Float32Array, cols: number) {
      const lo = new Float32Array(cols), hi = new Float32Array(cols);
      for (let c = 0; c < cols; c++) {
        const a = Math.floor(c * ch.length / cols), b = Math.max(a + 1, Math.floor((c + 1) * ch.length / cols));
        let mn = 0, mx = 0;
        for (let i = a; i < b && i < ch.length; i += 1 + ((b - a) >> 12)) { const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        lo[c] = mn; hi[c] = mx;
      }
      return { lo, hi };
}
export function waveColumns(w0: { lo: Float32Array; hi: Float32Array }, n: number) {
  const w = { lo: new Float32Array(n), hi: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * w0.lo.length / n), b = Math.max(a + 1, Math.floor((i + 1) * w0.lo.length / n));
    let mn = 0, mx = 0;
    for (let j = a; j < b; j++) { if (w0.lo[j] < mn) mn = w0.lo[j]; if (w0.hi[j] > mx) mx = w0.hi[j]; }
    w.lo[i] = mn; w.hi[i] = mx;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, -w.lo[i], w.hi[i]);
  const g = peak > 0 ? Math.min(1 / peak, 8) : 1;
  return { lo: w.lo, hi: w.hi, g };
}
