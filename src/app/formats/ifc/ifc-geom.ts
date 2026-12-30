// =================================================================================================
// 【追加 0.590】IFC の形状の取り出し (web-ifc の wasm。IFC を開いたときに初めて展開する)。描くのは formats/ifc/ifc-gl
//
//   ・web-ifc の全スキーマの JS (約 5.6 MB) は読まない。接続部と wasm だけを同梱し、wasm の関数を直に呼ぶ。作り方は tools/webifc-pack.mjs。
//   ・物ごとに GetFlatMesh を呼び、IFC_GEOM_SLICE_MS ごとに進み具合を知らせる。StreamAllMeshes は同じ処理を一度に回すだけで、
//     途中で手を離せない (物の一覧は formats/ifc/ifc-read の products で、開口と空間を除くところも同じにしてある)。
//   ・【変更 0.3981】画面では Worker (formats/ifc/ifc-geom-worker) の中で回す (formats/ifc/ifc-geom-run)。0.3961 までは本体で回し、
//     wasm の 1 回の呼び出し (OpenModel と、大きな 1 物) の間は画面が止まった (30〜50 MB の IFC で合計 2.3 秒、1 回最長 0.7 秒)。
//     web-ifc 0.0.81 の接続部は Worker も受け付ける (globalThis.WorkerGlobalScope を見る)。
//   ・同梱の部品 (?pack) は本体でしか読めないので、ここは展開した文字とバイト (IfcGeomParts) を受け取る。展開は formats/ifc/ifc-geom-run。
//   ・物 1 つの失敗は数えて次へ進む。wasm 自体が止まったら、そこまでの形を残して知らせる。
//   ・ファイルごとに wasm を起こし直す。wasm のメモリは縮まないので、大きな IFC の後で持ち続けないように。
// 座標: web-ifc は高さが y の座標で返す。Gl3d に合わせて高さを z にする (x, y, z) → (x, -z, y)。
// 画面の部品を読まない (試験と Worker から直に呼ぶ)。
// =================================================================================================
import { bundled, bundledDataUrl, importBundled } from '../../../common/wasm/bundled-code';
import { webIfcGeokernelModule, webIfcGlueModule } from '../../../common/lib-patches.mjs';
import { IFC_GEOM_BATCH_VERTS, IFC_GEOM_SLICE_MS, IFC_GEOM_TRIS } from '../../../common/limits';
import type { IosElem } from '../../../ios/convert';
import { type KernelsExports, openKernels, takeF64, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.11943】束の組み立て (ifc/geom.rs)
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9

type Vec<T> = { size(): number; get(i: number): T };   // web-ifc の並び
type Placed = { color: { x: number; y: number; z: number; w: number }; geometryExpressID: number; flatTransformation: number[] };   // web-ifc の、置いた形 1 つ (色・形の番号・変換)
type Geometry = { GetVertexData(): number; GetVertexDataSize(): number; GetIndexData(): number; GetIndexDataSize(): number; delete(): void };   // web-ifc の三角形の置き場 (使い終わったら delete)
type Curve = { points: Vec<{ x: number; y: number; z: number }> };   // web-ifc の線
interface WebIfcMod {   // web-ifc の接続部のうち使う口
  HEAPU8: Uint8Array; HEAPF32: Float32Array; HEAPU32: Uint32Array;
  SetLogLevel(n: number): void;
  OpenModel(s: object, read: (dest: number, off: number, size: number) => number): number;
  CloseModel(id: number): void;
  GetFlatMesh(id: number, expressId: number, scale: boolean): { geometries: Vec<Placed>; delete?(): void };   // 形 1 つを三角形にする
  GetGeometry(id: number, geomId: number): Geometry;
  GetAllAlignments(id: number): Vec<{ PlacementExpressId: number; Absolute: { curves: Vec<Curve> } }>;   // 線形 (道路の中心線など) をすべて取り出す
  GetCoordinationMatrix(id: number): number[];
  GetWorldTransformMatrix(id: number, placement: number): number[];
}

// 【追加 0.1112】予備の形の計算部品 geokernel (web-ifc 0.0.79 から同梱。MPL-2.0)。web-ifc は引き算 (開口・切り取り) と足し算の
//   ひと続きを自分で計算した後、結果に開いた縁 (穴) が残ったときだけ、globalThis.__morphBool の関数でやり直し、開いた縁の
//   少ない方を採る (同じならweb-ifc の方)。IfcAPI.Init はこの関数を既定で置くが、Qolédé は IfcAPI を通らずに wasm を直に呼ぶので、
//   0.1111 まではやり直しが一度も働かず、壁の開口などで面が抜けたままだった。IfcAPI.Init と同じ関数をここで置く。
//   読み込みに失敗したら置かずに続ける (0.1111 までと同じ形)。数え (__morphBoolStats) は IfcGeomResult.reserve に写す
type MorphBool = (op: string, a: object, b: object, o: object) => object;
type ReserveStats = { chainsChecked?: number; chainsOpen?: number; chainsRedone?: number; chainsKeptGeokernel?: number; chainsKeptWebifc?: number; geokernelFails?: number };   // 予備の形の計算の数え
const G = globalThis as unknown as { __morphBool?: MorphBool; __morphBoolStats?: ReserveStats & Record<string, unknown>; __morphBoolPrev?: unknown; __morphBoolLast?: unknown };
/* 【追加 0.3981】展開した同梱の部品 (接続部の文字・wasm・geokernel の文字。geokernel が展開できなければ null)。本体が作って Worker へ渡す */
export interface IfcGeomParts { glue: string; wasm: Uint8Array<ArrayBuffer>; geokernel: string | null }
type Loaded = { factory: (o: object) => Promise<WebIfcMod>; bin: Uint8Array; morph: MorphBool | null };   // 読み込んだ web-ifc の部品
const loaded = new WeakMap<IfcGeomParts, Promise<Loaded>>();
async function loadGeokernel(src: string | null): Promise<MorphBool | null> {   // 予備の計算部品 geokernel の関数を読み込む (読めなければ null)
  if (src === null) return null;
  try {
    const gk = (await importBundled(bundledDataUrl(bundled(webIfcGeokernelModule(src))))).default as { webifcBool?: MorphBool };
    const f = gk?.webifcBool;
    return typeof f === 'function' ? (op, a, b, o) => f(op, a, b, o) : null;
  } catch (e) {
    console.warn('IFC の予備の形の計算部品 (geokernel) を読めませんでした:', e);
    return null;
  }
}
function loadParts(parts: IfcGeomParts) {   // web-ifc の部品を読み込む (同じ parts なら使い回し、失敗したら忘れる)
  let p = loaded.get(parts);
  if (!p) {
    p = (async () => {
      const [m, morph] = await Promise.all([importBundled(bundledDataUrl(bundled(webIfcGlueModule(parts.glue)))), loadGeokernel(parts.geokernel)]);
      return { factory: m.default, bin: parts.wasm, morph };
    })();
    loaded.set(parts, p);
    p.catch(() => loaded.delete(parts));
  }
  return p;
}
/* 予備の形の計算部品を使うか (試験で使わないときと比べる)。既定は使う */
let useReserve = true;
export function setIfcBooleanReserve(on: boolean) { useReserve = on; }   // 予備の形の計算部品を使うかを替える
/* 【追加 0.3981】予備を使うか (Worker へ同じ設定を渡す) */
export function ifcBooleanReserve() { return useReserve; }
/* wasm を起こす (試験からも呼ぶ) */
async function startWebIfc(parts: IfcGeomParts): Promise<WebIfcMod> {
  const { factory, bin, morph } = await loadParts(parts);
  G.__morphBool = useReserve && morph ? morph : undefined;
  G.__morphBoolStats = undefined; G.__morphBoolPrev = undefined; G.__morphBoolLast = undefined;
  const mod = await factory({ noInitialRun: true, wasmBinary: bin });
  mod.SetLogLevel(6);   // 形にできない物の知らせは数えて画面に出すので、コンソールには出さない
  return mod;
}
// web-ifc-api.js の CreateSettings の既定と同じ。原点へ寄せるのだけ変える (平面直角座標の大きな値で Float32 の桁が足りないので)
const SETTINGS = {
  ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: true, COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: 12, TAPE_SIZE: 67108864, MEMORY_LIMIT: 2147483648,
  LINEWRITER_BUFFER: 1e4, TOLERANCE_PLANE_INTERSECTION: 1e-4, TOLERANCE_PLANE_DEVIATION: 1e-4, TOLERANCE_BACK_DEVIATION_DISTANCE: 1e-4,
  TOLERANCE_INSIDE_OUTSIDE_PERIMETER: 1e-10, TOLERANCE_SCALAR_EQUALITY: 1e-4, PLANE_REFIT_ITERATIONS: 1, BOOLEAN_UNION_THRESHOLD: 150,
  EXPORT_POLYLINES: false,   // 【追加 0.949】web-ifc 0.0.80 で足された欄 (形の無い物の線・点を出すか)。既定と同じく出さない。欄が無いと wasm が例外を投げる
};

export const IFC_VERTEX_BYTES = 32;   // 位置 3f・法線 3f・色 4ub・物の通し番号 1f
export interface IfcBatch { data: ArrayBuffer; nV: number; idx: Uint32Array; alpha: boolean; uv?: Float32Array; tex?: number }   // 【変更 0.2062】uv・tex は 3D メッシュの貼る画像 (IFC は使わない)
export interface IfcElem { id: number; ord: number; tris: number; box: [number, number, number, number, number, number] }   // 形のできた物 1 つ (三角形の数と範囲)
export interface IfcGeomSink {   // できた形の受け取り手
  alive(): boolean;
  /* 描ける分がたまったら渡す。data と idx はここで手放す */
  batch(b: IfcBatch): void;
  /* 物 1 つの形ができた */
  element(e: IfcElem): void;
  progress(done: number, total: number): void;
}
export interface IfcGeomResult {   // 形の取り出しの結果
  elems: number; tris: number;
  empty: number[];      // 形にならなかった物 (線だけの形状など)
  failed: number[];     // 取り出しで例外になった物
  rest: number;         // 上限や wasm の停止で試さなかった物
  stopped: string;      // wasm が止まったときの知らせ
  lines: Float32Array[];   // 線形 (x, y, z の並び。高さが z)
  /* 【追加 0.1112】予備の形の計算部品の数え。checked: 調べた引き算のひと続き、open: そのうち開いた縁が残った、kept: 予備の結果を採った */
  reserve: { checked: number; open: number; kept: number } | null;
  /* 【追加 0.1128】web-ifc が原点へ寄せた分の行列 (高さが y の座標、列の順に 16 個)。IfcOpenShell で取り直した形を同じ所に置くのに使う */
  coord: number[] | null;
  /* 【追加 0.1128】IfcOpenShell で取り直して描いた物の数 (formats/ifc/ifc-view が書く) */
  ios?: number;
}

const yieldNow = yieldToMain;   // 【変更 0.3756】K9

// 【変更 0.11943】頂点と三角形の番号の束の組み立て (0.11942 までの Writer・ifcNormalMatrix) は rust/kernels の ifc_geom.rs。ここは web-ifc の置き場から
//   部品の置き場へ写し、できた束を受け取って渡すだけ
/* 溜めた束 a (0 不透明・1 半透明) を受け取って渡す (空なら何もしない) */
function takeBatch(k: KernelsExports, a: number, sink: IfcGeomSink) {
  const nV = k.ifc_geom_out(a, 0) >>> 0;
  if (!nV) return;
  const v = k.ifc_geom_out(a, 1) >>> 0, nI = k.ifc_geom_out(a, 2) >>> 0, i = k.ifc_geom_out(a, 3) >>> 0, mem = k.memory.buffer;
  const data = mem.slice(v, v + nV * IFC_VERTEX_BYTES) as ArrayBuffer, idx = new Uint32Array(mem, i, nI).slice();
  k.ifc_geom_clear(a);
  sink.batch({ data, nV, idx, alpha: a === 1 });
}
/* 部品に入れ終えた物 1 つを束に移し (いっぱいになる束は先に渡す)、物の範囲を返す */
function commitElem(k: KernelsExports, sink: IfcGeomSink): IfcElem['box'] {
  for (let p = 0, n = k.ifc_geom_parts(); p < n; p++) {
    const full = k.ifc_geom_full(p);
    if (full >= 0) takeBatch(k, full, sink);
    k.ifc_geom_commit(p);
  }
  return Array.from(new Float64Array(k.memory.buffer, k.ifc_geom_box() >>> 0, 6)) as IfcElem['box'];
}

/* 形状を取り出す。ids は formats/ifc/ifc-read の products。読み止めたら (alive が偽) null。
 *  【変更 0.3981】部品 (parts) を受け取る (Worker でも動かすため)。本体で部品の展開から行うのは formats/ifc/ifc-geom-run の readIfcGeometry */
export async function readIfcGeometryWith(parts: IfcGeomParts, bytes: Uint8Array, ids: number[], hasAlignment: boolean, sink: IfcGeomSink): Promise<IfcGeomResult | null> {
  const mod = await startWebIfc(parts);
  if (!sink.alive()) return null;
  sink.progress(0, ids.length);
  await yieldNow();
  if (!sink.alive()) return null;
  const model = mod.OpenModel(SETTINGS, (dest, off, size) => {
    const n = Math.max(0, Math.min(bytes.byteLength - off, size));
    mod.HEAPU8.set(bytes.subarray(off, off + n), dest);
    return n;
  });
  if (model < 0) throw new Error('web-ifc がファイルを開けませんでした');
  const res: IfcGeomResult = { elems: 0, tris: 0, empty: [], failed: [], rest: 0, stopped: '', lines: [], reserve: null, coord: null };
  const k = openKernels();   // このファイルの間だけ使う部品 (大きくなったメモリーごと、終われば捨てる)
  k.ifc_geom_begin(IFC_GEOM_BATCH_VERTS);
  const arg = k.alloc8(160) >>> 0;   // 置き方の行列と色 (数 20 個)
  let t0 = performance.now();
  let i = 0;
  for (; i < ids.length; i++) {
    if (performance.now() - t0 > IFC_GEOM_SLICE_MS) {
      sink.progress(i, ids.length);
      await yieldNow();
      if (!sink.alive()) { closeModel(mod, model); return null; }
      t0 = performance.now();
    }
    if (res.tris >= IFC_GEOM_TRIS) break;
    try {
      if (!addElement(mod, k, arg, model, ids[i], res, sink)) res.empty.push(ids[i]);
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) { res.stopped = e.message || String(e); res.failed.push(ids[i]); i++; break; }
      console.warn('IFC の形状 #' + ids[i] + ':', e);
      res.failed.push(ids[i]);
    }
  }
  res.rest = ids.length - i;
  takeBatch(k, 0, sink); takeBatch(k, 1, sink);
  if (hasAlignment && !res.stopped) {
    try { res.lines = readAlignments(mod, model, k); } catch (e) { console.warn('IFC の線形:', e); }
  }
  if (!res.stopped) {
    try { res.coord = Array.from(mod.GetCoordinationMatrix(model)); } catch { /* 寄せた分が取れなければ予備の取り直しはしない */ }
  }
  sink.progress(ids.length, ids.length);
  closeModel(mod, model);
  const st = G.__morphBoolStats;
  if (G.__morphBool) res.reserve = { checked: st?.chainsChecked || 0, open: st?.chainsOpen || 0, kept: st?.chainsKeptGeokernel || 0 };
  G.__morphBoolPrev = undefined; G.__morphBoolLast = undefined;   // 大きな形を持ち続けない
  return res;
}
const closeModel = (mod: WebIfcMod, model: number) => { try { mod.CloseModel(model); } catch { /* 止まった wasm は閉じられない。捨てるので構わない */ } };   // 開いたモデルを閉じる

// 【変更 0.699】物 1 つの形を、いったん物ごとの置き場で作り終えてから共有の束へ移す。0.680 までは形状ごとに束へ書いたので、
// 2 つ目の形状の取り出しで例外になると、1 つ目の三角形が束に残り、次の物の通し番号 (ord) を持って描かれ、選択もいっしょに光った。
// 三角形の数もバッチと集計で食い違った (0.653 のレビューの X14)。形状と flat mesh は失敗しても必ず手放す
// 【変更 0.11943】頂点の計算 (置き方・法線の逆転置・色・範囲) は部品の ifc_geom_part。途中で失敗した物の部分は次の ifc_geom_elem が捨てる
// IFC の物 1 つの形を三角形にして、不透明か半透明かで分けて溜める
function addElement(mod: WebIfcMod, k: KernelsExports, arg: number, model: number, id: number, res: IfcGeomResult, sink: IfcGeomSink) {
  const fm = mod.GetFlatMesh(model, id, true);
  const ord = res.elems;
  let tris = 0;
  k.ifc_geom_elem();
  try {
    const n = fm.geometries.size();
    for (let g = 0; g < n; g++) {
      const pg = fm.geometries.get(g);
      const geom = mod.GetGeometry(model, pg.geometryExpressID);
      try {
        const nf = geom.GetVertexDataSize(), ni = geom.GetIndexDataSize();
        if (!nf || !ni) continue;
        const c = pg.color, v = geom.GetVertexData() / 4, x = geom.GetIndexData() / 4;
        const pv = k.ifc_geom_in(nf, ni) >>> 0, px = k.ifc_geom_in_idx() >>> 0;
        new Float32Array(k.memory.buffer, pv, nf).set(mod.HEAPF32.subarray(v, v + nf));
        new Uint32Array(k.memory.buffer, px, ni).set(mod.HEAPU32.subarray(x, x + ni));
        const m = new Float64Array(k.memory.buffer, arg, 20);
        for (let i = 0; i < 16; i++) m[i] = pg.flatTransformation[i];
        m[16] = c.x; m[17] = c.y; m[18] = c.z; m[19] = c.w;
        k.ifc_geom_part(ord, arg);
        tris += ni / 3;
      } finally { geom.delete(); }
    }
  } finally { if (fm.delete) fm.delete(); }
  if (!tris) return false;
  const box = commitElem(k, sink);
  res.elems++;
  res.tris += tris;
  sink.element({ id, ord, tris, box });
  return true;
}

/* 【追加 0.1128】IfcOpenShell で取り直した物 (src/ios/convert の IosElem) を、web-ifc の物の後ろの通し番号 (ord) で描く形にして渡す。
 *  頂点の並びは web-ifc の物と同じ (位置 3f・法線 3f・色 4ub・通し番号 1f)。渡した物の数と三角形の数を返す */
export function addReserveElems(list: IosElem[], firstOrd: number, sink: IfcGeomSink) {
  return withKernels((k, put) => {
    let ord = firstOrd, tris = 0;
    const at = (a: Float32Array | Uint8Array) => put(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).ptr;   // 並びを部品に置いて、その場所を返す
    k.ifc_geom_begin(IFC_GEOM_BATCH_VERTS);
    try {
      for (const e of list) {
        if (!e.tris) continue;
        k.ifc_geom_elem();
        for (const pt of e.parts) k.ifc_geom_reserve(ord, at(pt.pos), at(pt.nrm), at(pt.rgba), pt.pos.length / 3, pt.alpha ? 1 : 0);
        sink.element({ id: e.id, ord, tris: e.tris, box: commitElem(k, sink) });
        ord++; tris += e.tris;
      }
      takeBatch(k, 0, sink); takeBatch(k, 1, sink);
    } finally { k.ifc_geom_free(); }
    return { elems: ord - firstOrd, tris };
  });
}

// 線形は面にならない (IfcAlignment は形を持たない) ので、web-ifc が計算した 3D の線を重ねる。
// 線の点は「原点へ寄せた分」は入っているが、線形自身の置き場所 (ObjectPlacement) が入っていない。形と揃うよう、ここで掛ける。
// 置き場所の行列は高さが z の座標 (ファイルのまま) なので、いったん寄せる前の z の座標に戻して掛ける
// 【変更 0.11943】掛ける計算は部品の ifc_geom_align。ここは web-ifc の点を部品の置き場へ写す
function readAlignments(mod: WebIfcMod, model: number, k: KernelsExports) {
  const out: Float32Array[] = [];
  const list = mod.GetAllAlignments(model);
  for (let a = 0; a < list.size(); a++) {
    const al = list.get(a);
    const curves = al.Absolute.curves, c0 = mod.GetCoordinationMatrix(model), w = mod.GetWorldTransformMatrix(model, al.PlacementExpressId);
    for (let c = 0; c < curves.size(); c++) {
      const pts = curves.get(c).points;
      const n = pts.size();
      if (n < 2) continue;
      const bytes = (n * 3 + 19) * 8, at = k.alloc8(bytes) >>> 0, f = new Float64Array(k.memory.buffer, at, n * 3 + 19);
      for (let i = 0; i < n; i++) { const p = pts.get(i); f[i * 3] = p.x; f[i * 3 + 1] = p.y; f[i * 3 + 2] = p.z; }
      for (let i = 0; i < 3; i++) f[n * 3 + i] = c0[12 + i];
      for (let i = 0; i < 16; i++) f[n * 3 + 3 + i] = w[i];
      k.ifc_geom_align(at, n, at + n * 24, at + n * 24 + 24);
      out.push(new Float32Array(k.memory.buffer, at, n * 3).slice());
      k.free8(at, bytes);
    }
  }
  return out;
}

/* 最初に見せる範囲。形の大半から遠く離れた小さな物 (原点や測地基準の印など) があると全体が点になるので、
 *  三角形の 95 % を占める物の範囲が全体の 3 分の 1 より小さいときだけ、その範囲を返す。それ以外は null (全体を見せる) */
export function mainBox(elems: IfcElem[]): number[] | null {
  // 【変更 0.11943】計算は rust/kernels の ifc/geom.rs (ifc_geom_main_box)
  if (elems.length < 3) return null;
  const f = new Float64Array(elems.length * 7);
  elems.forEach((e, i) => { f.set(e.box, i * 7); f[i * 7 + 6] = e.tris; });
  return withKernels((k, put) => (k.ifc_geom_main_box(put(new Uint8Array(f.buffer)).ptr, elems.length) ? Array.from(takeF64(k)) : null));
}
