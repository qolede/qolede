// =================================================================================================
// 【追加 0.484】平面直角座標 (JGD2011 の第 I〜XIX 系) と緯度経度の変換 (PlaneCoords)。LandXML の図を地図に重ねるために使う。
//   ・国土地理院の「平面直角座標への変換」「平面直角座標から緯度経度への変換」の式 (ガウス・クリューゲル図法の級数)。
//     楕円体は GRS80、縮尺係数は 0.9999、原点は系ごとの緯度経度 (国土交通省告示)。
//   ・座標は X が北、Y が東 (LandXML の「北 東」の並びと同じ)。結果は世界測地系の緯度・経度 (度)。
//     JGD2000・JGD2011 は地図の座標系 (世界測地系) との差がごく小さいので、そのまま重ねる。
//     旧日本測地系 (Tokyo Datum) は数百 m ずれるので、重ねない (datum が 'tokyo' のとき)。
//   ・系の見つけ方: EPSG 番号 (6669〜6687・2443〜2461、0.1107 から JGD2024 の複合の座標系も。zoneOfEpsg)・座標系の名前 ("Japan Plane Rectangular CS VII"・第 7 系・7(X,Y)) の順。
// =================================================================================================
import { kernelsF64, kernelsTextExact, utf16Bytes, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.9411】変換の式は rust/kernels の plane.rs

// 【追加 0.1107】EPSG の番号から平面直角座標系の系 (1〜19) と、旧日本測地系かどうか。合わない番号は null。
//   6669〜6687 は 2025 年から EPSG の名前が「JGD2024 / Japan Plane Rectangular CS …」(番号は JGD2011 の時と同じ)。
//   JGD2024 の平面直角 + 標高の複合の座標系 (EPSG が足した): 10162〜10174 (+ JGD2011 (vertical) height、第 I〜XIII 系)、
//   11319〜11330・11333・11336 (+ JGD2024 (vertical) height、第 I〜XIV 系。番号は続いていない)。spatialreference.org で確かめた (2026-12-05)
// 【変更 0.9721】番号の表と計算は rust/kernels の plane.rs (zone_of_epsg) に移した (0.9720 までの TypeScript は tests/unit/ref/plane-coords-ts.ts)。
//   番号を足すときは plane.rs の EPSG_ZONES だけを直す
export function zoneOfEpsg(e: number): { zone: number; tokyo: boolean } | null {
  return withKernels(k => { const z = k.plane_zone_of_epsg(e); return Number.isNaN(z) ? null : { zone: z, tokyo: k.plane_out1() === 1 }; });
}
/* 【追加 0.1107】経緯度の座標系の EPSG 番号 (JGD2024 (6668)・JGD2000・WGS 84・ETRS89 など と、JGD2024 + 標高の複合 6697) */
export const GEOGRAPHIC_EPSG = [4326, 4612, 6668, 4019, 6667, 4258, 6697];
// 【変更 0.9411】変換の式 (楕円体・級数の係数・系の原点) は rust/kernels の plane.rs に移した (0.9401 までの TypeScript は
//   tests/unit/ref/plane-coords-ts.ts)。三角関数は JS の Math を部品が呼ぶので、値は前と 1 ビットも同じ。式を直すときは plane.rs だけを直す
let origins: [number, number][] | null = null;
/* 系が 1〜19 の整数でなければ、前と同じく TypeError (ORIGIN[zone - 1] が undefined) */
export function checkZone(zone: number) {
  if (!(zone >= 1 && zone <= 19 && Math.trunc(zone) === zone)) throw new TypeError("Cannot read properties of undefined (reading '0')");
}

export interface CsInfo { zone: number | null; datum: 'jgd' | 'tokyo' | 'unknown'; text: string }   // 座標系の見分けの結果 (系の番号・測地系・説明)

export const PlaneCoords = {
  /* 系ごとの原点の [緯度, 経度] (度)。部品の表から作る */
  get ORIGIN(): [number, number][] {
    origins ??= Array.from({ length: 19 }, (_, i) => withKernels(k => [k.plane_origin(i + 1, 0), k.plane_origin(i + 1, 1)] as [number, number]));
    return origins;
  },
  /* 平面直角 (x = X 北、y = Y 東、m) → [緯度, 経度] (度) */
  toLatLon(zone: number, x: number, y: number): [number, number] {
    checkZone(zone);
    return withKernels(k => { const lat = k.plane_to_ll(zone, x, y); return [lat, k.plane_out1()]; });
  },
  /* 緯度経度 (度) → 平面直角 [X 北, Y 東] (m) */
  fromLatLon(zone: number, lat: number, lon: number): [number, number] {
    checkZone(zone);
    return withKernels(k => { const x = k.plane_from_ll(zone, lat, lon); return [x, k.plane_out1()]; });
  },
  /* 【変更 0.10715】見分けは Rust (rust/kernels/src/geo/cs_name.rs の plane_info。名前の NFKC・正規表現の写し・EPSG の表)。
   *  0.10714 までの TypeScript は tests/unit/ref/plane-coords-info-ts.ts */
  info(attrs: { name?: string | null; desc?: string | null; horizontalDatum?: string | null; horizontalCoordinateSystemName?: string | null; epsgCode?: string | null }): CsInfo {
    const vals = [attrs.name, attrs.desc, attrs.horizontalDatum, attrs.horizontalCoordinateSystemName, attrs.epsgCode].map(v => (v ? String(v) : null));
    return withKernels((k, put) => {
      const all = vals.map(v => v ?? '').join('');
      const p = put(utf16Bytes(all)), l = put(new Uint8Array(Float64Array.from(vals.map(v => (v === null ? -1 : v.length))).buffer));
      k.plane_info(p.ptr, l.ptr);
      const f = kernelsF64(k), zone = Number.isNaN(f[0]!) ? null : f[0]!, datum = (['jgd', 'tokyo', 'unknown'] as const)[f[1]!]!;
      const text = kernelsTextExact(k)(0, k.text_len() >>> 0);
      k.f64_free(); k.text_free();
      return { zone, datum, text };
    });
  }
};
