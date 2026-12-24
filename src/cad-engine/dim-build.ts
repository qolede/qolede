// 【追加 0.3432】寸法のブロック (*D…) を持たない DIMENSION を、寸法スタイルどおりに線・矢印・文字に組み立てる。
//   ezdxf などの道具や一部の変換ソフトは、寸法のブロックを書かずに DIMENSION だけを書く。0.3431 までは測った値の代わりに「<>」を出し、
//   上書きの文字の書式も外さず、文字の大きさは寸法スタイル (DIMTXT) を見ずに推し量り、平行寸法 (斜め) は線が崩れ、矢印はいつも開いた
//   山形だった (DXF の OSS との突き合わせ dxf-oss-1212 の E7・I9)。
//   組み立て方は AutoCAD の DXF Reference (DIMENSION の群コード・DIMSTYLE の変数) と ezdxf (MIT) の寸法の描き方 (矢印のブロックの向き:
//   先が原点で、本体が −x の側) に合わせた。寸法線は寸法の点 (13・14) を寸法線の向きに 10 の点を通る線へ写したもので、
//   延長線は DIMEXO だけ離して始め DIMEXE だけ寸法線の先へ延ばす。矢印は DIMBLK (DIMSAH なら DIMBLK1・DIMBLK2)、DIMTSZ が 0 より大きければ斜線。
//   寸法線が矢印 2 つより短ければ、矢印を外に向ける。色は DIMCLRD (寸法線・矢印)・DIMCLRE (延長線)・DIMCLRT (文字)。
//   文字は DIMTXT × DIMSCALE の高さで 11 の点を真ん中に置き、DIMTAD が 0 (寸法線の上に載せない) で文字が寸法線に重なるときは、
//   寸法線を文字の幅と DIMGAP の分だけ切る。値は DIMLFAC を掛け DIMRND で丸め、DIMDEC 桁 (角度は DIMADEC 桁) で、DIMZIN の 8 は
//   末尾の 0 を、4 は先頭の 0 を省く。DIMDSEP は小数点の字、DIMPOST は前後に付ける字 (<> の所に値)。
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { CadArc, CadColor, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadSolid, EntityProperties, Point2D } from './model';

let K: KernelsExports | null = null;
function k(): KernelsExports {   // この場で使い続ける部品 (初めてのときに起こす)
  K ??= openKernels();
  return K;
}

/** 寸法スタイルの値 (DXF の DIMSTYLE と拡張データの上書きから)。長さは DIMSCALE を掛ける前 */
export interface DimStyleVars {
  txt: number; scale: number; gap: number; asz: number; ldrBlk: string | null;
  exo?: number; exe?: number; dle?: number; tsz?: number; lfac?: number; rnd?: number;
  dec?: number; adec?: number; zin?: number; azin?: number; dsep?: number; post?: string;
  sah?: number; blk?: string | null; blk1?: string | null; blk2?: string | null;
  clrd?: number; clre?: number; clrt?: number; se1?: number; se2?: number; sd1?: number; sd2?: number; tad?: number;
}
/** DIMENSION の点と値 (図面の座標) */
export interface DimGeom {
  type: number;   // 70 (下の 3 ビットが種類、64 は縦座標の X)
  p10: Point2D; p11: Point2D | null; p13: Point2D | null; p14: Point2D | null; p15: Point2D | null; p16: Point2D | null;
  rot50: number;   // 度
  rot53: number;   // 度 (文字の向きの、既定からの回り)
  meas: number;    // 42 (無ければ NaN)
  text: string;    // 1 (無ければ '')
}
/** 色の変数 (ACI) を図形の属性に。0 (ByBlock) と 256 (ByLayer) と無しは寸法の色のまま */
function propsWith(base: EntityProperties, aci: number | undefined): EntityProperties {
  const p = new EntityProperties(base.handle, base.layerName, base.color, base.lineTypeName, base.lineWeightMm);
  if (base.alpha !== undefined) p.alpha = base.alpha;
  if (aci !== undefined && aci > 0 && aci < 256) p.color = CadColor.byIndex(aci);
  return p;
}

/**
 * 寸法を線・矢印・文字の図形の並びにする (図面の座標)。blockExists は矢印のブロックがあるか (あれば挿入にする)。
 * 【変更 0.11054】組み立ての計算 (点・矢印・値の書き方・字の幅) は rust/kernels の cad_dim.rs。ここは並びを渡し、答えの記録から図形を作るだけ
 *   (0.11053 までの式は凍結した tests/unit/ref/dxf-ts/dim-build.ts)
 */
export function buildDimension(g: DimGeom, vars: DimStyleVars, props: EntityProperties, blockExists: (name: string) => boolean): CadEntity[] {
  const xy = (q: Point2D | null | undefined) => (q ? [q.x, q.y] : [NaN, NaN]);   // 点を [x, y] に (無ければ NaN)
  const has = (v: number | undefined) => (v === undefined ? 0 : 1);   // 値があるかを 1・0 に
  const strs = [g.text, vars.post, vars.blk, vars.blk1, vars.blk2];
  const blk = (i: 0 | 1) => { const n = (vars.sah ? (i === 0 ? vars.blk1 : vars.blk2) : vars.blk) || ''; return n && blockExists(n) ? 1 : 0; };   // 矢印のブロックが図面にあるかを 1・0 に
  const d = [g.type, ...xy(g.p10), ...xy(g.p11), ...xy(g.p13), ...xy(g.p14), ...xy(g.p15), ...xy(g.p16), g.rot50, g.rot53, g.meas,
    vars.txt, vars.scale, vars.gap, vars.asz, has(vars.exo), vars.exo ?? NaN, has(vars.exe), vars.exe ?? NaN, vars.dle, vars.tsz, vars.lfac, vars.rnd,
    vars.dec, vars.adec, vars.zin, vars.azin, vars.dsep, vars.sah, vars.se1, vars.se2, vars.sd1, vars.sd2, vars.tad, blk(0), blk(1),
    ...strs.map(t => (typeof t === 'string' ? t.length : -1))].map(v => (typeof v === 'number' ? v : NaN));
  const text = strs.map(t => (typeof t === 'string' ? t : '')).join('');
  const kk = k(), nb = d.length * 8, tb = Math.max(8, text.length * 2), dp = kk.alloc8(nb) >>> 0, tp = kk.alloc8(tb) >>> 0;
  let s = '';
  let F: Float64Array;
  try {
    new Float64Array(kk.memory.buffer, dp, d.length).set(d);
    const T = new Uint16Array(kk.memory.buffer, tp, text.length);
    for (let i = 0; i < text.length; i++) T[i] = text.charCodeAt(i);
    kk.cad_dim_build(dp, d.length, tp, text.length);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0;
    const R = new Uint8Array(kk.memory.buffer, rp, rn);
    for (let i = 0; i + 1 < rn; i += 2) s += String.fromCharCode(R[i] | (R[i + 1] << 8));
    kk.result_clear();
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(dp, nb); kk.free8(tp, tb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  const pd = propsWith(props, vars.clrd), pe = propsWith(props, vars.clre), pt = propsWith(props, vars.clrt);
  // 点は [id, x, y]。同じ id は同じ物 (1〜6 は g の点、前の TypeScript と同じく図形どうしで分け合う)
  const ids = new Map<number, Point2D>([[1, g.p10], [2, g.p11!], [3, g.p13!], [4, g.p14!], [5, g.p15!], [6, g.p16!]]);
  const P = (i: number) => { let q = ids.get(F[i]); if (!q) ids.set(F[i], q = new Point2D(F[i + 1], F[i + 2])); return q; };   // 位置の番号に対応する点 (同じ番号なら同じ物)
  const out: CadEntity[] = [];
  for (let i = 0; i < F.length;) {
    switch (F[i]) {
      case 1: out.push(new CadLine(P(i + 2), P(i + 5), F[i + 1] ? pe : pd)); i += 8; break;
      case 2: {
        const ring = Array.from({ length: 24 }, (_, q) => P(i + 1 + 3 * q));
        const hz = new CadHatch([ring], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, pd);
        hz.opaque = true;
        out.push(hz);
        i += 73;
        break;
      }
      case 3: out.push(new CadInsert(((F[i + 1] ? (vars.sah ? vars.blk2 : vars.blk) : (vars.sah ? vars.blk1 : vars.blk)) || ''), P(i + 2), F[i + 5], F[i + 5], F[i + 6], pd)); i += 7; break;
      case 4: { const b = P(i + 7); out.push(new CadSolid(P(i + 1), P(i + 4), b, b, pd)); i += 10; break; }
      case 5: out.push(new CadMtext(P(i + 1), F[i + 4], s, F[i + 5], 0, 5, '', pt)); i += 6; break;
      case 6: out.push(new CadArc(P(i + 1), F[i + 4], F[i + 5], F[i + 6], pd)); i += 7; break;
      default: i = F.length;
    }
  }
  return out;
}
