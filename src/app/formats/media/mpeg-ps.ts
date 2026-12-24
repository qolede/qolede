// =================================================================================================
// 【追加 0.3461】MPEG プログラムストリーム (.mpg・.mpeg・.vob) を映像と音の基本ストリームに分ける (formats/media/mpeg2 が使う)。
//
// 包み (00 00 01 BA) は MPEG-1 (12 バイト) と MPEG-2 (14 バイト + 詰め物)、PES の見出しも MPEG-1 と MPEG-2 の両方を読む。
// 映像は最初に見つけた 00 00 01 E0〜EF の 1 本、音は最初に見つけた 1 本:
//   ・MPEG Audio (00 00 01 C0〜DF。MP2 など)
//   ・DVD の私用ストリーム 1 (00 00 01 BD) の中の AC-3 (副番号 80〜87、頭 4 バイト) と LPCM (A0〜A7、頭 7 バイト)
// 中身は渡された順に返すだけで、全体をメモリーに持たない (区切りの途中で切れた所だけ次の push まで残す)。
// 頭が系列の見出し (00 00 01 B3) の生の映像 (.m2v) は、そのまま全部を映像として返す。
// 【追加 0.3931】MPEG-TS (188・192 バイトの区切り) も読む。番組の表 (PAT・PMT) から映像と音 (MPEG Audio・AC-3) の PID を選び、
// 区切りの中身を順に返す (PES の見出しは区切りの頭にある所だけ読み、時刻もそこから)。音は MPEG Audio・AC-3 と、日本のデジタル放送の AAC (ADTS)。
// 【変更 0.9381】分ける所 (PES・TS の区切り・番組の表の読み、AC-3・ADTS の区切り、DVD の LPCM) は rust/kernels の demux.rs に移した
// (0.9380 までの TypeScript を写したもの。前の TypeScript は tests/unit/ref/mpeg-ps-ts.ts、同じ結果かは wasm-kernels-9381-mpeg が比べる)。
// ここに残したのは、区切りの途中で切れた所を次まで残すこと・形 (生の映像・TS・プログラムストリーム) の見分け・sink への受け渡し。
// =================================================================================================

import { takeF64, takeResult, withKernels } from '../../../common/kernels';
import { tsPacketSize } from './mpeg-kind';

export type PsAudioKind = 'mpa' | 'ac3' | 'lpcm' | 'aac';   // PS の音の種類
export interface PsLpcm { bits: number; rate: number; channels: number }   // LPCM の音の形
export interface PsSink {   // 分けた映像と音の受け取り手
  video(bytes: Uint8Array, pts: number | null): void;
  audio(kind: PsAudioKind, bytes: Uint8Array, pts: number | null, lpcm: PsLpcm | null): void;
}

const DETECT_BYTES = 192 * 3 + 4;   // 形を決めるのに要る頭の長さ
/** 【追加 0.9381】音の種類の番号 (rust/kernels の demux.rs と同じ。0 はまだ無い) */
const KIND_OF: (PsAudioKind | null)[] = [null, 'mpa', 'ac3', 'lpcm', 'aac'];
const codeOf = (k: PsAudioKind | null) => k ? KIND_OF.indexOf(k) : 0;   // 音の種類の番号 (無ければ 0)
/** DVD の LPCM の見出しの 1 バイト (副番号から 5 バイト目) から、ビット数・標本の速さ・音の数 */
const lpcmOf = (x: number): PsLpcm => ({ bits: [16, 20, 24, 0][x >> 6], rate: [48000, 96000, 44100, 32000][(x >> 4) & 3], channels: (x & 7) + 1 });
// MPEG-PS・MPEG-TS・生の映像 (.m2v) を少しずつ受け、映像と音声 (MPEG 音声・AC-3・LPCM・AAC) の中身に分ける
export class PsDemuxer {
  private rest: Uint8Array = new Uint8Array(0);
  private raw: boolean | null = null;   // 生の映像 (.m2v) か。最初の push で決める
  videoId = -1;
  audioId = -1;   // C0〜DF はそのまま、私用ストリーム 1 は 0x100 + 副番号、MPEG-TS は 0x200 + PID
  audioKind: PsAudioKind | null = null;
  /** 読み飛ばした (壊れている・知らない) バイトの数 */
  skipped = 0;
  private sink: PsSink;
  constructor(sink: PsSink) { this.sink = sink; }

  /** MPEG-TS の区切りの長さ (188・192)。プログラムストリームなら 0 */
  private ts = 0;
  private pmtPid = -1;
  private tsVideo = -1;
  private tsAudio = -1;
  private tsAudioStarted = false;
  private state = new Int32Array(8);   // 部品に渡す状態 (demux.rs の S_*)

  push(chunk: Uint8Array): void {   // 読んだ分を渡す
    if (this.raw) { this.sink.video(chunk, null); return; }
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    if (this.raw === null) {
      // 【変更 0.3931】形 (生の映像・TS・プログラムストリーム) は頭の 3 区切り分 (TS の同期を 3 つ見る) が揃ってから決める
      if (b.length < DETECT_BYTES) { this.rest = b.slice(); return; }
      this.detect(b);
      if (this.raw) { this.rest = new Uint8Array(0); this.sink.video(b, null); return; }
    }
    const used = this.run(b, false);
    this.rest = b.slice(used);
  }
  private detect(b: Uint8Array): void {   // 頭のバイトから、映像だけか・TS か・PS かを見分ける
    this.raw = b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xB3;
    this.ts = this.raw ? 0 : tsPacketSize(b);
  }
  /** 残りを読み切る (最後の区切りが短く切れていても、ある所まで渡す) */
  end(): void {
    if (this.raw === null && this.rest.length) {
      const b = this.rest;
      this.rest = new Uint8Array(0);
      this.detect(b);
      if (this.raw) this.sink.video(b, null);
      else this.rest = this.ts ? b.subarray(this.run(b, false)) : b;
    }
    if (this.rest.length && !this.raw) {
      if (this.ts) this.skipped += this.rest.length;   // TS の最後の区切りが切れている。中身の続きは次の区切りの頭の見出しが無いと使えないので捨てる
      else this.run(this.rest, true);
    }
    this.rest = new Uint8Array(0);
  }

  /**
   * 【変更 0.9381】b を読めるところまで読み (MPEG-TS は区切りごと、プログラムストリームは PES ごと)、映像と音を sink に渡して、使ったバイト数を返す。
   * 読むのは rust/kernels の ps_parse (0.9380 までの parse・parseTs・packet を写したもの)。部品は中身の位置と長さを返し、sink には b の subarray を渡す (写さない)。
   * 状態 (選んだ映像・音、PMT の PID など) は呼ぶたびに渡して書き戻す (部品が作り直されても続けられるように)
   */
  private run(b: Uint8Array, last: boolean): number {
    const st = this.state;
    st[0] = this.videoId; st[1] = this.audioId; st[2] = codeOf(this.audioKind); st[3] = this.pmtPid;
    st[4] = this.tsVideo; st[5] = this.tsAudio; st[6] = this.tsAudioStarted ? 1 : 0; st[7] = 0;
    const r = withKernels((k, put) => {
      const d = put(b), s = put(new Uint8Array(st.buffer));
      const used = k.ps_parse(d.ptr, d.len, this.ts, last ? 1 : 0, s.ptr) >>> 0;
      st.set(new Int32Array(k.memory.buffer, s.ptr, 8));
      return { used, ev: takeF64(k) };
    });
    this.videoId = st[0]; this.audioId = st[1]; this.audioKind = KIND_OF[st[2]] ?? null; this.pmtPid = st[3];
    this.tsVideo = st[4]; this.tsAudio = st[5]; this.tsAudioStarted = st[6] !== 0; this.skipped += st[7];
    const ev = r.ev;
    // 5 個ずつ: 種類 (0 映像・1〜4 音)、位置、長さ、時刻 (90 kHz。NaN は無し)、LPCM の見出しの 1 バイト
    for (let i = 0; i + 5 <= ev.length; i += 5) {
      const kind = ev[i], part = b.subarray(ev[i + 1], ev[i + 1] + ev[i + 2]), pts = Number.isNaN(ev[i + 3]) ? null : ev[i + 3] / 90000;
      if (kind === 0) this.sink.video(part, pts);
      else this.sink.audio(KIND_OF[kind] as PsAudioKind, part, pts, kind === 3 ? lpcmOf(ev[i + 4]) : null);
    }
    return r.used;
  }
}

// ---- AC-3 (1 区切り 1536 標本)・AAC の ADTS (1 区切り 1024 標本) の区切り ----
export interface Ac3Frame { bytes: Uint8Array; rate: number; channels: number }   // AC-3 のコマ 1 つ
/** ADTS の区切り 1 つ。bytes は見出しを除いた中身、config は MP4 に書く AudioSpecificConfig (2 バイト) */
export interface AacFrame { bytes: Uint8Array; rate: number; channels: number; config: Uint8Array }
/**
 * 【変更 0.9381】AC-3 (kind 0)・ADTS (kind 1) の流れを、途中で切れた所を次まで残しながら区切りに分ける。見出しを読んで切るのは rust/kernels の audio_frames
 * (0.9380 までの ac3Header・adtsHeader と Ac3Framer・AdtsFramer の push を写したもの)。部品は 5 個ずつ (中身の位置・長さ・速さ・音の数・AudioSpecificConfig) を返す
 */
class Framer {
  private rest = new Uint8Array(0);
  private readonly kind: 0 | 1;
  constructor(kind: 0 | 1) { this.kind = kind; }
  protected cut(chunk: Uint8Array): { b: Uint8Array; f: Float64Array } {   // 残りとつないで部品で切り分け、使わなかった分を残す
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    const r = withKernels((k, put) => {
      const d = put(b);
      const used = k.audio_frames(d.ptr, d.len, this.kind) >>> 0;
      return { used, f: takeF64(k) };
    });
    this.rest = b.slice(Math.min(r.used, b.length));
    if (this.rest.length > 8192) this.rest = this.rest.slice(this.rest.length - 8192);
    return { b, f: r.f };
  }
}
/** AC-3 の基本ストリームを区切りに分ける (途中で切れた所は次まで残す) */
export class Ac3Framer extends Framer {
  constructor() { super(0); }
  // AC-3 の流れを枠 (同期の印 0x0B77 から) に切る
  push(chunk: Uint8Array): Ac3Frame[] {
    const { b, f } = this.cut(chunk), out: Ac3Frame[] = [];
    for (let i = 0; i + 5 <= f.length; i += 5) out.push({ bytes: b.slice(f[i], f[i] + f[i + 1]), rate: f[i + 2], channels: f[i + 3] });
    return out;
  }
}
/** ADTS の AAC を区切りに分ける (途中で切れた所は次まで残す) */
export class AdtsFramer extends Framer {
  constructor() { super(1); }
  // AAC (ADTS) の流れを枠に切る
  push(chunk: Uint8Array): AacFrame[] {
    const { b, f } = this.cut(chunk), out: AacFrame[] = [];
    for (let i = 0; i + 5 <= f.length; i += 5) {
      out.push({ bytes: b.slice(f[i], f[i] + f[i + 1]), rate: f[i + 2], channels: f[i + 3], config: new Uint8Array([f[i + 4] >> 8, f[i + 4] & 0xFF]) });
    }
    return out;
  }
}

/** DVD の LPCM (大きい方が先の 16 ビット、左右交互。20・24 ビットは 2 標本ごとにまとめた形) を左右 2 つの f32 に。channels が 3 以上なら前の 2 つだけ。
 *  【変更 0.9381】rust/kernels の lpcm_f32 (0.9380 までの TypeScript を写したもの) */
export function lpcmToF32(b: Uint8Array, f: PsLpcm): Float32Array {
  if (f.bits !== 16 && f.bits !== 20 && f.bits !== 24) return new Float32Array(0);
  const r = withKernels((k, put) => { const d = put(b); k.lpcm_f32(d.ptr, d.len, f.bits, f.channels); return takeResult(k); });
  return new Float32Array(r.buffer, 0, r.length >> 2);
}
