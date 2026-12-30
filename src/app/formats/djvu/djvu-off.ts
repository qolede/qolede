// =================================================================================================
// 【追加 0.12461】DjVu のページの絵を、本体の外 (djvu-worker) で作る (速さのレビュー 5 巡目 セット 1)。
//   A4・300 dpi のカラー 1 ページで復号と PNG 化に約 0.5 秒かかり、本体で行うとページを送るたびに画面が止まっていた。
//   ・頼みは 1 件ずつ Worker に渡す。待っている間に要らなくなった頼み (stale) は渡さずに捨てる
//   ・Worker は使うときに起こし、使い終わって 30 秒たつか、別の成果品を開けば止める (開いていた文書の記憶も返る)
//   ・起こせない・落ちた・絵にできないときは null を返し、呼び手 (djvu-view) が本体で描く
// =================================================================================================
import { errorWithKind } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { kernelsModule } from '../../../common/wasm/kernels';
import type { DjvuPageInfo } from './djvu-read';
import DjvuWorker from './djvu-worker.ts?worker&inline';

type Reply = { id: number; ok: boolean; pages?: DjvuPageInfo[]; w?: number; h?: number; blob?: Blob; kind?: string; message?: string; worker?: boolean };   // Worker の返事 (worker: 真なら本体で描き直す)
export interface DjvuPng { blob: Blob; pages: DjvuPageInfo[]; w: number; h: number }

export const DjvuOff = {
  worker: null as Worker | null,
  broken: false,
  seq: 0,
  wait: null as { id: number; done: (r: Reply) => void } | null,   // 今 Worker に渡している頼み (1 件だけ)
  queue: Promise.resolve() as Promise<unknown>,
  idle: 0 as ReturnType<typeof setTimeout> | 0,
  make: (): Worker => new DjvuWorker(),   // 試験で差し替える
  stop() {   // Worker を止める。渡している頼みは本体で描き直させる
    const w = DjvuOff.worker, p = DjvuOff.wait;
    DjvuOff.worker = null; DjvuOff.wait = null;
    if (DjvuOff.idle) { clearTimeout(DjvuOff.idle); DjvuOff.idle = 0; }
    if (w) w.terminate();
    p?.done({ id: p.id, ok: false, worker: true });
  },
  start(): Worker | null {   // Worker を起こす。起こせなければ null
    if (DjvuOff.worker || DjvuOff.broken) return DjvuOff.worker;
    try {
      const w = DjvuOff.make();
      w.onmessage = (e: MessageEvent) => {
        const d = e.data as Reply, p = DjvuOff.wait;
        if (p?.id !== d.id) return;
        DjvuOff.wait = null;
        p.done(d);
      };
      w.onerror = () => { DjvuOff.broken = true; DjvuOff.stop(); };   // 落ちたら、以後は本体で描く
      DjvuOff.worker = w;
    } catch (e) {
      ignored('Worker を起こせないときは本体で描く', e);
      DjvuOff.broken = true;
    }
    return DjvuOff.worker;
  },
  /* Worker に 1 件頼む。前の頼みが済んでから渡す。null = 外ではできなかった、'stale' = 要らなくなった */
  ask(file: Blob, page: number, maxSide: number, stale?: () => boolean): Promise<Reply | null | 'stale'> {
    const one = async (): Promise<Reply | null | 'stale'> => {
      if (stale?.()) return 'stale';
      const w = DjvuOff.start();
      if (!w) return null;
      if (DjvuOff.idle) { clearTimeout(DjvuOff.idle); DjvuOff.idle = 0; }
      const id = ++DjvuOff.seq;
      const d = await new Promise<Reply>(done => {
        DjvuOff.wait = { id, done };
        try { w.postMessage({ id, file, page, maxSide, kernels: kernelsModule() }); }
        catch (err) { DjvuOff.wait = null; done({ id, ok: false, worker: true }); ignored('渡せないときは本体で描く', err); }
      });
      if (DjvuOff.worker) DjvuOff.idle = setTimeout(() => { DjvuOff.idle = 0; if (!DjvuOff.wait) DjvuOff.stop(); }, 30000);
      if (d.ok) return d;
      if (d.worker) return null;
      throw errorWithKind(d.message || '', d.kind);
    };
    const p = DjvuOff.queue.then(one);
    DjvuOff.queue = p.catch(e => ignored('前の頼みの失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
    return p;
  },
  /* page 番のページの PNG。stale が真になっていれば 'stale'、外でできなければ null */
  async png(file: Blob, page: number, maxSide: number, stale?: () => boolean): Promise<DjvuPng | null | 'stale'> {
    const d = await DjvuOff.ask(file, page, maxSide, stale);
    return d === 'stale' ? d : d?.blob && d.pages ? { blob: d.blob, pages: d.pages, w: d.w || 0, h: d.h || 0 } : null;
  },
  /* ページの一覧。外でできなければ null */
  async info(file: Blob): Promise<DjvuPageInfo[] | null> {
    const d = await DjvuOff.ask(file, -1, 0);
    return d && d !== 'stale' ? d.pages || null : null;
  },
};
