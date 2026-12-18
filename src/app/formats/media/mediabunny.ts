// 【追加 0.3362】mediabunny (動画の詰め替え・作り直し) を、使うときに初めて読む。
// 0.3361 までは ts-remux.ts・avi.ts・mpeg1.ts が import していて、Vite が本体のスクリプトに束ねていた (約 1.45 MB)。
// 本体のスクリプトは起動のたびに全部を解析するので、AVCHD・AVI・MPEG-1 の動画を開かない人にも読む時間がかかっていた。
// 今は npm の包みの束ねた版を src/vendor/mediabunny に Brotli + base64 (【変更 0.9472】0.9471 までは gzip) で置き (tools/mediabunny-pack.mjs)、ここで展開して読む。
// 型は今までどおり npm の mediabunny から取る (import type は組み立てに残らない)。
import type * as MB from 'mediabunny';
import mbGz from '../../../vendor/mediabunny/mediabunny.mjs.br.b64.txt?pack';
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { unpackGzipBase64 } from '../../../common/base64';

export type Mediabunny = typeof MB;
let ready: Promise<Mediabunny> | null = null;
/** mediabunny を読む (2 回目からは同じものを返す。失敗したら次に呼んだときに読み直す) */
export function mediabunny(): Promise<Mediabunny> {
  ready ??= (async () => {
    const code = new TextDecoder().decode(await unpackGzipBase64(await mbGz()));
    return await importBundled(bundledDataUrl(bundled(code))) as Mediabunny;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}
