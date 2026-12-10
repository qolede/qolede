// 【追加 0.1762】図面を読んでいる間の待ちの表示 (作者の求め、時間のかかる作業で進み具合を出す)。0.1761 までは、読み終わるまで図面の所が
//   白いままだった (300 MB の dcz で約 10 秒)。図面の所に共通の待ちの表示 (base/busy) を重ね、段階 (ファイルを読む・図形を読み取る・
//   受け取る) と割合を出す。割合を知らせない形式は動く帯と経過の秒。長くかかったら「中止」を出す。すぐ終わる図面でちらつかないよう、
//   SHOW_AFTER_MS たってから出す
import { Busy, type BusyHandle } from '../../base/busy';
import { pageEl } from '../../base/prelude';
import type { CadProgress } from './cad-worker-pool';

const SHOW_AFTER_MS = 400;
/** 全体の割合: ファイルを読む所 0〜0.3、図形を読み取る所 0.3〜1 */
const READ_SHARE = 0.3;

export interface CadLoadingHandle {
  progress: CadProgress;
  /** 終わった (成功・失敗とも)。表示を外す */
  done(): void;
}

export const CadLoading = {
  start(cancel: () => void): CadLoadingHandle {
    let busy: BusyHandle | null = null, ended = false;
    let state: { f: number | null; detail: string } = { f: 0, detail: 'ファイルを読んでいます' };
    const host = pageEl('view-unsupported');
    const apply = () => { if (busy) busy.set(state.f, '(' + state.detail + (state.f !== null ? ' ' + Math.round(state.f * 100) + '%' : '') + ')'); };
    const timer = setTimeout(() => {
      if (ended) return;
      pageEl('unsupported-main').textContent = '';
      for (const b of host.querySelectorAll('.qd-reopen, .qd-zip-in, .qd-busy')) b.remove();
      host.classList.add('vu-over', 'vu-busy');
      host.style.display = 'flex';
      busy = Busy.show(host, '図面を読み込んでいます', { cancel, cancelText: 'この図面の読み込みをやめます' });
      apply();
    }, SHOW_AFTER_MS);
    return {
      progress(stage, f) {
        if (stage === 'read') state = { f: (f ?? 0) * READ_SHARE, detail: 'ファイルを読んでいます' };
        else if (stage === 'parse') state = { f: f === null ? null : READ_SHARE + (1 - READ_SHARE) * f, detail: '図形を読み取っています' };
        else state = { f: null, detail: '読み取った図形を受け取っています' };
        apply();
      },
      done() {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (!busy) return;
        busy.done();
        // vu-busy が付いたままなら、まだこの待ちの表示の場所 (ほかの案内 = showUnsupported が入れ替えていたら外れている)
        if (host.classList.contains('vu-busy')) { host.classList.remove('vu-over', 'vu-busy'); host.style.display = 'none'; }
      },
    };
  },
};
