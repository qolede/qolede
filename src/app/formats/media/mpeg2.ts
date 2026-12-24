// =================================================================================================
// 【追加 0.3461】MPEG-2 の動画 (.mpg・.mpeg・.vob・.m2v) を再生できる MP4 に作り直す。
//
// 平成 10 年代〜20 年代前半の DVD ビデオカメラ・DVD レコーダー・工事記録の動画の多くは、MPEG プログラムストリームに MPEG-2 の映像と
// MP2・AC-3 (Dolby Digital)・LPCM の音を入れたもので、Chrome・Edge の video 要素は開かない。0.1713 の MPEG-1 (formats/media/mpeg1) と同じく、
// 1 コマずつ復号して、ブラウザーの符号化 (WebCodecs) で H.264 (無ければ VP9) に直し、MP4 にまとめる (【変更 0.10772】まとめるのは FFmpeg の部品、
// formats/media/mp4-writer。0.10771 までは mediabunny 1.66.8 で、VP8 も候補にしていた)。
//   ・分け方 (包み・PES) は formats/media/mpeg-ps。映像の復号は libmpeg2 0.5.1 (GPL-2.0 以降。rust/mpeg2 で WebAssembly にした)。
//   ・音: MP2 は同じ部品の中の pl_mpeg (MIT)、LPCM はここで直す。AC-3 はいったん MP4 にそのまま入れ、MPEG-TS (AVCHD) と同じ部品
//     (【変更 0.10771】FFmpeg の部品と AudioEncoder。0.10770 までは @mediabunny/ac3。formats/media/ts-remux の fixAc3Mp4) で AAC か Opus に直す。
//   ・飛び越し走査 (インターレース) のコマは、上下の行を混ぜて横縞 (櫛) を目立たなくする。画素の縦横比 (DVD の 16:9 など) は MP4 に書く。
//   ・ファイルは 1 MB ずつ読む (全体をメモリーに持たない)。どこへも送らない。
// =================================================================================================
import { FormatError } from '../../../common/errors';
import { devLog, ignored } from '../../../common/ignore';
import { MPEG1_PROBE_BYTES, TS_REMUX_BYTES } from '../../../common/limits';
import { unpackGzipBase64 } from '../../../common/base64';
import mpeg2WasmGz from '../../../vendor/mpeg2/mpeg2.wasm.br.b64.txt?pack';
import { fixAc3Mp4 } from './ts-remux';
import { AudioTrackEncoder, Mp4Writer, pickAudioEncoder, pickVideoEncoder, VideoTrackEncoder } from './mp4-writer';   // 【追加 0.10772】
import { isMpegPs, mpegPsStart, mpegVideoKind, tsIsMpegVideo, tsProbe } from './mpeg-kind';
import { Ac3Framer, AdtsFramer, PsDemuxer, lpcmToF32 } from './mpeg-ps';
import type { PsAudioKind, PsLpcm } from './mpeg-ps';
import type { RemuxResult } from './ts-remux';

interface Mpeg2Mod {   // MPEG-2 の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number; free(p: number, n: number): void;
  v_open(): number; v_close(): void; v_feed(p: number, n: number): number; v_finish(): void; v_step(): number;
  v_width(): number; v_height(): number; v_picture_width(): number; v_picture_height(): number;
  v_chroma_width(): number; v_chroma_height(): number; v_pixel_width(): number; v_pixel_height(): number;
  v_frame_period(): number; v_seq_flags(): number; v_matrix(): number; v_fields(): number; v_pic_flags(): number; v_plane(k: number): number;
  /** 【追加 0.9965】1 コマを I420 にして out に並べる (rust/mpeg2/src/lib.rs) */
  v_i420(y: number, cb: number, cr: number, stride: number, sh: number, cw: number, ch: number, codedH: number, w: number, h: number, interlaced: number, out: number, outLen: number): void;
  a_open(): number; a_close(): void; a_push(p: number, n: number): number; a_end(): void; a_decode(): number; a_samplerate(): number; a_samples(): number;
}
let modPromise: Promise<Mpeg2Mod> | null = null;
function mpeg2Mod(): Promise<Mpeg2Mod> {   // MPEG-2 の部品 (初めてのときだけ起こす。失敗したら次に起こし直す)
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
function serial<T>(f: () => Promise<T>): Promise<T> {   // f を前の作り直しが済んでから動かす (1 件ずつ)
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
  const notes: string[] = [];
  let mp4: Mp4Writer | null = null;
  let venc: VideoTrackEncoder | null = null, asrc: AudioTrackEncoder | null = null;
  let imgPtr = 0, imgLen = 0;   // 【追加 0.9965】部品の中の 1 コマの受け皿
  try {
    if (!m.v_open() || !m.a_open()) throw new FormatError('MPEG-2 の動画を読むメモリーが足りません。');
    // ---- 分けたものを溜める所 (1 MB 読むごとに使い切る) ----
    let vq: Uint8Array[] = [];
    let aq: { kind: PsAudioKind; bytes: Uint8Array; lpcm: PsLpcm | null }[] = [];
    // 閉包の中で書き換えるものは 1 つの入れ物に (TypeScript が null のままと読み違えないように)
    const st: { seq: SeqInfo | null; firstVPts: number | null; firstAPts: number | null } = { seq: null, firstVPts: null, firstAPts: null };
    const demux = new PsDemuxer({
      video(b, pts) { vq.push(b.slice()); if (st.firstVPts === null && pts !== null) st.firstVPts = pts; },   // 映像の分を列に足す
      audio(kind, b, pts, lpcm) { aq.push({ kind, bytes: b.slice(), lpcm }); if (st.firstAPts === null && pts !== null) st.firstAPts = pts; },   // 音の分を列に足す
    });
    let pos = 0;
    const readMore = async () => {   // ファイルの続きを読んで部品に渡す (終わりなら偽)
      if (pos >= file.size) return false;
      const u8 = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + CHUNK)).arrayBuffer());
      pos += u8.length;
      demux.push(u8);
      if (pos >= file.size) demux.end();
      return true;
    };
    const put = (u8: Uint8Array, f: (p: number, n: number) => unknown) => {   // バイト列を部品のメモリーに置いて f を呼ぶ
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
    const pump = async (onFrame: (() => Promise<void>) | null): Promise<void> => {   // 映像を 1 コマずつ進め、出来たコマごとに onFrame を呼ぶ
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
    const vcodec = await pickVideoEncoder(evenW, evenH, s0.fps, 'high');
    if (!vcodec) throw new FormatError('このブラウザーでは動画を符号化できないため、再生できる形に直せません。');
    // ---- 音の種類 (頭の数 MB で最初に見つかったもの) ----
    while (!demux.audioKind && pos < Math.min(file.size, 4 * CHUNK)) await readMore();
    const akind = demux.audioKind;
    mp4 = await Mp4Writer.create();
    // 画素の縦横比 (DVD の 4:3・16:9 など) は MP4 に書く (pasp)。0.10771 までは見せる幅で mediabunny に伝えた
    venc = new VideoTrackEncoder(mp4, vcodec.kind, vcodec.config, s0.parW !== s0.parH ? [s0.parW, s0.parH] : [1, 1]);
    // AC-3・AAC は写すだけ。AC-3 の流れの形と AAC の頭は最初の区切りで分かるので、流れは最初の区切りで足す (それまで映像は溜まる)
    let ac3Track = -1, aacTrack = -1;
    const ac3src = akind === 'ac3', aacsrc = akind === 'aac';   // 【追加 0.3931】デジタル放送の録画 (MPEG-TS) の AAC は、MP4 にそのまま入れる
    if (akind && !ac3src && !aacsrc) {
      const acodec = await pickAudioEncoder(2, 'high');
      if (acodec) asrc = new AudioTrackEncoder(mp4, acodec.kind, acodec.config);
      else notes.push('音 (' + AUDIO_NAME[akind] + ') は、このブラウザーで直せないため省き、無音で再生します。');
    }
    if (ac3src) ac3Track = mp4.addAudio('ac3', 48000, 2, null);
    if (aacsrc) aacTrack = mp4.addAudio('aac', 48000, 2, null);
    // 音の始まりのずれ (映像の最初のコマに合わせる)。0.5 秒より大きくずれるのは読み違いとみなして合わせない
    let aOffset = st.firstAPts !== null && st.firstVPts !== null ? st.firstAPts - st.firstVPts : 0;
    if (!(Math.abs(aOffset) < 0.5)) aOffset = 0;
    // ---- 音 ----
    const framer = new Ac3Framer(), adts = new AdtsFramer();
    let ac3Time = aOffset, ac3First = true;
    let aacConfig: Uint8Array | null = null, aacRate = 0, aacChannels = 0, aacTime = aOffset;
    let aParts: Float32Array[] = [], aLen = 0, aRate = 0, aTime = aOffset;
    const flushPcm = async () => {   // 溜めた音を書き出す
      if (!aParts.length || !asrc) { aParts = []; aLen = 0; return; }
      let all = new Float32Array(aLen * 2);
      let o = 0;
      for (const x of aParts) { all.set(x, o); o += x.length; }
      let ts = aTime;
      if (ts < 0) { const cut = Math.min(aLen, Math.ceil(-ts * aRate)); all = all.slice(cut * 2); ts += cut / aRate; }   // 映像より前の音は捨てる
      aTime += aLen / aRate;
      aParts = []; aLen = 0;
      if (!all.length) return;
      await asrc.add(all, 2, aRate, ts);   // 48 kHz にするのは mp4-writer
    };
    const addPcm = async (x: Float32Array, rate: number) => {   // 音を溜める (標本化の周波数が変わったら先に書き出す)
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
              if (ac3First) mp4!.setAudioFormat(ac3Track, f.rate, f.channels, null);
              mp4!.packet(ac3Track, f.bytes, Math.round(ac3Time * 1e6), Math.round(dur * 1e6), true);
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
              if (first) mp4!.setAudioFormat(aacTrack, f.rate, f.channels, f.config);
              mp4!.packet(aacTrack, f.bytes, Math.round(aacTime * 1e6), Math.round(dur * 1e6), true);
            }
            aacTime += dur;
          }
        }
      }
    };
    // ---- 映像 ----
    const img = new Uint8Array(evenW * evenH * 3 / 2);
    // 【変更 0.9965】画素を写す所 (飛び越し走査の混ぜ・色差の間引き) は部品の v_i420。部品の中の受け皿に作らせ、img に写す
    // (部品のメモリーは復号の途中で増えて前の見え方が使えなくなるので、VideoSample には部品のメモリーを渡さない)
    imgLen = img.length;
    imgPtr = m.alloc(imgLen) >>> 0;
    new Uint8Array(m.memory.buffer, imgPtr, imgLen).fill(0);
    let n = 0, t = 0;
    // 映像の 1 枚ができたとき: 中止を見てから、絵を偶数の大きさに切って MP4 の映像に足す
    const onFrame = async () => {
      if (opts.stale && opts.stale()) throw abortErr();
      const sq = st.seq || s0;
      const w = Math.min(evenW, sq.w & ~1), h = Math.min(evenH, sq.h & ~1);
      const interlaced = !sq.progressive && !(m.v_pic_flags() & PIC_FLAG_PROGRESSIVE);
      m.v_i420(m.v_plane(0) >>> 0, m.v_plane(1) >>> 0, m.v_plane(2) >>> 0, sq.stride, sq.h, sq.cw, sq.ch, sq.codedH, w, h, interlaced ? 1 : 0, imgPtr, imgLen);
      img.set(new Uint8Array(m.memory.buffer, imgPtr, imgLen));
      const dur = (m.v_fields() / 2) * sq.period / CLOCK_HZ;
      const hd = sq.matrix === 1 || (sq.matrix !== 5 && sq.matrix !== 6 && sq.h > 576);
      await venc!.add({ i420: img.subarray(0, w * h * 3 / 2), w, h,
        colorSpace: hd ? { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false }
          : { matrix: 'smpte170m', primaries: 'smpte170m', transfer: 'smpte170m', fullRange: false } }, t, dur);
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
    if (asrc) await asrc.close();
    await venc.close();
    let result: RemuxResult = { blob: mp4.finish(), notes };
    if (ac3src) {
      // AC-3 はいったんそのまま入れた。AVCHD と同じ部品で AAC か Opus に直す (このブラウザーが MP4 の中の AC-3 を再生できればそのまま)
      if (opts.stale && opts.stale()) throw abortErr();
      const r = await fixAc3Mp4(result.blob, { stale: opts.stale, progress: opts.progress ? f => opts.progress!(0.9 + 0.1 * f) : undefined });
      result = { blob: r.blob, notes: [...notes, ...r.notes] };
    }
    if (opts.progress) opts.progress(1);
    return result;
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) { modPromise = null; throw new FormatError('MPEG-2 の動画を復号できません (' + String(e.message).slice(0, 120) + ')。', { cause: e }); }
    throw e;
  } finally {
    venc?.dispose();
    asrc?.dispose();
    mp4?.close();
    try { if (imgPtr) m.free(imgPtr, imgLen); m.v_close(); m.a_close(); } catch (e) { devLog('MPEG-2 の部品を閉じる', e); }
  }
}
