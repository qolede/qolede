// 【凍結 0.10991】0.10990 の src/cad-engine/jww-25d.ts (2.5D の立体の線を TS で作っていた版)。wasm-kernels-10991 で今の Jww25dBuilder と比べる
// =================================================================================================
// 【追加 0.4303】Jw_cad の 2.5D (高さ・奥行の文字) から立体の線 (ワイヤーフレーム) を作る。
//
// Jw_cad の 2.5D は、平面図の線の端に「高さ」の文字 (属性のフラグ 0x8000) を書いて、線を立ち上げる仕組み。
// 決まりは、PC の見本 Ａマンション25d.jww (Jw_cad が描いた 2.5D のアイソメ図のレイヤを持つ) と突き合わせて確かめた:
// この決まりで作った線を平行投影すると、Jw_cad のアイソメ図の線の端の 92% が 0.01 mm 以内で重なる (残りは屋根の瓦の線など、
// Jw_cad の図の側で足した線)。
//   ・平面のレイヤ: 線の端と同じ位置 (同じレイヤ) にある文字「a , b」が、その端の 2 つの高さ (1 つだけなら a = b)。
//     線は高さ a と高さ b の 2 本になり、端と端は縦の線で結ぶ。文字の無い端は、同じ線のもう一方の端の高さ。両方無ければ高さ 0。
//     円・円弧は中心の文字 (Qiita の記事「Jw_cad のバイナリを 99.91% リバエン」の 2.5D の説明と同じ)。
//   ・立面のレイヤ: 線色 5 の線 (平面での立面の位置) と線色 6 の点 (立面図の原点) があるレイヤ。線色 5 の点があればそこが平面の原点
//     (無ければ線の始点)。立面図の横は線の向き (原点が線の終点なら終点から始点へ)、縦は高さ。文字「a , b」は奥行 (線の向きの右が正)。
//   ・高さ・奥行の単位は見出しの「2.5D の計算単位」(0 は m、それ以外は mm)。図形の位置は用紙の mm × レイヤグループの縮尺。
// 文字に英字の付いた書き方 (管の d・D・t・T、球の g)、3 つ以上の数 (円の傾き・螺旋など)、1000 m 以上の数は形が分からないので描かず数える。
// 線色 5 の線があっても線色 6 の点の無いレイヤは平面として扱う (Jw_cad がどこを立面図の原点にするか分からない)。
// =================================================================================================
import { CadArc, CadCircle, CadEllipse, CadEntity, CadLine, CadPoint } from '../../../../src/cad-engine/common/model';
import { JWW_25D_MAX_MM } from '../../../../src/common/limits';

/** 2.5D の文字 1 つ (読むときに集める。位置は文字の始点、用紙の mm) */
export interface Jww25dLabel { layer: string; x: number; y: number; text: string }
/** レイヤ 1 つの立体の線。segs は 1 本ごとに始点・終点の x・y・z (m、origin を引いた値)、cols は 1 本ごとの RGB */
export interface Jww25dLayer { name: string; on: boolean; segs: Float32Array; cols: Uint8Array; elevation: boolean; labels: number }
/** CadDocument._jww.d25 */
export interface Jww25d { origin: [number, number]; unit: 'm' | 'mm'; layers: Jww25dLayer[]; labels: number; skipped: number; skippedSamples: string[] }

const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)';
const PAIR = new RegExp('^\\s*(' + NUM + ')\\s*(?:,\\s*(' + NUM + ')\\s*)?$');
const KEY = (x: number, y: number) => Math.round(x * 1000) + ',' + Math.round(y * 1000);
const ARC_STEP = Math.PI / 24;   // 円は 48 本の線で

/** 「a , b」・「a」を [a, b] (mm) にする。描けない書き方は null */
export function jww25dValues(text: string, unitMm: number): [number, number] | null {
  const m = PAIR.exec(text.replace(/[，]/g, ','));   // 全角の読点も区切りとみなす
  if (!m) return null;
  const a = Number(m[1]) * unitMm, b = m[2] !== undefined ? Number(m[2]) * unitMm : a;
  // 1000 m 以上の高さは描かない (Jw_cad の TEST データの「1000.3,-.15」のような特別な書き方らしい。意味が分からないので、数えるだけ)
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) < JWW_25D_MAX_MM && Math.abs(b) < JWW_25D_MAX_MM ? [a, b] : null;
}

/** 円・円弧・楕円を折れ線 (用紙の mm) にする。四分点と端の点の番号 (縦の線を引く所) も返す */
function curvePoints(e: CadCircle | CadArc | CadEllipse): { pts: [number, number][]; marks: number[] } {
  let cx: number, cy: number, ax: number, ay: number, ratio: number, t0: number, t1: number, full: boolean;
  if (e instanceof CadEllipse) {
    const c = e.center(), m = e.majorAxisEndpoint();
    cx = c.x; cy = c.y; ax = m.x; ay = m.y; ratio = e.minorRatio(); t0 = e.startParam(); t1 = e.endParam();
    full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-9;
  } else {
    const c = e.center(), r = e.radius();
    cx = c.x; cy = c.y; ax = r; ay = 0; ratio = 1;
    if (e instanceof CadArc) {
      t0 = e.startAngle() * Math.PI / 180; t1 = e.endAngle() * Math.PI / 180;
      if (t1 <= t0) t1 += Math.PI * 2;
      full = false;
    } else { t0 = 0; t1 = Math.PI * 2; full = true; }
  }
  // 【追加 0.4461】壊れた角度でも点の数・四分点の数が限られるように、始めを 0〜2π に寄せ、幅を 1 周までにする (69 回目のレビュー R1。
  //   幅 1e12 の楕円弧で 1e13 個の点を作ろうとして止まり、始めが 1e18 では q++ が値を変えず終わらなかった)
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) { t0 = 0; t1 = Math.PI * 2; full = true; }
  const k = Math.floor(t0 / (Math.PI * 2)) * Math.PI * 2;
  t0 -= k; t1 -= k;
  if (t1 - t0 > Math.PI * 2) t1 = t0 + Math.PI * 2;
  const n = Math.max(2, Math.ceil((t1 - t0) / ARC_STEP));
  const pts: [number, number][] = [], marks: number[] = [];
  const bx = -ay * ratio, by = ax * ratio;   // 短い軸
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * i / n;
    pts.push([cx + ax * Math.cos(t) + bx * Math.sin(t), cy + ay * Math.cos(t) + by * Math.sin(t)]);
  }
  // 縦の線: 円は四分点 4 つ、円弧はその範囲の四分点と両端
  if (!full) { marks.push(0, n); }
  for (let q = Math.ceil(t0 / (Math.PI / 2) - 1e-9); q * Math.PI / 2 <= t1 + 1e-9; q++) {
    const i = Math.round((q * Math.PI / 2 - t0) / (t1 - t0) * n);
    if (i >= 0 && i <= n && !marks.includes(i) && !(full && i === n)) marks.push(i);
  }
  return { pts, marks };
}

const hexRgb = (e: CadEntity): [number, number, number] => {
  const c = e._props.color;
  return c && c.r !== undefined ? [c.r, c.g, c.b] : [0, 0, 0];
};

export const Jww25dBuilder = {
  /**
   * entities: 図面の図形 (用紙に並べる前)。labels: 読むときに集めた 2.5D の文字。groupOf: レイヤの名前 → レイヤグループ。
   * scales: レイヤグループの縮尺の分母。unitMm: 2.5D の数の単位 (m なら 1000)。文字が 1 つも無ければ null
   */
  build(entities: CadEntity[], labels: Jww25dLabel[], groupOf: Map<string, number>, scales: number[], unitMm: number): Jww25d | null {
    if (!labels.length) return null;
    const byLayer = new Map<string, CadEntity[]>();
    for (const e of entities) {
      if (!(e instanceof CadLine || e instanceof CadCircle || e instanceof CadArc || e instanceof CadEllipse || e instanceof CadPoint)) continue;
      const k = e._props.layerName;
      let a = byLayer.get(k);
      if (!a) byLayer.set(k, a = []);
      a.push(e);
    }
    let skipped = 0;
    const skippedSamples: string[] = [];
    const labelsOf = new Map<string, Map<string, [number, number]>>();
    let used = 0;
    for (const l of labels) {
      const v = jww25dValues(l.text, unitMm);
      if (!v) {
        skipped++;
        if (skippedSamples.length < 5 && !skippedSamples.includes(l.text.trim())) skippedSamples.push(l.text.trim());
        continue;
      }
      let m = labelsOf.get(l.layer);
      if (!m) labelsOf.set(l.layer, m = new Map());
      m.set(KEY(l.x, l.y), v);
      used++;
    }
    type Seg = [number, number, number, number, number, number, number, number, number];   // 始点・終点 (mm) と色
    const out: { name: string; segs: Seg[]; elevation: boolean; labels: number }[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [name, list] of byLayer) {
      const g = groupOf.get(name);
      const sc = g !== undefined && scales[g] > 0 ? scales[g] : 1;
      const lab = labelsOf.get(name) || new Map<string, [number, number]>();
      const at = (x: number, y: number) => lab.get(KEY(x, y));
      // 立面のレイヤ: 線色 5 の線と線色 6 の点
      const base = list.find(e => e instanceof CadLine && e._props.penNumber === 5) as CadLine | undefined;
      const p6 = list.find(e => e instanceof CadPoint && e._props.penNumber === 6) as CadPoint | undefined;
      const p5 = list.find(e => e instanceof CadPoint && e._props.penNumber === 5) as CadPoint | undefined;
      const elevation = !!(base && p6);
      // 平面の点 (用紙の mm) と高さ・奥行 (mm) → 実寸の mm
      let map: (x: number, y: number, h: number) => [number, number, number];
      if (elevation && base && p6) {
        const s = base.start(), t = base.end();
        const o = p5 ? p5.position() : s;
        const far = Math.hypot(t.x - o.x, t.y - o.y) >= Math.hypot(s.x - o.x, s.y - o.y) ? t : s;
        let dx = far.x - o.x, dy = far.y - o.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const q = p6.position();
        map = (x, y, h) => {
          const u = (x - q.x) * sc, v = (y - q.y) * sc;
          return [o.x * sc + u * dx + h * dy, o.y * sc + u * dy - h * dx, v];   // 奥行は線の向きの右 (dy, -dx) が正
        };
      } else map = (x, y, h) => [x * sc, y * sc, h];
      const segs: Seg[] = [];
      const seen = new Set<string>();   // 同じ線は 1 本に (角で接する 2 本の線の縦の線など)
      const add = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
        if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) return;
        const ka = a.map(v => Math.round(v * 10)).join(','), kb = b.map(v => Math.round(v * 10)).join(',');
        const k = ka < kb ? ka + ';' + kb : kb + ';' + ka;
        if (seen.has(k)) return;
        seen.add(k);
        segs.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
      };
      let n = 0;
      for (const e of list) {
        if (e instanceof CadPoint) continue;
        if (elevation && e === base) continue;
        const col = hexRgb(e);
        if (e instanceof CadLine) {
          const s = e.start(), t = e.end();
          const hs0 = at(s.x, s.y), ht0 = at(t.x, t.y);
          if (hs0 || ht0) n++;
          const hs = hs0 || ht0 || [0, 0], ht = ht0 || hs;
          add(map(s.x, s.y, hs[0]), map(t.x, t.y, ht[0]), col);
          if (hs[1] !== hs[0] || ht[1] !== ht[0]) add(map(s.x, s.y, hs[1]), map(t.x, t.y, ht[1]), col);
          if (hs[1] !== hs[0]) add(map(s.x, s.y, hs[0]), map(s.x, s.y, hs[1]), col);
          if (ht[1] !== ht[0]) add(map(t.x, t.y, ht[0]), map(t.x, t.y, ht[1]), col);
        } else if (e instanceof CadCircle || e instanceof CadArc || e instanceof CadEllipse) {
          const c = e.center();
          const h = at(c.x, c.y) || [0, 0];
          if (at(c.x, c.y)) n++;
          const { pts, marks } = curvePoints(e);
          for (const z of h[1] !== h[0] ? h : [h[0]]) for (let i = 1; i < pts.length; i++) add(map(pts[i - 1][0], pts[i - 1][1], z), map(pts[i][0], pts[i][1], z), col);
          if (h[1] !== h[0]) for (const i of marks) add(map(pts[i][0], pts[i][1], h[0]), map(pts[i][0], pts[i][1], h[1]), col);
        }
      }
      if (!segs.length) continue;
      for (const s of segs) for (const k of [0, 3]) { x0 = Math.min(x0, s[k]); x1 = Math.max(x1, s[k]); y0 = Math.min(y0, s[k + 1]); y1 = Math.max(y1, s[k + 1]); }
      out.push({ name, segs, elevation, labels: n });
    }
    if (!out.length) return null;
    // 原点は範囲の真ん中 (Float32 で細かな所が崩れないように引いておく)。m に直す
    const ox = (x0 + x1) / 2, oy = (y0 + y1) / 2;
    const layers: Jww25dLayer[] = out.map(l => {
      const segs = new Float32Array(l.segs.length * 6), cols = new Uint8Array(l.segs.length * 3);
      l.segs.forEach((s, i) => {
        segs[i * 6] = (s[0] - ox) / 1000; segs[i * 6 + 1] = (s[1] - oy) / 1000; segs[i * 6 + 2] = s[2] / 1000;
        segs[i * 6 + 3] = (s[3] - ox) / 1000; segs[i * 6 + 4] = (s[4] - oy) / 1000; segs[i * 6 + 5] = s[5] / 1000;
        cols[i * 3] = s[6]; cols[i * 3 + 1] = s[7]; cols[i * 3 + 2] = s[8];
      });
      // 最初に出すのは 2.5D の文字のある・立面のレイヤ (ほかは高さ 0 の平面の線。Jw_cad が描いた 2.5D の図などが重なるので隠しておく)
      return { name: l.name, on: l.elevation || l.labels > 0, segs, cols, elevation: l.elevation, labels: l.labels };
    });
    return { origin: [ox / 1000, oy / 1000], unit: unitMm === 1 ? 'mm' : 'm', layers, labels: used, skipped, skippedSamples };
  }
};
