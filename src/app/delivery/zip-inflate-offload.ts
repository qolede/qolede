// =================================================================================================
// 【追加 0.12245】ZIP の大きな Deflate の中身を、本体の外 (zip-inflate-worker) で展開する (速さのレビュー 4 巡目 セット 8)。
//   展開は途中で手を離せないので、本体で行うと 133 MB の中身 1 件で画面が 0.84 秒、上限の 1 GB では数秒止まり、中止も効かなかった。
//   展開に使った部品のメモリー (最大で展開後の大きさ) も、Worker を止めれば返る (本体の部品のメモリーは縮まない)。
//   ・ZipReader.bigInflater にここの run を入れる。小さな中身は common/archive/zip が今までどおりその場で展開する
//   ・Worker は使うときに起こし、使い終わって 5 秒たてば止める。起こせない・落ちたときは null を返し、本体がその場で展開する
// =================================================================================================
import { ZipReader } from '../../common/archive/zip';
import type { ZipEntry } from '../../common/archive/zip';
import { errorWithKind } from '../../common/errors';
import { ignored } from '../../common/ignore';
import { kernelsModule } from '../../common/wasm/kernels';
import ZipInflateWorker from './zip-inflate-worker.ts?worker&inline';

type Reply = { id: number; ok: boolean; bytes?: Uint8Array; crcZero?: boolean; kind?: string; message?: string; tooLarge?: boolean; worker?: boolean };   // Worker の返事 (worker: 真なら Worker が使えず、本体で展開し直す)

export const ZipInflateOff = {
  worker: null as Worker | null,
  broken: false,
  seq: 0,
  waits: new Map<number, (r: Reply) => void>(),
  idle: 0 as ReturnType<typeof setTimeout> | 0,
  make: (): Worker => new ZipInflateWorker(),   // 試験で差し替える
  stop() {   // Worker を止める
    const w = ZipInflateOff.worker;
    ZipInflateOff.worker = null;
    if (w) w.terminate();
  },
  start(): Worker | null {   // Worker を起こす。起こせなければ null
    if (ZipInflateOff.worker || ZipInflateOff.broken) return ZipInflateOff.worker;
    try {
      const w = ZipInflateOff.make();
      w.onmessage = (e: MessageEvent) => {
        const d = e.data as Reply;
        const f = ZipInflateOff.waits.get(d.id);
        ZipInflateOff.waits.delete(d.id);
        f?.(d);
      };
      // 落ちたら、待っているものは本体で展開し直し、以後は Worker を使わない
      w.onerror = () => {
        ZipInflateOff.broken = true;
        ZipInflateOff.stop();
        const ws = [...ZipInflateOff.waits.values()];
        ZipInflateOff.waits.clear();
        for (const f of ws) f({ id: 0, ok: false, worker: true });
      };
      ZipInflateOff.worker = w;
    } catch (e) {
      ignored('Worker を起こせないときは本体で展開する', e);
      ZipInflateOff.broken = true;
    }
    return ZipInflateOff.worker;
  },
  /* 本体の外で展開する。結果・誤りは ZipReader._inflateKernels と同じ。null = 外では展開できなかった */
  async run(raw: Uint8Array, entry: ZipEntry, want: number, maxBytes: number): Promise<Uint8Array | null> {
    const w = ZipInflateOff.start();
    if (!w) return null;
    if (ZipInflateOff.idle) { clearTimeout(ZipInflateOff.idle); ZipInflateOff.idle = 0; }
    const id = ++ZipInflateOff.seq;
    const d = await new Promise<Reply>(res => {
      ZipInflateOff.waits.set(id, res);
      try {
        const copy = raw.slice();   // 書庫のまとめて読んだ範囲の一部なので、その分だけ写して渡す (元はほかの中身も使う)
        // 渡すのは展開に要る欄だけ (合言葉などは渡さない。暗号は common/archive/zip が先に解いてある)
        const e = { name: entry.name, uSize: entry.uSize, cSize: entry.cSize, crc: entry.crc, method: 8 } as ZipEntry;
        w.postMessage({ id, raw: copy, entry: e, want, maxBytes, kernels: kernelsModule() }, [copy.buffer]);
      } catch (err) { ZipInflateOff.waits.delete(id); res({ id, ok: false, worker: true }); ignored('渡せないときは本体で展開する', err); }
    });
    if (!ZipInflateOff.waits.size) ZipInflateOff.idle = setTimeout(() => { ZipInflateOff.idle = 0; if (!ZipInflateOff.waits.size) ZipInflateOff.stop(); }, 5000);
    if (d.ok && d.bytes) {
      if (d.crcZero) ZipReader._crcZero(entry.name);
      return d.bytes;
    }
    if (d.worker) return null;
    if (d.tooLarge) throw ZipReader._tooLarge(entry);
    throw errorWithKind(d.message || '', d.kind);
  },
};

ZipReader.bigInflater = ZipInflateOff.run;
