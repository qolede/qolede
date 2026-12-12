// =================================================================================================
// 【追加 0.3441】MPEG プログラムストリーム (.mpg・.mpeg・.vob) を映像と音の基本ストリームに分ける (formats/media/mpeg2 が使う)。
//
// 包み (00 00 01 BA) は MPEG-1 (12 バイト) と MPEG-2 (14 バイト + 詰め物)、PES の見出しも MPEG-1 と MPEG-2 の両方を読む。
// 映像は最初に見つけた 00 00 01 E0〜EF の 1 本、音は最初に見つけた 1 本:
//   ・MPEG Audio (00 00 01 C0〜DF。MP2 など)
//   ・DVD の私用ストリーム 1 (00 00 01 BD) の中の AC-3 (副番号 80〜87、頭 4 バイト) と LPCM (A0〜A7、頭 7 バイト)
// 中身は渡された順に返すだけで、全体をメモリーに持たない (区切りの途中で切れた所だけ次の push まで残す)。
// 頭が系列の見出し (00 00 01 B3) の生の映像 (.m2v) は、そのまま全部を映像として返す。
// =================================================================================================

export type PsAudioKind = 'mpa' | 'ac3' | 'lpcm';
export interface PsLpcm { bits: number; rate: number; channels: number }
export interface PsSink {
  video(bytes: Uint8Array, pts: number | null): void;
  audio(kind: PsAudioKind, bytes: Uint8Array, pts: number | null, lpcm: PsLpcm | null): void;
}

const MAX_KEEP = 1 << 17;   // PES は 65,535 + 6 バイトまで。これより長く区切りが見つからなければ壊れているとして読み飛ばす

/** PES の時刻 (5 バイト、90 kHz) を秒に */
function pesTime(b: Uint8Array, i: number): number {
  const v = ((b[i] >> 1) & 7) * 2 ** 30 + ((b[i + 1] << 7) | (b[i + 2] >> 1)) * 2 ** 15 + ((b[i + 3] << 7) | (b[i + 4] >> 1));
  return v / 90000;
}

export class PsDemuxer {
  private rest: Uint8Array = new Uint8Array(0);
  private raw: boolean | null = null;   // 生の映像 (.m2v) か。最初の push で決める
  videoId = -1;
  audioId = -1;   // C0〜DF はそのまま、私用ストリーム 1 は 0x100 + 副番号
  audioKind: PsAudioKind | null = null;
  /** 読み飛ばした (壊れている・知らない) バイトの数 */
  skipped = 0;
  private sink: PsSink;
  constructor(sink: PsSink) { this.sink = sink; }

  push(chunk: Uint8Array): void {
    if (this.raw === null) this.raw = chunk.length >= 4 && chunk[0] === 0 && chunk[1] === 0 && chunk[2] === 1 && chunk[3] === 0xB3;
    if (this.raw) { this.sink.video(chunk, null); return; }
    let b = chunk;
    if (this.rest.length) { b = new Uint8Array(this.rest.length + chunk.length); b.set(this.rest); b.set(chunk, this.rest.length); }
    const used = this.parse(b, false);
    this.rest = b.slice(used);
  }
  /** 残りを読み切る (最後の区切りが短く切れていても、ある所まで渡す) */
  end(): void {
    if (this.rest.length && !this.raw) this.parse(this.rest, true);
    this.rest = new Uint8Array(0);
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
    let k = 6, pts: number | null = null;
    if (k < p.length && (p[k] & 0xC0) === 0x80) {   // MPEG-2 の PES
      if (k + 3 > p.length) return;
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
