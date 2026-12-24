// =================================================================================================
// 【追加 0.525】動画の再生 (VideoView)。デジタル写真管理情報基準 R5.3 の「動画ファイルの記録形式は MP4 形式等」のため。
//
// ブラウザー標準の video 要素で再生するので、部品は増やさず、ネットにも繋がない。Blob URL はファイル全体を読み込まないので、
// 大きな動画でも開ける。音が出るので自動では再生しない。再生できるかは中身の符号化で決まる (同じ .mp4 でも H.265 は
// 環境による) ので、拡張子で断らずに試し、ブラウザーが断ったときに案内を出す。
// =================================================================================================
import { pageEl } from '../../base/prelude';
import { devLog } from '../../../common/ignore';   // 【追加 0.825】
import { showUnsupported } from '../../shell/unsupported';
import { failText, goneErrorOf } from '../../../common/errors';   // 【追加 0.901】
import { codecHint } from './avi';   // 【追加 0.1121】
import type { ScanFile } from '../../base/file-rec';

/** 再生できたときの映像の大きさと長さ */
export interface VideoInfo { width: number; height: number; duration: number; }

const WAIT_MS = 20000;       // 主表示: この間に見出しを読めなくても、再生の操作は残す
const THUMB_WAIT_MS = 8000;  // 縮小画像: 読めない動画で一覧を止めない

/** 秒を 1:23・1:02:03 の形にする */
export function formatDuration(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + ss : m + ':' + ss;
}

export const VideoView = {
  gen: 0,
  file: null as ScanFile | null,
  info: null as VideoInfo | null,
  detach: null as (() => void) | null,
  lateInfo: null as (() => void) | null,   // 【追加 0.825】待ちの後に見出しが届いたときに呼ぶ (shell/start が状態欄の描き直しを入れる)   // 【追加 0.604】今の動画の見張りを外す関数
  // url は showPreview が作り、次のファイルへ移るときに解放する。isLive は、まだこの表示の番かどうか
  load(file: ScanFile, url: string, isLive: () => boolean) {
    const el = pageEl('view-video') as HTMLVideoElement;
    const gen = ++VideoView.gen;
    VideoView.file = file;
    VideoView.info = null;
    el.style.display = 'block';
    if (VideoView.detach) VideoView.detach();   // 【追加 0.604】前の動画の見張りを外す
    return new Promise<void>(resolve => {
      // 【変更 0.604】画面の側の待ち (resolve) と、見張りを外すこと (detach) を分けた (第 3 回の別レビューの R9)。
      // 0.603 までは 20 秒の待ちが終わると見張りも外し、後から再生できないと分かっても案内が出なかった。
      // 待ちが終わった後も、見出しかエラーが届くか、次の動画・後片付けまでは見張る
      // 【変更 0.3754】見張りは 1 つの AbortController の signal で付け、abort() 1 回で外す (新しい書き方の 2 回目の K3)。
      // 見出し (loadedmetadata) は 1 度だけ受ける (once)
      const watch = new AbortController();
      const detach = () => {   // 見張りを外す
        watch.abort();
        if (VideoView.detach === detach) VideoView.detach = null;
      };
      const finish = () => {   // 待ちを終える
        clearTimeout(timer);
        detach();
        resolve();
      };
      const refuse = () => {   // 再生できないときの後始末 (再生の欄を隠して知らせを出す)
        el.style.display = 'none';
        el.removeAttribute('src');
        el.load();
        showUnsupported('この動画は、このブラウザーでは再生できません。MP4 (H.264) と WebM は再生できます。' +
          'WMV・AVI・MPEG-2 などは、この動画に対応したソフトで開いてください。');
        // 【修正 0.901】ファイルそのものを読めなくなっているとき (移動・削除・変更・USB やネットワークが切れた) は、
        // 「再生できません」ではなく、読めないことを出す (0.877 のレビューの R4)。要素のエラーからは理由が分からないので、頭を読んで確かめる
        void goneErrorOf(file).then(gone => { if (gone && gen === VideoView.gen && isLive()) showUnsupported(failText('この動画', gone, '再生'), true); });
        // 【追加 0.1121】中の方式の名前を案内に足す (どのソフトで開けばよいかの手がかり)
        void (async () => {   // 【変更 0.1247】.then を await に (J7)
          try {
            const hint = await codecHint(file);
            if (hint && gen === VideoView.gen && isLive()) showUnsupported('この動画は、このブラウザーでは再生できません (' + hint + ')。MP4 (H.264) と WebM は再生できます。' +
              'この動画に対応したソフトで開いてください。');
          } catch (e) { devLog('動画の方式の名前', e); }
        })();
      };
      // 【変更 0.786】見出しを読めた後も、次の動画・後片付けまでエラーを見張る (再生・復号に失敗したら案内を出す)。0.766 までは
      // 見出しが届いた時点でエラーの見張りも外し、後から再生できなくなっても案内が出なかった (0.680 のレビューの動画メタデータ後のエラー)
      let refused = false;
      const settle = () => { clearTimeout(timer); resolve(); };   // 待ちの見張りを止めて先へ進む
      const GEN = () => VideoView.gen;   // 今の動画の世代
      let waited = false;
      const onMeta = () => {   // 見出し (大きさ・長さなど) が読めたとき
        if (gen !== VideoView.gen || !isLive()) { finish(); return; }
        // 音声だけ読めて映像を読めないとき (H.265 など) は、エラーにならず大きさが 0 になる
        if (!el.videoWidth) { refused = true; refuse(); finish(); return; }
        VideoView.info = { width: el.videoWidth, height: el.videoHeight, duration: el.duration };
        // 【追加 0.825】待ち (WAIT_MS) が先に終わった後に見出しが届いたら、状態欄を描き直す。0.824 までは、遅いドライブの長い録音などで
        // 長さが状態欄に出ず、そのファイルを選び直すまで出なかった
        if (waited && gen === GEN() && isLive() && VideoView.lateInfo) { try { VideoView.lateInfo(); } catch (e) { devLog('lateInfo', e); } }
        settle();
      };
      const onError = () => {   // 読めなかったとき
        if (!refused && gen === VideoView.gen && isLive()) { refused = true; refuse(); }
        finish();
      };
      const timer = setTimeout(() => { waited = true; resolve(); }, WAIT_MS);   // 【変更 0.604】待ちだけを終える
      VideoView.detach = detach;
      el.addEventListener('loadedmetadata', onMeta, { once: true, signal: watch.signal });
      el.addEventListener('error', onError, { signal: watch.signal });
      el.src = url;
    });
  },
  // 止めて手放す。隠すだけでは音が鳴り続け、ファイルも掴んだままになる
  dispose() {
    if (VideoView.detach) VideoView.detach();   // 【追加 0.604】
    VideoView.gen++;
    VideoView.file = null;
    VideoView.info = null;
    const el = document.getElementById('view-video') as HTMLVideoElement | null;
    if (!el || !el.getAttribute('src')) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
  },
  // 動画にフォーカスがあるあいだは、矢印と Space を再生の操作に使う (←→ でファイルが変わらないように)。Esc で外すと戻る
  ownsKeys(target: Element | null) {
    return !!target && target.id === 'view-video';
  },
  statusText(file: ScanFile | null) {   // 下の状態表示の字 (動画の情報)
    const inf = VideoView.info;
    if (!inf || file !== VideoView.file) return '';
    const sep = '<span class="sb-sep">│</span><span class="sb-k">';
    return sep + '長さ</span> ' + formatDuration(inf.duration) + sep + '映像</span> ' + inf.width + ' × ' + inf.height;
  }
};

// 一覧の縮小画像。先頭のコマは黒いことが多いので、少し先 (1 秒か、短ければ真ん中) のコマを描く。描けなければ false
export function drawVideoThumbnail(url: string, canvas: HTMLCanvasElement, px: number, stale: () => boolean) {
  return new Promise<boolean>(resolve => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    const finish = (ok: boolean) => {   // 縮小画像の取り出しを終えて、動画を片付ける
      clearTimeout(timer);
      v.onerror = v.onloadedmetadata = v.onseeked = null;
      v.removeAttribute('src');
      v.load();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), THUMB_WAIT_MS);
    v.onerror = () => finish(false);
    v.onloadedmetadata = () => {
      if (stale() || !v.videoWidth) { finish(false); return; }
      v.currentTime = Number.isFinite(v.duration) ? Math.min(1, v.duration / 2) : 0;
    };
    v.onseeked = () => {
      if (stale()) { finish(false); return; }
      const k = Math.min(1, px / Math.max(v.videoWidth, v.videoHeight));
      canvas.width = Math.max(1, Math.round(v.videoWidth * k));
      canvas.height = Math.max(1, Math.round(v.videoHeight * k));
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      finish(!!ctx);
    };
    v.src = url;
  });
}
