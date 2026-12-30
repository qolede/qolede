// 【追加 0.11257】0.11256 までの cad-measure.ts の凍結 (吸い付く点・文字の枠・文字探し・長さと面積の書式を TypeScript で作っていた版)。
// rust/kernels/src/cad/common/measure.rs と wasm-kernels-11257 が比べる。
// =================================================================================================
// 【追加 0.1064】図面で測る・図面の中の文字を探す (他の電子納品ビューアにある機能_1011 の D1・D3、通しの実装計画の #43b)。
// 画面に触らない部分: 吸い付く点 (端点・中点・中心・頂点・点) と文字を、描くために組んだ図形 (部分図・ブロックを展開した後、
// 用紙に置いた後の座標) から集める。長さ・面積の計算と、実寸の文字にする書き方。
// 実寸: 図形ごとに「図面の 1 単位が実寸で何 mm か」(f) を持たせる。図面の単位 (DXF の $INSUNITS など) の mm に、
//   SXF の部分図の倍率 (用紙の mm ÷ 実寸の mm) の逆数を掛けたもの。DXF のブロックの倍率は図形そのものの大きさなので掛けない。
// =================================================================================================
import { CadArc, CadCircle, CadDimension, CadEllipse, CadHatch, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText } from '../../../src/cad-engine/common/model';
import { SplineEvaluator } from '../../../src/cad-engine/common/transform';
import { BoxGrid } from '../../../src/cad-engine/common/box-grid';
import type { CadEntity } from '../../../src/cad-engine/common/model';

export type SnapKind = 'end' | 'mid' | 'center' | 'vertex' | 'node' | 'cross' | 'quad' | 'ins' | 'base' | 'dim';   // quad・ins・base・dim: 【追加 0.1354】   // cross: 【追加 0.1351】交点 (cad-pick の nearestIntersection。集めておかず、押した所の近くで求める)
export interface SnapPt { x: number; y: number; k: SnapKind; f: number; }
export interface CadTextHit { text: string; x: number; y: number; h: number; rot: number; box: { x: number; y: number }[]; }   // box: 【追加 0.1371】文字の枠の四隅 (textFrame)
const MM2_PER_M2 = 1000 * 1000;   // 1 m² の mm²
const M2_PER_TSUBO = 400 / 121;   // 【追加 0.1233】1 坪の m² (1 間 = 20/11 m の 2 乗。計量法の換算)
export const SNAP_LABEL: Record<SnapKind, string> = { end: '端点', mid: '中点', center: '中心', vertex: '頂点', node: '点', cross: '交点', quad: '四分点', ins: '挿入点', base: '文字の基点', dim: '寸法の点' };

/** 吸い付く点を集める。f は図形ごとの実寸の倍率。max を超えたら止める (truncated) */
export function collectSnaps(groups: { ents: Iterable<CadEntity>; f: (e: CadEntity) => number; hidden?: (e: CadEntity) => boolean }[], max: number): { pts: SnapPt[]; truncated: boolean } {
  const pts: SnapPt[] = [];
  // 吸い付く点を足す (数でない座標は足さない)。k は点の種類、f は図形の番号
  const add = (x: number, y: number, k: SnapKind, f: number) => { if (Number.isFinite(x) && Number.isFinite(y)) pts.push({ x, y, k, f }); };
  for (const g of groups) {
    for (const e of g.ents) {
      if (pts.length >= max) return { pts, truncated: true };
      if (g.hidden && g.hidden(e)) continue;
      const f = g.f(e);
      if (e instanceof CadLine) {
        const a = e.start(), b = e.end();
        add(a.x, a.y, 'end', f); add(b.x, b.y, 'end', f); add((a.x + b.x) / 2, (a.y + b.y) / 2, 'mid', f);
      } else if (e instanceof CadPolyline) {
        const vs = e.vertices();
        vs.forEach((v, i) => {
          add(v.point.x, v.point.y, i === 0 || i === vs.length - 1 ? 'end' : 'vertex', f);
          const n = vs[i + 1] || (e.closed() ? vs[0] : null);
          if (n && !v.bulge) add((v.point.x + n.point.x) / 2, (v.point.y + n.point.y) / 2, 'mid', f);
        });
      } else if (e instanceof CadArc) {
        const c = e.center(), s = e.startPoint(), t = e.endPoint();
        add(c.x, c.y, 'center', f); add(s.x, s.y, 'end', f); add(t.x, t.y, 'end', f);
        // 【追加 0.1354】円弧の中点と、円弧にかかる四分点 (0°・90°・180°・270°)
        const r = e.radius(), a0 = e.startAngle();
        let sw = e.isCw ? a0 - e.endAngle() : e.endAngle() - a0;
        sw = ((sw % 360) + 360) % 360 || 360;
        const dir = e.isCw ? -1 : 1, am = (a0 + dir * sw / 2) * Math.PI / 180;
        add(c.x + r * Math.cos(am), c.y + r * Math.sin(am), 'mid', f);
        for (let q = 0; q < 360; q += 90) {
          const rel = ((dir * (q - a0)) % 360 + 360) % 360;
          if (rel > 1e-9 && rel < sw - 1e-9) add(c.x + r * Math.cos(q * Math.PI / 180), c.y + r * Math.sin(q * Math.PI / 180), 'quad', f);
        }
      } else if (e instanceof CadCircle) {
        const c = e.center(), r = e.radius();
        add(c.x, c.y, 'center', f);
        add(c.x + r, c.y, 'quad', f); add(c.x, c.y + r, 'quad', f); add(c.x - r, c.y, 'quad', f); add(c.x, c.y - r, 'quad', f);   // 【追加 0.1354】
      } else if (e instanceof CadPoint) {
        const p = e.position();
        add(p.x, p.y, 'node', f);
      } else if (e instanceof CadEllipse) {
        // 【追加 0.1354】楕円: 中心、軸の端 (範囲にかかるもの)、一部なら両端
        const c = e.center(), m = e.majorAxisEndpoint(), k = e.minorRatio();
        let s0 = e.startParam(), s1 = e.endParam();
        if (!(s1 > s0)) s1 += Math.PI * 2;
        const full = s1 - s0 >= Math.PI * 2 - 1e-9;
        const at = (t: number) => [c.x + m.x * Math.cos(t) - m.y * k * Math.sin(t), c.y + m.y * Math.cos(t) + m.x * k * Math.sin(t)];
        add(c.x, c.y, 'center', f);
        for (let q = 0; q < 4; q++) {
          const t = q * Math.PI / 2, rel = ((t - s0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          if (full || (rel > 1e-9 && rel < s1 - s0 - 1e-9)) { const [x, y] = at(t); add(x, y, 'quad', f); }
        }
        if (!full) { const [ax, ay] = at(s0), [bx, by] = at(s1); add(ax, ay, 'end', f); add(bx, by, 'end', f); }
      } else if (e instanceof CadSpline) {
        // 【追加 0.1354】スプライン: 両端と通過点
        let pts: { x: number; y: number }[] = [];
        try { pts = SplineEvaluator.evaluate(e); } catch { pts = []; }
        if (pts.length) { add(pts[0].x, pts[0].y, 'end', f); if (!e.isClosed()) add(pts[pts.length - 1].x, pts[pts.length - 1].y, 'end', f); }
        for (const p of e.fitPoints()) add(p.x, p.y, 'vertex', f);
      } else if (e instanceof CadSolid) {
        for (const p of [e.p1, e.p2, e.p3, e.p4]) add(p.x, p.y, 'vertex', f);   // 【追加 0.1354】SOLID・3DFACE の角
      } else if (e instanceof CadHatch) {
        for (const loop of e.boundaries()) for (const p of loop) add(p.x, p.y, 'vertex', f);   // 【追加 0.1354】ハッチングの境界の頂点
      } else if (e instanceof CadText || e instanceof CadMtext) {
        const b = e instanceof CadText ? e.effectivePosition() : e.pos;   // 【変更 0.1371】揃えの点のある文字 (SXF・DXF の中央揃えなど) は描く基点
        add(b.x, b.y, 'base', f);   // 【追加 0.1354】文字の基点
      } else if (e instanceof CadDimension) {
        for (const p of [e.fp1, e.fp2, e.defPt]) if (p) add(p.x, p.y, 'dim', f);   // 【追加 0.1354】寸法の測った点と寸法線の点
      }
    }
  }
  return { pts, truncated: false };
}

/** 【追加 0.1354】吸い付く点の格子の索引。0.1353 までは、マウスを動かすたびに集めた点 (40 万点まで) を全部調べていた */
export function snapGrid(pts: SnapPt[]): BoxGrid {
  const bb = new Float64Array(pts.length * 4);
  for (let i = 0; i < pts.length; i++) { const o = i * 4; bb[o] = bb[o + 2] = pts[i].x; bb[o + 1] = bb[o + 3] = pts[i].y; }
  return new BoxGrid(bb, pts.length);
}
/** 【追加 0.1354】図面の点 (x, y) から r (図面の単位) までの、いちばん近い吸い付く点 (格子の索引で引く) */
export function nearestSnapIn(pts: SnapPt[], grid: BoxGrid, x: number, y: number, r: number): SnapPt | null {
  let best: SnapPt | null = null, bd = r * r;
  grid.query(x - r, y - r, x + r, y + r, i => {
    const p = pts[i], dx = p.x - x, dy = p.y - y, d = dx * dx + dy * dy;
    if (d <= bd) { bd = d; best = p; }
  });
  return best;
}
/** 画面の点 (sx, sy) にいちばん近い吸い付く点 (画面で r 画素まで)。toScreen は図面の座標 → 画面 */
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

/** 文字を集める (MTEXT の書式は外す) */
export function collectTexts(groups: { ents: Iterable<CadEntity>; hidden?: (e: CadEntity) => boolean }[], max: number): CadTextHit[] {
  const out: CadTextHit[] = [];
  for (const g of groups) for (const e of g.ents) {
    if (out.length >= max) return out;
    if (g.hidden && g.hidden(e)) continue;
    if (e instanceof CadText || e instanceof CadMtext) {
      const raw = String(e.txt || '');   // 【変更 0.1564】as any を外した
      const text = e instanceof CadMtext ? plainMtext(raw) : raw;
      if (!text.trim()) continue;
      const box = textFrame(e);
      if (!box) continue;
      out.push({ text, x: e.pos.x, y: e.pos.y, h: Math.abs(e.h) || 1, rot: +e.rot || 0, box });
    }
  }
  return out;
}
/** 【追加 0.1371】半角として送る字 (描く側の MS ゴシックの半角。ASCII・半角カナなど) */
const halfWidth = (ch: string) => { const c = ch.codePointAt(0) ?? 0; return c < 0x1100 || (c >= 0xff61 && c <= 0xff9f); };
/** 【追加 0.1371】文字の枠の四隅 (図面の座標、左下・右下・右上・左上の順)。描く側 (app の cad-renderer) と同じ基点・揃え・縦書き・
 *  字数での幅 (全角 = 高さ、半角 = 高さの半分、幅の倍率) で見積もる。0.1370 までは基点から右上へ「字数 × 高さ × 0.9」の枠で、
 *  揃えの点を持つ文字 (SXF の中央・右揃え、DXF の中央揃え、DynaCAD の材料名など) と縦書きでは、枠が字からずれていた。
 *  図面で「調べる」の当たり、文字を探したときの枠と寄せる先に使う */
export function textFrame(e: CadText | CadMtext): { x: number; y: number }[] | null {
  const h = Math.abs(e.h) || 0;
  if (!(h > 0) || !e.pos) return null;
  const isM = e instanceof CadMtext;
  const lines = (isM ? (e as CadMtext).plainText() : String(e.txt || '')).split('\n');
  const units = (s: string) => { let u = 0; for (const ch of Array.from(s.slice(0, 400))) u += halfWidth(ch) ? 0.5 : 1; return u; };
  const maxU = Math.max(0.5, ...lines.map(units));
  let p: { x: number; y: number } = e.pos, rot = +e.rot || 0, u0 = 0, u1 = 0, v0 = 0, v1 = 0;
  if (isM) {
    const m = e as CadMtext, ap = m.ap || 1, hAp = ap % 3 === 0 ? 3 : ap % 3, vAp = Math.floor((ap - 1) / 3);
    const w = maxU * h, tot = h * (m.lineSpacing() || 1.2) * lines.length;
    u0 = hAp === 2 ? -w / 2 : hAp === 3 ? -w : 0; u1 = u0 + w;
    v1 = vAp === 0 ? 0 : vAp === 1 ? tot / 2 : tot; v0 = v1 - tot;
  } else {
    const t = e as CadText, ha = t.ha || 0, va = ha === 4 ? 2 : (t.va || 0), wf = t.wf > 0 && Number.isFinite(t.wf) ? t.wf : 1;
    const fit = Number.isFinite(t.fitW) && t.fitW > 0 ? Math.abs(t.fitW) : 0;
    if ((ha === 3 || ha === 5) && t.alignPt && !t.isVert) {
      // 両端揃え・フィット: 点 10 から点 11 まで
      const dx = t.alignPt.x - t.pos.x, dy = t.alignPt.y - t.pos.y, L = Math.hypot(dx, dy);
      if (L > 0) { rot = Math.atan2(dy, dx) * 180 / Math.PI; u1 = L; v0 = -0.2 * h; v1 = h; }
    }
    if (!u1) {
      p = t.effectivePosition();
      if (t.isVert && lines.length <= 1) {
        const T = fit || units(lines[0] || '') * h;
        u0 = ha === 0 ? 0 : ha === 2 ? -h : -h / 2; u1 = u0 + h;
        v0 = va === 3 ? -T : va === 2 ? -T / 2 : 0; v1 = v0 + T;
      } else {
        const w = (fit && lines.length <= 1 ? fit : maxU * h) * wf;
        u0 = ha === 1 || ha === 4 ? -w / 2 : ha === 2 ? -w : 0; u1 = u0 + w;
        if (lines.length <= 1) { v0 = va === 1 ? 0 : va === 2 ? -h / 2 : va === 3 ? -h : -0.2 * h; v1 = v0 + (va === 0 ? 1.2 * h : h); }
        else {
          const lh = h * 1.2, tot = lh * (lines.length - 1), first = va === 1 ? tot : va === 2 ? tot / 2 : 0;   // 1 行目の字の下の線 (上へ正)
          v1 = first + h; v0 = first - tot - 0.2 * h;
        }
      }
    }
  }
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ x: p.x + u * c - v * s, y: p.y + u * s + v * c }));
}
/** MTEXT の書式 (\P・\f…;・{} など) を外した文字 */
export function plainMtext(s: string): string {
  return String(s).replace(/\\[Pp]/g, ' ').replace(/\\[A-Za-z][^;\\{}]*;/g, '').replace(/\\[~]/g, ' ').replace(/\\(.)/g, '$1').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
const norm = (s: string) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
/** 探す文字に当たる文字 (全角・半角、大文字・小文字、空白の違いは見ない)。並びは上から下、左から右 */
export function findTexts(texts: CadTextHit[], q: string): CadTextHit[] {
  const k = norm(q);
  if (!k) return [];
  return texts.filter(t => norm(t.text).includes(k)).sort((a, b) => (b.y - a.y) || (a.x - b.x));
}

/** 折れ線の長さ (図面の単位のまま) */
export function polyLength(p: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  return s;
}
/** 多角形の面積 (閉じた形として。図面の単位の 2 乗) */
export function polyArea(p: { x: number; y: number }[]): number {
  if (p.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}
/** 実寸の長さ (mm) を読みやすく: 1 m 以上は m (小数 3 桁)、それ未満は mm (小数 1 桁) */
export function fmtLen(mm: number): string {
  if (!Number.isFinite(mm)) return '—';
  return Math.abs(mm) >= 1000 ? (mm / 1000).toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' m'
    : mm.toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' mm';
}
/** 実寸の面積 (mm²) を読みやすく: 0.01 m² 以上は m² (小数 3 桁)、それ未満は mm² */
// 【変更 0.1233】m² のときは坪を添える (「12.340 m² (3.73 坪)」。1 坪 = 400/121 m²。作者の決定 2026-12-06、jww-cad-specs-jp の換算と同じ)
export function fmtArea(mm2: number): string {
  if (!Number.isFinite(mm2)) return '—';
  if (mm2 < MM2_PER_M2 / 100) return mm2.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' mm²';
  const m2 = mm2 / MM2_PER_M2;
  return m2.toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' m² ('
    + (m2 / M2_PER_TSUBO).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 坪)';
}
/** 縮尺の倍率 f (実寸 mm / 図面の 1 単位) を「1:200」の形に (単位が mm で倍率が整数のときだけ。ほかは空) */
export function scaleLabel(f: number, mmPerUnit: number): string {
  const n = f / (mmPerUnit || 1);
  if (!(n > 0) || !Number.isFinite(n)) return '';
  if (Math.abs(n - 1) < 1e-6) return '1:1';
  const r = Math.round(n);
  return Math.abs(n - r) < 1e-6 * n ? '1:' + r : '1:' + Number(n.toPrecision(4));
}

/** 【追加 0.1353】向きのついた長さ (正は「+」を付ける。dxf-viewer の ΔX・ΔY に倣う) */
export function fmtSigned(mm: number): string {
  if (!Number.isFinite(mm)) return '—';
  return (mm > 0 ? '+' : mm < 0 ? '−' : '') + fmtLen(Math.abs(mm));
}
/** 【追加 0.1353】X 軸から反時計回りの角度 (度、0〜360 未満、小数 3 桁まで) */
export function fmtAngle(dx: number, dy: number): string {
  if (!(dx || dy)) return '—';
  let a = Math.atan2(dy, dx) * 180 / Math.PI;
  if (a < 0) a += 360;
  a = Math.round(a * 1000) / 1000;
  if (a >= 360) a = 0;
  return a.toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + '°';
}
