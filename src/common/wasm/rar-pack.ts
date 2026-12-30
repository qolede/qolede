// =================================================================================================
// 【追加 0.12461】RAR の部品 (WebAssembly) を HTML の埋め込みから組み立て、common/rar に渡す。0.12421 までは common/rar の中にあった。
// 本体の外の Worker は、ここで組み立てたものを受け取って使う (app/delivery/archive-offload)
// =================================================================================================
import rarWasmGz from '../../vendor/rar/rar.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from './base64';
import { setRarSource } from '../archive/rar';

let compiled: Promise<WebAssembly.Module> | null = null;
/* 組み立て済みの部品 (初めてのときに組み立てる。失敗したら次にやり直す)。Worker へ渡すのにも使う */
export function rarModule(): Promise<WebAssembly.Module> {
  if (!compiled) {
    compiled = (async () => WebAssembly.compile(await unpackGzipBase64(await rarWasmGz())))();
    compiled.catch(() => { compiled = null; });
  }
  return compiled;
}
setRarSource(rarModule);
