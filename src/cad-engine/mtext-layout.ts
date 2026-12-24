// 【追加 0.3434】MTEXT の組み版 (折り返し・段組み・段落の揃え・字下げ・タブ・字ごとの書式・積み上げ)。
//   0.3433 までは書式を外した字を、改行だけで 1 行ずつ同じ大きさで描いた。そのため幅 (41) を決めた注記が 1 行の長い文になって枠や
//   図面の外へ伸び、段組みは 1 列につながり、揃え (\pqc) とタブは捨て、色・高さなどの字ごとの書式も効かなかった
//   (DXF の OSS との突き合わせ dxf-oss-1212 の I1〜I6)。
//   組み方は AutoCAD の MTEXT と ezdxf (MIT) の text_layout・dxf-viewer (MPL-2.0、考え方だけ) の TextRenderer に合わせた:
//   ・幅 (41。段組みなら段の幅 48) を超える所で折り返す。英数字は空白で、日本語・中国語は字の間で折る。行頭に句読点・閉じ括弧・
//     小さい仮名・長音を置かない、行末に開き括弧を置かない (禁則)。1 語が幅より長いときは字の間で折る
//   ・段落の字下げ (\pi 1 行目・\pl 左・\pr 右) とタブの位置 (\pt、無ければ字の高さ × 4 ごと) は字の高さの倍数。右・中のタブも
//   ・段落の揃え (\pq) は左・右・中・両端・均等。揃えの無い段落は付け位置 (71) の左右に従う
//   ・段組み (DXF の 75〜79・48・49・50、R2000 の拡張データ ACAD_MTEXT_COLUMN_INFO) は段の高さ (固定) か図形の高さ (46) で次の段へ。
//     \N でも次の段へ
//   ・行の高さはその行の一番高い字。行送りは今までどおり字の高さ × 1.2 × 行送りの倍率 (44)
//   長さはすべて図面の単位で、左上を原点に右・下へ (y は下が正)。描く側 (app/formats/cad/cad-renderer の _paintMtext) が向きと付け位置で置く。
import type { MtItem, MtPara, MtStyle } from './mtext';
import { getMtMeasure, kernelsF64, openKernels, setMtMeasure, u16String } from '../common/kernels';   // 【追加 0.11141】
import type { KernelsExports } from '../common/kernels';

export interface MtColumns { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean; }
/** 置いた字の並び 1 つ (x は行の左から、y は行の基線) */
export interface MtPlaced { x: number; y: number; w: number; it: MtItem; }
export interface MtLayout { items: MtPlaced[]; width: number; height: number; lines: number; }
export interface MtLayoutOpts {
  h: number;            // MTEXT の文字の高さ (40)
  width: number;        // 幅 (41)。0 なら折り返さない
  spacing: number;      // 行送り (字の高さに対する倍率。1.2 × 44)
  hAlign: number;       // 付け位置の左右 (1 左・2 中・3 右)
  columns?: MtColumns | null;
  defHeight?: number;   // 図形の高さ (46。段組みで段の高さの決まらないとき)
  /** 字の幅 (図面の単位)。st の高さ・幅の倍率・字間は呼ぶ側で掛けない (ここで掛ける) */
  measure: (s: string, st: MtStyle, hAbs: number) => number;
}
// 漢字・かな・ハングル・全角の字など (見積もりで全角に数える字) か
const isCjk = (c: number) => (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0x20000 && c <= 0x3134f);

// 【変更 0.11141】組み版の計算 (語・空白・日本語の字への分け方、禁則、折り返し、タブ、揃え、段組み、同じ書式の字のまとめ) は
//   rust/kernels の cad_mtext.rs (cad_mtext_layout)。ここは段落と書式を数の並びにして渡し、置いた字の並びを物にするだけ。
//   字の幅は estimateMeasure なら部品の中で同じ式で、ほかの測り方 (CadRenderer.mtextMeasure の canvas) なら部品が js_mt_measure で呼ぶ。
//   0.11121 までの TypeScript は tests/unit/ref/mtext-layout-ts.ts
let layK: KernelsExports | null = null;
const TAB_KIND = (k: string) => (k === 'l' ? 0 : k === 'r' ? 2 : 1);   // タブの種類の番号 (左 0・右 2・ほか 1)

// MTEXT の段落を折り返して並べ、字の塊ごとの位置 (段組みなら段も) と全体の幅・高さ・行の数を求める
export function layoutMtext(paras: MtPara[], o: MtLayoutOpts): MtLayout {
  const items: MtItem[] = [], d: number[] = [], strs: string[] = [];
  const stIds = new Map<MtStyle, number>();
  let sl = 0;
  const sid = (st: MtStyle) => { let v = stIds.get(st); if (v === undefined) stIds.set(st, (v = stIds.size)); return v; };   // 書式に番号を振る (同じ書式には同じ番号)
  const add = (s: string) => { const p = sl; strs.push(s); sl += s.length; return p; };   // 文字を足し、始まりの位置を返す
  const c = o.columns;
  d.push(o.h, o.width, o.spacing, o.hAlign, c ? 1 : 0, c ? c.type : 0, c ? c.count : 0, c ? c.width : 0, c ? c.gutter : 0, c && c.auto ? 1 : 0);
  const hs = c ? c.heights : [];
  d.push(hs.length);
  for (const v of hs) d.push(v);
  d.push(o.defHeight ?? NaN, paras.length);
  for (const para of paras) {
    const pp = para.props;
    d.push(para.column ? 1 : 0, pp.indent, pp.left, pp.right, pp.align, pp.tabs.length);
    for (const t of pp.tabs) d.push(t.at, TAB_KIND(t.kind));
    d.push(para.items.length);
    for (const it of para.items) {
      items.push(it);
      d.push(it.k === 'text' ? 0 : it.k === 'tab' ? 1 : 2, it.st.h, it.st.wf, it.st.trk, sid(it.st));
      if (it.k === 'text') d.push(add(it.s), it.s.length);
      else if (it.k === 'stack') d.push(it.kind === '#' ? 1 : 0, add(it.a), it.a.length, add(it.b), it.b.length);
    }
  }
  const all = strs.join(''), native = o.measure === estimateMeasure;
  const kk = (layK ??= openKernels()), nd = d.length * 8, ns = Math.max(8, all.length * 2);
  const pd = kk.alloc8(nd || 8) >>> 0, ps = kk.alloc8(ns) >>> 0;
  const prev = getMtMeasure();
  if (!native) {
    setMtMeasure((i: number, kind: number, s0: number, s1: number, hAbs: number) => {
      const it = items[i];
      if (kind === 0) return o.measure(all.slice(s0, s1), it.st, hAbs);
      const st = it as Extract<MtItem, { k: 'stack' }>, sh = { ...it.st, h: it.st.h * 0.7 };
      return o.measure(kind === 1 ? st.a : kind === 2 ? st.b : st.a + '/' + st.b, sh, hAbs);
    });
  }
  let F: Float64Array, txt = '';
  try {
    new Float64Array(kk.memory.buffer, pd, d.length).set(d);
    const S = new Uint16Array(kk.memory.buffer, ps, all.length);
    for (let i = 0; i < all.length; i++) S[i] = all.charCodeAt(i);
    kk.cad_mtext_layout(pd, d.length, ps, all.length, native ? 1 : 0);
    F = kernelsF64(kk).slice();
    kk.f64_free();
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0;
    txt = u16String(new Uint16Array(kk.memory.buffer.slice(rp, rp + (rn & ~1))));
    kk.result_clear();
  } finally {
    setMtMeasure(prev);
    kk.free8(pd, nd || 8); kk.free8(ps, ns);
    if (kk.memory.buffer.byteLength > 32 << 20) layK = null;
  }
  const placed: MtPlaced[] = [], n = F[3];
  for (let i = 0, q = 4; i < n; i++, q += 6) {
    const it = items[F[q + 3]];
    placed.push({ x: F[q], y: F[q + 1], w: F[q + 2], it: F[q + 4] >= 0 ? { ...it, s: txt.slice(F[q + 4], F[q + 4] + F[q + 5]) } as MtItem : it });
  }
  return { items: placed, width: F[0], height: F[1], lines: F[2] };
}

/** 字の幅の見積もり (canvas の無い所。半角は高さの 0.6、全角は 1) */
export function estimateMeasure(s: string, st: MtStyle, hAbs: number) {
  let w = 0;
  for (const ch of s) { const c = ch.codePointAt(0) || 0; w += isCjk(c) && !(c >= 0xff61 && c <= 0xff9f) ? 1 : 0.6; }
  return w * hAbs * (st.wf > 0 ? st.wf : 1) * (st.trk > 0 ? st.trk : 1);
}
