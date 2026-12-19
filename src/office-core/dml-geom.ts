// 【追加 0.3484】DrawingML の形の計算 (ECMA-376 第 1 部 20.1.9 の調整値 avLst・計算式 gdLst・経路 pathLst)。
// 【変更 0.10102】計算 (既定図形 187 種の定義と式・自由曲線・定義に無い名前の予備の四角) は rust/kernels/src/dml_geom.rs の dml_geom。
//   定義は rust/kernels/src/preset_shapes.txt (ECMA-376 第 1 部 附属書 D の presetShapeDefinitions.xml を縮めたもの。元の XML は LibreOffice
//   と Apache POI が同じものを持つ。手で直さない)。ここは図形の prstGeom・custGeom の要素を部品に渡す字にするだけ。
//   0.10101 までの TypeScript は tests/unit/ref/dml-geom-ts.ts・preset-shapes-ts.ts・dml-shape-geom-ts.ts
import { ooxmlAttr, ooxmlChild, ooxmlChildren } from './prelude';
import { takeResult, utf16Bytes, withKernels } from '../common/kernels';

/** 経路 1 本 (fill: norm・none・lighten・lightenLess・darken・darkenLess、stroke: 線を引くか、evenodd: 穴の塗り方) */
export interface GeomPart { d: string; fill: string; stroke: boolean; evenodd?: boolean; }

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
/** 図形の形 (prstGeom か custGeom) を大きさ w・h (px) の経路にする */
export function shapeParts(geomP: Element | null, geomC: Element | null, w: number, h: number): GeomPart[] {
  return geomParts(geomText(geomP, geomC), w, h);
}
/** 形の記述 (geomText) を経路にする */
export function geomParts(text: string, w: number, h: number): GeomPart[] {
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.dml_geom(t.ptr, text.length, w, h);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as GeomPart[];
  });
}
/** 既定図形の名前の一覧 (試験用) */
export function presetNames(): string[] {
  return withKernels(k => { k.dml_geom_names(); return new TextDecoder().decode(takeResult(k)).split('\n'); });
}
