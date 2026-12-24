// =================================================================================================
// 【追加 0.740】音声の再生 (AudioView)。総合改善提案の V5 (MP3・WAVE を開けるようにする)。
//
// formats/media/video-view (VideoView) と同じ作法。ブラウザー標準の audio 要素で再生するので、部品は増やさず、ネットにも繋がない。
// Blob URL はファイル全体を読み込まないので、長い録音でも開ける。音が出るので自動では再生しない。再生できるかは
// 中身の符号化で決まるので、拡張子で断らずに試し、ブラウザーが断ったときに案内を出す。
// =================================================================================================
import { pageEl } from '../../base/prelude';
import { devLog } from '../../../common/ignore';   // 【追加 0.825】
import { showUnsupported } from '../../shell/unsupported';
import { failText, goneErrorOf } from '../../../common/errors';   // 【追加 0.901】
import { formatDuration } from './video-view';
import { readWavHead, wavCodecName } from './wav-adpcm';   // 【追加 0.3111】
import type { ScanFile } from '../../base/file-rec';

/** 再生できたときの長さ */
export interface AudioInfo { duration: number; }

const WAIT_MS = 20000;   // この間に見出しを読めなくても、再生の操作は残す

export const AudioView = {
  gen: 0,
  file: null as ScanFile | null,
  info: null as AudioInfo | null,
  detach: null as (() => void) | null,
  lateInfo: null as (() => void) | null,   // 【追加 0.825】待ちの後に見出しが届いたときに呼ぶ (shell/start が状態欄の描き直しを入れる)   // 今の音声の見張りを外す関数
  // url は showPreview が作り、次のファイルへ移るときに解放する。isLive は、まだこの表示の番かどうか
  load(file: ScanFile, url: string, isLive: () => boolean) {
    const box = pageEl('view-audio');
    const el = pageEl('view-audio-player') as HTMLAudioElement;
    const gen = ++AudioView.gen;
    AudioView.file = file;
    AudioView.info = null;
    pageEl('view-audio-name').textContent = file.name;
    box.style.display = 'flex';
    if (AudioView.detach) AudioView.detach();
    return new Promise<void>(resolve => {
      // 画面の側の待ち (resolve) と、見張りを外すこと (detach) を分ける (VideoView と同じ)。
      // 待ちが終わった後も、見出しかエラーが届くか、次の音声・後片付けまでは見張る
      // 【変更 0.3754】見張りは 1 つの AbortController の signal で付け、abort() 1 回で外す (新しい書き方の 2 回目の K3)。
      // 見出し (loadedmetadata) は 1 度だけ受ける (once)
      const watch = new AbortController();
      const detach = () => {   // 見張りを外す
        watch.abort();
        if (AudioView.detach === detach) AudioView.detach = null;
      };
      const finish = () => {   // 待ちを終える
        clearTimeout(timer);
        detach();
        resolve();
      };
      const refuse = () => {   // 再生できないときの後始末 (再生の欄を隠して知らせを出す)
        box.style.display = 'none';
        el.removeAttribute('src');
        el.load();
        // 【変更 0.3111】WAV は中の方式で鳴るかが決まるので「WAVE は再生できます」とは書かず、鳴る方式を挙げ、WAV なら中の方式の名前を足す
        const say = (inside: string) => showUnsupported('この音声' + inside + 'は、このブラウザーでは再生できません。WAVE (PCM・A-law・μ-law・IMA ADPCM・Microsoft ADPCM)・' +
          'MP3・AAC (m4a)・Ogg・FLAC は再生できます。WMA や、ほかの方式の WAV などは、この音声に対応したソフトで開いてください。');
        say('');
        if (/\.wave?$/i.test(file.name) && typeof file.slice === 'function') {
          void Promise.resolve().then(() => file.slice(0, 65536).arrayBuffer()).then(b => {
            const h = readWavHead(new Uint8Array(b), file.size);
            if (h && gen === AudioView.gen && isLive() && refused) say(' (WAV の中の方式は ' + wavCodecName(h.tag) + ')');
          }).catch(e => devLog('WAV の見出し', e));
        }
        // 【修正 0.901】ファイルそのものを読めなくなっているとき (移動・削除・変更・USB やネットワークが切れた) は、
        // 「再生できません」ではなく、読めないことを出す (0.877 のレビューの R4)。要素のエラーからは理由が分からないので、頭を読んで確かめる
        void goneErrorOf(file).then(gone => { if (gone && gen === AudioView.gen && isLive()) showUnsupported(failText('この音声', gone, '再生'), true); });
      };
      const GEN = () => AudioView.gen;   // 今の音声の世代
      let waited = false;
      // 【変更 0.952】見出しを読めた後も、次の音声・後片付けまでエラーを見張る (動画の 0.786 と同じ)。0.951 までは見出しが届いた時点で
      // エラーの見張りも外し、中身の壊れた MP3・WAV が途中で黙って止まった
      let refused = false;
      const onMeta = () => {   // 見出し (長さなど) が読めたとき
        if (gen === AudioView.gen && isLive()) AudioView.info = { duration: el.duration };
        // 【追加 0.825】待ち (WAIT_MS) が先に終わった後に見出しが届いたら、状態欄を描き直す。0.824 までは、遅いドライブの長い録音などで
        // 長さが状態欄に出ず、そのファイルを選び直すまで出なかった
        if (waited && gen === GEN() && isLive() && AudioView.lateInfo) { try { AudioView.lateInfo(); } catch (e) { devLog('lateInfo', e); } }
        if (gen !== AudioView.gen || !isLive()) { finish(); return; }
        clearTimeout(timer);
        resolve();
      };
      const onError = () => {   // 読めなかったとき
        if (!refused && gen === AudioView.gen && isLive()) { refused = true; refuse(); }
        finish();
      };
      const timer = setTimeout(() => { waited = true; resolve(); }, WAIT_MS);   // 待ちだけを終える
      AudioView.detach = detach;
      el.addEventListener('loadedmetadata', onMeta, { once: true, signal: watch.signal });
      el.addEventListener('error', onError, { signal: watch.signal });
      el.src = url;
    });
  },
  // 止めて手放す。隠すだけでは音が鳴り続け、ファイルも掴んだままになる
  dispose() {
    if (AudioView.detach) AudioView.detach();
    AudioView.gen++;
    AudioView.file = null;
    AudioView.info = null;
    const el = document.getElementById('view-audio-player') as HTMLAudioElement | null;
    if (!el || !el.getAttribute('src')) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
  },
  // 音声の再生の操作盤にフォーカスがあるあいだは、矢印と Space を再生の操作に使う (←→ でファイルが変わらないように)。Esc で外すと戻る
  ownsKeys(target: Element | null) {
    return !!target && target.id === 'view-audio-player';
  },
  statusText(file: ScanFile | null) {   // 下の状態表示の字 (音声の情報)
    const inf = AudioView.info;
    if (!inf || file !== AudioView.file) return '';
    const len = formatDuration(inf.duration);
    if (!len) return '';
    return '<span class="sb-sep">│</span><span class="sb-k">長さ</span> ' + len;
  }
};
