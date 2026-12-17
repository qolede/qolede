// 【追加 0.6344】0.6343 までの TypeScript の DynaCAD の本体の戻し (cad-engine/dcz.ts の DczReader.unpack) を凍結したもの。
// rust/kernels の dcz.rs (dcz_rows) を区切って呼ぶ新しい版と同じ結果かを wasm-kernels-6344.test.ts が比べる。
// 進み具合の知らせ (ParseProgress.report) の行だけ外した。ほかは字下げ以外そのまま。
const ROW = 32;
export function unpack(u8: Uint8Array, pos: number, maxBytes: number): { data: Uint8Array; truncated: boolean; end: number } {
  const n = u8.length;
  let out = new Uint8Array(Math.min(maxBytes, Math.max(ROW * 64, (n - pos) * 4)));
  let o = 0, truncated = false;
  // 【変更 0.2121】印のビットの立った所だけを回る (m &= m - 1)。0.2120 までは 32 ビットを 1 つずつ調べていた。
  //   ファイルの終わりを越える組 (最後の 1 組だけ) は今までどおり 1 バイトずつ確かめる (越えた分は 0)
  while (pos + 4 <= n) {
    if (o + 32 > out.length) {
      if (out.length >= maxBytes) { truncated = true; break; }
      const bigger = new Uint8Array(Math.min(maxBytes, out.length * 2));
      bigger.set(out);
      out = bigger;
      if (o + 32 > out.length) { truncated = true; break; }
    }
    let m = (u8[pos] | (u8[pos + 1] << 8) | (u8[pos + 2] << 16) | (u8[pos + 3] << 24)) >>> 0;
    pos += 4;
    if (pos + 32 <= n) {
      while (m) { out[o + 31 - Math.clz32(m & -m)] = u8[pos++]; m &= m - 1; }
    } else {
      while (m) { const b = 31 - Math.clz32(m & -m); if (pos < n) out[o + b] = u8[pos++]; m &= m - 1; }
    }
    o += 32;
  }
  o -= o % ROW;
  // 行ごとの XOR を 4 バイトずつ (out は新しく作った ArrayBuffer の頭からなので 4 の倍数にそろう)
  const w = new Int32Array(out.buffer, 0, o >> 2);
  for (let i = ROW >> 2; i < w.length; i++) w[i] ^= w[i - (ROW >> 2)];
  return { data: out.subarray(0, o), truncated, end: pos };
}

