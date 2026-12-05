// =================================================================================================
// 【新設 0.1100】SXF の属性付加機構 ($$ATRF$$・$$ATRU$$) の付いた図形を、押した所から探す (app の formats/cad/cad-tools の「属性」)。
// ほかの電子納品ビューアにある「図形を選ぶと SAF の属性が出る」機能。附属書 属性付加機構編: 属性は作図グループ
// ($$ATRF$$図形識別番号[$$属性ファイル名] は SAF の Figure へ、$$ATRU$$図形識別番号$$図形名称$$属性名$$属性値… は名前そのもの) に付く。
// 配置をほどいた用紙の座標の図形を、いちばん内側の属性のグループごとに集め、押した点に近い図形のグループを返す
// =================================================================================================
import { Bounds2D, CadInsert, CadLine, CadPolyline } from './model';
import type { CadDocument, CadEntity, SxfAttrName } from './model';
import { DocumentPostProcessor } from './post-process';
import { SxfFeatureParser } from './sxf-sfc';
import { SXF_CHECK_ENTITIES } from '../common/limits';

export interface SxfAttrGroup {
  attr: SxfAttrName;
  ents: CadEntity[];
  box: Bounds2D | null;
  parent: SxfAttrGroup | null;   // 外側の属性のグループ (入れ子のとき)
}

// 点と線分の離れ
const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
const inside = (px: number, py: number, v: Array<{ x: number; y: number }>) => {
  let c = false;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    if ((v[i].y > py) !== (v[j].y > py) && px < (v[j].x - v[i].x) * (py - v[i].y) / (v[j].y - v[i].y) + v[i].x) c = !c;
  }
  return c;
};

export const SxfAttrPick = {
  /** ブロック名 (P21 は '*SXF_MAP n' なので doc._sxfGroupNames で元の名前に戻す。測地の写しは '\0測地' を除く) の属性。ATRS (属性の定義) は除く */
  attrOf(doc: CadDocument, blockName: string): SxfAttrName | null {
    const base = blockName.split('\u0000')[0];
    const names = doc._sxfGroupNames;
    const nm = names && Object.prototype.hasOwnProperty.call(names, base) ? names[base] : base;
    if (!nm.includes('$$ATR')) return null;
    const a = SxfFeatureParser.parseAttrName(nm);
    return a && a.kind !== 'ATRS' ? a : null;
  },
  /**
   * 属性のグループと、その中の図形 (用紙の座標)。いちばん外の配置ごとに展開し (DocumentPostProcessor.transformInsertEntities)、
   * 図形の通った配置 (DocumentPostProcessor.placements) から属性のグループを決める。同じグループを 2 か所に置けば別のグループ。
   * 図形は SXF_CHECK_ENTITIES まで
   */
  collect(doc: CadDocument): SxfAttrGroup[] {
    const out: SxfAttrGroup[] = [], blocks = doc.blocks();
    const byIns = new Map<CadInsert, SxfAttrGroup | null>();
    const groupOf = (chain: CadInsert[], i: number): SxfAttrGroup | null => {
      if (i >= chain.length) return null;
      const ins = chain[i];
      if (byIns.has(ins)) return byIns.get(ins)!;
      const parent = groupOf(chain, i + 1);
      const a = SxfAttrPick.attrOf(doc, ins.blockName());
      const g = a ? { attr: a, ents: [], box: null, parent } : parent;
      if (a) out.push(g!);
      byIns.set(ins, g);
      return g;
    };
    let n = 0;
    const prev = DocumentPostProcessor.placements;
    try {
      for (const e of doc.entities()) {
        if (!(e instanceof CadInsert) || n > SXF_CHECK_ENTITIES) continue;
        const b = Object.prototype.hasOwnProperty.call(blocks, e.blockName()) ? blocks[e.blockName()] : undefined;
        if (!b) continue;
        const pl = DocumentPostProcessor.placements = new WeakMap();
        for (const x of DocumentPostProcessor.transformInsertEntities(e, b, blocks, 0)) {
          if (++n > SXF_CHECK_ENTITIES) break;
          const g = groupOf((pl.get(x) || []).concat([e]), 0);
          if (!g) continue;
          g.ents.push(x);
          const eb = x.bounds();
          if (isFinite(eb.minX) && isFinite(eb.maxX)) g.box = g.box ? g.box.expand(eb) : eb;
        }
      }
    } finally { DocumentPostProcessor.placements = prev; }
    // 外側のグループの箱は、内側のグループの箱を含む (内側は外側より後に作るとは限らないので、親をたどって広げる)
    for (const g of out) {
      for (let p = g.parent; p && g.box; p = p.parent) p.box = p.box ? p.box.expand(g.box) : g.box;
    }
    return out.filter(g => g.box);
  },
  /** 図形と点の離れ (線分・折線は線から、閉じた折線は中なら 0、ほかは外接の箱から) */
  dist(e: CadEntity, x: number, y: number): number {
    if (e instanceof CadLine) return segDist(x, y, e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y);
    if (e instanceof CadPolyline) {
      const v = e.verticesArr.map(q => q.point);
      if (v.length >= 3 && e.closedFlag && inside(x, y, v)) return 0;
      let m = Infinity;
      for (let i = 1; i < v.length; i++) m = Math.min(m, segDist(x, y, v[i - 1].x, v[i - 1].y, v[i].x, v[i].y));
      if (e.closedFlag && v.length > 2) m = Math.min(m, segDist(x, y, v[v.length - 1].x, v[v.length - 1].y, v[0].x, v[0].y));
      return m;
    }
    const b = e.bounds();
    if (!isFinite(b.minX)) return Infinity;
    return Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minY - y, 0, y - b.maxY));
  },
  /** 押した点から tol (図面の単位) までの図形を持つグループのうち、いちばん近いもの (同じ近さなら小さいグループ)。無ければ null */
  pick(groups: SxfAttrGroup[], x: number, y: number, tol: number): SxfAttrGroup | null {
    let best: SxfAttrGroup | null = null, bd = Infinity, ba = Infinity;
    for (const g of groups) {
      const b = g.box!;
      if (x < b.minX - tol || x > b.maxX + tol || y < b.minY - tol || y > b.maxY + tol) continue;
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      for (const e of g.ents) {
        const d = SxfAttrPick.dist(e, x, y);
        if (d > tol) continue;
        if (d < bd - 1e-9 || (Math.abs(d - bd) <= 1e-9 && area < ba)) { best = g; bd = d; ba = area; }
      }
    }
    return best;
  }
};
