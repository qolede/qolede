// 【追加 0.6045】0.6044 までの TypeScript の TIFF の色の変換 (src/tiff/tiff-decoder.ts の colorToRgba・grayToRgba) を凍結したもの。
// rust/kernels の tiff_color・tiff_gray を画素の範囲ごとに呼ぶ新しい版と同じ結果かを wasm-kernels-6045.test.ts が比べる。
// SampleSet は使う欄だけにした。ほかはそのまま。
type TiffTags = Record<number, any>;
export interface SampleSet { samples: Uint8Array; spp: number; extraSamples: number[]; photometric: number; tags: TiffTags; bps: number }
// RGB・YCbCr (変換後) を RGBA にする (透明度を掛けてあれば戻す)
export function colorToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, photometric, tags, bps } = S;
  const hasAlpha = spp >= 4 && extraSamples.length > 0;
  // 【追加 0.953】ExtraSamples が 1 (色に透明度を掛けてある) のときは、色を透明度で割って戻す (画面は掛けていない色を待つ)。
  // 0.952 までは掛けたままで、半透明の所が暗く出た (0.952 のレビュー M-4)
  const premul = hasAlpha && extraSamples[0] === 1;
  // 【追加 0.975】RGB の ReferenceBlackWhite (532。黒と白に当たる値の組、既定は 0 と 2^bps - 1) で幅を広げる (TIFF 6.0 の 20 章)。
  // 0.974 までは見ておらず、映像の 16〜235 の幅で書いた絵が白っぽく出た
  let rbw = photometric === 2 && tags[532] && tags[532].length >= 6 ? tags[532].map((v: number) => v * 255 / (2 ** bps - 1)) : null;
  if (rbw && rbw[0] === 0 && rbw[2] === 0 && rbw[4] === 0 && rbw[1] === 255 && rbw[3] === 255 && rbw[5] === 255) rbw = null;
  // 【追加 0.977】YCbCr の既定の組 (Cb・Cr の黒が中央) が RGB に写し残されたものは見ない (YCbCr から RGB に直す道具が 532 を写すことがある。
  // そのまま使うと緑・青の下半分が 0 になる。libtiff は RGB で 532 を見ない)
  if (rbw && rbw[0] < rbw[2] && Math.abs(rbw[2] - 128) < 1 && Math.abs(rbw[4] - 128) < 1) rbw = null;
  const expand = (v: number, k: number) => { if (!rbw || !(rbw[2 * k + 1] > rbw[2 * k])) return v; const t = Math.round((v - rbw[2 * k]) * 255 / (rbw[2 * k + 1] - rbw[2 * k])); return t < 0 ? 0 : t > 255 ? 255 : t; };
  for (let i3 = 0; i3 < n; i3++) {
    let r3 = expand(samples[i3 * spp], 0), g3 = expand(samples[i3 * spp + 1], 1), b3 = expand(samples[i3 * spp + 2], 2), a3 = hasAlpha ? samples[i3 * spp + 3] : 255;
    if (premul && a3 > 0 && a3 < 255) { r3 = Math.min(255, Math.round(r3 * 255 / a3)); g3 = Math.min(255, Math.round(g3 * 255 / a3)); b3 = Math.min(255, Math.round(b3 * 255 / a3)); }
    rgbaOut[i3 * 4] = r3;
    rgbaOut[i3 * 4 + 1] = g3;
    rgbaOut[i3 * 4 + 2] = b3;
    rgbaOut[i3 * 4 + 3] = a3;
  }
}
// 灰色 (0 が白か黒か) を RGBA にする
export function grayToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, photometric } = S;
  const invert = (photometric === 0);
  for (let i1 = 0; i1 < n; i1++) {
    let g = samples[i1 * spp];
    if (invert) g = 255 - g;
    if (spp >= 2 && extraSamples[0] === 1) { const a1 = samples[i1 * spp + 1]; if (a1 > 0 && a1 < 255) g = Math.min(255, Math.round(g * 255 / a1)); }   // 【追加 0.953】M-4
    rgbaOut[i1 * 4] = g;
    rgbaOut[i1 * 4 + 1] = g;
    rgbaOut[i1 * 4 + 2] = g;
    // 【修正 0.860】グレーの 2 番目の標本を透明度にするのは、ExtraSamples が 1 (掛けた透明度) か 2 (掛けていない透明度) のときだけ。
    //   0.859 までは値を見ず、0 (意味を決めていない補助の標本) でも透明度にしたので、補助の標本が 0 の絵は丸ごと透明になった (0.418 のレビュー T6)。
    //   RGB の 4 番目は、libtiff と同じく 0 でも透明度として扱う (今までどおり)。
    rgbaOut[i1 * 4 + 3] = (spp >= 2 && (extraSamples[0] === 1 || extraSamples[0] === 2)) ? samples[i1 * spp + 1] : 255;
  }
}

