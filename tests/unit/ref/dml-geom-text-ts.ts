// 【凍結 0.10671】0.10631 までの src/office-core/dml-geom.ts の geomText と shapeParts (形の要素を部品 dml_geom の字にする)。直さない
import { ooxmlAttr, ooxmlChild, ooxmlChildren } from '../../../src/office-core/common/prelude';
import { geomParts } from '../../../src/office-core/dml/geom';
import type { GeomPart } from '../../../src/office-core/dml/geom';
// 部品に渡す形の記述: 記録は U+0002、欄は U+0001 で区切り、U+0003 だけの欄は null (属性が無い)
const F = '\u0001', R = '\u0002';
const orNul = (s: string | null) => (s === null ? '\u0003' : s);
function gdRecs(out: string[], geom: Element | null, lst: string, tag: string) {
  for (const gd of ooxmlChildren(ooxmlChild(geom, lst), 'gd')) out.push(tag + F + orNul(ooxmlAttr(gd, 'name')) + F + orNul(ooxmlAttr(gd, 'fmla')));
}
/** 形の記述 (prstGeom なら名前と調整値、custGeom なら調整値・計算式・経路) */
export function geomText(geomP: Element | null, geomC: Element | null): string {
  const out: string[] = [];
  if (!geomC) {
    out.push('n' + F + ((geomP && ooxmlAttr(geomP, 'prst')) || 'rect'));
    gdRecs(out, geomP, 'avLst', 'v');
    return out.join(R);
  }
  gdRecs(out, geomC, 'avLst', 'v');
  gdRecs(out, geomC, 'gdLst', 'g');
  for (const path of ooxmlChildren(ooxmlChild(geomC, 'pathLst'), 'path')) {
    out.push(['p', ...['w', 'h', 'fill', 'stroke'].map(k => orNul(ooxmlAttr(path, k)))].join(F));
    for (const c of ooxmlChildren(path)) {
      const r = ['c', c.localName, ...['wR', 'hR', 'stAng', 'swAng'].map(k => orNul(ooxmlAttr(c, k)))];
      for (const q of ooxmlChildren(c, 'pt')) r.push(orNul(ooxmlAttr(q, 'x')), orNul(ooxmlAttr(q, 'y')));
      out.push(r.join(F));
    }
  }
  return out.join(R);
}
export function shapeParts(geomP: Element | null, geomC: Element | null, w: number, h: number): GeomPart[] {
  return geomParts(geomText(geomP, geomC), w, h);
}
