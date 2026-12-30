// =================================================================================================
// 【追加 0.1064】図面で測る・図面の中の文字を探す (他の電子納品ビューアにある機能_1011 の D1・D3、通しの実装計画の #43b)。
// 画面に触らない部分: 吸い付く点 (端点・中点・中心・頂点・点) と文字を、描くために組んだ図形 (部分図・ブロックを展開した後、
// 用紙に置いた後の座標) から集める。長さ・面積の計算と、実寸の文字にする書き方。
// 実寸: 図形ごとに「図面の 1 単位が実寸で何 mm か」(f) を持たせる。図面の単位 (DXF の $INSUNITS など) の mm に、
//   SXF の部分図の倍率 (用紙の mm ÷ 実寸の mm) の逆数を掛けたもの。DXF のブロックの倍率は図形そのものの大きさなので掛けない。
// =================================================================================================
import { CadArc, CadCircle, CadDimension, CadEllipse, CadHatch, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText } from './model';
import { SplineEvaluator } from './transform';
import { BoxGrid } from './box-grid';
import type { CadEntity } from './model';
import { takeF64, takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.11257】

export type SnapKind = 'end' | 'mid' | 'center' | 'vertex' | 'node' | 'cross' | 'quad' | 'ins' | 'base' | 'dim';   // quad・ins・base・dim: 【追加 0.1354】   // cross: 【追加 0.1351】交点 (cad-pick の nearestIntersection。集めておかず、押した所の近くで求める)
export interface SnapPt { x: number; y: number; k: SnapKind; f: number; }   // 吸い付く点 1 つ (k は種類)
export interface CadTextHit { text: string; x: number; y: number; h: number; rot: number; box: { x: number; y: number }[]; }   // box: 【追加 0.1371】文字の枠の四隅 (textFrame)
export const SNAP_LABEL: Record<SnapKind, string> = { end: '端点', mid: '中点', center: '中心', vertex: '頂点', node: '点', cross: '交点', quad: '四分点', ins: '挿入点', base: '文字の基点', dim: '寸法の点' };

const SNAP_KINDS: SnapKind[] = ['end', 'mid', 'center', 'vertex', 'node', 'cross', 'quad', 'ins', 'base', 'dim'];
/* 吸い付く点を集める。f は図形ごとの実寸の倍率。max を超えたら止める (truncated)。
 *  【変更 0.11257】図形から数を取り出すところだけ TypeScript。点の組み立て (中点・四分点・楕円の軸の端など) は rust/kernels/src/cad/common/measure.rs の cad_snaps。
 *  数の並び: 図形ごとに [種類, f, …]。種類は 0 = 数えるだけ・1 線・2 折れ線・3 円弧・4 円・5 点・6 楕円・7 スプライン・8 SOLID・9 ハッチング・10 文字・11 寸法 */
export function collectSnaps(groups: { ents: Iterable<CadEntity>; f: (e: CadEntity) => number; hidden?: (e: CadEntity) => boolean }[], max: number): { pts: SnapPt[]; truncated: boolean } {
  const r: number[] = [];
  for (const g of groups) {
    for (const e of g.ents) {
      if (g.hidden && g.hidden(e)) { r.push(0, 0); continue; }
      const f = g.f(e);
      if (e instanceof CadLine) {
        const a = e.start(), b = e.end();
        r.push(1, f, a.x, a.y, b.x, b.y);
      } else if (e instanceof CadPolyline) {
        const vs = e.vertices();
        r.push(2, f, e.closed() ? 1 : 0, vs.length);
        for (const v of vs) r.push(v.point.x, v.point.y, v.bulge ? 1 : 0);
      } else if (e instanceof CadArc) {
        const c = e.center(), s = e.startPoint(), t = e.endPoint();
        r.push(3, f, c.x, c.y, s.x, s.y, t.x, t.y, e.radius(), e.startAngle(), e.endAngle(), e.isCw ? 1 : 0);
      } else if (e instanceof CadCircle) {
        const c = e.center();
        r.push(4, f, c.x, c.y, e.radius());
      } else if (e instanceof CadPoint) {
        const p = e.position();
        r.push(5, f, p.x, p.y);
      } else if (e instanceof CadEllipse) {
        const c = e.center(), m = e.majorAxisEndpoint();
        r.push(6, f, c.x, c.y, m.x, m.y, e.minorRatio(), e.startParam(), e.endParam());
      } else if (e instanceof CadSpline) {
        let ev: { x: number; y: number }[] = [];
        try { ev = SplineEvaluator.evaluate(e); } catch { ev = []; }
        r.push(7, f, e.isClosed() ? 1 : 0, ev.length);
        for (const p of ev) r.push(p.x, p.y);
        const fit = e.fitPoints();
        r.push(fit.length);
        for (const p of fit) r.push(p.x, p.y);
      } else if (e instanceof CadSolid) {
        r.push(8, f);
        for (const p of [e.p1, e.p2, e.p3, e.p4]) r.push(p.x, p.y);
      } else if (e instanceof CadHatch) {
        const pts: number[] = [];
        for (const loop of e.boundaries()) for (const p of loop) pts.push(p.x, p.y);
        r.push(9, f, pts.length / 2);
        for (const v of pts) r.push(v);
      } else if (e instanceof CadText || e instanceof CadMtext) {
        const b = e instanceof CadText ? e.effectivePosition() : e.pos;   // 【変更 0.1371】揃えの点のある文字 (SXF・DXF の中央揃えなど) は描く基点
        r.push(10, f, b.x, b.y);
      } else if (e instanceof CadDimension) {
        const q = [e.fp1, e.fp2, e.defPt];
        r.push(11, f, q[0] ? 1 : 0, q[1] ? 1 : 0, q[2] ? 1 : 0);
        for (const p of q) r.push(p ? p.x : 0, p ? p.y : 0);
      } else r.push(0, 0);
    }
  }
  const a = withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(r).buffer)); k.cad_snaps(q.ptr, r.length, max); return takeF64(k); });
  const pts: SnapPt[] = [];
  for (let i = 1; i + 3 < a.length; i += 4) pts.push({ x: a[i], y: a[i + 1], k: SNAP_KINDS[a[i + 2]], f: a[i + 3] });
  return { pts, truncated: a[0] === 1 };
}

/* 【追加 0.1354】吸い付く点の格子の索引。0.1353 までは、マウスを動かすたびに集めた点 (40 万点まで) を全部調べていた */
export function snapGrid(pts: SnapPt[]): BoxGrid {
  const bb = new Float64Array(pts.length * 4);
  for (let i = 0; i < pts.length; i++) { const o = i * 4; bb[o] = bb[o + 2] = pts[i].x; bb[o + 1] = bb[o + 3] = pts[i].y; }
  return new BoxGrid(bb, pts.length);
}
/* 【追加 0.1354】図面の点 (x, y) から r (図面の単位) までの、いちばん近い吸い付く点 (格子の索引で引く) */
export function nearestSnapIn(pts: SnapPt[], grid: BoxGrid, x: number, y: number, r: number): SnapPt | null {
  let best: SnapPt | null = null, bd = r * r;
  grid.query(x - r, y - r, x + r, y + r, i => {
    const p = pts[i], dx = p.x - x, dy = p.y - y, d = dx * dx + dy * dy;
    if (d <= bd) { bd = d; best = p; }
  });
  return best;
}
/* 画面の点 (sx, sy) にいちばん近い吸い付く点 (画面で r 画素まで)。toScreen は図面の座標 → 画面 */
export function nearestSnap(pts: SnapPt[], sx: number, sy: number, r: number, toScreen: (x: number, y: number, out: number[]) => number[]): SnapPt | null {
  let best: SnapPt | null = null, bd = r * r;
  const o = [0, 0];
  for (const p of pts) {
    toScreen(p.x, p.y, o);
    const dx = o[0] - sx, dy = o[1] - sy, d = dx * dx + dy * dy;
    if (d <= bd) { bd = d; best = p; }
  }
  return best;
}

/* 文字 1 つの数の並び (20 個。rust/kernels/src/cad/common/measure.rs の frame の並び) と、枠に使う文字 */
function textRec(e: CadText | CadMtext): { a: number[]; plain: string } {
  const isM = e instanceof CadMtext;
  const t = e as CadText, m = e as CadMtext;
  const a = [isM ? 1 : 0, Math.abs(e.h) || 0, e.pos ? 1 : 0, e.pos?.x, e.pos?.y, +e.rot || 0, isM ? m.ap : 0, isM ? m.lineSpacing() : 0,
    isM ? 0 : t.ha, isM ? 0 : t.va, isM ? 0 : t.wf, isM ? 0 : t.fitW, !isM && t.isVert ? 1 : 0, !isM && t.alignPt ? 1 : 0, !isM && t.alignPt ? t.alignPt.x : 0, !isM && t.alignPt ? t.alignPt.y : 0,
    0, 0, 0, 0].map(Number);
  if (!isM && e.pos) { const p = t.effectivePosition(); a[16] = p.x; a[17] = p.y; }
  return { a, plain: isM ? m.plainText() : String(e.txt || '') };
}
const noNul = (t: string) => t.includes('\0') ? t.replaceAll('\0', ' ') : t;   // \0 を空白にする (\0 でつないで部品に渡すため)
/* 文字を集める (MTEXT の書式は外す)。【変更 0.11257】枠と文字の整形は rust/kernels/src/cad/common/measure.rs の cad_texts */
export function collectTexts(groups: { ents: Iterable<CadEntity>; hidden?: (e: CadEntity) => boolean }[], max: number): CadTextHit[] {
  const ents: (CadText | CadMtext)[] = [], nums: number[] = [], strs: string[] = [];
  for (const g of groups) for (const e of g.ents) {
    if (g.hidden && g.hidden(e)) continue;
    if (e instanceof CadText || e instanceof CadMtext) {
      const { a, plain } = textRec(e);
      // 【変更 0.12242】文字の中の \0 は空白にして渡す (\0 でつないで部品に渡すので、\0 のある文字が 1 つあると後ろの文字が全部 1 つずつずれ、
      //   探しても当たらなかった)
      ents.push(e); nums.push(...a); strs.push(noNul(String(e.txt || '')), noNul(plain));   // 【変更 0.1564】as any を外した
    }
  }
  const enc = new TextEncoder().encode(strs.join('\0'));
  const { a, texts } = withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(nums).buffer)), s = put(enc); k.cad_texts(q.ptr, nums.length, s.ptr, enc.length, max); return { a: takeF64(k), texts: new TextDecoder().decode(takeResult(k)).split('\0') }; });
  const out: CadTextHit[] = [];
  for (let i = 0, j = 1; i < a[0]; i++, j += 9) {
    const e = ents[a[j]];
    out.push({ text: texts[i], x: e.pos.x, y: e.pos.y, h: Math.abs(e.h) || 1, rot: +e.rot || 0, box: [0, 1, 2, 3].map(q => ({ x: a[j + 1 + q * 2], y: a[j + 2 + q * 2] })) });
  }
  return out;
}
/* 【追加 0.1371】文字の枠の四隅 (図面の座標、左下・右下・右上・左上の順)。描く側 (app の cad-renderer) と同じ基点・揃え・縦書き・
 *  字数での幅 (全角 = 高さ、半角 = 高さの半分、幅の倍率) で見積もる。【変更 0.11257】組み立ては rust/kernels/src/cad/common/measure.rs の cad_text_frame。
 *  図面で「調べる」の当たり、文字を探したときの枠と寄せる先に使う */
export function textFrame(e: CadText | CadMtext): { x: number; y: number }[] | null {
  const { a, plain } = textRec(e);
  const r = withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(a).buffer)), s = put(new TextEncoder().encode(plain)); k.cad_text_frame(q.ptr, s.ptr, s.len); return takeF64(k); });
  return r[0] ? [0, 1, 2, 3].map(i => ({ x: r[1 + i * 2], y: r[2 + i * 2] })) : null;
}
/* 【追加 0.12243】文字の枠をまとめて求める (textFrame を 1 つずつ呼ぶのと同じ値)。文字 10 万個の図面で「測る・探す」を開くとき、
 *  文字ごとに部品を呼ぶ手間 (約 0.5 秒) が無くなる。区切って渡し、置き場を大きくしすぎない */
export function textFrames(ents: (CadText | CadMtext)[]): ({ x: number; y: number }[] | null)[] {
  const out: ({ x: number; y: number }[] | null)[] = [];
  for (let at = 0; at < ents.length; at += TEXT_FRAMES_CHUNK) {
    const part = ents.slice(at, at + TEXT_FRAMES_CHUNK), nums = new Float64Array(part.length * 20), strs: string[] = [];
    part.forEach((e, i) => { const { a, plain } = textRec(e); nums.set(a, i * 20); strs.push(noNul(plain)); });
    const enc = new TextEncoder().encode(strs.join('\0'));
    const r = withKernels((k, put) => { const q = put(new Uint8Array(nums.buffer)), s = put(enc); k.cad_text_frames(q.ptr, nums.length, s.ptr, enc.length); return takeF64(k); });
    for (let i = 0; i < part.length; i++) { const j = i * 9; out.push(r[j] ? [0, 1, 2, 3].map(q => ({ x: r[j + 1 + q * 2], y: r[j + 2 + q * 2] })) : null); }
  }
  return out;
}
const TEXT_FRAMES_CHUNK = 20000;
/* MTEXT の書式 (\P・\f…;・{} など) を外した文字 */
export function plainMtext(s: string): string {
  return withKernels((k, put) => { const q = put(new TextEncoder().encode(String(s))); k.cad_plain_mtext(q.ptr, q.len); return new TextDecoder().decode(takeResult(k)); });
}
/* 探す文字に当たる文字 (全角・半角、大文字・小文字、空白の違いは見ない)。並びは上から下、左から右 */
export function findTexts(texts: CadTextHit[], q: string): CadTextHit[] {
  const enc = new TextEncoder().encode(texts.map(t => t.text).join('\0')), qe = new TextEncoder().encode(String(q || ''));
  const idx = withKernels((k, put) => {
    const a = put(enc), y = put(new Uint8Array(Float64Array.from(texts, t => t.y).buffer)), x = put(new Uint8Array(Float64Array.from(texts, t => t.x).buffer)), s = put(qe);
    k.cad_find_texts(a.ptr, enc.length, y.ptr, x.ptr, texts.length, s.ptr, qe.length); return takeF64(k);
  });
  return Array.from(idx, i => texts[i]);
}

/* 折れ線の長さ (図面の単位のまま)。【変更 0.11257】cad_poly */
function polyBoth(p: { x: number; y: number }[]): Float64Array {
  return withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(p.flatMap(v => [v.x, v.y])).buffer)); k.cad_poly(q.ptr, p.length); return takeF64(k); });
}
export function polyLength(p: { x: number; y: number }[]): number { return polyBoth(p)[0]; }   // 折れ線の長さ
/* 多角形の面積 (閉じた形として。図面の単位の 2 乗) */
export function polyArea(p: { x: number; y: number }[]): number { return p.length < 3 ? 0 : polyBoth(p)[1]; }
const fmtK = (kind: number, a: number, b = 0): string => withKernels((k) => { k.cad_fmt(kind, a, b); return new TextDecoder().decode(takeResult(k)); });   // 測った値の字を部品で作る
/* 実寸の長さ (mm) を読みやすく: 1 m 以上は m (小数 3 桁)、それ未満は mm (小数 1 桁) */
export function fmtLen(mm: number): string { return fmtK(0, mm); }
/* 実寸の面積 (mm²) を読みやすく: 0.01 m² 以上は m² (小数 3 桁)、それ未満は mm²。【変更 0.1233】m² のときは坪を添える (「12.340 m² (3.73 坪)」。1 坪 = 400/121 m²) */
export function fmtArea(mm2: number): string { return fmtK(1, mm2); }
/* 縮尺の倍率 f (実寸 mm / 図面の 1 単位) を「1:200」の形に (単位が mm で倍率が整数のときだけ。ほかは空) */
export function scaleLabel(f: number, mmPerUnit: number): string { return fmtK(4, f, mmPerUnit); }

/* 【追加 0.1353】向きのついた長さ (正は「+」を付ける。dxf-viewer の ΔX・ΔY に倣う) */
export function fmtSigned(mm: number): string { return fmtK(2, mm); }
/* 【追加 0.1353】X 軸から反時計回りの角度 (度、0〜360 未満、小数 3 桁まで) */
export function fmtAngle(dx: number, dy: number): string { return fmtK(3, dx, dy); }
