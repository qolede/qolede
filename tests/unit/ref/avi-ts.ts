// 【凍結 0.9381】0.9380 までの src/app/formats/media/avi.ts の parseAvi・readHdrl・aviChunks (TypeScript の AVI の分け方)。
// rust/kernels の avi.rs を使うものと同じ結果かを wasm-kernels-9381-avi が比べる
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

