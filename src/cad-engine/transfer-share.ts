// 【追加 0.2081】Worker から本体へ図面を渡す前に、同じ値の色・属性の入れ物を 1 つにまとめる (41 回目のレビュー、速さ)。
//   postMessage (構造化複製) は入れ物 1 つごとに写して作り直すので、図形の数だけある色 ({aciIndex, r, g, b}) と属性 (_props) の写しが
//   受け取り (本体の画面が止まる所) の時間の大きな部分を占めた。構造化複製は同じ入れ物を指す所を 1 つにまとめて写すので、
//   渡す直前に同じ値のものを同じ入れ物にすると、写す数が減る。値は変えない (本体は受け取った値から図形を作り直す: cad-worker-pool の
//   rehydrateEntity。属性は図形ごとに新しく作るので、本体で 1 つの図形の属性を書き換えても、ほかの図形には及ばない)。
//   ・色: 値 (aciIndex・r・g・b) が同じなら 1 つに。ほかの値を持つ色はそのまま。
//   ・属性: ハンドル (handle) が空の属性 (SXF・JWW・SIMA など) で、持っている値がすべて文字・数・真偽か、上の色だけなら、値が同じものを 1 つに。
//     ハンドルの付いた図形 (DXF・DWG) は 1 つずつ違うので、まとめない (調べる手間だけ増える)。
//   ・まとめるのは、図面・ブロック・用紙の図形の並びの、いちばん上の図形だけ (中の図形は今までどおり)。
// Worker の中で、本体へ渡す直前に 1 回だけ呼ぶ (渡した後の文書は使わない)。
type Plain = Record<string, unknown>;
const PRIM = new Set(['string', 'number', 'boolean', 'undefined']);

function colorKey(c: unknown): string | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Plain;
  let n = 0;
  for (const k in o) { if (k !== 'aciIndex' && k !== 'r' && k !== 'g' && k !== 'b') return null; n++; }
  if (n !== 4) return null;
  return o.aciIndex + ',' + o.r + ',' + o.g + ',' + o.b;
}

export const TransferShare = {
  /** doc の図形の色・属性を、同じ値どうし同じ入れ物にする。まとめた数を返す (試験・計測用) */
  apply(doc: unknown): { colors: number; props: number } {
    const colors = new Map<string, unknown>(), props = new Map<string, unknown>();
    let nc = 0, np = 0;
    const one = (e: unknown) => {
      if (!e || typeof e !== 'object') return;
      const p = (e as Plain)._props as Plain | undefined;
      if (!p || typeof p !== 'object') return;
      const ck = colorKey(p.color);
      if (ck !== null) {
        const c = colors.get(ck);
        if (c === undefined) colors.set(ck, p.color); else if (c !== p.color) { p.color = c; nc++; }
      }
      if (p.handle !== '' && p.handle !== undefined && p.handle !== null) return;
      let key = '';
      for (const k in p) {
        const v = p[k];
        if (k === 'color') { if (ck === null) return; key += 'color=' + ck + '\u0001'; continue; }
        const t = typeof v;
        if (!PRIM.has(t)) return;   // 点 (fixAt) などの入れ物を持つ属性はまとめない
        key += k + '=' + t[0] + String(v) + '\u0001';
      }
      const q = props.get(key);
      if (q === undefined) props.set(key, p); else if (q !== p) { (e as Plain)._props = q; np++; }
    };
    const list = (a: unknown) => { if (Array.isArray(a)) for (const e of a) one(e); };
    const d = doc as Plain | null;
    if (!d) return { colors: 0, props: 0 };
    list(d._entities);
    if (d._blocks && typeof d._blocks === 'object') for (const k in d._blocks as Plain) list(((d._blocks as Plain)[k] as Plain | undefined)?.entitiesArr);
    if (Array.isArray(d._paperLayouts)) for (const pl of d._paperLayouts) list((pl as Plain | undefined)?.entitiesArr);
    return { colors: nc, props: np };
  },
};
