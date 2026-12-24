// 【追加 0.864】長い処理の待ちの表示を 1 つの型にそろえる (改良案 U17)。
//   (1) 何をしているか、(2) 進み具合 (分かれば割合、分からなければ動く帯と経過の秒)、(3) 長くかかる処理は「中止」。
// 裏の作り (Worker かどうか) は揃えない。表示と、中止したら途中で止めて「中止しました」と出す約束だけを揃える。
// 中止のボタンは CANCEL_AFTER_MS を過ぎてから出す (すぐ終わる処理でちらつかないように)。部品は何も読まない。
const CANCEL_AFTER_MS = 3000;
const ELAPSED_AFTER_MS = 2000;

export interface BusyHandle {   // 待ち表示 1 つを動かす取っ手
  el: HTMLElement;
  /** fraction: 0〜1 (分からなければ null)。detail: 何件目など */
  set(fraction: number | null, detail?: string): void;
  /** 終わった (表示を外す) */
  done(): void;
}

export const Busy = {
  /** host の中に待ちの表示を出す。cancel を渡すと、長くかかったときに「中止」を出す */
  show(host: HTMLElement, what: string, opts: { cancel?: () => void; cancelText?: string; cancelNow?: boolean } = {}): BusyHandle {   // 【変更 0.3961】cancelNow: 「中止」を初めから出す (長くかかると分かっている大きなファイル)
    const el = document.createElement('div');
    el.className = 'qd-busy';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    const head = document.createElement('div');
    head.className = 'qd-busy-what';
    head.textContent = what + '…';
    const bar = document.createElement('div');
    bar.className = 'qd-busy-bar qd-busy-indef';
    const fill = document.createElement('i');
    bar.appendChild(fill);
    const foot = document.createElement('div');
    foot.className = 'qd-busy-foot';
    const time = document.createElement('span');
    time.className = 'qd-busy-time';
    // 【追加 0.903】経過の秒は読み上げさせない (0.877 のレビューの K11)。0.902 までは role="status" の中で書き換えるので、
    // 1 秒ごとに読み上げが入った。何を読み込んでいるかの 1 行 (と進み具合) だけが読まれる
    time.setAttribute('aria-hidden', 'true');
    foot.appendChild(time);
    let stop: HTMLButtonElement | null = null;
    if (opts.cancel) {
      stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'qd-busy-stop';
      stop.textContent = '中止';
      stop.title = opts.cancelText || 'この読み込みをやめます (ほかのファイルを開いてもやめます)';
      stop.hidden = !opts.cancelNow;
      stop.addEventListener('click', () => {
        handle.done();
        if (opts.cancel) opts.cancel();
      });
      stop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
      foot.appendChild(stop);
    }
    el.append(head, bar, foot);
    host.appendChild(el);
    const t0 = performance.now();
    const tick = setInterval(() => {
      if (!el.isConnected) { clearInterval(tick); return; }
      const ms = performance.now() - t0;
      if (ms >= ELAPSED_AFTER_MS) time.textContent = '経過 ' + Math.floor(ms / 1000) + ' 秒';
      if (stop && ms >= CANCEL_AFTER_MS) stop.hidden = false;
    }, 500);
    const handle: BusyHandle = {
      el,
      set(fraction, detail) {   // 進みの棒と説明を書き直す
        if (fraction === null || !Number.isFinite(fraction)) bar.classList.add('qd-busy-indef');
        else {
          bar.classList.remove('qd-busy-indef');
          fill.style.width = Math.round(Math.max(0, Math.min(1, fraction)) * 100) + '%';
        }
        const t = what + '…' + (detail ? ' ' + detail : '');
        if (head.textContent !== t) head.textContent = t;
      },
      done() {   // 知らせを消す
        clearInterval(tick);
        el.remove();
      }
    };
    return handle;
  },
  /** 中止したあとに残す一文 */
  // 【修正 0.901】retry (読み直すボタン) を渡せるようにした (0.877 のレビューの R3)。0.900 までは「もう一度開くと読み直します」と出したが、
  // 同じファイルを選び直しても開き直さない作りなので、何も起きなかった。ボタンが無いときは、ほかのファイルへ移って戻る手順を書く
  stopped(host: HTMLElement, what: string, retry?: HTMLButtonElement | null) {
    const el = document.createElement('div');
    el.className = 'qd-busy qd-busy-stopped';
    el.setAttribute('role', 'status');
    const t = document.createElement('span');
    t.textContent = what + 'を中止しました。' + (retry ? '' : 'ほかのファイルを開いてから戻ると読み直します');
    el.appendChild(t);
    if (retry) el.append(' ', retry);
    host.appendChild(el);
  }
};
