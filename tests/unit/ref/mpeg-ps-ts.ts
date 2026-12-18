// 【凍結 0.9381】0.9380 までの src/app/formats/media/mpeg-ps.ts (TypeScript の分け方)。rust/kernels の demux.rs と同じ結果かを wasm-kernels-9381-mpeg が比べる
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
// =================================================================================================

import { tsPacketSize, tsPayload, tsPmtPid, tsPmtStreams } from './mpeg-kind-ts';   // 【変更 0.9805】mpeg-kind.ts の読みを rust/kernels に移したので、凍結した版を使う

export type PsAudioKind = 'mpa' | 'ac3' | 'lpcm' | 'aac';
export interface PsLpcm { bits: number; rate: number; channels: number }
export interface PsSink {
  video(bytes: Uint8Array, pts: number | null): void;
  audio(kind: PsAudioKind, bytes: Uint8Array, pts: number | null, lpcm: PsLpcm | null): void;
}

const MAX_KEEP = 1 << 17;
const DETECT_BYTES = 192 * 3 + 4;   // 形を決めるのに要る頭の長さ   // PES は 65,535 + 6 バイトまで。これより長く区切りが見つからなければ壊れているとして読み飛ばす

/** PES の時刻 (5 バイト、90 kHz) を秒に */
function pesTime(b: Uint8Array, i: number): number {
  const v = ((b[i] >> 1) & 7) * 2 ** 30 + ((b[i + 1] << 7) | (b[i + 2] >> 1)) * 2 ** 15 + ((b[i + 3] << 7) | (b[i + 4] >> 1));
  return v / 90000;
}

/** PES の見出し (00 00 01 id 長さ …) を読み、中身の始まりと時刻 (秒)。MPEG-2 の見出しが切れていれば null */
function pesHeader(p: Uint8Array): { k: number; pts: number | null } | null {
  let k = 6, pts: number | null = null;
  if (k < p.length && (p[k] & 0xC0) === 0x80) {   // MPEG-2 の PES
    if (k + 3 > p.length) return null;
    const flags = p[k + 1], hl = p[k + 2];
    if ((flags & 0x80) && k + 8 <= p.length) pts = pesTime(p, k + 3);
    k += 3 + hl;
  } else {   // MPEG-1 の PES
    while (k < p.length && p[k] === 0xFF && k < 6 + 16) k++;
    if (k < p.length && (p[k] & 0xC0) === 0x40) k += 2;
    if (k < p.length && (p[k] & 0xF0) === 0x20) { if (k + 5 <= p.length) pts = pesTime(p, k); k += 5; }
    else if (k < p.length && (p[k] & 0xF0) === 0x30) { if (k + 5 <= p.length) pts = pesTime(p, k); k += 10; }
    else k += 1;
  }
  return { k, pts };
}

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

  push(chunk: Uint8Array): void {
    if (this.raw) { this.sink.video(chunk, null); return; }
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    if (this.raw === null) {
      // 【変更 0.3931】形 (生の映像・TS・プログラムストリーム) は頭の 3 区切り分 (TS の同期を 3 つ見る) が揃ってから決める
      if (b.length < DETECT_BYTES) { this.rest = b.slice(); return; }
      this.detect(b);
      if (this.raw) { this.rest = new Uint8Array(0); this.sink.video(b, null); return; }
    }
    const used = this.ts ? this.parseTs(b) : this.parse(b, false);
    this.rest = b.slice(used);
  }
  private detect(b: Uint8Array): void {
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
      else this.rest = this.ts ? b.subarray(this.parseTs(b)) : b;
    }
    if (this.rest.length && !this.raw) {
      if (this.ts) this.skipped += this.rest.length;   // TS の最後の区切りが切れている。中身の続きは次の区切りの頭の見出しが無いと使えないので捨てる
      else this.parse(this.rest, true);
    }
    this.rest = new Uint8Array(0);
  }

  /** MPEG-TS を区切りごとに読み、使ったバイト数を返す */
  private parseTs(b: Uint8Array): number {
    const size = this.ts, off = size - 188, n = b.length;
    let i = 0;
    while (i + size <= n) {
      const p = i + off;
      if (b[p] !== 0x47) {
        // 同期が外れた。次に 0x47 が区切りの長さごとに 2 つ並ぶ所を探す
        let j = i + 1;
        while (j + size * 2 <= n && !(b[j + off] === 0x47 && b[j + off + size] === 0x47)) j++;
        if (j + size * 2 > n) { this.skipped += j - i; return j; }
        this.skipped += j - i; i = j; continue;
      }
      i += size;
      if (b[p + 1] & 0x80) continue;   // 誤りの印 (transport_error_indicator)
      const pid = ((b[p + 1] & 0x1F) << 8) | b[p + 2], start = !!(b[p + 1] & 0x40), k = tsPayload(b, p), end = p + 188;
      if (k < 0) continue;
      if (pid === 0) { if (start && this.pmtPid < 0) this.pmtPid = tsPmtPid(b, k, end); continue; }
      if (pid === this.pmtPid) {
        if (start && this.tsVideo < 0 && this.tsAudio < 0) {
          const st = tsPmtStreams(b, k, end);
          if (st) { this.tsVideo = st.videoPid; this.tsAudio = st.audioPid; this.audioKind = st.audioKind; if (st.audioPid >= 0) this.audioId = 0x200 + st.audioPid; }
        }
        continue;
      }
      const isV = pid === this.tsVideo && pid >= 0, isA = pid === this.tsAudio && pid >= 0;
      if (!isV && !isA) continue;
      let q = k, pts: number | null = null;
      if (start) {
        if (!(q + 9 <= end && b[q] === 0 && b[q + 1] === 0 && b[q + 2] === 1)) { this.skipped += end - q; continue; }
        const h = pesHeader(b.subarray(q, end));
        if (!h) { this.skipped += end - q; continue; }
        q += h.k; pts = h.pts;
        if (isV && this.videoId < 0) this.videoId = b[k + 3];
        if (isA) this.tsAudioStarted = true;
      } else if (isV ? this.videoId < 0 : !this.tsAudioStarted) continue;   // 最初の見出しより前の続きは使わない
      if (q >= end) continue;
      if (isV) this.sink.video(b.subarray(q, end), pts);
      else this.sink.audio(this.audioKind as PsAudioKind, b.subarray(q, end), pts, null);
    }
    return i;
  }

  /** b を読めるところまで読み、使ったバイト数を返す */
  private parse(b: Uint8Array, last: boolean): number {
    let i = 0;
    const n = b.length;
    while (i + 4 <= n) {
      if (b[i] !== 0 || b[i + 1] !== 0 || b[i + 2] !== 1) {
        // 区切りを探す (壊れた所・知らない所を読み飛ばす)
        let j = i + 1;
        while (j + 3 <= n && !(b[j] === 0 && b[j + 1] === 0 && b[j + 2] === 1)) j++;
        if (j + 3 > n) { const keep = Math.min(2, n - i); this.skipped += n - i - keep; return last ? n : n - keep; }
        this.skipped += j - i; i = j; continue;
      }
      const id = b[i + 3];
      if (id === 0xB9) { i += 4; continue; }   // プログラムの終わり
      if (id === 0xBA) {   // 包みの見出し
        if (i + 14 > n) return last ? n : i;
        if ((b[i + 4] >> 6) === 1) i += 14 + (b[i + 13] & 7);   // MPEG-2
        else if ((b[i + 4] >> 4) === 2) i += 12;               // MPEG-1
        else { i += 4; this.skipped += 4; }
        continue;
      }
      if (id < 0xBB) { i += 3; this.skipped += 3; continue; }   // 包みの外に映像の区切りなどがある (壊れている)。読み飛ばす
      if (i + 6 > n) return last ? n : i;
      const len = (b[i + 4] << 8) | b[i + 5];
      const end = i + 6 + len;
      if (end > n) {
        if (!last) { if (n - i > MAX_KEEP) { this.skipped += 4; i += 4; continue; } return i; }
        this.packet(id, b.subarray(i, n));   // 最後の区切りが切れている。ある所まで
        return n;
      }
      this.packet(id, b.subarray(i, end));
      i = end;
    }
    return last ? n : i;
  }

  /** PES 1 つ (00 00 01 id 長さ … を含む) */
  private packet(id: number, p: Uint8Array): void {
    const isVideo = id >= 0xE0 && id <= 0xEF, isMpa = id >= 0xC0 && id <= 0xDF, isPriv = id === 0xBD;
    if (!isVideo && !isMpa && !isPriv) return;   // 系列の見出し BB・詰め物 BE・私用ストリーム 2 BF など
    const h = pesHeader(p);
    if (!h) return;
    const k = h.k, pts = h.pts;
    if (k >= p.length) return;
    if (isVideo) {
      if (this.videoId < 0) this.videoId = id;
      if (id === this.videoId) this.sink.video(p.subarray(k), pts);
      return;
    }
    if (isMpa) {
      if (this.audioId < 0) { this.audioId = id; this.audioKind = 'mpa'; }
      if (id === this.audioId) this.sink.audio('mpa', p.subarray(k), pts, null);
      return;
    }
    // 私用ストリーム 1 (DVD の形): 頭の 1 バイトが副番号
    const sub = p[k];
    let kind: PsAudioKind, skip: number, lpcm: PsLpcm | null = null;
    if (sub >= 0x80 && sub <= 0x87) { kind = 'ac3'; skip = 4; }
    else if (sub >= 0xA0 && sub <= 0xA7) {
      if (k + 7 > p.length) return;
      kind = 'lpcm'; skip = 7;
      const x = p[k + 5];
      lpcm = { bits: [16, 20, 24, 0][x >> 6], rate: [48000, 96000, 44100, 32000][(x >> 4) & 3], channels: (x & 7) + 1 };
    } else return;   // 字幕 (20〜3F)・DTS (88〜8F) などは使わない
    const aid = 0x100 + sub;
    if (this.audioId < 0) { this.audioId = aid; this.audioKind = kind; }
    if (aid === this.audioId && k + skip < p.length) this.sink.audio(kind, p.subarray(k + skip), pts, lpcm);
  }
}

// ---- AC-3 の区切り (1 区切り 1536 標本) ----
const AC3_RATES = [48000, 44100, 32000];
const AC3_KBPS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
const AC3_CH = [2, 1, 2, 3, 3, 4, 4, 5];
export interface Ac3Frame { bytes: Uint8Array; rate: number; channels: number }
/** AC-3 の区切りの見出し (0B 77 …) から、大きさ (バイト)・標本の速さ・音の数。読めなければ null */
export function ac3Header(b: Uint8Array, i: number): { size: number; rate: number; channels: number } | null {
  if (i + 7 > b.length || b[i] !== 0x0B || b[i + 1] !== 0x77) return null;
  const fscod = b[i + 4] >> 6, frm = b[i + 4] & 0x3F;
  if (fscod === 3 || frm >= 38) return null;
  if ((b[i + 5] >> 3) > 10) return null;   // bsid が 10 を超えるのは E-AC-3 (DVD には無い)
  const kbps = AC3_KBPS[frm >> 1];
  const words = fscod === 0 ? 2 * kbps : fscod === 2 ? 3 * kbps : Math.floor(kbps * 1000 * 1536 / 44100 / 16) + (frm & 1);
  const acmod = b[i + 6] >> 5;
  // lfeon の位置は acmod で変わる (cmixlev・surmixlev・dsurmod の有無)
  let bit = 3;
  if ((acmod & 1) && acmod !== 1) bit += 2;
  if (acmod & 4) bit += 2;
  if (acmod === 2) bit += 2;
  const lfe = (b[i + 6] >> (7 - bit)) & 1;   // bit は 7 まで (acmod 7 のとき) なので、いつも 7 バイト目の中
  return { size: words * 2, rate: AC3_RATES[fscod], channels: AC3_CH[acmod] + lfe };
}
/** AC-3 の基本ストリームを区切りに分ける (途中で切れた所は次まで残す) */
export class Ac3Framer {
  private rest = new Uint8Array(0);
  // AC-3 の流れを枠 (同期の印 0x0B77 から) に切る
  push(chunk: Uint8Array): Ac3Frame[] {
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    const out: Ac3Frame[] = [];
    let i = 0;
    while (i + 7 <= b.length) {
      const h = ac3Header(b, i);
      if (!h) { i++; continue; }
      if (i + h.size > b.length) break;
      out.push({ bytes: b.slice(i, i + h.size), rate: h.rate, channels: h.channels });
      i += h.size;
    }
    this.rest = b.slice(Math.min(i, b.length));
    if (this.rest.length > 8192) this.rest = this.rest.slice(this.rest.length - 8192);
    return out;
  }
}

// ---- AAC の ADTS の区切り (1 区切り 1024 標本) ----
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** ADTS の区切り 1 つ。bytes は見出しを除いた中身、config は MP4 に書く AudioSpecificConfig (2 バイト) */
export interface AacFrame { bytes: Uint8Array; rate: number; channels: number; config: Uint8Array }
/** ADTS の見出し (FF Fx …) から、区切りの大きさ・見出しの長さ・標本の速さ・音の数・AudioSpecificConfig。読めなければ null */
export function adtsHeader(b: Uint8Array, i: number): { size: number; head: number; rate: number; channels: number; config: Uint8Array } | null {
  if (i + 7 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xF6) !== 0xF0) return null;
  const profile = b[i + 2] >> 6, sfi = (b[i + 2] >> 2) & 0x0F, chc = ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6);
  const size = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  const head = b[i + 1] & 1 ? 7 : 9;
  if (sfi >= AAC_RATES.length || chc === 0 || size <= head || (b[i + 6] & 3) !== 0) return null;   // 1 区切りに 2 つ以上の生の塊があるもの・音の数を中で決めるものは読まない
  const aot = profile + 1;
  return { size, head, rate: AAC_RATES[sfi], channels: chc === 7 ? 8 : chc, config: new Uint8Array([(aot << 3) | (sfi >> 1), ((sfi & 1) << 7) | (chc << 3)]) };
}
/** ADTS の AAC を区切りに分ける (途中で切れた所は次まで残す) */
export class AdtsFramer {
  private rest = new Uint8Array(0);
  // AAC (ADTS) の流れを枠に切る
  push(chunk: Uint8Array): AacFrame[] {
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    const out: AacFrame[] = [];
    let i = 0;
    while (i + 7 <= b.length) {
      const h = adtsHeader(b, i);
      if (!h) { i++; continue; }
      if (i + h.size > b.length) break;
      out.push({ bytes: b.slice(i + h.head, i + h.size), rate: h.rate, channels: h.channels, config: h.config });
      i += h.size;
    }
    this.rest = b.slice(Math.min(i, b.length));
    if (this.rest.length > 8192) this.rest = this.rest.slice(this.rest.length - 8192);
    return out;
  }
}

/** DVD の LPCM (大きい方が先の 16 ビット、左右交互。20・24 ビットは 2 標本ごとにまとめた形) を左右 2 つの f32 に。channels が 3 以上なら前の 2 つだけ */
export function lpcmToF32(b: Uint8Array, f: PsLpcm): Float32Array {
  const ch = f.channels;
  if (f.bits === 16) {
    const frames = Math.floor(b.length / (2 * ch));
    const out = new Float32Array(frames * 2);
    for (let t = 0; t < frames; t++) {
      const o = t * ch * 2;
      const l = ((b[o] << 24) >> 16) | b[o + 1];
      const r = ch > 1 ? ((b[o + 2] << 24) >> 16) | b[o + 3] : l;
      out[t * 2] = l / 32768; out[t * 2 + 1] = r / 32768;
    }
    return out;
  }
  if (f.bits !== 20 && f.bits !== 24) return new Float32Array(0);
  // 2 標本 × ch の上位 16 ビットが先に並び、残り (4 か 8 ビット) が後ろにまとめて来る。上位 16 ビットだけ使う
  const group = ch * 2 * (f.bits === 24 ? 3 : 2.5);
  const groups = Math.floor(b.length / group);
  const out = new Float32Array(groups * 4);
  for (let g = 0; g < groups; g++) {
    const o = Math.floor(g * group);
    for (let s = 0; s < 2; s++) {
      const p = o + s * ch * 2;
      const l = ((b[p] << 24) >> 16) | b[p + 1];
      const r = ch > 1 ? ((b[p + 2] << 24) >> 16) | b[p + 3] : l;
      out[g * 4 + s * 2] = l / 32768; out[g * 4 + s * 2 + 1] = r / 32768;
    }
  }
  return out;
}
