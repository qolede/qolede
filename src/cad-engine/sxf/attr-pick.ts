// =================================================================================================
// 【新設 0.1100】SXF の属性付加機構 ($$ATRF$$・$$ATRU$$) の付いた図形を、押した所から探す (app の formats/cad/cad-tools の「属性」)。
// ほかの電子納品ビューアにある「図形を選ぶと SAF の属性が出る」機能。附属書 属性付加機構編: 属性は作図グループ
// ($$ATRF$$図形識別番号[$$属性ファイル名] は SAF の Figure へ、$$ATRU$$図形識別番号$$図形名称$$属性名$$属性値… は名前そのもの) に付く。
// 配置をほどいた用紙の座標の図形を、いちばん内側の属性のグループごとに集め、押した点に近い図形のグループを返す
// =================================================================================================
import { Bounds2D, CadInsert, CadLine, CadPolyline, CadText } from '../common/model';
import type { CadDocument, CadEntity, SxfAttrName } from '../common/model';
import { DocumentPostProcessor } from '../common/post-process';
import { SxfFeatureParser } from './sfc';
import { FlatBuf } from '../common/flat';   // 【追加 0.11972】
import { f64Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.11972】
import { SXF_CHECK_ENTITIES } from '../../common/limits';

export interface SxfAttrGroup {   // 属性の付いた図形のグループ 1 つ
  attr: SxfAttrName;
  ents: CadEntity[];
  box: Bounds2D | null;
  parent: SxfAttrGroup | null;   // 外側の属性のグループ (入れ子のとき)
}

// 【追加 0.11972】グループの図形を部品に渡す並び (rust/kernels の view_calc.rs の Ent。番号はグループの番号)。グループの一覧ごとに 1 度だけ作る
const flats = new WeakMap<SxfAttrGroup[], { buf: FlatBuf; boxes: number[] }>();
function flatOf(groups: SxfAttrGroup[]) {   // グループの図形の並びと枠 (作ってあれば前のもの)
  let f = flats.get(groups);
  if (f) return f;
  const buf = new FlatBuf(), boxes: number[] = [];
  groups.forEach((g, i) => {
    const b = g.box!;
    boxes.push(b.minX, b.minY, b.maxX, b.maxY);
    for (const e of g.ents) {
      if (e instanceof CadLine) buf.push(i, 0, 0, 0, 0, 4, e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y);
      else if (e instanceof CadPolyline) { buf.push(i, 0, 1, 0, e.closedFlag ? 1 : 0, e.verticesArr.length * 2); buf.points(e.verticesArr.map(q => q.point)); }
      else { const q = e.bounds(); if (Number.isFinite(q.minX)) buf.push(i, 0, 7, 0, 0, 4, q.minX, q.minY, q.maxX, q.maxY); }
    }
  });
  flats.set(groups, f = { buf, boxes });
  return f;
}

export const SxfAttrPick = {
  /* ブロック名 (P21 は '*SXF_MAP n' なので doc._sxfGroupNames で元の名前に戻す。測地の写しは '\0測地' を除く) の属性。【変更 0.14151】ATRS (文字フィーチャ用: 文字そのものが属性値。附属書 2-4-3) も含める */
  attrOf(doc: CadDocument, blockName: string): SxfAttrName | null {
    const base = blockName.split('\u0000')[0];
    const names = doc._sxfGroupNames;
    const nm = names && Object.hasOwn(names, base) ? names[base] : base;
    if (!nm.includes('$$ATR')) return null;
    const a = SxfFeatureParser.parseAttrName(nm);
    return a;
  },
  /*
   * 属性のグループと、その中の図形 (用紙の座標)。いちばん外の配置ごとに展開し (DocumentPostProcessor.transformInsertEntities)、
   * 図形の通った配置 (DocumentPostProcessor.placements) から属性のグループを決める。同じグループを 2 か所に置けば別のグループ。
   * 図形は SXF_CHECK_ENTITIES まで
   */
  collect(doc: CadDocument): SxfAttrGroup[] {
    const out: SxfAttrGroup[] = [], blocks = doc.blocks();
    const byIns = new Map<CadInsert, SxfAttrGroup | null>();
    const groupOf = (chain: CadInsert[], i: number): SxfAttrGroup | null => {   // 入れ子の i 段目の部分図から、属性の組を探す (覚えておく)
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
        const b = Object.hasOwn(blocks, e.blockName()) ? blocks[e.blockName()] : undefined;
        if (!b) continue;
        const pl = DocumentPostProcessor.placements = new WeakMap();
        for (const x of DocumentPostProcessor.transformInsertEntities(e, b, blocks, 0)) {
          if (++n > SXF_CHECK_ENTITIES) break;
          const g = groupOf((pl.get(x) || []).concat([e]), 0);
          if (!g) continue;
          g.ents.push(x);
          const eb = x.bounds();
          if (Number.isFinite(eb.minX) && Number.isFinite(eb.maxX)) g.box = g.box ? g.box.expand(eb) : eb;
        }
      }
    } finally { DocumentPostProcessor.placements = prev; }
    // 外側のグループの箱は、内側のグループの箱を含む (内側は外側より後に作るとは限らないので、親をたどって広げる)
    for (const g of out) {
      for (let p = g.parent; p && g.box; p = p.parent) p.box = p.box ? p.box.expand(g.box) : g.box;
    }
    return out.filter(g => g.box);
  },
  /*
   * 【追加 0.14151】表題欄属性セット ($$ATRS$$…$$表題_図面名 など) の付いた図面中の文字。鍵は「表題_」の後ろ (行の番号を除く)。
   * 共通属性セット編 2-7: 図面表題欄フィーチャと違うときは、図面中の文字列が正しい
   */
  titleTexts(doc: CadDocument): Map<string, string> {
    const out = new Map<string, string>(), names = doc._sxfGroupNames;
    if (!Object.keys(doc.blocks?.() || {}).concat(Object.values(names || {})).some(n => n.includes('$$ATRS$$'))) return out;
    const lines = new Map<string, Map<number, string>>();
    for (const g of SxfAttrPick.collect(doc)) {
      const m = g.attr.kind === 'ATRS' ? /^表題_(.+?)([0-9]*)$/.exec(g.attr.attr) : null;
      if (!m) continue;
      const text = g.ents.map(e => e instanceof CadText ? e.txt.trim() : '').filter(Boolean).join(' ');
      if (!text) continue;
      let l = lines.get(m[1]);
      if (!l) lines.set(m[1], l = new Map());
      if (!l.has(+m[2])) l.set(+m[2], text);
    }
    for (const [k, l] of lines) out.set(k, [...l].sort((a, b) => a[0] - b[0]).map(x => x[1]).join(' '));
    return out;
  },
  /* 押した点から tol (図面の単位) までの図形を持つグループのうち、いちばん近いもの (同じ近さなら小さいグループ)。無ければ null */
  pick(groups: SxfAttrGroup[], x: number, y: number, tol: number): SxfAttrGroup | null {
    // 【変更 0.11972】計算は rust/kernels の view_calc.rs の sxf_pick (0.11971 までの TypeScript は tests/unit/ref/view-11972/view.ts)。
    //   離れ: 線分・折線は線から、閉じた折線は中なら 0、ほかは外接の箱から
    const { buf, boxes } = flatOf(groups);
    const i = withKernels((k, put) => k.sxf_pick(put(buf.bytes()).ptr, buf.n, put(f64Bytes(boxes)).ptr, groups.length, x, y, tol));
    return i < 0 ? null : groups[i];
  }
};
