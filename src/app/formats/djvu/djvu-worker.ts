// =================================================================================================
// 【追加 0.12461】DjVu のページを本体の外で絵 (PNG) にする Worker (速さのレビュー 5 巡目 セット 1)。
//   ・受け取り {id, file, page, maxSide, kernels} (page が負ならページの一覧だけ。kernels = 本体が組み立てた計算の部品)
//   ・返し {id, ok: true, pages, w, h, blob} か {id, ok: false, kind, message} か {id, ok: false, worker: true} (絵にできないので本体で描き直す)
//   読み取り・復号は本体と同じ djvu-read。文書は djvu-read が開いたままにするので、ページ送りでは読み直さない
// =================================================================================================
import { errorKind } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { provideKernels } from '../../../common/wasm/kernels';
import { djvuInfo, djvuPage } from './djvu-read';

self.onmessage = async (e: MessageEvent) => {
  const { id, file, page, maxSide, kernels } = e.data as { id: number; file: Blob; page: number; maxSide: number; kernels?: WebAssembly.Module };
  const post = (m: unknown) => (self as unknown as Worker).postMessage(m);   // 本体へ返す
  try {
    if (kernels) provideKernels(kernels);
    if (page < 0) { post({ id, ok: true, pages: await djvuInfo(file) }); return; }
    const { pages, image } = await djvuPage(file, page, maxSide);
    const cv = new OffscreenCanvas(image.w, image.h), ctx = cv.getContext('2d');
    if (!ctx) { post({ id, ok: false, worker: true }); return; }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.rgba.buffer), image.w, image.h), 0, 0);
    const blob = await cv.convertToBlob({ type: 'image/png' }).catch(e => { ignored('絵にできないときは本体で描き直す', e); return null; });
    post(blob ? { id, ok: true, pages, w: image.w, h: image.h, blob } : { id, ok: false, worker: true });
  } catch (err) {
    post({ id, ok: false, kind: errorKind(err), message: String((err as Error)?.message || err) });
  }
};
