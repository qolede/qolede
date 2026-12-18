// 【追加 0.9771】0.9371 までの src/common/wmfc.ts を凍結したもの (Rust の metafile.rs の wmfc_split と比べるため)。直さない
// 【変更 0.3351】office-core/rtf.ts から移した (DynaCAD の貼り付けた表 (cad-engine/dcz) も使う)。中身は変えていない
// WMF (頭 18 バイト + 命令) から、EMF を包んだ注釈 (META_ESCAPE の MFCOMMENT、識別子 "WMFC"。MS-WMF 2.3.3.1) を取り出す。
// 返り値: emf は注釈をつないだ EMF (無ければ null)、wmf は注釈を外した WMF (頭の大きさの欄も直す)
export function splitWmfc(b: Uint8Array): { emf: Uint8Array | null; wmf: Uint8Array } {
  if (b.length < 18) return { emf: null, wmf: b };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const chunks: Uint8Array[] = [], keep: Uint8Array[] = [b.subarray(0, 18)];
  let total = 0, emfSize = 0, p = 18, dropped = false;
  while (p + 6 <= b.length) {
    const size = dv.getUint32(p, true) * 2, fn = dv.getUint16(p + 4, true);
    if (size < 6 || p + size > b.length) { keep.push(b.subarray(p)); break; }
    const isWmfc = fn === 0x626 && size >= 44 && dv.getUint16(p + 6, true) === 0x0F &&
      b[p + 10] === 0x57 && b[p + 11] === 0x4D && b[p + 12] === 0x46 && b[p + 13] === 0x43 && dv.getUint32(p + 14, true) === 1;
    if (isWmfc) {
      const cur = dv.getUint32(p + 32, true);
      emfSize = dv.getUint32(p + 40, true);
      if (44 + cur <= size) { chunks.push(b.subarray(p + 44, p + 44 + cur)); total += cur; }
      dropped = true;
    } else keep.push(b.subarray(p, p + size));
    p += size;
  }
  let emf: Uint8Array | null = null;
  if (chunks.length && total === emfSize && total > 0) {
    emf = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { emf.set(c, o); o += c.length; }
  }
  if (!dropped) return { emf, wmf: b };
  const len = keep.reduce((n, x) => n + x.length, 0);
  const wmf = new Uint8Array(len);
  let o = 0;
  for (const x of keep) { wmf.set(x, o); o += x.length; }
  new DataView(wmf.buffer).setUint32(6, len / 2, true);   // 全体の大きさ (語の数)
  return { emf, wmf };
}
