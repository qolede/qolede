// 【追加 0.5481】速さのレビュー 13 巡目 7 回目。R1 P21 の referencedFirst で、番号が書いた順に増えていれば見た番号の表を作らずに
// 「前向きの参照があるか」を見る。前の書き方と並びが同じになることを、乱数のインスタンスの表で確かめる。
// R2 CARTESIAN_POINT の座標を、括弧を消した写しと split の配列を作らずに読む (前の書き方と同じ値)
import { describe, expect, test } from 'vitest';
// 【変更 0.11502】AP202 の読みは Rust (sxf_ap202/doc.rs) に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-11502/sxf-p21';

type Inst = { id: number; name: string; params: string[] };
/** 0.5471 までの書き方 (前向きの参照を見る所。並べ直しは同じ) */
function oldReferencedFirst(map: Map<number, Inst>) {
  const refsOf = (inst: Inst) => { const out: number[] = []; for (const p of inst.params) { const t = p.replace(/'(?:[^']|'')*'/g, ''); for (const m of t.matchAll(/#(\d+)/g)) out.push(Number(m[1])); } return out; };
  const seen = new Set<number>();
  let forward = false;
  for (const inst of map.values()) {
    for (const r of refsOf(inst)) if (r !== inst.id && !seen.has(r) && map.has(r)) { forward = true; break; }
    if (forward) break;
    seen.add(inst.id);
  }
  if (!forward) return;
  const order: Inst[] = [], state = new Map<number, number>();
  for (const root of map.values()) {
    if (state.has(root.id)) continue;
    const stack = [{ inst: root, refs: refsOf(root), i: 0 }];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.i < top.refs.length) { const id = top.refs[top.i++], next = map.get(id); if (next && !state.has(id)) { state.set(id, 1); stack.push({ inst: next, refs: refsOf(next), i: 0 }); } }
      else { stack.pop(); state.set(top.inst.id, 2); order.push(top.inst); }
    }
  }
  map.clear();
  for (const inst of order) map.set(inst.id, inst);
}

describe('R1 referencedFirst', () => {
  test('乱数の表 5,000 通り (番号が増える・増えない、前向き・後ろ向き・自分・無い番号・引用符の中の #) で前の書き方と同じ並び', () => {
    let seed = 5481;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
    for (let k = 0; k < 5000; k++) {
      const n = 1 + Math.floor(rnd() * 12);
      const ids: number[] = [];
      let id = 0;
      for (let i = 0; i < n; i++) ids.push(id += 1 + Math.floor(rnd() * 3));
      if (rnd() < 0.3) ids.sort(() => rnd() - 0.5);   // 増えない並び
      const mk = () => {
        const m = new Map<number, Inst>();
        let s2 = k * 7 + 1;
        const r2 = () => (s2 = (s2 * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
        for (const i of ids) {
          const params: string[] = [];
          for (let j = Math.floor(r2() * 3); j > 0; j--) {
            const target = r2() < 0.8 ? ids[Math.floor(r2() * ids.length)] : 999;
            params.push(r2() < 0.15 ? "'#" + target + "'" : r2() < 0.2 ? '(#' + target + ',#' + ids[0] + ')' : '#' + target);
          }
          m.set(i, { id: i, name: 'X', params });
        }
        return m;
      };
      const a = mk(), b = mk();
      P21Ap202Parser.referencedFirst(a as never);
      oldReferencedFirst(b);
      expect([...a.keys()]).toEqual([...b.keys()]);
    }
  });
});

describe('R2 resolveCartesianPoint', () => {
  const oldPoint = (ps: string[]) => {
    if (ps.length < 2) return null;
    const pts = ps[1].replace(/[()]/g, '').split(',');
    return pts.length >= 2 ? { x: parseFloat(pts[0]), y: parseFloat(pts[1]) } : null;
  };
  test('乱数の文字 20,000 通りで前の書き方と同じ値 (NaN・空白・z・入れ子の括弧・括弧の無いもの)', () => {
    let seed = 5482;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
    const P = ['(', ')', ',', '1.5', '-2.', ' ', '3.0E2', 'x', '', '.5', '((', '))'];
    for (let k = 0; k < 20000; k++) {
      let s = '';
      for (let j = Math.floor(rnd() * 8); j > 0; j--) s += P[Math.floor(rnd() * P.length)];
      if (rnd() < 0.5) s = '(' + s + ')';
      const a = P21Ap202Parser.resolveCartesianPoint(["''", s]), b = oldPoint(["''", s]);
      if (b === null) { expect(a).toBeNull(); continue; }
      expect(a).not.toBeNull();
      expect(Object.is(a!.x, b.x) && Object.is(a!.y, b.y)).toBe(true);
    }
    expect(P21Ap202Parser.resolveCartesianPoint(["''", '(12.5,-3.25,7.)'])).toMatchObject({ x: 12.5, y: -3.25 });
    expect(P21Ap202Parser.resolveCartesianPoint(["''"])).toBeNull();
  });
});
