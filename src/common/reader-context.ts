// 【追加 0.568】読み取りの共通の土台。中断の確かめ (alive)・進み具合 (progress)・画面に譲る (yield) を 1 つの形にする。
// ほかの分野を import しない。
import { ignored } from './ignore';
import { yieldToMain } from './yield-main';   // 【追加 0.3756】K9

export interface ReaderContext {
  alive(): boolean;                                // false になったら止める
  progress(frac: number, info: string): void;      // 進み具合 (0〜1 と、添える文)
  yield(): Promise<void>;                          // 時間がたっていれば画面に譲る
}

/** 文脈を作る。譲る間隔は文脈ごとに持つので、読み取りが重なっても混ざらない */
export function readerContext(alive?: () => boolean, progress?: (frac: number, info: string) => void, intervalMs = 40): ReaderContext {
  let last = performance.now();
  return {
    alive: alive || (() => true),
    progress: progress || (() => {}),
    async yield() {   // 前に譲ってから間が空いていれば、画面に 1 度譲る
      if (performance.now() - last < intervalMs) return;
      await yieldToMain();
      last = performance.now();
    },
  };
}

/**
 * 【追加 0.569】固定長のレコードを少しずつ読む (LAS・PLY の binary・PCD の binary)。
 * 1 回に 4 MB 分ずつ、alive を見て、読んで onBlock に渡し、進み具合を出して、譲る。中断したら false を返す。
 * onBlock の i は何番目のレコードからか、m はその回のレコードの数。
 */
export async function chunkedRead(file: Blob, ctx: ReaderContext, start: number, recLen: number, count: number, onBlock: (dv: DataView, i: number, m: number) => void): Promise<boolean> {
  const per = Math.max(1, Math.floor((4 * 1024 * 1024) / recLen));
  for (let i = 0; i < count; i += per) {
    if (!ctx.alive()) return false;
    const m = Math.min(per, count - i);
    onBlock(new DataView(await file.slice(start + i * recLen, start + (i + m) * recLen).arrayBuffer()), i, m);
    ctx.progress((i + m) / count, (i + m).toLocaleString('ja-JP') + ' / ' + count.toLocaleString('ja-JP') + ' 点');
    await ctx.yield();
  }
  return true;
}

const READ_WHOLE_SLICE_MS = 50;   // 【追加 0.4001】readWhole が続けて読む長さ (これを超えたら手を離す)
/**
 * 【追加 0.1791】ファイルを丸ごと、片ずつ流して読む (読んだバイト数を onRead に知らせる。丸ごとの arrayBuffer は進み具合が分からない)。
 * stopped が真になったら読むのをやめて null を返す (確保した領域はここを出て捨てられる)。読んでいる間に大きくなったら例外、
 * 小さくなったら読めた分だけ返す (どう扱うかは呼ぶ側)。0.1790 までは delivery/file-hash の read と formats/cad/cad-worker-pool の
 * readWithProgress が同じ繰り返しをそれぞれ書いていて、図面の方は中止を見ずに最後まで読んでいた (30 回目のレビュー R2・F1)
 */
export async function readWhole(file: Blob, onRead: (done: number) => void, stopped: () => boolean = () => false): Promise<Uint8Array | null> {
  const out = new Uint8Array(file.size);
  let at = 0;
  let since = performance.now();
  const ok = await streamBytes(file, async value => {
    if (at + value.length > out.length) throw new Error('読んだ大きさが合いません (読んでいる間にファイルの大きさが変わりました)');
    out.set(value, at);
    at += value.length;
    onRead(at);
    // 【追加 0.4001】READ_WHOLE_SLICE_MS ごとに画面へ手を離す。ディスクから続けて届く片は、手を離さずに次の片へ進むので、0.3981 までは
    //   172 MB の図面で 0.27 秒止まり、その間は進み具合の表示も描かれなかった
    if (performance.now() - since > READ_WHOLE_SLICE_MS) { await yieldToMain(); since = performance.now(); }
  }, { after: () => !stopped() });
  if (!ok) return null;
  return at === out.length ? out : out.subarray(0, at);
}

/**
 * 【追加 0.570】ファイルを流して読む。before・after は読む前・読んだ後の確かめで、false なら止める。
 * 【変更 0.1632】file は stream() を持つものなら何でもよい (Blob に限らない)。片ずつ読む繰り返しはここに 1 つ (delivery/file-hash・グリッド・STEP も使う)。
 * onChunk が false を返すと中断、'stop' を返すと読み終わった扱いで止める。止めるときと例外のときは必ず cancel する。
 * 最後まで読んだか 'stop' なら true、中断なら false を返す。
 */
export async function streamBytes(file: { stream(): ReadableStream<Uint8Array> }, onChunk: (b: Uint8Array) => Promise<boolean | 'stop' | void> | boolean | 'stop' | void, opts: { before?: () => boolean; after?: () => boolean } = {}): Promise<boolean> {
  const reader = file.stream().getReader();
  try {
    for (;;) {
      if (opts.before && !opts.before()) { await reader.cancel(); return false; }
      const { value, done } = await reader.read();
      if (opts.after && !opts.after()) { await reader.cancel(); return false; }
      if (done) return true;
      const r = await onChunk(value);
      if (r === false) { await reader.cancel(); return false; }
      if (r === 'stop') { await reader.cancel(); return true; }
    }
  } catch (e) {
    void reader.cancel().catch(err => ignored('元の例外の方を伝える', err));
    throw e;
  }
}

/**
 * 【追加 0.570】UTF-8 の文字として流して読む (点群の文字の形式)。onText は読み終えた位置を返す。残りは次の回に回す。
 * skip は先頭から飛ばすバイトの数。回ごとに alive を見て、進み具合を出して、譲る。
 * 最後に残った文字を返す。中断なら null。
 * 【変更 0.689】skip を文字の数でなくバイトの数にし、最初の片より長くても次の片へ持ち越す。0.680 までは UTF-8 にした後の文字の数で
 * 飛ばしていたので、見出しに日本語のコメントがあると本文の先頭を余分に捨て、先頭の点の座標が変わった (0.653 のレビューの X21)。
 * 見出しが最初の片より長いと、飛ばす残りを持ち越さず点を読めなかった (0.680 のレビューの PLY ストリーム分割)
 */
export async function streamText(file: Blob, ctx: ReaderContext, o: { skip?: number; onText: (text: string) => number; info: () => string; stop?: () => boolean }): Promise<string | null> {
  const td = new TextDecoder('utf-8');
  let rest = '', done = 0, skip = o.skip || 0;
  const ok = await streamBytes(file, async value => {
    done += value.length;
    if (skip > 0) {
      if (value.length <= skip) { skip -= value.length; return; }
      value = value.subarray(skip);
      skip = 0;
    }
    let text = rest + td.decode(value, { stream: true });
    rest = text.slice(o.onText(text));
    ctx.progress(Math.min(1, done / file.size), o.info());
    await ctx.yield();
    if (o.stop && o.stop()) return 'stop';
  }, { before: () => ctx.alive() });
  return ok ? rest : null;
}
