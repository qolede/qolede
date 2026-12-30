import { shapesOf } from './rtf-shape';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import type { DocShape, RtfShapeCtx } from './rtf-shape';
import type { DocImg } from './model';
// -------------------------------------------------------------------------------------------------
// 【追加 0.3533】.doc の浮動する図・図形 (I5)
//
// 本文の「図形の錨」(0x08) の位置ごとに、PlcSpaMom (FIB の 40 番目の組) の FSPA が図形の番号 (spid) と枠 (twip) と測り方を持つ。
// 図形そのものは表の流れの DggInfo (OfficeArtContent: OfficeArtDggContainer の後ろに、[本文 0・ヘッダー 1 の印 1 バイト +
// OfficeArtDgContainer] が続く) にあり、図は BStore の BSE (中に埋め込みか、WordDocument の foDelay の位置) が持つ
// ([MS-DOC] 2.9.84 FSPA・2.9.172 OfficeArtContent、[MS-ODRAW])。図形の性質 (OPT) は RTF の図形と同じ名前に直し、
// RTF と同じ shapesOf・drawShape で描く。0.3532 までは読まず、図形も浮動する図も消えていた (テキストボックスの文字だけ末尾に出た)。
// テキストボックスの中の文字は、今までどおり末尾の「テキストボックス・図形に入っている文字」に出す。ヘッダーの図形はまだ読まない
// 【変更 0.9834】読むのは rust/kernels/src/doc_art.rs の doc_shapes (0.9833 までの TypeScript は tests/unit/ref/doc-art-ts.ts)。
// ここは返った図形の木・図の位置・置く所から RTF の図形と同じ形を組むだけ
// -------------------------------------------------------------------------------------------------

/* 図形の中の図 (DocImg) → BLIP の記録のバイト列。描く前に doc.ts の loadDocArtImages が画像にする */
export const docArtBlips = new WeakMap<DocImg, Uint8Array>();

/* FSPA を読み、本文の位置 → その位置に置く図形 */
export function readDocShapes(tbl: Uint8Array, wd: Uint8Array, spa: { fc: number; lcb: number }, dgg: { fc: number; lcb: number }): Map<number, DocShape[]> {
  let v = new Float64Array(0), text: Uint8Array = new Uint8Array(0);
  withKernels((k, put) => {
    const t = put(tbl);
    k.doc_shapes(t.ptr, t.len, wd.length, spa.fc, spa.lcb, dgg.fc, dgg.lcb);
    text = takeResult(k);
    v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
  });
  let i = 0;
  // 図形の木 (グループか, 性質の文字の位置・長さ, 図の番号, 子の数, 子 …)。図は後ろの表を見てから付ける
  const imgs: [DocImg, number][] = [];
  const node = (): RtfShapeCtx => {   // 並びから図形 1 つと、その子を組み立てる
    const grp = v[i] === 1, s = v[i + 1], n = v[i + 2], blip = v[i + 3], kids = v[i + 4];
    i += 5;
    const props: Record<string, string> = {};
    for (const line of new TextDecoder().decode(text.subarray(s, s + n)).split('\n')) {
      const eq = line.indexOf('=');
      if (eq > 0) props[line.slice(0, eq)] = line.slice(eq + 1);
    }
    const children: RtfShapeCtx[] = [];
    for (let c = 0; c < kids; c++) children.push(node());
    let img: DocImg | null = null;
    if (blip >= 0) { img = { url: null, kind: 'image', w: 0, h: 0 }; imgs.push([img, blip]); }
    return { grp, ctl: {}, props, children, text: '', textSz: 0, img };
  };
  const trees: RtfShapeCtx[] = [];
  for (let n = v[i++]; n > 0; n--) trees.push(node());
  // 同じ図は同じバイト列 (描くときに 1 回だけ画像にする)
  const blips: Uint8Array[] = [];
  for (let n = v[i++]; n > 0; n--, i += 3) blips.push((v[i] ? wd : tbl).subarray(v[i + 1], v[i + 1] + v[i + 2]));
  for (const [img, b] of imgs) docArtBlips.set(img, blips[b]);
  const out = new Map<number, DocShape[]>();
  const relH = ['margin', 'page', 'column', 'ignore'] as const, relV = ['margin', 'page', 'para', 'ignore'] as const;
  for (let n = v[i++]; n > 0; n--, i += 9) {
    const cp = v[i], ctx = trees[v[i + 1]];
    ctx.ctl = { left: v[i + 2], top: v[i + 3], right: v[i + 4], bottom: v[i + 5], bx: relH[v[i + 6]], by: relV[v[i + 7]], below: v[i + 8] };
    const shapes = shapesOf(ctx);
    if (shapes.length) out.set(cp, [...(out.get(cp) || []), ...shapes]);
  }
  return out;
}
