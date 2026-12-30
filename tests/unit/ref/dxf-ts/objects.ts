// 【追加 0.10860】0.10859 までの OBJECTS の読み (sortents.ts・xclip.ts・geodata.ts の fromDxf) の控え。中身はそのまま、import の位置だけ直した。
//   並べ替え (apply)・境界を付ける所 (attach)・値を整える所 (norm) は今の src を使う
import { SortEnts as SortEntsNow } from '../../../../src/cad-engine/common/sortents';
import type { SortTable } from '../../../../src/cad-engine/common/sortents';
import { XClip as XClipNow } from '../../../../src/cad-engine/common/xclip';
import { xclipPolygon } from '../xclip-poly-ts';   // 【変更 0.11004】本体から消したので凍結した写し
import { GeoDataReader as GeoNow } from '../dwg-ts/geodata';   // 【変更 0.11004】本体から消したので凍結した写し (norm は同じ)
import type { CadGeoData, Point2D } from '../../../../src/cad-engine/common/model';

// ハンドルの字を大文字の 16 進にそろえる (16 進でなければ '')
const hex = (s: string) => { const t = String(s || '').trim().toUpperCase(); return /^[0-9A-F]{1,16}$/.test(t) ? t : ''; };

export const SortEnts = {
  apply: SortEntsNow.apply,
  fromDxf(codes: Array<{ code: number; value: string }>): SortTable[] {
    const out: SortTable[] = [];
    let cur: SortTable | null = null, sub = false, ent = '';
    for (const { code, value } of codes) {
      if (code === 0) { if (cur?.owner && cur.sort.size) out.push(cur); cur = value.trim().toUpperCase() === 'SORTENTSTABLE' ? { owner: '', sort: new Map() } : null; sub = false; ent = ''; continue; }
      if (!cur) continue;
      if (code === 100) { sub = value.trim() === 'AcDbSortentsTable'; continue; }
      if (!sub) continue;
      if (code === 330 && !cur.owner) cur.owner = hex(value);
      else if (code === 331) ent = hex(value);
      else if (code === 5 && ent) { const s = hex(value); if (s) cur.sort.set(ent, BigInt('0x' + s)); ent = ''; }
    }
    if (cur?.owner && cur.sort.size) out.push(cur);
    return out;
  },
};
const XClip0 = { inverted: XClipNow.inverted };
export const XClip = {
  inverted: XClipNow.inverted,
  attach: XClipNow.attach,
  fromDxf(codes: Array<{ code: number; value: string }>): Map<string, Point2D[]> {
    const owner = new Map<string, string>();   // オブジェクト → 持ち主 (102 の中でない最初の 330)
    const filters: Array<{ h: string; pts: Array<[number, number]>; f40: number[] }> = [];
    let type = '', h = '', inGrp = false, own = '';
    let cur: { h: string; pts: Array<[number, number]>; f40: number[] } | null = null, sub = false, px: number | null = null;
    const invPts = new Map<string, Array<[number, number]>>();   // XRECORD のハンドル → 反転の内側の点
    let xrec: Array<[number, number]> | null = null, inSect = false;
    const flush = () => {
      if (h && own) owner.set(h, own);
      if (cur && h) { cur.h = h; filters.push(cur); }
      if (xrec && xrec.length >= 2 && h) invPts.set(h, xrec);
    };
    for (const { code, value } of codes) {
      const v = value.trim();
      if (code === 0) { flush(); type = v.toUpperCase(); h = ''; own = ''; inGrp = false; sub = false; px = null; cur = type === 'SPATIAL_FILTER' ? { h: '', pts: [], f40: [] } : null; xrec = null; inSect = false; continue; }
      if (code === 5 && !h) h = v.toUpperCase();
      else if (code === 102) {
        inGrp = v.startsWith('{');
        if (type === 'XRECORD' && !inGrp && v !== '}') { inSect = v === 'ACAD_INVERTEDCLIP_ROUNDTRIP'; if (inSect) xrec = []; px = null; }
      }
      else if (code === 330 && !inGrp && !own) own = v.toUpperCase();
      if (type === 'XRECORD' && inSect && xrec) {
        if (code === 10) px = parseFloat(v);
        else if (code === 20 && px !== null) { xrec.push([px, parseFloat(v)]); px = null; }
        continue;
      }
      if (!cur) continue;
      if (code === 100) { sub = v === 'AcDbSpatialFilter'; continue; }
      if (!sub) continue;
      if (code === 10) px = parseFloat(v);
      else if (code === 20 && px !== null) { cur.pts.push([px, parseFloat(v)]); px = null; }
      else if (code === 40) cur.f40.push(parseFloat(v));
    }
    flush();
    // 反転の XRECORD → 拡張辞書 → SPATIAL_FILTER
    const invOf = new Map<string, Array<[number, number]>>();
    for (const [xh, pts] of invPts) { const d = owner.get(xh), f = d && owner.get(d); if (f) invOf.set(f, pts); }
    const area = (q: Point2D[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of q) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return (x1 - x0) * (y1 - y0);
    };
    const out = new Map<string, Point2D[]>();
    for (const f of filters) {
      const d1 = owner.get(f.h), d2 = d1 && owner.get(d1), ins = d2 && owner.get(d2);
      if (!ins || f.f40.length < 24) continue;
      const m = f.f40.slice(f.f40.length - 24, f.f40.length - 12);
      let poly = xclipPolygon(f.pts, m);
      const ip = invOf.get(f.h);
      if (poly && ip) {
        const inner = xclipPolygon(ip, m);
        if (inner && area(inner) < area(poly)) poly = inner;
        XClip0.inverted.add(poly);
      }
      if (poly) out.set(ins, poly);
    }
    return out;
  },
};
const GeoDataReader0 = { norm: GeoNow.norm };
export const GeoDataReader = {
  norm: GeoNow.norm,
  fromDxf(codes: Array<{ code: number; value: string }>): CadGeoData | null {
    let i = codes.findIndex(c => c.code === 0 && c.value.trim().toUpperCase() === 'GEODATA');
    if (i < 0) return null;
    const g: CadGeoData = { ver: 2, type: 0, design: [0, 0], ref: [0, 0], hScale: 0, hUnits: 0, north: [0, 1], cs: '', rss: '' };
    let cs = '', last = '', sub = false;
    const num = (v: string) => parseFloat(v);
    for (i++; i < codes.length && codes[i].code !== 0; i++) {
      const { code, value } = codes[i];
      if (code === 100) { sub = value.trim() === 'AcDbGeoData'; continue; }
      if (!sub) continue;
      switch (code) {
        case 90: g.ver = parseInt(value) || 2; break;
        case 70: g.type = parseInt(value) || 0; break;
        case 10: g.design[0] = num(value); break;
        case 20: g.design[1] = num(value); break;
        case 11: if (g.ver > 1) g.ref[0] = num(value); break;
        case 21: if (g.ver > 1) g.ref[1] = num(value); break;
        case 41: if (g.ver === 1) g.ref[0] = num(value); break;
        case 40: if (g.ver === 1) g.ref[1] = num(value); else g.hScale = num(value); break;
        case 46: if (g.ver === 1) g.hScale = num(value); break;
        case 91: g.hUnits = parseInt(value) || 0; break;
        case 12: if (g.ver > 1) g.north[0] = num(value); break;
        case 22: if (g.ver > 1) g.north[1] = num(value); break;
        case 52: if (g.ver === 1) { const a = Math.PI / 2 - num(value) * Math.PI / 180; g.north = [Math.cos(a), Math.sin(a)]; } break;
        case 303: cs += value; break;
        case 301: last = value; break;
        case 302: g.rss = value; break;
        case 93: i = codes.length; break;   // 格子の点 (13/23・14/24) は読まない
      }
    }
    g.cs = (cs + last).replaceAll('^J', '\n').replaceAll('^I', '\t').replaceAll('^ ', '^');
    return GeoDataReader0.norm(g);
  },
};
