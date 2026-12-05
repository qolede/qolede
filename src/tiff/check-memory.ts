import { FormatError, UserError } from '../common/errors';   // 【追加 0.567】
import { TIFF_MEMORY_BYTES_PER_GB, TIFF_PIXELS, TIFF_THUMB_MEMORY_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
// TIFF の展開の前に、寸法とメモリの概算で開けるかを決める。【移動 0.289】本体の 10-tiff.js から移した
// (0.288 までは関数の文字を Worker のコードにつないでいた)。Worker の中でだけ使う。
// Workerにも同じ関数を渡し、Canvasや展開配列を確保する前に判定する。
// 主表示は利用者が選んだ1枚、一覧は自動処理なので別の上限とする。
// 【変更 0.160】主表示には概算メモリの上限をかけず、デコーダと同じ
// 「画素数 120e6 まで」だけで判定する。codex 0.159 は主表示に概算 1024MiB
// (約 6700 万画素) の上限を置いていたが、A1 を 300dpi でスキャンした図面
// (約 7000 万画素) のような成果品が開けなくなる。0.156 までは 120e6 まで
// 開けていたこと、閲覧ソフトが成果品そのものを拒むと代わりの手段が無い
// ことから、利用者が選んだ 1 枚はデコーダの上限まで開く。多数を自動で
// 処理するサムネイルだけ、控えめな上限 (384MiB) を保つ。
// 【変更 0.162】主表示の概算の上限は、この PC のメモリ量で決める
// (tiffMainLimit)。メモリが 4GB 以下と分かる PC では codex 版と同じ考えで
// 上限をかけ (4GB → 1024MiB、2GB → 512MiB)、8GB 以上の PC や、メモリ量を
// 教えないブラウザでは 0.160 / 0.161 と同じく上限をかけない。mainLimit を
// 超える画像は、主表示でも開けないので、一覧でも「省略」(🖼️) ではなく
// 理由つきの ❌ にする (codex 版の区別と同じ)。
export function checkTiffMemory(bufferBytes: number, width: number, height: number, thumbPx: number | null | undefined, mainLimit: number | null | undefined, thumbLimitIn?: number | null) {
  const pixels = width * height;
  // 【変更 0.161】寸法の不正と大きすぎる画像を分け、大きすぎるときは
  // 打てる手 (別のビューワで元のファイルを開く) を添える。成果品の
  // 作り直しは求めない (codex 0.161 の案内の考え方と同じ)。
  if (!(width > 0 && height > 0 && Number.isFinite(pixels))) {
    throw Object.assign(new FormatError('画像の寸法が不正です (' + width + '×' + height + ')。'), { code: 'TIFF_SIZE_LIMIT' });
  }
  if (pixels > TIFF_PIXELS) {
    // 【変更 0.688】画素数の書き方を「百万画素」から「億画素」に変えた (「120百万画素」が「120万画素」と読めてしまった)。
    // 白黒の図面 (CCITT) と、PC のメモリーに収まるカラーは、0.687・0.688 から窓で描くので、ここへは来ない
    throw Object.assign(new UserError('画像が大きすぎます (' + width + '×' + height + '、約 ' + (pixels / 1e8).toFixed(2) +
      ' 億画素)。このビューワで原寸に展開できるのは 1.2 億画素までです。元のTIFFファイルを、大きな画像に対応した別のビューワで開いてください。'), { code: 'TIFF_SIZE_LIMIT' });
  }
  const estimated = bufferBytes + pixels * 16;
  const thumbLimit = Math.max(TIFF_THUMB_MEMORY_BYTES, thumbLimitIn || 0);   // 【変更 0.870】本体が PC のメモリーで上げた値 (formats/image/tiff-queue の tiffThumbLimit)
  const limit = mainLimit || 0;   // 【変更 0.381】上限が分からないときは 0 (かけない)
  if (limit > 0 && estimated > limit) {
    throw Object.assign(new UserError('画像の展開に必要なメモリ(概算' + Math.round(estimated / 1048576) + 'MiB)が、この PC のメモリ(約' +
      (limit / TIFF_MEMORY_BYTES_PER_GB) + 'GB)に合わせた主表示の上限(概算' + Math.round(limit / 1048576) +
      'MiB)を超えます。元のTIFFファイルを、大きな画像に対応した別のビューワで開いてください。'), { code: 'TIFF_MEMORY_LIMIT' });
  }
  if (thumbPx && estimated > thumbLimit) {
    throw Object.assign(new UserError('大きい画像のため縮小画像を省略しました (' + width + '×' + height + ')。'), { code: 'TIFF_THUMB_SKIPPED' });
  }
}
