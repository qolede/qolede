// =================================================================================================
// 【追加 0.12461】大きな 7z・RAR の中身を、本体の外 (archive-worker) で取り出す (速さのレビュー 5 巡目 セット 1)。
//   展開は途中で手を離せないので、本体で行うと書庫の大きさに比例して画面が固まった。
//   ・common/archive/archive の ArchiveOffHook.extract にここの run を入れる。1 MB に満たない書庫は、今までどおりその場で展開する
//   ・Worker は書庫ごとに起こし、済んだら止める (部品のメモリーは縮まないので、止めて返す)。同時に動かすのは 1 つ
//   ・起こせない・落ちたとき (メモリー不足など) は null を返し、本体がその場で展開する
// =================================================================================================
import { ArchiveOffHook } from '../../common/archive/archive';
import type { ArchiveOut } from '../../common/archive/archive';
import { errorWithKind } from '../../common/errors';
import { ignored } from '../../common/ignore';
import { kernelsModule } from '../../common/wasm/kernels';
import { rarModule } from '../../common/wasm/rar-pack';
import { sevenzModule } from '../../common/wasm/sevenz-pack';
import ArchiveWorker from './archive-worker.ts?worker&inline';

type Reply = { out?: ArchiveOut[]; kind?: string; message?: string };   // Worker の返事 (どちらも無ければ Worker が使えなかった)

export const ArchiveOff = {
  broken: false,   // 起こせなかった (以後は本体で展開する)
  queue: Promise.resolve() as Promise<unknown>,
  make: (): Worker => new ArchiveWorker(),   // 試験で差し替える
  /* 本体の外で展開する。結果・誤りは sevenzExtract・rarExtract と同じ。null = 外では展開できなかった */
  run(kind: '7z' | 'rar', u8: Uint8Array, each: number, total: number): Promise<ArchiveOut[] | null> {
    const one = async (): Promise<ArchiveOut[] | null> => {
      if (ArchiveOff.broken) return null;
      const module = await (kind === '7z' ? sevenzModule : rarModule)();
      let w: Worker | null = null;
      const d = await new Promise<Reply>(res => {
        try {
          w = ArchiveOff.make();
          w.onmessage = (e: MessageEvent) => res(e.data as Reply);
          w.onerror = () => res({});
          w.onmessageerror = () => res({});
          w.postMessage({ kind, u8, each, total, module, kernels: kernelsModule() });   // 書庫のバイト列は写して渡す (外で展開できないとき、本体が使う)
        } catch (e) {
          ignored('Worker を起こせない・渡せないときは本体で展開する', e);
          if (!w) ArchiveOff.broken = true;
          res({});
        }
      });
      (w as Worker | null)?.terminate();
      if (d.out) return d.out;
      if (d.message === undefined) return null;
      throw errorWithKind(d.message, d.kind);
    };
    const p = ArchiveOff.queue.then(one);
    ArchiveOff.queue = p.catch(e => ignored('前の書庫の失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
    return p;
  },
};

ArchiveOffHook.extract = ArchiveOff.run;
