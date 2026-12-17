// =================================================================================================
// 【追加 0.3461】MPEG-2 の動画 (.mpg・.mpeg・.vob・.m2v) を再生できる MP4 に作り直す。
//
// 平成 10 年代〜20 年代前半の DVD ビデオカメラ・DVD レコーダー・工事記録の動画の多くは、MPEG プログラムストリームに MPEG-2 の映像と
// MP2・AC-3 (Dolby Digital)・LPCM の音を入れたもので、Chrome・Edge の video 要素は開かない。0.1713 の MPEG-1 (formats/media/mpeg1) と同じく、
// 1 コマずつ復号して、ブラウザーの符号化 (WebCodecs) で H.264 (無ければ VP9・VP8) に直し、mediabunny で MP4 にまとめる。
//   ・分け方 (包み・PES) は formats/media/mpeg-ps。映像の復号は libmpeg2 0.5.1 (GPL-2.0 以降。rust/mpeg2 で WebAssembly にした)。
//   ・音: MP2 は同じ部品の中の pl_mpeg (MIT)、LPCM はここで直す。AC-3 はいったん MP4 にそのまま入れ、MPEG-TS (AVCHD) と同じ部品
//     (@mediabunny/ac3、formats/media/ts-remux の fixAc3Mp4) で AAC か Opus に直す。
//   ・飛び越し走査 (インターレース) のコマは、上下の行を混ぜて横縞 (櫛) を目立たなくする。画素の縦横比 (DVD の 16:9 など) は MP4 に書く。
//   ・ファイルは 1 MB ずつ読む (全体をメモリーに持たない)。どこへも送らない。
// =================================================================================================
import type { AudioSampleSource, EncodedAudioPacketSource, Output, StreamTargetChunk } from 'mediabunny';
import { mediabunny } from './mediabunny';   // 使うときに読む (本体のスクリプトに束ねない)
import { FormatError } from '../../../common/errors';
import { devLog, ignored } from '../../../common/ignore';
import { MPEG1_PROBE_BYTES, TS_REMUX_BYTES } from '../../../common/limits';
import { unpackGzipBase64 } from '../../../common/base64';
import mpeg2WasmGz from '../../../vendor/mpeg2/mpeg2.wasm.gz.b64.txt?pack';
import { BlobSink, fixAc3Mp4 } from './ts-remux';
import { isMpegPs, mpegPsStart, mpegVideoKind, tsIsMpegVideo, tsProbe } from './mpeg-kind';
import { Ac3Framer, AdtsFramer, PsDemuxer, lpcmToF32 } from './mpeg-ps';
import type { PsAudioKind, PsLpcm } from './mpeg-ps';
import type { RemuxResult } from './ts-remux';

interface Mpeg2Mod {
  memory: WebAssembly.Memory;
  alloc(n: number): number; free(p: number, n: number): void;
  v_open(): number; v_close(): void; v_feed(p: number, n: number): number; v_finish(): void; v_step(): number;
  v_width(): number; v_height(): number; v_picture_width(): number; v_picture_height(): number;
  v_chroma_width(): number; v_chroma_height(): number; v_pixel_width(): number; v_pixel_height(): number;
  v_frame_period(): number; v_seq_flags(): number; v_matrix(): number; v_fields(): number; v_pic_flags(): number; v_plane(k: number): number;
  a_open(): number; a_close(): void; a_push(p: number, n: number): number; a_end(): void; a_decode(): number; a_samplerate(): number; a_samples(): number;
}
let modPromise: Promise<Mpeg2Mod> | null = null;
function mpeg2Mod(): Promise<Mpeg2Mod> {
  if (!modPromise) {
    modPromise = (async () => (await WebAssembly.instantiate(await unpackGzipBase64(await mpeg2WasmGz()))).instance.exports as unknown as Mpeg2Mod)();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

/** 生の映像 (.m2v。頭が系列の見出し 00 00 01 B3) か */
const isRawVideo = (h: Uint8Array) => h.length >= 4 && h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xB3;
/**
 * ファイルの頭を読み、MPEG-2 の映像のプログラムストリーム (または生の映像) か。
 * 【変更 0.3931】映像が MPEG-1・MPEG-2 の MPEG-TS (HDV・テレビの録画の .m2ts・.mts など) と、頭が切れたプログラムストリーム
 * (頭の 256 KB の中に包みの見出しがあるもの) も。0.3921 までは mediabunny に任せて「映像はなし」・「入れ物は MP3」と出していた
 */
export async function isMpeg2File(file: Blob): Promise<boolean> {
  const h = new Uint8Array(await file.slice(0, MPEG1_PROBE_BYTES).arrayBuffer());
  const ts = tsProbe(h);
  if (ts) return tsIsMpegVideo(ts);
  return (isMpegPs(h) || isRawVideo(h) || mpegPsStart(h, h.length) >= 0) && mpegVideoKind(h) === 'mpeg2';
}

const SEQ_FLAG_PROGRESSIVE = 4, PIC_FLAG_PROGRESSIVE = 16;
const CLOCK_HZ = 27000000;   // MPEG-2 の系統の時計 (frame_period はこの数で数える)
/** 1 コマの見せ方 (系列の見出しから) */
interface SeqInfo { w: number; h: number; stride: number; cw: number; ch: number; codedH: number; fps: number; period: number; parW: number; parH: number; progressive: boolean; matrix: number }

const CHUNK = 1 << 20;
// 部品は 1 つで、復号の途中の状態を部品の中に持つので、同時に 2 本を作り直さない (formats/media/mpeg1 と同じ)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const p = queue.then(f, f);
  queue = p.catch(e => ignored('前の作り直しの失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
/** MPEG-2 の .mpg・.vob・.m2v を MP4 に作り直す。progress は 0〜1。stale が true を返したら途中でやめる (AbortError) */
export function transcodeMpeg2(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<RemuxResult> {
  if (file.size > TS_REMUX_BYTES) return Promise.reject(new FormatError('動画が大きすぎるため、再生できる形に直せません (' + Math.round(TS_REMUX_BYTES / 2 ** 30) + ' GB まで)。'));
  return serial(() => transcodeOne(file, opts));
}

// 中止したときに投げる例外 (名前を AbortError に)
const abortErr = () => { const e = new Error('中止しました'); e.name = 'AbortError'; return e; };
const AUDIO_NAME: Record<PsAudioKind, string> = { mpa: 'MPEG Audio', ac3: 'AC-3 (Dolby Digital)', lpcm: 'LPCM', aac: 'AAC' };

// MPEG-2 の動画 (PS・TS・.m2v) を、ブラウザで再生できる MP4 (映像は作り直し、音声は詰め替えか作り直し) にする
async function transcodeOne(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean }): Promise<RemuxResult> {
  if (opts.stale && opts.stale()) throw abortErr();
  const m = await mpeg2Mod();
  const { AudioSample, AudioSampleSource, EncodedAudioPacketSource, EncodedPacket, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource,
    QUALITY_HIGH, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec } = await mediabunny();
  const notes: string[] = [];
  let output: Output | null = null;
  try {
    if (!m.v_open() || !m.a_open()) throw new FormatError('MPEG-2 の動画を読むメモリーが足りません。');
    // ---- 分けたものを溜める所 (1 MB 読むごとに使い切る) ----
    let vq: Uint8Array[] = [];
    let aq: { kind: PsAudioKind; bytes: Uint8Array; lpcm: PsLpcm | null }[] = [];
    // 閉包の中で書き換えるものは 1 つの入れ物に (TypeScript が null のままと読み違えないように)
    const st: { seq: SeqInfo | null; firstVPts: number | null; firstAPts: number | null } = { seq: null, firstVPts: null, firstAPts: null };
    const demux = new PsDemuxer({
      video(b, pts) { vq.push(b.slice()); if (st.firstVPts === null && pts !== null) st.firstVPts = pts; },
      audio(kind, b, pts, lpcm) { aq.push({ kind, bytes: b.slice(), lpcm }); if (st.firstAPts === null && pts !== null) st.firstAPts = pts; },
    });
    let pos = 0;
    const readMore = async () => {
      if (pos >= file.size) return false;
      const u8 = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + CHUNK)).arrayBuffer());
      pos += u8.length;
      demux.push(u8);
      if (pos >= file.size) demux.end();
      return true;
    };
    const put = (u8: Uint8Array, f: (p: number, n: number) => unknown) => {
      const p = m.alloc(u8.length) >>> 0;
      new Uint8Array(m.memory.buffer).set(u8, p);
      f(p, u8.length);
      m.free(p, u8.length);
    };
    // ---- 系列の見出しを読むまで進める (映像のコマは、見出しの後で 1 枚目から作る) ----
    const readSeq = (): SeqInfo => {
      const period = m.v_frame_period();
      return { w: m.v_picture_width(), h: m.v_picture_height(), stride: m.v_width(), codedH: m.v_height(), cw: m.v_chroma_width(), ch: m.v_chroma_height(),
        period, fps: period > 0 ? CLOCK_HZ / period : 0, parW: m.v_pixel_width() || 1, parH: m.v_pixel_height() || 1,
        progressive: !!(m.v_seq_flags() & SEQ_FLAG_PROGRESSIVE), matrix: m.v_matrix() };
    };
    // 映像の溜まりを部品に渡し、出たコマを onFrame に。出し切ったら戻る
    let vIdx = 0, pendingFeed = false;
    const pump = async (onFrame: (() => Promise<void>) | null): Promise<void> => {
      for (;;) {
        if (pendingFeed) {
          const r = m.v_step();
          if (r === 0) { pendingFeed = false; continue; }
          if (r === 2) { st.seq = readSeq(); if (!onFrame) return; continue; }
          if (r === 1 && onFrame) await onFrame();
          continue;
        }
        if (vIdx >= vq.length) { vq = []; vIdx = 0; return; }
        put(vq[vIdx++], (p, n) => m.v_feed(p, n));
        pendingFeed = true;
      }
    };
    for (;;) {
      await pump(null);
      if (st.seq || pos > MPEG1_PROBE_BYTES * 16 || !await readMore()) break;
    }
    const s0 = st.seq;
    if (!s0) throw new FormatError('MPEG-2 の映像の見出しが見つかりません。');
    if (!(s0.w > 0 && s0.h > 0 && s0.w <= 4096 && s0.h <= 4096)) throw new FormatError('MPEG-2 の映像の大きさが読めません (' + s0.w + ' × ' + s0.h + ')。');
    if (!(s0.fps > 0 && s0.fps < 1000)) throw new FormatError('MPEG-2 のコマの速さが読めません。');
    const evenW = s0.w & ~1, evenH = s0.h & ~1;
    const vcodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: evenW, height: evenH });
    if (!vcodec) throw new FormatError('このブラウザーでは動画を符号化できないため、再生できる形に直せません。');
    // ---- 音の種類 (頭の数 MB で最初に見つかったもの) ----
    while (!demux.audioKind && pos < Math.min(file.size, 4 * CHUNK)) await readMore();
    const akind = demux.audioKind;
    const sink = new BlobSink();
    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(new WritableStream<StreamTargetChunk>({ write: c => sink.write(c) }), { chunked: true }) });
    const vsrc = new VideoSampleSource({ codec: vcodec, quality: QUALITY_HIGH, sizeChangeBehavior: 'contain' });
    output.addVideoTrack(vsrc, { frameRate: s0.fps });
    let asrc: AudioSampleSource | null = null, ac3src: EncodedAudioPacketSource | null = null, aacsrc: EncodedAudioPacketSource | null = null;
    if (akind === 'ac3') {
      ac3src = new EncodedAudioPacketSource('ac3');
      output.addAudioTrack(ac3src);
    } else if (akind === 'aac') {
      // 【追加 0.3931】デジタル放送の録画 (MPEG-TS) の AAC は、MP4 にそのまま入れる (ブラウザーが再生できる)
      aacsrc = new EncodedAudioPacketSource('aac');
      output.addAudioTrack(aacsrc);
    } else if (akind) {
      const acodec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 });
      if (acodec) {
        asrc = new AudioSampleSource({ codec: acodec, quality: QUALITY_HIGH, transform: { sampleRate: 48000, numberOfChannels: 2 } });
        output.addAudioTrack(asrc);
      } else notes.push('音 (' + AUDIO_NAME[akind] + ') は、このブラウザーで直せないため省き、無音で再生します。');
    }
    await output.start();
    // 音の始まりのずれ (映像の最初のコマに合わせる)。0.5 秒より大きくずれるのは読み違いとみなして合わせない
    let aOffset = st.firstAPts !== null && st.firstVPts !== null ? st.firstAPts - st.firstVPts : 0;
    if (!(Math.abs(aOffset) < 0.5)) aOffset = 0;
    // ---- 音 ----
    const framer = new Ac3Framer(), adts = new AdtsFramer();
    let ac3Time = aOffset, ac3First = true;
    let aacConfig: Uint8Array | null = null, aacRate = 0, aacChannels = 0, aacTime = aOffset;
    let aParts: Float32Array[] = [], aLen = 0, aRate = 0, aTime = aOffset;
    const flushPcm = async () => {
      if (!aParts.length || !asrc) { aParts = []; aLen = 0; return; }
      let all = new Float32Array(aLen * 2);
      let o = 0;
      for (const x of aParts) { all.set(x, o); o += x.length; }
      let ts = aTime;
      if (ts < 0) { const cut = Math.min(aLen, Math.ceil(-ts * aRate)); all = all.slice(cut * 2); ts += cut / aRate; }   // 映像より前の音は捨てる
      aTime += aLen / aRate;
      aParts = []; aLen = 0;
      if (!all.length) return;
      const smp = new AudioSample({ data: all, format: 'f32', numberOfChannels: 2, sampleRate: aRate, timestamp: ts });
      await asrc.add(smp);
      smp.close();
    };
    const addPcm = async (x: Float32Array, rate: number) => {
      if (aRate && rate !== aRate) await flushPcm();
      aRate = rate;
      aParts.push(x); aLen += x.length / 2;
      if (aLen >= aRate) await flushPcm();
    };
    // 溜めた音のフレーム (aq) のうち、選んだ音の流れ (akind) のものを作り直すか詰め替えて MP4 の音に足す
    const takeAudio = async () => {
      const q = aq; aq = [];
      for (const a of q) {
        if (a.kind !== akind) continue;
        if (a.kind === 'mpa') {
          put(a.bytes, (p, n) => m.a_push(p, n));
          while (m.a_decode()) {
            const rate = m.a_samplerate();
            if (!asrc || !rate) continue;   // 入れないときも読んで捨てる (溜まり続けないように)
            await addPcm(new Float32Array(m.memory.buffer, m.a_samples() >>> 0, 1152 * 2).slice(), rate);
          }
        } else if (a.kind === 'lpcm' && a.lpcm) {
          if (asrc && a.lpcm.bits) await addPcm(lpcmToF32(a.bytes, a.lpcm), a.lpcm.rate);
        } else if (a.kind === 'ac3' && ac3src) {
          for (const f of framer.push(a.bytes)) {
            const dur = 1536 / f.rate;
            if (ac3Time >= 0) {
              const pk = new EncodedPacket(f.bytes, 'key', ac3Time, dur);
              await ac3src.add(pk, ac3First ? { decoderConfig: { codec: 'ac-3', sampleRate: f.rate, numberOfChannels: f.channels } } : undefined);
              ac3First = false;
            }
            ac3Time += dur;
          }
        } else if (a.kind === 'aac' && aacsrc) {
          for (const f of adts.push(a.bytes)) {
            const dur = 1024 / f.rate;
            // 番組の途中で音の形 (2 か国語・5.1 など) が変わったら、最初の形と違う所は省く (MP4 の 1 本の音は形を 1 つしか持てない)
            if (aacConfig && (f.rate !== aacRate || f.channels !== aacChannels)) { aacTime += dur; continue; }
            if (aacTime >= 0) {
              const first = !aacConfig;
              if (first) { aacConfig = f.config; aacRate = f.rate; aacChannels = f.channels; }
              const pk = new EncodedPacket(f.bytes, 'key', aacTime, dur);
              await aacsrc.add(pk, first ? { decoderConfig: { codec: 'mp4a.40.' + (f.config[0] >> 3), sampleRate: f.rate, numberOfChannels: f.channels, description: f.config } } : undefined);
            }
            aacTime += dur;
          }
        }
      }
    };
    // ---- 映像 ----
    const img = new Uint8Array(evenW * evenH * 3 / 2);
    let n = 0, t = 0;
    // 映像の 1 枚ができたとき: 中止を見てから、絵を偶数の大きさに切って MP4 の映像に足す
    const onFrame = async () => {
      if (opts.stale && opts.stale()) throw abortErr();
      const sq = st.seq || s0;
      const w = Math.min(evenW, sq.w & ~1), h = Math.min(evenH, sq.h & ~1);
      const mem = new Uint8Array(m.memory.buffer);
      const Y = m.v_plane(0) >>> 0, Cb = m.v_plane(1) >>> 0, Cr = m.v_plane(2) >>> 0;
      const interlaced = !sq.progressive && !(m.v_pic_flags() & PIC_FLAG_PROGRESSIVE);
      if (interlaced) {
        // 上下の行を 1:2:1 で混ぜる (2 つの場の時刻のずれが横縞に見えるのを和らげる)
        for (let y = 0; y < h; y++) {
          const a = Y + Math.max(0, y - 1) * sq.stride, b = Y + y * sq.stride, c = Y + Math.min(sq.h - 1, y + 1) * sq.stride, o = y * w;
          for (let x = 0; x < w; x++) img[o + x] = (mem[a + x] + 2 * mem[b + x] + mem[c + x] + 2) >> 2;
        }
      } else for (let y = 0; y < h; y++) img.set(mem.subarray(Y + y * sq.stride, Y + y * sq.stride + w), y * w);
      // 色差: 4:2:0 はそのまま、4:2:2・4:4:4 は間引いて 4:2:0 に
      const cw = w >> 1, ch = h >> 1, o1 = w * h, o2 = o1 + cw * ch;
      const sy = Math.max(1, Math.round(sq.ch * 2 / sq.codedH)), sx = Math.max(1, Math.round(sq.cw * 2 / sq.stride));
      for (let y = 0; y < ch; y++) {
        const r = y * sy * sq.cw;
        if (sx === 1) {
          img.set(mem.subarray(Cb + r, Cb + r + cw), o1 + y * cw);
          img.set(mem.subarray(Cr + r, Cr + r + cw), o2 + y * cw);
        } else for (let x = 0; x < cw; x++) { img[o1 + y * cw + x] = mem[Cb + r + x * sx]; img[o2 + y * cw + x] = mem[Cr + r + x * sx]; }
      }
      const dur = (m.v_fields() / 2) * sq.period / CLOCK_HZ;
      const hd = sq.matrix === 1 || (sq.matrix !== 5 && sq.matrix !== 6 && sq.h > 576);
      // 画素の縦横比 (DVD の 4:3・16:9 など) は、見せる幅で伝える
      const dispW = sq.parW !== sq.parH ? Math.max(2, Math.round(w * sq.parW / sq.parH / 2) * 2) : w;
      const smp = new VideoSample(img.subarray(0, w * h * 3 / 2), { format: 'I420', codedWidth: w, codedHeight: h, timestamp: t, duration: dur,
        displayWidth: dispW, displayHeight: h,
        colorSpace: hd ? { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false }
          : { matrix: 'smpte170m', primaries: 'smpte170m', transfer: 'smpte170m', fullRange: false } });
      await vsrc.add(smp);
      smp.close();
      t += dur; n++;
      if (opts.progress && (n & 15) === 0) opts.progress(Math.min(0.99, pos / file.size) * (ac3src ? 0.9 : 1));
    };
    for (;;) {
      await pump(onFrame);
      await takeAudio();
      if (!await readMore()) break;
    }
    m.v_finish(); pendingFeed = true;
    await pump(onFrame);
    m.a_end();
    await takeAudio();
    await flushPcm();
    if (!n) throw new FormatError('MPEG-2 の映像のコマを 1 枚も復号できませんでした (壊れているかもしれません)。');
    if (demux.skipped > 0) devLog('MPEG-2 で読み飛ばしたバイト', demux.skipped);
    if (asrc) asrc.close();
    if (ac3src) ac3src.close();
    if (aacsrc) aacsrc.close();
    vsrc.close();
    await output.finalize();
    output = null;
    let result: RemuxResult = { blob: sink.blob('video/mp4'), notes };
    if (ac3src) {
      // AC-3 はいったんそのまま入れた。AVCHD と同じ部品で AAC か Opus に直す (このブラウザーが MP4 の中の AC-3 を再生できればそのまま)
      if (opts.stale && opts.stale()) throw abortErr();
      const r = await fixAc3Mp4(result.blob, { stale: opts.stale, progress: opts.progress ? f => opts.progress!(0.9 + 0.1 * f) : undefined });
      result = { blob: r.blob, notes: [...notes, ...r.notes] };
    }
    if (opts.progress) opts.progress(1);
    return result;
  } catch (e) {
    if (output) await output.cancel().catch(e2 => devLog('作り直しの取り消し', e2));
    if (e instanceof WebAssembly.RuntimeError) { modPromise = null; throw new FormatError('MPEG-2 の動画を復号できません (' + String(e.message).slice(0, 120) + ')。', { cause: e }); }
    throw e;
  } finally {
    try { m.v_close(); m.a_close(); } catch (e) { devLog('MPEG-2 の部品を閉じる', e); }
  }
}
