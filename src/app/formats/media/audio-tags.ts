// =================================================================================================
// 【追加 0.6072】音声ファイルの方式と、中に書かれた情報 (題名・録音の日時・作者・コメント・作ったソフト) を読む (AudioTags)。
// 「ファイルの情報」に出す。全対応形式の OSS との突き合わせ 5 回目で、music-metadata (MIT) が読む所と比べて足した (コードは写していない)。
// 0.6071 までは長さだけを出し、IC レコーダー・現場の録音機が書く録音の日時 (WAV の bext・LIST INFO) も、方式・標本化の周波数も出さなかった。
//
// ・WAV (RIFF): fmt (方式・周波数・チャンネル・ビット)、LIST INFO (INAM 題名・ICRD 日付・IART 作者・ICMT コメント・ISFT ソフト・ISBJ・IKEY)、
//   bext (EBU Tech 3285 の Broadcast Wave。Description・Originator・OriginationDate・OriginationTime)。塊はファイルの後ろ (data の後) にも
//   あるので、塊の見出しだけを順に読む (data は読まない)。
// ・MP3: ID3v2.2・2.3・2.4 の文字の枠 (TIT2・TPE1・TDRC・TYER・TDAT・COMM・TSSE、2.2 は TT2 など) と、最初の MPEG の区切りの見出し (版・層・
//   ビットレート・周波数・チャンネル)。ID3v1 (末尾 128 バイト) は ID3v2 が無いときだけ。
// ・FLAC: STREAMINFO (周波数・チャンネル・ビット・標本の数) と VORBIS_COMMENT (TITLE・ARTIST・DATE・COMMENT など)。
// 文字の符号: ID3 の 0 (ISO-8859-1 のはず) と WAV の INFO は、日本の機械が Shift_JIS で書くことが多いので推し量る (common/mime の guessDecode)。
// 画面に触らない。壊れた入力でも例外を投げず、読めた分を返す。
// 【変更 0.9970】読み方はすべて rust/kernels/src/audio_tags.rs に移した (WAV・MP3・FLAC の塊のたどり方・文字の符号・数の書き方・まとめ方)。
//   ここはファイルを読む所だけ: 部品が次に読む位置と長さを返し、読んだ切れ端を渡すと頭から読み直す (読みごとに自分だけの部品を使う。
//   空いた部品は使い回す)。
//   0.9969 までの TypeScript は tests/unit/ref/audio-tags-ts.ts に凍結した。
// =================================================================================================
import { kernelsF64, kernelsTextExact, openKernels, withKernels } from '../../../common/wasm/kernels';
import type { KernelsExports } from '../../../common/wasm/kernels';

/* 読んだ結果。rows は [項目, 値] の並び (ファイルの情報にそのまま出す) */
export interface AudioTagInfo { codec: string; rows: [string, string][] }

/* MPEG 音声の区切りの見出しを探して読む (from から) */
export function mpaHeader(b: Uint8Array, from: number): { ver: string; layer: number; kbps: number; rate: number; mono: boolean } | null {
  return withKernels((k, put) => {
    const d = put(b);
    if (!k.mpa_header(d.ptr, d.len, from)) return null;
    const f = kernelsF64(k), ver = kernelsTextExact(k)(0, k.text_len());
    return { ver, layer: f[0]!, kbps: f[1]!, rate: f[2]!, mono: f[3] === 1 };
  });
}

/* 部品の受け皿にバイトを置く (長さ 0 は置かない) */
function place(k: KernelsExports, b: Uint8Array): number {
  if (!b.length) return 0;
  const p = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}

/* 空いている自分だけの部品 (読みが重なれば新しく起こす) */
let idle: KernelsExports | null = null;

export const AudioTags = {
  /* 音声のファイルを読む。分からない形・読めなければ null */
  async read(file: Blob, name: string): Promise<AudioTagInfo | null> {
    const size = file.size;
    const read = async (off: number, len: number) => off >= size || len <= 0 ? new Uint8Array(0) : new Uint8Array(await file.slice(off, Math.min(size, off + len)).arrayBuffer());   // ファイルの一部を読む (外なら空)
    let k: KernelsExports | null = null, np = 0;
    try {
      k = idle ?? openKernels();
      idle = null;
      k.audio_reset();
      const nm = new Uint16Array(name.length);
      for (let i = 0; i < name.length; i++) nm[i] = name.charCodeAt(i);
      np = place(k, new Uint8Array(nm.buffer));
      for (;;) {
        const c = k.audio_run(size, np, name.length);
        const f = kernelsF64(k);
        if (c === 1) {
          const d = await read(f[0]!, f[1]!);
          const p = place(k, d);
          k.audio_feed(p, d.length);
          if (p) k.free8(p, d.length);
          continue;
        }
        if (c !== 0) return null;
        const tx = kernelsTextExact(k);
        const rows: [string, string][] = [];
        for (let i = 0, at = 3; i < f[2]!; i++, at += 4) rows.push([tx(f[at]!, f[at + 1]!), tx(f[at + 2]!, f[at + 3]!)]);
        return { codec: tx(f[0]!, f[1]!), rows };
      }
    } catch {
      k = null;   // 部品の中で止まったものは使い回さない
    } finally {
      if (k) { if (np) k.free8(np, name.length * 2); k.audio_reset(); k.f64_free(); k.text_free(); if (k.memory.buffer.byteLength <= 16 << 20) idle = k; }
    }
    return null;
  },
};
