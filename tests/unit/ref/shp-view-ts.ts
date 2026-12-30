// 【追加 0.9721】0.9720 までの Shapefile の本体の側の、文字コードの決め方 (ShpEncoding)・座標系の読み (Prj)・巻き数 (windingOf)・
// 地物の選び方 (ShpView.pick) を凍結したもの (src/app/formats/geo/shapefile-view.ts)。rust/kernels の shp_view.rs と結果を比べる
// (wasm-kernels-9721-shp-view.test.ts)。直さない
import { sniffTextEncoding } from '../../../src/common/text-encoding';
import { CadPoint, CadPolyline } from '../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../src/cad-engine/common/model';
import { segDist } from '../../../src/cad-engine/common/pick';
import { PlaneCoords, zoneOfEpsg } from './plane-coords-ts';

export const ShpEncoding = {
  /** .cpg の中身 (UTF-8・SJIS・932・CP932・ANSI 932 など) を TextDecoder の名前にする。分からなければ null */
  fromCpg(text: string): string | null {
    const t = String(text || '').replace(/^﻿/, '').trim().toUpperCase().replace(/^ANSI\s*/, '');
    if (!t) return null;
    if (/^(UTF-?8|65001)$/.test(t)) return 'utf-8';
    if (/^(S(HIFT)?[-_]?JIS|(CP|MS|WINDOWS-?)?932|WINDOWS-31J|X-SJIS)$/.test(t)) return 'shift_jis';
    if (/^(EUC[-_]?JP|20932|51932)$/.test(t)) return 'euc-jp';
    if (/^(ISO[-_]?2022[-_]?JP|50220|50221|50222)$/.test(t)) return 'iso-2022-jp';
    if (/^(UTF-?16(LE)?|1200)$/.test(t)) return 'utf-16le';
    // 【追加 0.969】ISO 8859 の書き方 (88591・8859-1・8859_1・ISO-8859-1)
    const iso = /^(?:ISO[-_ ]?)?8859[-_ ]?(\d{1,2})$/.exec(t);
    if (iso) { try { return new TextDecoder('iso-8859-' + iso[1]).encoding; } catch { return null; } }
    const n = /^(?:CP|WINDOWS-?)?(\d{3,5})$/.exec(t);
    // 【追加 0.952】中国語・韓国語・タイ語のコードページは、ブラウザーの知る名前にする (ibm936 などは断られ、Shift_JIS で読んで化けた)
    const CJK: Record<string, string> = { '936': 'gbk', '949': 'euc-kr', '950': 'big5', '874': 'windows-874' };
    const name = n ? (Object.hasOwn(CJK, n[1]) ? CJK[n[1]] : n[1] === '1252' || n[1].length === 4 && n[1].startsWith('125') ? 'windows-' + n[1] : (n[1] === '28591' ? 'iso-8859-1' : 'ibm' + n[1])) : t.toLowerCase();
    try { return new TextDecoder(name).encoding; } catch { return null; }
  },
  /** .dbf の言語ドライバ ID。日本語 (コードページ 932) だけを見る。0x57 (その PC の ANSI) などは分からないとして null */
  fromLdid(b: number): string | null {
    if (b === 0x13 || b === 0x7B) return 'shift_jis';
    return null;
  },
  /** 【追加 0.972】日本語でない言語ドライバ ID のコードページ (ブラウザーが読めるものだけ)。分からなければ null */
  LDID_OTHER: { 0x03: 'windows-1252', 0x57: '', 0x58: 'windows-1252', 0x59: 'windows-1252', 0x26: 'ibm866', 0x65: 'ibm866',
    0x4D: 'gbk', 0x7A: 'gbk', 0x4E: 'euc-kr', 0x79: 'euc-kr', 0x4F: 'big5', 0x78: 'big5', 0x50: 'windows-874', 0x7C: 'windows-874',
    0x7D: 'windows-1255', 0x7E: 'windows-1256', 0xC8: 'windows-1250', 0xC9: 'windows-1251', 0xCA: 'windows-1254', 0xCB: 'windows-1253',
    0xCC: 'windows-1257', 0x96: 'x-mac-cyrillic' } as Record<number, string>,
  fromLdidOther(b: number): string | null {
    const n = ShpEncoding.LDID_OTHER[b];
    if (!n) return null;
    try { return new TextDecoder(n).encoding; } catch { return null; }
  },
  label(enc: string) {
    return ({ 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'iso-2022-jp': 'ISO-2022-JP', 'utf-16le': 'UTF-16' } as Record<string, string>)[enc] || enc;
  },
  /** 決めた文字コードと、その理由 */
  resolve(cpgText: string | null, ldid: number, sample: Uint8Array): { enc: string; why: string } {
    if (cpgText !== null) {
      const c = ShpEncoding.fromCpg(cpgText);
      if (c) return { enc: c, why: '.cpg による' };
    }
    const l = ShpEncoding.fromLdid(ldid);
    if (l) return { enc: l, why: '.dbf の言語ドライバ ID 0x' + ldid.toString(16).toUpperCase().padStart(2, '0') + ' による' };
    const s = sniffTextEncoding(sample);
    const cpgNote = cpgText !== null ? ' (.cpg の「' + String(cpgText).trim().slice(0, 20) + '」は分からない名前)' : '';
    // 【追加 0.972】日本語でない言語ドライバ ID (1252・中国語・韓国語など)。日本のソフトが既定の値 (0x03 など) のまま Shift_JIS で
    // 書くことがあるので、中身が UTF-8 か Shift_JIS として正しく読めるときはそちらを先にし、どちらでも読めないときだけ ID に従う
    const o = ShpEncoding.fromLdidOther(ldid);
    const hex = '0x' + ldid.toString(16).toUpperCase().padStart(2, '0');
    // 【追加 0.977】中国語・韓国語や、ラテン文字でない言語の ID は、日本のソフトが既定値として書くことはまず無い。
    // 一方、その中身は Shift_JIS としても読めてしまう (GBK の「北京市」が半角カナになった) ので、UTF-8 でなければ ID に従う
    // 【追加 0.2501】中身が EUC-JP・JIS と見分けられたときは、ID より先にそれを使う (0.2500 までは中身を UTF-8 か Shift_JIS としか見なかった。E1)
    const sl = s.toLowerCase();
    // 中国語・韓国語の ID は今までどおり ID に従う (GBK の 2 バイトの字は EUC-JP としても読めてしまう)
    if ((sl === 'euc-jp' || sl === 'iso-2022-jp') && (!o || /^windows-125[0247]$/.test(o))) return { enc: sl, why: '中身から推定' + (o ? ' (言語ドライバ ID ' + hex + ' は ' + ShpEncoding.label(o) + ')' : '') + cpgNote };
    if (o && s !== 'utf-8' && !/^windows-125[0247]$/.test(o)) return { enc: o, why: '.dbf の言語ドライバ ID ' + hex + ' による' + cpgNote };
    if (o && s !== 'utf-8') {
      let sj = true;
      try { new TextDecoder('shift_jis', { fatal: true }).decode(sample); } catch { sj = false; }
      if (!sj) return { enc: o, why: '.dbf の言語ドライバ ID ' + hex + ' による' + cpgNote };
      return { enc: 'shift_jis', why: '中身から推定 (言語ドライバ ID ' + hex + ' は ' + ShpEncoding.label(o) + ' だが、Shift_JIS として読める)' + cpgNote };
    }
    // 【変更 0.2501】推し量った文字コードをそのまま (UTF-16 の BOM もそのとおりに。0.2500 までは UTF-8 以外を全部 Shift_JIS にした)
    return { enc: sl === 'shift_jis' ? 'shift_jis' : sl, why: '中身から推定' + cpgNote };
  }
};

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];
// 第 N 系 (ローマ数字)
const KANJI_ZONE = (n: number) => '第' + ROMAN[n] + '系';
export const Prj = {
  /** WKT から、人が読める座標系の名前を作る。分からないときは WKT の名前のまま */
  describe(wkt: string): { label: string; name: string; geographic: boolean; zone: number } {
    const t = String(wkt || '').replace(/^﻿/, '').trim();
    const head = /^\s*(PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[\s*"([^"]*)"/i.exec(t);
    const kind = head ? head[1].toUpperCase() : '';
    const name = head ? head[2] : '';
    const all = t.toUpperCase().replace(/[\s_-]+/g, '');
    const datum = /JGD2024/.test(all) ? 'JGD2024' : /JGD2011/.test(all) ? 'JGD2011' : /JGD2000/.test(all) ? 'JGD2000' : /TOKYO/.test(all) ? '日本測地系 (旧)' : /WGS1984|WGS84/.test(all) ? 'WGS84' : '';
    // 座標系そのものの EPSG 番号。【変更 0.952】外側の括弧のすぐ内の AUTHORITY・ID だけを見る (外側に無い WKT で、内側の単位の
    // EPSG:9001 (メートル) を座標系の番号として出した)
    const depthAt: number[] = [];
    { let d = 0, q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === '"') q = !q; else if (!q && (c === '[' || c === '(')) d++; else if (!q && (c === ']' || c === ')')) d--; depthAt[i] = d; } }
    const ids = Array.from(t.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)).filter(m => (m.index || 0) > 0 && depthAt[(m.index || 0) - 1] === 1).map(m => Number(m[1]));
    const epsg = ids.length ? ids[ids.length - 1] : 0;
    let zone = 0;
    const zm = /JAPAN(?:PLANERECTANGULARCS|ZONE)([IVX]+|\d{1,2})(?![IVX\d])/.exec(all);
    if (zm) zone = /^\d+$/.test(zm[1]) ? Number(zm[1]) : ROMAN.indexOf(zm[1]);
    // EPSG の番号から: 第 I 系の番号 (JGD2011・JGD2000・旧日本測地系)。どれも第 XIX 系まで続き番号
    // 【変更 0.1107】JGD2024 の平面直角 + 標高の複合の座標系 (10162〜・11319〜) も (zoneOfEpsg)
    if (!zone && epsg) { const ez = zoneOfEpsg(epsg); if (ez) zone = ez.zone; }
    if (zone < 1 || zone > 19) zone = 0;
    // 【追加 0.972】名前・EPSG の番号で分からないときは、投影の数値 (横メルカトル・縮尺係数 0.9999・原点の緯度経度・偽の東距と北距 0)
    // が平面直角座標系のどの系の原点と同じかで決める
    let fromParams = false;
    if (!zone) { const z = Prj.zoneFromParams(t); if (z) { zone = z; fromParams = true; } }
    const geographic = /^GEOG|^GEOD/.test(kind);
    const ds = datum ? ' (' + datum + ')' : '';
    let label: string;
    if (zone) label = '平面直角座標系 ' + KANJI_ZONE(zone) + ds + (fromParams ? ' (投影の数値から)' : '');
    else if (geographic) label = '経緯度' + ds;
    else {
      const um = /UTMZONE(\d{1,2})([NS]?)/.exec(all);
      label = um ? 'UTM 座標系 第 ' + um[1] + ' 帯' + (um[2] === 'S' ? ' (南半球)' : '') + ds : (name || '名前の分からない座標系');
    }
    if (epsg) label += '、EPSG:' + epsg;
    return { label, name, geographic, zone };
  },
  /** 【追加 0.972】WKT の投影の数値から平面直角座標系の系 (1〜19) を決める。合わなければ 0。WKT 1 (PARAMETER) と WKT 2 の名前を読む */
  zoneFromParams(wkt: string): number {
    const up = wkt.toUpperCase();
    if (!/PROJECTION\s*\[\s*"TRANSVERSE[_ ]MERCATOR"|METHOD\s*\[\s*"TRANSVERSE MERCATOR"/.test(up)) return 0;
    const ps = new Map<string, number>();
    for (const m of wkt.matchAll(/PARAMETER\s*\[\s*"([^"]+)"\s*,\s*(-?[\d.]+(?:[eE][-+]?\d+)?)/gi)) ps.set(m[1].toLowerCase().replace(/[\s_]+/g, ''), Number(m[2]));
    // パラメーターの名前の候補を順に引く (どれも無ければ NaN)
    const get = (...names: string[]) => { for (const n of names) if (ps.has(n)) return ps.get(n) as number; return NaN; };
    const lat = get('latitudeoforigin', 'latitudeofnaturalorigin'), lon = get('centralmeridian', 'longitudeofnaturalorigin');
    const k = get('scalefactor', 'scalefactoratnaturalorigin');
    const fe = get('falseeasting'), fn = get('falsenorthing');
    if (!(Math.abs(k - 0.9999) < 1e-9) || (Number.isFinite(fe) && fe !== 0) || (Number.isFinite(fn) && fn !== 0)) return 0;
    const i = PlaneCoords.ORIGIN.findIndex(o => Math.abs(o[0] - lat) < 1e-6 && Math.abs(o[1] - lon) < 1e-6);
    return i + 1;
  }
};

/** 【追加 0.969】閉じた輪 pts (始点を繰り返さない) の、点 (x, y) の周りの巻き数 (反時計回り +1・時計回り -1)。
 *  Shapefile の面は輪の向きで内側が決まるので、輪ぜんぶの巻き数の和が 0 でなければ内側 (規格の「右手側が内側」と同じ) */
export function windingOf(pts: { x: number; y: number }[], x: number, y: number): number {
  let w = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const cross = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
    if (a.y <= y) { if (b.y > y && cross > 0) w++; }
    else if (b.y <= y && cross < 0) w--;
  }
  return w;
}

export function pick(st: { byRec: Map<number, CadEntity[]>; base: number }, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    let best = -1, bestD = tol;
    let inBest = -1, inArea = Infinity;
    for (const [k, ents] of st.byRec) {
      // 【変更 0.969】内側は巻き数で決める (規格: 輪の向きの右手側が内側)。面積は向き付きの和 (穴は引く)。
      // マルチパッチの三角形は向きがそろわないので、輪ごとの面積の大きさを足す
      let winding = 0, area = 0, poly = false;
      for (const e of ents) {
        if (!visible(e.properties().layerName)) continue;
        if (e instanceof CadPoint) {
          const d = Math.hypot(e.pos.x - wx, e.pos.y - wy);
          if (d <= bestD) { bestD = d; best = k; }
        } else if (e instanceof CadPolyline) {
          const vs = e.vertices(), n = vs.length, closed = e.closed();
          let ringArea = 0;
          for (let i = 0; i < n - (closed ? 0 : 1); i++) {
            const a = vs[i].point, b = vs[(i + 1) % n].point;
            const d = segDist(wx, wy, a.x, a.y, b.x, b.y);
            if (d <= bestD) { bestD = d; best = k; }
            if (closed) ringArea += a.x * b.y - b.x * a.y;
          }
          if (closed) { poly = true; winding += windingOf(vs.map(v => v.point), wx, wy); area += st.base === 31 ? Math.abs(ringArea) : ringArea; }
        }
      }
      if (poly && (st.base === 5 || st.base === 31) && winding !== 0) {
        const a = Math.abs(area) / 2;
        if (a < inArea) { inArea = a; inBest = k; }
      }
    }
    return best >= 0 ? best : inBest;
  }
