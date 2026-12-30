// 【凍結 0.11055】0.11054 (78a5daa) の src/cad-engine/mline.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。
//   本体は rust/kernels の cad_mline.rs (src/cad-engine/common/mline.ts はそれを呼ぶだけ)。
// =================================================================================================
// 【追加 0.4161】多重線 (MLINE) を多重線スタイル (MLINESTYLE) どおりに組み立てる (DXF・DWG で共通)。
//   ・線ごとの色・線種はスタイルの要素から。ByLayer は画層、ByBlock は多重線そのものの色・線種
//     (ezdxf の render/mline.py と同じ。多重線の真の色 420 は CAD が使わない)。
//   ・頂点ごとの線の値 (DXF の 74・41): 1 つ目は頂点から留め継ぎの向き (13) への離れ。2 つ目からは、その点から線の向き (12) に
//     測った「始め・終わり・始め・終わり…」の距離 (MLEDIT で切った切れ目)。数が奇数なら最後の線は次の頂点まで続く
//     (DXF Reference の MLINE。GDAL の additional-entities.dxf・netDxf の sample.dxf で確かめた)。
//   ・スタイルの印 (DXF の 70): 1 塗り、2 留め継ぎの線、16・256 始め・終わりの線の閉じ、32・512 内側の円弧、64・1024 外側の円弧。
//     多重線の 71 の 4・8 は始め・終わりの閉じを描かない。閉じた多重線には端の閉じが無い。
//   ・0.4160 までは要素の数だけ図形の色の実線を引き、スタイルの色・線種・塗り・端の閉じ・切れ目を描かなかった。
// =================================================================================================
import { CadArc, CadColor, CadEntity, CadHatch, CadLine, CadPolyline, EntityProperties, Point2D } from '../../../src/cad-engine/common/model';

/** スタイルの 1 本の線。color が null なら ByLayer、byBlock なら多重線の色。ltype は線種の名前 ('BYLAYER'・'BYBLOCK' も) */
export interface MlineElement { offset: number; color: CadColor | null; byBlock: boolean; ltype: string }
/** 多重線スタイル。flags は DXF の 70 の並び (DWG は読む側で並べ替える) */
export interface MlineStyle { name: string; flags: number; fill: CadColor | null; fillByBlock: boolean; elements: MlineElement[] }
/** 頂点 (図面の座標)。params は要素ごとの線の値 (DXF の 41 の並び) */
export interface MlineVertex { pos: Point2D; dir: Point2D; miter: Point2D; params: number[][] }

export const MLINE_FILL = 1, MLINE_MITERS = 2, MLINE_START_SQUARE = 16, MLINE_START_INNER = 32, MLINE_START_ROUND = 64,
  MLINE_END_SQUARE = 256, MLINE_END_INNER = 512, MLINE_END_ROUND = 1024;
/** DWG の多重線スタイルの印を DXF の並びにする (ODA の仕様書: DWG の 1↔2、32↔64、512↔1024 が入れ替わる。ACadSharp も同じ) */
export function mlineFlagsFromDwg(f: number) {
  // ビット a と b を入れ替える (DWG と DXF で始め・終わりの印の並びが逆)
  const sw = (a: number, b: number) => ((f & a) ? b : 0) | ((f & b) ? a : 0);
  return sw(1, 2) | sw(32, 64) | sw(512, 1024) | (f & (16 | 256));
}

function propsWith(p: EntityProperties, color: CadColor, ltype: string) {
  const q = EntityProperties.of(p.handle, p.layerName, color, ltype, p.lineWeightMm);
  if (p.ltScale !== undefined) q.ltScale = p.ltScale;
  if (p.alpha !== undefined) q.alpha = p.alpha;
  return q;
}
/** 要素 k の線の属性 */
function elementProps(p: EntityProperties, el: MlineElement | undefined) {
  if (!el) return p;
  const color = el.byBlock ? p.color : el.color || CadColor.byLayer();
  const lt = el.ltype.toUpperCase() === 'BYBLOCK' ? p.lineTypeName : el.ltype;
  return propsWith(p, color, lt);
}

/** 多重線を線・円弧・塗りにする。style が無ければ (読めないスタイル) 図形の色の実線だけ。flags71 は多重線の 71 */
export function buildMline(verts: MlineVertex[], nElems: number, flags71: number, style: MlineStyle | null, p: EntityProperties): CadEntity[] {
  const n = verts.length;
  const ne = Math.max(0, Math.min(64, nElems));
  if (n < 2 || ne === 0) return [];
  const closed = (flags71 & 2) !== 0;
  const els = style && style.elements.length === ne ? style.elements : null;
  const sf = els ? style!.flags : 0;
  // 頂点ごとの各要素の点 (留め継ぎの線の上)
  const at = (i: number, k: number) => {
    const v = verts[i], d = v.params[k]?.[0] ?? 0;
    return new Point2D(v.pos.x + v.miter.x * d, v.pos.y + v.miter.y * d);
  };
  const out: CadEntity[] = [];
  const order = Array.from({ length: ne }, (_, k) => k);
  if (els) order.sort((a, b) => els[a].offset - els[b].offset);
  const bot = order[0], top = order[ne - 1];
  // 塗り (線の下に描く)
  if (sf & MLINE_FILL) {
    const ring: Point2D[] = [];
    for (let i = 0; i < n; i++) ring.push(at(i, bot));
    for (let i = n - 1; i >= 0; i--) ring.push(at(i, top));
    const fc = style!.fillByBlock ? p.color : style!.fill || CadColor.byLayer();
    const h = new CadHatch([ring], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, propsWith(p, fc, ''));
    h.opaque = true;
    out.push(h);
  }
  const segs = closed ? n : n - 1;
  for (let k = 0; k < ne; k++) {
    const pk = elementProps(p, els?.[k]);
    let run: Point2D[] = [at(0, k)];
    // 溜めた点を 1 本の折れ線にして足す (2 点に満たなければ捨てる)
    const flush = () => { if (run.length >= 2) out.push(new CadPolyline(run.map(q => new CadPolyline.Vertex(q, 0)), false, pk)); run = []; };
    let whole = true;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n, a = at(i, k), b = at(j, k), v = verts[i];
      const brk = (v.params[k] || []).slice(1);
      if (brk.length <= 1 && Math.abs(brk[0] || 0) < 1e-12) {   // 切れ目なし
        if (!run.length) run = [a];
        run.push(b);
        continue;
      }
      whole = false;
      flush();
      // 線の向きに測る (向きが無ければ a→b)
      let dx = v.dir.x, dy = v.dir.y, dl = Math.hypot(dx, dy);
      if (!(dl > 0)) { dx = b.x - a.x; dy = b.y - a.y; dl = Math.hypot(dx, dy); }
      if (!(dl > 0)) continue;
      dx /= dl; dy /= dl;
      const L = (b.x - a.x) * dx + (b.y - a.y) * dy;
      const P = (t: number) => new Point2D(a.x + dx * t, a.y + dy * t);
      for (let m = 0; m < brk.length; m += 2) {
        const s = Math.max(0, brk[m]), e = Math.min(L, m + 1 < brk.length ? brk[m + 1] : L);
        if (e > s) out.push(new CadLine(P(s), P(e), pk));
      }
      // 最後が開いた線 (奇数) なら、次の区間に続ける
      run = brk.length % 2 === 1 ? [b] : [];
    }
    if (closed && whole && run.length >= 2) {   // 切れ目の無い閉じた多重線は 1 本の閉じた線
      run.pop();
      out.push(new CadPolyline(run.map(q => new CadPolyline.Vertex(q, 0)), true, pk));
      run = [];
    }
    flush();
  }
  if (!els) return out;
  // 留め継ぎの線 (中の頂点。閉じていれば全部)
  const miterLine = (i: number) => {
    const t = at(i, top), b = at(i, bot), mid = new Point2D((t.x + b.x) / 2, (t.y + b.y) / 2);
    out.push(new CadLine(t, mid, elementProps(p, els[top])), new CadLine(b, mid, elementProps(p, els[bot])));
  };
  if (sf & MLINE_MITERS) for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) miterLine(i);
  if (closed) return out;
  // 端の閉じ。out は端から外へ向く向き
  const arcCap = (i: number, k1: number, k2: number, ox: number, oy: number) => {
    const s = at(i, k1), e = at(i, k2), c = new Point2D((s.x + e.x) / 2, (s.y + e.y) / 2);
    const r = Math.hypot(s.x - c.x, s.y - c.y);
    if (!(r > 0)) return;
    const a = Math.atan2(s.y - c.y, s.x - c.x) * 180 / Math.PI;
    // a から反時計回りに 180 度の中ほど (a + 90) が外を向くなら a → a+180、でなければ a-180 → a
    const m = (a + 90) * Math.PI / 180, ccw = Math.cos(m) * ox + Math.sin(m) * oy >= 0;
    const p1 = elementProps(p, els[k1]), p2 = elementProps(p, els[k2]);
    if (ccw) { out.push(new CadArc(c, r, a, a + 90, p1), new CadArc(c, r, a + 90, a + 180, p2)); }
    else { out.push(new CadArc(c, r, a - 90, a, p1), new CadArc(c, r, a - 180, a - 90, p2)); }
  };
  const cap = (i: number, sq: number, inner: number, round: number, ox: number, oy: number) => {
    if (sf & sq) miterLine(i);
    if (sf & round) arcCap(i, top, bot, ox, oy);
    if (sf & inner) for (let j = 1; j < ne - 1 - j; j++) arcCap(i, order[ne - 1 - j], order[j], ox, oy);
  };
  const d0 = verts[0].dir, dn = verts[n - 2].dir;
  if (!(flags71 & 4)) cap(0, MLINE_START_SQUARE, MLINE_START_INNER, MLINE_START_ROUND, -d0.x, -d0.y);
  if (!(flags71 & 8)) cap(n - 1, MLINE_END_SQUARE, MLINE_END_INNER, MLINE_END_ROUND, dn.x, dn.y);
  return out;
}
