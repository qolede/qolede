// 【凍結 0.9834】0.9833 の src/office-core/dib.ts
// 【追加 0.442】DIB (BMP のファイルの頭が無い画像) に BMP の頭を付けて、ブラウザで出せるようにする。
// DOC の図 (09-doc) と RTF の図 (15-rtf) が使う。0.441 までは 09-doc.ts の中にあった (中身は変えずに移した)。
export function dibToBmp(dib: Uint8Array) {
  if (dib.length < 40) return dib;
  const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const hs = dv.getUint32(0, true), bits = dv.getUint16(14, true), comp = dv.getUint32(16, true);
  let pal = dv.getUint32(32, true);
  if (!pal && bits <= 8) pal = 1 << bits;
  const off = 14 + hs + pal * 4 + (comp === 3 && hs === 40 ? 12 : 0);
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4D;
  o.setUint32(2, out.length, true);
  o.setUint32(10, off, true);
  out.set(dib, 14);
  return out;
}
