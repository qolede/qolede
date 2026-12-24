// 【追加 0.1772】図面を読んでいる間の待ちの表示 (作者の求め、時間のかかる作業で進み具合を出す)。0.1761 までは、読み終わるまで図面の所が
//   白いままだった (300 MB の dcz で約 10 秒)。図面の所に共通の待ちの表示 (base/busy) を重ね、段階 (ファイルを読む・図形を読み取る・
//   受け取る) と割合を出す。割合を知らせない形式は動く帯と経過の秒。長くかかったら「中止」を出す。すぐ終わる図面でちらつかないよう、
//   SHOW_AFTER_MS たってから出す
import { Busy, type BusyHandle } from '../../base/busy';
import { pageEl } from '../../base/prelude';
import type { CadProgress } from './cad-worker-pool';
import { mbText } from '../../../common/size-text';

const SHOW_AFTER_MS = 400;
/** 全体の割合: ファイルを読む所 0〜0.3、図形を読み取る所 0.3〜1 */
const READ_SHARE = 0.3;

export interface CadLoadingHandle {   // 図面を読む間の表示を動かす取っ手
  progress: CadProgress;
  /** 終わった (成功・失敗とも)。表示を外す */
  done(): void;
}

export const CadLoading = {
  /** 【変更 0.3961】bigBytes: ふだんの上限を超える大きなファイルの大きさ (見出しに添え、「中止」を初めから出す。「開く」を押さずに読むので)。
   *  what: 図面でないもの (大きな TIFF の '画像') にも同じ待ちの表示を使う。段階を知らせないので、動く帯と経過の秒だけ */
  start(cancel: () => void, bigBytes = 0, what = '図面'): CadLoadingHandle {
    let busy: BusyHandle | null = null, ended = false;
    let state: { f: number | null; detail: string } = what === '図面' ? { f: 0, detail: 'ファイルを読んでいます' } : { f: null, detail: '' };
    const host = pageEl('view-unsupported');
    const apply = () => { if (busy) busy.set(state.f, state.detail ? '(' + state.detail + (state.f !== null ? ' ' + Math.round(state.f * 100) + '%' : '') + ')' : ''); };   // 今の状態を待ちの表示に映す
    const timer = setTimeout(() => {
      if (ended) return;
      pageEl('unsupported-main').textContent = '';
      for (const b of host.querySelectorAll('.qd-reopen, .qd-zip-in, .qd-busy')) b.remove();
      host.classList.add('vu-over', 'vu-busy');
      host.style.display = 'flex';
      busy = Busy.show(host, (bigBytes ? '大きな' + what + ' (' + mbText(bigBytes) + ') ' : what) + 'を読み込んでいます', { cancel, cancelText: 'この' + what + 'の読み込みをやめます', cancelNow: bigBytes > 0 });
      apply();
    }, SHOW_AFTER_MS);
    return {
      progress(stage, f) {   // 読み込みの進みを出す
        if (stage === 'read') state = { f: (f ?? 0) * READ_SHARE, detail: 'ファイルを読んでいます' };
        else if (stage === 'parse') state = { f: f === null ? null : READ_SHARE + (1 - READ_SHARE) * f, detail: '図形を読み取っています' };
        else state = { f: null, detail: '読み取った図形を受け取っています' };
        apply();
      },
      done() {   // 読み込みの終わり (1 度だけ)
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (!busy) return;
        // 【変更 0.3961】自分の表示がまだ出ているときだけ場所を片付ける。大きな TIFF は「中止」の後も復号が続いて遅れて done が来るので、
        //   その間に開いた別のファイルの待ちの表示 (同じ場所) を消さない
        const mine = busy.el.isConnected;
        busy.done();
        // vu-busy が付いたままなら、まだこの待ちの表示の場所 (ほかの案内 = showUnsupported が入れ替えていたら外れている)
        if (mine && host.classList.contains('vu-busy')) { host.classList.remove('vu-over', 'vu-busy'); host.style.display = 'none'; }
      },
    };
  },
};
