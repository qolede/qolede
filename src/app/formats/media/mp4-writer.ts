// =================================================================================================
// 【追加 0.10772】作り直した動画を MP4 にまとめる所 (AVI の Motion JPEG・MPEG-1・MPEG-2 が使う)。0.10771 までは mediabunny 1.66.8 の
// Output・VideoSampleSource・AudioSampleSource だった。
//   ・まとめるのは FFmpeg の部品 (rust/ffmpeg、formats/media/ffmpeg) の mp4 の書き出し (qd_mux_*)。書き出しは PosSink (16 MB ずつ Blob)。
//   ・映像はブラウザーの VideoEncoder で H.264 (無ければ VP9) に、音は AudioEncoder で AAC (無ければ Opus) にする。音は先に部品の
//     libswresample で 48 kHz にする (qd_swr_*)。符号化の頭 (avcC・AudioSpecificConfig など) は最初の出力に付いてくるので、
//     すべての流れの頭がそろうまで区切りを溜め、そろったら MP4 の頭を書く。
//   ・画質は mediabunny の「高い」「とても高い」と同じ式のビットレート。キーフレームは 2 秒ごと。大きさの違うコマは黒い縁で収める。
//   ・本体 (画面のスレッド) で動かす (VideoFrame を作る所が本体にあるため)。部品は 1 本ごとに起こして放す。
// =================================================================================================
import { ignored } from '../../../common/ignore';
import { ffmpegModule } from './ffmpeg';
import { ffInstance, PosSink, type FfInstance } from './ffmpeg-remux';

/* 映像の方式 (VideoEncoder の名前の頭) */
export type VideoCodecKind = 'avc' | 'vp9';
/* 画質。mediabunny の Quality と同じ値 (0.75・1) */
export type QualityLevel = 'high' | 'very-high';
const QUALITY: Record<QualityLevel, number> = { 'high': 0.75, 'very-high': 1 };
const bitrateFactor = (q: QualityLevel) => 0.3 * Math.exp(2.5538 * QUALITY[q]);   // 品質からビットレートの係数を求める
/* 映像のビットレート (mediabunny の computeVideoBitrate と同じ式: 1080p で 3 Mbps を基に、画素の数の 0.95 乗と方式の効率で増減) */
export function videoBitrate(codec: VideoCodecKind, w: number, h: number, q: QualityLevel): number {
  const base = 3_000_000 * (w * h / (1920 * 1080)) ** 0.95;
  return Math.ceil(base * (codec === 'avc' ? 1 : 0.6) * bitrateFactor(q) / 1000) * 1000;
}
/* 音のビットレート (mediabunny と同じ。AAC は 96k・128k・160k・192k から近いもの、Opus は 2ch で 64k が基) */
export function audioBitrate(codec: 'aac' | 'opus', ch: number, q: QualityLevel): number {
  if (codec === 'aac') {
    const r = 128000 * bitrateFactor(q);
    return [96000, 128000, 160000, 192000].reduce((a, b) => Math.abs(b - r) < Math.abs(a - r) ? b : a);
  }
  return Math.max(6000, 64000 * bitrateFactor(q) * ch / 2);
}

const VIDEO_CANDIDATES: [VideoCodecKind, string][] = [
  ['avc', 'avc1.640033'], ['avc', 'avc1.4d0033'], ['avc', 'avc1.42e033'], ['avc', 'avc1.640028'], ['avc', 'avc1.42e01f'],
  ['vp9', 'vp09.00.51.08'], ['vp9', 'vp09.00.41.08'], ['vp9', 'vp09.00.31.08'],
];
/* このブラウザーが符号化できる映像の設定 (H.264、無ければ VP9)。できなければ null */
export async function pickVideoEncoder(width: number, height: number, fps: number, q: QualityLevel): Promise<{ kind: VideoCodecKind; config: VideoEncoderConfig } | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const [kind, codec] of VIDEO_CANDIDATES) {
    const config: VideoEncoderConfig = { codec, width, height, bitrate: videoBitrate(kind, width, height, q), framerate: fps, latencyMode: 'quality', ...(kind === 'avc' ? { avc: { format: 'avc' } } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { kind, config }; } catch (e) { ignored('確かめられない設定は使わず、次を試す', e); }
  }
  return null;
}
/* このブラウザーが符号化できる音の設定 (48 kHz、AAC、無ければ Opus)。できなければ null */
export async function pickAudioEncoder(ch: number, q: QualityLevel): Promise<{ kind: 'aac' | 'opus'; config: AudioEncoderConfig } | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  for (const kind of ['aac', 'opus'] as const) {
    const config: AudioEncoderConfig = { codec: kind === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: 48000, numberOfChannels: ch, bitrate: audioBitrate(kind, ch, q) };
    try { if ((await AudioEncoder.isConfigSupported(config)).supported) return { kind, config }; } catch (e) { ignored('確かめられない設定は使わず、次を試す', e); }
  }
  return null;
}

const toBytes = (b: AllowSharedBufferSource) => b instanceof ArrayBuffer ? new Uint8Array(b).slice() : new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength).slice();   // バイト列の写しを作る
const CODEC_ID = { avc: 0, vp9: 1, aac: 2, opus: 3, ac3: 4 } as const;
interface Track { codec: keyof typeof CODEC_ID; w: number; h: number; rate: number; ch: number; sar: [number, number]; desc: Uint8Array | null; ready: boolean }   // MP4 に書く流れ 1 本

/* MP4 にまとめる所。流れを足し (addVideo・addAudio)、区切りを渡し (packet)、finish で Blob を受け取る。使い終えたら close */
export class Mp4Writer {
  private tracks: Track[] = [];
  private pending: [number, Uint8Array, number, number, boolean][] = [];
  private started = false;
  private streamOf: number[] = [];   // 流れの番号 (足した順) → MP4 の流れの番号。書かない流れは -1
  private ff: FfInstance;
  private sink: PosSink;
  private constructor(ff: FfInstance, sink: PosSink) { this.ff = ff; this.sink = sink; }
  static async create(): Promise<Mp4Writer> {   // MP4 を書く用意をする
    const sink = new PosSink();
    const ff = await ffInstance(await ffmpegModule(), null, sink);
    if (ff.x.qd_mux_open() < 0) throw new Error(ff.why());
    return new Mp4Writer(ff, sink);
  }
  /* 映像の流れ。H.264 は最初の区切りに付いてくる頭 (avcC) を setDescription で渡すまで書き始めない。sar は画素の縦横比 */
  addVideo(codec: VideoCodecKind, w: number, h: number, sar: [number, number] = [1, 1]): number {
    return this.tracks.push({ codec, w, h, rate: 0, ch: 0, sar, desc: null, ready: codec !== 'avc' }) - 1;
  }
  /* 音の流れ。頭がまだ無ければ null を渡し、後で setDescription (符号化するもの) か setAudioFormat (写すもの) */
  addAudio(codec: 'aac' | 'opus' | 'ac3', rate: number, ch: number, desc: Uint8Array | null): number {
    return this.tracks.push({ codec, w: 0, h: 0, rate, ch, sar: [1, 1], desc, ready: !!desc }) - 1;
  }
  /* 写すだけの音の形 (最初の区切りで分かる標本の速さ・音の数・頭)。これで書き始められる */
  setAudioFormat(t: number, rate: number, ch: number, desc: Uint8Array | null) {
    const k = this.tracks[t];
    if (k.ready) return;
    k.rate = rate;
    k.ch = ch;
    k.desc = desc;
    k.ready = true;
    this.tryStart();
  }
  setDescription(t: number, desc: Uint8Array | null) {   // 流れ t の符号化の設定を入れる
    const k = this.tracks[t];
    if (k.ready) return;
    k.desc = desc;
    k.ready = true;
    this.tryStart();
  }
  private fail(): never { throw new Error(this.ff.why()); }   // 部品の誤りを投げる
  private tryStart(force = false) {   // すべての流れの設定がそろえば書き始める (force なら待たない)
    if (this.started || (!force && !this.tracks.every(t => t.ready))) return;
    const x = this.ff.x;
    for (const t of this.tracks) {
      // 終わりまで形が分からなかった流れ (区切りが 1 つも無かった) は書かない
      if (!t.ready) { this.streamOf.push(-1); continue; }
      const id = this.ff.withBytes(t.desc || new Uint8Array(0), (p, n) => x.qd_mux_stream(CODEC_ID[t.codec], t.w, t.h, t.rate, t.ch, p, t.desc ? n : 0, t.sar[0], t.sar[1]));
      if (id < 0) this.fail();
      this.streamOf.push(id);
    }
    if (x.qd_mux_start() < 0) this.fail();
    this.started = true;
    const q = this.pending;
    this.pending = [];
    for (const [t, d, ts, dur, key] of q) this.write(t, d, ts, dur, key);
  }
  private write(t: number, d: Uint8Array, ts: number, dur: number, key: boolean) {   // 符号化したデータ 1 つを書く
    const st = this.streamOf[t];
    if (st < 0) return;
    if (this.ff.withBytes(d, (p, n) => this.ff.x.qd_mux_packet(st, p, n, ts, ts, dur, key ? 1 : 0)) < 0) this.fail();
  }
  /* 区切りを書く (時刻はマイクロ秒)。頭がそろうまでは溜める */
  packet(t: number, d: Uint8Array, ts: number, dur: number, key: boolean) {
    if (!this.started) { this.pending.push([t, d.slice(), ts, dur, key]); return; }
    this.write(t, d, ts, dur, key);
  }
  /* 書き終えて MP4 の Blob を返す */
  finish(): Blob {
    this.tryStart(true);
    if (this.ff.x.qd_mux_finish() < 0) this.fail();
    return this.sink.blob('video/mp4');
  }
  close() {   // 部品の中の物を閉じる
    try { this.ff.x.qd_mux_close(); this.ff.x.qd_swr_close(); } catch (e) { ignored('部品の中で止まった後は放すだけ', e); }
  }
  /* 音の変換 (48 kHz の f32 の交互へ)。部品は同じものを使う */
  get ffi(): FfInstance { return this.ff; }
}

/* 大きさ・時刻つきのコマ (I420 のバイト列か、描ける絵) */
export type FrameIn = { i420: Uint8Array; w: number; h: number; colorSpace?: VideoColorSpaceInit } | { image: CanvasImageSource & { width: number; height: number } };

/* 映像を VideoEncoder で符号化して Mp4Writer に渡す */
export class VideoTrackEncoder {
  private enc: VideoEncoder;
  private track: number;
  private err: unknown = null;
  private wake: (() => void) | null = null;   // 【追加】符号化がエラーになったら、'dequeue' を待つ所も起こす
  private lastKey = -1;
  private canvas: OffscreenCanvas | null = null;
  private mp4: Mp4Writer;
  private config: VideoEncoderConfig;
  constructor(mp4: Mp4Writer, kind: VideoCodecKind, config: VideoEncoderConfig, sar: [number, number] = [1, 1]) {
    this.mp4 = mp4;
    this.config = config;
    this.track = mp4.addVideo(kind, config.width, config.height, sar);
    let first = true;
    this.enc = new VideoEncoder({
      output: (c, meta) => {
        try {
          if (first) { first = false; const d = meta?.decoderConfig?.description; this.mp4.setDescription(this.track, d ? toBytes(d) : null); }
          const b = new Uint8Array(c.byteLength);
          c.copyTo(b);
          this.mp4.packet(this.track, b, c.timestamp, c.duration ?? 0, c.type === 'key');
        } catch (e) { this.err = e; }
      },
      error: e => { this.err = e; this.wake?.(); },
    });
    this.enc.configure(config);
  }
  private check() { if (this.err) throw this.err; }   // 符号化の誤りがあれば投げる
  /* コマを 1 枚足す (時刻・長さは秒)。大きさが違えば黒い縁で収める */
  async add(f: FrameIn, ts: number, dur: number) {
    this.check();
    const timestamp = Math.round(ts * 1e6), duration = Math.round(dur * 1e6);
    const W = this.config.width, H = this.config.height;
    let vf: VideoFrame;
    if ('i420' in f && f.w === W && f.h === H) vf = new VideoFrame(f.i420, { format: 'I420', codedWidth: f.w, codedHeight: f.h, timestamp, duration, colorSpace: f.colorSpace });
    else {
      const src: CanvasImageSource = 'i420' in f ? new VideoFrame(f.i420, { format: 'I420', codedWidth: f.w, codedHeight: f.h, timestamp, colorSpace: f.colorSpace }) : f.image;
      const sw = 'i420' in f ? f.w : f.image.width, sh = 'i420' in f ? f.h : f.image.height;
      if (!this.canvas) this.canvas = new OffscreenCanvas(W, H);
      const g = this.canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      const s = Math.min(W / sw, H / sh), dw = sw * s, dh = sh * s;
      g.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
      if (src instanceof VideoFrame) src.close();
      vf = new VideoFrame(this.canvas, { timestamp, duration });
    }
    // キーフレームは 2 秒ごと
    const k = Math.floor(ts / 2);
    const keyFrame = k !== this.lastKey;
    this.lastKey = k;
    try { this.enc.encode(vf, { keyFrame }); } finally { vf.close(); }
    while (this.enc.encodeQueueSize > 8 && !this.err) await new Promise<void>(r => { this.wake = r; this.enc.addEventListener('dequeue', () => r(), { once: true }); });
    this.check();
  }
  async close() {   // 残りを符号化して終える
    this.check();
    await this.enc.flush();
    this.check();
    this.enc.close();
  }
  dispose() { try { if (this.enc.state !== 'closed') this.enc.close(); } catch (e) { ignored('閉じられないときは放すだけ', e); } }   // 符号化を放す
}

/* 音を 48 kHz にしてから AudioEncoder で符号化し、Mp4Writer に渡す。入れるのは 1ch か 2ch の交互の s16・f32 */
export class AudioTrackEncoder {
  private enc: AudioEncoder;
  private track: number;
  private err: unknown = null;
  private wake: (() => void) | null = null;   // 【追加】符号化がエラーになったら、'dequeue' を待つ所も起こす
  private inRate = 0;
  private inCh = 0;
  private inFmt = -1;
  private base = -1;     // 出力の最初の時刻 (秒)
  private outN = 0;      // 出した標本の数 (48 kHz)
  private expect = -1;   // 次の入力の時刻 (秒)
  private ch: number;
  private mp4: Mp4Writer;
  constructor(mp4: Mp4Writer, kind: 'aac' | 'opus', config: AudioEncoderConfig) {
    this.mp4 = mp4;
    this.ch = config.numberOfChannels;
    this.track = mp4.addAudio(kind, 48000, this.ch, null);
    let first = true;
    this.enc = new AudioEncoder({
      output: (c, meta) => {
        try {
          if (first) { first = false; const d = meta?.decoderConfig?.description; this.mp4.setDescription(this.track, d ? toBytes(d) : null); }
          const b = new Uint8Array(c.byteLength);
          c.copyTo(b);
          this.mp4.packet(this.track, b, c.timestamp, c.duration ?? 0, true);
        } catch (e) { this.err = e; }
      },
      error: e => { this.err = e; this.wake?.(); },
    });
    this.enc.configure(config);
  }
  private check() { if (this.err) throw this.err; }   // 符号化の誤りがあれば投げる
  /* 変換の残りを出して符号化する */
  private drain() {
    if (this.inFmt < 0) return;
    const x = this.mp4.ffi.x;
    if (x.qd_swr_run(0, 0) < 0) throw new Error(this.mp4.ffi.why());
    this.emit();
  }
  private emit() {   // 変換した音を符号化に渡す
    const x = this.mp4.ffi.x, n = x.qd_pcm_frames();
    if (n <= 0) return;
    const data = new Float32Array(x.memory.buffer, x.qd_pcm_ptr(), n * this.ch).slice();
    const ad = new AudioData({ format: 'f32', sampleRate: 48000, numberOfChannels: this.ch, numberOfFrames: n, timestamp: Math.round((this.base + this.outN / 48000) * 1e6), data });
    this.outN += n;
    try { this.enc.encode(ad); } finally { ad.close(); }
  }
  /* 交互の標本を足す。ts は最初の標本の時刻 (秒)。0.1 秒より大きく途切れていれば、そこから時刻を合わせ直す */
  async add(data: Int16Array | Float32Array, ch: number, rate: number, ts: number) {
    this.check();
    const fmt = data instanceof Float32Array ? 1 : 0, frames = Math.floor(data.length / ch);
    if (!frames) return;
    const x = this.mp4.ffi.x;
    if (fmt !== this.inFmt || ch !== this.inCh || rate !== this.inRate || (this.expect >= 0 && Math.abs(ts - this.expect) > 0.1)) {
      this.drain();
      if (x.qd_swr_open(fmt, ch, rate, this.ch) < 0) throw new Error(this.mp4.ffi.why());
      this.inFmt = fmt; this.inCh = ch; this.inRate = rate;
      if (this.base < 0 || this.base + this.outN / 48000 < ts - 0.1 || this.base + this.outN / 48000 > ts + 0.1) { this.base = ts; this.outN = 0; }
    }
    const bytes = new Uint8Array(data.buffer, data.byteOffset, frames * ch * data.BYTES_PER_ELEMENT);
    if (this.mp4.ffi.withBytes(bytes, p => x.qd_swr_run(p, frames)) < 0) throw new Error(this.mp4.ffi.why());
    this.emit();
    this.expect = ts + frames / rate;
    while (this.enc.encodeQueueSize > 16 && !this.err) await new Promise<void>(r => { this.wake = r; this.enc.addEventListener('dequeue', () => r(), { once: true }); });
    this.check();
  }
  async close() {   // 残りを変換・符号化して終える
    this.check();
    this.drain();
    await this.enc.flush();
    this.check();
    this.enc.close();
  }
  dispose() { try { if (this.enc.state !== 'closed') this.enc.close(); } catch (e) { ignored('閉じられないときは放すだけ', e); } }   // 符号化を放す
}
