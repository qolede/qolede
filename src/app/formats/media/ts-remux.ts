// =================================================================================================
// 【追加 0.1117】AVCHD の .mts・BDAV の .m2ts (入れ物は MPEG-TS) を、ブラウザーの video 要素で再生できる MP4 に詰め替える。
//
// Chrome・Edge の video 要素は MPEG-TS を開かない。中の映像 (ほとんどが H.264) はそのまま再生できるので、符号化はし直さずに
// 入れ物だけを MP4 に替える。【変更 0.11001】詰め替えは FFmpeg 9.1 の一部 (LGPL-2.1 以降、rust/ffmpeg) を WebAssembly にした部品で、
// Worker の中で行う (formats/media/ffmpeg.ts)。0.11000 までは mediabunny 1.66.8 (MPL-2.0) と @mediabunny/ac3 だった。
//   ・映像は写すだけ (H.264・H.265)。速く、画質も変わらない。
//   ・音は、このブラウザーが MP4 の中で再生できる形式なら写す。AVCHD の音のほとんどは AC-3 (Dolby Digital) で、Chrome は
//     再生できない。AC-3・E-AC-3 (と再生できない AAC・BD の LPCM) は、部品の FFmpeg で読んで、ブラウザーの AudioEncoder で
//     AAC (無ければ Opus) に直して入れる。ブラウザーが符号化できないときだけ、省いて無音で再生すると知らせる。
//   ・詰め替えた MP4 は Blob にする。書き出しは 16 MB ずつ Blob の部品にして、メモリに全部を持たないようにする
//     (Chrome は大きな Blob を必要に応じてディスクに置く)。MP4 の頭 (mdat の大きさ) だけが最後に書き直されるので、最初の部品は持っておく。
//   ・どこへも送らない (ファイルを読んで、手元で詰め替えるだけ)。
// =================================================================================================
import type { StreamTargetChunk } from 'mediabunny';
import { TS_REMUX_BYTES } from '../../../common/limits';
import { FormatError } from '../../../common/errors';
import { ffmpegRemux } from './ffmpeg';   // 【追加 0.11001】

export interface RemuxResult { blob: Blob; notes: string[] }

/** 詰め替える拡張子 (MPEG-TS の動画) */
export const TS_VIDEO_EXT = /^(mts|m2ts)$/i;

/** 位置つきの書き出しを受けて Blob にまとめる。最初の部品だけはメモリに持ち、後からの書き直し (頭の大きさの欄) を受ける */
export class BlobSink {
  head: Uint8Array | null = null;
  parts: Blob[] = [];
  end = 0;
  write(c: StreamTargetChunk) {
    const d = c.data, p = c.position;
    if (p === this.end) {
      if (!this.head) this.head = d.slice();
      else this.parts.push(new Blob([d]));
      this.end += d.length;
      return;
    }
    if (this.head && p >= 0 && p + d.length <= this.head.length) { this.head.set(d, p); return; }
    throw new Error('MP4 の書き出しの位置が想定と違います (' + p + ')');
  }
  blob(type: string) { return new Blob(this.head ? [this.head as BlobPart, ...this.parts] : this.parts, { type }); }
}

/**
 * MPEG-TS の動画を MP4 に詰め替える。progress は 0〜1。stale が true を返したら途中でやめる (AbortError)
 */
export async function remuxTs(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<RemuxResult> {
  if (file.size > TS_REMUX_BYTES) throw new FormatError('動画が大きすぎるため、再生できる形に直せません (' + Math.round(TS_REMUX_BYTES / 2 ** 30) + ' GB まで)。');
  return remuxVia(file, 'ts', opts);
}
/**
 * 【追加 0.3461】映像は再生できる形で、音だけが AC-3 の MP4 (formats/media/mpeg2 が DVD の形の .mpg・.vob から作る途中のもの) の音を、
 * MPEG-TS と同じく AAC (無ければ Opus) に直す。このブラウザーが MP4 の中の AC-3 を再生できるなら、そのまま写す
 */
export function fixAc3Mp4(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<RemuxResult> {
  return remuxVia(file, 'mp4', opts);
}
// MPEG-TS・MP4 を中身を作り直さずに MP4 へ詰め替える (再生できる方式のとき)。【変更 0.11001】FFmpeg の部品で (formats/media/ffmpeg)
function remuxVia(file: Blob, from: 'ts' | 'mp4', opts: { progress?: (f: number) => void; stale?: () => boolean }): Promise<RemuxResult> {
  return ffmpegRemux(file, from, opts);
}
