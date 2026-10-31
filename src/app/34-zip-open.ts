// =================================================================================================
// 【追加 0.537】ZIP の納品物を開く (ZipDelivery)。オンライン電子納品実施要領 R7.3 は、PRODUCT フォルダと chkres.pdf を
// ZIP にして情報共有システムへ転送すると定める。その ZIP を、解凍せずにフォルダと同じように見られるようにする。
//
// 作り: ZIP の目次 (中央ディレクトリ) を読み、中身を 1 件ずつ取り出して、ファイル (customPath は「ZIP の名前/中のパス」) に
//   してフォルダの読み込み (startBuild) に渡す。ZIP 全体を 1 度にメモリへ読まず、1 件ずつ必要な範囲だけ読んで展開するので、
//   数 GB の ZIP でも目次を読める。展開した中身の合計には上限 (ZIP_DELIVERY_BYTES) がある。部品は増やさない
//   (展開はブラウザー標準の DecompressionStream。src/common/zip.ts)。
//   ・暗号化された中身・未対応の圧縮方式・危ないパス (.. や絶対パス) は飛ばして、開いたあとに知らせる。
//   ・ZIP の中の ZIP は開かない (1 段だけ)。
// 入口は起動画面の「ZIP を開く」・ZIP を落とす・フォルダの中の ZIP ではなく利用者が選んだ ZIP 1 つ。
// =================================================================================================
import { showToast } from './00-prelude';
import { resetAppState } from './25-dataset-reset';
import { folderBtn, loadingStatus, lockFolderBtn, startBuild, unlockFolderBtn } from './08-folder-scan';
import { ZipDelivery as ZipRead } from '../common/zip-delivery';

export const ZipDelivery = {
  isZipName: ZipRead.isZipName,
  // 起動画面から開く (フォルダを選んだときと同じ流れ: ボタンを止める → 読む → startBuild)
  async open(zip: File) {
    lockFolderBtn();
    folderBtn.style.display = 'none';
    resetAppState();
    loadingStatus.innerText = 'ZIP の目次を読んでいます...';
    let t0 = performance.now(), last = 0;
    try {
      const r = await ZipRead.read(zip, (i, n, p) => {
        const now = performance.now();
        if (now - last < 150) return;
        last = now;
        loadingStatus.innerText = 'ZIP を展開中: ' + i.toLocaleString() + ' / ' + n.toLocaleString() + ' 件 (' + Math.floor((now - t0) / 1000) + ' 秒)' + (p ? '\n' + p : '');
      });
      if (!r.files.length) {
        loadingStatus.innerText = 'ZIP の中に開けるファイルがありませんでした。' + (r.notes.length ? '\n' + r.notes.join('。') : '');
        unlockFolderBtn();
        return;
      }
      loadingStatus.innerText = r.files.length.toLocaleString() + ' 件を展開しました。\nディレクトリ構造を構築中...';
      setTimeout(() => {
        startBuild(r.files);
        if (r.notes.length) showToast('ZIP: ' + r.notes.join('。'), 'warning');
      }, 50);
    } catch (err: any) {
      console.error(err);
      loadingStatus.innerText = 'ZIP を開けませんでした。' + (err && err.message ? '\n' + err.message : '');
      unlockFolderBtn();
    }
  },
  // 「ZIP を開く」: ファイルを選ぶ画面を出す
  async pick() {
    const w = window as any;
    if (typeof w.showOpenFilePicker === 'function') {
      try {
        const [h] = await w.showOpenFilePicker({ multiple: false, types: [{ description: 'ZIP の電子納品物', accept: { 'application/zip': ['.zip'] } }] });
        await ZipDelivery.open(await h.getFile());
      } catch (err: any) {
        if (!err || err.name !== 'AbortError') { console.error(err); loadingStatus.innerText = 'ZIP を開けませんでした。'; }
      }
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.addEventListener('change', () => { const f = input.files && input.files[0]; if (f) void ZipDelivery.open(f); });
    input.click();
  }
};
