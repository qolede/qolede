// =================================================================================================
// 【追加 0.10771】FFmpeg の部品 (rust/ffmpeg、FFmpeg 9.1 の一部、LGPL-2.1 以降) で MPEG-TS・MP4 を MP4 に詰め替える芯。
// Worker (ffmpeg-worker.ts) の中で動かす。Worker を起こせないとき (試験など) は本体で動かす (ffmpeg.ts)。画面 (DOM) に触らない。
//   ・ファイルは read (位置, 長さ) で同期に読む (Worker では FileReaderSync)。書き出しは位置つきで、頭の 1 MB と終わりの 16 MB は
//     書き直しを受け、16 MB たまるごとに Blob の部品にする (MP4 は最後に頭の大きさの欄と目次を書く)。
//   ・映像 (H.264・H.265) は写すだけ。音は、video 要素が MP4 の中で再生できる形式なら写す。できない AC-3・E-AC-3・AAC・LPCM は
//     FFmpeg が PCM (48 kHz・2ch) にし、ブラウザーの AudioEncoder で AAC (無ければ Opus) に符号化して戻す。
//     FFmpeg の AAC の符号化は組み込んでいない (特許の確かめが要るため。作者の決定 2026-12-19 の案 A)。
//   ・どこへも送らない (手元で詰め替えるだけ)。
// =================================================================================================
import { ignored } from '../../../common/ignore';

export interface FfRemuxResult { blob: Blob; notes: string[] }   // 作り直した動画と知らせ
/* 失敗の種類。format = 動画として読めない・直せない (FormatError で知らせる)、abort = 中止 */
export class FfRemuxError extends Error {
  kind: 'format' | 'abort';
  constructor(message: string, kind: 'format' | 'abort') { super(message); this.kind = kind; }
}
/* 本体が調べた「video 要素が MP4 の中で再生できるか」(canPlayType は Worker で使えない)。鍵は FFmpeg の方式の名前 (h264・hevc・aac・ac3 …) */
export type Playable = Record<string, boolean>;
export interface FfRemuxJob {   // 作り直し 1 回分の頼み
  size: number;
  read: (pos: number, n: number) => Uint8Array;
  from: 'ts' | 'mp4';
  playable: Playable;
  /* 進み具合 0〜1。true を返したら中止 */
  progress?: (f: number) => boolean;
}

export interface FfExports {   // FFmpeg の部品の口
  memory: WebAssembly.Memory;
  _initialize(): void;
  qd_msg(): number; qd_info(): number; qd_alloc(n: number): number; qd_free(p: number): void;
  qd_rx_open(size: number, fmt: number): number;
  qd_rx_start(mode: number, acodec: number, ex: number, exlen: number): number;
  qd_rx_step(): number; qd_rx_pos(): number;
  qd_pcm_ptr(): number; qd_pcm_frames(): number; qd_pcm_time(): number;
  qd_rx_audio(d: number, n: number, pts: number, dur: number): number;
  qd_rx_finish(): number; qd_rx_close(): void;
  // 【追加 0.10772】MP4 へのまとめ (formats/media/mp4-writer) と音の変換
  qd_mux_open(): number; qd_mux_close(): void; qd_mux_start(): number; qd_mux_finish(): number;
  qd_mux_stream(codec: number, w: number, h: number, rate: number, ch: number, ex: number, exlen: number, sarN: number, sarD: number): number;
  qd_mux_packet(st: number, d: number, n: number, pts: number, dts: number, dur: number, key: number): number;
  qd_swr_open(inFmt: number, inCh: number, inRate: number, outCh: number): number;
  qd_swr_run(inp: number, frames: number): number; qd_swr_close(): void;
}

/* 位置つきの書き出しを受けて Blob にまとめる。頭の 1 MB と終わりの塊 (16 MB まで) は書き直しを受ける。ほかの所への書き直しは断る (false) */
export class PosSink {
  private head = new Uint8Array(1 << 20);
  private headLen = 0;
  private parts: Blob[] = [];
  private tail = new Uint8Array(0);
  private tailStart = -1;
  private tailLen = 0;
  private end = 0;
  private tailSize: number;
  constructor(tailSize = 16 << 20) { this.tailSize = tailSize; }
  write(pos: number, d: Uint8Array): boolean {   // 位置 pos に d を書く (書けなければ false)
    const n = d.length;
    let k = 0;
    while (k < n) {
      const at = pos + k;
      if (at < this.headLen) { const m = Math.min(n - k, this.headLen - at); this.head.set(d.subarray(k, k + m), at); k += m; continue; }
      if (at < this.end) {
        const off = at - this.tailStart;
        if (this.tailStart < 0 || off < 0) return false;
        const m = Math.min(n - k, this.end - at);
        this.tail.set(d.subarray(k, k + m), off);
        k += m;
        continue;
      }
      if (at > this.end) return false;
      // 続けて書く。頭が埋まるまでは頭に、後は終わりの塊に
      if (this.tailStart < 0 && this.headLen < this.head.length) {
        const m = Math.min(n - k, this.head.length - this.headLen);
        this.head.set(d.subarray(k, k + m), this.headLen);
        this.headLen += m; this.end += m; k += m;
        continue;
      }
      if (this.tailStart < 0 || this.tailLen === this.tail.length) {
        if (this.tailStart >= 0) this.parts.push(new Blob([this.tail]));
        this.tail = new Uint8Array(this.tailSize);
        this.tailStart = this.end;
        this.tailLen = 0;
      }
      const m = Math.min(n - k, this.tail.length - this.tailLen);
      this.tail.set(d.subarray(k, k + m), this.tailLen);
      this.tailLen += m; this.end += m; k += m;
    }
    return true;
  }
  blob(type: string): Blob {   // 書いた物を 1 つの Blob にする
    const ps: BlobPart[] = [this.head.subarray(0, this.headLen) as Uint8Array<ArrayBuffer>, ...this.parts];
    if (this.tailStart >= 0) ps.push(this.tail.subarray(0, this.tailLen) as Uint8Array<ArrayBuffer>);
    return new Blob(ps, { type });
  }
}

// 部品 (wasi-libc) が呼ぶ WASI の関数の代わり。ファイル・環境変数は使わない。FFmpeg の知らせ (標準エラー) は捨てる
const EBADF = 8;
function wasiStubs(get: () => WebAssembly.Memory) {   // 部品に渡す WASI の関数の代わり (get は部品のメモリーを返す)
  const dv = () => new DataView(get().buffer);   // 部品のメモリーを読み書きする窓 (メモリーが伸びても効くよう、毎回作る)
  return {
    environ_sizes_get(cnt: number, size: number) { const d = dv(); d.setUint32(cnt, 0, true); d.setUint32(size, 0, true); return 0; },   // 環境変数は無い (0 個)
    environ_get() { return 0; },   // 環境変数は無い
    clock_time_get(_id: number, _prec: bigint, out: number) { dv().setBigUint64(out, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },   // 今の時刻 (ナノ秒)
    fd_write(_fd: number, iovs: number, n: number, nw: number) { const d = dv(); let t = 0; for (let i = 0; i < n; i++) t += d.getUint32(iovs + i * 8 + 4, true); d.setUint32(nw, t, true); return 0; },   // 文字の出力は捨て、書いたことにする
    fd_close() { return EBADF; }, fd_fdstat_get() { return EBADF; }, fd_fdstat_set_flags() { return EBADF; },   // ファイルは使わせない
    fd_prestat_get() { return EBADF; }, fd_prestat_dir_name() { return EBADF; }, fd_read() { return EBADF; }, fd_seek() { return EBADF; },   // ファイルは使わせない
    path_open() { return EBADF; }, poll_oneoff() { return 52; },   // ファイルと待ちは使わせない
    proc_exit(code: number) { throw new Error('FFmpeg の部品が止まりました (' + code + ')'); },   // 部品が終わろうとしたら誤りにする
  };
}

/* 音の方式の名前 (知らせに出す)。鍵は FFmpeg の方式の名前 */
const AUDIO_NAME: Record<string, string> = {
  ac3: 'AC-3 (Dolby Digital)', eac3: 'E-AC-3', dts: 'DTS', truehd: 'Dolby TrueHD', mp2: 'MPEG Audio', mp1: 'MPEG Audio', pcm_bluray: 'LPCM', pcm_dvd: 'LPCM',
  pcm_s16be: 'LPCM', pcm_s16le: 'LPCM', pcm_s24be: 'LPCM', aac: 'AAC', mp3: 'MP3', opus: 'Opus', flac: 'FLAC', vorbis: 'Vorbis',
};
const VIDEO_NAME: Record<string, string> = {
  h264: 'H.264', hevc: 'H.265 (HEVC)', mpeg2video: 'MPEG-2', mpeg1video: 'MPEG-1', vc1: 'VC-1', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4 Part 2',
  h263: 'H.263', mjpeg: 'Motion JPEG', theora: 'Theora', prores: 'ProRes', dvvideo: 'DV', wmv3: 'WMV 9', msmpeg4v3: 'MS-MPEG4 v3',
};
/* 【追加 0.10772】方式の名前 (FFmpeg の名前から、案内に出す名前に)。知らないものは FFmpeg の名前のまま、無ければ空 */
export function codecName(id: string): string {
  if (!id || id === 'none') return '';
  return VIDEO_NAME[id] || AUDIO_NAME[id] || (/^pcm_/.test(id) ? 'PCM' : /^adpcm_/.test(id) ? 'ADPCM' : id === 'amr_nb' ? 'AMR' : id === 'amr_wb' ? 'AMR-WB' : id === 'alac' ? 'ALAC' : id);
}
/* 【追加 0.10772】入れ物の名前 (FFmpeg の分け方の名前から) */
export function formatName(id: string): string {
  const m: Record<string, string> = { mpegts: 'MPEG-TS', 'mov,mp4,m4a,3gp,3g2,mj2': 'MP4', 'matroska,webm': 'Matroska・WebM', ogg: 'Ogg', wav: 'WAV', mp3: 'MP3', flac: 'FLAC', aac: 'AAC (ADTS)' };
  return m[id] || id;
}
/* 部品が PCM にできる音 (rust/ffmpeg/configure-args.txt の --enable-decoder) */
const DECODABLE = new Set(['ac3', 'eac3', 'aac', 'pcm_bluray']);
/* そのまま MP4 に写せる映像 (0.10770 までと同じく、再生できるかは調べずに写す) */
const COPY_VIDEO = new Set(['h264', 'hevc']);

type AudioTarget = { codec: 'aac' | 'opus'; config: AudioEncoderConfig };   // 音を符号化し直す先の形式
/* 直して入れる音の形式 (video 要素が MP4 の中で再生でき、ブラウザーが符号化できるもの)。AudioEncoder が無ければ null */
async function audioTarget(playable: Playable): Promise<AudioTarget | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  for (const codec of ['aac', 'opus'] as const) {
    if (!playable[codec]) continue;
    const config: AudioEncoderConfig = { codec: codec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 };
    try { if ((await AudioEncoder.isConfigSupported(config)).supported) return { codec, config }; } catch (e) { ignored('確かめられない形式は使わず、次の形式を試す', e); }
  }
  return null;
}
const toU8 = (b: AllowSharedBufferSource) => b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);   // バイト列として見る (写さない)
/*
 * 符号化した音の頭 (AAC の AudioSpecificConfig・Opus の OpusHead)。MP4 の頭を書く前に要るので、同じ設定の符号化を無音で 1 回試して受け取る。
 * 受け取れなければ決まった値 (AAC-LC 48 kHz 2ch、Opus 2ch・先読み 312)
 */
async function encoderHead(t: AudioTarget): Promise<Uint8Array> {
  let got: Uint8Array | null = null;
  try {
    await new Promise<void>((res, rej) => {
      const enc = new AudioEncoder({ output: (_c, meta) => { const d = meta?.decoderConfig?.description; if (!got && d) got = toU8(d).slice(); }, error: rej });
      enc.configure(t.config);
      const ad = new AudioData({ format: 'f32', sampleRate: 48000, numberOfFrames: 2048, numberOfChannels: 2, timestamp: 0, data: new Float32Array(4096) });
      enc.encode(ad);
      ad.close();
      enc.flush().then(() => { enc.close(); res(); }, rej);
    });
  } catch (e) { ignored('頭を受け取れなければ決まった値を使う', e); got = null; }
  if (got) return got;
  if (t.codec === 'aac') return new Uint8Array([0x11, 0x90]);
  const h = new Uint8Array(19);
  h.set([0x4F, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 2]);   // 'OpusHead'、版 1、2ch
  new DataView(h.buffer).setUint16(10, 312, true);
  new DataView(h.buffer).setUint32(12, 48000, true);
  return h;
}

const nextTask = () => new Promise<void>(r => setTimeout(r, 0));   // ほかの処理に 1 度譲る

/* 部品を 1 つ起こしたもの。read は入力を読む関数 (読まないなら null)、書き出しは sink へ */
export interface FfInstance {
  x: FfExports;
  u8(): Uint8Array;
  /* 部品の中の 0 で終わる文字列 */
  cstr(p: number): string;
  /* 失敗の理由 (qd_msg と、読めなかったときの理由) */
  why(): string;
  /* バイト列を部品のメモリーに置いて f を呼ぶ (置いた所は後で放す) */
  withBytes<T>(b: Uint8Array, f: (p: number, n: number) => T): T;
}
/* 部品を 1 つ起こす (動画 1 本ごとに起こし、終わったら放す。状態を持ち越さない) */
export async function ffInstance(mod: WebAssembly.Module, read: ((pos: number, n: number) => Uint8Array) | null, sink: PosSink): Promise<FfInstance> {
  let mem: WebAssembly.Memory | null = null;
  let readErr: unknown = null;
  const env = {
    qd_read(pos: number, p: number, n: number) {   // 部品に入力の pos から n バイトを渡す (無ければ -1)
      if (!read) return -1;
      try {
        const b = read(pos, n);
        new Uint8Array((mem as WebAssembly.Memory).buffer).set(b, p);
        return b.length;
      } catch (e) { readErr = e; return -1; }
    },
    qd_write(pos: number, p: number, n: number) { return sink.write(pos, new Uint8Array((mem as WebAssembly.Memory).buffer, p, n)) ? n : -1; },   // 部品の書いた n バイトを受け取る
  };
  const inst = await WebAssembly.instantiate(mod, { env, wasi_snapshot_preview1: wasiStubs(() => mem as WebAssembly.Memory) });
  const x = inst.exports as unknown as FfExports;
  mem = x.memory;
  x._initialize();
  const u8 = () => new Uint8Array(x.memory.buffer);   // 部品のメモリーのバイトの並び (毎回取り直す)
  const cstr = (p: number) => { const m = u8(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.subarray(p, e)); };   // 0 で終わる文字列を読む
  return {
    x, u8, cstr,
    why: () => cstr(x.qd_msg()) + (readErr ? ' / ' + String((readErr as Error)?.message || readErr) : ''),
    withBytes<T>(b: Uint8Array, f: (p: number, n: number) => T): T {   // b を部品のメモリーに置いて f を呼び、終われば放す
      const p = x.qd_alloc(Math.max(1, b.length));
      if (!p) throw new Error('メモリーが足りません');
      try { u8().set(b, p); return f(p, b.length); } finally { x.qd_free(p); }
    },
  };
}

/* 【追加 0.10772】入れ物と方式の名前 (FFmpeg の名前)。読めなければ null */
export interface FfProbeInfo { format: string; v: string; w: number; h: number; a: string; ach: number; arate: number }
export async function ffProbe(mod: WebAssembly.Module, size: number, read: (pos: number, n: number) => Uint8Array): Promise<FfProbeInfo | null> {   // 動画の中の流れの種類などを部品で調べる (読めなければ null)
  const ff = await ffInstance(mod, read, new PosSink(0));
  try {
    if (ff.x.qd_rx_open(size, 0) < 0) return null;
    return JSON.parse(ff.cstr(ff.x.qd_info())) as FfProbeInfo;
  } catch (e) {
    ignored('読めない・部品の中で止まったときは分からないとする', e);
    return null;
  } finally {
    try { ff.x.qd_rx_close(); } catch (e) { ignored('部品の中で止まった後は放すだけ', e); }
  }
}

/* MPEG-TS・MP4 を MP4 に詰め替える。失敗は FfRemuxError で返す */
export async function ffRemux(mod: WebAssembly.Module, job: FfRemuxJob): Promise<FfRemuxResult> {
  const sink = new PosSink();
  const { x, u8, cstr, why } = await ffInstance(mod, job.read, sink);
  const notes: string[] = [];
  let enc: AudioEncoder | null = null;
  try {
    if (x.qd_rx_open(job.size, job.from === 'ts' ? 1 : 2) < 0) throw new FfRemuxError((job.from === 'ts' ? 'MPEG-TS の動画として読めません' : '作り直した動画を読めません') + ' (' + why() + ')。', 'format');
    const info = JSON.parse(cstr(x.qd_info())) as FfProbeInfo;
    if (!info.v) throw new FfRemuxError('映像が見つかりません。', 'format');
    if (!COPY_VIDEO.has(info.v)) throw new FfRemuxError('この動画の映像 (' + (VIDEO_NAME[info.v] || info.v) + ') は、このブラウザーでは再生できません。', 'format');
    // 音の扱い: 0 = 省く、1 = 写す、2 = PCM にして AudioEncoder で直す
    let mode = 0, target: AudioTarget | null = null;
    const aname = AUDIO_NAME[info.a] || info.a;
    if (info.a) {
      if (job.playable[info.a]) mode = 1;
      else if (DECODABLE.has(info.a) && (target = await audioTarget(job.playable))) {
        mode = 2;
        notes.push('音 (' + aname + ') は ' + (target.codec === 'aac' ? 'AAC' : 'Opus') + ' に直して再生します');
      } else notes.push('音 (' + aname + ') はこのブラウザーでは再生できないため、無音で再生します');
    }
    let st: number;
    if (target) {
      const head = await encoderHead(target);
      const p = x.qd_alloc(head.length);
      u8().set(head, p);
      st = x.qd_rx_start(mode, target.codec === 'aac' ? 0 : 1, p, head.length);
      x.qd_free(p);
    } else st = x.qd_rx_start(mode, 0, 0, 0);
    if (st < 0) throw new FfRemuxError('この動画は再生できる形に直せません (' + why() + ')。', 'format');
    let encErr: unknown = null, audioErr = '';
    let wake: (() => void) | null = null;   // 【追加】符号化がエラーになったら、'dequeue' を待つ所も起こす (起きないことがある)
    if (target) {
      enc = new AudioEncoder({
        output: c => {
          if (audioErr) return;
          const p = x.qd_alloc(c.byteLength);
          c.copyTo(new Uint8Array(x.memory.buffer, p, c.byteLength));
          if (x.qd_rx_audio(p, c.byteLength, c.timestamp, c.duration ?? 0) < 0) audioErr = why();
          x.qd_free(p);
        },
        error: e => { encErr = e; wake?.(); },
      });
      enc.configure(target.config);
    }
    const failed = () => {   // 音を直せなかったときの理由 (無ければ空)
      if (encErr) return '音を直せません (' + String((encErr as Error)?.message || encErr) + ')';
      return audioErr;
    };
    for (;;) {
      const r = x.qd_rx_step();
      if (r < 0) throw new FfRemuxError('再生できる形に直す途中で失敗しました (' + why() + ')。', 'format');
      if (r === 0) break;
      if (r === 1 && enc) {
        const n = x.qd_pcm_frames();
        const data = new Float32Array(x.memory.buffer, x.qd_pcm_ptr(), n * 2).slice();
        const ad = new AudioData({ format: 'f32', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(x.qd_pcm_time()), data });
        enc.encode(ad);
        ad.close();
        // 符号化が溜まったら、出てくるのを待つ (出力は MP4 に書く)
        if (enc.encodeQueueSize > 16 && !encErr) await new Promise<void>(res => { wake = res; (enc as AudioEncoder).addEventListener('dequeue', () => res(), { once: true }); });
      }
      if (r === 2) {
        if (job.progress?.(x.qd_rx_pos())) throw new FfRemuxError('中止しました', 'abort');
        await nextTask();   // AudioEncoder の出力を受ける
      }
      const f = failed();
      if (f) throw new FfRemuxError('再生できる形に直す途中で失敗しました (' + f + ')。', 'format');
    }
    if (enc) { await enc.flush(); enc.close(); enc = null; }
    const f = failed();
    if (f) throw new FfRemuxError('再生できる形に直す途中で失敗しました (' + f + ')。', 'format');
    if (x.qd_rx_finish() < 0) throw new FfRemuxError('再生できる形に直す途中で失敗しました (' + why() + ')。', 'format');
    const skipped = +cstr(x.qd_info()) || 0;
    if (skipped) notes.push('壊れた所 (' + skipped + ' か所) を飛ばして再生します');
    job.progress?.(1);
    return { blob: sink.blob('video/mp4'), notes };
  } catch (e) {
    if (e instanceof FfRemuxError) throw e;
    // 部品の中で止まった (壊れた入力・メモリー不足)
    throw new FfRemuxError('再生できる形に直す途中で失敗しました (' + String((e as Error)?.message || e) + ')。', 'format');
  } finally {
    try { if (enc && enc.state !== 'closed') enc.close(); } catch (e) { ignored('閉じられないときは放すだけ', e); }
    try { x.qd_rx_close(); } catch (e) { ignored('部品の中で止まった後は放すだけ', e); }
  }
}
