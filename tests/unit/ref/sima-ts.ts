// 【追加 0.9741】0.9731 までの TypeScript の SIMA の読み取りを凍結したもの (wasm-kernels-9741.test.ts が新しい版と比べる)。import の置き場と、Shift_JIS をブラウザと同じ字にする所 (【試験用】) 以外そのまま。
// =================================================================================================
// 【追加 0.956】SIMA (測量データ共通フォーマット) を読む (SimaReader)。
//   文字のファイル (多くは Shift_JIS、改行 CRLF)。1 行が 1 つの記録で、先頭の 3 文字 (記録の種類) とカンマ区切りの欄。
//   見本 (作者の手元のファイル) で確かめた記録:
//     G00,版(01 座標・02 縦横断),現場名,       ファイルの属性
//     Z00,…                                   注釈 (読み飛ばす)
//     A00, / A01,点番号,点名,X,Y,H, / A99,     座標 (X は北、Y は東。測量の向き。H は空欄のことがある)
//     D00,構成点の数,画地名,区分, / B01,点番号,点名, / D99,   画地 (B01 は A01 の点を指す。D00 の 2 つ目の欄に画地番号を書く書き方もある。0.1281)
//     H00, / H01,測点名,追加距離,地盤高,(空),区分(1 主要点・2 中間点), / H99,   縦断
//     I00, / I01,測点名,(空),中心の地盤高,(空), / I02,左|右,中心からの距離,標高, / I99,   横断
//   見本の無い記録: F00〜F99 (路線) は中の B01 の点を順に結んだ線にする (曲線の C01〜C03 は使わない)。
//   E00〜E99 (三斜) などは数えるだけ。
//   図 (CadDocument) の座標は x = Y (東)、y = X (北)。縦断・横断は平面の図の右に並べる。
//   図形の handle: 点 'P' + 番号、画地 'D' + 番号、路線 'F' + 番号、縦断 'H'、横断 'I' + 番号 (本体が押した図形を引く)。
// =================================================================================================
import { SJIS_WHATWG } from './sjis-whatwg';   // 【試験用】
import { FormatError, UserError } from '../../../src/common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../../src/common/limits';
import { CadColor, CadDocument, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../src/cad-engine/common/model';

// 【修正 0.966】Math.min(...配列) は要素が十数万を超えると引数が多すぎて RangeError になる。1 つずつ比べる
const arrMin = (a: number[]) => { let m = Infinity; for (const x of a) if (x < m) m = x; return m; };
const arrMax = (a: number[]) => { let m = -Infinity; for (const x of a) if (x > m) m = x; return m; };

export interface SimaPoint { no: string; name: string; x: number; y: number; h: number | null; line: number }
export interface SimaParcel { name: string; kind: string; refs: number[]; missing: string[]; area: number; perim: number; line: number; declared: number }
/** 【追加 0.1281】D00 の 2 つ目の欄 (構成点の数) と B01 の数が違う画地の数。数が合う画地が 1 つも無いファイルは、2 つ目の欄を
 *  画地番号として書いたもの (国土交通省 近畿地方整備局の用地の地図データの説明の例 D00,103,135-1,1) と見て 0 を返す */
export function simaCountMismatch(parcels: SimaParcel[]): number {
  const declared = parcels.filter(p => p.declared >= 0);
  const same = declared.filter(p => p.declared === p.refs.length + p.missing.length).length;
  return same ? declared.length - same : 0;
}
interface SimaRoute { name: string; refs: number[]; missing: string[]; line: number; curves: number }
interface SimaProfilePt { name: string; dist: number; h: number | null; kind: string }
interface SimaSection { name: string; dist: number | null; h: number | null; pts: { side: string; d: number; h: number }[] }
export interface SimaMeta {
  version: string;        // G00 の 2 つ目の欄 (01・02 など)
  title: string;          // 現場名 (G00 の 3 つ目の欄)
  encoding: string;       // 'utf-8' か 'shift_jis'
  points: SimaPoint[];
  parcels: SimaParcel[];
  routes: SimaRoute[];
  profile: SimaProfilePt[];
  profileK: number;       // 縦断の高さの倍率 (図の縦を何倍にしたか)
  sections: SimaSection[];
  others: Record<string, number>;   // 読まなかった記録の種類と数
  bbox: number[] | null;  // 点の範囲 [Xmin, Ymin, Xmax, Ymax] (測量の向き)
  lines: number;          // 行の数
}

/** 画地の面積 (座標法。m²) と周長 */
export function simaArea(pts: { x: number; y: number }[]): { area: number; perim: number } {
  let s = 0, p = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    s += a.x * b.y - b.x * a.y;
    if (n > 1) p += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return { area: Math.abs(s) / 2, perim: n > 2 ? p : 0 };
}

/** バイトを文字にする (UTF-8 として正しければ UTF-8、ほかは Shift_JIS) */
export function simaDecode(u8: Uint8Array): { text: string; encoding: string } {
  let start = 0;
  if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) start = 3;
  const body = u8.subarray(start);
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: 'utf-8' }; }
  catch { return { text: SJIS_WHATWG.decode(body), encoding: 'shift_jis' }; }   // 【試験用】ブラウザと同じ字 (sjis-whatwg.ts)
}

/** 先頭の数行が SIMA らしいか (G00・A00・A01・D00・H00・I00・Z00 のどれかで始まる行が、空でない最初の 5 行にある) */
export function looksLikeSima(text: string): boolean {
  const ls = text.split(/\r\n|\r|\n/).filter(l => l.trim()).slice(0, 5);
  return ls.length > 0 && ls.some(l => /^\s*(G00|A0[01]|D00|H0[01]|I0[012]|F00)\s*,/.test(l)) && ls.every(l => /^\s*[A-Z][0-9]{2}\s*(,|$)/.test(l));
}

const num = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const t = s.trim();
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};
// 縦断の高さの倍率 (図にしたとき、高さの幅が長さの 1/8 くらいになるもの。1・2・5 の並び)
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500];
export function simaProfileK(len: number, hRange: number): number {
  if (!(len > 0) || !(hRange > 0)) return 1;
  for (const k of STEPS) if (hRange * k >= len / 8) return k;
  return STEPS[STEPS.length - 1];
}

export const SimaReader = {
  /** 文字を記録に分けて読む (図にはしない。試験と地図への重ねで使う) */
  read(text: string, encoding = 'utf-8'): SimaMeta {
    const meta: SimaMeta = { version: '', title: '', encoding, points: [], parcels: [], routes: [], profile: [], profileK: 1, sections: [], others: {}, bbox: null, lines: 0 };
    const lines = text.split(/\r\n|\r|\n/);
    meta.lines = lines.length;
    const byNo = new Map<string, number>(), byName = new Map<string, number>();
    let parcel: SimaParcel | null = null, route: SimaRoute | null = null, sec: SimaSection | null = null;
    let budget = CAD_EXPAND_DOC_ENTITIES;
    const ref = (no: string, name: string): number => {
      const a = no ? byNo.get(no) : undefined;
      if (a !== undefined) return a;
      const b = name ? byName.get(name) : undefined;
      return b === undefined ? -1 : b;
    };
    // 【追加 0.5601】終わり (D99・F99) の無いまま次の画地・路線 (D00・F00) が来たら、それまでの画地・路線を読めた所まで使う
    //   (ファイルの終わりで閉じていないときと同じ)。0.5591 までは黙って捨て、画地が図・一覧・面積から消えた (誤り・安定のレビュー 13 巡目の 9 回目 S1)
    const closeOpen = () => {
      if (parcel) { ParseWarn.skip(parcel.line + ' 行目の画地', new Error('終わり (D99) がない')); meta.parcels.push(parcel); parcel = null; }
      if (route) { ParseWarn.skip(route.line + ' 行目の路線', new Error('終わり (F99) がない')); meta.routes.push(route); route = null; }
    };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (!raw.trim()) continue;
      if (--budget < 0) { ParseWarn.skip(i + 1 + ' 行目から後ろ', new Error('記録の数が上限 (' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ') を超えたので読むのをやめた')); break; }
      const f = raw.split(',');
      const code = f[0].trim().toUpperCase();
      const s = (k: number) => (f[k] === undefined ? '' : f[k].trim());
      try {
        switch (code) {
          case 'G00': meta.version = s(1); meta.title = s(2); break;
          case 'Z00': case 'A00': case 'A99': case 'H00': case 'H99': case 'I00': case 'I99': case 'G99': break;
          case 'A01': {
            const x = num(f[3]), y = num(f[4]);
            if (x === null || y === null) throw new Error('座標が数でない');
            const p: SimaPoint = { no: s(1), name: s(2), x, y, h: num(f[5]), line: i + 1 };
            const k = meta.points.push(p) - 1;
            if (p.no && !byNo.has(p.no)) byNo.set(p.no, k);
            if (p.name && !byName.has(p.name)) byName.set(p.name, k);
            break;
          }
          case 'D00': closeOpen(); parcel = { name: s(2), kind: s(3), refs: [], missing: [], area: 0, perim: 0, line: i + 1, declared: num(f[1]) ?? -1 }; break;
          case 'D99':
            if (parcel) { meta.parcels.push(parcel); parcel = null; }
            break;
          case 'F00': closeOpen(); route = { name: s(2) || s(1), refs: [], missing: [], line: i + 1, curves: 0 }; break;
          case 'F99':
            if (route) { meta.routes.push(route); route = null; }
            break;
          case 'B01': {
            const k = ref(s(1), s(2));
            const tgt = parcel || route;
            if (!tgt) throw new Error('画地・路線の外にある構成点');
            if (k < 0) tgt.missing.push(s(2) || s(1));
            else tgt.refs.push(k);
            break;
          }
          case 'C00': case 'C01': case 'C02': case 'C03': case 'C99': case 'F03': case 'B03':
            if (route && code !== 'C00' && code !== 'C99') route.curves++;
            else meta.others[code] = (meta.others[code] || 0) + 1;
            break;
          case 'H01': {
            const d = num(f[2]);
            if (d === null) throw new Error('追加距離が数でない');
            meta.profile.push({ name: s(1), dist: d, h: num(f[3]), kind: s(5) });
            break;
          }
          case 'I01': sec = { name: s(1), dist: num(f[2]), h: num(f[3]), pts: [] }; meta.sections.push(sec); break;
          case 'I02': {
            if (!sec) throw new Error('横断の測点 (I01) の前にある');
            const d = num(f[2]), h = num(f[3]);
            if (d === null || h === null) throw new Error('距離・標高が数でない');
            const side = s(1);
            // 距離は左を負で書くのがふつう。正で書いた左は負に直す
            sec.pts.push({ side, d: side === '左' && d > 0 ? -d : d, h });
            break;
          }
          default:
            if (!/^[A-Z][0-9]{2}$/.test(code)) throw new Error('記録の種類が読めない');
            meta.others[code] = (meta.others[code] || 0) + 1;
        }
      } catch (e) {
        ParseWarn.skip(i + 1 + ' 行目 (' + code + ')', e);
      }
    }
    // 閉じていない画地・路線も読めた所まで使う
    closeOpen();
    for (const pc of meta.parcels) {
      const r = simaArea(pc.refs.map(k => meta.points[k]));
      pc.area = r.area; pc.perim = r.perim;
    }
    if (meta.points.length) {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const p of meta.points) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y); }
      meta.bbox = [a, b, c, d];
    }
    const pf = meta.profile, hs = pf.map(p => p.h).filter((h): h is number => h !== null);
    if (pf.length > 1 && hs.length) meta.profileK = simaProfileK(pf[pf.length - 1].dist - pf[0].dist, arrMax(hs) - arrMin(hs));
    return meta;
  },

  // SIMA の文字を読み、座標の点 (A01)・区画の線 (D00〜)・路線などを図形と画層にする
  parse(buffer: ArrayBuffer, _fileName?: string): CadDocument {
    const { text, encoding } = simaDecode(new Uint8Array(buffer));
    if (!looksLikeSima(text)) throw new FormatError('SIMA の記録 (G00・A01 など) で始まっていません');
    const meta = SimaReader.read(text, encoding);
    const ents: CadEntity[] = [];
    const layers: Record<string, CadLayer> = {};
    const addLayer = (name: string, aci: number) => {
      if (!layers[name]) Object.defineProperty(layers, name, { value: new CadLayer(name, CadColor.byIndex(aci), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
      return name;
    };
    // 図形の属性 (色・線の太さはレイヤどおり)
    const props = (h: string, layer: string) => EntityProperties.of(h, layer, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
    // ha 1・va 2 = 中央そろえ、ha 0・va 0 = 左下 (CadText の DXF と同じ決まり)
    const text1 = (x: number, y: number, h: number, s: string, layer: string, handle: string, center: boolean, rot = 0) =>
      ents.push(Object.assign(new CadText(new Point2D(x, y), h, s, rot, 1.0, '', center ? 1 : 0, center ? 2 : 0, new Point2D(x, y), props(handle, layer)), { literal: true }));
    const P = (p: SimaPoint) => new Point2D(p.y, p.x);   // 図は x = 東 (Y)、y = 北 (X)
    let right = 0, top = 0, any = false;
    // ---- 平面 (座標・画地・路線) ----
    if (meta.points.length && meta.bbox) {
      const [x0, y0, x1, y1] = meta.bbox;
      const diag = Math.max(Math.hypot(x1 - x0, y1 - y0), 1);
      const th = diag / 120;
      const lp = addLayer('座標点', 1), ln = addLayer('点名', 7);
      meta.points.forEach((p, k) => {
        const q = P(p);
        ents.push(new CadPoint(q, props('P' + k, lp)));
        if (p.name || p.no) text1(q.x + th * 0.4, q.y + th * 0.4, th, p.name || p.no, ln, 'P' + k, false);
      });
      if (meta.parcels.length) {
        const lg = addLayer('画地', 3), lgn = addLayer('画地名', 5);
        meta.parcels.forEach((pc, k) => {
          if (pc.refs.length >= 2) ents.push(new CadPolyline(pc.refs.map(r => new CadPolyline.Vertex(P(meta.points[r]))), pc.refs.length >= 3, props('D' + k, lg)));
          if (pc.refs.length >= 3 && pc.name) {
            const c = pc.refs.reduce((a, r) => [a[0] + meta.points[r].y, a[1] + meta.points[r].x], [0, 0]).map(v => v / pc.refs.length);
            text1(c[0], c[1], th * 1.4, pc.name, lgn, 'D' + k, true);
          }
        });
      }
      if (meta.routes.length) {
        const lr = addLayer('路線', 4);
        meta.routes.forEach((rt, k) => {
          if (rt.refs.length >= 2) ents.push(new CadPolyline(rt.refs.map(r => new CadPolyline.Vertex(P(meta.points[r]))), false, props('F' + k, lr)));
        });
      }
      right = y1; top = x1; any = true;
    }
    const gap = () => (any ? Math.max((right - (meta.bbox ? meta.bbox[1] : 0)) * 0.15, 10) : 0);
    // ---- 縦断 ----
    const pf = meta.profile.filter(p => p.h !== null);
    if (pf.length >= 2) {
      const k = meta.profileK;
      const d0 = pf[0].dist, len = Math.max(pf[pf.length - 1].dist - d0, 1);
      const hs = pf.map(p => p.h as number), hmin = arrMin(hs), hmax = arrMax(hs);
      const base = hmin - Math.max((hmax - hmin) * 0.5, len / 40 / k);   // 基準の高さ (図の下の線。地盤線のいちばん低い所から少し下)
      const ox = any ? right + gap() : 0, oy = any ? top - (hmax - base) * k : 0;
      const X = (d: number) => ox + (d - d0), Y = (h: number) => oy + (h - base) * k;
      const th = len / 60;
      const lg = addLayer('縦断 地盤線', 1), lt = addLayer('縦断 測点', 7);
      ents.push(new CadPolyline(pf.map(p => new CadPolyline.Vertex(new Point2D(X(p.dist), Y(p.h as number)))), false, props('H', lg)));
      ents.push(new CadLine(new Point2D(X(d0), Y(base)), new Point2D(X(d0 + len), Y(base)), props('H', lt)));
      for (const p of pf) {
        const main = p.kind === '1' || !!p.name;
        ents.push(new CadLine(new Point2D(X(p.dist), Y(base)), new Point2D(X(p.dist), Y(p.h as number)), props('H', lt)));
        if (main) text1(X(p.dist), Y(base) - th * 0.6, th, p.name || String(p.dist), lt, 'H', false, -90);
        text1(X(p.dist) - th * 0.15, Y(base) + th * 0.3, th * 0.7, (p.h as number).toFixed(2), lt, 'H', false, 90);
      }
      text1(X(d0), Y(hmax) + th * 2, th * 1.2, '縦断 (高さ ' + k + ' 倍)', lt, 'H', false);
      right = Math.max(right, X(d0 + len));
      any = true;
    }
    // ---- 横断 (等倍。横に並べ、多ければ折り返す) ----
    const secs = meta.sections.filter(s => s.pts.length);
    if (secs.length) {
      const ds = secs.flatMap(s => s.pts.map(p => p.d));
      const w = Math.max(arrMax(ds) - arrMin(ds), 1);
      const spans = secs.map(s => { const hs = s.pts.map(p => p.h); return arrMax(hs) - arrMin(hs); });
      const hcell = Math.max(arrMax(spans), 1) + w * 0.25;
      const wcell = w * 1.25;
      const cols = Math.max(1, Math.ceil(Math.sqrt(secs.length * hcell / wcell)));
      const dmin = arrMin(ds);
      const ox = any ? right + gap() : 0, oy = any ? top : 0;
      const th = w / 40;
      const lg = addLayer('横断 地盤線', 1), lc = addLayer('横断 中心', 7);
      secs.forEach((s, n) => {
        const col = n % cols, rowi = Math.floor(n / cols);
        const cx = ox + col * wcell - dmin, cy = oy - rowi * hcell;
        const hs = s.pts.map(p => p.h), hmax = arrMax(hs);
        const pts = s.pts.toSorted((a, b) => a.d - b.d);
        const Y = (h: number) => cy - (hmax - h) - th * 3;
        ents.push(new CadPolyline(pts.map(p => new CadPolyline.Vertex(new Point2D(cx + p.d, Y(p.h)))), false, props('I' + n, lg)));
        const hc = s.h ?? (pts.find(p => p.d === 0)?.h ?? null);
        const lo = arrMin(hs);
        ents.push(new CadLine(new Point2D(cx, Y(lo) - th), new Point2D(cx, Y(hmax) + th), props('I' + n, lc)));
        text1(cx, cy - th * 0.8, th * 1.2, s.name + (hc !== null ? '  (' + hc.toFixed(3) + ')' : ''), lc, 'I' + n, true);
      });
      any = true;
    }
    if (!ents.length) {
      if (meta.lines > 0 && (meta.points.length || meta.profile.length || meta.sections.length)) throw new UserError('SIMA のファイルに描けるもの (座標・縦断・横断) がありません。');
      throw new UserError('SIMA のファイルに座標・画地・縦断・横断の記録がありません。');
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._sima = meta;
    return doc;
  }
};
