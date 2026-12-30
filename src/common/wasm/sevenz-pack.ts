// =================================================================================================
// 【追加 0.12461】7z の部品 (WebAssembly) を HTML の埋め込みから組み立て、common/sevenz に渡す。0.12421 までは common/sevenz の中にあった。
// 本体の外の Worker は、ここで組み立てたものを受け取って使う (app/delivery/archive-offload)
// =================================================================================================
import sevenzWasmGz from '../../vendor/sevenz/sevenz.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from './base64';
import { ZipReader } from '../archive/zip';   // 【追加 0.12102】
import { setSevenzSource, sevenzZipDecode } from '../archive/sevenz';

let compiled: Promise<WebAssembly.Module> | null = null;
/* 組み立て済みの部品 (初めてのときに組み立てる。失敗したら次にやり直す)。Worker へ渡すのにも使う */
export function sevenzModule(): Promise<WebAssembly.Module> {
  if (!compiled) {
    compiled = (async () => WebAssembly.compile(await unpackGzipBase64(await sevenzWasmGz())))();
    compiled.catch(() => { compiled = null; });
  }
  return compiled;
}
setSevenzSource(sevenzModule);
ZipReader.otherDecoder = sevenzZipDecode;
