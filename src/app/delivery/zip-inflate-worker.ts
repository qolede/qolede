// =================================================================================================
// 【追加 0.12245】ZIP の大きな Deflate の中身を、本体の外で展開する Worker (速さのレビュー 4 巡目 セット 8)。
//   ・受け取り {id, raw, entry, want, maxBytes, kernels} (kernels = 本体が組み立てた計算の部品)
//   ・返し {id, ok: true, bytes, crcZero} か {id, ok: false, kind, message, tooLarge}
//   展開・上限・大きさの記録・CRC の確かめは本体と同じ ZipReader._inflateKernels (common/archive/zip)
// =================================================================================================
import { ZipReader } from '../../common/archive/zip';
import type { ZipEntry } from '../../common/archive/zip';
import { errorKind } from '../../common/errors';
import { provideKernels } from '../../common/wasm/kernels';

self.onmessage = (e: MessageEvent) => {
  const { id, raw, entry, want, maxBytes, kernels } = e.data as { id: number; raw: Uint8Array; entry: ZipEntry; want: number; maxBytes: number; kernels?: WebAssembly.Module };
  const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);   // 本体へ返す (t は手渡す物)
  try {
    if (kernels) provideKernels(kernels);
    let crcZero = false;
    ZipReader.onCrcZero = () => { crcZero = true; };   // CRC の欄が 0 の知らせは本体で出す
    const out = ZipReader._inflateKernels(raw, entry, want, maxBytes);
    const bytes = out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? out : out.slice();
    post({ id, ok: true, bytes, crcZero }, [bytes.buffer]);
  } catch (err) {
    post({ id, ok: false, kind: errorKind(err), message: String((err as Error)?.message || err), tooLarge: !!(err as { tooLarge?: boolean })?.tooLarge });
  }
};
