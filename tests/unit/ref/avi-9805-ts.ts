// 【追加 0.9806】0.9805 までの src/app/formats/media/avi.ts をそのまま凍結した (rust/kernels の avi.rs の avi_riff・jpeg_dht・avi_pcm・pcm_downmix・mp4_box・mp4_stsd と比べる答え)。
// import の位置を直し、試験から呼ぶために audioToS16・downmix に export を付けただけ。直さない。
// =================================================================================================
// 【追加 0.1121】AVI の読み取りと、古いデジカメの AVI (Motion JPEG) を再生できる MP4 に作り直すこと
//
// 2000 年代のデジカメの動画の多くは AVI に Motion JPEG (1 コマずつの JPEG) と PCM・IMA ADPCM の音を入れたもので、
// Chrome・Edge の video 要素は AVI を開かない。中の JPEG はブラウザーが読めるので、1 コマずつ画像にしてから、
// ブラウザーの符号化 (WebCodecs) で H.264 (無ければ VP9・VP8) に直し、mediabunny (0.1117 から同梱、MPL-2.0) で MP4 にまとめる。
//   ・コマは File から 1 つずつ読む (全体をメモリに持たない)。書き出しは ts-remux の BlobSink で 16 MB ずつ Blob の部品にする。
//   ・ハフマン表を省いた Motion JPEG (AVI1 の形) は、標準の表 (JPEG の付録 K.3) を足してから読む。
//   ・大きさ 0 のコマは「前のコマのまま」(撮影側の落としたコマ)。
//   ・音: PCM (8・16 ビット) と IMA ADPCM を読み、AAC か Opus (48 kHz に変えて) にする。ほかの音は省いて知らせる。
//   ・どこへも送らない (ファイルを読んで、手元で作り直すだけ)。
// 再生できない動画 (AVI の DivX・Xvid、WMV など) は、中の方式の名前を案内に出す (codecHint)。
// =================================================================================================
import type { AudioSampleSource, StreamTargetChunk } from 'mediabunny';
import { mediabunny } from '../../../src/app/formats/media/mediabunny';   // 【変更 0.3362】使うときに読む (本体のスクリプトに束ねない)
import { FormatError } from '../../../src/common/errors';
import { devLog } from '../../../src/common/ignore';
import { AVI_FRAMES, AVI_HEADER_BYTES, TS_REMUX_BYTES } from '../../../src/common/limits';
import { BlobSink } from '../../../src/app/formats/media/ts-remux';
import type { RemuxResult } from '../../../src/app/formats/media/ts-remux';
import { adpcmBlocks, WAVE_IMA_ADPCM } from '../../../src/app/formats/media/wav-adpcm';   // 【変更 0.6343】imaBlock から
import { takeF64, takeResult, withKernels } from '../../../src/common/kernels';   // 【追加 0.9381】

const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
async function readAt(f: Blob, off: number, len: number) { return new Uint8Array(await f.slice(off, off + len).arrayBuffer()); }

export interface AviStream {
  type: string;            // vids・auds
  handler: string;         // strh の fccHandler
  compression: string;     // 映像: strf の biCompression (4 文字)。音: 形式の番号 (16 進)
  scale: number; rate: number;
  width?: number; height?: number;
  formatTag?: number; channels?: number; sampleRate?: number; bits?: number; blockAlign?: number; samplesPerBlock?: number;
}
export interface AviChunk { off: number; size: number }   // 中身の位置 (チャンクの頭の 8 バイトの後) と大きさ
export interface AviInfo { streams: AviStream[]; movi: { start: number; end: number }[]; idx1: { off: number; size: number } | null; }

/** RIFF の AVI の見出し (hdrl) と、movi・idx1 の位置を読む */
export async function parseAvi(f: Blob): Promise<AviInfo> {
  const head = await readAt(f, 0, 12);
  if (head.length < 12 || fourcc(head, 0) !== 'RIFF' || fourcc(head, 8) !== 'AVI ') throw new FormatError('AVI ではありません。');
  const info: AviInfo = { streams: [], movi: [], idx1: null };
  // RIFF の並び (AVI 2.0 は RIFF AVIX が続く)
  let riff = 0;
  for (let n = 0; riff + 12 <= f.size && n < 64; n++) {
    const h = await readAt(f, riff, 12);
    if (fourcc(h, 0) !== 'RIFF') break;
    const riffEnd = Math.min(f.size, riff + 8 + u32(h, 4));
    let p = riff + 12;
    for (let k = 0; p + 8 <= riffEnd && k < 4096; k++) {
      const c = await readAt(f, p, 12);
      const id = fourcc(c, 0), size = u32(c, 4);
      if (id === 'LIST' && fourcc(c, 8) === 'hdrl' && !info.streams.length) {
        if (size > AVI_HEADER_BYTES) throw new FormatError('AVI の見出しが大きすぎます。');
        readHdrl(await readAt(f, p + 12, size - 4), info);
      } else if (id === 'LIST' && fourcc(c, 8) === 'movi') info.movi.push({ start: p + 12, end: Math.min(riffEnd, p + 8 + size) });
      else if (id === 'idx1' && !info.idx1) info.idx1 = { off: p + 8, size: Math.min(size, riffEnd - p - 8) };
      p += 8 + size + (size & 1);
    }
    riff = riffEnd + ((riffEnd - riff) & 1);
  }
  if (!info.streams.length) throw new FormatError('AVI の見出し (hdrl) がありません。');
  return info;
}
/** 4 文字 (u32 のリトルエンディアン) を文字に */
const fourccOf = (v: number) => String.fromCharCode(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24);
/**
 * AVI の見出し (hdrl) を読み、映像・音声の流れの方式 (fourcc) と大きさを取る。
 * 【変更 0.9381】strl・strh・strf をたどるのは rust/kernels の avi_hdrl (0.9380 までの TypeScript を写したもの。前の版は tests/unit/ref/avi-ts.ts)。
 * 部品は流れ 1 つに 16 個の数を返し、ここで AviStream にする
 */
function readHdrl(b: Uint8Array, info: AviInfo) {
  const v = withKernels((k, put) => { const d = put(b); k.avi_hdrl(d.ptr, d.len); return takeF64(k); });
  for (let i = 0; i + 16 <= v.length; i += 16) {
    const st: AviStream = { type: fourccOf(v[i]), handler: fourccOf(v[i + 1]).replaceAll('\0', ''), compression: '', scale: v[i + 2], rate: v[i + 3] };
    if (v[i + 4]) { st.width = v[i + 5]; st.height = v[i + 6]; }
    if (v[i + 8]) {
      st.formatTag = v[i + 9]; st.channels = v[i + 10]; st.sampleRate = v[i + 11]; st.blockAlign = v[i + 12]; st.bits = v[i + 13];
      if (v[i + 14] >= 0) st.samplesPerBlock = v[i + 14];
    }
    // compression は最後に読んだ strf のもの (映像なら biCompression、音なら形式の番号)
    if (v[i + 15] === 1) st.compression = v[i + 7] === 0 ? 'DIB' : fourccOf(v[i + 7]).replaceAll('\0', '');
    else if (v[i + 15] === 2) st.compression = '0x' + (st.formatTag as number).toString(16).padStart(4, '0');
    info.streams.push(st);
  }
}

const MOVI_WINDOW = 1 << 16;   // 【追加 0.9381】movi をたどるときに一度に読む大きさ (0.9380 までは 12 バイトずつ読んだ)
/**
 * ストリームの番号 n のチャンク (00dc・01wb など) の位置を並べる。idx1 があれば使い、無ければ movi をたどる。
 * 【変更 0.9381】idx1 の項目をなめるのと movi の LIST をたどるのは rust/kernels の avi_idx1・avi_movi (0.9380 までの TypeScript を写したもの)。
 * movi は 64 KB の窓で読み、窓の中のチャンクの見出しは続けて読む (0.9380 までは見出し 1 つごとに 12 バイトを読んだ)
 */
export async function aviChunks(f: Blob, info: AviInfo, n: number): Promise<AviChunk[]> {
  const out: AviChunk[] = [];
  const tooMany = () => new FormatError('AVI のコマが多すぎます。');
  const take = (v: Float64Array) => { for (let i = 0; i + 2 <= v.length; i += 2) out.push({ off: v[i], size: v[i + 1] }); };
  // idx1 は最初の RIFF の分だけ。AVI 2.0 の続き (AVIX) と、idx1 の無いものは movi をたどる
  let scanFrom = 0;
  if (info.idx1 && info.movi.length) {
    const ix = await readAt(f, info.idx1.off, Math.min(info.idx1.size, AVI_FRAMES * 32));
    if (ix.length >= 16) {
      // 位置が movi からの相対か、ファイルの頭からかを、最初の項目で確かめる
      const moviPos = info.movi[0].start - 4;   // 'movi' の 4 文字の位置
      const rel = await readAt(f, moviPos + u32(ix, 8), 4);
      const base = rel.length === 4 && fourcc(rel, 0) === fourcc(ix, 0) ? moviPos : 0;
      const r = withKernels((k, put) => { const d = put(ix); const st = k.avi_idx1(d.ptr, d.len, n, base, 0, AVI_FRAMES); return { st, v: takeF64(k) }; });
      if (r.st === 2) throw tooMany();
      take(r.v);
    }
    if (out.length) scanFrom = 1;
  }
  for (const mv of info.movi.slice(scanFrom)) {
    let stack: Float64Array = new Float64Array([mv.start, mv.end]);
    while (stack.length) {
      // 積みの先頭 (たどっている所) から窓を読み、部品に窓の中を読めるだけ読ませる
      const at = stack[stack.length - 2];
      const win = await readAt(f, at, MOVI_WINDOW);
      const eof = at + win.length >= f.size ? 1 : 0;
      const r = withKernels((k, put) => {
        const d = put(win), s = put(new Uint8Array(stack.buffer, stack.byteOffset, stack.byteLength));
        const st = k.avi_movi(d.ptr, d.len, at, eof, s.ptr, stack.length / 2, n, out.length, AVI_FRAMES);
        const rest = takeResult(k);
        return { st, v: takeF64(k), rest: new Float64Array(rest.buffer, 0, rest.length >> 3) };
      });
      take(r.v);
      if (r.st === 2) throw tooMany();
      stack = r.rest;
    }
  }
  return out;
}

// ---- 名前 ----
const VIDEO_NAMES: [RegExp, string][] = [
  [/^(MJPG|AVRN|LJPG|JPEG|DMB1|MJPA|MJPB)$/i, 'Motion JPEG'],
  [/^(XVID|DIVX|DX50|FMP4|MP4V|3IV2|DIV3|DIV4)$/i, 'MPEG-4 Part 2 (DivX・Xvid)'],
  [/^(MP42|MP43|MPG4)$/i, 'Microsoft MPEG-4'],
  [/^(H264|X264|AVC1|DAVC)$/i, 'H.264'],
  [/^(HEVC|H265|X265|HVC1)$/i, 'H.265 (HEVC)'],
  [/^(WMV1|WMV2|WMV3|WVC1)$/i, 'Windows Media Video'],
  [/^(CVID)$/i, 'Cinepak'], [/^(IV3[12]|IV4[01]|IV50)$/i, 'Indeo'], [/^(DVSD|DV25|DV50|CDVC)$/i, 'DV'],
  [/^(MPG1|MPG2|MPEG)$/i, 'MPEG-1・MPEG-2'], [/^DIB$/, '非圧縮'], [/^(MSVC|CRAM)$/i, 'Microsoft Video 1'],
];
export function aviVideoName(st: AviStream) {
  for (const k of [st.compression, st.handler]) for (const [re, n] of VIDEO_NAMES) if (re.test(k)) return n;
  return st.compression || st.handler || '不明';
}
// isMjpeg は映像が Motion JPEG か。aviAudioName は音の形式の名前 (知らない形式は番号)
export const isMjpeg = (st: AviStream) => aviVideoName(st) === 'Motion JPEG';
const AUDIO_NAMES: Record<number, string> = { 1: 'PCM', 2: 'MS ADPCM', 3: 'PCM (浮動小数)', 6: 'A-law', 7: 'μ-law', 0x11: 'IMA ADPCM', 0x55: 'MP3', 0x50: 'MPEG Audio', 0xff: 'AAC', 0x2000: 'AC-3', 0x161: 'WMA' };
export const aviAudioName = (st: AviStream) => AUDIO_NAMES[st.formatTag || 0] || ('形式 ' + st.compression);

/** 再生できない動画の中の方式の名前 (案内に出す)。分からなければ null */
export async function codecHint(f: Blob): Promise<string | null> {
  const h = await readAt(f, 0, 16);
  if (h.length >= 12 && fourcc(h, 0) === 'RIFF' && fourcc(h, 8) === 'AVI ') {
    const info = await parseAvi(f);
    const v = info.streams.find(s => s.type === 'vids'), a = info.streams.find(s => s.type === 'auds');
    return '入れ物は AVI、映像は ' + (v ? aviVideoName(v) : 'なし') + (a ? '、音は ' + aviAudioName(a) : '');
  }
  if (h.length >= 4 && h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xBA) return '入れ物は MPEG プログラムストリーム (映像は MPEG-1 か MPEG-2)';
  if (h.length >= 8 && h[0] === 0x30 && h[1] === 0x26 && h[2] === 0xB2 && h[3] === 0x75 && h[4] === 0x8E && h[5] === 0x66 && h[6] === 0xCF && h[7] === 0x11) return '入れ物は ASF (Windows Media。映像は WMV のことが多い)';
  // 【追加 0.3112】MP4・3GP は、見出し (moov) の標本の記述 (stsd) の 4 文字を自前で読む。mediabunny は H.263・AMR を知らず「映像は 不明」と出していた
  let mp4: { brand: string; codes: string[] } | null = null;
  try { mp4 = await mp4SampleCodes(f); } catch (e) { devLog('MP4 の標本の記述', e); }
  const own = (kind: 'v' | 'a') => {
    for (const c of mp4 ? mp4.codes : []) { const n = MP4_CODES[c]; if (n && n[0] === kind) return n[1]; }
    return null;
  };
  const box = mp4 && /^3g/.test(mp4.brand) ? '3GP (携帯電話の動画)' : null;
  try {
    const mb = await mediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(f), formats: mb.ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack(), a = await input.getPrimaryAudioTrack();
    const fmt = box || (await input.getFormat()).name;
    // mp4a.40.* (MPEG-4 の音) は AAC と呼ぶ
    const known = (s: string | null) => s && /^mp4a\.40\./.test(s) ? 'AAC' : s;
    const vn = v ? known(await v.getCodecParameterString()) || v.codec || own('v') || '不明' : own('v') || 'なし';
    const an = a ? known(await a.getCodecParameterString()) || a.codec || own('a') || '不明' : own('a');
    return '入れ物は ' + fmt + '、映像は ' + vn + (an ? '、音は ' + an : '');
  } catch (e) {
    devLog('動画の方式の名前 (mediabunny)', e);
    if (mp4 && (own('v') || own('a'))) return '入れ物は ' + (box || 'MP4') + '、映像は ' + (own('v') || '不明') + (own('a') ? '、音は ' + own('a') : '');
    return null;
  }
}

/** MP4・3GP の標本の記述 (stsd) の 4 文字の名前と、ファイルの種類 (ftyp の brand)。H.263・AMR など mediabunny が知らない方式の名前を出すのに使う */
const MP4_CODES: Record<string, ['v' | 'a', string]> = {
  s263: ['v', 'H.263'], h263: ['v', 'H.263'], H263: ['v', 'H.263'], mp4v: ['v', 'MPEG-4 Part 2'], avc1: ['v', 'H.264'], avc3: ['v', 'H.264'],
  hvc1: ['v', 'H.265 (HEVC)'], hev1: ['v', 'H.265 (HEVC)'], jpeg: ['v', 'Motion JPEG'], mjpa: ['v', 'Motion JPEG'], av01: ['v', 'AV1'], vp09: ['v', 'VP9'],
  samr: ['a', 'AMR'], sawb: ['a', 'AMR-WB'], sevc: ['a', 'EVRC'], sqcp: ['a', 'QCELP'], mp4a: ['a', 'AAC'], 'ac-3': ['a', 'AC-3'],
};
// MP4・MOV の ftyp の銘柄と、moov の中の映像・音声の方式の名前を読む (再生できないときの説明に使う)
export async function mp4SampleCodes(f: Blob): Promise<{ brand: string; codes: string[] } | null> {
  let brand = '', moov: Uint8Array | null = null;
  // 一番上の箱をたどって ftyp と moov を探す (moov は終わりにあることがある)
  for (let p = 0, n = 0; p + 8 <= f.size && n < 64; n++) {
    const h = await readAt(f, p, 16);
    let size = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0, hl = 8;
    const t = fourcc(h, 4);
    if (size === 1 && h.length >= 16) { size = ((h[8] << 24) | (h[9] << 16) | (h[10] << 8) | h[11]) * 2 ** 32 + (((h[12] << 24) | (h[13] << 16) | (h[14] << 8) | h[15]) >>> 0); hl = 16; }
    else if (size === 0) size = f.size - p;
    if (size < hl) return null;
    if (t === 'ftyp') brand = fourcc(h, 8);
    else if (t === 'moov') { if (size > 64 * 2 ** 20) return null; moov = await readAt(f, p + hl, size - hl); break; }
    p += size;
  }
  if (!moov) return null;
  const codes: string[] = [];
  for (let i = 0; i + 20 <= moov.length; i++) {
    if (moov[i] === 0x73 && moov[i + 1] === 0x74 && moov[i + 2] === 0x73 && moov[i + 3] === 0x64) codes.push(fourcc(moov, i + 16).replace(/[^\x21-\x7e]/g, '_'));   // 'stsd' の最初の記述
  }
  return { brand, codes };
}

// ---- Motion JPEG のハフマン表 (JPEG の付録 K.3 の標準の表) ----
const STD_DHT = (() => {
  // JPEG の DHT の 1 つの表 (種類・長さごとの数 16 個・値) を並べる
  const t = (cls: number, bits: number[], vals: number[]) => [cls, ...bits, ...vals];
  const dcL = t(0x00, [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const dcC = t(0x01, [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const acL = t(0x10, [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
    0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
    0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa]);
  const acC = t(0x11, [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
    0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
    0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
    0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa]);
  const body = [...dcL, ...acL, ...dcC, ...acC];
  return new Uint8Array([0xFF, 0xC4, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]);
})();
export const STD_DHT_FOR_TEST = STD_DHT;
/** ハフマン表 (DHT) の無い JPEG に標準の表を足す。表があればそのまま返す */
export function withHuffman(j: Uint8Array): Uint8Array {
  if (j.length < 4 || j[0] !== 0xFF || j[1] !== 0xD8) return j;
  let p = 2;
  while (p + 4 <= j.length && j[p] === 0xFF) {
    const m = j[p + 1];
    if (m === 0xFF) { p++; continue; }   // 【追加 0.3541】埋め草の FF (0.418 のレビューの U8)
    if (m === 0xC4) return j;
    if (m === 0xDA) {
      const out = new Uint8Array(j.length + STD_DHT.length);
      out.set(j.subarray(0, p)); out.set(STD_DHT, p); out.set(j.subarray(p), p + STD_DHT.length);
      return out;
    }
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { p += 2; continue; }
    p += 2 + ((j[p + 2] << 8) | j[p + 3]);
  }
  return j;
}

// ---- 音 ----
// 【移動 0.3111】IMA ADPCM の 1 塊 (imaBlock) は WAV と共通にし、formats/media/wav-adpcm に移した
/** 音のチャンクを 16 ビットの標本に。読めない形式は null */
export function audioToS16(st: AviStream, d: Uint8Array): Int16Array | null {
  const ch = st.channels || 1;
  if (st.formatTag === 1 && st.bits === 16) return new Int16Array(d.buffer.slice(d.byteOffset, d.byteOffset + (d.length & ~1)));
  if (st.formatTag === 1 && st.bits === 8) { const o = new Int16Array(d.length); for (let i = 0; i < d.length; i++) o[i] = (d[i] - 128) << 8; return o; }
  if (st.formatTag === 0x11 && st.bits === 4 && st.blockAlign) {
    const spb = st.samplesPerBlock || ((st.blockAlign - 4 * ch) * 8) / (4 * ch) + 1;
    // 【変更 0.6343】塊を 1 つずつ渡さず、チャンクの塊の並びを 1 度に WebAssembly に渡す (4 × ch バイトに満たない終わりの塊は、前と同じく何も出さない)
    return adpcmBlocks(d, st.blockAlign, WAVE_IMA_ADPCM, ch, spb);
  }
  return null;
}

/** Motion JPEG の AVI を MP4 に作り直す。progress は 0〜1。stale が true を返したら途中でやめる (AbortError) */
export async function transcodeMjpegAvi(file: Blob, opts: { progress?: (f: number) => void; stale?: () => boolean; info?: AviInfo } = {}): Promise<RemuxResult> {
  if (file.size > TS_REMUX_BYTES) throw new FormatError('動画が大きすぎるため、再生できる形に直せません (' + Math.round(TS_REMUX_BYTES / 2 ** 30) + ' GB まで)。');
  const info = opts.info || await parseAvi(file);
  const vi = info.streams.findIndex(s => s.type === 'vids');
  const v = info.streams[vi];
  if (!v || !isMjpeg(v)) throw new FormatError('Motion JPEG の AVI ではありません。');
  const frames = await aviChunks(file, info, vi);
  if (!frames.some(f => f.size)) throw new FormatError('AVI にコマがありません。');
  const fps = v.rate / v.scale;
  if (!(fps > 0 && fps < 1000)) throw new FormatError('AVI のコマの速さが読めません。');
  const notes: string[] = [];
  const w = v.width || 0, h = v.height || 0;
  const evenW = w + (w & 1), evenH = h + (h & 1);
  const { AudioSample, AudioSampleSource, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource, QUALITY_HIGH, QUALITY_VERY_HIGH,
    getFirstEncodableAudioCodec, getFirstEncodableVideoCodec } = await mediabunny();
  const vcodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: evenW, height: evenH });
  if (!vcodec) throw new FormatError('このブラウザーでは動画を符号化できないため、再生できる形に直せません。');
  const sink = new BlobSink();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(new WritableStream<StreamTargetChunk>({ write: c => sink.write(c) }), { chunked: true }) });
  // 元が 1 コマずつの JPEG で細かいので、画質は「とても高い」にする (「高い」は始めのコマが粗くなった)
  const vsrc = new VideoSampleSource({ codec: vcodec, quality: QUALITY_VERY_HIGH, sizeChangeBehavior: 'contain' });
  output.addVideoTrack(vsrc, { frameRate: fps });
  // 音
  const ai = info.streams.findIndex(s => s.type === 'auds');
  const a = info.streams[ai];
  let asrc: AudioSampleSource | null = null;
  let aChunks: AviChunk[] = [];
  if (a) {
    const ok = (a.formatTag === 1 && (a.bits === 8 || a.bits === 16)) || (a.formatTag === 0x11 && a.bits === 4);
    const acodec = ok ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: Math.min(2, a.channels || 1), sampleRate: 48000 }) : null;
    if (ok && acodec && a.sampleRate) {
      asrc = new AudioSampleSource({ codec: acodec, quality: QUALITY_HIGH, transform: { sampleRate: 48000, numberOfChannels: Math.min(2, a.channels || 1) } });
      output.addAudioTrack(asrc);
      aChunks = await aviChunks(file, info, ai);
    } else notes.push('音 (' + aviAudioName(a) + ') は、このブラウザーで直せないため省き、無音で再生します。');
  }
  // 中止のときに投げる例外 (名前を AbortError に)
  const abort = () => { const e = new Error('中止しました'); e.name = 'AbortError'; return e; };
  await output.start();
  try {
    // 音を先に (短い)。1 秒ほどずつまとめて渡す
    if (asrc && a) {
      let t = 0, buf: Int16Array[] = [], n = 0;
      const ch = a.channels || 1, sr = a.sampleRate!;
      const flush = async () => {
        if (!n) return;
        const all = new Int16Array(n); let k = 0; for (const x of buf) { all.set(x, k); k += x.length; }
        const frames2 = Math.floor(all.length / ch);
        const data = ch > 2 ? downmix(all, ch) : all.subarray(0, frames2 * ch);
        await asrc!.add(new AudioSample({ data, format: 's16', numberOfChannels: Math.min(2, ch), sampleRate: sr, timestamp: t }));
        t += frames2 / sr; buf = []; n = 0;
      };
      for (const c of aChunks) {
        if (opts.stale && opts.stale()) throw abort();
        const s = audioToS16(a, await readAt(file, c.off, c.size));
        if (s?.length) { buf.push(s); n += s.length; }
        if (n >= sr * ch) await flush();
      }
      await flush();
      asrc.close();
    }
    let last: ImageBitmap | null = null, bad = 0;
    for (let i = 0; i < frames.length; i++) {
      if (opts.stale && opts.stale()) throw abort();
      const fr = frames[i];
      if (fr.size) {
        try {
          const j = withHuffman(await readAt(file, fr.off, fr.size));
          const bm = await createImageBitmap(new Blob([j as BlobPart], { type: 'image/jpeg' }));
          if (last) last.close();
          last = bm;
        } catch (e) { devLog('AVI のコマ ' + i, e); bad++; }
      }
      if (last) {
        const s = new VideoSample(last, { timestamp: i / fps, duration: 1 / fps });
        await vsrc.add(s);
        s.close();
      }
      if (opts.progress && (i & 15) === 0) opts.progress(i / frames.length);
    }
    if (last) last.close();
    if (bad) notes.push('読めないコマが ' + bad + ' 枚あり、前のコマのままにしました。');
    vsrc.close();
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(e2 => devLog('作り直しの取り消し', e2));
    throw e;
  }
  if (opts.progress) opts.progress(1);
  return { blob: sink.blob('video/mp4'), notes };
}
export function downmix(s: Int16Array, ch: number) {
  const n = Math.floor(s.length / ch), o = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) { o[2 * i] = s[i * ch]; o[2 * i + 1] = s[i * ch + 1]; }
  return o;
}
