// =================================================================================================
// 【追加 0.1117】AVCHD の .mts・BDAV の .m2ts (入れ物は MPEG-TS) を、ブラウザーの video 要素で再生できる MP4 に詰め替える。
//
// Chrome・Edge の video 要素は MPEG-TS を開かない。中の映像 (ほとんどが H.264) はそのまま再生できるので、符号化はし直さずに
// 入れ物だけを MP4 に替える (mediabunny 1.66.5、MPL-2.0。https://github.com/Vanilagy/mediabunny)。
//   ・映像は写すだけ (H.264・H.265)。速く、画質も変わらない。
//   ・音は、このブラウザーが MP4 の中で再生できる形式なら写す。AVCHD の音のほとんどは AC-3 (Dolby Digital) で、Chrome は
//     再生できないので省き、無音で再生すると知らせる (AC-3 を読む部品は中身が LGPL の FFmpeg で約 6.6 MB のため入れない)。
//     LPCM などはブラウザーが符号化できれば (AAC・Opus) 直して入れる。
//   ・詰め替えた MP4 は Blob にする。書き出しは 16 MB ずつ Blob の部品にして、メモリに全部を持たないようにする
//     (Chrome は大きな Blob を必要に応じてディスクに置く)。MP4 の頭 (mdat の大きさ) だけが最後に書き直されるので、最初の部品は持っておく。
//   ・どこへも送らない (ファイルを読んで、手元で詰め替えるだけ)。
// =================================================================================================
import { BlobSource, Conversion, Input, MPEG_TS, Mp4OutputFormat, Output, StreamTarget } from 'mediabunny';
import type { StreamTargetChunk } from 'mediabunny';
import { FormatError } from '../../../common/errors';
import { TS_REMUX_BYTES } from '../../../common/limits';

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

/** video 要素が MP4 の中で再生できる音の形式か (AC-3・E-AC-3 は Chrome ではできない。Edge は環境による) */
function playableInMp4(codec: string | null) {
  const v = document.createElement('video');
  const q: Record<string, string> = { ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"', aac: 'audio/mp4; codecs="mp4a.40.2"', mp3: 'audio/mp4; codecs="mp4a.6b"', opus: 'audio/mp4; codecs="opus"', flac: 'audio/mp4; codecs="flac"' };
  return !!codec && !!q[codec] && v.canPlayType(q[codec]) !== '';
}

const CODEC_NAME: Record<string, string> = { ac3: 'AC-3 (Dolby Digital)', eac3: 'E-AC-3', dts: 'DTS', mp2: 'MPEG Audio', 'pcm-s16be': 'LPCM', 'pcm-s16': 'LPCM', 'pcm-s24be': 'LPCM' };

/**
 * MPEG-TS の動画を MP4 に詰め替える。progress は 0〜1。stale が true を返したら途中でやめる (AbortError)
 */
export async function remuxTs(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean } = {}): Promise<RemuxResult> {
  if (file.size > TS_REMUX_BYTES) throw new FormatError('動画が大きすぎるため、再生できる形に直せません (' + Math.round(TS_REMUX_BYTES / 2 ** 30) + ' GB まで)。');
  const input = new Input({ source: new BlobSource(file), formats: [MPEG_TS] });
  const sink = new BlobSink();
  const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: c => sink.write(c) }), { chunked: true });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const notes: string[] = [];
  const dropped: string[] = [];
  let conv: Conversion;
  try {
    conv = await Conversion.init({
      input, output, tracks: 'primary', showWarnings: false,
      video: { forceTranscode: false },
      audio: async track => {
        const c = track.codec;
        // MP4 に入れられても、video 要素で再生できない音は省く (入れると映像ごと再生できなくなることがある)
        if (c === 'ac3' || c === 'eac3') { if (!playableInMp4(c)) { dropped.push(CODEC_NAME[c]); return { discard: true }; } return {}; }
        if (c && /^(aac|mp3|opus|flac)$/.test(c)) return playableInMp4(c) ? {} : { codec: 'opus' as const };
        return {};   // 他は mediabunny に任せる (直せなければ省かれる)
      }
    });
  } catch (e) {
    throw new FormatError('MPEG-TS の動画として読めません (' + ((e as Error).message || e) + ')。');
  }
  if (!conv.utilizedTracks.some(t => t.isVideoTrack())) {
    const why = conv.discardedTracks.find(d => d.track.isVideoTrack());
    throw new FormatError(why ? 'この動画の映像 (' + (why.track.codec || '不明な形式') + ') は、このブラウザーでは再生できません。' : '映像が見つかりません。');
  }
  for (const d of conv.discardedTracks) {
    if (!d.track.isAudioTrack() || d.reason === 'discarded_by_user') continue;
    const nm = (d.track.codec && CODEC_NAME[d.track.codec]) || d.track.codec || '不明な形式';
    if (d.reason === 'max_track_count_reached' || d.reason === 'max_track_count_of_type_reached') continue;
    dropped.push(nm);
  }
  if (dropped.length) notes.push('音 (' + [...new Set(dropped)].join('・') + ') はこのブラウザーでは再生できないため、無音で再生します');
  if (!conv.isValid) throw new FormatError('この動画は再生できる形に直せません。');
  let stopped = false;
  conv.onProgress = f => {
    if (opts.stale && opts.stale() && !stopped) { stopped = true; void conv.cancel(); }
    if (opts.progress) opts.progress(f);
  };
  try {
    await conv.execute();
  } catch (e) {
    if (stopped) { const x = new Error('中止しました'); x.name = 'AbortError'; throw x; }
    throw new FormatError('再生できる形に直す途中で失敗しました (' + ((e as Error).message || e) + ')。');
  }
  return { blob: sink.blob('video/mp4'), notes };
}
