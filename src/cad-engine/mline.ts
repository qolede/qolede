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
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { CadArc, CadColor, CadEntity, CadHatch, CadLine, CadPolyline, EntityProperties, Point2D } from './model';

let K: KernelsExports | null = null;
function k(): KernelsExports {
  K ??= openKernels();
  return K;
}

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

/**
 * 多重線を線・円弧・塗りにする。style が無ければ (読めないスタイル) 図形の色の実線だけ。flags71 は多重線の 71。
 * 【変更 0.11832】点・切れ目・留め継ぎ・端の閉じの計算は rust/kernels の cad_mline.rs。ここは並びを渡し、答えの記録から図形を作るだけ
 *   (0.11831 までの式は凍結した tests/unit/ref/mline-ts.ts)
 */
export function buildMline(verts: MlineVertex[], nElems: number, flags71: number, style: MlineStyle | null, p: EntityProperties): CadEntity[] {
  const els0 = style ? style.elements : null;
  const d: number[] = [verts.length, nElems, flags71, els0 ? els0.length : -1, style ? style.flags : 0];
  if (els0) for (const el of els0) d.push(el.offset);
  for (const v of verts) {
    d.push(v.pos.x, v.pos.y, v.dir.x, v.dir.y, v.miter.x, v.miter.y, v.params.length);
    for (const q of v.params) { d.push(q.length); for (const x of q) d.push(x); }
  }
  const kk = k(), nb = Math.max(8, d.length * 8), dp = kk.alloc8(nb) >>> 0;
  let F: Float64Array;
  try {
    new Float64Array(kk.memory.buffer, dp, d.length).set(d.map(x => (typeof x === 'number' ? x : NaN)));
    kk.cad_mline(dp, d.length);
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(dp, nb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  const els = F[0] ? els0 : null;
  const pks: EntityProperties[] = [];
  const pk = (e: number) => (pks[e] ??= elementProps(p, els?.[e]));   // 要素の線 (折れ線・切れ目の線) は要素ごとに 1 つ
  const ids = new Map<number, Point2D>();
  const P = (i: number) => { let q = ids.get(F[i]); if (!q) ids.set(F[i], q = new Point2D(F[i + 1], F[i + 2])); return q; };
  const out: CadEntity[] = [];
  for (let i = 1; i < F.length;) {
    switch (F[i]) {
      case 1: {
        const m = F[i + 1], ring = Array.from({ length: m }, (_, q) => P(i + 2 + 3 * q));
        const fc = style!.fillByBlock ? p.color : style!.fill || CadColor.byLayer();
        const h = new CadHatch([ring], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, propsWith(p, fc, ''));
        h.opaque = true;
        out.push(h);
        i += 2 + 3 * m;
        break;
      }
      case 2: {
        const m = F[i + 3];
        out.push(new CadPolyline(Array.from({ length: m }, (_, q) => new CadPolyline.Vertex(P(i + 4 + 3 * q), 0)), !!F[i + 2], pk(F[i + 1])));
        i += 4 + 3 * m;
        break;
      }
      case 3: out.push(new CadLine(P(i + 2), P(i + 5), pk(F[i + 1]))); i += 8; break;
      case 4: out.push(new CadLine(P(i + 2), P(i + 5), elementProps(p, els![F[i + 1]]))); i += 8; break;
      case 5: out.push(new CadArc(P(i + 2), F[i + 5], F[i + 6], F[i + 7], elementProps(p, els![F[i + 1]]))); i += 8; break;
      default: i = F.length;
    }
  }
  return out;
}
