// 【追加 0.9741】0.9731 までの TypeScript の DM の読み取りを凍結したもの (wasm-kernels-9741.test.ts が新しい版と比べる)。import の置き場と、Shift_JIS をブラウザと同じ字にする所 (【試験用】) 以外そのまま。
// =================================================================================================
// 【追加 0.957】数値地形図データ (DM・拡張 DM) を読む (DmReader)。
//   規格: 作業規程の準則 付録 7 公共測量標準図式「数値地形図データファイル仕様」。1 レコード 84 バイトの固定長 (書式は FORTRAN の
//   A・I・X)。見本 (作者の手元の国土基本図の DM 5 つ) は全行 84 バイト・改行 CRLF・Shift_JIS で、インデックスレコード (I) は無く
//   図郭レコード (M) から始まっていた。
//   レコード:
//     I  インデックス (a) 座標系・計画機関名・図郭数など、(b) 図郭識別番号、(c) 使用分類コード ↔ 標準の分類コード
//     M  図郭 (a) 図郭識別番号・名称・地図情報レベル・修正回数、(b) 図郭の四隅の座標 (m)・座標値の単位、(c) 隣接図郭、
//        (d) 作成年月・測地成果識別コード、(e) 作業機関名・図郭座標の端数、(f) 撮影コース。(d)(e)(f) は修正のたびに足される
//     H  レイヤー・要素グループのヘッダー (分類コード・要素数)
//     E1 面・E2 線・E3 円・E4 円弧・E5 点・E6 方向・E7 注記・E8 属性 (要素レコード。直後に実データのレコードが続く)
//     G  グリッド・T 不整三角網 (TIN) のヘッダー
//   図郭の (c)(d)(e)(f) の並びは見本によって違った (隣接図郭の行が無い、(d) の撮影コースのレコード数と (f) の数が合わない)。
//   そこで M の後ろは、次の H・E・G・T・M までを図郭の見出しとして中身で見分ける。
//   座標は図郭の左下からの値で、単位は図郭 (b) の「座標値の単位」(1 = mm、10 = cm、999 = m)。X は北、Y は東 (測量の向き)。
//   図 (CadDocument) の座標は x = Y (東)、y = X (北) の m (絶対の平面直角座標)。
//   注記: 縦横区分・文字列の方向 (度)・字大・字隔 (0.1 mm、図上)・線号・文字列 (64 バイトずつ、続きは次のレコード)。
//     字大は図上の大きさなので、地上の大きさは 字大 × 地図情報レベル / 10000 (m)。
//   座標系は I の座標系 (系番号)、無ければ国土基本図の図郭番号 (先頭 2 桁が系。続く 2 文字の区画と図郭の座標が合うときだけ) で決める。
//   図形の handle は要素の番号 (0 から)。本体 (src/app/formats/geo/dm-view.ts) が handle で要素の属性を引く。図郭の枠は '-1'。
// =================================================================================================
import { SJIS_WHATWG } from './sjis-whatwg';   // 【試験用】
import { FormatError, UserError } from '../../../src/common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../../src/common/limits';
import { CadArc, CadCircle, CadColor, CadDocument, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../src/cad-engine/common/model';
import { DM_CODE_NAMES } from './dm-codes-ts';

const DM_REC = 84;
/** 図郭 (b) の「座標値の単位」→ 1 の値の長さ (m)。1 = mm、10 = cm、999 = m */
const DM_UNIT_M: Record<number, number> = { 1: 0.001, 10: 0.01, 999: 1 };
export const DM_TYPE_NAMES: Record<string, string> = { E1: '面', E2: '線', E3: '円', E4: '円弧', E5: '点', E6: '方向', E7: '注記', E8: '属性', E9: '(E9)' };

interface DmHistory { made: string; survey: string; device: string; approval: string; geodetic: number; frameCode: number; method: number; org: string }
interface DmSheet {
  id: string; name: string; level: number; title: string; mods: number;
  unit: number;                 // 座標値の単位 (1・10・999)
  ll: [number, number];         // 左下 [X 北, Y 東] (m、端数込み)
  ur: [number, number];         // 右上
  elements: number; records: number;   // 図郭 (b) に書かれた要素数・レコード数
  history: DmHistory[];
  neighbors: string[];
}
interface DmIndex { zone: number; planner: string; sheets: number; year: number; rule: string; version: number; codes: { use: number; std: number; note: string }[] }
/** 要素 1 つの属性 (図形を押したときに出す) */
export interface DmElem {
  t: string;        // E1〜E8
  c: number;        // 分類コード
  id: number;       // 要素識別番号
  fig: number;      // 図形区分
  data: number;     // 実データ区分
  acc: string;      // 精度区分 (2 桁)
  n: number;        // データ数
  av: number | null;  // 属性数値 (標高など。mm)
  ak: number;       // 属性区分
  got: string;      // 取得年月
  text: string;     // 注記の文字列・属性レコードの中身
  sheet: number;    // 図郭の番号 (sheets の添字)
  line: number;     // 要素レコードの行 (1 から)
  rx: number; ry: number;   // 代表点 (図の座標: x 東, y 北。無ければ NaN)
}
export interface DmMeta {
  index: DmIndex | null;
  sheets: DmSheet[];
  zone: number | null;          // 平面直角座標系の系 (分からなければ null)
  zoneWhy: string;              // 系の決め方の説明
  geodetic: number;             // 測地成果識別コード (0 日本測地系・1 世界測地系・2 変換。分からなければ -1)
  elems: DmElem[];
  counts: Record<string, number>;     // 要素の種類 (E1 など) ごとの数
  layers: { code: number; name: string; n: number }[];   // 分類コードごとの要素の数 (コードの順)
  grids: number; tins: number; attrs: number;
  bbox: number[] | null;        // 図郭の範囲 [Xmin, Ymin, Xmax, Ymax] (測量の向き)
  lines: number;
  encoding: string;
}

// ---- バイトの読み方 ----
const SJIS = SJIS_WHATWG;   // 【試験用】ブラウザと同じ字 (sjis-whatwg.ts)
// asc はバイト a〜b を ASCII の字に、sj は Shift_JIS の字に (前後の空白を除く)
const asc = (r: Uint8Array, a: number, b: number) => { let s = ''; for (let i = a; i < b && i < r.length; i++) s += String.fromCharCode(r[i]); return s; };
const sj = (r: Uint8Array, a: number, b: number) => SJIS.decode(r.subarray(Math.min(a, r.length), Math.min(b, r.length))).replace(/[\s　]+$/, '').replace(/^\s+/, '');
/** 数の欄 (空白は null)。小数を書いたものもある (見本の注記の方向 43.25) */
const nf = (r: Uint8Array, a: number, b: number): number | null => { const t = asc(r, a, b).trim(); if (!t) return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
// 数の欄。空白なら d
const ni = (r: Uint8Array, a: number, b: number, d = 0) => { const v = nf(r, a, b); return v === null ? d : v; };

/** バイト列を 84 バイトのレコードに分ける (改行があれば行で。行の末尾の空白が削られていても 84 バイトまで空白で埋める) */
export function dmRecords(u8: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  const pad = (s: Uint8Array) => { if (s.length >= DM_REC) return s; const p = new Uint8Array(DM_REC).fill(0x20); p.set(s); return p; };
  if (u8.includes(0x0A) && u8.indexOf(0x0A) <= DM_REC + 2) {
    let a = 0;
    while (a < u8.length) {
      let e = u8.indexOf(0x0A, a);
      if (e < 0) e = u8.length;
      let z = e;
      if (z > a && u8[z - 1] === 0x0D) z--;
      const line = u8.subarray(a, z);
      if (!(line.length === 0 || (line.length === 1 && line[0] === 0x1A))) out.push(pad(line));
      a = e + 1;
    }
  } else {
    for (let a = 0; a + 1 < u8.length; a += DM_REC) {
      const s = u8.subarray(a, Math.min(u8.length, a + DM_REC));
      if (s.length === 1 && s[0] === 0x1A) break;
      out.push(pad(s));
    }
  }
  return out;
}

/** データの始まりのレコード (H・E1〜E9・G・T・M・I) か。図郭の見出しの行と取り違えないよう、決まった桁が数かも見る */
export function dmIsHead(r: Uint8Array): string {
  const t = asc(r, 0, 2);
  const numOrBlank = (a: number, b: number) => /^ *-?\d*$/.test(asc(r, a, b));
  if (/^E[1-9]$/.test(t)) return numOrBlank(2, 6) && numOrBlank(27, 31) && numOrBlank(31, 35) && /^ *\d+$/.test(asc(r, 31, 35)) ? t : '';
  if (t === 'H ') return numOrBlank(2, 6) && numOrBlank(18, 23) ? t : '';
  if (t === 'G ' || t === 'T ') return numOrBlank(2, 6) && numOrBlank(18, 26) ? t : '';
  if (t === 'M ') return numOrBlank(30, 35) ? t : '';
  if (t === 'I ') return numOrBlank(2, 4) ? t : '';
  return '';
}

/** 【追加 0.1425】インデックスファイル (.dmi) の最初のインデックスレコード (I) の座標系 (2〜3 桁目、1〜19)。無ければ null。
 *  I レコードを持たない DM でも、同じフォルダの .dmi に系が書いてある (dmconverter (GPL-2.0) の read_dmi_coordinate_system を
 *  情報として参考にした。コードは写していない) */
export function dmiZone(u8: Uint8Array): number | null {
  for (const r of dmRecords(u8.subarray(0, Math.min(u8.length, DM_REC * 4 + 8)))) {
    if (dmIsHead(r) !== 'I ') continue;
    const z = ni(r, 2, 4);
    return Number.isInteger(z) && z >= 1 && z <= 19 ? z : null;
  }
  return null;
}

/** 先頭が DM らしいか (最初の空でないレコードが 84 バイト前後の I か M で、M なら次のレコードが図郭座標) */
export function looksLikeDm(u8: Uint8Array): boolean {
  const rs = dmRecords(u8.subarray(0, Math.min(u8.length, DM_REC * 8 + 16)));
  if (!rs.length) return false;
  const t = dmIsHead(rs[0]);
  if (t === 'I ') return true;
  if (t !== 'M ' || rs.length < 2) return false;
  return /^[ -]*\d+ +-?\d+ +-?\d+ +-?\d+/.test(asc(rs[1], 0, 28));
}

/** 国土基本図の図郭番号 (例 08XY123) の先頭 2 桁を系として、続く 2 文字の区画 (南北 A〜T は 30 km、東西 A〜H は 40 km) が
 *  図郭の座標 (中心) と合えばその系を返す。合わなければ null */
export function dmZoneFromSheet(id: string, ll: [number, number], ur: [number, number]): number | null {
  const m = /^(\d{2})([A-T])([A-H])/i.exec(String(id || '').trim());
  if (!m) return null;
  const z = Number(m[1]);
  if (!(z >= 1 && z <= 19)) return null;
  const k = m[2].toUpperCase().charCodeAt(0) - 65, j = m[3].toUpperCase().charCodeAt(0) - 65;
  const cx = (ll[0] + ur[0]) / 2, cy = (ll[1] + ur[1]) / 2;
  const x1 = 300000 - 30000 * k, x0 = x1 - 30000, y0 = -160000 + 40000 * j, y1 = y0 + 40000;
  return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 ? z : null;
}

/** 分類コードの名前 (表に無ければ空文字) */
export function dmCodeName(code: number): string {
  const k = String(code).padStart(4, '0');
  return DM_CODE_NAMES[k] || '';
}

/** 3 点を通る円の中心と半径 (一直線なら null) */
function circle3(a: Point2D, b: Point2D, c: Point2D): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) };
}

// レイヤー (分類コードの上 2 桁) ごとの色 (ACI)。地形図の慣わしに寄せる (水部は青、植生は緑、等高線・変形地は茶、基準点は赤)
const GROUP_ACI: Record<string, number> = {
  '11': 6, '21': 7, '22': 8, '23': 7, '24': 8, '25': 2, '30': 7, '34': 8, '35': 8, '41': 8, '42': 8,
  '51': 5, '52': 5, '61': 8, '62': 8, '63': 3, '65': 6, '71': 32, '72': 32, '73': 1, '75': 9, '76': 9, '77': 9, '78': 9, '79': 8, '81': 7, '82': 7
};

export const DmReader = {
  /** レコードを読む。図 (entities) と要素の属性 (meta) を返す。toEntities = false なら図を作らない (試験・地図) */
  read(u8: Uint8Array): { meta: DmMeta; ents: CadEntity[]; layerOf: Map<number, string> } {
    const rs = dmRecords(u8);
    const meta: DmMeta = { index: null, sheets: [], zone: null, zoneWhy: '', geodetic: -1, elems: [], counts: {}, layers: [], grids: 0, tins: 0, attrs: 0, bbox: null, lines: rs.length, encoding: 'shift_jis' };
    const ents: CadEntity[] = [];
    const layerOf = new Map<number, string>();     // 分類コード → レイヤーの名前
    const perCode = new Map<number, number>();
    let sheet: DmSheet | null = null;
    let ox = 0, oy = 0, u = 0.01, level = 2500;   // 図郭の左下 (m)・座標の単位 (m)・地図情報レベル
    let budget = CAD_EXPAND_DOC_ENTITIES, erased = 0;
    const stdOf = new Map<number, number>();       // 使用分類コード → 標準の分類コード (インデックス (c))
    const layerName = (code: number) => {
      let s = layerOf.get(code);
      if (s) return s;
      const k = String(code).padStart(4, '0');
      const std = stdOf.get(code);
      const nm = dmCodeName(code) || (std !== undefined && std !== code ? dmCodeName(std) : '');
      s = k + ' ' + (nm || '(分類コード表にない)');
      layerOf.set(code, s);
      return s;
    };
    const P = (x: number, y: number) => new Point2D(oy + y * u, ox + x * u);   // 図: x = 東 (Y)、y = 北 (X)
    const props = (h: number, layer: string) => EntityProperties.of(String(h), layer, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
    // 座標のレコードから点を n 個読む (dim 2 = X Y を 6 組、3 = X Y Z を 4 組)
    const coords = (recs: Uint8Array[], n: number, dim: number): Point2D[] => {
      const per = dim === 3 ? 4 : 6, w = 7 * dim;
      const pts: Point2D[] = [];
      for (let q = 0; q < recs.length && pts.length < n; q++) {
        for (let k = 0; k < per && pts.length < n; k++) {
          const x = nf(recs[q], k * w, k * w + 7), y = nf(recs[q], k * w + 7, k * w + 14);
          if (x === null || y === null) { ParseWarn.skip('座標', new Error('数でない座標')); continue; }
          pts.push(P(x, y));
        }
      }
      if (pts.length < n) ParseWarn.skip('座標', new Error('座標の数がデータ数 (' + n + ') より少ない (' + pts.length + ')'));
      return pts;
    };
    let i = 0;
    while (i < rs.length) {
      const r = rs[i];
      const t = dmIsHead(r);
      if (!t) {
        ParseWarn.skip((i + 1) + ' 行目', new Error('レコードの種類が読めない (' + asc(r, 0, 2).replace(/[^\x20-\x7e]/g, '?') + ')'));
        i++;
        continue;
      }
      if (t === 'I ') {
        const nb = ni(r, 37, 39), nc = ni(r, 39, 43);
        const ix: DmIndex = { zone: ni(r, 2, 4), planner: sj(r, 4, 34), sheets: ni(r, 34, 37), year: ni(r, 45, 49), rule: sj(r, 49, 79), version: ni(r, 79, 80), codes: [] };
        let k = i + 1;
        for (let q = 0; q < nb && k < rs.length && !dmIsHead(rs[k]); q++) k++;
        for (let q = 0; q < nc && k < rs.length && !dmIsHead(rs[k]); q++, k++) {
          const c = { use: ni(rs[k], 0, 4), std: ni(rs[k], 4, 8), note: sj(rs[k], 19, 84) };
          ix.codes.push(c);
          stdOf.set(c.use, c.std);
        }
        meta.index = ix;
        i = k;
        continue;
      }
      if (t === 'M ') {
        const b = rs[i + 1];
        if (!b) { ParseWarn.skip((i + 1) + ' 行目', new Error('図郭の座標のレコードがない')); break; }
        level = ni(r, 30, 35, 2500) || 2500;
        const unit = ni(b, 44, 47, 0);
        u = DM_UNIT_M[unit] ?? (level <= 1000 ? DM_UNIT_M[1] : level > 5000 ? DM_UNIT_M[999] : DM_UNIT_M[10]);   // 書かれていなければ地図情報レベルから (仕様の表)
        sheet = {
          id: asc(r, 2, 10).trim(), name: sj(r, 10, 30), level, title: sj(r, 35, 65), mods: ni(r, 65, 67), unit,
          ll: [ni(b, 0, 7), ni(b, 7, 14)], ur: [ni(b, 14, 21), ni(b, 21, 28)], elements: ni(b, 31, 37), records: ni(b, 37, 44), history: [], neighbors: []
        };
        // 図郭の見出し (c)(d)(e)(f): 次のデータのレコードまで
        let k = i + 2, fracDone = false;
        while (k < rs.length && !dmIsHead(rs[k])) {
          const h = rs[k];
          const pureAscii = h.every(x => x < 0x80);
          const slots = asc(h, 0, 64).match(/.{8}/g) || [];
          if (pureAscii && asc(h, 64, 84).trim() === '' && slots.every(x => /^[0-9A-Za-z]+ *$|^ {8}$/.test(x)) && slots.some(x => x.trim()) && !/^\d{8}/.test(asc(h, 0, 8))) {
            sheet.neighbors = asc(h, 0, 64).match(/.{8}/g)!.map(s => s.trim());   // (c) 隣接図郭
          } else if (/^[0-9 ]{8}[0-9 ]{2}/.test(asc(h, 0, 10)) && /^\d$/.test(asc(h, 70, 71))) {
            // (d) 作成年月・現地調査年月・撮影コース数・レコード数・入力機器名・承認番号・測地成果識別コード・図郭識別コード・変換手法
            sheet.history.push({ made: asc(h, 0, 4), survey: asc(h, 4, 8), device: sj(h, 10, 40), approval: sj(h, 40, 70), geodetic: ni(h, 70, 71, -1), frameCode: ni(h, 71, 72), method: ni(h, 72, 73), org: '' });
          } else if (sheet.history.length && !sheet.history[sheet.history.length - 1].org && /^[ \d-]{32}$/.test(asc(h, 40, 72))) {
            // (e) 作業機関名・図郭座標の端数 (最初の (e) の端数だけ使う。500・1000 は mm、ほかは cm)
            const hs = sheet.history[sheet.history.length - 1];
            hs.org = sj(h, 0, 40) || ' ';
            if (!fracDone) {
              fracDone = true;
              const fu = level <= 1000 ? 0.001 : 0.01;
              sheet.ll = [sheet.ll[0] + ni(h, 40, 44) * fu, sheet.ll[1] + ni(h, 44, 48) * fu];
              sheet.ur = [sheet.ur[0] + ni(h, 48, 52) * fu, sheet.ur[1] + ni(h, 52, 56) * fu];
            }
          }
          k++;
        }
        ox = sheet.ll[0]; oy = sheet.ll[1];
        meta.sheets.push(sheet);
        i = k;
        continue;
      }
      if (t === 'H ') { i++; continue; }
      if (t === 'G ') {
        const n = ni(r, 26, 30) + Math.max(0, ni(r, 83, 84, 1) - 1) * 10000;
        meta.grids++;
        let k = i + 1;
        for (let q = 0; q < n && k < rs.length && !dmIsHead(rs[k]); q++) k++;
        i = k;
        continue;
      }
      // 要素 (E1〜E9) と TIN (T): 続く実データのレコードを集める
      const nrec = t === 'T ' ? ni(r, 26, 32) : ni(r, 31, 35);
      const data: Uint8Array[] = [];
      let k = i + 1;
      for (let q = 0; q < nrec && k < rs.length; q++, k++) {
        if (dmIsHead(rs[k]) && rs[k][0] !== 0x20 && (rs[k][0] === 0x45 || rs[k][0] === 0x48 || rs[k][0] === 0x4D)) {
          ParseWarn.skip((i + 1) + ' 行目の要素', new Error('実データのレコードが書かれた数 (' + nrec + ') より少ない'));
          break;
        }
        data.push(rs[k]);
      }
      const line = i + 1;
      i = k;
      if (!sheet) { ParseWarn.skip(line + ' 行目', new Error('図郭 (M) の前にある要素')); continue; }
      // 【変更】消去年月のある要素は描かない
      const delAt = t === 'T ' ? 40 : 73, del = String.fromCharCode(...r.subarray(delAt, delAt + 4));
      if (/^\d{4}$/.test(del) && del !== '0000') { erased++; continue; }
      if (--budget < 0) { ParseWarn.skip(line + ' 行目から後ろ', new Error('要素の数が上限 (' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ') を超えたので読むのをやめた')); break; }
      const code = ni(r, 2, 6);
      const layer = layerName(code);
      if (t === 'T ') {
        meta.tins++;
        const tri = ni(r, 20, 26);
        const pts = coords(data, tri * 3, 3);
        const h = meta.elems.length;
        meta.elems.push({ t: 'T', c: code, id: ni(r, 12, 16), fig: ni(r, 18, 20), data: 3, acc: asc(r, 32 + 12, 32 + 14).trim(), n: tri, av: null, ak: 0, got: asc(r, 32, 36).trim(), text: '', sheet: meta.sheets.length - 1, line, rx: NaN, ry: NaN });
        for (let q = 0; q + 2 < pts.length; q += 3) ents.push(new CadPolyline([pts[q], pts[q + 1], pts[q + 2]].map(p => new CadPolyline.Vertex(p)), true, props(h, layer)));
        perCode.set(code, (perCode.get(code) || 0) + 1);
        continue;
      }
      const dk = ni(r, 20, 21), n = ni(r, 27, 31);
      const rxv = nf(r, 35, 42), ryv = nf(r, 42, 49);
      const rep = rxv !== null && ryv !== null && !(rxv === 0 && ryv === 0 && t !== 'E5' && t !== 'E7') ? P(rxv, ryv) : null;
      const el: DmElem = {
        t, c: code, id: ni(r, 12, 16) + Math.max(0, ni(r, 83, 84, 1) - 1) * 10000, fig: ni(r, 18, 20), data: dk, acc: asc(r, 21, 23).trim(), n,
        av: nf(r, 49, 56), ak: ni(r, 56, 58), got: asc(r, 65, 69).trim(), text: '', sheet: meta.sheets.length - 1, line, rx: rep ? rep.x : NaN, ry: rep ? rep.y : NaN
      };
      const h = meta.elems.length;
      meta.elems.push(el);
      meta.counts[t] = (meta.counts[t] || 0) + 1;
      perCode.set(code, (perCode.get(code) || 0) + 1);
      const pr = props(h, layer);
      try {
        if (t === 'E7') {
          // 注記: 縦横区分 (I1)・文字列の方向 (I7、度)・字大 (I5)・字隔 (I5)・線号 (I2)・文字 (A64、21 バイト目から)。
          // 見本で確かめた: 標高の注記「6.4」はデータ数 3 で、20 バイト目の「4」は線号。字隔は字と字の間の空き (地名は字大より大きい)。
          // 文字が 64 バイトを超えるときは次のレコードに続く (仕様の図に続きの形は無いので、同じ形として 21〜84 バイト目をつなぐ)
          if (!data.length) throw new Error('注記のレコードがない');
          const d0 = data[0];
          const vert = ni(d0, 0, 1) === 1;
          const ang = ni(d0, 1, 8), size = ni(d0, 8, 13), gap = ni(d0, 13, 18);
          const parts: number[] = [];
          for (const d of data) for (let q = 20; q < DM_REC; q++) parts.push(d[q]);
          let s = SJIS.decode(new Uint8Array(parts)).replace(/[\s　]+$/, '');
          if (ni(r, 23, 24) === 2 && n > 0 && s.length > n) s = s.slice(0, n);
          el.text = s;
          const pos = rep;
          if (!pos || !s) throw new Error(!s ? '注記の文字が空' : '注記の位置がない');
          const hm = Math.max(size, 1) * level / 10000, gm = Math.max(gap, 0) * level / 10000;
          const chars = Array.from(s);
          const isFull = (ch: string) => !/^[\x20-\x7e｡-ﾟ]$/.test(ch);
          const tx = vert
            ? new CadText(pos, hm, s, ang + 90, 1.0, '', 0, 3, pos, true, pr)
            : new CadText(pos, hm, s, ang, 1.0, '', 0, 1, pos, false, pr);
          tx.literal = true;
          tx.fitSp = gm;
          // 字隔は全角が基準 (仕様)。横書きの半角の文字のあとは半分の字隔にする (JWW と同じ halfSp。数字の標高などが間延びしない)
          if (!vert) tx.halfSp = true;
          tx.fitW = vert ? chars.length * hm + gm * Math.max(0, chars.length - 1)
            : chars.reduce((a, ch, q) => a + (isFull(ch) ? hm : hm / 2) + (q === chars.length - 1 ? 0 : isFull(ch) ? gm : gm / 2), 0);
          ents.push(tx);
        } else if (t === 'E8') {
          meta.attrs++;
          el.text = data.map(d => sj(d, 0, DM_REC)).join('\n');
        } else if (dk === 2 || dk === 3 || dk === 6) {
          const pts = coords(data, n, dk === 2 ? 2 : 3);
          if (t === 'E1' || t === 'E2') {
            if (pts.length >= 2) {
              let closed = t === 'E1';
              const f = pts[0], l = pts[pts.length - 1];
              if (pts.length > 2 && f.x === l.x && f.y === l.y) { pts.pop(); if (t === 'E2') closed = true; }
              ents.push(new CadPolyline(pts.map(p => new CadPolyline.Vertex(p)), closed && pts.length > 2, pr));
            } else if (pts.length === 1) ents.push(new CadPoint(pts[0], pr));
          } else if (t === 'E3' || t === 'E4') {
            const c = pts.length >= 3 ? circle3(pts[0], pts[1], pts[2]) : null;
            if (!c) {
              if (pts.length >= 2) ents.push(new CadPolyline(pts.map(p => new CadPolyline.Vertex(p)), false, pr));
              throw new Error((t === 'E3' ? '円' : '円弧') + 'の 3 点が一直線');
            }
            if (t === 'E3') ents.push(new CadCircle(new Point2D(c.cx, c.cy), c.r, pr));
            else {
              const ag = (p: Point2D) => Math.atan2(p.y - c.cy, p.x - c.cx) * 180 / Math.PI;
              const [a, m, b] = pts;
              // 【修正 0.964】始点 → 中間 → 終点が反時計回りなのは、外積 (m - a) × (b - a) が正のとき。0.963 は符号が逆で、中間点を通らない
              // 側の弧を描いた (図と地図の両方。0.963 のレビュー G-4)
              const ccw = (m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x) > 0;
              ents.push(ccw ? new CadArc(new Point2D(c.cx, c.cy), c.r, ag(a), ag(b), pr) : new CadArc(new Point2D(c.cx, c.cy), c.r, ag(b), ag(a), pr));
            }
          } else if (t === 'E6') {
            // 方向: 2 点の組 (中心・向き)。中心に点を置き、向きへ線を引く
            for (let q = 0; q + 1 < pts.length; q += 2) { ents.push(new CadPoint(pts[q], pr)); ents.push(new CadLine(pts[q], pts[q + 1], pr)); }
          } else {
            for (const p of pts) ents.push(new CadPoint(p, pr));
          }
        } else if (rep && (t === 'E5' || t === 'E6' || n === 0)) {
          ents.push(new CadPoint(rep, pr));   // 実データの無い点 (記号・標高点) は代表点
        }
      } catch (e) {
        ParseWarn.skip(line + ' 行目 (' + t + ' ' + String(code).padStart(4, '0') + ')', e);
      }
    }
    if (erased) ParseWarn.skip('消去された要素', new Error('消去年月のある要素 ' + erased.toLocaleString('ja-JP') + ' 個は描いていません'));
    // 系・測地系
    if (meta.index && meta.index.zone >= 1 && meta.index.zone <= 19) { meta.zone = meta.index.zone; meta.zoneWhy = 'インデックスレコードの座標系'; }
    else if (meta.sheets.length) {
      const zs = new Set(meta.sheets.map(s => dmZoneFromSheet(s.id, s.ll, s.ur)));
      const z = [...zs][0];
      if (zs.size === 1 && z) { meta.zone = z; meta.zoneWhy = '図郭番号 (' + meta.sheets[0].id + ') の先頭 2 桁'; }
    }
    const gs = meta.sheets.flatMap(s => s.history).filter(h => h.geodetic >= 0 && h.geodetic <= 2);   // 見本には 3 (仕様に無い値) もあった
    if (gs.length) meta.geodetic = gs[gs.length - 1].geodetic;   // いちばん新しい修正の値
    if (meta.sheets.length) {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const s of meta.sheets) { a = Math.min(a, s.ll[0], s.ur[0]); b = Math.min(b, s.ll[1], s.ur[1]); c = Math.max(c, s.ll[0], s.ur[0]); d = Math.max(d, s.ll[1], s.ur[1]); }
      meta.bbox = [a, b, c, d];
    }
    meta.layers = [...perCode.entries()].sort((x, y) => x[0] - y[0]).map(([code, nn]) => ({ code, name: dmCodeName(code), n: nn }));
    return { meta, ents, layerOf };
  },

  // DM のバイト列を読み、図形と画層 (分類ごと) と図郭の枠・図郭名をまとめた図面にする
  parse(buffer: ArrayBuffer, _fileName?: string): CadDocument {
    const u8 = new Uint8Array(buffer);
    if (!looksLikeDm(u8)) throw new FormatError('数値地形図データ (DM) のインデックス (I) か図郭 (M) のレコードで始まっていません');
    const { meta, ents, layerOf } = DmReader.read(u8);
    const layers: Record<string, CadLayer> = {};
    const add = (name: string, aci: number) => {
      if (!Object.hasOwn(layers, name)) Object.defineProperty(layers, name, { value: new CadLayer(name, CadColor.byIndex(aci), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    };
    // 図郭の枠と図郭名
    if (meta.sheets.length) {
      add('図郭', 8);
      const pr = EntityProperties.of('-1', '図郭', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
      for (const s of meta.sheets) {
        const [x0, y0] = s.ll, [x1, y1] = s.ur;
        ents.unshift(new CadPolyline([[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map(([x, y]) => new CadPolyline.Vertex(new Point2D(y, x))), true, pr));
        const th = Math.abs(y1 - y0) / 60;
        const label = [s.id, s.name && s.name !== s.id ? s.name : ''].filter(Boolean).join(' ');
        if (label) ents.push(Object.assign(new CadText(new Point2D(y0, x1 + th * 0.5), th, label, 0, 1.0, '', 0, 0, new Point2D(y0, x1 + th * 0.5), pr), { literal: true }));
      }
    }
    for (const [code, name] of [...layerOf.entries()].sort((a, b) => a[0] - b[0])) add(name, GROUP_ACI[String(code).padStart(4, '0').slice(0, 2)] ?? 7);
    if (!ents.length) {
      if (!meta.sheets.length) throw new UserError('DM のファイルに図郭 (M) のレコードがありません。');
      throw new UserError('DM のファイルに描ける要素がありません。');
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._dm = meta;
    return doc;
  }
};
