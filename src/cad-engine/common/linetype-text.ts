// =================================================================================================
// 線種の模様 (DXF の LTYPE、ODA の仕様書の LTYPE) の扱い。
//   ・破線の長さは符号で線 (正・0 の点) と空き (負) を表す。同じ符号が続くこと (字や図形を置くために空きを分けた線種) があるので、
//     canvas の「線・空き・線・空き…」の並びに直す。
//   ・線の中の字 (DXF の 74 の 2) は、その要素の終わりの位置に、44・45 のずれ、46 の尺度、50 の向きで置く。
// =================================================================================================
import { CadArc, CadCircle, CadEllipse, CadEntity, CadLine, CadPolyline, CadSpline, CadText, EntityProperties, Point2D } from './model';
import { SplineEvaluator } from './transform';

export interface LineTypeText { at: number; text: string; height: number; rot: number; mode: number; x: number; y: number; style: string; shape?: boolean }
/* mode: 0 = 線の向きから、1 = 図面の座標の向き、2 = 線の向きから (逆さになるときは回して読めるようにする) */
export interface LineTypeTexts { period: number; items: LineTypeText[] }

const PER_ENTITY = 500, PER_DRAW = 20000;

/* 破線の長さを線・空きが交互の並びに直す。shift = 線の始まりから、元の模様の先頭が現れるまでの長さ */
export function normalizeDashes(src: number[]): { dashes: number[]; shift: number } {
  const out: number[] = [];
  let lastGap: boolean | null = null;
  for (const v of src) {
    const gap = v < 0;
    if (gap === lastGap) out[out.length - 1] += v;
    else { out.push(v); lastGap = gap; }
  }
  if (!out.some(v => v < 0)) return { dashes: [], shift: 0 };   // 空きが無ければ実線
  let shift = 0;
  if (out[0] < 0) out.unshift(0);
  if (out.length % 2 === 1) { const last = out.pop()!; out[0] += last; shift = Math.abs(last); }
  return { dashes: out, shift };
}

/* 元の模様から、描くための破線の長さと、字の位置の表を作る。scale は $LTSCALE */
export function lineTypeOf(src: number[], texts: LineTypeText[], scale: number): { dashes: number[]; texts: LineTypeTexts | null } {
  let { dashes, shift } = normalizeDashes(src);
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const period = src.reduce((s, v) => s + Math.abs(v), 0) * k;
  // 図形 (74 の 4、形の定義の .shx は図面の外) が線の形を作る線種は、図形を描けないので、線の部分がほとんど無ければ実線にする
  if (texts.some(t => t.shape) && src.reduce((s, v) => s + Math.max(0, v), 0) * k < period * 0.1) dashes = [];
  const items = texts.filter(t => t.text && t.height > 0).map(t => ({ ...t, at: (t.at + shift) * k, height: t.height * k, x: t.x * k, y: t.y * k }));
  return { dashes: dashes.map(v => v * k), texts: items.length && period > 0 ? { period, items } : null };
}

/* DWG の LTYPE の字の記録 (dwg_tbl の 57 の答えの破線の後ろ) を読む。字は文字の領域の位置 (バイト) から 0 まで。
 * wide = R2007 からの 2 バイトの字、decode = R2004 までの文字コードの読み。高さは尺度 (文字様式の固定の高さは読んでいない) */
export function dwgLineTexts(dashes: number[], rest: ArrayLike<number>, wide: boolean, decode: (b: Uint8Array) => string): LineTypeText[] {
  if (!rest.length) return [];
  const n = rest[0], areaAt = 1 + 7 * n, size = rest[areaAt] | 0;
  const area = Uint8Array.from({ length: size }, (_, i) => rest[areaAt + 1 + i]);
  const out: LineTypeText[] = [];
  let at = 0;
  const ends = dashes.map(v => (at += Math.abs(v)));
  for (let i = 0; i < n; i++) {
    const [k, flags, scale, rot, x, y, off] = Array.from({ length: 7 }, (_, j) => rest[1 + 7 * i + j]);
    let e = off;
    while (e < size && (wide ? area[e] | area[e + 1] : area[e])) e += wide ? 2 : 1;
    const b = area.subarray(off, e);
    const text = !(off >= 0 && off < size) ? '' : wide ? String.fromCharCode(...Array.from({ length: b.length >> 1 }, (_, j) => b[2 * j] | (b[2 * j + 1] << 8))) : decode(b);
    out.push({ at: ends[k], text: flags & 2 ? text : '', height: scale, rot: rot * 180 / Math.PI, mode: flags & 1 ? 1 : flags & 8 ? 2 : 0, x, y, style: '', shape: !!(flags & 4) });
  }
  return out;
}

/* 図形の線を点の並びにする (字を置ける図形でなければ null) */
function pathOf(e: CadEntity): Point2D[] | null {
  const arc = (cx: number, cy: number, r: number, a0: number, sweep: number) => {
    const n = Math.min(360, Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 36))));
    return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + sweep * i / n; return new Point2D(cx + r * Math.cos(a), cy + r * Math.sin(a)); });
  };
  if (e instanceof CadLine) return [e.start(), e.end()];
  if (e instanceof CadCircle) return arc(e.center().x, e.center().y, e.radius(), 0, Math.PI * 2);
  if (e instanceof CadArc) {
    const rad = Math.PI / 180;
    let sweep = ((e.endAngle() - e.startAngle()) % 360 + 360) % 360 || 360;
    if (e.isCw) sweep = sweep - 360 || -360;
    return arc(e.center().x, e.center().y, e.radius(), e.startAngle() * rad, sweep * rad);
  }
  if (e instanceof CadEllipse) {
    const c = e.center(), m = e.majorAxisEndpoint(), q = e.minorRatio();
    let span = e.endParam() - e.startParam();
    if (span <= 0) span += Math.PI * 2;
    const n = Math.min(360, Math.max(2, Math.ceil(span / (Math.PI / 36))));
    return Array.from({ length: n + 1 }, (_, i) => { const t = e.startParam() + span * i / n, co = Math.cos(t), si = Math.sin(t); return new Point2D(c.x + m.x * co - m.y * q * si, c.y + m.y * co + m.x * q * si); });
  }
  if (e instanceof CadSpline) { const p = SplineEvaluator.evaluate(e); return e.isClosed() && p.length ? [...p, p[0]] : p; }
  if (e instanceof CadPolyline) {
    const v = e.vertices(), n = v.length, out: Point2D[] = [];
    if (n < 2) return null;
    const segs = e.closedFlag ? n : n - 1;
    out.push(v[0].point);
    for (let i = 0; i < segs; i++) {
      const a = v[i].point, b = v[(i + 1) % n].point, bu = v[i].bulge;
      if (Math.abs(bu) > 1e-10) {
        const dx = b.x - a.x, dy = b.y - a.y, k = (1 - bu * bu) / (4 * bu);
        const cx = (a.x + b.x) / 2 - dy * k, cy = (a.y + b.y) / 2 + dx * k;
        for (const p of arc(cx, cy, Math.hypot(a.x - cx, a.y - cy), Math.atan2(a.y - cy, a.x - cx), 4 * Math.atan(bu)).slice(1)) out.push(p);
      } else out.push(b);
    }
    return out;
  }
  return null;
}

/* 図形 e の線に沿って置く字。k は模様の長さに掛ける倍率 (図形の線種の尺度 × 用紙に置く倍率)、budget は残りの数 */
export function lineTexts(e: CadEntity, lt: LineTypeTexts, k: number, budget: { left: number }): CadText[] {
  const path = pathOf(e), out: CadText[] = [];
  const period = lt.period * k;
  if (!path || !(period > 0) || budget.left <= 0) return out;
  const p0 = e.properties();
  const props = EntityProperties.of(p0.handle, p0.layerName, p0.color, 'CONTINUOUS', p0.lineWeightMm);
  if (p0.alpha !== undefined) props.alpha = p0.alpha;
  const items = [...lt.items].sort((a, b) => a.at - b.at);
  let start = 0, seg = 0;
  const lens = path.slice(1).map((q, i) => Math.hypot(q.x - path[i].x, q.y - path[i].y));
  const total = lens.reduce((s, v) => s + v, 0);
  if (!Number.isFinite(total) || total / period > PER_ENTITY) return out;   // 模様が細かすぎる線は、字を置いても読めない
  for (let n = 0; n * period <= total; n++) {
    for (const t of items) {
      const s = n * period + t.at * k;
      if (s > total || budget.left <= 0 || out.length >= PER_ENTITY) continue;
      while (seg < lens.length - 1 && (start + lens[seg] < s || !(lens[seg] > 0))) start += lens[seg++];
      const a = path[seg], b = path[seg + 1], len = lens[seg];
      if (!(len > 0)) continue;
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, d = s - start, h = t.height * k;
      let x = a.x + ux * d + ux * t.x * k - uy * t.y * k, y = a.y + uy * d + uy * t.x * k + ux * t.y * k;
      const along = Math.atan2(uy, ux) * 180 / Math.PI;
      let rot = t.mode === 1 ? t.rot : along + t.rot;
      const turned = ((rot % 360) + 360) % 360;
      if (t.mode === 2 && turned > 90.001 && turned <= 270.001) {
        // 逆さになる字は、同じ場所で 180° 回す (字の占める範囲の向かいの角を基点にする)
        const r = rot * Math.PI / 180, w = h * 0.8 * t.text.length;
        x += Math.cos(r) * w - Math.sin(r) * h; y += Math.sin(r) * w + Math.cos(r) * h;
        rot += 180;
      }
      const at = new Point2D(x, y);
      out.push(new CadText(at, h, t.text, rot, 1, t.style, 0, 0, at, props));
      budget.left--;
    }
  }
  return out;
}
export const lineTextBudget = () => ({ left: PER_DRAW });
