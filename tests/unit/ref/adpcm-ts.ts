// 【追加 0.6183】0.6182 までの TypeScript の IMA ADPCM・Microsoft ADPCM (src/app/formats/media/wav-adpcm.ts の imaBlock・msAdpcmBlock) を凍結したもの。
// rust/kernels の adpcm と同じ結果かを wasm-kernels-6183.test.ts が比べる。
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
export const MS_COEFS = [[256, 0], [512, -256], [0, 0], [192, 64], [240, 0], [460, -208], [392, -232]];
// ---- IMA ADPCM ----
const IMA_STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
  2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_IDX = [-1, -1, -1, -1, 2, 4, 6, 8];
/** IMA ADPCM (Microsoft の WAVE の形) の 1 ブロックを 16 ビットに (チャンネルは交互) */
export function imaBlock(b: Uint8Array, ch: number, spb: number): Int16Array {
  const out = new Int16Array(spb * ch);
  if (b.length < 4 * ch) return out.subarray(0, 0);
  const pred: number[] = [], idx: number[] = [];
  for (let c = 0; c < ch; c++) {
    pred[c] = s16(b, 4 * c); idx[c] = Math.min(88, b[4 * c + 2]);
    out[c] = pred[c];
  }
  let p = 4 * ch, n = 1;
  // 4 バイト (8 標本) ずつチャンネルが交互に並ぶ
  while (n < spb && p + 4 * ch <= b.length) {
    for (let c = 0; c < ch; c++) {
      for (let k = 0; k < 8; k++) {
        const byte = b[p + c * 4 + (k >> 1)], nib = k & 1 ? byte >> 4 : byte & 15;
        const step = IMA_STEP[idx[c]];
        let diff = step >> 3;
        if (nib & 4) diff += step; if (nib & 2) diff += step >> 1; if (nib & 1) diff += step >> 2;
        pred[c] = Math.max(-32768, Math.min(32767, pred[c] + (nib & 8 ? -diff : diff)));
        idx[c] = Math.max(0, Math.min(88, idx[c] + IMA_IDX[nib & 7]));
        if (n + k < spb) out[(n + k) * ch + c] = pred[c];
      }
    }
    p += 4 * ch; n += 8;
  }
  return out.subarray(0, Math.min(spb, n) * ch);
}

// ---- Microsoft ADPCM ----
const MS_ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
/** Microsoft ADPCM の 1 ブロックを 16 ビットに (チャンネルは交互)。coefs は fmt の係数の組 */
export function msAdpcmBlock(b: Uint8Array, ch: number, spb: number, coefs: number[][] = MS_COEFS): Int16Array {
  if (b.length < 7 * ch || spb < 2) return new Int16Array(0);
  const out = new Int16Array(spb * ch);
  const c1: number[] = [], c2: number[] = [], delta: number[] = [], s1: number[] = [], s2: number[] = [];
  // 見出し: 係数の番号 (各チャンネル 1 バイト)、delta、1 つ前の標本、2 つ前の標本 (各 2 バイト)。2 つ前から先に出す
  for (let c = 0; c < ch; c++) {
    const k = coefs[Math.min(b[c], coefs.length - 1)];
    c1[c] = k[0]; c2[c] = k[1];
    delta[c] = s16(b, ch + 2 * c);
    s1[c] = s16(b, 3 * ch + 2 * c);
    s2[c] = s16(b, 5 * ch + 2 * c);
    out[c] = s2[c]; out[ch + c] = s1[c];
  }
  let o = 2 * ch;
  const end = spb * ch;
  // 1 バイトに 2 標本、上の 4 ビットが先。チャンネルは標本ごとに交互
  for (let p = 7 * ch; p < b.length && o < end; p++) {
    for (const nib of [b[p] >> 4, b[p] & 15]) {
      if (o >= end) break;
      const c = o % ch;
      const pred = (s1[c] * c1[c] + s2[c] * c2[c]) >> 8;
      const v = Math.max(-32768, Math.min(32767, pred + (nib >= 8 ? nib - 16 : nib) * delta[c]));
      s2[c] = s1[c]; s1[c] = v;
      delta[c] = Math.max(16, (MS_ADAPT[nib] * delta[c]) >> 8);
      out[o++] = v;
    }
  }
  return out.subarray(0, o - (o % ch));
}

