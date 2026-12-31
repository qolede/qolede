// 【追加 0.12861】JWC の読み方を変えた所 (【追加 0.12991】文字種 0 の文字は描かない、線種 10、ペン 90 以上、用紙 5〜7、見出しの 20・24 バイト目の '.'、文字列の番地は段 × 16) に
// 当たる入力かを見分ける。前の TypeScript と比べる試験 (wasm-kernels-1600) は、当たる入力を比べない (変えた読み方は jwc-12861.test.ts で確かめる)
export function jwcChanged(u8: Uint8Array): boolean {
  // 【追加 0.12991】画像を置く文字の値が幅 1 つだけのもの (高さは幅と同じにして枠を描く。前は描かない)
  // 【追加 0.12991】重ねる指定 (^b ^B ^n ^o ^O ^w) は前に字が無ければ書いたまま描く。前の読み手は指定として消す
  if (/\^[bBnoOw]/.test(Array.from(u8, b => String.fromCharCode(b)).join(''))) return true;
  if (/\^@BM[^,\0]*,[^,\0]*\0/.test(Array.from(u8, b => String.fromCharCode(b)).join(''))) return true;
  if (u8[20] === 0x2E || u8[24] === 0x2E) return true;
  const h = u8[22] === 0x2E ? 1829 : 1861;
  for (let i = 0; i < 272; i++) if ((u8[h + 272 + i] ?? 0) > 1) return true;   // 表示の状態が 0・1 以外
  const csv = (at: number) => String.fromCharCode(...u8.subarray(at, at + 199)).split('\0')[0].split(',').map(s => s.trim());
  const f = csv(200), s = csv(600);
  if (/^0*[567]$/.test(f[11] || '')) return true;
  const ptr = (t = '') => t.split(':').map(x => parseInt(x, 16));
  const [s0, o0] = ptr(s[0]), [s1, o1] = ptr(s[1]);
  if (s0 !== s1) return true;
  const pool = o1 - o0 > 0 ? o1 - o0 : 0;
  const n = [0, 1, 2, 3].map(i => Number(f[i]) || 0);
  const pen = (v: number | undefined) => !((v ?? 0) >= 1 && (v ?? 0) <= 6);   // 【変更 0.13031】0・7 以上は線色 9 で読む
  const each = (at: number, size: number, count: number, hit: (a: number) => boolean) => {
    for (let i = 0; i < count && at + i * size < u8.length; i++) if (hit(at + i * size)) return true;
    return false;
  };
  let at = u8[22] === 0x2E ? 2389 : 2421;
  if (each(at, 22, n[0], a => u8[a + 16] === 10 || pen(u8[a + 17]))) return true;
  at += n[0] * 22;
  // 【追加 0.12901】半径 0 の円弧は飛ばし、文字列の番地は最初の文字の番地から数える
  if (each(at, 32, n[1], a => u8[a + 26] === 10 || pen(u8[a + 27]) || (a + 12 <= u8.length && new DataView(u8.buffer, u8.byteOffset + a + 8, 4).getFloat32(0, true) === 0))) return true;
  at += n[1] * 32;
  if (n[2] > 0 && at + 20 <= u8.length) {
    const first = (u8[at + 18] | (u8[at + 19] << 8)) * 16 + (u8[at + 16] | (u8[at + 17] << 8));
    if (first !== 0 && first !== (s0 ?? 0) * 16 + (o0 ?? 0)) return true;
  }
  if (each(at, 24, n[2], a => u8[a + 20] === 0 || u8[a + 20] > 10 || pen(u8[1709 + 2 * u8[a + 20]]) || (u8[a + 18] | (u8[a + 19] << 8)) !== s0)) return true;
  at += n[2] * 24 + pool;
  return each(at, 12, n[3], a => pen(u8[a + 9]));
}
