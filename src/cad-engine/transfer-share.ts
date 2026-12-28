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

// 色 (aciIndex・r・g・b の 4 つだけを持つ素のもの) なら同じ色をまとめる鍵を返す。ほかの形なら null
function colorKey(c: unknown): string | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Plain;
  let n = 0;
  for (const k in o) { if (k === 'asIs') continue; if (k !== 'aciIndex' && k !== 'r' && k !== 'g' && k !== 'b') return null; n++; }
  if (n !== 4) return null;
  return o.aciIndex + ',' + o.r + ',' + o.g + ',' + o.b + (o.asIs ? ',p' : '');
}

export const TransferShare = {
  /* doc の図形の色・属性を、同じ値どうし同じ入れ物にする。まとめた数を返す (試験・計測用) */
  apply(doc: unknown): { colors: number; props: number } {
    const colors = new Map<string, unknown>(), props = new Map<string, unknown>();
    let nc = 0, np = 0;
    const one = (e: unknown) => {   // 図形 1 つの色・属性を、同じ値の物にそろえる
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
    // 並びの図形をそれぞれ one に渡す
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
// 【変更 0.3421】円・円弧・ソリッド・点・ハッチングも数の並びにまとめる (49 回目のレビュー、速さ)。0.2181 の PC の実物の測りで、
//   線・ポリラインをまとめた後も home_floor_plan (ソリッド 5.6 万・点 4,600)・12_平面図.dcz (円弧 1.3 万・円 9,700・ハッチング 7,700) では
//   受け取り (worker.onmessage) が 120〜128 ms 残っていた。図形の並びの所に置く数は「番号 × 8 + 種類」にした (0.2181 は線が 0 以上、
//   ポリラインが負)。種類: 0 線・1 ポリライン・2 円・3 円弧・4 ソリッド・5 点・6 ハッチング。
//   ・円: 中心 x・y、半径を cv に 3 つずつ。円弧: 中心 x・y、半径、始まり・終わりの角度を av に 5 つずつ、回る向きは acw。
//   ・ソリッド: 4 つの点を sv に 8 つずつ (4 つ目が無いソリッドは本体でも 3 つ目と同じ点になるので、その形のものだけ)。点: x・y を ptv に。
//   ・ハッチング: 境界の点 (x・y) を hv に、輪 i の点は hlo[i] から hlo[i + 1] の前まで、ハッチング h の輪は hho[h] から hho[h + 1] の前まで。
//     角度・間隔は hs に 2 つずつ、種類と模様の名前は hm に 2 つずつ、塗りつぶし (opaque) は ho。
//   今までどおり、本体が作り直しても同じになる形 (持ち物の名前と型が決まったものだけ) のものだけをまとめる。
export interface ShapePack {
  props: unknown[];
  lxy: Float64Array; lpi: Uint32Array; lph: unknown[];
  pv: Float64Array; po: Uint32Array; pc: Uint8Array; ppi: Uint32Array; pph: unknown[];
  cv: Float64Array; cpi: Uint32Array; cph: unknown[];
  av: Float64Array; acw: Uint8Array; api: Uint32Array; aph: unknown[];
  sv: Float64Array; spi: Uint32Array; sph: unknown[];
  ptv: Float64Array; ptpi: Uint32Array; ptph: unknown[];
  hv: Float64Array; hlo: Uint32Array; hho: Uint32Array; hs: Float64Array; hm: unknown[]; ho: Uint8Array; hpi: Uint32Array; hph: unknown[];
}
/* 図形の並びの所に置く数の種類 (番号 × 8 + 種類) */
export const PACK_KIND = { line: 0, poly: 1, circle: 2, arc: 3, solid: 4, point: 5, hatch: 6 } as const;

function xyOnly(p: unknown): p is { x: number; y: number } {   // x・y の 2 つの数だけを持つ物か
  if (!p || typeof p !== 'object') return false;
  let n = 0;
  for (const k in p as Plain) { if (k !== 'x' && k !== 'y') return false; n++; }
  return n === 2 && typeof (p as Plain).x === 'number' && typeof (p as Plain).y === 'number';
}
/* 持ち物の名前が names だけで、_props が入れ物か */
function onlyKeys(e: unknown, names: readonly string[]): e is Plain {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  let n = 0;
  for (const k in e as Plain) { if (!names.includes(k)) return false; n++; }
  const p = (e as Plain)._props;
  return n === names.length && !!p && typeof p === 'object';
}
const LINE_KEYS = ['_props', 'startPt', 'endPt'] as const, POLY_KEYS = ['_props', 'verticesArr', 'closedFlag'] as const, POLY_KEYS_SD = ['_props', 'verticesArr', 'closedFlag', 'segDash'] as const, VERTEX_KEYS = ['point', 'bulge'];
const CIRCLE_KEYS = ['_props', 'centerPt', 'r'] as const, ARC_KEYS = ['_props', 'centerPt', 'r', 'sa', 'ea', 'isCw'] as const;
const SOLID_KEYS = ['_props', 'p1', 'p2', 'p3', 'p4'] as const, POINT_KEYS = ['_props', 'pos'] as const;
const HATCH_KEYS = ['_props', 'boundariesArr', 'hType', 'pattern', 'ang', 'scl'] as const, HATCH_KEYS_O = [...HATCH_KEYS, 'opaque'] as const;
const num = (v: unknown) => typeof v === 'number';   // 数か
/* 本体で CadLine になる形か */
function plainLine(e: unknown): boolean {
  return onlyKeys(e, LINE_KEYS) && xyOnly(e.startPt) && xyOnly(e.endPt);
}
/* 本体で同じ CadPolyline になる形か (頂点の数を返す。違えば -1) */
function plainPoly(e: unknown): number {
  // 【変更 0.2841】線種の模様を頂点ごとに始め直す印 (segDash、true だけ) は持ってもよい (pc の 2 のビットで渡す)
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
/* 本体で同じ CadHatch になる形か (境界の点の数を返す。違えば -1) */
function plainHatch(e: unknown): number {
  if (!(onlyKeys(e, HATCH_KEYS) || onlyKeys(e, HATCH_KEYS_O))) return -1;
  if (!num(e.hType) || !num(e.ang) || !num(e.scl) || typeof e.pattern !== 'string' || (e.opaque !== undefined && typeof e.opaque !== 'boolean')) return -1;
  if (!Array.isArray(e.boundariesArr)) return -1;
  let n = 0;
  for (const loop of e.boundariesArr as unknown[]) {
    if (!Array.isArray(loop)) return -1;
    for (const q of loop) if (!xyOnly(q)) return -1;
    n += loop.length;
  }
  return n;
}
/* e がまとめられる形なら種類 (PACK_KIND)、違えば -1 */
function kindOf(e: unknown): number {
  if (!e || typeof e !== 'object') return -1;
  const o = e as Plain;
  if (o.startPt !== undefined) return plainLine(e) ? 0 : -1;
  if (o.verticesArr !== undefined) return plainPoly(e) >= 0 ? 1 : -1;
  if (o.centerPt !== undefined) {
    if (o.sa === undefined) return onlyKeys(e, CIRCLE_KEYS) && xyOnly(o.centerPt) && num(o.r) ? 2 : -1;
    return onlyKeys(e, ARC_KEYS) && xyOnly(o.centerPt) && num(o.r) && num(o.sa) && num(o.ea) && typeof o.isCw === 'boolean' ? 3 : -1;
  }
  if (o.p1 !== undefined) return onlyKeys(e, SOLID_KEYS) && xyOnly(o.p1) && xyOnly(o.p2) && xyOnly(o.p3) && xyOnly(o.p4) ? 4 : -1;
  if (o.boundariesArr !== undefined) return plainHatch(e) >= 0 ? 6 : -1;
  if (o.pos !== undefined) return onlyKeys(e, POINT_KEYS) && xyOnly(o.pos) ? 5 : -1;
  return -1;
}
/* 属性の木の葉 (表の番号) の印 */
const PROPS_END = Symbol('props');
type XY = { x: number; y: number };   // 点
export const TransferPack = {
  /* doc の図形の並びの線・ポリライン・円・円弧・ソリッド・点・ハッチングを数の並びにまとめ、doc._shapePack に置く。まとめた図形の数を返す (試験・計測用) */
  apply(doc: unknown): number {
    const d = doc as Plain | null;
    if (!d || typeof d !== 'object') return 0;
    const cnt = [0, 0, 0, 0, 0, 0, 0];
    let nv = 0, nhv = 0, nhl = 0;
    // 【変更 0.5461】種類は 1 度だけ見て覚えておく (kinds)。0.5461 より前は数える時と詰める時の 2 度 kindOf を呼び、ポリラインの頂点・ハッチングの境界の点を 2 度見ていた
    const lists: unknown[][] = [], kinds: Int8Array[] = [], listed = new Set<unknown>();
    const add = (a: unknown) => {   // 並びを 1 度だけ集める
      if (!Array.isArray(a) || listed.has(a)) return;
      listed.add(a);
      lists.push(a);
      const ks = new Int8Array(a.length);
      kinds.push(ks);
      for (let i = 0; i < a.length; i++) {
        const e = a[i];
        const k = ks[i] = kindOf(e);
        if (k < 0) continue;
        cnt[k]++;
        if (k === 1) nv += ((e as Plain).verticesArr as unknown[]).length;
        else if (k === 6) { const b = (e as Plain).boundariesArr as unknown[][]; nhl += b.length; for (const l of b) nhv += l.length; }
      }
    };
    add(d._entities);
    if (d._blocks && typeof d._blocks === 'object') for (const k in d._blocks as Plain) add(((d._blocks as Plain)[k] as Plain | undefined)?.entitiesArr);
    if (Array.isArray(d._paperLayouts)) for (const pl of d._paperLayouts) add((pl as Plain | undefined)?.entitiesArr);
    const total = cnt.reduce((a, b) => a + b, 0);
    if (!total) return 0;
    const props: unknown[] = [], seen = new Map<unknown, number>();
    // 【変更 0.8321】同じ値の属性を、文字の鍵 (0.8320 までの propsKey) でなく、持ち物の名前と値をたどる木で探す。DXF・DWG は属性が図形ごとに別の入れ物
    //   (ハンドルが違う) なので、0.8320 までは図形ごとに鍵の文字 (数を文字にして継ぐ) を作り、詰める時間の 3〜4 割を占めた。
    //   木は持ち物の名前ごと・値ごとに枝を分ける (Map の鍵は値そのもの。文字の鍵と同じく、名前・型・値・並びの順がそろうものだけが同じになる)。
    //   色は値の鍵 (colorKey) を色の入れ物ごとに 1 度だけ作る (TransferShare で同じ値の色は同じ入れ物になっている)
    const root = new Map<unknown, unknown>(), colorKeys = new Map<unknown, string | null>();
    const propIndex = (p: Plain) => {   // 属性の番号 (同じ値の並びなら同じ番号)
      let i = seen.get(p);
      if (i === undefined) {
        let node: Map<unknown, unknown> | null = root;
        for (const k in p) {
          if (k === 'handle') continue;
          let v = p[k];
          if (k === 'color') {
            let ck = colorKeys.get(v);
            if (ck === undefined) { ck = colorKey(v); colorKeys.set(v, ck); }
            if (ck === null) { node = null; break; }
            v = ck;
          } else if (!PRIM.has(typeof v)) { node = null; break; }
          let kn = node.get(k) as Map<unknown, unknown> | undefined;
          if (!kn) node.set(k, kn = new Map());
          let vn = kn.get(v) as Map<unknown, unknown> | undefined;
          if (!vn) kn.set(v, vn = new Map());
          node = vn;
        }
        i = node ? node.get(PROPS_END) as number | undefined : undefined;
        if (i === undefined) { i = props.length; props.push(p); if (node) node.set(PROPS_END, i); }
        seen.set(p, i);
      }
      return i;
    };
    const [nl, np, nc, na, ns, nt, nh] = cnt;
    const lxy = new Float64Array(nl * 4), lpi = new Uint32Array(nl), lph: unknown[] = new Array(nl);
    const pv = new Float64Array(nv * 3), po = new Uint32Array(np + 1), pc = new Uint8Array(np), ppi = new Uint32Array(np), pph: unknown[] = new Array(np);
    const cv = new Float64Array(nc * 3), cpi = new Uint32Array(nc), cph: unknown[] = new Array(nc);
    const av = new Float64Array(na * 5), acw = new Uint8Array(na), api = new Uint32Array(na), aph: unknown[] = new Array(na);
    const sv = new Float64Array(ns * 8), spi = new Uint32Array(ns), sph: unknown[] = new Array(ns);
    const ptv = new Float64Array(nt * 2), ptpi = new Uint32Array(nt), ptph: unknown[] = new Array(nt);
    const hv = new Float64Array(nhv * 2), hlo = new Uint32Array(nhl + 1), hho = new Uint32Array(nh + 1), hs = new Float64Array(nh * 2), hm: unknown[] = new Array(nh * 2), ho = new Uint8Array(nh), hpi = new Uint32Array(nh), hph: unknown[] = new Array(nh);
    const ix = [0, 0, 0, 0, 0, 0, 0];
    let v = 0, hvi = 0, hli = 0;
    for (let li = 0; li < lists.length; li++) {
      const a = lists[li], ks = kinds[li];
      for (let i = 0; i < a.length; i++) {
        const e = a[i] as Plain;
        const kind = ks[i];
        if (kind < 0) continue;
        const p = e._props as Plain, pi = propIndex(p), h = p.handle, n = ix[kind]++;
        switch (kind) {
          case 0: {
            const s = e.startPt as XY, t = e.endPt as XY;
            lxy[n * 4] = s.x; lxy[n * 4 + 1] = s.y; lxy[n * 4 + 2] = t.x; lxy[n * 4 + 3] = t.y;
            lpi[n] = pi; lph[n] = h;
            break;
          }
          case 1: {
            po[n] = v;
            for (const q of e.verticesArr as { point: XY; bulge?: number }[]) { pv[v * 3] = q.point.x; pv[v * 3 + 1] = q.point.y; pv[v * 3 + 2] = q.bulge === undefined ? 0 : q.bulge; v++; }
            pc[n] = (e.closedFlag ? 1 : 0) | (e.segDash ? 2 : 0); ppi[n] = pi;   // 【変更 0.2841】2 = 頂点ごとに線種の模様を始め直す
            pph[n] = h;
            break;
          }
          case 2: { const c = e.centerPt as XY; cv[n * 3] = c.x; cv[n * 3 + 1] = c.y; cv[n * 3 + 2] = e.r as number; cpi[n] = pi; cph[n] = h; break; }
          case 3: {
            const c = e.centerPt as XY;
            av[n * 5] = c.x; av[n * 5 + 1] = c.y; av[n * 5 + 2] = e.r as number; av[n * 5 + 3] = e.sa as number; av[n * 5 + 4] = e.ea as number;
            acw[n] = e.isCw ? 1 : 0; api[n] = pi; aph[n] = h;
            break;
          }
          case 4: {
            const q = [e.p1, e.p2, e.p3, e.p4] as XY[];
            for (let m = 0; m < 4; m++) { sv[n * 8 + m * 2] = q[m].x; sv[n * 8 + m * 2 + 1] = q[m].y; }
            spi[n] = pi; sph[n] = h;
            break;
          }
          case 5: { const q = e.pos as XY; ptv[n * 2] = q.x; ptv[n * 2 + 1] = q.y; ptpi[n] = pi; ptph[n] = h; break; }
          case 6: {
            hho[n] = hli;
            for (const loop of e.boundariesArr as XY[][]) { hlo[hli++] = hvi; for (const q of loop) { hv[hvi * 2] = q.x; hv[hvi * 2 + 1] = q.y; hvi++; } }
            hs[n * 2] = e.ang as number; hs[n * 2 + 1] = e.scl as number; hm[n * 2] = e.hType; hm[n * 2 + 1] = e.pattern;
            ho[n] = e.opaque ? 1 : 0; hpi[n] = pi; hph[n] = h;
            break;
          }
        }
        a[i] = n * 8 + kind;
      }
    }
    po[np] = v; hlo[nhl] = hvi; hho[nh] = hli;
    d._shapePack = { props, lxy, lpi, lph, pv, po, pc, ppi, pph, cv, cpi, cph, av, acw, api, aph, sv, spi, sph, ptv, ptpi, ptph, hv, hlo, hho, hs, hm, ho, hpi, hph } satisfies ShapePack;
    return total;
  },
  /* postMessage で移す ArrayBuffer (無ければ空) */
  transferList(doc: unknown): ArrayBuffer[] {
    const p = (doc as Plain | null)?._shapePack as ShapePack | undefined;
    return p ? [p.lxy, p.lpi, p.pv, p.po, p.pc, p.ppi, p.cv, p.cpi, p.av, p.acw, p.api, p.sv, p.spi, p.ptv, p.ptpi, p.hv, p.hlo, p.hho, p.hs, p.ho, p.hpi].map(a => a.buffer as ArrayBuffer) : [];
  },
};
