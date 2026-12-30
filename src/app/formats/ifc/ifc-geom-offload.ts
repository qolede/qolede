// =================================================================================================
// 【追加 0.3981】IFC の形状の取り出し (formats/ifc/ifc-geom) を、同梱の部品を展開して Worker (formats/ifc/ifc-geom-worker) で回す本体側
// (59 回目のレビュー、速さ)。0.3961 までは本体で回し、30〜50 MB の IFC で画面が合計 2.3 秒 (1 回最長 0.7 秒) 止まった。
//   ・部品 (接続部・wasm・geokernel) は本体で 1 回だけ展開して覚え、ファイルごとに写しを渡す (Worker はファイルごとに起こして捨てる。
//     wasm のメモリは縮まないので、Worker を止めて手放す)。
//   ・ファイルは File (Blob) のまま渡し、Worker が読む (本体に 2 つ目の写しを作らない)。
//   ・Worker から来る順は本体で回したときと同じ: 物 (element) をためておき、描く分 (batch)・進み具合・終わりの前に渡す。
//   ・読み止めたら (alive が偽) Worker を止めて null。Worker を起こせない所 (試験など) と、起こした Worker が受け取る前に落ちたときは本体で回す。
// 画面の部品を読まない。
// =================================================================================================
import glueGz from '../../../vendor/webifc/web-ifc.glue.br.b64.txt?pack';
import wasmGz from '../../../vendor/webifc/web-ifc.wasm.br.b64.txt?pack';
import geokernelGz from '../../../vendor/webifc/web-ifc.geokernel.br.b64.txt?pack';
import IfcGeomWorker from './ifc-geom-worker.ts?worker&inline';
import { unpackGzipBase64 } from '../../../common/wasm/base64';
import { kernelsModule } from '../../../common/wasm/kernels';   // 【追加 0.11943】
import { ignored } from '../../../common/ignore';
import { type IfcBatch, type IfcElem, type IfcGeomParts, type IfcGeomResult, type IfcGeomSink, ifcBooleanReserve, readIfcGeometryWith } from './ifc-geom';

let partsPromise: Promise<IfcGeomParts> | null = null;
/* 同梱の部品を展開する (1 回だけ。失敗したら次に呼んだときにやり直す) */
export function ifcGeomParts(): Promise<IfcGeomParts> {
  if (!partsPromise) {
    partsPromise = (async () => {
      const gk = (async () => {   // 予備の形の計算部品を読む (読めなければ無しで進める)
        try { return new TextDecoder().decode(await unpackGzipBase64(await geokernelGz())); } catch (e) { console.warn('IFC の予備の形の計算部品 (geokernel) を読めませんでした:', e); return null; }
      })();
      const [g, wasm, geokernel] = await Promise.all([unpackGzipBase64(await glueGz()), unpackGzipBase64(await wasmGz()), gk]);
      return { glue: new TextDecoder().decode(g), wasm, geokernel };
    })();
    partsPromise.catch(() => { partsPromise = null; });
  }
  return partsPromise;
}

/* 本体で形状を取り出す (試験と、Worker を使えないときの予備) */
export async function readIfcGeometry(bytes: Uint8Array, ids: number[], hasAlignment: boolean, sink: IfcGeomSink): Promise<IfcGeomResult | null> {
  return readIfcGeometryWith(await ifcGeomParts(), bytes, ids, hasAlignment, sink);
}

/* Worker から来る知らせ (formats/ifc/ifc-geom-worker) */
export type IfcGeomMsg =
  | { kind: 'batch'; elems: IfcElem[]; batch: IfcBatch }
  | { kind: 'progress'; elems: IfcElem[]; done: number; total: number }
  | { kind: 'done'; elems: IfcElem[]; res: IfcGeomResult | null }
  | { kind: 'error'; message: string; started: boolean };
/* Worker へ渡す仕事 */
export interface IfcGeomJob { parts: IfcGeomParts; file: Blob; ids: number[]; hasAlignment: boolean; reserve: boolean; kernels: WebAssembly.Module }

let workerBroken = false;
/* 【追加 0.3981】Worker で形状を取り出す。ファイルは File のまま渡す。Worker を使えなければ本体で読む */
export async function readIfcGeometryOffMain(file: Blob, ids: number[], hasAlignment: boolean, sink: IfcGeomSink): Promise<IfcGeomResult | null> {
  const parts = await ifcGeomParts();
  if (!sink.alive()) return null;
  const onMain = async () => readIfcGeometryWith(parts, new Uint8Array(await file.arrayBuffer()), ids, hasAlignment, sink);   // Worker を使わず、この場で形を読む
  let w: Worker;
  try {
    if (workerBroken || typeof Worker === 'undefined') return await onMain();
    w = new IfcGeomWorker();
  } catch (e) {
    ignored('Worker を起こせないときは本体で読む', e);
    workerBroken = true;
    return await onMain();
  }
  const got = await new Promise<{ res: IfcGeomResult | null } | { fallback: true }>((resolve, reject) => {
    let started = false;
    const end = (f: () => void) => { clearInterval(timer); w.terminate(); f(); };   // 見張りと Worker を止めてから f を呼ぶ
    const timer = setInterval(() => { if (!sink.alive()) end(() => resolve({ res: null })); }, 200);
    const take = (elems: IfcElem[]) => { for (const e of elems) sink.element(e); };   // 届いた物を受け取り側に渡す
    w.onmessage = (ev: MessageEvent) => {
      const d = ev.data as IfcGeomMsg;
      if (!sink.alive()) { end(() => resolve({ res: null })); return; }
      if (d.kind === 'batch') { started = true; take(d.elems); sink.batch(d.batch); }
      else if (d.kind === 'progress') { started = true; take(d.elems); sink.progress(d.done, d.total); }
      else if (d.kind === 'done') { take(d.elems); end(() => resolve({ res: d.res })); }
      else if (d.kind === 'error') {
        // 接続部や wasm を Worker で起こせなかった (まだ何も渡していない) ときは本体で読み直す。途中の失敗は本体で回したときと同じく知らせる
        if (!d.started && !started) end(() => resolve({ fallback: true }));
        else end(() => reject(new Error(d.message)));
      }
    };
    w.onerror = ev => {
      ev.preventDefault();
      if (!started) { workerBroken = true; end(() => resolve({ fallback: true })); return; }
      end(() => reject(new Error(ev.message || 'IFC の形状の Worker が止まりました')));
    };
    w.onmessageerror = () => end(() => reject(new Error('IFC の形状の Worker からの結果を受け取れませんでした')));
    const job: IfcGeomJob = { parts: { glue: parts.glue, wasm: parts.wasm.slice(), geokernel: parts.geokernel }, file, ids, hasAlignment, reserve: ifcBooleanReserve(), kernels: kernelsModule() };
    try { w.postMessage(job, [job.parts.wasm.buffer]); } catch (e) { ignored('渡せないときは本体で読む', e); end(() => resolve({ fallback: true })); }
  });
  if ('fallback' in got) return sink.alive() ? await onMain() : null;
  return got.res;
}
