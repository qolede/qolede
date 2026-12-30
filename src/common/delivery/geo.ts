// =================================================================================================
// 【追加 0.1066】成果品の地図 (他の電子納品ビューアにある機能_1011 の F1、通しの実装計画の #43d) の、画面に触らない部分。
//   ・管理ファイル (INDEX_C・INDEX_D) の境界座標 (西側境界座標経度・東側・南側・北側、度 3 桁・分 2 桁・秒 2 桁の 7 桁) を枠に。
//     要領では世界測地系 (JGD2011) の経度緯度。9 を並べた「不明」と、読めない値の枠は出さない。
//   ・写真の Exif の GPS (formats/image/exif の「N 35.123456°」の形) を緯度経度に。
//   ・点が枠のどれかに入るか (枠の辺から 0.0005 度 = 50 m ほどの余裕を持たせる。GPS の誤差のため)。
// =================================================================================================
import { bareXml } from '../text/xml-prolog';
import { xmlParserError } from '../text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)

export interface GeoBox { west: number; east: number; south: number; north: number; label: string; }   // 成果品の場所の範囲 (経緯度)

// 【追加 0.7901】開いている成果品の管理ファイルの境界座標の枠を返す関数 (app/delivery/delivery-map が入れる)。
//   地図に重ねる側 (geo-overlay の SXF) が delivery-map を import すると回り込みになるので、ここを通す
export const IndexBoxes = { provider: null as null | (() => Promise<GeoBox[]>) };

const dms7 = (v: string): number | null => {   // 7 桁の度分秒 (DDDMMSS) を度にする (読めなければ null)
  const s = String(v || '').normalize('NFKC').trim();
  if (!/^\d{7}$/.test(s) || /^9+$/.test(s)) return null;
  const d = +s.slice(0, 3), m = +s.slice(3, 5), sec = +s.slice(5, 7);
  if (m >= 60 || sec >= 60) return null;
  return d + m / 60 + sec / 3600;
};
const nameOf = (e: Element) => e.localName || e.nodeName;   // 要素の名前 (名前空間の接頭辞なし)

/* 管理ファイルの XML の文字から境界座標の枠。label は工事名称・業務名称 */
export function boxesFromIndex(text: string): GeoBox[] {
  const clean = bareXml(text, false);   // 【変更 0.1911】common/xml-prolog (RF1)
  const doc = new DOMParser().parseFromString(clean, 'text/xml');
  if (xmlParserError(doc) || !doc.documentElement) return [];
  const all = Array.from(doc.getElementsByTagName('*'));
  const leaf = (n: string) => { const e = all.find(x => nameOf(x) === n && !x.children.length); return e ? (e.textContent || '').trim() : ''; };   // その名前の、子の無い要素の中の文字
  const label = leaf('工事名称') || leaf('業務名称');
  const out: GeoBox[] = [];
  for (const el of all) {
    // 子の要素 n の字 (無ければ '')
    const kid = (n: string) => { const k = Array.from(el.children).find(c => nameOf(c) === n); return k ? (k.textContent || '').trim() : ''; };
    const w = dms7(kid('西側境界座標経度')), e = dms7(kid('東側境界座標経度')), s = dms7(kid('南側境界座標緯度')), n = dms7(kid('北側境界座標緯度'));
    if (w === null || e === null || s === null || n === null) continue;
    if (w > e || s > n || w < 122 || e > 154 || s < 20 || n > 46) continue;   // 取り違え・日本の外は簡易整合確認が言う
    out.push({ west: w, east: e, south: s, north: n, label });
  }
  return out;
}

/* Exif の GPS (「N 35.123456°」「E 139.5°」) を緯度・経度に。無ければ null */
export function gpsOf(exif: Record<string, any> | null | undefined): { lat: number; lon: number; datum: string } | null {
  if (!exif) return null;
  const num = (v: unknown, neg: string) => {   // 緯度・経度の文字を数にする (neg の方位なら負)
    const m = /^([NSEW])?\s*(-?[\d.]+)/.exec(String(v == null ? '' : v).trim());
    if (!m) return NaN;
    const x = Number(m[2]);
    return m[1] === neg ? -x : x;
  };
  const lat = num(exif['GPS緯度'], 'S'), lon = num(exif['GPS経度'], 'W');
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, datum: String(exif['GPS測地系'] || '') };
}

const BOX_MARGIN_DEG = 0.0005;
/* 点が枠のどれかに入るか (枠が無ければ null) */
export function insideAny(boxes: GeoBox[], lat: number, lon: number): boolean | null {
  if (!boxes.length) return null;
  const m = BOX_MARGIN_DEG;
  return boxes.some(b => lon >= b.west - m && lon <= b.east + m && lat >= b.south - m && lat <= b.north + m);
}
