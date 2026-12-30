// =================================================================================================
// 【追加 0.537】ZIP の納品物を開く (ZipDelivery)。オンライン電子納品実施要領 R7.3 は、PRODUCT フォルダと chkres.pdf を
// ZIP にして情報共有システムへ転送すると定める。その ZIP を、解凍せずにフォルダと同じように見られるようにする。
//
// 作り: ZIP の目次 (中央ディレクトリ) を読み、中身を 1 件ずつ取り出して、ファイル (customPath は「ZIP の名前/中のパス」) に
//   してフォルダの読み込み (startBuild) に渡す。ZIP 全体を 1 度にメモリへ読まず、1 件ずつ必要な範囲だけ読んで展開するので、
//   数 GB の ZIP でも目次を読める。展開した中身の合計には上限 (ZIP_DELIVERY_BYTES) がある。部品は増やさない
//   (展開は rust/kernels の zip_inflate。src/common/zip.ts。【変更 0.9401】0.9400 まではブラウザー標準の DecompressionStream)。
//   ・暗号化された中身・未対応の圧縮方式・危ないパス (.. や絶対パス) は飛ばして、開いたあとに知らせる。
//   ・ZIP の中の ZIP は開かない (1 段だけ)。
// 入口は起動画面の「ZIP を開く」・ZIP を落とす・履歴の行。【追加 0.954】フォルダの中の書庫の「電子成果品として開き直す」(delivery/zip-in-folder) からも。
// 【変更 0.4841】ZIP 以外の書庫 (LZH (.lzh・.lha)・7z・tar・tar.gz (.tgz・中身が tar の .gz)) も同じように成果品として開く (作者の依頼)。
//   読みは common/archive/archive の readDeliveryArchive (包みの段の外し方は ZIP と同じ)。合言葉 (暗号化) は ZIP だけ。
// 【変更 0.4842】RAR も開く (作者の決定。libarchive の読み取りを WebAssembly にしたもの、common/rar)。
// 【変更 0.4843】CD・DVD・BD のイメージ (.iso・.udf) も開く (作者の依頼。common/disc-image、中の管理ファイルを見つけて成果品として開く)。
// =================================================================================================
import { failReason } from '../../common/errors';   // 【追加 0.848】
import { showToast } from '../base/prelude';
import { resetAppState } from '../shell/dataset-reset';
import { LoadCancel, folderBtn, folderPicking, loadingStatus, lockFolderBtn, startBuild, unlockFolderBtn } from './folder-scan';
import { archiveLabel, deliveryKind, readDeliveryArchive } from '../../common/archive/archive';   // 【変更 0.4841】ZIP 以外の書庫も
import { ZipReader } from '../../common/archive/zip';   // 【追加 0.1118】
import { askZipPassword } from './zip-password';
import { RecentOpen } from '../shell/recent-open';   // 【追加 0.929】

// 【追加 0.4841】選ぶ画面に出す書庫の種類 (拡張子と MIME)。.tar.gz は .gz で選べる
const PICK_ACCEPT: Record<string, string[]> = {
  'application/zip': ['.zip'], 'application/x-7z-compressed': ['.7z'], 'application/x-lzh-compressed': ['.lzh', '.lha'],
  'application/x-tar': ['.tar'], 'application/gzip': ['.tgz', '.gz'], 'application/vnd.rar': ['.rar'],   // 【変更 0.4842】rar
  'application/x-iso9660-image': ['.iso'], 'application/octet-stream': ['.udf'],   // 【追加 0.4843】
};
const INPUT_ACCEPT = '.zip,.7z,.lzh,.lha,.rar,.iso,.udf,.tar,.tgz,.gz,application/zip';   // 【変更 0.4843】iso・udf

export const ZipOpen = {
  /* 【変更 0.4841】成果品として開ける書庫の名前か (ZIP・LZH・7z・tar・tar.gz・.gz。【変更 0.4842】RAR も 【変更 0.4843】.iso・.udf も)。0.4821 までは isZipName (.zip だけ) */
  isArchiveName: (name: string) => deliveryKind(name) !== null,
  // 起動画面から開く (フォルダを選んだときと同じ流れ: ボタンを止める → 読む → startBuild)
  // 【変更 0.929】handle は ZIP の扱い口 (選ぶ画面・ドラッグ＆ドロップ・履歴から)。組み上がったら「最近開いた成果品」に残す。無ければ null
  async open(zip: File, handle: any = null) {
    lockFolderBtn();
    folderBtn.hidden = true;
    resetAppState();
    const label = archiveLabel(deliveryKind(zip.name));   // 【追加 0.4841】知らせに出す書庫の種類
    loadingStatus.innerText = label + ' の目次を読んでいます...';
    LoadCancel.begin();   // 【追加 0.960】展開の 1 件ごとに中止を確かめる
    let t0 = performance.now(), last = 0;
    try {
      // 【追加 0.1118】暗号化した中身があれば、展開の前に合言葉を聞く (delivery/zip-password)
      const password = deliveryKind(zip.name) === 'zip' ? await askZipPassword(zip, await ZipReader.listEntriesOfBlob(zip), zip.name) : null;
      const r = await readDeliveryArchive(zip, (i, n, p) => {
        LoadCancel.check();
        const now = performance.now();
        if (now - last < 150) return;
        last = now;
        loadingStatus.innerText = label + ' を展開中: ' + i.toLocaleString('ja-JP') + ' / ' + n.toLocaleString('ja-JP') + ' 件 (' + Math.floor((now - t0) / 1000) + ' 秒)' + (p ? '\n' + p : '');
      }, password);
      if (!r.files.length) {
        loadingStatus.innerText = label + ' の中に開けるファイルがありませんでした。' + (r.notes.length ? '\n' + r.notes.join('。') : '');
        unlockFolderBtn();
        return;
      }
      loadingStatus.innerText = r.files.length.toLocaleString('ja-JP') + ' 件を展開しました。\nディレクトリ構造を構築中...';
      setTimeout(() => {
        RecentOpen.expect(handle);   // 【追加 0.929】
        startBuild(r.files);
        if (r.notes.length) showToast(label + ': ' + r.notes.join('。'), 'warning');
      }, 50);
    } catch (err: any) {
      if (LoadCancel.handled(err)) return;   // 【追加 0.960】
      console.error(err);
      loadingStatus.innerText = label + ' を開けませんでした。\n' + failReason(err);   // 【変更 0.848】理由の言い回しは種類で揃える (N5)
      unlockFolderBtn();
    }
  },
  // 「ZIP を開く」: ファイルを選ぶ画面を出す。【変更 0.4841】ZIP 以外の書庫 (LZH・7z・tar・tar.gz) も選べる
  // 【変更 0.704】選ぶ画面を出す前から読み込みの鍵 (lockFolderBtn) を取り、取り消し・失敗では外す。0.701 までは選ぶ画面と getFile() を
  // 待つ間は鍵を取らず、その間に別のフォルダや ZIP を開き始めると、後から届いた古い選択も初期化と読み込みを始めた (0.680 のレビューの ZIP 選択の競合)
  async pick() {
    const w = window as any;
    if (typeof w.showOpenFilePicker === 'function') {
      lockFolderBtn();
      let file: File;
      let handle: any = null;
      try {
        const [h] = await w.showOpenFilePicker({ multiple: false, types: [{ description: '圧縮した電子納品物・ディスクのイメージ (ZIP・7z・LZH・RAR・tar・tar.gz・ISO)', accept: PICK_ACCEPT }] });
        file = await h.getFile();
        handle = h;   // 【追加 0.929】
      } catch (err: any) {
        if (!err || err.name !== 'AbortError') { console.error(err); loadingStatus.innerText = '圧縮ファイルを開けませんでした。'; }
        unlockFolderBtn();
        return;
      }
      await ZipOpen.open(file, handle);
      return;
    }
    // 古い作りのブラウザーの <input>
    // 【変更 0.939】こちらも選ぶ画面を出す前に鍵を取る (R-04)。0.938 までは鍵を取らず、選ぶ画面が出ている間もフォルダのボタンや履歴の行を
    // 受け付けた。取り消しは cancel で、cancel の無いブラウザーでは窓にフォーカスが戻ったときに鍵を外す (フォルダの <input> と同じ)
    lockFolderBtn();
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = INPUT_ACCEPT;
    let settled = false;   // 選ばれたか、取り消されたか (鍵を外すのは 1 回だけ)
    const release = () => { if (!settled) { settled = true; unlockFolderBtn(); } };   // 開くボタンを使えるように戻す (1 度だけ)
    input.addEventListener('cancel', release);
    window.addEventListener('focus', function onBack() {
      window.removeEventListener('focus', onBack);
      setTimeout(release, 800);
    });
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      // フォーカスの保険で先に鍵を外した後に、ほかの読み込みが始まっていれば捨てる。始まっていなければ鍵を取り直す
      // 【変更 0.942】フォルダの <input> (shell/start) と同じ書き方にそろえた (Q39-02)
      if (settled) { if (folderPicking) return; lockFolderBtn(); }
      settled = true;
      if (!f) { unlockFolderBtn(); return; }
      void ZipOpen.open(f);   // 鍵はそのまま引き継ぐ (open が取り直し、終われば外す)
    });
    input.click();
  }
};
