// =================================================================================================
// 【追加 0.3111】ADPCM の WAV (IMA ADPCM・Microsoft ADPCM) を 16 ビットの PCM の WAV に直して再生する。
//
// ICレコーダー・古いデジカメ・ボイスメモの録音に多い形。Chrome・Edge の audio 要素は WAV の PCM・浮動小数・A-law・μ-law しか鳴らさず、
// 0.3110 までは「この音声は、このブラウザーでは再生できません。WAVE・… は再生できます」と食い違う知らせを出していた。
// どちらも塊 (ブロック) ごとに独り立ちした簡単な方式なので、自前で展開する。展開の決まりは Microsoft の「Multimedia Standards Update」
// (IMA ADPCM・MS ADPCM) と、dr_wav (MIT-0) の書き方に合わせた (コードは写していない)。IMA ADPCM の 1 塊は AVI と共通 (formats/media/avi)。
// =================================================================================================
import { FormatError } from '../../../common/errors';
import { WAV_ADPCM_BYTES } from '../../../common/limits';
import type { RemuxResult } from './ts-remux';
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9

/** WAV の見出し (fmt と data の位置) */
export interface WavHead {
  /** 方式の番号 (WAVE_FORMAT_EXTENSIBLE は中の番号に直したもの) */
  tag: number;
  channels: number;
  rate: number;
  blockAlign: number;
  bits: number;
  /** 1 塊の標本の数 (ADPCM) */
  samplesPerBlock: number;
  /** MS ADPCM の係数の組 (fmt に書かれたもの。無ければ標準の 7 組) */
  coefs: number[][];
  dataAt: number;
  dataLen: number;
}

const ascii = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export const WAVE_IMA_ADPCM = 0x11;
export const WAVE_MS_ADPCM = 0x02;
const MS_COEFS = [[256, 0], [512, -256], [0, 0], [192, 64], [240, 0], [460, -208], [392, -232]];

/** 方式の番号からの名前 (再生できないときの知らせに出す)。知らない番号は 16 進で */
export function wavCodecName(tag: number): string {
  const names: Record<number, string> = {
    0x01: 'PCM', 0x02: 'Microsoft ADPCM', 0x03: '浮動小数の PCM', 0x06: 'A-law', 0x07: 'μ-law', 0x11: 'IMA ADPCM', 0x22: 'TrueSpeech',
    0x31: 'GSM 6.10', 0x40: 'G.721 ADPCM', 0x42: 'G.723.1', 0x45: 'G.726 ADPCM', 0x50: 'MPEG 音声', 0x55: 'MP3', 0x64: 'G.726 ADPCM', 0x65: 'G.722 ADPCM',
    0x0161: 'WMA', 0x0162: 'WMA Pro', 0x2000: 'AC-3', 0x2001: 'DTS',
  };
  return names[tag] || '方式 0x' + tag.toString(16).toUpperCase().padStart(4, '0');
}

/** RIFF WAVE の頭 (先頭から読んだ分) から fmt と data を探す。WAV でないか、見出しが足りなければ null。fileSize は data の長さの切り詰めに使う */
export function readWavHead(head: Uint8Array, fileSize: number): WavHead | null {
  if (head.length < 12 || ascii(head, 0) !== 'RIFF' || ascii(head, 8) !== 'WAVE') return null;
  let h: WavHead | null = null;
  for (let p = 12; p + 8 <= head.length;) {
    const id = ascii(head, p), len = u32(head, p + 4);
    if (id === 'fmt ' && len >= 16 && p + 24 <= head.length) {
      const q = p + 8;
      let tag = u16(head, q);
      const ext = len >= 18 && q + 18 <= head.length ? u16(head, q + 16) : 0;   // cbSize: 後に続く分の大きさ
      if (tag === 0xFFFE && ext >= 22 && q + 26 <= head.length) tag = u16(head, q + 24);   // WAVE_FORMAT_EXTENSIBLE: 中の形 (GUID の先頭 2 バイト)
      h = { tag, channels: u16(head, q + 2), rate: u32(head, q + 4), blockAlign: u16(head, q + 12), bits: u16(head, q + 14), samplesPerBlock: 0, coefs: MS_COEFS, dataAt: -1, dataLen: 0 };
      if ((tag === WAVE_IMA_ADPCM || tag === WAVE_MS_ADPCM) && ext >= 2 && q + 20 <= head.length) h.samplesPerBlock = u16(head, q + 18);
      if (tag === WAVE_MS_ADPCM && ext >= 4 && q + 22 <= head.length) {
        const n = u16(head, q + 20), cs: number[][] = [];
        for (let i = 0; i < n && q + 26 + i * 4 <= head.length && 4 + i * 4 + 4 <= ext; i++) cs.push([s16(head, q + 22 + i * 4), s16(head, q + 24 + i * 4)]);
        if (cs.length) h.coefs = cs;
      }
    } else if (id === 'data') {
      if (!h) return null;
      h.dataAt = p + 8;
      // 録りながら書いた WAV は大きさが 0 や 0xFFFFFFFF のことがあるので、ファイルの終わりで切る
      h.dataLen = len === 0 || len === 0xFFFFFFFF ? fileSize - h.dataAt : Math.min(len, fileSize - h.dataAt);
      return h;
    }
    p += 8 + len + (len & 1);
  }
  return null;
}

/** 1 塊の標本の数 (fmt に無いときは塊の大きさから出す) */
function blockSamples(h: WavHead): number {
  const ch = h.channels;
  const calc = h.tag === WAVE_IMA_ADPCM ? ((h.blockAlign - 4 * ch) * 8) / (4 * ch) + 1 : ((h.blockAlign - 7 * ch) * 2) / ch + 2;
  // fmt の値が塊に収まらないもの (壊れた・書き手の誤り) は、塊から出した数にする
  return h.samplesPerBlock > 0 && h.samplesPerBlock <= calc ? h.samplesPerBlock : Math.max(0, Math.floor(calc));
}

/** ADPCM の WAV で、このアプリが展開できるものか */
export function isAdpcmHead(h: WavHead | null): h is WavHead {
  if (!h || h.dataAt < 0 || h.channels < 1 || h.channels > 8 || !h.rate) return false;
  if (h.tag === WAVE_IMA_ADPCM) return h.bits === 4 && h.blockAlign >= 4 * h.channels + 4 * h.channels && h.blockAlign % (4 * h.channels) === 0 && blockSamples(h) > 1;
  if (h.tag === WAVE_MS_ADPCM) return h.bits === 4 && h.channels <= 2 && h.blockAlign > 7 * h.channels && blockSamples(h) > 2;
  return false;
}

// ---- IMA ADPCM ----
const IMA_STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
  2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_IDX = [-1, -1, -1, -1, 2, 4, 6, 8];
/** IMA ADPCM (Microsoft の WAVE の形) の 1 ブロックを 16 ビットに (チャンネルは交互) */
export function imaBlock(b: Uint8Array, ch: number, spb: number): Int16Array {
  const out = new Int16Array(spb * ch);
  if (b.length < 4 * ch) return out.subarray(0, 0);
  const pred: number[] = [], idx: number[] = [];
  for (let c = 0; c < ch; c++) {
    pred[c] = s16(b, 4 * c); idx[c] = Math.min(88, b[4 * c + 2]);
    out[c] = pred[c];
  }
  let p = 4 * ch, n = 1;
  // 4 バイト (8 標本) ずつチャンネルが交互に並ぶ
  while (n < spb && p + 4 * ch <= b.length) {
    for (let c = 0; c < ch; c++) {
      for (let k = 0; k < 8; k++) {
        const byte = b[p + c * 4 + (k >> 1)], nib = k & 1 ? byte >> 4 : byte & 15;
        const step = IMA_STEP[idx[c]];
        let diff = step >> 3;
        if (nib & 4) diff += step; if (nib & 2) diff += step >> 1; if (nib & 1) diff += step >> 2;
        pred[c] = Math.max(-32768, Math.min(32767, pred[c] + (nib & 8 ? -diff : diff)));
        idx[c] = Math.max(0, Math.min(88, idx[c] + IMA_IDX[nib & 7]));
        if (n + k < spb) out[(n + k) * ch + c] = pred[c];
      }
    }
    p += 4 * ch; n += 8;
  }
  return out.subarray(0, Math.min(spb, n) * ch);
}

// ---- Microsoft ADPCM ----
const MS_ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
/** Microsoft ADPCM の 1 ブロックを 16 ビットに (チャンネルは交互)。coefs は fmt の係数の組 */
export function msAdpcmBlock(b: Uint8Array, ch: number, spb: number, coefs: number[][] = MS_COEFS): Int16Array {
  if (b.length < 7 * ch || spb < 2) return new Int16Array(0);
  const out = new Int16Array(spb * ch);
  const c1: number[] = [], c2: number[] = [], delta: number[] = [], s1: number[] = [], s2: number[] = [];
  // 見出し: 係数の番号 (各チャンネル 1 バイト)、delta、1 つ前の標本、2 つ前の標本 (各 2 バイト)。2 つ前から先に出す
  for (let c = 0; c < ch; c++) {
    const k = coefs[Math.min(b[c], coefs.length - 1)];
    c1[c] = k[0]; c2[c] = k[1];
    delta[c] = s16(b, ch + 2 * c);
    s1[c] = s16(b, 3 * ch + 2 * c);
    s2[c] = s16(b, 5 * ch + 2 * c);
    out[c] = s2[c]; out[ch + c] = s1[c];
  }
  let o = 2 * ch;
  const end = spb * ch;
  // 1 バイトに 2 標本、上の 4 ビットが先。チャンネルは標本ごとに交互
  for (let p = 7 * ch; p < b.length && o < end; p++) {
    for (const nib of [b[p] >> 4, b[p] & 15]) {
      if (o >= end) break;
      const c = o % ch;
      const pred = (s1[c] * c1[c] + s2[c] * c2[c]) >> 8;
      const v = Math.max(-32768, Math.min(32767, pred + (nib >= 8 ? nib - 16 : nib) * delta[c]));
      s2[c] = s1[c]; s1[c] = v;
      delta[c] = Math.max(16, (MS_ADAPT[nib] * delta[c]) >> 8);
      out[o++] = v;
    }
  }
  return out.subarray(0, o - (o % ch));
}

/** 1 塊を展開する */
export function adpcmBlock(h: WavHead, b: Uint8Array): Int16Array {
  const spb = blockSamples(h);
  return h.tag === WAVE_IMA_ADPCM ? imaBlock(b, h.channels, spb) : msAdpcmBlock(b, h.channels, spb, h.coefs);
}

/** ファイルの頭を読んで、展開できる ADPCM の WAV ならその見出しを返す */
export async function adpcmWavHead(file: Blob): Promise<WavHead | null> {
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const h = readWavHead(head, file.size);
  return isAdpcmHead(h) ? h : null;
}

/** 16 ビット PCM の WAV の見出し (44 バイト) */
function pcmHeader(ch: number, rate: number, dataBytes: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(44), dv = new DataView(b.buffer);
  // 位置 o に 4 文字の印を書く
  const s = (o: number, t: string) => { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); s(8, 'WAVE');
  s(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
  s(36, 'data'); dv.setUint32(40, dataBytes, true);
  return b;
}

const READ_BYTES = 1 << 20;   // 一度に読む大きさ (塊の大きさの倍数に切る)

/** ADPCM の WAV を 16 ビット PCM の WAV に直す。progress は 0〜1。stale が true を返したら途中でやめる (AbortError) */
export async function adpcmWavToPcm(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean; head?: WavHead } = {}): Promise<RemuxResult> {
  if (file.size > WAV_ADPCM_BYTES) throw new FormatError('音声が大きすぎるため、再生できる形に直せません (' + Math.round(WAV_ADPCM_BYTES / 2 ** 20) + ' MB まで)。');
  const h = opts.head || await adpcmWavHead(file);
  if (!h) throw new FormatError('IMA ADPCM・Microsoft ADPCM の WAV ではありません。');
  const align = h.blockAlign, step = Math.max(1, Math.floor(READ_BYTES / align)) * align;
  const parts: Blob[] = [];
  let bytes = 0, last = 0;
  for (let off = 0; off < h.dataLen; off += step) {
    if (opts.stale && opts.stale()) throw new DOMException('中止', 'AbortError');
    const buf = new Uint8Array(await file.slice(h.dataAt + off, h.dataAt + Math.min(h.dataLen, off + step)).arrayBuffer());
    const got: Int16Array[] = [];
    for (let p = 0; p < buf.length; p += align) {
      const s = adpcmBlock(h, buf.subarray(p, Math.min(buf.length, p + align)));
      if (s.length) { got.push(s); bytes += s.byteLength; }
    }
    // 読んだ分ごとに Blob にまとめる (展開した音を JS のメモリーに溜めない。大きな Blob はブラウザーが手元のディスクに置ける)
    if (got.length) parts.push(new Blob(got as BlobPart[]));
    const now = Date.now();
    if (opts.progress && now - last > 100) { last = now; opts.progress(Math.min(1, (off + step) / h.dataLen)); }
    await yieldToMain();   // 画面 (中止のボタン) を止めない
  }
  if (!bytes) throw new FormatError('WAV に音がありません。');
  if (bytes > 0xFFFFFFFF - 36) throw new FormatError('直した音声が WAV の上限 (4 GB) を超えます。');
  return { blob: new Blob([pcmHeader(h.channels, h.rate, bytes), ...parts], { type: 'audio/wav' }), notes: [] };
}
