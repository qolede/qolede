// =================================================================================================
// 【追加 0.1117】AVCHD の .mts・BDAV の .m2ts (入れ物は MPEG-TS) を、ブラウザーの video 要素で再生できる MP4 に詰め替える。
//
// Chrome・Edge の video 要素は MPEG-TS を開かない。中の映像 (ほとんどが H.264) はそのまま再生できるので、符号化はし直さずに
// 入れ物だけを MP4 に替える (mediabunny 1.66.7、MPL-2.0。https://github.com/Vanilagy/mediabunny)。
//   ・映像は写すだけ (H.264・H.265)。速く、画質も変わらない。
//   ・音は、このブラウザーが MP4 の中で再生できる形式なら写す。AVCHD の音のほとんどは AC-3 (Dolby Digital) で、Chrome は
//     再生できない。【変更 0.1125】AC-3・E-AC-3 は、同梱の @mediabunny/ac3 (中は FFmpeg の AC-3 の部分、LGPL。gzip で約 0.3 MB) で
//     読んで、ブラウザーが符号化できる AAC (無ければ Opus) に直して入れる。部品はその動画を開いたときに初めて展開する。
//     部品を起こせなかったときだけ、0.1124 までと同じく省いて無音で再生すると知らせる。
//     LPCM などはブラウザーが符号化できれば (AAC・Opus) 直して入れる。
//   ・詰め替えた MP4 は Blob にする。書き出しは 16 MB ずつ Blob の部品にして、メモリに全部を持たないようにする
//     (Chrome は大きな Blob を必要に応じてディスクに置く)。MP4 の頭 (mdat の大きさ) だけが最後に書き直されるので、最初の部品は持っておく。
//   ・どこへも送らない (ファイルを読んで、手元で詰め替えるだけ)。
// =================================================================================================
import type { Conversion, StreamTargetChunk } from 'mediabunny';
import { mediabunny } from './mediabunny';   // 【変更 0.3362】使うときに読む (本体のスクリプトに束ねない)
import ac3Gz from '../../../vendor/ac3/ac3.mjs.gz.b64.txt?pack';
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { devLog } from '../../../common/ignore';
import { FormatError } from '../../../common/errors';
import { TS_REMUX_BYTES } from '../../../common/limits';
import { unpackGzipBase64 } from '../../../common/base64';   // 【追加 0.1241】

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

// 【追加 0.1125】AC-3・E-AC-3 の復号 (@mediabunny/ac3)。拡張は本体の mediabunny を globalThis.__qdMediabunny から受け取る (tools/ac3-pack.mjs)
let ac3Ready: Promise<boolean> | null = null;
function loadAc3(): Promise<boolean> {
  if (!ac3Ready) {
    ac3Ready = (async () => {
      const { Logging, CustomAudioDecoder, AudioSample, registerDecoder, CustomAudioEncoder, EncodedPacket, registerEncoder } = await mediabunny();
      (globalThis as any).__qdMediabunny = { Logging, CustomAudioDecoder, AudioSample, registerDecoder, CustomAudioEncoder, EncodedPacket, registerEncoder };
      const code = new TextDecoder().decode(await unpackGzipBase64(await ac3Gz()));   // 【変更 0.1562】common/base64 の 1 つを使う
      const m = await importBundled(bundledDataUrl(bundled(code)));
      (m.registerAc3Decoder as () => void)();
      return true;
    })().catch(e => { devLog('AC-3 の部品を起こせませんでした', e); ac3Ready = null; return false; });
  }
  return ac3Ready;
}
/** AC-3 を直して入れる先 (ブラウザーが MP4 の中で再生でき、符号化もできる形式) */
async function ac3Target(): Promise<'aac' | 'opus' | null> {
  const { canEncodeAudio } = await mediabunny();
  for (const c of ['aac', 'opus'] as const) if (playableInMp4(c) && await canEncodeAudio(c, { numberOfChannels: 2, sampleRate: 48000 })) return c;
  return null;
}

const CODEC_NAME: Record<string, string> = { ac3: 'AC-3 (Dolby Digital)', eac3: 'E-AC-3', dts: 'DTS', mp2: 'MPEG Audio', 'pcm-s16be': 'LPCM', 'pcm-s16': 'LPCM', 'pcm-s24be': 'LPCM' };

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
// MPEG-TS・MP4 を中身を作り直さずに MP4 へ詰め替える (再生できる方式のとき)
async function remuxVia(file: Blob, from: 'ts' | 'mp4', opts: { progress?: (f: number) => void; stale?: () => boolean }): Promise<RemuxResult> {
  const { BlobSource, Conversion, Input, MP4, MPEG_TS, Mp4OutputFormat, Output, StreamTarget } = await mediabunny();
  const input = new Input({ source: new BlobSource(file), formats: [from === 'ts' ? MPEG_TS : MP4] });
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
        if (c === 'ac3' || c === 'eac3') {
          if (playableInMp4(c)) return {};
          // 【変更 0.1125】同梱の部品で読んで、AAC (無ければ Opus) に直す。できなければ今までどおり省いて無音
          const to = await loadAc3() ? await ac3Target() : null;
          if (to) { notes.push('音 (' + CODEC_NAME[c] + ') は ' + (to === 'aac' ? 'AAC' : 'Opus') + ' に直して再生します'); return { codec: to, sampleRate: 48000, numberOfChannels: 2 }; }   // 5.1ch は 2ch にまとめる (ブラウザーの符号化は 2ch まで)
          dropped.push(CODEC_NAME[c]); return { discard: true };
        }
        if (c && /^(aac|mp3|opus|flac)$/.test(c)) return playableInMp4(c) ? {} : { codec: 'opus' as const };
        return {};   // 他は mediabunny に任せる (直せなければ省かれる)
      }
    });
  } catch (e) {
    throw new FormatError((from === 'ts' ? 'MPEG-TS の動画として読めません' : '作り直した動画を読めません') + ' (' + ((e as Error).message || e) + ')。', { cause: e });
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
    throw new FormatError('再生できる形に直す途中で失敗しました (' + ((e as Error).message || e) + ')。', { cause: e });
  }
  return { blob: sink.blob('video/mp4'), notes };
}
