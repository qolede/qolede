// 【追加 0.1601】試験の前に、計算の部品 (rust/kernels の wasm) を src/common/kernels.ts に渡す。
// 本体の画面は HTML の id="qd-kernels-pack" から組み立てるが、試験 (Node) には HTML が無いので、ここで src/vendor/kernels から読む。
import fs from 'node:fs';
import path from 'node:path';
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';
import '../../src/common/wasm/brotli';   // 【追加 0.9711】同梱の部品を Brotli から広げる所 (rust/brotli の wasm) を common/base64 に渡す。本体の画面では src/entry/app-main.ts が読む

const b64 = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');
provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>);
