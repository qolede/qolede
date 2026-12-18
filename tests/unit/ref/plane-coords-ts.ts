// 【追加 0.9411】0.9401 までの平面直角座標と緯度経度の変換 (src/app/formats/geo/plane-coords.ts。すべて TypeScript で計算していた) を
// 凍結したもの。rust/kernels の plane.rs (三角関数は JS の Math を import) を使う今の版と同じ値かを tests/unit/wasm-kernels-9411-plane.test.ts が比べる。
// =================================================================================================
// 【追加 0.484】平面直角座標 (JGD2011 の第 I〜XIX 系) と緯度経度の変換 (PlaneCoords)。LandXML の図を地図に重ねるために使う。
//   ・国土地理院の「平面直角座標への変換」「平面直角座標から緯度経度への変換」の式 (ガウス・クリューゲル図法の級数)。
//     楕円体は GRS80、縮尺係数は 0.9999、原点は系ごとの緯度経度 (国土交通省告示)。
//   ・座標は X が北、Y が東 (LandXML の「北 東」の並びと同じ)。結果は世界測地系の緯度・経度 (度)。
//     JGD2000・JGD2011 は地図の座標系 (世界測地系) との差がごく小さいので、そのまま重ねる。
//     旧日本測地系 (Tokyo Datum) は数百 m ずれるので、重ねない (datum が 'tokyo' のとき)。
//   ・系の見つけ方: EPSG 番号 (6669〜6687・2443〜2461、0.1107 から JGD2024 の複合の座標系も。zoneOfEpsg)・座標系の名前 ("Japan Plane Rectangular CS VII"・第 7 系・7(X,Y)) の順。
// =================================================================================================
// 【追加 0.1107】EPSG の番号から平面直角座標系の系 (1〜19) と、旧日本測地系かどうか。合わない番号は null。
//   6669〜6687 は 2025 年から EPSG の名前が「JGD2024 / Japan Plane Rectangular CS …」(番号は JGD2011 の時と同じ)。
//   JGD2024 の平面直角 + 標高の複合の座標系 (EPSG が足した): 10162〜10174 (+ JGD2011 (vertical) height、第 I〜XIII 系)、
//   11319〜11330・11333・11336 (+ JGD2024 (vertical) height、第 I〜XIV 系。番号は続いていない)。spatialreference.org で確かめた (2026-12-05)
// [第 I 系の番号, 系の数, 旧日本測地系か]
const EPSG_ZONES: ReadonlyArray<readonly [number, number, boolean]> = [
  [6669, 19, false], [2443, 19, false], [30161, 19, true], [10162, 13, false], [11319, 12, false], [11333, 1, false], [11336, 1, false],
];
const EPSG_ZONE_FIRST: Record<number, number> = { 11333: 13, 11336: 14 };   // 続き番号でない 2 つの系
export function zoneOfEpsg(e: number): { zone: number; tokyo: boolean } | null {
  if (!Number.isFinite(e)) return null;
  for (const [first, n, tokyo] of EPSG_ZONES) {
    const k = e - first;
    if (k >= 0 && k < n) return { zone: (EPSG_ZONE_FIRST[first] || 1) + k, tokyo };
  }
  return null;
}
/** 【追加 0.1107】経緯度の座標系の EPSG 番号 (JGD2024 (6668)・JGD2000・WGS 84・ETRS89 など と、JGD2024 + 標高の複合 6697) */
export const GEOGRAPHIC_EPSG = [4326, 4612, 6668, 4019, 6667, 4258, 6697];
const A = 6378137.0;
const F = 298.257222101;
const M0 = 0.9999;
const N = 1 / (2 * F - 1);
const A_BAR = A / (1 + N) * (1 + N * N / 4 + N ** 4 / 64);
const ALPHA = [
  N / 2 - 2 * N * N / 3 + 5 * N ** 3 / 16 + 41 * N ** 4 / 180,
  13 * N * N / 48 - 3 * N ** 3 / 5 + 557 * N ** 4 / 1440,
  61 * N ** 3 / 240 - 103 * N ** 4 / 140,
  49561 * N ** 4 / 161280
];
const BETA = [
  N / 2 - 2 * N * N / 3 + 37 * N ** 3 / 96 - N ** 4 / 360,
  N * N / 48 + N ** 3 / 15 - 437 * N ** 4 / 1440,
  17 * N ** 3 / 480 - 37 * N ** 4 / 840,
  4397 * N ** 4 / 161280
];
const DELTA = [
  2 * N - 2 * N * N / 3 - 2 * N ** 3 + 116 * N ** 4 / 45,
  7 * N * N / 3 - 8 * N ** 3 / 5 - 227 * N ** 4 / 45,
  56 * N ** 3 / 15 - 136 * N ** 4 / 35,
  4279 * N ** 4 / 630
];
const RAD = Math.PI / 180;
// 系の原点 [緯度, 経度] (度)。1 番目が第 I 系
const ORIGIN: [number, number][] = [
  [33, 129 + 30 / 60], [33, 131], [36, 132 + 10 / 60], [33, 133 + 30 / 60], [36, 134 + 20 / 60], [36, 136], [36, 137 + 10 / 60],
  [36, 138 + 30 / 60], [36, 139 + 50 / 60], [40, 140 + 50 / 60], [44, 140 + 15 / 60], [44, 142 + 15 / 60], [44, 144 + 15 / 60],
  [26, 142], [26, 127 + 30 / 60], [26, 124], [26, 131], [20, 136], [26, 154]
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];

// 子午線弧長 (赤道から原点の緯度まで。縮尺係数を掛ける前)
const AM = [
  -3 * N / 2 + 9 * N ** 3 / 16,
  15 * N * N / 16 - 15 * N ** 4 / 32,
  -35 * N ** 3 / 48,
  315 * N ** 4 / 512
];
const arc0 = (phi0: number) => {
  let s = phi0;
  for (let j = 1; j <= 4; j++) s += AM[j - 1] * Math.sin(2 * j * phi0);
  return A_BAR * s;
};

export interface CsInfo { zone: number | null; datum: 'jgd' | 'tokyo' | 'unknown'; text: string }

export const PlaneCoords = {
  ORIGIN,
  // 平面直角座標 (X 北, Y 東: m) → [緯度, 経度] (度)
  toLatLon(zone: number, x: number, y: number): [number, number] {
    const o = ORIGIN[zone - 1];
    const phi0 = o[0] * RAD, lam0 = o[1] * RAD;
    const xi = (x / M0 + arc0(phi0)) / A_BAR, eta = y / (M0 * A_BAR);
    let xi2 = xi, eta2 = eta;
    for (let j = 1; j <= 4; j++) {
      xi2 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      eta2 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    const chi = Math.asin(Math.sin(xi2) / Math.cosh(eta2));
    let phi = chi;
    for (let j = 1; j <= 4; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
    const lam = lam0 + Math.atan(Math.sinh(eta2) / Math.cos(xi2));
    return [phi / RAD, lam / RAD];
  },
  // [緯度, 経度] (度) → 平面直角座標 [X 北, Y 東] (m)。試験と、重ねる範囲の確かめに使う
  fromLatLon(zone: number, lat: number, lon: number): [number, number] {
    const o = ORIGIN[zone - 1];
    const phi0 = o[0] * RAD, lam0 = o[1] * RAD, phi = lat * RAD, lam = lon * RAD;
    const q = 2 * Math.sqrt(N) / (1 + N);
    const t = Math.sinh(Math.atanh(Math.sin(phi)) - q * Math.atanh(q * Math.sin(phi)));
    const tb = Math.sqrt(1 + t * t);
    const lc = Math.cos(lam - lam0), ls = Math.sin(lam - lam0);
    const xi = Math.atan(t / lc), eta = Math.atanh(ls / tb);
    let sx = xi, sy = eta;
    for (let j = 1; j <= 4; j++) {
      sx += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      sy += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    return [(A_BAR * sx - arc0(phi0)) * M0, A_BAR * sy * M0];
  },
  // 系の番号 (1〜19) と測地系を、LandXML の CoordinateSystem の属性から見つける
  info(attrs: { name?: string | null; desc?: string | null; horizontalDatum?: string | null; horizontalCoordinateSystemName?: string | null; epsgCode?: string | null }): CsInfo {
    const name = attrs.name || '', desc = attrs.desc || '', hcs = attrs.horizontalCoordinateSystemName || '', epsg = (attrs.epsgCode || '').replace(/^EPSG:/i, '').trim();
    const dt = (attrs.horizontalDatum || '').normalize('NFKC').toLowerCase();
    // 【修正 0.506】測地系の見分け。0.503 までは (1) 測地系の欄が空で名前が Tokyo のとき「分からない」になり、世界測地系として数百 m ずらして重ねた
    // (2) 日本測地系 2000・2011 (JGD の日本語の名前) を旧日本測地系と取り違えて断った (3) 説明 (desc) を見なかった
    // 【変更 0.1107】JGD2024 (測地成果2024、2025-04 から) の日本語の名前「日本測地系2024」と、全角の数字 (日本測地系２０１１) を、
    // 旧日本測地系と取り違えていた (地図に重ならなかった)。年の 4 桁を問わず、NFKC で半角にしてから見る
    const JGD = /jgd|wgs|itrf|世界測地系|日本測地系\s*\(?\s*20\d\d|測地成果\s*20\d\d/i, TOKYO = /tokyo|旧日本測地系|日本測地系/i;
    const others = (name + ' ' + desc + ' ' + hcs).normalize('NFKC');
    let datum: CsInfo['datum'] = dt ? (JGD.test(dt) ? 'jgd' : /^td$/.test(dt) || TOKYO.test(dt) ? 'tokyo' : 'unknown')
      : (!JGD.test(others) && TOKYO.test(others) ? 'tokyo' : 'jgd');
    let zone: number | null = null;
    const ez = epsg ? zoneOfEpsg(Number(epsg.normalize('NFKC'))) : null;   // 【変更 0.1107】JGD2024 の複合の座標系も
    if (ez) { zone = ez.zone; if (ez.tokyo) datum = 'tokyo'; }
    const fromRoman = (r: string) => { const i = ROMAN.indexOf(r.toUpperCase()); return i >= 0 ? i + 1 : null; };
    if (zone === null) {
      // 【変更 0.506】名前・説明・系の名前のどれに書いてあっても読む。全角 (第９系・Ⅸ) と「第 9 座標系」「IX(X,Y)」も
      const num = (t: string) => (/^\d+$/.test(t) ? Number(t) : fromRoman(t));
      const txt = (name + ' ' + desc + ' ' + hcs).normalize('NFKC');
      let m = /Plane Rectangular(?: CS)?\s+(?:Zone\s+)?([IVX]+|\d+)\b/i.exec(txt);
      if (m) zone = num(m[1]);
      if (zone === null && (m = /第\s*(\d+|[IVX]+)\s*(?:座標)?系/.exec(txt))) zone = num(m[1]);
      if (zone === null && (m = /平面直角座標系?\s*([IVX]+)\s*系?/.exec(txt))) zone = fromRoman(m[1]);
      if (zone === null && (m = /^\s*(\d{1,2}|[IVX]+)\s*(?:\(\s*[XY]\s*,\s*[XY]\s*\))?\s*$/.exec(hcs.normalize('NFKC')))) zone = num(m[1]);
    }
    if (zone !== null && (zone < 1 || zone > 19)) zone = null;
    return { zone, datum, text: [name, hcs, attrs.horizontalDatum].filter(Boolean).join(' ・ ') };
  }
};
