// =================================================================================================
// 【追加 0.3981】IFC の形状の取り出し (formats/ifc/ifc-geom) を本体の外で回す Worker (59 回目のレビュー、速さ)。本体側は formats/ifc/ifc-geom-run。
//   ・受け取り {parts, file, ids, hasAlignment, reserve, kernels} (IfcGeomJob)。1 つの Worker で 1 ファイルだけ読む (本体が終わったら止める)。
//   ・返し (IfcGeomMsg): 物 (elems) はためておき、描く分 {kind: 'batch'} (配列は手渡し)・進み具合 {kind: 'progress'}・終わり {kind: 'done'} に
//     添えて、本体で回したときと同じ順に渡す。失敗は {kind: 'error', message, started} (started: 進み具合を 1 度でも渡したか)。
// =================================================================================================
import { type IfcElem, readIfcGeometryWith, setIfcBooleanReserve } from './ifc-geom';
import { provideKernels } from '../../../common/wasm/kernels';   // 【追加 0.11943】
import type { IfcGeomJob, IfcGeomMsg } from './ifc-geom-offload';

self.onmessage = async (e: MessageEvent) => {
  const job = e.data as IfcGeomJob;
  const post = (m: IfcGeomMsg, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);   // 画面の側へ送る
  let elems: IfcElem[] = [], started = false;
  const take = () => { const x = elems; elems = []; return x; };   // 溜めた物を取り出して空にする
  try {
    provideKernels(job.kernels);   // 【追加 0.11943】本体が組み立てた計算の部品 (束の組み立て ifc/geom.rs)
    setIfcBooleanReserve(job.reserve);
    const bytes = new Uint8Array(await job.file.arrayBuffer());
    const res = await readIfcGeometryWith(job.parts, bytes, job.ids, job.hasAlignment, {
      alive: () => true,
      element: x => { elems.push(x); },
      batch: b => post({ kind: 'batch', elems: take(), batch: b }, [b.data, b.idx.buffer]),
      progress: (done, total) => { started = true; post({ kind: 'progress', elems: take(), done, total }); },
    });
    post({ kind: 'done', elems: take(), res }, res ? res.lines.map(l => l.buffer) : []);
  } catch (err) {
    post({ kind: 'error', message: String((err as Error)?.message || err), started });
  }
};
