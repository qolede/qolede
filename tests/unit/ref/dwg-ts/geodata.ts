// 【凍結】55e928e の src/cad-engine/geodata.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// =================================================================================================
// 【追加 0.1183】図面の地理的位置 (GEODATA) を読む。AutoCAD の「地理的位置」(GEOGRAPHICLOCATION) で付けた、図面の 1 点 (design) が
// 座標系のどこ (ref) に当たるか・図面の 1 単位の長さ (hScale)・北の向き (north)・座標系の定義 (CS-MAP の XML) を持つオブジェクト。
//   ・DXF: OBJECTS の GEODATA。版 2 以降は 10/20 図面の点・11/21 座標系での位置・40 横の単位の尺度・91 単位・12/22 北の向き・
//     303 (続き)・301 (最後) 座標系の定義・302 GeoRSS。版 1 (AutoCAD 2009) は 40/41 が位置の y/x、46 が尺度、52 が北の角度。
//   ・DWG: クラス名 GEODATA のオブジェクト。並びは acad-ts (MIT) の DwgObjectReader._readGeoData と同じ。
//   ・座標系の解釈 (平面直角の系を決める・経緯度にする) は本体 (app/formats/geo/cad-geo.ts) が行う。ここは値を読むだけ。
// =================================================================================================
import type { CadGeoData } from '../../../../src/cad-engine/common/model';
import type { DwgBitReader } from './dwg-bits';

/** 単位の番号 (DXF の $INSUNITS と同じ) → m。分からなければ 0 */
const UNIT_M: Record<number, number> = { 1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 0.0000000254, 9: 0.0000254, 10: 0.9144, 14: 0.1, 15: 10, 16: 100, 21: 1200 / 3937 };

export const GeoDataReader = {
  /** 値を確かめて整える。使えなければ null (位置が数でない・尺度が 0 以下で単位からも決まらない) */
  norm(g: CadGeoData): CadGeoData | null {
    // 点の x・y がどちらも有限の数か
    const fin = (p: [number, number]) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
    if (!fin(g.design) || !fin(g.ref)) return null;
    if (!(Number.isFinite(g.hScale) && g.hScale > 0)) g.hScale = UNIT_M[g.hUnits] || 0;
    if (!(g.hScale > 0)) return null;
    const n = Math.hypot(g.north[0], g.north[1]);
    g.north = Number.isFinite(n) && n > 1e-12 ? [g.north[0] / n, g.north[1] / n] : [0, 1];
    g.cs = String(g.cs || '');
    g.rss = String(g.rss || '');
    return g;
  },
  /** DXF の OBJECTS の群コードから、最初の GEODATA を読む。無ければ null */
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
    return GeoDataReader.norm(g);
  },
  /** DWG の GEODATA の本体 (共通の見出しの後)。T は文字を読む (R2007 以降は文字の流れ)。ハンドル (所有のブロック) は読まない */
  fromDwg(r: DwgBitReader, T: () => string): CadGeoData | null {
    const ver = r.readBL();
    const type = r.readBS();
    const g: CadGeoData = { ver, type, design: [0, 0], ref: [0, 0], hScale: 0, hUnits: 0, north: [0, 1], cs: '', rss: '' };
    const p3 = () => { const p = r.read3BD(); return [p[0], p[1]] as [number, number]; };
    if (ver === 1) {
      g.ref = p3();
      g.hUnits = r.readBL();
      g.design = p3();
      r.read3BD();
      r.read3BD();   // 上の向き
      const a = Math.PI / 2 - r.readBD();
      g.north = [Math.cos(a), Math.sin(a)];
      r.read3BD();
      g.cs = T();
      g.rss = T();
      g.hScale = r.readBD();
    } else if (ver === 2 || ver === 3) {
      g.design = p3();
      g.ref = p3();
      g.hScale = r.readBD();
      g.hUnits = r.readBL();
      r.readBD(); r.readBL();   // 縦の尺度・単位
      r.read3BD();   // 上の向き
      const n = r.read2RD();
      g.north = [n[0], n[1]];
      r.readBL(); r.readBD(); r.readBit(); r.readBD(); r.readBD();   // 尺度の見積もり方・利用者の尺度・海面補正・海面の高さ・投影の半径
      g.cs = T();
      g.rss = T();
    } else return null;
    return GeoDataReader.norm(g);
  }
};
