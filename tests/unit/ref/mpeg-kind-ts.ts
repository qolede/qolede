// 【凍結 0.9751】0.9741 までの src/app/formats/media/mpeg-kind.ts (TypeScript の形の見分け)。rust/kernels の demux.rs (mpeg_video_kind・ts_packet_size・ts_probe・mpeg_ps_start) と
// 同じ結果かを wasm-kernels-9751-mpeg-kind が比べる。tests/unit/ref/mpeg-ps-ts.ts も tsPayload などをここから読む
// 【追加 0.1713】MPEG のプログラムストリームと、中の映像が MPEG-1 か MPEG-2 かの見分け (formats/media/mpeg1 と delivery/format-id が使う。ほかを import しない)
/** 頭が MPEG プログラムストリームの包み (00 00 01 BA) か */
export const isMpegPs = (h: Uint8Array) => h.length >= 4 && h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xBA;

/**
 * 頭の部分 (MPEG1_PROBE_BYTES) から映像の種類を見分ける。系列の見出し (00 00 01 B3) の後ろ、次の開始符号が系列の拡張
 * (00 00 01 B5 で、続く 4 ビットが 1) なら MPEG-2、そうでなければ MPEG-1。見出しが見つからなければ null
 */
export function mpegVideoKind(h: Uint8Array): 'mpeg1' | 'mpeg2' | null {
  for (let i = 0; i + 12 < h.length; i++) {
    if (h[i] !== 0 || h[i + 1] !== 0 || h[i + 2] !== 1 || h[i + 3] !== 0xB3) continue;
    // 系列の見出しは 8 バイト + 量子化の表 (あれば 64 バイトずつ)。その後ろの最初の開始符号を見る
    for (let j = i + 12; j + 4 < Math.min(h.length, i + 12 + 160); j++) {
      if (h[j] === 0 && h[j + 1] === 0 && h[j + 2] === 1) return h[j + 3] === 0xB5 && (h[j + 4] >> 4) === 1 ? 'mpeg2' : 'mpeg1';
    }
    // 【変更 0.1714】読んだ頭が系列の見出しの途中で切れていて次の開始符号まで見えないときは、分からない (null)。0.1713 は MPEG-1 とし、
    // MPEG-2 の動画を MPEG-1 の部品で作り直そうとすることがあった (27 回目のレビューの R3)
    return i + 12 + 160 <= h.length ? 'mpeg1' : null;
  }
  return null;
}


// 【追加 0.3931】MPEG-TS (188 バイトの区切り、BDAV の .m2ts は頭に 4 バイトの時刻を足した 192 バイト) の見分けと、番組の表 (PAT・PMT) の読み。
// HDV のビデオカメラ・テレビの録画 (.m2ts・.mts) には映像が MPEG-2 のものがあり、mediabunny (formats/media/ts-remux) は MPEG-2 の映像を
// 読まないので「映像はなし」と出していた。MPEG-2 なら formats/media/mpeg2 で作り直す
/** MPEG-TS の区切りの長さ (188 か 192)。頭から 3 つ続けて同期のバイト 0x47 が並ばなければ 0 */
export function tsPacketSize(h: Uint8Array): 188 | 192 | 0 {
  for (const [size, off] of [[188, 0], [192, 4]] as const) {
    if (h.length >= off + size * 2 + 1 && h[off] === 0x47 && h[off + size] === 0x47 && h[off + size * 2] === 0x47) return size;
  }
  return 0;
}
export type TsAudioKind = 'mpa' | 'ac3' | 'aac';
export interface TsStreams { videoPid: number; videoType: number; audioPid: number; audioKind: TsAudioKind | null }
/** 区切りの中身 (payload) の始まり。中身が無ければ -1 */
export function tsPayload(b: Uint8Array, i: number): number {
  const afc = (b[i + 3] >> 4) & 3;
  if (!(afc & 1)) return -1;
  const k = afc === 3 ? i + 5 + b[i + 4] : i + 4;
  return k < i + 188 ? k : -1;
}
/** PAT の中身 (pointer_field から) から最初の番組の PMT の PID。読めなければ -1 */
export function tsPmtPid(b: Uint8Array, k: number, end: number): number {
  const s = k + 1 + b[k];
  if (s + 8 > end || b[s] !== 0x00) return -1;
  const secEnd = Math.min(end, s + 3 + (((b[s + 1] & 0x0F) << 8) | b[s + 2]) - 4);
  for (let j = s + 8; j + 4 <= secEnd; j += 4) {
    const prog = (b[j] << 8) | b[j + 1];
    if (prog !== 0) return ((b[j + 2] & 0x1F) << 8) | b[j + 3];
  }
  return -1;
}
/** PMT の中身 (pointer_field から) から映像と音の PID。映像は最初の MPEG-1・MPEG-2・H.264 など、音は最初の MPEG Audio・AC-3・AAC (ADTS。日本のデジタル放送) */
export function tsPmtStreams(b: Uint8Array, k: number, end: number): TsStreams | null {
  const s = k + 1 + b[k];
  if (s + 12 > end || b[s] !== 0x02) return null;
  const secEnd = Math.min(end, s + 3 + (((b[s + 1] & 0x0F) << 8) | b[s + 2]) - 4);
  const out: TsStreams = { videoPid: -1, videoType: 0, audioPid: -1, audioKind: null };
  let j = s + 12 + (((b[s + 10] & 0x0F) << 8) | b[s + 11]);
  while (j + 5 <= secEnd) {
    const type = b[j], pid = ((b[j + 1] & 0x1F) << 8) | b[j + 2], esLen = ((b[j + 3] & 0x0F) << 8) | b[j + 4];
    let hasAc3Desc = false;
    for (let d = j + 5; d + 2 <= Math.min(secEnd, j + 5 + esLen); d += 2 + b[d + 1]) if (b[d] === 0x6A) hasAc3Desc = true;
    const isVideo = type === 0x01 || type === 0x02 || type === 0x1B || type === 0x24 || type === 0x10 || type === 0xEA;
    if (isVideo && out.videoPid < 0) { out.videoPid = pid; out.videoType = type; }
    const ak: TsAudioKind | null = type === 0x03 || type === 0x04 ? 'mpa' : type === 0x81 || (type === 0x06 && hasAc3Desc) ? 'ac3' : type === 0x0F ? 'aac' : null;
    if (ak && out.audioPid < 0) { out.audioPid = pid; out.audioKind = ak; }
    j += 5 + esLen;
  }
  return out;
}
/** 頭の部分から MPEG-TS の映像と音を読む (PAT と PMT が頭の部分にあるときだけ)。TS でなければ null */
export function tsProbe(h: Uint8Array): TsStreams | null {
  const size = tsPacketSize(h);
  if (!size) return null;
  let pmt = -1;
  for (let i = size - 188; i + 188 <= h.length; i += size) {
    if (h[i] !== 0x47 || !(h[i + 1] & 0x40)) continue;
    const pid = ((h[i + 1] & 0x1F) << 8) | h[i + 2], k = tsPayload(h, i);
    if (k < 0) continue;
    if (pid === 0 && pmt < 0) pmt = tsPmtPid(h, k, i + 188);
    else if (pid === pmt && pmt > 0) { const st = tsPmtStreams(h, k, i + 188); if (st) return st; }
  }
  return null;
}
/** 映像の種類が MPEG-1 (0x01) か MPEG-2 (0x02) の MPEG-TS か (どちらも libmpeg2 で読める) */
export const tsIsMpegVideo = (st: TsStreams | null) => !!st && (st.videoType === 0x01 || st.videoType === 0x02);

/**
 * 【追加 0.3931】頭が切れたプログラムストリーム (コピーの途中で切れた・分割の 2 つ目など) の最初の包みの位置。頭から limit バイトの中に
 * MPEG-2 の包みの見出し (00 00 01 BA、続くバイトの上 2 ビットが 01) があり、その包みの後ろにもう 1 つ包みか PES が続くときだけ。無ければ -1
 */
export function mpegPsStart(h: Uint8Array, limit: number): number {
  const n = Math.min(h.length, limit);
  for (let i = 0; i + 24 < n; i++) {
    if (h[i] !== 0 || h[i + 1] !== 0 || h[i + 2] !== 1 || h[i + 3] !== 0xBA || (h[i + 4] >> 6) !== 1) continue;
    const j = i + 14 + (h[i + 13] & 7);
    if (j + 4 <= h.length && h[j] === 0 && h[j + 1] === 0 && h[j + 2] === 1 && h[j + 3] >= 0xBA) return i;
  }
  return -1;
}
