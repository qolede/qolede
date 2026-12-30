// 【追加 0.10717】0.10716 までの JPEG 2000 の頭の読み (Jpx.parse)・PDF に包む所 (Jpx.wrapPdf)・RGBA にする所 (jpxToRgba) を凍結した
// (src/app/formats/image/jpx.ts・jpx-reduce.ts。rust/kernels/src/image/jpx.rs に移した前の版)。import の位置だけ直した。直さない。
import type { JpxInfo } from '../../../src/app/formats/image/jpx';
const SIG_JP2 = [0x00, 0x00, 0x00, 0x0C, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
const SIG_J2K = [0xFF, 0x4F, 0xFF, 0x51];

// ビッグエンディアンの 4 バイト・2 バイトの数と、頭のバイトの並びの見比べ
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);

export const Jpx = {
  /** 先頭の印と SIZ (画像と大きさ) を読む。JPEG 2000 でなければ null */
  parse(u8: Uint8Array): JpxInfo | null {
    const container = startsWith(u8, SIG_JP2) ? 'jp2' : startsWith(u8, SIG_J2K) ? 'j2k' : null;
    if (!container) return null;
    // コードストリームの先頭 (FF4F FF51) を探す。jp2 では jp2c の箱の中。
    let at = -1, palette = false, enumcs = 0;
    if (container === 'j2k') at = 0;
    else {
      // 箱をたどって jp2c を探す (箱が壊れていれば先頭から FF4F FF51 を探す)
      let p = 0;
      while (p + 8 <= u8.length) {
        let len = u32(u8, p);
        const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
        let head = 8;
        if (len === 1) { if (p + 16 > u8.length || u32(u8, p + 8) !== 0) break; len = u32(u8, p + 12); head = 16; }
        else if (len === 0) len = u8.length - p;
        if (len < head) break;
        if (type === 'jp2c') { at = p + head; break; }
        if (type === 'jp2h') {   // 【追加 0.1123】中の箱 (colr・pclr) を見る
          for (let q = p + head; q + 8 <= Math.min(u8.length, p + len);) {
            const l2 = u32(u8, q), t2 = String.fromCharCode(u8[q + 4], u8[q + 5], u8[q + 6], u8[q + 7]);
            if (t2 === 'pclr') palette = true;
            if (t2 === 'colr' && !enumcs && q + 15 <= u8.length && u8[q + 8] === 1) enumcs = u32(u8, q + 11);
            if (l2 < 8) break;
            q += l2;
          }
        }
        p += len;
      }
      if (at < 0 || !startsWith(u8.subarray(at), SIG_J2K)) {
        at = -1;
        for (let i = 0; i + 4 <= u8.length; i++) {
          if (u8[i] === 0xFF && u8[i + 1] === 0x4F && u8[i + 2] === 0xFF && u8[i + 3] === 0x51) { at = i; break; }
        }
      }
    }
    if (at < 0 || at + 41 > u8.length) return null;
    const s = at + 4;   // FF51 の次: Lsiz(2) Rsiz(2) Xsiz Ysiz XOsiz YOsiz ... Csiz(2) Ssiz(1)...
    const width = u32(u8, s + 4) - u32(u8, s + 12);
    const height = u32(u8, s + 8) - u32(u8, s + 16);
    const components = u16(u8, s + 36);
    const bits = (u8[s + 38] & 0x7F) + 1;
    if (!(width > 0 && height > 0 && components > 0)) return null;
    // 【追加 0.1123】成分ごとの符号・間引きと、主見出しの COD (分解の段数)
    let signed = false, subsampled = false;
    for (let c = 0; c < components && s + 40 + 3 * c < u8.length; c++) {
      if (u8[s + 38 + 3 * c] & 0x80) signed = true;
      if (u8[s + 39 + 3 * c] !== 1 || u8[s + 40 + 3 * c] !== 1) subsampled = true;
    }
    let levels = 0;
    for (let p = at + 4 + u16(u8, at + 4); p + 4 <= u8.length;) {
      if (u8[p] !== 0xFF) break;
      const m = u8[p + 1];
      if (m === 0x90 || m === 0x93 || m === 0xD9) break;   // SOT・SOD・EOC (主見出しの終わり)
      const len = u16(u8, p + 2);
      if (m === 0x52 && p + 9 < u8.length) { levels = u8[p + 9]; break; }   // COD: Lcod Scod 進み方 層 MCT 段数
      if (len < 2) break;
      p += 2 + len;
    }
    return { container, width, height, components, bits, codestream: at, levels, signed, subsampled, palette, enumcs };
  },

  /** 画像 1 枚だけの PDF を作る (1 画素 = 1 pt) */
  wrapPdf(data: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
    const enc = new TextEncoder();
    const parts: Uint8Array[] = [];
    const xref: number[] = [];
    let off = 0;
    const push = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); off += b.length; };
    const content = 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im0 Do Q';
    push('%PDF-1.5\n');
    const objs: Array<string | Array<string | Uint8Array>> = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>',
      ['<< /Length ' + content.length + ' >>\nstream\n', content, '\nendstream'],
      ['<< /Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /SMaskInData 1 /Filter /JPXDecode /Length ' + data.length + ' >>\nstream\n', data, '\nendstream'],
    ];
    objs.forEach((o, i) => {
      xref.push(off);
      push((i + 1) + ' 0 obj\n');
      (Array.isArray(o) ? o : [o]).forEach(push);
      push('\nendobj\n');
    });
    const xrefAt = off;
    push('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + xref.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join(''));
    push('trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');
    const out = new Uint8Array(off);
    let p = 0;
    for (const b of parts) { out.set(b, p); p += b.length; }
    return out;
  },

};

/** 復号した画素 (成分を並べた形。8 ビット以下は 1 バイト、それより上は 2 バイトのリトルエンディアン) を RGBA にする */
export function jpxToRgba(d: Uint8Array, w: number, h: number, comps: number, bits: number, signed: boolean, enumcs: number): Uint8ClampedArray {
  const n = w * h, out = new Uint8ClampedArray(n * 4);
  const wide = bits > 8;
  const v16 = wide ? new DataView(d.buffer, d.byteOffset, d.byteLength) : null;
  const max = 2 ** bits - 1, half = signed ? 2 ** (bits - 1) : 0;
  const k = 255 / max;
  const at = (j: number) => {
    let v = wide ? (signed ? v16!.getInt16(2 * j, true) : v16!.getUint16(2 * j, true)) : (signed ? (d[j] << 24) >> 24 : d[j]);
    v += half;
    return v * k;
  };
  for (let i = 0, j = 0; i < n; i++, j += comps) {
    let r: number, g: number, b: number, a = 255;
    if (comps <= 2) { r = g = b = at(j); if (comps === 2) a = at(j + 1); }
    else {
      r = at(j); g = at(j + 1); b = at(j + 2);
      if (comps === 4) {
        if (enumcs === 12) { const kk = 255 - at(j + 3); r = (255 - r) * kk / 255; g = (255 - g) * kk / 255; b = (255 - b) * kk / 255; }
        else a = at(j + 3);
      }
      if (enumcs === 18) {   // sYCC → sRGB (色差は 128 が中心)
        const y = r, cb = g - 128, cr = b - 128;
        r = y + 1.402 * cr; g = y - 0.344136 * cb - 0.714136 * cr; b = y + 1.772 * cb;
      }
    }
    if (a < 255) { const t = a / 255; r = r * t + 255 * (1 - t); g = g * t + 255 * (1 - t); b = b * t + 255 * (1 - t); }
    out[4 * i] = r; out[4 * i + 1] = g; out[4 * i + 2] = b; out[4 * i + 3] = 255;
  }
  return out;
}

