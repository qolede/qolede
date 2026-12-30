// 【試験のため 0.11944】0.11943 の src/cad-engine/dcz-paper.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
// 【追加 0.1781】DynaCAD の図面を開いたときに見せる範囲を、中の縮小画像と見比べて決める。
//   DynaCAD の縮小画像は用紙 (原点を中心に置いた A1 など) の範囲を描いたもので、用紙の外に置いた図形 (別の案・写し) は入らない。
//   0.1780 までは図形全体の範囲を見せたので、用紙の外に写しを並べた図面 (02_施工ステップ2 は 5 枚) が縮小画像と大きく違った。
//   ただし用紙を原点から離して置いた図面 (外ケーブル①② など) もあり、その位置の記録はまだ分からない。そこで「原点を中心にした用紙」・
//   「左下を原点に置いた用紙」・「図形全体」の 3 つの範囲で図形を縮小画像の大きさに描き、縮小画像の線とどれだけ重なるか (F 値) を比べて、用紙が負けなければ用紙にする
import { CadArc, CadCircle, CadEntity, CadLine, CadPolyline, Bounds2D } from '../../../../src/cad-engine/common/model';
import { takeResult, withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.6941】

export type ThumbSeg = [number, number, number, number];   // 【変更 0.4402】下の 4 つの関数も export (thumb-compare が DWG・DXF の縮小画像との見比べに使う)

/** 図形を線分の並びにする (見比べるだけなので粗くてよい。円・円弧は 12 分割、そのほかは範囲の枠) */
export function segments(ents: CadEntity[]): ThumbSeg[] {
  const f = segFlat(ents), out: ThumbSeg[] = [];
  for (let i = 0; i < f.length; i += 4) out.push([f[i], f[i + 1], f[i + 2], f[i + 3]]);
  return out;
}
/** 【変更 0.6941】segments の中身。線分を 4 つずつの数の並びにする (部品に渡すのに組を作らない。0.6940 までは組の並び) */
function segFlat(ents: CadEntity[]): number[] {
  const out: number[] = [];
  const arc = (cx: number, cy: number, r: number, a0: number, sw: number) => {
    const n = Math.max(2, Math.ceil(Math.abs(sw) / (Math.PI / 6)));   // 【修正 0.1791】30° ずつ (sw はラジアン)。0.1781 は sw を度と見て 30 で割り、円をいつも 2 分割 (直径を往復する線) にしていた
    let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
    for (let k = 1; k <= n; k++) {
      const a = a0 + sw * k / n, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      out.push(px, py, x, y); px = x; py = y;
    }
  };
  for (const e of ents) {
    if (e instanceof CadLine) out.push(e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y);
    else if (e instanceof CadPolyline) {
      const v = e.verticesArr;
      for (let k = 1; k < v.length; k++) out.push(v[k - 1].point.x, v[k - 1].point.y, v[k].point.x, v[k].point.y);
      if (e.closedFlag && v.length > 2) out.push(v[v.length - 1].point.x, v[v.length - 1].point.y, v[0].point.x, v[0].point.y);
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
      out.push(b.minX, b.minY, b.maxX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.maxX, b.maxY, b.minX, b.maxY, b.minX, b.maxY, b.minX, b.minY);
    }
  }
  return out;
}

// 【変更 0.6941】画素を数える・描く・太らせる・重なりを数える所は rust/kernels (dcz_doc.rs の thumb_mask・thumb_rasterize・thumb_dilate・
//   dcz_paper_score。0.6940 までの TypeScript をそのまま写した。tests/unit/ref/dcz-paper-ts.ts)。図形を線分にする所 (segments) は JS
/** 縮小画像の RGBA をバイトの並びにする (部品に渡す) */
function rgbaBytes(t: { width: number; height: number; rgba: ArrayLike<number> }): Uint8Array {
  const n = t.width * t.height * 4, a = t.rgba;
  return a instanceof Uint8Array || a instanceof Uint8ClampedArray ? new Uint8Array(a.buffer, a.byteOffset, n) : Uint8Array.from({ length: n }, (_, i) => a[i]);
}
/** 線分の並びを f64 のバイト列にする */
function segBytes(S: ThumbSeg[]): Uint8Array {
  const f = new Float64Array(S.length * 4);
  S.forEach((g, i) => f.set(g, i * 4));
  return new Uint8Array(f.buffer);
}
/** 縮小画像の線の画素 (地の色 = いちばん多い色から離れた画素) */
export function thumbMask(t: { width: number; height: number; rgba: ArrayLike<number> }): Uint8Array {
  return withKernels((k, put) => { const d = put(rgbaBytes(t)); k.thumb_mask(d.ptr, t.width * t.height); return takeResult(k); });
}

/** 範囲 win を縮小画像の大きさ (縦横比を保って中央) に描いた画素 */
export function rasterize(S: ThumbSeg[], W: number, H: number, win: Bounds2D): Uint8Array {
  return withKernels((k, put) => {
    const sg = put(segBytes(S)), w = put(new Uint8Array(new Float64Array([win.minX, win.minY, win.maxX, win.maxY]).buffer));
    k.thumb_rasterize(sg.ptr, S.length, W, H, w.ptr);
    return takeResult(k);
  });
}

/** 3×3 に太らせる */
export function dilate(m: Uint8Array, W: number, H: number): Uint8Array {
  return withKernels((k, put) => { const d = put(m.subarray(0, W * H)); k.thumb_dilate(d.ptr, W, H); return takeResult(k); });
}

/** 縮小画像との重なりの F 値。paper = 原点を中心にした用紙、corner = 左下を原点に置いた用紙、extents = 図形全体 */
export interface DczPaperScore { paper: number; corner: number; extents: number }
// 図形を縮小画像の大きさに描き、縮小画像の線との重なり (F 値) を 3 つの置き方で測る
export function dczPaperScore(thumb: { width: number; height: number; rgba: ArrayLike<number> }, ents: CadEntity[], paper: Bounds2D, extents: Bounds2D): DczPaperScore {
  const W = thumb.width, H = thumb.height, S = new Float64Array(segFlat(ents));
  const corner = new Bounds2D(0, 0, paper.width(), paper.height());
  const wins = new Float64Array([paper, corner, extents].flatMap(b => [b.minX, b.minY, b.maxX, b.maxY]));
  const f = withKernels((k, put) => {
    const px = put(rgbaBytes(thumb)), sg = put(new Uint8Array(S.buffer)), wn = put(new Uint8Array(wins.buffer));
    k.dcz_paper_score(px.ptr, W, H, sg.ptr, S.length / 4, wn.ptr);
    const b = takeResult(k);
    return new Float64Array(b.buffer, b.byteOffset, 3);
  });
  return { paper: f[0], corner: f[1], extents: f[2] };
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
