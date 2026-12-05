// 【移動 0.1011】書庫 (フォルダの中の ZIP) の目次を出す差し込み口。0.1010 までは shell/unsupported.ts にあった (中身は同じ)。
// 表示の振り分け (shell/preview-strategies) が呼び、delivery/zip-in-folder が中身を入れる。
// 【追加 0.954】書庫 (フォルダの中の ZIP) の目次の表示。delivery/zip-in-folder が show を入れる (ここから読むと shell/preview-strategies と読み合いになるため)。
// show は書庫でなければ false を返す
export const ArchiveView = {
  show: null as ((fileData: import('../base/file-rec').FileRec, token: number) => Promise<boolean>) | null
};
