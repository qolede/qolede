// =================================================================================================
// 【追加 0.3345】図面の新旧を重ねて比べる (CadDiff)。作者の依頼「他に改良すべき項目」の 1。
//   訂正前・訂正後の図面 (変更設計の図面など) を重ね、増えた図形・消えた図形に色を付ける。0.3344 までは 2 つの図面を
//   交互に開いて目で探すしかなかった (成果品の「比べる」はファイルの有無・中身の違いまでで、図面のどこが違うかは出さない)。
//   ・図面の欄の「重ね比べ」: 1 回目で今の図面を「元」(訂正前) に覚える。別の図面を開いて押すと重ねて比べる。
//     同じ図形 = 薄い灰色、今の図面にだけある図形 (増えた) = 青、元にだけある図形 (消えた) = 赤。
//   ・比べるのは描く対象の図形 (ブロック・部分図を展開した後、用紙に置いた後) の形と文字。色・線種・レイヤだけの違いは同じとみなす。
//     座標は 0.001 単位まで (図面の単位。mm の図面なら 1 μm) で比べる。同じ図形が複数あれば数も合わせる。
//   ・図面の座標がそろっている (同じ図面の版違い) ことが前提。用紙・縮尺を替えた図面は、ほぼ全部が「違う」と出る。
//   ・比べている間に別の図面へ送ると、その図面と元を比べ直す。「やめる」で普段の色に戻す。成果品を閉じると元も忘れる。
//   【変更 0.11944】同じ図形かの比べ (0.001 単位の丸め・数の合わせ) は rust/kernels の common/flat.rs (cad_diff_*)。ここは図形の値を並べて渡し、答えの印を付けるだけ。
//   0.11943 までの TypeScript は tests/unit/ref/cad-11944/cad-diff.ts
// 画面に触らない部分 (diffEntities) は試験 (tests/unit/cad-diff-3345.test.ts) から直に呼ぶ。
// =================================================================================================
import type { CadEntity } from '../../../cad-engine/index';
import { FlatBuf } from '../../../cad-engine/common/flat';
import { takeF64, withKernels } from '../../../common/wasm/kernels';

type LayerCache = Record<string, CadEntity[]>;   // レイヤ → 図形の並び
export type DiffState = 'same' | 'add' | 'del';   // 図形の違い (同じ・足された・消えた)

/* 図形を比べるための値の並び: 形 (数) と文字。色・線種・レイヤ (_props) と、_ で始まる控えは見ない。物は名前の順に、中まで 4 段 */
class Shapes {
  b = new FlatBuf();
  private words = new Map<string, number>();   // 文字・名前の番号
  private word(s: string) { let i = this.words.get(s); if (i === undefined) this.words.set(s, i = this.words.size); return i; }   // 文字・名前を番号にする (初めて出たら次の番号)
  add(e: CadEntity) {   // 図形 1 つを [数の数, 印と値…] で足す
    const b = this.b, at = b.n;
    b.push(0, 2, this.word(e.constructor?.name || 'E'));
    this.put(e, 0);
    b.d[at] = b.n - at - 1;
  }
  // 値 1 つ (印は cad/common/flat.rs の cad_diff_add: 1 = 数、2 = 文字の番号、ほかはそのまま比べる)
  private put(v: unknown, depth: number) {
    const b = this.b;
    if (typeof v === 'number') b.push(1, v);
    else if (typeof v === 'string') b.push(2, this.word(v));
    else if (typeof v === 'boolean') b.push(v ? 3 : 4);
    else if (v === null || v === undefined) b.push(5);
    else if (typeof v !== 'object' || depth > 4) b.push(6);
    else if (Array.isArray(v) || ArrayBuffer.isView(v)) {
      const a = v as ArrayLike<unknown>, n = Math.min(a.length, 20000);
      b.push(7, 2, a.length);   // 長さも比べる (文字の番号と同じくそのまま)
      for (let i = 0; i < n; i++) this.put(a[i], depth + 1);
    } else {
      const o = v as Record<string, unknown>;
      b.push(8);
      for (const k of Object.keys(o).sort()) {
        if (k.startsWith('_') || typeof o[k] === 'function') continue;
        b.push(2, this.word(k));
        this.put(o[k], depth + 1);
      }
      b.push(9);
    }
  }
}

export interface DiffResult {   // 2 枚の図面を比べた結果
  state: WeakMap<CadEntity, DiffState>;
  /* 元にだけある図形 (消えた)。描くときに今の図形の後に重ねる */
  removed: LayerCache;
  same: number; added: number; deleted: number;
}
/* 元 (ref) と今 (cur) の図形を比べる。数も合わせる (同じ図形が元に 2 つ・今に 1 つなら、1 つは消えた) */
export function diffEntities(ref: LayerCache[], cur: LayerCache[]): DiffResult {
  const refs: CadEntity[] = [], curs: CadEntity[] = [];
  const refLn = new Map<CadEntity, string>();
  const o = withKernels(k => {
    const s = new Shapes();
    const send = (cur: number) => s.b.send(k, (p, n) => k.cad_diff_add(p, n, cur));   // 溜めた図形を部品に渡す (cur 0 = 比べる相手、1 = 今の図面)
    k.cad_diff_begin();
    for (const c of ref) for (const ln in c) for (const e of c[ln]) { refs.push(e); refLn.set(e, ln); s.add(e); if (s.b.n > 1 << 16) send(0); }
    send(0);
    for (const c of cur) for (const ln in c) for (const e of c[ln]) { curs.push(e); s.add(e); if (s.b.n > 1 << 16) send(1); }
    send(1);
    k.cad_diff_end();
    return takeF64(k);
  });
  const state = new WeakMap<CadEntity, DiffState>(), n = o[0];
  let same = 0;
  for (let i = 0; i < n; i++) { state.set(curs[i], o[1 + i] ? 'same' : 'add'); if (o[1 + i]) same++; }
  const added = n - same, deleted = o.length - 1 - n;
  // 残った元の図形が消えたもの
  const removed: LayerCache = Object.create(null);
  for (let i = 1 + n; i < o.length; i++) {
    const e = refs[o[i]], ln = refLn.get(e) || '0';
    (removed[ln] ||= []).push(e);
    state.set(e, 'del');
  }
  return { state, removed, same, added, deleted };
}

/* 差の色 (背景に合わせる)。同じ = 薄い灰色、増えた = 青、消えた = 赤 */
export function diffColor(st: DiffState | undefined, theme: string): string | null {
  const dark = theme !== 'white';
  if (st === 'add') return dark ? '#4aa3ff' : '#1259c3';
  if (st === 'del') return dark ? '#ff5a52' : '#d32f2f';
  if (st === 'same') return dark ? '#5d6670' : '#c3c8ce';
  return null;
}
