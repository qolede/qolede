// 【追加 0.1713】MPEG のプログラムストリームと、中の映像が MPEG-1 か MPEG-2 かの見分け (formats/media/mpeg1 と delivery/format-id が使う。ほかを import しない)
/** 頭が MPEG プログラムストリームの包み (00 00 01 BA) か */
export const isMpegPs = (h: Uint8Array) => h.length >= 4 && h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xBA;

/**
 * 頭の部分 (MPEG1_PROBE_BYTES) から映像の種類を見分ける。系列の見出し (00 00 01 B3) の後ろ、次の開始符号が系列の拡張
 * (00 00 01 B5 で、続く 4 ビットが 1) なら MPEG-2、そうでなければ MPEG-1。見出しが見つからなければ null
 */
export function mpegVideoKind(h: Uint8Array): 'mpeg1' | 'mpeg2' | null {
  for (let i = 0; i + 12 < h.length; i++) {
    if (h[i] !== 0 || h[i + 1] !== 0 || h[i + 2] !== 1 || h[i + 3] !== 0xB3) continue;
    // 系列の見出しは 8 バイト + 量子化の表 (あれば 64 バイトずつ)。その後ろの最初の開始符号を見る
    for (let j = i + 12; j + 4 < Math.min(h.length, i + 12 + 160); j++) {
      if (h[j] === 0 && h[j + 1] === 0 && h[j + 2] === 1) return h[j + 3] === 0xB5 && (h[j + 4] >> 4) === 1 ? 'mpeg2' : 'mpeg1';
    }
    // 【変更 0.1714】読んだ頭が系列の見出しの途中で切れていて次の開始符号まで見えないときは、分からない (null)。0.1713 は MPEG-1 とし、
    // MPEG-2 の動画を MPEG-1 の部品で作り直そうとすることがあった (27 回目のレビューの R3)
    return i + 12 + 160 <= h.length ? 'mpeg1' : null;
  }
  return null;
}

