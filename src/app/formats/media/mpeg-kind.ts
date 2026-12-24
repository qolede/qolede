// 【追加 0.1713】MPEG のプログラムストリームと、中の映像が MPEG-1 か MPEG-2 かの見分け (formats/media/mpeg1 と delivery/format-id が使う)
// 【変更 0.9751】バイトを読む見分け (映像の種類・TS の区切りの長さ・番組の表・頭が切れたプログラムストリームの包みの位置) は rust/kernels の
// demux.rs に移した (0.9741 までの TypeScript を写したもの。前の版は tests/unit/ref/mpeg-kind-ts.ts、同じ結果かは wasm-kernels-9751-mpeg-kind が比べる)。
// ここは部品を呼んで JS の値にするだけ
import { takeF64, withKernels } from '../../../common/kernels';

/** 頭が MPEG プログラムストリームの包み (00 00 01 BA) か */
export const isMpegPs = (h: Uint8Array) => h.length >= 4 && h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xBA;

/**
 * 頭の部分 (MPEG1_PROBE_BYTES) から映像の種類を見分ける。系列の見出し (00 00 01 B3) の後ろ、次の開始符号が系列の拡張
 * (00 00 01 B5 で、続く 4 ビットが 1) なら MPEG-2、そうでなければ MPEG-1。見出しが見つからない・頭が見出しの途中で切れていれば null。
 * 【変更 0.9751】見分けるのは rust/kernels の mpeg_video_kind
 */
export function mpegVideoKind(h: Uint8Array): 'mpeg1' | 'mpeg2' | null {
  const r = withKernels((k, put) => { const d = put(h); return k.mpeg_video_kind(d.ptr, d.len); });
  return r === 2 ? 'mpeg2' : r === 1 ? 'mpeg1' : null;
}

// 【追加 0.3931】MPEG-TS (188 バイトの区切り、BDAV の .m2ts は頭に 4 バイトの時刻を足した 192 バイト) の見分けと、番組の表 (PAT・PMT) の読み。
// HDV のビデオカメラ・テレビの録画 (.m2ts・.mts) には映像が MPEG-2 のものがあり、0.3930 までの mediabunny (formats/media/ts-remux) は MPEG-2 の映像を
// 読まず「映像はなし」と出していた。MPEG-2 なら formats/media/mpeg2 で作り直す
/** MPEG-TS の区切りの長さ (188 か 192)。頭から 3 つ続けて同期のバイト 0x47 が並ばなければ 0。【変更 0.9751】rust/kernels の ts_packet_size */
export function tsPacketSize(h: Uint8Array): 188 | 192 | 0 {
  return withKernels((k, put) => { const d = put(h); return k.ts_packet_size(d.ptr, d.len); }) as 188 | 192 | 0;
}
export type TsAudioKind = 'mpa' | 'ac3' | 'aac';   // TS の音の種類
export interface TsStreams { videoPid: number; videoType: number; audioPid: number; audioKind: TsAudioKind | null }   // TS の中の映像と音の番号と種類
/** 音の種類の番号 (rust/kernels の demux.rs と同じ) */
const TS_AUDIO: Record<number, TsAudioKind> = { 1: 'mpa', 2: 'ac3', 4: 'aac' };
/**
 * 頭の部分から MPEG-TS の映像と音を読む (PAT と PMT が頭の部分にあるときだけ)。TS でなければ null。
 * 映像は最初の MPEG-1・MPEG-2・H.264 など、音は最初の MPEG Audio・AC-3・AAC (ADTS。日本のデジタル放送)。【変更 0.9751】rust/kernels の ts_probe
 */
export function tsProbe(h: Uint8Array): TsStreams | null {
  const v = withKernels((k, put) => { const d = put(h); return k.ts_probe(d.ptr, d.len) ? takeF64(k) : null; });
  return v ? { videoPid: v[0], videoType: v[1], audioPid: v[2], audioKind: TS_AUDIO[v[3]] ?? null } : null;
}
/** 映像の種類が MPEG-1 (0x01) か MPEG-2 (0x02) の MPEG-TS か (どちらも libmpeg2 で読める) */
export const tsIsMpegVideo = (st: TsStreams | null) => !!st && (st.videoType === 0x01 || st.videoType === 0x02);

/**
 * 【追加 0.3931】頭が切れたプログラムストリーム (コピーの途中で切れた・分割の 2 つ目など) の最初の包みの位置。頭から limit バイトの中に
 * MPEG-2 の包みの見出し (00 00 01 BA、続くバイトの上 2 ビットが 01) があり、その包みの後ろにもう 1 つ包みか PES が続くときだけ。無ければ -1。
 * 【変更 0.9751】rust/kernels の mpeg_ps_start
 */
export function mpegPsStart(h: Uint8Array, limit: number): number {
  return withKernels((k, put) => { const d = put(h); return k.mpeg_ps_start(d.ptr, d.len, limit); });
}
