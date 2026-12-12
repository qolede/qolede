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

// 【追加 0.2181】Worker から本体へ渡す線 (CadLine) とポリライン (CadPolyline) を、数の並び (Float64Array) にまとめて渡す (46 回目のレビュー、速さ)。
//   PC の実物の測りで、図面を開くたびに一番重いのは受け取り (cad-worker-pool の worker.onmessage の構造化複製の作り直し) で、
//   DynaCAD の一覧 538 件で本体の 3.0 秒 (本体の CPU の 34 %)、1 枚の図面でも本体の CPU の 3〜4 割だった (Shapefile の日本地図で 0.3 秒)。
//   DynaCAD の見本では図形の 8 割が線で、線 1 本ごとに入れ物 3 つ (図形・始点・終点) と属性を写して作り直し、本体でもう一度
//   CadLine と Point2D を作っていた。ポリラインは頂点ごとに入れ物 2 つ (頂点・点) を写していた。
//   ・線: 座標 (始点 x・y、終点 x・y) を lxy に 4 つずつ。図形の並びの線の所には番号 k (0 から、k 本目の線) を置く。
//   ・ポリライン: 頂点 (x・y・ふくらみ) を pv に 3 つずつ、j 本目の頂点は po[j] から po[j + 1] の前まで、閉じているかは pc。
//     図形の並びの所には -(j + 1) を置く。
//   ・属性: ハンドル (図形ごとに違う) を除いた値が同じものを 1 つにした表 (props) と、図形ごとの番号 (lpi・ppi) とハンドル (lph・pph)。
//     値が文字・数・真偽と色 (TransferShare の形) だけでないもの (点の fixAt など) は、入れ物ごとに表に入れる。
//   本体 (rehydrateCadDocument) は数の所に図形を作る (属性は今までどおり図形ごとに新しく作り、ハンドルはその図形のもの)。並び・値は変えない。
//   まとめるのは、本体が今までどおり作り直しても同じになる形の図形だけ (線は持ち物が _props・startPt・endPt だけで点が x・y の数だけ、
//   ポリラインは _props・verticesArr・closedFlag だけで、閉じは真偽、頂点は point (x・y の数) と bulge (数か無し) だけ)。
//   ほかの持ち物のある図形 (点に z があるなど) は今までどおり入れ物で渡す。
// Worker の中で、TransferShare の後、本体へ渡す直前に 1 回だけ呼ぶ。渡すときは数の並びの ArrayBuffer を移す (transfer)。
export interface ShapePack {
  props: unknown[];
  lxy: Float64Array; lpi: Uint32Array; lph: unknown[];
  pv: Float64Array; po: Uint32Array; pc: Uint8Array; ppi: Uint32Array; pph: unknown[];
}

function xyOnly(p: unknown): p is { x: number; y: number } {
  if (!p || typeof p !== 'object') return false;
  let n = 0;
  for (const k in p as Plain) { if (k !== 'x' && k !== 'y') return false; n++; }
  return n === 2 && typeof (p as Plain).x === 'number' && typeof (p as Plain).y === 'number';
}
/** 持ち物の名前が names だけで、_props が入れ物か */
function onlyKeys(e: unknown, names: readonly string[]): e is Plain {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  let n = 0;
  for (const k in e as Plain) { if (!names.includes(k)) return false; n++; }
  const p = (e as Plain)._props;
  return n === names.length && !!p && typeof p === 'object';
}
const LINE_KEYS = ['_props', 'startPt', 'endPt'] as const, POLY_KEYS = ['_props', 'verticesArr', 'closedFlag'] as const, POLY_KEYS_SD = ['_props', 'verticesArr', 'closedFlag', 'segDash'] as const, VERTEX_KEYS = ['point', 'bulge'];
/** 本体で CadLine になる形か */
function plainLine(e: unknown): boolean {
  return onlyKeys(e, LINE_KEYS) && xyOnly(e.startPt) && xyOnly(e.endPt);
}
/** 本体で同じ CadPolyline になる形か (頂点の数を返す。違えば -1) */
function plainPoly(e: unknown): number {
  // 【変更 0.2561】線種の模様を頂点ごとに始め直す印 (segDash、true だけ) は持ってもよい (pc の 2 のビットで渡す)
  const sd = !!e && typeof e === 'object' && 'segDash' in (e as Plain);
  if (sd && (e as Plain).segDash !== true) return -1;
  if (!onlyKeys(e, sd ? POLY_KEYS_SD : POLY_KEYS) || typeof e.closedFlag !== 'boolean' || !Array.isArray(e.verticesArr)) return -1;
  const vs = e.verticesArr as unknown[];
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i] as Plain;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return -1;
    for (const k in v) if (!VERTEX_KEYS.includes(k)) return -1;
    if (!xyOnly(v.point) || (v.bulge !== undefined && typeof v.bulge !== 'number')) return -1;
  }
  return vs.length;
}
/** 属性のハンドルを除いた値の鍵 (値が文字・数・真偽と色だけのとき。ほかは null) */
function propsKey(p: Plain): string | null {
  let key = '';
  for (const k in p) {
    if (k === 'handle') continue;
    const v = p[k];
    if (k === 'color') { const ck = colorKey(v); if (ck === null) return null; key += 'color=' + ck + '\u0001'; continue; }
    const t = typeof v;
    if (!PRIM.has(t)) return null;
    key += k + '=' + t[0] + String(v) + '\u0001';
  }
  return key;
}
export const TransferPack = {
  /** doc の図形の並びの線・ポリラインを数の並びにまとめ、doc._shapePack に置く。まとめた図形の数を返す (試験・計測用) */
  apply(doc: unknown): number {
    const d = doc as Plain | null;
    if (!d || typeof d !== 'object') return 0;
    let nl = 0, np = 0, nv = 0;
    const lists: unknown[][] = [], listed = new Set<unknown>();
    const add = (a: unknown) => {
      if (!Array.isArray(a) || listed.has(a)) return;
      listed.add(a);
      lists.push(a);
      for (const e of a) { if (plainLine(e)) nl++; else { const c = plainPoly(e); if (c >= 0) { np++; nv += c; } } }
    };
    add(d._entities);
    if (d._blocks && typeof d._blocks === 'object') for (const k in d._blocks as Plain) add(((d._blocks as Plain)[k] as Plain | undefined)?.entitiesArr);
    if (Array.isArray(d._paperLayouts)) for (const pl of d._paperLayouts) add((pl as Plain | undefined)?.entitiesArr);
    if (!nl && !np) return 0;
    const props: unknown[] = [], seen = new Map<unknown, number>(), byKey = new Map<string, number>();
    const propIndex = (p: Plain) => {
      let i = seen.get(p);
      if (i === undefined) {
        const key = propsKey(p);
        i = key === null ? undefined : byKey.get(key);
        if (i === undefined) { i = props.length; props.push(p); if (key !== null) byKey.set(key, i); }
        seen.set(p, i);
      }
      return i;
    };
    const lxy = new Float64Array(nl * 4), lpi = new Uint32Array(nl), lph: unknown[] = new Array(nl);
    const pv = new Float64Array(nv * 3), po = new Uint32Array(np + 1), pc = new Uint8Array(np), ppi = new Uint32Array(np), pph: unknown[] = new Array(np);
    let k = 0, j = 0, v = 0;
    for (const a of lists) {
      for (let i = 0; i < a.length; i++) {
        const e = a[i];
        if (plainLine(e)) {
          const o = e as { _props: Plain; startPt: { x: number; y: number }; endPt: { x: number; y: number } };
          lxy[k * 4] = o.startPt.x; lxy[k * 4 + 1] = o.startPt.y; lxy[k * 4 + 2] = o.endPt.x; lxy[k * 4 + 3] = o.endPt.y;
          lpi[k] = propIndex(o._props);
          lph[k] = o._props.handle;
          a[i] = k++;
        } else if (plainPoly(e) >= 0) {
          const o = e as { _props: Plain; verticesArr: { point: { x: number; y: number }; bulge?: number }[]; closedFlag: boolean };
          po[j] = v;
          for (const q of o.verticesArr) { pv[v * 3] = q.point.x; pv[v * 3 + 1] = q.point.y; pv[v * 3 + 2] = q.bulge === undefined ? 0 : q.bulge; v++; }
          pc[j] = (o.closedFlag ? 1 : 0) | ((o as { segDash?: boolean }).segDash ? 2 : 0);   // 【変更 0.2561】2 = 頂点ごとに線種の模様を始め直す
          ppi[j] = propIndex(o._props);
          pph[j] = o._props.handle;
          a[i] = -(++j);
        }
      }
    }
    po[j] = v;
    d._shapePack = { props, lxy, lpi, lph, pv, po, pc, ppi, pph } satisfies ShapePack;
    return nl + np;
  },
  /** postMessage で移す ArrayBuffer (無ければ空) */
  transferList(doc: unknown): ArrayBuffer[] {
    const p = (doc as Plain | null)?._shapePack as ShapePack | undefined;
    return p ? [p.lxy, p.lpi, p.pv, p.po, p.pc, p.ppi].map(a => a.buffer as ArrayBuffer) : [];
  },
};
