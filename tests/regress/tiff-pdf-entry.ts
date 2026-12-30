// 【追加 0.685】tiff-pdf-smoke.mjs がページに差し込む部品 (包む関数と自前のデコーダー)。版の HTML には入らない
import { pdfRenderScale, wrapTiffPage } from '../../src/tiff/tiff-pdf';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { bmpBitsFor, rgbaToBmp } from '../../src/tiff/bmp';   // 【追加 0.686】
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';

(window as any).QdTiffPdfTest = { provide: (b64: string) => provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>), wrapTiffPage, pdfRenderScale, TiffDecoder, bmpBitsFor, rgbaToBmp };
