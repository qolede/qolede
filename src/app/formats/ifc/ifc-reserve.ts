// =================================================================================================
// 【追加 0.1128】web-ifc で形が取れなかった IFC の物を、IfcOpenShell 0.9.0 (LGPL-3.0-or-later、形の計算は manifold) で取り直す本体側。
// Worker は src/ios/worker.ts。部品の作り方は tools/ios-pack.mjs、使用許諾は src/html/23-ifcopenshell-note.html。
//   ・web-ifc が面にできなかった物 (empty) と、取り出しで例外になった物 (failed) だけを渡す。web-ifc が止まった・読み止めたときはしない。
//   ・部品 (gzip で約 2.2 MB) は初めて取り直すときに展開し、ファイルの版 (IFC2X3・IFC4・IFC4X3) に合う schema と写し方だけを渡す。
//   ・Worker の中で全体をもう一度解析するので、IFC_RESERVE_FILE_BYTES を超えるファイルではしない。
//   ・web-ifc の物の後ろの通し番号で、同じ置き場・同じ向きに描く (src/ios/convert)。
// 画面の部品を読まない。
// =================================================================================================
import glueGz from '../../../vendor/ios/ios.glue.br.b64.txt?pack';
import apiGz from '../../../vendor/ios/ios.api.br.b64.txt?pack';
import wasmGz from '../../../vendor/ios/ios.wasm.br.b64.txt?pack';
import schema2x3Gz from '../../../vendor/ios/ios.schema-ifc2x3.br.b64.txt?pack';
import schema4Gz from '../../../vendor/ios/ios.schema-ifc4.br.b64.txt?pack';
import schema4x3Gz from '../../../vendor/ios/ios.schema-ifc4x3_add2.br.b64.txt?pack';
import mapping2x3Gz from '../../../vendor/ios/ios.mapping-ifc2x3.br.b64.txt?pack';
import mapping4Gz from '../../../vendor/ios/ios.mapping-ifc4.br.b64.txt?pack';
import mapping4x3Gz from '../../../vendor/ios/ios.mapping-ifc4x3_add2.br.b64.txt?pack';
import kernelGz from '../../../vendor/ios/ios.kernel-manifold.br.b64.txt?pack';
import IosWorker from '../../../ios/worker.ts?worker&inline';
import { kernelsModule } from '../../../common/wasm/kernels';
import { IFC_RESERVE_FILE_BYTES } from '../../../common/limits';
import type { IosElem } from '../../../ios/convert';
import { unpackGzipBase64 } from '../../../common/wasm/base64';   // 【追加 0.1241】

const PARTS: Record<string, { schema: () => Promise<string>; mapping: () => Promise<string> }> = {
  ifc2x3: { schema: schema2x3Gz, mapping: mapping2x3Gz },
  ifc4: { schema: schema4Gz, mapping: mapping4Gz },
  ifc4x3_add2: { schema: schema4x3Gz, mapping: mapping4x3Gz },
};

/* FILE_SCHEMA の名前から、同梱の差し込みの部品の名前。合うものが無ければ '' */
export function iosSchemaOf(fileSchema: string): string {
  const s = fileSchema.toUpperCase().replace(/\s+/g, '');
  if (/^IFC4X3/.test(s)) return 'ifc4x3_add2';
  if (/^IFC4/.test(s)) return 'ifc4';
  if (/^IFC2X3/.test(s)) return 'ifc2x3';
  return '';
}
/* ファイルの頭から FILE_SCHEMA の最初の名前 */
export function fileSchemaOf(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 65536));
  const m = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(head);
  return m ? m[1] : '';
}

const unpackBytes = async (b64: string) => (await unpackGzipBase64(b64)).buffer;   // 【変更 0.1562】common/base64 の 1 つを使う
const unpackText = async (b64: string) => new TextDecoder().decode(await unpackBytes(b64));   // 同梱の部品の字を展開する

export interface IosRetry {   // IfcOpenShell での取り直しの結果
  /* 取り直しを試みたか (しなかったときの理由は skipped) */
  skipped: string;
  got: number;
}

/* 取り直す。elem は物ができるたびに呼ぶ。alive が偽になったら Worker を止めて null */
export async function retryWithIfcOpenShell(bytes: Uint8Array, ids: number[], coord: number[], alive: () => boolean, elem: (e: IosElem) => void): Promise<IosRetry | null> {
  if (!ids.length) return { skipped: 'none', got: 0 };
  if (bytes.byteLength > IFC_RESERVE_FILE_BYTES) return { skipped: 'size', got: 0 };
  const schema = iosSchemaOf(fileSchemaOf(bytes));
  if (!schema) return { skipped: 'schema', got: 0 };
  const p = PARTS[schema];
  const [glue, api, wasm, sch, map, kernel] = await Promise.all([unpackText(await glueGz()), unpackText(await apiGz()), unpackBytes(await wasmGz()), unpackBytes(await p.schema()), unpackBytes(await p.mapping()), unpackBytes(await kernelGz())]);
  if (!alive()) return null;
  const buffer = bytes.slice().buffer;
  const w: Worker = new IosWorker();
  let got = 0;
  return await new Promise<IosRetry | null>((resolve, reject) => {
    const timer = setInterval(() => { if (!alive()) { clearInterval(timer); w.terminate(); resolve(null); } }, 200);
    const end = (f: () => void) => { clearInterval(timer); w.terminate(); f(); };   // 見張りと Worker を止めてから f を呼ぶ
    w.onmessage = (e: MessageEvent) => {
      const d = e.data as { kind: string; elem?: IosElem; error?: string };
      if (!alive()) { end(() => resolve(null)); return; }
      if (d.kind === 'elem' && d.elem) { got++; elem(d.elem); }
      else if (d.kind === 'done') end(() => resolve({ skipped: '', got }));
      else if (d.kind === 'error') end(() => reject(new Error(d.error || 'IfcOpenShell')));
    };
    w.onerror = ev => { ev.preventDefault(); end(() => reject(new Error(ev.message || 'IfcOpenShell の Worker'))); };   // 【変更 0.1735】preventDefault (STEP と同じく、知らせは呼んだ側が出す)
    w.onmessageerror = () => end(() => reject(new Error('IfcOpenShell の Worker からの結果を受け取れませんでした')));   // 【追加 0.1735】受けないと Promise が決まらず止まった
    w.postMessage({ glue, api, wasm, plugins: { schema: sch, mapping: map, kernel }, schema, buffer, ids, coord, kernels: kernelsModule() }, [wasm, sch, map, kernel, buffer]);   // 【修正】kernels = 三角形を表示の束にする計算の部品。0.11973 から渡し忘れ、取り直した物が全部こぼれていた
  });
}
