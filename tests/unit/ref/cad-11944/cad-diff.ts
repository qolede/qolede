// 【試験のため 0.11944】0.11943 の src/app/formats/cad/cad-diff.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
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
// 画面に触らない部分 (entityKey・diffEntities) は試験 (tests/unit/cad-diff-3345.test.ts) から直に呼ぶ。
// =================================================================================================
import type { CadEntity } from '../../../../src/cad-engine/index';

type LayerCache = Record<string, CadEntity[]>;
export type DiffState = 'same' | 'add' | 'del';

/** 同じ図形か比べるための鍵。形 (数は 0.001 単位に丸める) と文字。色・線種・レイヤ (_props) と、_ で始まる控えは見ない */
export function entityKey(ent: CadEntity): string {
  return (ent.constructor?.name || 'E') + ':' + sig(ent, 0);
}
// 値を比べるための文字にする (数は 0.001 に丸め、物は _ で始まる名前と _props を除いて中まで 4 段)
function sig(v: unknown, depth: number): string {
  if (typeof v === 'number') { const r = Math.round(v * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); }
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'T' : 'F';
  if (v === null || v === undefined) return '_';
  if (typeof v !== 'object' || depth > 4) return '?';
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const a = v as ArrayLike<unknown>, n = Math.min(a.length, 20000);
    let s = '[';
    for (let i = 0; i < n; i++) s += (i ? ',' : '') + sig(a[i], depth + 1);
    return s + (a.length > n ? ',…' + a.length : '') + ']';
  }
  const o = v as Record<string, unknown>;
  let s = '{';
  for (const k of Object.keys(o).sort()) {
    if (k.startsWith('_') || typeof o[k] === 'function') continue;
    s += k + ':' + sig(o[k], depth + 1) + ';';
  }
  return s + '}';
}

export interface DiffResult {
  state: WeakMap<CadEntity, DiffState>;
  /** 元にだけある図形 (消えた)。描くときに今の図形の後に重ねる */
  removed: LayerCache;
  same: number; added: number; deleted: number;
}
/** 元 (ref) と今 (cur) の図形を比べる。数も合わせる (同じ図形が元に 2 つ・今に 1 つなら、1 つは消えた) */
export function diffEntities(ref: LayerCache[], cur: LayerCache[]): DiffResult {
  const pool = new Map<string, CadEntity[]>();
  const refLn = new Map<CadEntity, string>();
  for (const c of ref) for (const ln in c) for (const e of c[ln]) {
    const k = entityKey(e);
    let a = pool.get(k);
    if (!a) pool.set(k, a = []);
    a.push(e);
    refLn.set(e, ln);
  }
  const state = new WeakMap<CadEntity, DiffState>();
  let same = 0, added = 0, deleted = 0;
  for (const c of cur) for (const ln in c) for (const e of c[ln]) {
    const a = pool.get(entityKey(e));
    if (a && a.length) { a.pop(); state.set(e, 'same'); same++; }
    else { state.set(e, 'add'); added++; }
  }
  // 残った元の図形が消えたもの
  const removed: LayerCache = Object.create(null);
  for (const a of pool.values()) for (const e of a) {
    const ln = refLn.get(e) || '0';
    (removed[ln] ||= []).push(e);
    state.set(e, 'del');
    deleted++;
  }
  return { state, removed, same, added, deleted };
}

/** 差の色 (背景に合わせる)。同じ = 薄い灰色、増えた = 青、消えた = 赤 */
export function diffColor(st: DiffState | undefined, theme: string): string | null {
  const dark = theme !== 'white';
  if (st === 'add') return dark ? '#4aa3ff' : '#1259c3';
  if (st === 'del') return dark ? '#ff5a52' : '#d32f2f';
  if (st === 'same') return dark ? '#5d6670' : '#c3c8ce';
  return null;
}
