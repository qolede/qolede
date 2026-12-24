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
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { webIfcGeokernelModule, webIfcGlueModule } from '../../../common/lib-patches.mjs';
import { IFC_GEOM_BATCH_VERTS, IFC_GEOM_SLICE_MS, IFC_GEOM_TRIS } from '../../../common/limits';
import type { IosElem } from '../../../ios/convert';
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9

type Vec<T> = { size(): number; get(i: number): T };
type Placed = { color: { x: number; y: number; z: number; w: number }; geometryExpressID: number; flatTransformation: number[] };
type Geometry = { GetVertexData(): number; GetVertexDataSize(): number; GetIndexData(): number; GetIndexDataSize(): number; delete(): void };
type Curve = { points: Vec<{ x: number; y: number; z: number }> };
interface WebIfcMod {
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
type ReserveStats = { chainsChecked?: number; chainsOpen?: number; chainsRedone?: number; chainsKeptGeokernel?: number; chainsKeptWebifc?: number; geokernelFails?: number };
const G = globalThis as unknown as { __morphBool?: MorphBool; __morphBoolStats?: ReserveStats & Record<string, unknown>; __morphBoolPrev?: unknown; __morphBoolLast?: unknown };
/** 【追加 0.3981】展開した同梱の部品 (接続部の文字・wasm・geokernel の文字。geokernel が展開できなければ null)。本体が作って Worker へ渡す */
export interface IfcGeomParts { glue: string; wasm: Uint8Array<ArrayBuffer>; geokernel: string | null }
type Loaded = { factory: (o: object) => Promise<WebIfcMod>; bin: Uint8Array; morph: MorphBool | null };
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
/** 予備の形の計算部品を使うか (試験で使わないときと比べる)。既定は使う */
let useReserve = true;
export function setIfcBooleanReserve(on: boolean) { useReserve = on; }   // 予備の形の計算部品を使うかを替える
/** 【追加 0.3981】予備を使うか (Worker へ同じ設定を渡す) */
export function ifcBooleanReserve() { return useReserve; }
/** wasm を起こす (試験からも呼ぶ) */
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
export interface IfcElem { id: number; ord: number; tris: number; box: [number, number, number, number, number, number] }
export interface IfcGeomSink {
  alive(): boolean;
  /** 描ける分がたまったら渡す。data と idx はここで手放す */
  batch(b: IfcBatch): void;
  /** 物 1 つの形ができた */
  element(e: IfcElem): void;
  progress(done: number, total: number): void;
}
export interface IfcGeomResult {
  elems: number; tris: number;
  empty: number[];      // 形にならなかった物 (線だけの形状など)
  failed: number[];     // 取り出しで例外になった物
  rest: number;         // 上限や wasm の停止で試さなかった物
  stopped: string;      // wasm が止まったときの知らせ
  lines: Float32Array[];   // 線形 (x, y, z の並び。高さが z)
  /** 【追加 0.1112】予備の形の計算部品の数え。checked: 調べた引き算のひと続き、open: そのうち開いた縁が残った、kept: 予備の結果を採った */
  reserve: { checked: number; open: number; kept: number } | null;
  /** 【追加 0.1128】web-ifc が原点へ寄せた分の行列 (高さが y の座標、列の順に 16 個)。IfcOpenShell で取り直した形を同じ所に置くのに使う */
  coord: number[] | null;
  /** 【追加 0.1128】IfcOpenShell で取り直して描いた物の数 (formats/ifc/ifc-view が書く) */
  ios?: number;
}

const yieldNow = yieldToMain;   // 【変更 0.3756】K9

// 頂点 (位置・法線・色) と三角形の番号を溜める入れ物。足りなくなれば倍に広げる
class Writer {
  cap = 1 << 14;
  data = new ArrayBuffer(this.cap * IFC_VERTEX_BYTES);
  f = new Float32Array(this.data);
  u = new Uint8Array(this.data);
  idx = new Uint32Array(this.cap * 3);
  nV = 0; nI = 0;
  alpha: boolean;
  private out: (b: IfcBatch) => void;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(alpha: boolean, out: (b: IfcBatch) => void) { this.alpha = alpha; this.out = out;}
  room(v: number, i: number) {   // 頂点 v 個・番号 i 個が入るようにする (1 回分を超えるなら先に渡す)
    if (this.nV && this.nV + v > IFC_GEOM_BATCH_VERTS) this.flush();
    if (this.nV + v > this.cap) {
      this.cap = Math.max(this.cap * 2, this.nV + v);
      const d = new ArrayBuffer(this.cap * IFC_VERTEX_BYTES);
      new Uint8Array(d).set(this.u.subarray(0, this.nV * IFC_VERTEX_BYTES));
      this.data = d; this.f = new Float32Array(d); this.u = new Uint8Array(d);
    }
    if (this.nI + i > this.idx.length) {
      const x = new Uint32Array(Math.max(this.idx.length * 2, this.nI + i));
      x.set(this.idx.subarray(0, this.nI));
      this.idx = x;
    }
  }
  flush() {   // ためた形を渡して空にする
    if (!this.nV) return;
    this.out({ data: this.data.slice(0, this.nV * IFC_VERTEX_BYTES), nV: this.nV, idx: this.idx.slice(0, this.nI), alpha: this.alpha });
    this.nV = 0; this.nI = 0;
  }
}

/** 形状を取り出す。ids は formats/ifc/ifc-read の products。読み止めたら (alive が偽) null。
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
  const opaque = new Writer(false, b => sink.batch(b)), trans = new Writer(true, b => sink.batch(b));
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
      if (!addElement(mod, model, ids[i], res, opaque, trans, sink)) res.empty.push(ids[i]);
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) { res.stopped = e.message || String(e); res.failed.push(ids[i]); i++; break; }
      console.warn('IFC の形状 #' + ids[i] + ':', e);
      res.failed.push(ids[i]);
    }
  }
  res.rest = ids.length - i;
  opaque.flush(); trans.flush();
  if (hasAlignment && !res.stopped) {
    try { res.lines = readAlignments(mod, model); } catch (e) { console.warn('IFC の線形:', e); }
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

// 【追加 0.699】法線に掛ける 3×3 (置き方の行列 t の線の部分 A の逆転置 A^-T。列の順に 9 個)。位置と同じ A を掛けると、
// 非一様な拡大 (IfcCartesianTransformationOperator3DnonUniform) のときに法線が面に垂直でなくなる (0.653 のレビューの X13)。
// 回転・鏡映では A^-T = A、一様な拡大では向きが同じなので、今までと同じ向きになる。A が潰れている (行列式がほぼ 0) ときは A のまま
export function ifcNormalMatrix(t: ArrayLike<number>): number[] {
  const a = [t[0], t[1], t[2]], b = [t[4], t[5], t[6]], c = [t[8], t[9], t[10]];
  // 3 次元のベクトルの外積
  const cr = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const bc = cr(b, c), ca = cr(c, a), ab = cr(a, b);
  const det = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
  const scale = Math.max(Math.hypot(...a), Math.hypot(...b), Math.hypot(...c));
  if (!(Math.abs(det) > 1e-12 * scale * scale * scale)) return [...a, ...b, ...c];
  return [...bc, ...ca, ...ab].map(v => v / det);
}
// 【変更 0.699】物 1 つの形を、いったん物ごとの置き場で作り終えてから共有の Writer へ移す。0.680 までは形状ごとに Writer へ書いたので、
// 2 つ目の形状の取り出しで例外になると、1 つ目の三角形が Writer に残り、次の物の通し番号 (ord) を持って描かれ、選択もいっしょに光った。
// 三角形の数もバッチと集計で食い違った (0.653 のレビューの X14)。形状と flat mesh は失敗しても必ず手放す
interface IfcPart { w: Writer; nv: number; ni: number; verts: ArrayBuffer; idx: Uint32Array }
// IFC の物 1 つの形を三角形にして、不透明か半透明かで分けて溜める
function addElement(mod: WebIfcMod, model: number, id: number, res: IfcGeomResult, opaque: Writer, trans: Writer, sink: IfcGeomSink) {
  const fm = mod.GetFlatMesh(model, id, true);
  const box: IfcElem['box'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const ord = res.elems;
  let tris = 0;
  const parts: IfcPart[] = [];
  try {
    const n = fm.geometries.size();
    for (let g = 0; g < n; g++) {
      const pg = fm.geometries.get(g);
      const geom = mod.GetGeometry(model, pg.geometryExpressID);
      try {
        const nv = geom.GetVertexDataSize() / 6, ni = geom.GetIndexDataSize();
        if (!nv || !ni) continue;
        const c = pg.color, t = pg.flatTransformation, m = ifcNormalMatrix(t);
        const verts = new ArrayBuffer(nv * IFC_VERTEX_BYTES), f = new Float32Array(verts), u = new Uint8Array(verts);
        const src = mod.HEAPF32, si = mod.HEAPU32;
        let s = geom.GetVertexData() / 4, o = 0, b = 24;
        const cr = Math.round(c.x * 255), cg = Math.round(c.y * 255), cb = Math.round(c.z * 255), ca = Math.round(c.w * 255);
        for (let v = 0; v < nv; v++, s += 6, o += 8, b += IFC_VERTEX_BYTES) {
          const x = src[s], y = src[s + 1], z = src[s + 2], nx = src[s + 3], ny = src[s + 4], nz = src[s + 5];
          const X = t[0] * x + t[4] * y + t[8] * z + t[12], Y = t[1] * x + t[5] * y + t[9] * z + t[13], Z = t[2] * x + t[6] * y + t[10] * z + t[14];
          const px = X, py = -Z, pz = Y;
          f[o] = px; f[o + 1] = py; f[o + 2] = pz;
          f[o + 3] = m[0] * nx + m[3] * ny + m[6] * nz;
          f[o + 4] = -(m[2] * nx + m[5] * ny + m[8] * nz);
          f[o + 5] = m[1] * nx + m[4] * ny + m[7] * nz;
          u[b] = cr; u[b + 1] = cg; u[b + 2] = cb; u[b + 3] = ca;
          f[o + 7] = ord;
          if (px < box[0]) box[0] = px; if (py < box[1]) box[1] = py; if (pz < box[2]) box[2] = pz;
          if (px > box[3]) box[3] = px; if (py > box[4]) box[4] = py; if (pz > box[5]) box[5] = pz;
        }
        const ip = geom.GetIndexData() / 4;
        parts.push({ w: c.w < 0.999 ? trans : opaque, nv, ni, verts, idx: si.slice(ip, ip + ni) });
        tris += ni / 3;
      } finally { geom.delete(); }
    }
  } finally { if (fm.delete) fm.delete(); }
  if (!tris) return false;
  for (const pt of parts) {
    const w = pt.w;
    w.room(pt.nv, pt.ni);
    const base = w.nV;
    w.u.set(new Uint8Array(pt.verts), base * IFC_VERTEX_BYTES);
    for (let k = 0; k < pt.ni; k++) w.idx[w.nI + k] = base + pt.idx[k];
    w.nI += pt.ni; w.nV += pt.nv;
  }
  res.elems++;
  res.tris += tris;
  sink.element({ id, ord, tris, box });
  return true;
}

/** 【追加 0.1128】IfcOpenShell で取り直した物 (src/ios/convert の IosElem) を、web-ifc の物の後ろの通し番号 (ord) で描く形にして渡す。
 *  頂点の並びは web-ifc の物と同じ (位置 3f・法線 3f・色 4ub・通し番号 1f)。渡した物の数と三角形の数を返す */
export function addReserveElems(list: IosElem[], firstOrd: number, sink: IfcGeomSink) {
  const opaque = new Writer(false, b => sink.batch(b)), trans = new Writer(true, b => sink.batch(b));
  let ord = firstOrd, tris = 0;
  for (const e of list) {
    if (!e.tris) continue;
    const box: IfcElem['box'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const pt of e.parts) {
      const w = pt.alpha ? trans : opaque, nv = pt.pos.length / 3;
      w.room(nv, nv);
      const base = w.nV;
      for (let v = 0; v < nv; v++) {
        const o = (base + v) * 8, b = (base + v) * IFC_VERTEX_BYTES + 24;
        const x = pt.pos[v * 3], y = pt.pos[v * 3 + 1], z = pt.pos[v * 3 + 2];
        w.f[o] = x; w.f[o + 1] = y; w.f[o + 2] = z;
        w.f[o + 3] = pt.nrm[v * 3]; w.f[o + 4] = pt.nrm[v * 3 + 1]; w.f[o + 5] = pt.nrm[v * 3 + 2];
        w.u.set(pt.rgba.subarray(v * 4, v * 4 + 4), b);
        w.f[o + 7] = ord;
        w.idx[w.nI + v] = base + v;
        if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (z < box[2]) box[2] = z;
        if (x > box[3]) box[3] = x; if (y > box[4]) box[4] = y; if (z > box[5]) box[5] = z;
      }
      w.nI += nv; w.nV += nv;
    }
    sink.element({ id: e.id, ord, tris: e.tris, box });
    ord++; tris += e.tris;
  }
  opaque.flush(); trans.flush();
  return { elems: ord - firstOrd, tris };
}

// 線形は面にならない (IfcAlignment は形を持たない) ので、web-ifc が計算した 3D の線を重ねる。
// 線の点は「原点へ寄せた分」は入っているが、線形自身の置き場所 (ObjectPlacement) が入っていない。形と揃うよう、ここで掛ける。
// 置き場所の行列は高さが z の座標 (ファイルのまま) なので、いったん寄せる前の z の座標に戻して掛ける
function readAlignments(mod: WebIfcMod, model: number) {
  const out: Float32Array[] = [];
  const list = mod.GetAllAlignments(model);
  for (let a = 0; a < list.size(); a++) {
    const al = list.get(a);
    const curves = al.Absolute.curves, c0 = mod.GetCoordinationMatrix(model), w = mod.GetWorldTransformMatrix(model, al.PlacementExpressId);
    const cx = c0[12], cy = c0[13], cz = c0[14];
    for (let c = 0; c < curves.size(); c++) {
      const pts = curves.get(c).points;
      const n = pts.size();
      if (n < 2) continue;
      const d = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const p = pts.get(i);
        const x = p.x - cx, y = -(p.z - cz), z = p.y - cy;   // 高さが z の、寄せる前の座標
        const X = w[0] * x + w[4] * y + w[8] * z + w[12], Y = w[1] * x + w[5] * y + w[9] * z + w[13], Z = w[2] * x + w[6] * y + w[10] * z + w[14];
        d[i * 3] = X + cx; d[i * 3 + 1] = Y - cz; d[i * 3 + 2] = Z + cy;
      }
      out.push(d);
    }
  }
  return out;
}

/** 最初に見せる範囲。形の大半から遠く離れた小さな物 (原点や測地基準の印など) があると全体が点になるので、
 *  三角形の 95 % を占める物の範囲が全体の 3 分の 1 より小さいときだけ、その範囲を返す。それ以外は null (全体を見せる) */
export function mainBox(elems: IfcElem[]): number[] | null {
  if (elems.length < 3) return null;
  const mid = (i: number) => {   // 三角形の数で重みを付けた中央
    const s = elems.map(e => [(e.box[i] + e.box[i + 3]) / 2, e.tris]).sort((a, b) => a[0] - b[0]);
    const half = s.reduce((a, x) => a + x[1], 0) / 2;
    let c = 0;
    for (const x of s) { c += x[1]; if (c >= half) return x[0]; }
    return 0;
  };
  const m = [mid(0), mid(1), mid(2)];
  const near = elems.map(e => ({ e, d: Math.hypot((e.box[0] + e.box[3]) / 2 - m[0], (e.box[1] + e.box[4]) / 2 - m[1], (e.box[2] + e.box[5]) / 2 - m[2]) })).sort((a, b) => a.d - b.d);
  const total = elems.reduce((a, e) => a + e.tris, 0);
  const all = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], box = all.slice();
  let c = 0;
  const widen = (b: number[], x: number[]) => { for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], x[i]); b[i + 3] = Math.max(b[i + 3], x[i + 3]); } };   // 範囲 b を x を含むまで広げる
  for (const n of near) {
    widen(all, n.e.box);
    if (c < total * 0.95) widen(box, n.e.box);
    c += n.e.tris;
  }
  const size = (b: number[]) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);   // 範囲の対角の長さ
  return size(box) * 3 < size(all) ? box : null;
}
