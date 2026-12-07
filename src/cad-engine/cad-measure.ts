// =================================================================================================
// 【追加 0.1064】図面で測る・図面の中の文字を探す (他の電子納品ビューアにある機能_1011 の D1・D3、通しの実装計画の #43b)。
// 画面に触らない部分: 吸い付く点 (端点・中点・中心・頂点・点) と文字を、描くために組んだ図形 (部分図・ブロックを展開した後、
// 用紙に置いた後の座標) から集める。長さ・面積の計算と、実寸の文字にする書き方。
// 実寸: 図形ごとに「図面の 1 単位が実寸で何 mm か」(f) を持たせる。図面の単位 (DXF の $INSUNITS など) の mm に、
//   SXF の部分図の倍率 (用紙の mm ÷ 実寸の mm) の逆数を掛けたもの。DXF のブロックの倍率は図形そのものの大きさなので掛けない。
// =================================================================================================
import { CadArc, CadCircle, CadLine, CadMtext, CadPoint, CadPolyline, CadText } from './model';
import type { CadEntity } from './model';

export type SnapKind = 'end' | 'mid' | 'center' | 'vertex' | 'node' | 'cross';   // cross: 【追加 0.1351】交点 (cad-pick の nearestIntersection。集めておかず、押した所の近くで求める)
export interface SnapPt { x: number; y: number; k: SnapKind; f: number; }
export interface CadTextHit { text: string; x: number; y: number; h: number; rot: number; }
const MM2_PER_M2 = 1000 * 1000;   // 1 m² の mm²
const M2_PER_TSUBO = 400 / 121;   // 【追加 0.1233】1 坪の m² (1 間 = 20/11 m の 2 乗。計量法の換算)
export const SNAP_LABEL: Record<SnapKind, string> = { end: '端点', mid: '中点', center: '中心', vertex: '頂点', node: '点', cross: '交点' };

/** 吸い付く点を集める。f は図形ごとの実寸の倍率。max を超えたら止める (truncated) */
export function collectSnaps(groups: { ents: Iterable<CadEntity>; f: (e: CadEntity) => number; hidden?: (e: CadEntity) => boolean }[], max: number): { pts: SnapPt[]; truncated: boolean } {
  const pts: SnapPt[] = [];
  const add = (x: number, y: number, k: SnapKind, f: number) => { if (isFinite(x) && isFinite(y)) pts.push({ x, y, k, f }); };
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
      } else if (e instanceof CadCircle) {
        const c = e.center();
        add(c.x, c.y, 'center', f);
      } else if (e instanceof CadPoint) {
        const p = e.position();
        add(p.x, p.y, 'node', f);
      }
    }
  }
  return { pts, truncated: false };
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
      const raw = String((e as any).txt || '');
      const text = e instanceof CadMtext ? plainMtext(raw) : raw;
      if (!text.trim()) continue;
      out.push({ text, x: e.pos.x, y: e.pos.y, h: Math.abs(e.h) || 1, rot: +e.rot || 0 });
    }
  }
  return out;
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
  if (!isFinite(mm)) return '—';
  return Math.abs(mm) >= 1000 ? (mm / 1000).toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' m'
    : mm.toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' mm';
}
/** 実寸の面積 (mm²) を読みやすく: 0.01 m² 以上は m² (小数 3 桁)、それ未満は mm² */
// 【変更 0.1233】m² のときは坪を添える (「12.340 m² (3.73 坪)」。1 坪 = 400/121 m²。作者の決定 2026-12-06、jww-cad-specs-jp の換算と同じ)
export function fmtArea(mm2: number): string {
  if (!isFinite(mm2)) return '—';
  if (mm2 < MM2_PER_M2 / 100) return mm2.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' mm²';
  const m2 = mm2 / MM2_PER_M2;
  return m2.toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' m² ('
    + (m2 / M2_PER_TSUBO).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 坪)';
}
/** 縮尺の倍率 f (実寸 mm / 図面の 1 単位) を「1:200」の形に (単位が mm で倍率が整数のときだけ。ほかは空) */
export function scaleLabel(f: number, mmPerUnit: number): string {
  const n = f / (mmPerUnit || 1);
  if (!(n > 0) || !isFinite(n)) return '';
  if (Math.abs(n - 1) < 1e-6) return '1:1';
  const r = Math.round(n);
  return Math.abs(n - r) < 1e-6 * n ? '1:' + r : '1:' + Number(n.toPrecision(4));
}

/** 【追加 0.1353】向きのついた長さ (正は「+」を付ける。dxf-viewer の ΔX・ΔY に倣う) */
export function fmtSigned(mm: number): string {
  if (!isFinite(mm)) return '—';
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
