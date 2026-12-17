// =================================================================================================
// 【追加 0.1713】MPEG-1 の動画 (.mpg・.mpeg) を再生できる MP4 に作り直す。
//
// 2000 年前後のデジカメ・ビデオ CD の動画の多くは、MPEG プログラムストリームに MPEG-1 の映像と MPEG-1 Audio Layer II (MP2) の音を
// 入れたもので、Chrome・Edge の video 要素は開かない。復号は pl_mpeg (MIT。rust/mpeg1 で WebAssembly にした) で 1 コマずつ行い、
// AVI (Motion JPEG) と同じく、ブラウザーの符号化 (WebCodecs) で H.264 (無ければ VP9・VP8) に直して mediabunny で MP4 にまとめる。
//   ・ファイルは 1 MB ずつ部品に渡す (全体をメモリーに持たない)。B コマの並べ替えも部品が行う。
//   ・音は MP2 を 48 kHz の AAC か Opus に。音の無いものは映像だけ。
//   ・MPEG-2 の映像 (DVD など。見出しの後ろに系列の拡張 00 00 01 B5 がある) は作り直せないので、今までどおり案内を出す。
//   ・どこへも送らない (ファイルを読んで、手元で作り直すだけ)。
// =================================================================================================
import type { AudioSampleSource, Output, StreamTargetChunk } from 'mediabunny';
import { mediabunny } from './mediabunny';   // 【変更 0.3362】使うときに読む (本体のスクリプトに束ねない)
import { FormatError } from '../../../common/errors';
import { devLog, ignored } from '../../../common/ignore';
import { MPEG1_PROBE_BYTES, TS_REMUX_BYTES } from '../../../common/limits';
import { unpackGzipBase64 } from '../../../common/base64';
import mpeg1WasmGz from '../../../vendor/mpeg1/mpeg1.wasm.gz.b64.txt?pack';
import { BlobSink } from './ts-remux';
import { isMpegPs, mpegVideoKind } from './mpeg-kind';
import type { RemuxResult } from './ts-remux';

interface Mpeg1Mod {
  memory: WebAssembly.Memory;
  alloc(n: number): number; free(p: number, n: number): void;
  open(cap: number): number; push(p: number, n: number): number; end(): void; close(): void;
  headers(): number; width(): number; height(): number; framerate(): number; samplerate(): number;
  video_streams(): number; audio_streams(): number; ended(): number;
  video(): number; frame_time(): number; plane_ptr(k: number): number; plane_width(k: number): number; plane_height(k: number): number;
  audio(): number; samples_time(): number; samples_ptr(): number;
}
let modPromise: Promise<Mpeg1Mod> | null = null;
function mpeg1Mod(): Promise<Mpeg1Mod> {
  if (!modPromise) {
    modPromise = (async () => (await WebAssembly.instantiate(await unpackGzipBase64(await mpeg1WasmGz()))).instance.exports as unknown as Mpeg1Mod)();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

/** ファイルの頭を読み、MPEG-1 のプログラムストリームか */
export async function isMpeg1File(file: Blob): Promise<boolean> {
  const h = new Uint8Array(await file.slice(0, MPEG1_PROBE_BYTES).arrayBuffer());
  return isMpegPs(h) && mpegVideoKind(h) === 'mpeg1';
}

const CHUNK = 1 << 20;
// 【追加 0.1714】部品は 1 つで、復号の途中の状態 (pl_mpeg) を部品の中の 1 か所に持つので、同時に 2 本を作り直さない (順番待ち。common/sevenz と同じ)。
// 0.1713 は .mpg から別の .mpg へすぐ移ると、後の作り直しの open() が前のものの状態を捨て、前のものは中止に気付くまでの間に後のものの
// 音を読み、最後の close() で後のものの状態を放した (後の動画が「1 枚も復号できません」か途中で切れた。27 回目のレビューの R1)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const p = queue.then(f, f);
  queue = p.catch(e => ignored('前の作り直しの失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
/** MPEG-1 の .mpg を MP4 に作り直す。progress は 0〜1。stale が true を返したら途中でやめる (AbortError) */
export function transcodeMpeg1(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<RemuxResult> {
  if (file.size > TS_REMUX_BYTES) return Promise.reject(new FormatError('動画が大きすぎるため、再生できる形に直せません (' + Math.round(TS_REMUX_BYTES / 2 ** 30) + ' GB まで)。'));
  return serial(() => transcodeOne(file, opts));
}
// MPEG-1・2 の動画を、ブラウザで再生できる形 (映像は作り直し、音声は詰め替え) にする
async function transcodeOne(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean }): Promise<RemuxResult> {
  const abort = () => { const e = new Error('中止しました'); e.name = 'AbortError'; return e; };
  if (opts.stale && opts.stale()) throw abort();   // 【追加 0.1714】順番を待つ間に別のファイルへ移った
  const m = await mpeg1Mod();
  const { AudioSample, AudioSampleSource, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource, QUALITY_HIGH,
    getFirstEncodableAudioCodec, getFirstEncodableVideoCodec } = await mediabunny();
  let pos = 0;
  /** ファイルの続きを部品に渡す。終わりなら end() を呼んで false */
  const feed = async () => {
    if (pos >= file.size) { m.end(); return false; }
    const u8 = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + CHUNK)).arrayBuffer());
    const p = m.alloc(u8.length) >>> 0;
    new Uint8Array(m.memory.buffer).set(u8, p);
    m.push(p, u8.length);
    m.free(p, u8.length);
    pos += u8.length;
    return true;
  };
  let output: Output | null = null;
  try {
    if (!m.open(CHUNK)) throw new FormatError('MPEG-1 の動画を読むメモリーが足りません。');
    while (!m.headers() && pos < Math.min(file.size, MPEG1_PROBE_BYTES * 4)) await feed();
    if (!m.headers() || !m.video_streams()) throw new FormatError('MPEG-1 の映像の見出しが見つかりません。');
    const w = m.width(), h = m.height(), fps = m.framerate();
    if (!(w > 0 && h > 0 && w <= 4096 && h <= 4096)) throw new FormatError('MPEG-1 の映像の大きさが読めません (' + w + ' × ' + h + ')。');
    if (!(fps > 0 && fps < 1000)) throw new FormatError('MPEG-1 のコマの速さが読めません。');
    const notes: string[] = [];
    const evenW = w & ~1, evenH = h & ~1;   // 符号化は偶数の大きさ。面は 16 の倍数で持つので、奇数なら 1 画素落とす
    const vcodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: evenW, height: evenH });
    if (!vcodec) throw new FormatError('このブラウザーでは動画を符号化できないため、再生できる形に直せません。');
    const sink = new BlobSink();
    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(new WritableStream<StreamTargetChunk>({ write: c => sink.write(c) }), { chunked: true }) });
    const vsrc = new VideoSampleSource({ codec: vcodec, quality: QUALITY_HIGH, sizeChangeBehavior: 'contain' });
    output.addVideoTrack(vsrc, { frameRate: fps });
    const sr = m.audio_streams() ? m.samplerate() : 0;
    let asrc: AudioSampleSource | null = null;
    if (sr > 0) {
      const acodec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 });
      if (acodec) {
        asrc = new AudioSampleSource({ codec: acodec, quality: QUALITY_HIGH, transform: { sampleRate: 48000, numberOfChannels: 2 } });
        output.addAudioTrack(asrc);
      } else notes.push('音 (MP2) は、このブラウザーで直せないため省き、無音で再生します。');
    }
    await output.start();
    // 音は 1 秒ほどずつまとめて渡す (1 区切り 1152 標本、左右交互)
    const SPF = 1152;
    let aParts: Float32Array[] = [], aStart = -1, aNext = 0;
    const flushAudio = async () => {
      if (!asrc || !aParts.length) return;
      const all = new Float32Array(aParts.length * SPF * 2);
      aParts.forEach((x, i) => all.set(x, i * SPF * 2));
      const smp = new AudioSample({ data: all, format: 'f32', numberOfChannels: 2, sampleRate: sr, timestamp: aStart });
      await asrc.add(smp);
      smp.close();   // 放さないと mediabunny がコンソールに警告を出す
      aParts = []; aStart = -1;
    };
    // 【変更 0.1714】音を MP4 に入れないとき (このブラウザーで音を符号化できない) も、音は読んで捨てる。pl_mpeg は音を読まないと
    // 音の区切りを部品の中に溜め続け (pl_mpeg.h の plm_decode_video の注釈)、長い動画ではメモリーが増え続けた (27 回目のレビューの R2)
    const takeAudio = async (until: number) => {
      if (!(sr > 0)) return;
      while (aNext <= until && m.audio()) {
        aNext += SPF / sr;
        if (!asrc) continue;
        const p = m.samples_ptr() >>> 0;
        if (aStart < 0) aStart = aNext - SPF / sr;
        aParts.push(new Float32Array(m.memory.buffer, p, SPF * 2).slice());
        if (aParts.length * SPF >= sr) await flushAudio();
      }
    };
    // 作り直した絵の面 k (0 は明るさ、1・2 は色) の位置と幅
    const plane = (k: number) => ({ p: m.plane_ptr(k) >>> 0, w: m.plane_width(k) });
    const img = new Uint8Array(evenW * evenH * 3 / 2);
    let n = 0, more = true;
    for (;;) {
      if (opts.stale && opts.stale()) throw abort();
      if (m.video()) {
        // 面 (幅は 16 の倍数) から見える所を写して I420 にする
        const mem = new Uint8Array(m.memory.buffer);
        const Y = plane(0), Cb = plane(1), Cr = plane(2);
        for (let y = 0; y < evenH; y++) img.set(mem.subarray(Y.p + y * Y.w, Y.p + y * Y.w + evenW), y * evenW);
        const cw = evenW >> 1, ch = evenH >> 1, o1 = evenW * evenH, o2 = o1 + cw * ch;
        for (let y = 0; y < ch; y++) {
          img.set(mem.subarray(Cb.p + y * Cb.w, Cb.p + y * Cb.w + cw), o1 + y * cw);
          img.set(mem.subarray(Cr.p + y * Cr.w, Cr.p + y * Cr.w + cw), o2 + y * cw);
        }
        const t = n / fps;
        const s = new VideoSample(img, { format: 'I420', codedWidth: evenW, codedHeight: evenH, timestamp: t, duration: 1 / fps,
          colorSpace: { matrix: 'smpte170m', primaries: 'smpte170m', transfer: 'smpte170m', fullRange: false } });   // MPEG-1 は BT.601・狭い範囲
        await vsrc.add(s);
        s.close();
        n++;
        await takeAudio(t + 1 / fps);
        if (opts.progress && (n & 15) === 0) opts.progress(Math.min(0.99, pos / file.size));
        continue;
      }
      if (more && await feed()) continue;
      // 終わりを伝えた後にもう 1 度だけ回す (最後に残った参照のコマが出る)。それでも出なければ終わり
      if (!more) break;
      more = false;
    }
    if (!n) throw new FormatError('MPEG-1 の映像のコマを 1 枚も復号できませんでした (壊れているかもしれません)。');
    await takeAudio(Infinity);
    await flushAudio();
    if (asrc) asrc.close();
    vsrc.close();
    await output.finalize();
    if (opts.progress) opts.progress(1);
    return { blob: sink.blob('video/mp4'), notes };
  } catch (e) {
    if (output) await output.cancel().catch(e2 => devLog('作り直しの取り消し', e2));
    if (e instanceof WebAssembly.RuntimeError) { modPromise = null; throw new FormatError('MPEG-1 の動画を復号できません (' + String(e.message).slice(0, 120) + ')。', { cause: e }); }
    throw e;
  } finally {
    try { m.close(); } catch (e) { devLog('MPEG-1 の部品を閉じる', e); }
  }
}
