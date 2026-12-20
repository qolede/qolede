// 【追加 0.971】注釈の図形 (幾何公差 TOLERANCE・マルチ引出線 MULTILEADER・引出線の矢印) を、読んだ値から描ける図形に組み立てる。
// DXF (dxf.ts) と DWG (06-dwg-*.ts) で同じ見え方にするため、読み取りとは分けてここに置く。
//   仕様: AutoCAD DXF Reference (2012・2018) の TOLERANCE・MLEADER (Common / Context Data / Leader Node / Leader Line)・LEADER
import { estimateMeasure, layoutMtext } from './mtext-layout';   // 【追加 0.3434】
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { CadColor, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, EntityProperties, Point2D } from './model';
import type { CadEntity } from './model';

/** MLEADER などの色の値 (32 ビット)。上の 1 バイトが 0xC0 = ByLayer・0xC1 = ByBlock・0xC2 = RGB・0xC3 = 色番号。ByLayer・ByBlock・分からない値は null (図形の色を使う) */
export function annotRawColor(v: number): CadColor | null {
  if (!Number.isFinite(v)) return null;
  const u = v >>> 0, kind = u >>> 24;
  if (kind === 0xC2) return new CadColor(CadColor.RGB, (u >> 16) & 255, (u >> 8) & 255, u & 255);
  if (kind === 0xC3) { const i = u & 255; return i >= 1 && i <= 255 ? CadColor.byIndex(i) : null; }
  return null;   // ByLayer・ByBlock は図形の色のまま
}

/** 色だけ替えた図形の性質 */
function annotWithColor(p: EntityProperties, c: CadColor | null | undefined) {
  if (!c) return p;
  const np = EntityProperties.of(p.handle, p.layerName, c, p.lineTypeName, p.lineWeightMm);
  if (p.ltScale !== undefined) np.ltScale = p.ltScale;
  return np;
}

// 【追加 0.11056】組み立ての計算は rust/kernels の cad_build.rs (cad_annot_build)。ここは並びを渡し、答えの記録から図形を作るだけ
//   (0.11055 までの式は凍結した tests/unit/ref/annot-ts.ts)。記録の点 [id, x, y] の id が入力の点の番号なら、渡した物そのもの
let K: KernelsExports | null = null;
function k(): KernelsExports {
  K ??= openKernels();
  return K;
}
interface Built { F: Float64Array; S: string }
function call(kind: number, nums: ArrayLike<number>, text: string | null): Built {
  const kk = k(), n = nums.length, nb = Math.max(8, n * 8), t = text ?? '', tb = Math.max(8, t.length * 2);
  const dp = kk.alloc8(nb) >>> 0, tp = kk.alloc8(tb) >>> 0;
  let S = '';
  let F: Float64Array;
  try {
    const D = new Float64Array(kk.memory.buffer, dp, n);
    for (let i = 0; i < n; i++) D[i] = typeof nums[i] === 'number' ? nums[i] : NaN;
    const T = new Uint16Array(kk.memory.buffer, tp, t.length);
    for (let i = 0; i < t.length; i++) T[i] = t.charCodeAt(i);
    kk.cad_annot_build(kind, dp, n, tp, text === null ? -1 : t.length);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0, R = new Uint8Array(kk.memory.buffer, rp, rn);
    for (let i = 0; i + 1 < rn; i += 2) S += String.fromCharCode(R[i] | (R[i + 1] << 8));
    kk.result_clear();
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(dp, nb); kk.free8(tp, tb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  return { F, S };
}
/** 記録から図形を作る。ins は入力の点 (id 1 から)。block は挿入のブロックの名前、style は文字のスタイル、literal は文字に literal の印 */
function entitiesOf(b: Built, ins: readonly Point2D[], props: EntityProperties, o: { block?: string; style?: string; literal?: boolean; text?: string; textProps?: EntityProperties; insName?: string; insProps?: EntityProperties } = {}): CadEntity[] {
  const { F, S } = b;
  const ids = new Map<number, Point2D>();
  ins.forEach((q, i) => ids.set(i + 1, q));
  const P = (i: number) => { let q = ids.get(F[i]); if (!q) ids.set(F[i], q = new Point2D(F[i + 1], F[i + 2])); return q; };
  const out: CadEntity[] = [];
  for (let i = 0; i < F.length;) {
    switch (F[i]) {
      case 1: { const m = F[i + 2]; out.push(new CadPolyline(Array.from({ length: m }, (_, q) => new CadPolyline.Vertex(P(i + 3 + 3 * q), 0)), !!F[i + 1], props)); i += 3 + 3 * m; break; }
      case 2: out.push(new CadLine(P(i + 1), P(i + 4), props)); i += 7; break;
      case 3: out.push(new CadSolid(P(i + 1), P(i + 4), P(i + 7), null, props)); i += 10; break;
      case 4: out.push(new CadInsert(o.block!, P(i + 1), F[i + 4], F[i + 5], F[i + 6], props)); i += 7; break;
      case 5: {
        const al = F[i + 9] ? P(i + 10) : null, j = i + (al ? 13 : 10);
        const tx = new CadText(P(i + 1), F[i + 4], S.slice(F[j], F[j] + F[j + 1]), F[i + 5], F[i + 6], o.style ?? '', F[i + 7], F[i + 8], al, props);
        if (o.literal) tx.literal = true;
        out.push(tx);
        i = j + 2;
        break;
      }
      case 6: {   // 【追加 0.11112】スプライン [通過点の数, 番号…, ノットの数, ノット…, 制御点の数, 点…]
        const m = F[i + 1], fit = Array.from({ length: m }, (_, q) => ids.get(F[i + 2 + q])!), j = i + 2 + m, nk = F[j], knots = Array.from(F.subarray(j + 1, j + 1 + nk)), nc = F[j + 1 + nk];
        out.push(new CadSpline(3, 0, knots, Array.from({ length: nc }, (_, q) => P(j + 2 + nk + 3 * q)), fit, props));
        i = j + 2 + nk + 3 * nc;
        break;
      }
      case 7: out.push(new CadMtext(ins[0], F[i + 1], o.text!, F[i + 2], F[i + 3], F[i + 4], '', o.textProps!)); i += 5; break;   // 【追加 0.11112】マルチ引出線の文字
      case 8: out.push(new CadInsert(o.insName!, ins[1], F[i + 1], F[i + 2], F[i + 3], o.insProps!)); i += 4; break;   // 【追加 0.11112】マルチ引出線のブロック
      default: i = F.length;
    }
  }
  return out;
}
const xy = (q: Point2D) => [q.x, q.y];

/** 矢印 1 つ。tip が先、from は線の 1 つ手前の点。block があれば (「_NONE」は描かない) そのブロックを大きさ size で置き、
 * 無ければ AutoCAD の既定 (塗りつぶした閉じた矢印。長さ size・幅 size/3) の三角形にする (【変更 0.11056】計算は cad_build.rs の arrow) */
export function annotArrow(tip: Point2D, from: Point2D, size: number, block: string | null | undefined, props: EntityProperties): CadEntity[] {
  return entitiesOf(call(1, [tip.x, tip.y, from.x, from.y, size], typeof block === 'string' ? block : null), [tip, from], props, { block: block || '' });
}
/** 【追加 0.4061】引出線 (LEADER) の矢印。先端は pts[0]、向きは pts[0] と違う最初の頂点から。最初の線分が矢印の大きさの 2 倍より短いときは、
 * AutoCAD と同じく矢印を描かない (QCAD の作者の説明「矢印の大きさが最初の線分の半分より大きいと矢印は消える」、DXF・DWG の決まり)。
 * 0.4060 までは長さ 1.8 の線に長さ 36 の矢印 (模型空間の寸法スタイルを用紙空間で使った引出線) を描き、landscape_plan の右に黒い大きな三角が出て、
 * その三角まで図枠に入れたので用紙もずれた (【変更 0.11056】計算は cad_build.rs) */
export function leaderArrow(pts: Point2D[], size: number, block: string | null | undefined, props: EntityProperties): CadEntity[] {
  return entitiesOf(call(2, [size, pts.length, ...pts.flatMap(xy)], typeof block === 'string' ? block : null), pts, props, { block: block || '' });
}

/** 【追加 0.977】文字の斜体の角度 (度) を -180〜180 にする。左へ傾けた文字は 360° から引いた角度 (-15° は 345°) で書かれる */
export function obliqueDeg(d: number) {
  if (!Number.isFinite(d)) return d;
  const r = ((d % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}
/** 幾何公差 (TOLERANCE)。text の改行 (DXF の ^J、読んだ後は \n) が行、%%v が枠の区切り。height は文字の高さ (DIMTXT × DIMSCALE)、
 * gap は文字と枠のすき間 (DIMGAP × DIMSCALE)。ins が 1 行目の枠の左上、xdir が文の進む向き。GDT 書体の字は記号に、ほかの書式は外す
 * (【変更 0.11056】計算は cad_build.rs の tolerance) */
export function buildTolerance(text: string, ins: Point2D, xdir: Point2D, height: number, gap: number, props: EntityProperties): CadEntity[] {
  return entitiesOf(call(3, [ins.x, ins.y, xdir.x, xdir.y, height, gap], String(text || '')), [], props, { literal: true });
}

export interface MLeaderLine { pts: Point2D[]; arrow: boolean; }
export interface MLeaderSpec {
  leaders: MLeaderLine[];
  arrowSize: number;
  arrowBlock?: string | null;
  spline?: boolean;          // 線の種類 (170) の 2 = スプライン
  lineColor?: CadColor | null;
  text?: { ins: Point2D; height: number; content: string; width: number; attachment: number; rotation: number; color?: CadColor | null } | null;
  block?: { name: string; ins: Point2D; sx: number; sy: number; rot: number } | null;
  color?: CadColor | null;
}
/** マルチ引出線 (MULTILEADER)。leaders の各線は先の点から順に (最後の点が着地点・折れの先まで入れてよい)。arrow が true なら最初の点に矢印。
 * text の rotation は度、block の rot も度 */
export function buildMLeader(m: MLeaderSpec, props: EntityProperties): CadEntity[] {
  // 【変更 0.11112】線・スプラインの当てはめ・矢印・文字と挿入の既定の計算は cad_build.rs の mleader。ここは並びを渡し、物を作るだけ
  const lp = annotWithColor(props, m.lineColor || m.color || null);
  const t = m.text, b = m.block, hasT = !!t?.content, hasB = !!b?.name;
  const nums: number[] = [m.spline ? 1 : 0, m.arrowSize, hasT ? 1 : 0, hasT ? t!.ins.x : 0, hasT ? t!.ins.y : 0, hasT ? t!.height : 0, hasT ? t!.width : 0, hasT ? t!.attachment : 0, hasT ? t!.rotation : 0,
    hasB ? 1 : 0, hasB ? b!.sx : 0, hasB ? b!.sy : 0, hasB ? b!.rot : 0];
  const ls = m.leaders || [], pts: Point2D[] = [];
  nums.push(ls.length);
  for (const l of ls) {
    const ps = l.pts || [];
    nums.push(l.arrow ? 1 : 0, ps.length);
    for (const p of ps) { nums.push(p ? p.x : NaN, p ? p.y : NaN); pts.push(p); }
  }
  return entitiesOf(call(9, nums, typeof m.arrowBlock === 'string' ? m.arrowBlock : null), [t?.ins as Point2D, b?.ins as Point2D, ...pts], lp, {
    block: m.arrowBlock || '', text: t?.content, textProps: hasT ? annotWithColor(props, t!.color || m.color || null) : undefined,
    insName: b?.name, insProps: hasB ? annotWithColor(props, m.color || null) : undefined,
  });
}

/** 【追加 0.1214】MESH の線。辺があれば辺を、無ければ面の輪郭を描く (DXF は 0.971 から。DWG は 0.1214 から同じ組み立て)。
 * faces は「点の数, 番号…」の並び、edges は両端の番号を 2 つずつ (【変更 0.11056】計算は cad_build.rs の mesh) */
export function buildMesh(pts: Point2D[], faces: number[], edges: number[], p: EntityProperties): CadEntity[] | null {
  const out = entitiesOf(call(4, [pts.length, faces.length, edges.length, ...faces, ...edges], null), pts, p);
  return out.length ? out : null;
}

/** 【追加 0.1214】OLE の枠 (左上 a・右下 b) と名前。中身は描けないので枠と「[OLE] 名前」(DXF は 0.971 から) (【変更 0.11056】cad_build.rs) */
export function buildOleFrame(a: Point2D, b: Point2D, name: string, p: EntityProperties): CadEntity[] | null {
  const out = entitiesOf(call(5, [a.x, a.y, b.x, b.y], typeof name === 'string' ? name : null), [a, b], p);
  return out.length ? out : null;
}

/** 【追加 0.4144】形 (SHAPE) の印。形の絵は図面の外の形のファイル (.shx) にあるので描けない。挿入点から大きさ size の四角を、向き rotDeg で置く。
 * 「描けていない図形がここにある」ことを見せるだけの印 (読み取りの記録にも数を出す)。値が壊れていれば null (【変更 0.11056】cad_build.rs) */
export function buildShapeMark(ins: Point2D, size: number, rotDeg: number, p: EntityProperties): CadEntity[] | null {
  const out = entitiesOf(call(6, [ins.x, ins.y, size, rotDeg], null), [], p);
  return out.length ? out : null;
}

/** 【追加 0.1222】MTEXT の背景 (DXF の 90・45・63・421、DWG の背景の印・倍率・色)。0.971 の DXF の塗りを DWG と分け合う形にした。
 * 印: 1 = 背景の色で塗る、2 = 図面の背景の色 (3 = 1 と 2。ezdxf の canvas・AutoCAD の「図面の背景色を使用」)、16 = 文字の枠 (R2018)。
 * 2 が立っていれば背景の色で隠す (CadWipeout)、1 だけなら fill の色で塗る (fill が無ければ 7)。0.1221 までは DXF の 3 を色 7 で塗った。
 * 16 は枠を文字の色で引く (0.1221 までは引かなかった)。文字の範囲は、幅は 41 (無ければ字数から見積もる)、高さは行の数 × 行送り
 * (文字の高さの 5/3) で見積もる。塗りの枠は scale (既定 1.5) 倍に広げ、文字の枠は倍率 1 (仕様書の MTEXT の 45「1.5 = default」)。
 * 背景が無ければ null */
export function mtextBackground(mt: CadMtext, flags: number, scale: number, fill: CadColor | null, p: EntityProperties): CadEntity[] | null {
  if (!(flags & 19) || !(mt.h > 0)) return null;
  const lines = mt.plainText().split('\n');
  // 【変更 0.3434】行の数は折り返し (幅 41) を入れて数える (描く側と同じ組み版。字の幅は見積もり)
  const n = mt.refW > 0 ? Math.max(lines.length, layoutMtext(mt.paragraphs(), { h: mt.h, width: mt.refW, spacing: 1, hAlign: 1, measure: estimateMeasure }).lines) : lines.length;
  // 【変更 0.5221】いちばん長い行は 1 つずつ比べて取る。Math.max(...並び) は行が十数万を超えると RangeError になり、図面の読み込みが止まった
  let longest = 0;
  if (!(mt.refW > 0)) for (const l of lines) { let n = 0; for (const _ of l) n++; if (n > longest) longest = n; }
  const h = mt.h, W = mt.refW > 0 ? mt.refW : longest * h * 0.8;
  const H = h + (n - 1) * h * 5 / 3 * (mt.spacing || 1);
  const ap = mt.ap >= 1 && mt.ap <= 9 ? mt.ap : 1, col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3);
  const a = (mt.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = mt.pos;
  const box = (mg: number) => {
    const x0 = -col * W / 2 - mg, x1 = x0 + W + 2 * mg, y1 = row * H / 2 + mg, y0 = y1 - H - 2 * mg;
    const f = mt.back ? -1 : 1;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u, v0]) => { const v = v0 * f; return new Point2D(o.x + u * c - v * s, o.y + u * s + v * c); });
  };
  // 【追加 0.3434】段組みは段ごとの枠 (幅は段の幅、高さは段の高さ・図形の高さ)。固定の段の続き (colH) は図形の高さで塗る。字の無い続きの段は塗らない
  const cs = mt.cols;
  const boxes: Array<(mg: number) => Point2D[]> = [];
  if (!lines.join('').trim()) return null;
  if (cs && cs.type > 0 && cs.width > 0) {
    const cnt = Math.max(1, cs.count || cs.heights.length || 1);
    for (let i = 0; i < cnt; i++) {
      const ch = cs.heights.length ? cs.heights[Math.min(i, cs.heights.length - 1)] : (mt.defH || H);
      const x0c = i * (cs.width + cs.gutter);
      boxes.push(mg => [[x0c - mg, -ch - mg], [x0c + cs.width + mg, -ch - mg], [x0c + cs.width + mg, mg], [x0c - mg, mg]].map(([u, v]) => new Point2D(o.x + u * c - v * s, o.y + u * s + v * c)));
    }
  } else if (mt.colH && mt.colH > 0) {
    const ch = mt.colH;
    boxes.push(mg => [[-mg, -ch - mg], [W + mg, -ch - mg], [W + mg, mg], [-mg, mg]].map(([u, v]) => new Point2D(o.x + u * c - v * s, o.y + u * s + v * c)));
  } else boxes.push(box);
  const out: CadEntity[] = [];
  if (flags & 3) {
    const mg = Math.max(0, (scale > 0 ? scale : 1.5) - 1) * h;
    for (const bx of boxes) {
      const b = bx(mg);
      if (flags & 2) out.push(new CadWipeout(b, false, p));
      else {
        const hb = new CadHatch([b], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, EntityProperties.of(p.handle, p.layerName, fill || CadColor.byIndex(7), '', p.lineWeightMm));
        hb.opaque = true;   // 【追加 0.3435】背景は下を隠す (0.3434 までは 30% の薄さ)
        out.push(hb);
      }
    }
  }
  out.push(mt);
  if (flags & 16) {
    const V = CadPolyline.Vertex;
    for (const bx of boxes) out.push(new CadPolyline(bx(0).map(q => new V(q, 0)), true, p));
  }
  return out;
}

/** 【追加 0.1224】円弧に沿う文字 (ARCALIGNEDTEXT、Express Tools の ARCTEXT) の値 */
export interface ArcTextSpec {
  text: string; center: Point2D; radius: number; startDeg: number; endDeg: number;
  height: number; wf: number; charSp: number; offArc: number; offRight: number; offLeft: number;
  reverse: boolean; direction: number; align: number; position: number; style: string;
}

/** 円弧に沿う文字を 1 文字ずつの CadText にする。
 * 71 の向き: 1 = 外向き (文字の上が円の外、時計回りに読む)、2 = 内向き (上が中心、反時計回りに読む)。
 * 73 の位置: 1 = 凸の側 (円弧の外)、2 = 凹の側 (円弧の内)。72 の揃え: 1 = 円弧いっぱい、2 = 読み始めの端、3 = 読み終わりの端、4 = 中央。
 * 0 (値なし) は ODA の書き出しの代理図形 (向き 内向き・円弧の上・読み始めの端) に合わせる。字の幅は書体が分からないので見積もり
 * (【変更 0.11056】計算は cad_build.rs の arc_text) */
export function buildArcText(s: ArcTextSpec, props: EntityProperties): CadText[] {
  const d = [s.center.x, s.center.y, s.radius, s.startDeg, s.endDeg, s.height, s.wf, s.charSp, s.offArc, s.offRight, s.offLeft, s.reverse ? 1 : 0, s.direction, s.align, s.position];
  return entitiesOf(call(8, d, s.text), [], props, { style: s.style }) as CadText[];
}

/** 【追加 0.1225】下敷き (PDF・DWF・DGN の UNDERLAY) の枠と名前。中身は図面の外のファイルなので描けない。
 * clip は下敷きの座標の切り抜きの点 (2 点なら対角の長方形)。無ければ名前だけを挿入点に置く。0.971 の DXF の読み取りから移した (【変更 0.11056】cad_build.rs) */
export function buildUnderlay(type: string, ins: Point2D, sx: number, sy: number, rotDeg: number, clip: Point2D[], file: string, p: EntityProperties): CadEntity[] {
  const f = file ? String(file) : null;
  return entitiesOf(call(7, [ins.x, ins.y, sx, sy, rotDeg, clip.length, ...clip.flatMap(xy), type.length, f === null ? -1 : f.length], type + (f ?? '')), [ins], p);
}
/** 【追加 0.3434】【変更 0.8205 DxfReader から移し、DWG の拡張データでも使う】MTEXT の段組み。R2007 以降は 75 (種類 0 無し・1 固定・2 動的)・76 (数)・78 (逆向き)・79 (高さを自動)・48 (段の幅)・
 * 49 (段の間)・50 (段の高さ) の並び (101 の後は埋め込みの物なので読まない)。R2000 は拡張データ ACAD の
 * ACAD_MTEXT_COLUMN_INFO_BEGIN の後の「1070 番号・値」の組。図形の高さ (46) も R2000 は ACAD_MTEXT_DEFINED_HEIGHT_BEGIN の後 */
/** 【変更 0.10855】段組みの読み (前半) と、MTEXT に付ける所 (後半 applyMtextColumns) に分けた。DXF の読みは rust/kernels の cad_annot.rs の
 *  mtext_cols (DxfReader.mtextOf)。ここの前半は DWG の拡張データ (dwg-base.ts) のためだけに残す (DWG の読みも Rust に移したら消す) */
export interface MtextColRead { seen: boolean; c: { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean }; defH: number; links: string[] }
export function mtextColumnsOf(codes: { code: number; value: string }[], mt: CadMtext, linkMap: Map<string, { width: number; defH: number }> | null | undefined, handle?: string, defH0 = NaN) {
  applyMtextColumns(readMtextColumns(codes, defH0), mt, linkMap, handle);
}
function readMtextColumns(codes: { code: number; value: string }[], defH0: number): MtextColRead {
  const c: { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean } = { type: 0, count: 0, width: 0, gutter: 0, heights: [], auto: false };
  let defH = defH0, seen = false;   // 【変更 0.8205】defH0: DWG の図形が持つ決めた高さ
  const put = (code: number, v: number) => {
    if (!Number.isFinite(v)) return;
    if (code === 75) { c.type = v; seen = true; }
    else if (code === 76) c.count = v;
    else if (code === 78) c.reversed = v !== 0;
    else if (code === 79) c.auto = v !== 0;
    else if (code === 48) c.width = v;
    else if (code === 49) c.gutter = v;
    else if (code === 50) c.heights.push(v);
    else if (code === 46) defH = v;
  };
  let after75 = false, hCount = false;
  for (let i = 0; i < codes.length; i++) {
    const gc = codes[i], code = gc.code;
    if (code === 101) {
      // R2018 からは段組みを埋め込みの物 (101 Embedded Object) に書く: 71 種類・72 段の数・44 段の幅・45 間・73 高さ自動・74 逆向き・
      //   41 段の高さ (自動のとき)・46 段ごとの高さ (ezdxf の load_columns_from_embedded_object と同じ)
      if (seen) break;
      for (let k = i + 1; k < codes.length && codes[k].code !== 1001; k++) {
        const v = parseFloat(codes[k].value), cc = codes[k].code;
        if (!Number.isFinite(v)) continue;
        if (cc === 71) { c.type = v; seen = true; }
        else if (cc === 72) c.count = v;
        else if (cc === 44) c.width = v;
        else if (cc === 45) c.gutter = v;
        else if (cc === 73) c.auto = v !== 0;
        else if (cc === 74) c.reversed = v !== 0;
        else if (cc === 46) c.heights.push(v);
        else if (cc === 41 && v > 0 && !(defH > 0)) defH = v;
      }
      break;
    }
    if (code === 1000 && /^ACAD_MTEXT_(COLUMN_INFO|DEFINED_HEIGHT)_BEGIN$/.test(gc.value.trim())) {
      for (let k = i + 1; k + 1 < codes.length && codes[k].code !== 1000 && codes[k].code !== 1001; k += 2) {
        if (codes[k].code !== 1070) break;
        const n = parseInt(codes[k].value);
        if (n === 50 && codes[k + 1].code === 1070) {   // 段の高さの数 (後ろに 1040 の高さが続く)
          k += 2;
          while (k < codes.length && codes[k].code === 1040) { put(50, parseFloat(codes[k].value)); k++; }
          k -= 2;
          continue;
        }
        put(n, parseFloat(codes[k + 1].value));
      }
      continue;
    }
    if (code === 46) defH = parseFloat(gc.value);
    if (code === 75) after75 = true;
    // 50 は最初が段の高さの数、その後ろが高さ (仕様書「this code is followed by a column count, and then the number of column heights」)
    if (after75 && code === 50 && !hCount) { hCount = true; continue; }
    if (after75 && (code === 75 || code === 76 || code === 78 || code === 79 || code === 48 || code === 49 || code === 50)) put(code, parseFloat(gc.value));
  }
  // R2000・R2007 の段組みは、続きの段を別の MTEXT (ACAD_MTEXT_COLUMNS の 1005) に分けて書くことがある。そのときは自分の字は
  //   1 段目だけなので段に分けず段の幅で折り、続きの MTEXT も段の幅で折る (41 には全体の幅が入っている)。分けるのは固定の段 (75 = 1)
  const links: string[] = [];
  for (let i = 0; i < codes.length; i++) {
    if (codes[i].code !== 1000 || codes[i].value.trim() !== 'ACAD_MTEXT_COLUMNS_BEGIN') continue;
    for (let k = i + 1; k < codes.length && codes[k].code !== 1000 && codes[k].code !== 1001; k++) if (codes[k].code === 1005) links.push(codes[k].value.trim().toUpperCase());
  }
  return { seen, c, defH, links };
}
/** 【追加 0.10855】読んだ段組みを MTEXT に付ける (続きの段の MTEXT へ段の幅を渡す linkMap も) */
export function applyMtextColumns(r: MtextColRead, mt: CadMtext, linkMap: Map<string, { width: number; defH: number }> | null | undefined, handle?: string) {
  const { seen, c, links } = r;
  let defH = r.defH;
  const own = linkMap?.get(String(handle ?? mt._props?.handle ?? '').toUpperCase());
  if (own) { mt.refW = own.width; if (own.defH > 0 && !(defH > 0)) defH = own.defH; if (defH > 0) mt.colH = defH; }
  if (links.length && seen && c.type === 1 && c.width > 0) {   // 動的な段 (2) は自分が全部の字を持つ (続きの MTEXT は空)
    mt.refW = c.width;
    for (const h of links) linkMap?.set(h, { width: c.width, defH: Number.isFinite(defH) ? defH : 0 });
    if (Number.isFinite(defH) && defH > 0) { mt.defH = defH; mt.colH = defH; }
    return;
  }
  if (seen && c.type > 0 && c.width > 0) {
    if (c.type === 2 && !(c.count > 0)) c.count = Math.max(1, c.heights.length);
    // 動的な段で高さを自動にしないときは、段ごとの高さ (50) を使う。固定の段は図形の高さ (46) で区切る
    if (c.type === 1) { c.auto = true; }
    mt.cols = c;
  }
  if (Number.isFinite(defH) && defH > 0) mt.defH = defH;
}
