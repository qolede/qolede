// 【試験のため 0.13004】0.13003 の src/app/formats/cad/cad-frames.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
// =================================================================================================
// 【追加 0.1170】図枠 (図面の外枠) を見つける。1 つの図面 (DXF・DWG のモデル空間など) に何枚もの図面が並べて描かれているとき、
// 図枠ごとに寄せて見る (操作盤の「図枠」) ・図枠ごとに 1 枚ずつ印刷する (印刷の範囲「図枠ごと」) のに使う。
//   見つけ方は ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File) の src/cad/frames.ts の findFrames を、Qolede の図形 (CadEntity) に
//   合わせて書き直したもの:
//   ・軸に平行な閉じた四角 (4〜5 点の折線) と、別々に引いた 4 本の線 (横 2 本・縦 2 本) でできた四角を集める。
//   ・小さすぎるもの (長い辺が図面全体の 1.5% 未満)、用紙らしくない縦横比 (1.1〜1.75 の外)、中に図形が 12 個未満のものは除く。
//   ・ほかの四角の中にある四角 (内枠・表の升) は除く。2 つ以上見つかり、図形の 6 割以上が図枠の中にあるときだけ図枠とみなす。
//     30 を超えるときは、縦横比がそろっているときだけ。
//   ・上の段から、左から順に並べる。
// =================================================================================================
import { CadArc, CadCircle, CadLine, CadMtext, CadPolyline, CadText } from '../../../../src/cad-engine/index';
import type { CadEntity } from '../../../../src/cad-engine/index';
import { CAD_FRAMES_MAX, CAD_FRAME_PAIRS } from '../../../../src/common/limits';

export type FrameBox = [number, number, number, number];   // x0, y0, x1, y1
interface Seg { a: number; b: number; c: number }           // 横: x は a〜b、y は c / 縦: y は a〜b、x は c

/** 図形の並び (描く順でなくてよい) から図枠を探す。ext は図面全体の外接矩形 [x0, y0, x1, y1] */
export function findFrames(ents: Iterable<CadEntity>, ext: FrameBox)   // 【変更 0.9511】ents は 2 回たどることがある (配列か、たどり直せるもの)
: FrameBox[] {
  const W = ext[2] - ext[0], H = ext[3] - ext[1];
  const big = Math.max(W, H);
  if (!(big > 0) || !Number.isFinite(big)) return [];
  const minSide = big * 0.015, tol = big * 0.0006;
  const near = (a: number, b: number) => Math.abs(a - b) <= tol;
  const rects: FrameBox[] = [], hs: Seg[] = [], vs: Seg[] = [], centers: number[] = [];
  const seg = (x0: number, y0: number, x1: number, y1: number) => {
    if (near(y0, y1) && Math.abs(x1 - x0) >= minSide) hs.push({ a: Math.min(x0, x1), b: Math.max(x0, x1), c: (y0 + y1) / 2 });
    else if (near(x0, x1) && Math.abs(y1 - y0) >= minSide) vs.push({ a: Math.min(y0, y1), b: Math.max(y0, y1), c: (x0 + x1) / 2 });
  };
  // 【変更 0.9511】図形の中心 (centers) は、図枠の候補が 2 つ以上残ったときだけ 2 回目に集める (候補の 12 個の図形・6 割の確かめにだけ使う)。
  //   0.9501 までは 1 回目に全部の図形の中心を集め、図枠の無い大きな図面 (線 120 万の DWF) で開くたびに 240 万の数を溜めていた
  for (const e of ents) {
    if (e instanceof CadLine) {
      const a = e.start(), b = e.end();
      seg(a.x, a.y, b.x, b.y);
    } else if (e instanceof CadPolyline) {
      // 【変更 0.9511】頂点の座標の並びを作らずに辺をたどる (並びを作るのは 4〜5 点で四角かを見るときだけ)。見るものは 0.9501 までと同じ
      const v = e.vertices(), nv = v.length;
      if (nv < 2) continue;
      const closed = e.closed();
      const f = v[0].point, l = v[nv - 1].point;
      const shut = closed && !(near(f.x, l.x) && near(f.y, l.y));   // 閉じた折線で終わりが始めに戻っていなければ、始めへ戻る辺を足す
      for (let i = 0; i + 1 < nv; i++) if (!v[i].bulge) { const a = v[i].point, b = v[i + 1].point; seg(a.x, a.y, b.x, b.y); }
      if (shut && !v[nv - 1].bulge) seg(l.x, l.y, f.x, f.y);
      const n = nv + (shut ? 1 : 0);
      if ((n === 5 || (n === 4 && closed)) && !v.some(q => q.bulge)) {
        const pts: number[] = [];
        for (const q of v) pts.push(q.point.x, q.point.y);
        if (shut) pts.push(f.x, f.y);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < 8; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
        let ok = n === 4 || (near(pts[0], pts[8]) && near(pts[1], pts[9]));
        for (let i = 0; i < 8; i += 2) if (!((near(pts[i], x0) || near(pts[i], x1)) && (near(pts[i + 1], y0) || near(pts[i + 1], y1)))) ok = false;
        if (ok) rects.push([x0, y0, x1, y1]);
      }
    }
  }
  // 別々に引いた 4 本: 同じ幅の横線 2 本と、その両端を結ぶ縦線
  if (hs.length * hs.length < CAD_FRAME_PAIRS) {
    hs.sort((p, q) => p.a - q.a || p.c - q.c);
    const vAt = (x: number, ya: number, yb: number) => vs.some(v => near(v.c, x) && v.a <= ya + tol && v.b >= yb - tol);
    for (let i = 0; i < hs.length; i++) {
      const h1 = hs[i];
      for (let j = i + 1; j < hs.length; j++) {
        const h2 = hs[j];
        if (h2.a > h1.a + tol) break;
        if (!near(h1.b, h2.b) || Math.abs(h2.c - h1.c) < minSide) continue;
        const ya = Math.min(h1.c, h2.c), yb = Math.max(h1.c, h2.c);
        if (vAt(h1.a, ya, yb) && vAt(h1.b, ya, yb)) rects.push([h1.a, ya, h1.b, yb]);
      }
    }
  }
  // 大きさ・縦横比 (A 判 1.414、レター 1.29、B 判 1.414・ANSI 1.55 のあたり)
  let cand = rects.filter(([x0, y0, x1, y1]) => {
    const w = x1 - x0, h = y1 - y0;
    if (Math.max(w, h) < minSide || Math.min(w, h) <= 0) return false;
    const r = Math.max(w, h) / Math.min(w, h);
    return r >= 1.1 && r <= 1.75;
  });
  const uniq: FrameBox[] = [];
  for (const b of cand) if (!uniq.some(u => near(u[0], b[0]) && near(u[1], b[1]) && near(u[2], b[2]) && near(u[3], b[3]))) uniq.push(b);
  cand = uniq;
  const inside = (a: FrameBox, b: FrameBox) => a !== b && a[0] >= b[0] - tol && a[1] >= b[1] - tol && a[2] <= b[2] + tol && a[3] <= b[3] + tol;
  cand = cand.filter(a => !cand.some(b => inside(a, b)));
  if (cand.length < 2) return [];
  for (const e of ents) {
    if (e instanceof CadLine) { const a = e.start(), b = e.end(); centers.push((a.x + b.x) / 2, (a.y + b.y) / 2); }
    else if (e instanceof CadPolyline) {
      const v = e.vertices();
      if (v.length < 2) continue;
      const p0 = v[0].point, p1 = v[1].point;   // 始めの 2 点の中点 (0.9501 までと同じ)
      centers.push((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
    } else if (e instanceof CadText || e instanceof CadMtext) centers.push(e.pos.x, e.pos.y);
    else if (e instanceof CadCircle || e instanceof CadArc) { const c = e.center(); centers.push(c.x, c.y); }
  }
  cand = cand.filter(([x0, y0, x1, y1]) => {
    let n = 0;
    for (let i = 0; i < centers.length; i += 2) { const x = centers[i], y = centers[i + 1]; if (x > x0 && x < x1 && y > y0 && y < y1 && ++n >= 12) return true; }
    return false;
  });
  if (cand.length < 2) return [];
  let tot = 0, inAny = 0;
  for (let i = 0; i < centers.length; i += 2) {
    const x = centers[i], y = centers[i + 1];
    tot++;
    if (cand.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1)) inAny++;
  }
  if (tot === 0 || inAny / tot < 0.6) return [];
  if (cand.length > 30) {
    const rs = cand.map(([x0, y0, x1, y1]) => Math.max(x1 - x0, y1 - y0) / Math.min(x1 - x0, y1 - y0)).sort((a, b) => a - b);
    const mid = rs[rs.length >> 1];
    if (rs.filter(r => Math.abs(r / mid - 1) > 0.05).length > cand.length * 0.1) return [];
  }
  const hMed = cand.map(b => b[3] - b[1]).sort((a, b) => a - b)[cand.length >> 1];
  cand.sort((a, b) => {
    const dy = b[3] - a[3];
    if (Math.abs(dy) > hMed * 0.5) return dy;
    return a[0] - b[0];
  });
  return cand.slice(0, CAD_FRAMES_MAX);
}
