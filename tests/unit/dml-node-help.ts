// 【追加 0.10671】試験から図の読み (rust/kernels/src/dml_sp.rs の dml_node) を呼ぶ道具。0.10631 までの dml-geom.ts の shapeParts・
// dml-sp.ts の dmlSp に当たるものを、要素を図形 (a:sp) に入れて読むことで作る
import { dmlNode } from '../../src/office-core/dml/sp';
import type { DmlNode } from '../../src/office-core/dml/sp';
import type { GeomPart } from '../../src/office-core/dml/geom';
import type { OfficeTheme } from '../../src/office-core/common/prelude';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
/** 要素 (無ければ入れない) を写した図形を作る。spPr の中に入れるもの (inSp) と図形の直下に入れるもの (top) */
export function spWith(inSp: (Element | null)[], top: (Element | null)[] = []): Element {
  const doc = new DOMParser().parseFromString('<a:sp xmlns:a="' + A + '"><a:spPr/></a:sp>', 'application/xml');
  const sp = doc.documentElement, spPr = sp.firstElementChild!;
  for (const e of inSp) if (e) spPr.appendChild(doc.importNode(e, true));
  for (const e of top) if (e) sp.appendChild(doc.importNode(e, true));
  return sp;
}
/** 形の経路 (prstGeom か custGeom、大きさ w・h px) */
export function shapePartsK(geomP: Element | null, geomC: Element | null, w: number, h: number): GeomPart[] {
  const n = dmlNode(spWith([geomP, geomC]), { x: 0, y: 0, w, h }, null, false) as DmlNode & { k: 'sp' };
  return n.parts;
}
/** spPr と style の位置・塗り・線 (spPr の子と style を写して読む) */
export function spPropsK(spPr: Element | null, style: Element | null, theme: OfficeTheme | null) {
  const sp = spWith(spPr ? Array.from(spPr.children) : [], [style]);
  const n = dmlNode(sp, { x: 0, y: 0, w: 10, h: 10 }, theme, false) as DmlNode & { k: 'sp' };
  return { xf: n.xf, fill: n.fill, line: n.line };
}
/** 【追加 0.10672】SVG の id (ocg・ocm の番号) を出た順に付け直す (wasm-kernels-10671 から移した) */
export function canonIds(h: string) {
  const m = new Map<string, string>();
  return h.replace(/oc[gm]\d+/g, x => { if (!m.has(x)) m.set(x, 'id' + m.size); return m.get(x)!; });
}
