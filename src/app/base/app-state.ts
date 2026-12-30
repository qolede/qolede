import type { FileRec, ThumbTask } from './file-rec';
// 【変更 0.408】型・後片付け (base/dataset-reset)・履歴のボタン (shell/history-nav)・ヘルプ (shell/toolbar) をほかへ出し、
//   状態とその小さな道具だけにした。ここからは表示の部品を読まない。
// 【変更 0.3391】.html・.htm は隠さない (TextView の「ページ」で安全に見る。formats/text/html-page)
export const HIDDEN_EXTENSIONS = ['xml', 'dtd', 'xsl', 'xslt', 'xsd', 'ini', 'db'];
export const AppState = {
  files: [] as FileRec[],
  fileIdMap: new Map<string, number>(), // 追加: ID -> Index の高速検索用
  fileNameMap: new Map<string, number>(), // 追加: ファイル名(小文字) -> Index の高速検索用
  fileNameAll: new Map<string, number[]>(), // 【追加 0.279】ファイル名(小文字) -> 同じ名前の Index すべて (コードレビュー_0277 の R1)
  deliveryRoots: [] as string[],      // 【追加 0.279】INDEX_*.XML のあるフォルダの id + '/' (成果品の根)
  deliveryCache: new Map<string, string>(),
  // 【追加 0.148】参考図の逆引き索引。
  //   参考図のファイル名(正規化済み) -> その図を参照している写真の Index 配列
  // 写真 → 参考図 の向きは各ファイルの refFiles が持っているが、その逆
  // (「この図を参照している写真はどれか」) を辿る手立てが無かった。
  // 位置図 1 枚を写真 20 枚が参照する構成が普通なので、図の側から写真へ
  // 戻る操作の土台としてここに持つ。作り方は buildRefIndex() を参照。
  refByMap: new Map<string, number[]>(),
  // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図の
  // ファイル名 (正規化済み)。buildRefIndex() が数える。
  refMissing: [] as string[],
  fileMissing: [] as string[],   // 【追加 0.557】管理 XML に書かれているのに実体が無いファイル (参考図は refMissing)
  // 【追加 0.149】参考図へ飛ぶ直前に見ていた写真の控え。
  //   { from: 写真の Index, to: 飛んだ先の参考図の Index }
  // 「写真に戻る」ボタンを、飛んだ先の参考図でだけ出すために持つ。
  // 飛び先を離れた時点で捨てる (showPreview を参照)。
  refReturn: null as { from: number; to: number } | null,
  currentIndex: -1,
  previewUrl: null as string | null,
  activeUrls: [] as string[], // 追加: 生成したBlob URLを漏れなく追跡・破棄するための配列
  history: [] as number[],
  historyPointer: -1,
  isNavigating: false,
  thumbQueue: [] as ThumbTask[],
  isThumbProcessing: false,
  isThumbPaused: true,
  // 【追加 0.109】サムネイル一覧の世代番号。一覧を作り直すたびに進める。
  galleryGeneration: 0,
  // 【追加 0.110】主表示の世代番号。ファイルを開くたびに進める。
  // await をまたぐ表示処理が「まだ自分の番か」を判定するのに使う。
  previewToken: 0,
  datasetGeneration: 0,
  imgState: {
    scale: 1,
    tx: 0,
    ty: 0,
    isDragging: false,
    lastX: 0,
    lastY: 0
  },
  wheelCooldown: false,
  attrToken: 0,
  resizer: {
    isResizing: false,
    startX: 0,
    startW: 0
  }
};
// Blob URLを安全に解放し、追跡配列からも削除する共通関数
export function revokePreviewUrl(url: string | null | undefined) {
  if (!url) return;
  URL.revokeObjectURL(url);
  const idx = AppState.activeUrls.indexOf(url);
  if (idx > -1) {
    AppState.activeUrls.splice(idx, 1);
  }
}
// -------------------------------------------------------------------------------------------------
export function createTrackedObjectURL(fileOrBlob: Blob) {   // Blob URL を作り、後でまとめて解放できるように覚える (activeUrls)
  const url = URL.createObjectURL(fileOrBlob);
  AppState.activeUrls.push(url);
  return url;
}
