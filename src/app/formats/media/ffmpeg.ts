// =================================================================================================
// 【追加 0.10771】FFmpeg の部品 (rust/ffmpeg → src/vendor/ffmpeg、FFmpeg 9.1 の一部、LGPL-2.1 以降) を本体から使う所。
//   ・部品は使うときに初めて広げて組み立てる (WebAssembly.Module。Worker は Brotli を広げられないので、組み立てたものを渡す)。
//   ・詰め替えは Worker (ffmpeg-worker.ts) で行い、画面を止めない。Worker は使うときに起こし、30 秒使わなければ止める。
//     中止 (stale) は Worker ごと止める。Worker を起こせないとき (試験など) は、ファイルを読み込んで本体で行う。
//   ・video 要素が MP4 の中で再生できる形式は本体で調べて渡す (canPlayType は Worker に無い)。
// =================================================================================================
import ffPack from '../../../vendor/ffmpeg/ffmpeg.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/wasm/base64';
import { FormatError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { ffProbe, ffRemux, FfRemuxError, type FfProbeInfo, type FfRemuxResult, type Playable } from './ffmpeg-remux';
import FfmpegWorker from './ffmpeg-worker.ts?worker&inline';

let modPromise: Promise<WebAssembly.Module> | null = null;
/* FFmpeg の部品を一度だけ広げて組み立てる */
export function ffmpegModule(): Promise<WebAssembly.Module> {
  if (!modPromise) {
    modPromise = (async () => WebAssembly.compile(await unpackGzipBase64(await ffPack())))();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

/* video 要素が MP4 の中で再生できる音の形式 (鍵は FFmpeg の方式の名前) */
export function playableInMp4(): Playable {
  const q: Record<string, string> = {
    ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"', aac: 'audio/mp4; codecs="mp4a.40.2"', mp3: 'audio/mp4; codecs="mp4a.6b"', opus: 'audio/mp4; codecs="opus"', flac: 'audio/mp4; codecs="flac"',
  };
  const out: Playable = {};
  let v: HTMLVideoElement | null = null;
  try { v = document.createElement('video'); } catch (e) { ignored('video 要素が無いときは、AAC だけを再生できるとみなす', e); }
  for (const k of Object.keys(q)) out[k] = v ? v.canPlayType(q[k]) !== '' : k === 'aac';
  return out;
}

type Msg = { id: number; type: 'progress'; f: number } | { id: number; type: 'done'; blob: Blob; notes: string[] } | { id: number; type: 'probe'; info: FfProbeInfo | null } | { id: number; type: 'error'; kind: string; message: string };   // Worker から届く知らせ
const Runner = {
  worker: null as Worker | null,
  broken: false,
  seq: 0,
  waits: new Map<number, (m: Msg) => void>(),
  idle: 0 as ReturnType<typeof setTimeout> | 0,
  stop(aborted?: number) {   // Worker を止める。aborted は中止する仕事の番号 (ほかに待っていた仕事は起こし直した Worker でやり直す)
    const w = Runner.worker;
    Runner.worker = null;
    if (w) w.terminate();
    // 止めた Worker で待っていたものは失敗にする
    const ws = [...Runner.waits.entries()];
    Runner.waits.clear();
    for (const [id, f] of ws) f({ id, type: 'error', kind: id === aborted ? 'abort' : 'restart', message: '中止しました' });
  },
  start(): Worker | null {   // Worker を起こす (使えなければ null)
    if (Runner.worker || Runner.broken) return Runner.worker;
    try {
      if (typeof Worker === 'undefined') throw new Error('Worker が無い');
      const w = new FfmpegWorker();
      w.onmessage = (e: MessageEvent) => { const d = e.data as Msg; Runner.waits.get(d.id)?.(d); };
      w.onerror = () => {
        Runner.broken = true;
        const ws = [...Runner.waits.entries()];
        Runner.waits.clear();
        Runner.stop();
        for (const [id, f] of ws) f({ id, type: 'error', kind: 'worker', message: 'Worker が止まりました' });
      };
      Runner.worker = w;
    } catch (e) {
      ignored('Worker を起こせないときは本体で詰め替える', e);
      Runner.broken = true;
    }
    return Runner.worker;
  },
};

const abortError = () => { const x = new Error('中止しました'); x.name = 'AbortError'; return x; };   // 中止の誤りを作る

/* Worker に頼んで答えを待つ。Worker を起こせなければ null。onProgress が false を返したら Worker ごと止める (中止で返る) */
async function ask(w: Worker, payload: Record<string, unknown>, onProgress?: (f: number) => boolean): Promise<Msg> {
  if (Runner.idle) { clearTimeout(Runner.idle); Runner.idle = 0; }
  const id = ++Runner.seq;
  const d = await new Promise<Msg>(res => {
    Runner.waits.set(id, m => {
      if (m.type === 'progress') {
        // 中止は Worker ごと止める (詰め替えの途中は Worker が手を離さない)。止めると待っているものは中止で返る
        if (onProgress && !onProgress(m.f)) Runner.stop(id);
        return;
      }
      Runner.waits.delete(id);
      res(m);
    });
    try { w.postMessage({ id, ...payload }); } catch (e) { Runner.waits.delete(id); Runner.broken = true; Runner.stop(); res({ id, type: 'error', kind: 'worker', message: String((e as Error)?.message || e) }); }
  });
  if (!Runner.waits.size && Runner.worker) Runner.idle = setTimeout(() => { Runner.idle = 0; if (!Runner.waits.size) Runner.stop(); }, 30000);
  return d;
}

/* MPEG-TS・MP4 を MP4 に詰め替える (formats/media/ts-remux が呼ぶ)。progress は 0〜1。stale が true を返したら中止 (AbortError) */
export async function ffmpegRemux(file: Blob, from: 'ts' | 'mp4', opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<FfRemuxResult> {
  const mod = await ffmpegModule();
  const playable = playableInMp4();
  if (opts.stale?.()) throw abortError();
  const w = Runner.start();
  let r: FfRemuxResult;
  if (w) {
    const d = await ask(w, { mod, file, from, playable }, f => { if (opts.stale?.()) return false; opts.progress?.(f); return true; });
    if (d.type === 'error') {
      if (d.kind === 'abort') throw abortError();
      if (d.kind !== 'worker' && d.kind !== 'restart') throw new FormatError(d.message);
      return ffmpegRemux(file, from, opts);   // Worker が落ちた (以後は本体で) か、ほかの仕事の中止で止めた (起こし直してやり直す)
    }
    if (d.type !== 'done') throw new FormatError('再生できる形に直せません。');
    r = { blob: d.blob, notes: d.notes };
  } else {
    // 本体で詰め替える (Worker を起こせないとき)。ファイルは丸ごと読む
    const all = new Uint8Array(await file.arrayBuffer());
    try {
      r = await ffRemux(mod, { size: all.length, from, playable, read: (pos, n) => all.subarray(pos, pos + n), progress: f => { opts.progress?.(f); return !!opts.stale?.(); } });
    } catch (e) {
      if (e instanceof FfRemuxError) { if (e.kind === 'abort') throw abortError(); throw new FormatError(e.message, { cause: e }); }
      throw e;
    }
  }
  if (opts.stale?.()) throw abortError();
  return r;
}

/* 本体で調べるときに丸ごと読む大きさの上限 (Worker を起こせないとき。超えたら先頭だけ読む) */
const PROBE_WHOLE_BYTES = 64 << 20;
/* 【追加 0.10772】動画の入れ物と方式の名前 (FFmpeg の名前) を調べる (再生できない動画の案内)。分からなければ null */
export async function ffmpegProbe(file: Blob): Promise<FfProbeInfo | null> {
  const mod = await ffmpegModule();
  const w = Runner.start();
  if (w) {
    const d = await ask(w, { mod, file, probe: true });
    if (d.type === 'probe') return d.info;
    if (d.type === 'error' && d.kind === 'restart') return ffmpegProbe(file);
    if (!(d.type === 'error' && d.kind === 'worker')) return null;
  }
  const all = new Uint8Array(await file.slice(0, PROBE_WHOLE_BYTES).arrayBuffer());
  return ffProbe(mod, all.length, (pos, n) => all.subarray(pos, pos + n));
}
