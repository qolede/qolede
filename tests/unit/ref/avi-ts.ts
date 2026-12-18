// 【凍結 0.9381】0.9380 までの src/app/formats/media/avi.ts の parseAvi・readHdrl・aviChunks (TypeScript の AVI の分け方)。
// rust/kernels の avi.rs を使うものと同じ結果かを wasm-kernels-9381-avi が比べる。
// 【凍結 0.9382】0.9381 までの withHuffman・STD_DHT と audioToS16 の PCM の所も (wasm-kernels-9382-avi が比べる)
import { FormatError } from '../../../src/common/errors';
import { AVI_FRAMES, AVI_HEADER_BYTES } from '../../../src/common/limits';
import type { AviChunk, AviInfo, AviStream } from '../../../src/app/formats/media/avi';

const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
async function readAt(f: Blob, off: number, len: number) { return new Uint8Array(await f.slice(off, off + len).arrayBuffer()); }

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
// AVI の見出し (hdrl) を読み、映像・音声の流れの方式 (fourcc) と大きさを取る
function readHdrl(b: Uint8Array, info: AviInfo) {
  // s〜e の記録をたどる。strl の LIST は hdrl の直下でだけ開き、その中の strh・strf から流れ 1 つの種類・方式・大きさを読む
  const walk = (s: number, e: number, cur: AviStream | null) => {
    for (let p = s; p + 8 <= e;) {
      const id = fourcc(b, p), size = u32(b, p + 4), d = p + 8;
      // 【修正 0.5551】strl は hdrl の直下にだけ置く (strl の中の strl はたどらない)。0.5541 までは入れ子をそのまま呼び返してたどり、
      // strl を何十万段も重ねた見出しで「Maximum call stack size exceeded」になった (再生できない動画の方式の名前が出なかった)
      if (id === 'LIST' && fourcc(b, d) === 'strl' && !cur) {
        const st: AviStream = { type: '', handler: '', compression: '', scale: 1, rate: 0 };
        walk(d + 4, Math.min(e, d + size), st);
        if (st.type) info.streams.push(st);
      } else if (id === 'strh' && cur && size >= 28) {
        cur.type = fourcc(b, d); cur.handler = fourcc(b, d + 4).replaceAll('\0', '');
        cur.scale = u32(b, d + 20) || 1; cur.rate = u32(b, d + 24);
      } else if (id === 'strf' && cur) {
        if (cur.type === 'vids' && size >= 20) {
          cur.width = Math.abs(u32(b, d + 4) | 0); cur.height = Math.abs(u32(b, d + 8) | 0);
          const comp = u32(b, d + 16);
          cur.compression = comp === 0 ? 'DIB' : fourcc(b, d + 16).replaceAll('\0', '');
        } else if (cur.type === 'auds' && size >= 14) {
          cur.formatTag = u16(b, d); cur.channels = u16(b, d + 2); cur.sampleRate = u32(b, d + 4);
          cur.blockAlign = u16(b, d + 12); cur.bits = size >= 16 ? u16(b, d + 14) : 8;
          if (cur.formatTag === 0x11 && size >= 20) cur.samplesPerBlock = u16(b, d + 18);
          cur.compression = '0x' + cur.formatTag.toString(16).padStart(4, '0');
        }
      }
      p = d + size + (size & 1);
    }
  };
  walk(0, b.length, null);
}

/** ストリームの番号 n のチャンク (00dc・01wb など) の位置を並べる。idx1 があれば使い、無ければ movi をたどる */
export async function aviChunks(f: Blob, info: AviInfo, n: number): Promise<AviChunk[]> {
  const want = (id: string) => id.charCodeAt(0) - 48 === Math.floor(n / 10) && id.charCodeAt(1) - 48 === n % 10;
  const out: AviChunk[] = [];
  // idx1 は最初の RIFF の分だけ。AVI 2.0 の続き (AVIX) と、idx1 の無いものは movi をたどる
  let scanFrom = 0;
  if (info.idx1 && info.movi.length) {
    const ix = await readAt(f, info.idx1.off, Math.min(info.idx1.size, AVI_FRAMES * 32));
    const moviPos = info.movi[0].start - 4;   // 'movi' の 4 文字の位置
    let base = -1;
    for (let p = 0; p + 16 <= ix.length; p += 16) {
      const id = fourcc(ix, p), off = u32(ix, p + 8), size = u32(ix, p + 12);
      if (base < 0) {
        // 位置が movi からの相対か、ファイルの頭からかを、最初の項目で確かめる
        const rel = await readAt(f, moviPos + off, 4);
        base = rel.length === 4 && fourcc(rel, 0) === id ? moviPos : 0;
      }
      if (want(id)) out.push({ off: base + off + 8, size });
      if (out.length > AVI_FRAMES) throw new FormatError('AVI のコマが多すぎます。');
    }
    if (out.length) scanFrom = 1;
  }
  for (const mv of info.movi.slice(scanFrom)) {
    const stack: { p: number; e: number }[] = [{ p: mv.start, e: mv.end }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.p + 8 > top.e) { stack.pop(); continue; }
      const c = await readAt(f, top.p, 12);
      if (c.length < 8) { stack.pop(); continue; }
      const id = fourcc(c, 0), size = u32(c, 4);
      const at = top.p;
      top.p += 8 + size + (size & 1);
      if (id === 'LIST') { stack.push({ p: at + 12, e: Math.min(top.e, at + 8 + size) }); continue; }
      if (want(id)) out.push({ off: at + 8, size });
      if (out.length > AVI_FRAMES) throw new FormatError('AVI のコマが多すぎます。');
    }
  }
  return out;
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

/** 音のチャンクを 16 ビットの標本に (PCM の 8・16 ビットだけ。IMA ADPCM は wav-adpcm) */
export function pcmToS16(st: AviStream, d: Uint8Array): Int16Array | null {
  if (st.formatTag === 1 && st.bits === 16) return new Int16Array(d.buffer.slice(d.byteOffset, d.byteOffset + (d.length & ~1)));
  if (st.formatTag === 1 && st.bits === 8) { const o = new Int16Array(d.length); for (let i = 0; i < d.length; i++) o[i] = (d[i] - 128) << 8; return o; }
  return null;
}
