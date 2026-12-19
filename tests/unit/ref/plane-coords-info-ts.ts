// 【追加 0.10715】0.10714 までの PlaneCoords.info (src/app/formats/geo/plane-coords.ts) を凍結した (rust/kernels/src/cs_name.rs の plane_info に移した前の版)。
// オブジェクトのメソッドを外の関数にした所と import の位置だけ直した。直さない。
import { zoneOfEpsg } from '../../../src/app/formats/geo/plane-coords';
import type { CsInfo } from '../../../src/app/formats/geo/plane-coords';
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];
export function info(attrs: { name?: string | null; desc?: string | null; horizontalDatum?: string | null; horizontalCoordinateSystemName?: string | null; epsgCode?: string | null }): CsInfo {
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
