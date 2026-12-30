// =================================================================================================
// 【追加 0.1170】図枠 (図面の外枠) を見つける。1 つの図面 (DXF・DWG のモデル空間など) に何枚もの図面が並べて描かれているとき、
// 図枠ごとに寄せて見る (操作盤の「図枠」) ・図枠ごとに 1 枚ずつ印刷する (印刷の範囲「図枠ごと」) のに使う。
/*! 図枠の見つけ方は ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File) の src/cad/frames.ts の findFrames を、Qolede の図形 (CadEntity) に
 *  合わせて書き直したもの: */
//   ・軸に平行な閉じた四角 (4〜5 点の折線) と、別々に引いた 4 本の線 (横 2 本・縦 2 本) でできた四角を集める。
//   ・小さすぎるもの (長い辺が図面全体の 1.5% 未満)、用紙らしくない縦横比 (1.1〜1.75 の外)、中に図形が 12 個未満のものは除く。
//   ・ほかの四角の中にある四角 (内枠・表の升) は除く。2 つ以上見つかり、図形の 6 割以上が図枠の中にあるときだけ図枠とみなす。
//     30 を超えるときは、縦横比がそろっているときだけ。
//   ・上の段から、左から順に並べる。
// 【変更 0.11944】計算は rust/kernels の cad_flat.rs (cad_frames_*)。ここは図形の数を拾って渡すだけ。0.11943 までの TypeScript は tests/unit/ref/cad-11944/cad-frames.ts
// =================================================================================================
import { CadArc, CadCircle, CadLine, CadMtext, CadPolyline, CadText } from '../../../cad-engine/index';
import type { CadEntity } from '../../../cad-engine/index';
import { FlatBuf } from '../../../cad-engine/common/flat';
import { takeF64, withKernels } from '../../../common/wasm/kernels';
import { CAD_FRAMES_MAX, CAD_FRAME_PAIRS } from '../../../common/limits';

export type FrameBox = [number, number, number, number];   // x0, y0, x1, y1

/* 図形の並び (描く順でなくてよい) から図枠を探す。ext は図面全体の外接矩形 [x0, y0, x1, y1] */
export function findFrames(ents: Iterable<CadEntity>, ext: FrameBox)   // 【変更 0.9511】ents は 2 回たどることがある (配列か、たどり直せるもの)
: FrameBox[] {
  return withKernels(k => {
    if (!k.cad_frames_begin(ext[0], ext[1], ext[2], ext[3])) return [];
    const b = new FlatBuf();
    // 図形の数を部品に渡す (大きな図面でも溜めすぎないよう、少しずつ)
    const feed = (pass: number) => {
      const send = () => b.send(k, (p, n) => k.cad_frames_add(p, n, pass));   // 図形を部品に渡す (pass 1 = 線と折れ線だけ、2 = 文字と円の位置も)
      for (const e of ents) {
        if (e instanceof CadLine) { const s = e.start(), t = e.end(); b.push(0, s.x, s.y, t.x, t.y); }
        else if (e instanceof CadPolyline) { const v = e.vertices(); b.push(1, e.closed() ? 1 : 0, v.length); b.vertices(v); }
        else if (pass === 2 && (e instanceof CadText || e instanceof CadMtext)) b.push(2, e.pos.x, e.pos.y);
        else if (pass === 2 && (e instanceof CadCircle || e instanceof CadArc)) { const c = e.center(); b.push(2, c.x, c.y); }
        if (b.n > 1 << 16) send();
      }
      send();
    };
    feed(1);
    // 【変更 0.9511】図形の中心は、図枠の候補が 2 つ以上残ったときだけ 2 回目に集める (候補の 12 個の図形・6 割の確かめにだけ使う)
    if (k.cad_frames_cand(CAD_FRAME_PAIRS)) feed(2);
    k.cad_frames_end(CAD_FRAMES_MAX);
    const o = takeF64(k), out: FrameBox[] = [];
    for (let i = 0; i < o.length; i += 4) out.push([o[i], o[i + 1], o[i + 2], o[i + 3]]);
    return out;
  });
}
