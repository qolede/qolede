// =================================================================================================
// 【追加 0.10812】3D の形の計算の Worker (formats/ifc/mesh-tools-worker、芯は rust/kernels の mesh_cut.rs) を本体から使う口。
//   ・add: 描く三角形の束の写しを Worker へ (描くのと同じ頂点の並び)。
//   ・cut: 切る面ごとの切り口の線とふた。動かしている間に何度呼んでも、Worker が前の答えを返すまでは最後の頼みだけを残す (たまらない)。
//   ・ray: 画面の点から光線を当てた所 (押した面で切る・測る)。
//   ・【追加 0.10813】add で縁の線 (折れ目・開いた縁) も作って onEdges で返す。
// Worker が使えない・止まったときは何も返さない (断面は前と同じ「片側を描かない」だけになる)
// =================================================================================================
import ToolsWorker from './mesh-tools-worker.ts?worker&inline';
import { kernelsModule } from '../../../common/wasm/kernels';

export interface CutResult { lines: Float32Array; caps: Float32Array; cols: Uint8Array }   // 断面の切り口 (線・塗る面・色)
export interface RayHit { t: number; p: number[]; n: number[]; ord: number }   // 画面を押した所に当たった面 (距離・点・向き・物の順番)
type CutReq = { planes: Float64Array; flags: Uint8Array; caps: boolean; done: (r: CutResult | null) => void };   // 切り口の計算の頼み 1 つ

export class MeshTools {   // 切り口と、押した所の面を求める Worker の窓口
  w: Worker | null = null;
  full = false;           // 持てる三角形の上限を超えた (それより後の形は切り口を作らない)
  broken = '';            // Worker が止まった理由
  private seq = 0;
  private busy = false;
  private next: CutReq | null = null;
  private cutDone: ((r: CutResult | null) => void) | null = null;
  private rays = new Map<number, (h: RayHit | null) => void>();
  constructor() {
    try {
      this.w = new ToolsWorker();
      this.w.onmessage = e => this.onMsg(e.data);
      this.w.onerror = e => { this.fail('Worker: ' + (e.message || 'エラー')); e.preventDefault(); };
      this.w.onmessageerror = () => this.fail('Worker からの結果を受け取れませんでした');
      this.w.postMessage({ t: 'init', kernels: kernelsModule() });
    } catch (e) {
      this.fail(String((e as Error)?.message || e));
    }
  }
  get ok() { return !!this.w && !this.broken; }   // 計算の Worker が使えるか
  private fail(why: string, quiet = false) {   // Worker を使えないものとして印を付ける
    this.broken = why || 'エラー';
    if (!quiet) console.warn('3D の形の計算:', why);
    this.cutDone?.(null); this.cutDone = null;
    this.next?.done(null); this.next = null;
    for (const f of this.rays.values()) f(null);
    this.rays.clear();
    this.busy = false;
  }
  /* 描く三角形の束の写しを渡す (data と idx は写して送るので、呼んだ側は持ち続けてよい)。【変更 0.10813】edgeCos を渡すと、その束の縁の線も作る */
  add(data: ArrayBuffer, idx: Uint32Array, edgeCos?: number, key = 0) {
    if (!this.ok || (this.full && edgeCos === undefined)) return;
    this.w?.postMessage({ t: 'add', data, idx, edges: edgeCos, key });
  }
  /* 【追加 0.10813】縁の線ができたとき (key は add に渡した印、lines は 1 本 10 個の数) */
  onEdges: ((key: number, lines: Float32Array) => void) | null = null;
  /* 切り口の線とふたを頼む。前の頼みがまだなら、これを次の頼みとして残し、前に残していた頼みには null を返す */
  cut(planes: number[][], flags: Uint8Array, caps: boolean, done: (r: CutResult | null) => void) {
    if (!this.ok) { done(null); return; }
    const req: CutReq = { planes: new Float64Array(planes.flat()), flags: flags.slice(), caps, done };
    if (this.busy) { this.next?.done(null); this.next = req; return; }
    this.send(req);
  }
  private send(r: CutReq) {   // 切り口の計算を頼む
    this.busy = true;
    this.cutDone = r.done;
    this.w?.postMessage({ t: 'cut', seq: ++this.seq, planes: r.planes, flags: r.flags, caps: r.caps }, [r.planes.buffer, r.flags.buffer]);
  }
  /* 光線 (o + t·dir) を当てる */
  ray(o: number[], dir: number[], planes: number[][], flags: Uint8Array): Promise<RayHit | null> {
    if (!this.ok) return Promise.resolve(null);
    const seq = ++this.seq;
    return new Promise(res => {
      this.rays.set(seq, res);
      this.w?.postMessage({ t: 'ray', seq, o, dir, planes: new Float64Array(planes.flat()), flags: flags.slice() });
    });
  }
  // Worker からの知らせ (縁の線・ぶつかった点・切り口・失敗) を受ける
  private onMsg(d: { t: string; seq: number; key?: number; lines?: Float32Array; caps?: Float32Array; cols?: Uint8Array; hit?: RayHit | null; message?: string }) {
    if (d.t === 'full') { this.full = true; return; }
    if (d.t === 'edges') { this.onEdges?.(d.key ?? 0, d.lines as Float32Array); return; }
    if (d.t === 'err') { this.fail(d.message || 'エラー'); return; }
    if (d.t === 'ray') { const f = this.rays.get(d.seq); this.rays.delete(d.seq); f?.(d.hit ?? null); return; }
    if (d.t === 'cut') {
      const f = this.cutDone;
      this.cutDone = null;
      this.busy = false;
      f?.({ lines: d.lines as Float32Array, caps: d.caps as Float32Array, cols: d.cols as Uint8Array });
      const n = this.next;
      this.next = null;
      if (n) this.send(n);
    }
  }
  dispose() {   // Worker を止める
    this.w?.terminate();
    this.w = null;
    this.fail('閉じた', true);
  }
}
