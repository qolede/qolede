// 【追加 0.6941】0.6940 までの TypeScript の DynaCAD の読み取りを凍結したもの (wasm-kernels-6941.test.ts が新しい版と比べる)。字下げ以外そのまま。
// 【追加 0.1781】DynaCAD の図面を開いたときに見せる範囲を、中の縮小画像と見比べて決める。
//   DynaCAD の縮小画像は用紙 (原点を中心に置いた A1 など) の範囲を描いたもので、用紙の外に置いた図形 (別の案・写し) は入らない。
//   0.1780 までは図形全体の範囲を見せたので、用紙の外に写しを並べた図面 (02_施工ステップ2 は 5 枚) が縮小画像と大きく違った。
//   ただし用紙を原点から離して置いた図面 (外ケーブル①② など) もあり、その位置の記録はまだ分からない。そこで「原点を中心にした用紙」・
//   「左下を原点に置いた用紙」・「図形全体」の 3 つの範囲で図形を縮小画像の大きさに描き、縮小画像の線とどれだけ重なるか (F 値) を比べて、用紙が負けなければ用紙にする
import { CadArc, CadCircle, CadEntity, CadLine, CadPolyline, Bounds2D } from '../../../src/cad-engine/common/model';

export type ThumbSeg = [number, number, number, number];   // 【変更 0.4402】下の 4 つの関数も export (thumb-compare が DWG・DXF の縮小画像との見比べに使う)

/** 図形を線分の並びにする (見比べるだけなので粗くてよい。円・円弧は 12 分割、そのほかは範囲の枠) */
export function segments(ents: CadEntity[]): ThumbSeg[] {
  const out: ThumbSeg[] = [];
  const arc = (cx: number, cy: number, r: number, a0: number, sw: number) => {
    const n = Math.max(2, Math.ceil(Math.abs(sw) / (Math.PI / 6)));   // 【修正 0.1791】30° ずつ (sw はラジアン)。0.1781 は sw を度と見て 30 で割り、円をいつも 2 分割 (直径を往復する線) にしていた
    let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
    for (let k = 1; k <= n; k++) {
      const a = a0 + sw * k / n, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      out.push([px, py, x, y]); px = x; py = y;
    }
  };
  for (const e of ents) {
    if (e instanceof CadLine) out.push([e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y]);
    else if (e instanceof CadPolyline) {
      const v = e.verticesArr;
      for (let k = 1; k < v.length; k++) out.push([v[k - 1].point.x, v[k - 1].point.y, v[k].point.x, v[k].point.y]);
      if (e.closedFlag && v.length > 2) out.push([v[v.length - 1].point.x, v[v.length - 1].point.y, v[0].point.x, v[0].point.y]);
    } else if (e instanceof CadArc) {
      const a0 = (e.isCw ? e.ea : e.sa) * Math.PI / 180, a1 = (e.isCw ? e.sa : e.ea) * Math.PI / 180;
      let sw = ((a1 - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      if (sw < 1e-9) sw = 2 * Math.PI;
      arc(e.centerPt.x, e.centerPt.y, e.r, a0, sw);
    } else if (e instanceof CadCircle) arc(e.centerPt.x, e.centerPt.y, e.r, 0, 2 * Math.PI);
    else {
      let b: Bounds2D | null = null;
      try { b = e.bounds(); } catch { b = null; }
      if (!b || !Number.isFinite(b.minX) || !Number.isFinite(b.maxX) || !Number.isFinite(b.minY) || !Number.isFinite(b.maxY)) continue;
      out.push([b.minX, b.minY, b.maxX, b.minY], [b.maxX, b.minY, b.maxX, b.maxY], [b.maxX, b.maxY, b.minX, b.maxY], [b.minX, b.maxY, b.minX, b.minY]);
    }
  }
  return out;
}

/** 縮小画像の線の画素 (地の色 = いちばん多い色から離れた画素) */
export function thumbMask(t: { width: number; height: number; rgba: ArrayLike<number> }): Uint8Array {
  const n = t.width * t.height, count = new Map<number, number>();
  for (let i = 0; i < n; i++) { const c = (t.rgba[i * 4] << 16) | (t.rgba[i * 4 + 1] << 8) | t.rgba[i * 4 + 2]; count.set(c, (count.get(c) || 0) + 1); }
  let bg = 0, most = -1;
  for (const [c, k] of count) if (k > most) { most = k; bg = c; }
  const br = bg >> 16, bgG = (bg >> 8) & 255, bb = bg & 255, m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.abs(t.rgba[i * 4] - br) + Math.abs(t.rgba[i * 4 + 1] - bgG) + Math.abs(t.rgba[i * 4 + 2] - bb) > 40 ? 1 : 0;
  return m;
}

/** 範囲 win を縮小画像の大きさ (縦横比を保って中央) に描いた画素 */
export function rasterize(S: ThumbSeg[], W: number, H: number, win: Bounds2D): Uint8Array {
  const out = new Uint8Array(W * H), ww = win.width(), wh = win.height();
  if (!(ww > 0 && wh > 0)) return out;
  const s = Math.min(W / ww, H / wh), x0 = (win.minX + win.maxX) / 2 - W / 2 / s, y0 = (win.minY + win.maxY) / 2 - H / 2 / s;
  for (const [ax, ay, bx, by] of S) {
    const X0 = (ax - x0) * s, Y0 = H - (ay - y0) * s, X1 = (bx - x0) * s, Y1 = H - (by - y0) * s;
    if (Math.max(X0, X1) < 0 || Math.min(X0, X1) > W || Math.max(Y0, Y1) < 0 || Math.min(Y0, Y1) > H) continue;
    if (!(Math.abs(X0) < 1e5 && Math.abs(X1) < 1e5 && Math.abs(Y0) < 1e5 && Math.abs(Y1) < 1e5)) continue;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(X1 - X0), Math.abs(Y1 - Y0))));
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(X0 + (X1 - X0) * k / n), y = Math.floor(Y0 + (Y1 - Y0) * k / n);
      if (x >= 0 && x < W && y >= 0 && y < H) out[y * W + x] = 1;
    }
  }
  return out;
}

/** 3×3 に太らせる */
export function dilate(m: Uint8Array, W: number, H: number): Uint8Array {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!m[y * W + x]) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && X < W && Y >= 0 && Y < H) o[Y * W + X] = 1;
    }
  }
  return o;
}

/** 縮小画像の線と描いた線の重なりの F 値 (0〜1) */
function fScore(m: Uint8Array, md: Uint8Array, r: Uint8Array, W: number, H: number): number {
  const rd = dilate(r, W, H);
  let rn = 0, rIn = 0, mn = 0, mIn = 0;
  for (let i = 0; i < m.length; i++) {
    if (r[i]) { rn++; if (md[i]) rIn++; }
    if (m[i]) { mn++; if (rd[i]) mIn++; }
  }
  const p = rIn / Math.max(1, rn), q = mIn / Math.max(1, mn);
  return p + q > 0 ? 2 * p * q / (p + q) : 0;
}

/** 縮小画像との重なりの F 値。paper = 原点を中心にした用紙、corner = 左下を原点に置いた用紙、extents = 図形全体 */
export interface DczPaperScore { paper: number; corner: number; extents: number }
// 図形を縮小画像の大きさに描き、縮小画像の線との重なり (F 値) を 3 つの置き方で測る
export function dczPaperScore(thumb: { width: number; height: number; rgba: ArrayLike<number> }, ents: CadEntity[], paper: Bounds2D, extents: Bounds2D): DczPaperScore {
  const W = thumb.width, H = thumb.height, m = thumbMask(thumb), md = dilate(m, W, H), S = segments(ents);
  const corner = new Bounds2D(0, 0, paper.width(), paper.height());
  const f = (win: Bounds2D) => fScore(m, md, rasterize(S, W, H, win), W, H);
  return { paper: f(paper), corner: f(corner), extents: f(extents) };
}

/** 【追加 0.3351】a が b とほぼ同じ (各辺が b の長い辺の 2% 以内) */
function nearBox(a: Bounds2D, b: Bounds2D): boolean {
  const e = 0.02 * Math.max(b.width(), b.height());
  return Math.abs(a.minX - b.minX) <= e && Math.abs(a.minY - b.minY) <= e && Math.abs(a.maxX - b.maxX) <= e && Math.abs(a.maxY - b.maxY) <= e;
}

/** 開く範囲。'paper' = 原点を中心にした用紙、'corner' = 左下を原点に置いた用紙、null = 図形全体 (0.1780 まで)。
 *  用紙の F 値が 0.1 以上で、全体の範囲より 0.05 以上劣らなければ用紙。PC の見本 516 個 (用紙の記録のあるもの) で、全体になるのは
 *  地図を描いていない 01　位置図 など。左下を原点に置いた用紙は、原点を中心にした用紙と全体の
 *  両方より 0.05 以上よいとき (0.4500 までの 平面図（Ｈ１９）だけ。これは部分図の写しを描いていたためで、0.4501 からは原点を中心にした用紙。今は見本に無い) と、図形全体が左下の用紙にほぼ重なるとき (外ケーブル①②、0.3351)。縮小画像が無ければ、図形がほぼ原点を中心にした用紙に収まるときだけ */
export function dczPickPaper(score: DczPaperScore | null, paper: Bounds2D, extents: Bounds2D): 'paper' | 'corner' | null {
  if (score) {
    if (score.corner >= 0.1 && score.corner >= score.paper + 0.05 && score.corner >= score.extents + 0.05) return 'corner';
    // 【追加 0.3351】図形全体が左下を原点に置いた用紙にほぼ重なるとき (用紙の枠を描いた図面) は、全体と F 値が同じになる。
    //   DynaCAD ビューアでも用紙は左下が原点 (外ケーブル①②。0.1781 では「原点から離した用紙」と見ていた) なので左下の用紙にする
    if (score.corner >= 0.1 && score.corner >= score.paper + 0.05 && score.corner >= score.extents - 1e-9 && nearBox(extents, new Bounds2D(0, 0, paper.width(), paper.height()))) return 'corner';
    return score.paper >= 0.1 && score.paper >= score.extents - 0.05 ? 'paper' : null;
  }
  const e = 0.05 * Math.max(paper.width(), paper.height());
  return extents.minX >= paper.minX - e && extents.maxX <= paper.maxX + e && extents.minY >= paper.minY - e && extents.maxY <= paper.maxY + e ? 'paper' : null;
}
