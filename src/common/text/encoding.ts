import { TEXT_SNIFF_BYTES } from '../limits';   // 【追加 0.2501】
import { openKernels, u16String, utf16Bytes, type KernelsExports } from '../wasm/kernels';   // 【追加 0.9971】
// 【追加 0.850】文字コードの見分けの小さな部品 (リファクタリング提案 N4)。ほかの分野を import しない。
// 本体の文字・XML の読みで、同じ確かめを別々に書いていた所をここに集めた。どこまで読むか (先頭の長さ) と、
// 見分けられなかったときの推し量りは、使う側がそれぞれ決める (ここでは決めない)。
//   bomEncoding       先頭の BOM (UTF-8・UTF-16LE・UTF-16BE)。shell/file-info
//   xmlDeclEncoding   先頭の XML 宣言 (<?xml … ?>) の encoding
//   xmlHeadEncoding   BOM → 宣言の encoding (0.1321)。formats/image/svg-layers・formats/landxml/landxml-draw・
//                     formats/text/text-view・delivery/file-kinds (0.1891)
//   decodeXmlBytes    XML のバイト列を文字に (BOM・宣言の encoding)。formats/ebook/epub-read・cad-engine/dwf/reader (0.1514)
//   sniffTextEncoding BOM とバイト列から文字コードを推し量る (0.1006 で delivery/file-kinds から移した)。delivery/file-kinds・
//                     formats/geo/shapefile-view・formats/geo/geo-overlay・formats/cad/sxf-saf・formats/step/mesh-side
//   detectTextEncoding 【追加 0.2501】文字の推し量りの本体 (答えと理由)。formats/text/text-view の TextView.detect・sniffTextEncoding・
//                     shell/file-info・mesh/common が使う。0.2500 までは 3 つの別々の作りがあり、同じファイルでも画面ごとに答えが違った
//   decodeShortText   【追加 0.2501】短い文字列 (EXIF・書庫の中の名前・DGN・DWF の字) を UTF-8 か Shift_JIS で読む
// まだ集めていない所 (読み方が違い、揃えると動きが変わるもの):
//   【変更 0.1321】formats/image/svg-layers・formats/landxml/landxml-draw は xmlHeadEncoding を使うようにした (18 回目のレビューの R1)
//   shell/file-info    情報の欄の表示用。宣言の中に限らず、先頭 200 バイトの「encoding="…"」を見る

// 【変更 0.9971】見分け方は全部 rust/kernels/src/text_encoding.rs に移した (直すのはそこだけ)。ここは部品を呼んで答えを JS の値にするだけ。
//   0.9970 までの TypeScript は tests/unit/ref/text-encoding-ts.ts に凍結し、tests/unit/wasm-kernels-9971.test.ts が同じ答えかを比べる。
//   部品は自分だけのもの (openKernels) を使い回す。DGN の名前 (js_dgn_name) のように、ほかの部品の計算の途中から呼ばれても混ざらない。
//   字にする所 (Shift_JIS・EUC-JP・ISO-2022-JP) と、名前を TextDecoder が知っているかも、部品の中の encoding_rs (textdec.rs。【変更 0.10041】)。

let idle: KernelsExports | null = null;
/* 自分だけの部品を借りて f を呼ぶ。put(bytes) で入力を置ける (終われば放す)。部品が止まった (trap) ときと、大きくなったときは捨てる */
function withTe<T>(f: (k: KernelsExports, put: (b: Uint8Array) => number) => T): T {
  const k = idle ?? openKernels();
  idle = null;
  const placed: [number, number][] = [];
  const put = (b: Uint8Array): number => {   // バイト列を部品のメモリーに置く
    const p = k.alloc8(b.length) >>> 0;
    new Uint8Array(k.memory.buffer, p, b.length).set(b);
    placed.push([p, b.length]);
    return p;
  };
  let ok = false;
  try { const r = f(k, put); ok = true; return r; } finally {
    if (ok) {
      for (const [p, n] of placed) k.free8(p, n);
      k.f64_free(); k.text_free();
      if (k.memory.buffer.byteLength <= 32 << 20) idle = k;
    }
  }
}
/* 部品の文の置き場の先頭 n 単位 */
function teText(k: KernelsExports, n: number): string {
  return u16String(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, n));
}
/* バイトを渡す小さな確かめ (text_enc_op。文字の答え、無ければ null) */
function opBytes(op: number, b: Uint8Array): string | null {
  return withTe((k, put) => { const n = k.text_enc_op(op, put(b), b.length); return n < 0 ? null : teText(k, n); });
}
function opBytesNum(op: number, b: Uint8Array): number {   // バイトを渡す小さな確かめ (text_enc_op) の、数の答え
  return withTe((k, put) => k.text_enc_op(op, put(b), b.length));
}
/* 文字列を渡す小さな確かめ */
function opStr(op: number, t: string): string | null {
  return withTe((k, put) => { const n = k.text_enc_op(op, put(utf16Bytes(t)), t.length); return n < 0 ? null : teText(k, n); });
}

export type BomEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';   // BOM で分かる文字コード

/* 先頭の BOM が示す文字コード。BOM が無ければ null */
export function bomEncoding(u8: Uint8Array): BomEncoding | null {
  return opBytes(0, u8.subarray(0, 4)) as BomEncoding | null;
}

/*
 * 先頭の XML 宣言 (<?xml … ?>) の中の encoding の名前。宣言が無い・宣言に encoding が無ければ null。
 * 宣言の外の「encoding="…"」(普通の属性) は見ない (0.693)。UTF-16・UTF-32 の名前は使わない (0.948)。名前が正しいかは見ない。
 * head は先頭を文字にしたもの (どれだけ読むかは使う側が決める)。
 */
export function xmlDeclEncoding(head: string): string | null { return opStr(8, head); }

/* 【追加 0.2501】先頭の XML 宣言に書かれた encoding の名前そのまま (UTF-16 の名前も返す。情報の欄で「使わない」と断るため) */
export function xmlDeclRawEncoding(head: string): string | null { return opStr(9, head); }

/*
 * 【追加 0.1321】文字コードの名前を、TextDecoder が知る名前に直す。TextDecoder がそのまま知る名前は変えない。
 * Python が書く cp932・Java が書く EUC_JP・eucJP などを言い換える。知らない名前はそのまま返す (使う側が推し量りに下がる)。
 */
export function encodingLabel(name: string): string { return opStr(10, String(name || ''))!; }

/*
 * 【追加 0.1321】XML のファイルの先頭のバイトから、読む文字コード (TextDecoder に渡せる名前) を決める。BOM → BOM 無しの UTF-16 の XML →
 * 宣言の encoding の順。どれも無い・知らない名前なら null (使う側が UTF-8 か推し量りに下がる)。先頭 1 KB だけを見る
 */
export function xmlHeadEncoding(u8: Uint8Array): string | null { return opBytes(2, u8.subarray(0, 1024)); }

/*
 * 【追加 0.3391】HTML の先頭 (1 KB) の <meta charset="…"> か <meta http-equiv="Content-Type" content="text/html; charset=…"> の文字コード
 * (TextDecoder に渡せる名前)。HTML らしくない・知らない名前・UTF-16 の名前なら null
 */
export function htmlMetaEncoding(u8: Uint8Array): string | null { return opBytes(3, u8.subarray(0, 1024)); }

/* 【追加 0.1514】XML のバイト列を文字にする。文字コードは xmlHeadEncoding、決まらなければ UTF-8。BOM は外す */
export function decodeXmlBytes(u8: Uint8Array): string {
  return new TextDecoder(xmlHeadEncoding(u8) || 'utf-8').decode(u8);
}

/* 【移動 0.2501】末尾の書きかけの UTF-8 の字を落とす (app/base/prelude は名前を引き継いで出す) */
export function trimUtf8Tail(s: Uint8Array): Uint8Array {
  const d = opBytesNum(4, s.subarray(Math.max(0, s.length - 4)));
  return d ? s.subarray(0, s.length - d) : s;
}

/* 【追加 0.2501】BOM の無い UTF-16 の XML (XML 1.0 の付録 F)。先頭が「<?」の UTF-16 でなければ null */
export function xmlUtf16NoBom(u8: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  return opBytes(1, u8.subarray(0, 4)) as 'utf-16le' | 'utf-16be' | null;
}

export interface TextEncodingGuess {   // 文字コードの見当
  /* TextDecoder に渡せる名前 (utf-8・shift_jis・euc-jp・iso-2022-jp・utf-16le・utf-16be ほか宣言の名前) */
  enc: string;
  /* どうしてそう見たか (情報の欄に出す) */
  why: string;
  /* ASCII の外の字が無かった (見た範囲の中で) */
  ascii?: boolean;
}

/* JIS (ISO-2022-JP) のエスケープ。見つからなければ null、ブラウザーの読めない JIS X 0212・0213 の切り替えがあれば 'ext' */
export function jisEscapes(s: Uint8Array): null | 'jis' | 'ext' {
  return ([null, 'jis', 'ext'] as const)[opBytesNum(13, s)] ?? null;
}

/* 【追加 0.4321】from から後ろで最初に 0x80 以上のバイトの位置 (無ければ長さ) */
export function firstHigh(u: Uint8Array, from: number) {
  if (from >= u.length) return Math.max(from, u.length);
  return from + opBytesNum(14, u.subarray(from));
}

/*
 * 【追加 0.2501】文字コードを推し量る。u8 はファイル全体か、使う側が読んだ先頭。答えは TextDecoder に渡せる名前と理由。
 * 順 (BOM → BOM 無しの UTF-16 の XML → XML の宣言 → HTML の meta → 先頭 4 MB (ASCII だけなら最初に ASCII でない字の出る行から 4 MB)
 * の中身で UTF-16・JIS・UTF-8・Shift_JIS・EUC-JP を見分ける) は text_encoding.rs の text_enc_detect。見る範囲は部品が頼み、JS はその切れ端を置くだけ
 */
export function detectTextEncoding(u8: Uint8Array): TextEncodingGuess {
  return withTe((k) => {
    const total = u8.length;
    let off = 0, len = Math.min(total, TEXT_SNIFF_BYTES), step = 0;
    const cap = Math.max(1, Math.min(total, TEXT_SNIFF_BYTES));
    const p = k.alloc8(cap) >>> 0;
    try {
      for (;;) {
        new Uint8Array(k.memory.buffer, p, len).set(u8.subarray(off, off + len));
        const r = k.text_enc_detect(p, len, off, total, TEXT_SNIFF_BYTES, step);
        const o = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0);
        if (r === 0) {
          const t = teText(k, o[0] + o[1]);
          const g: TextEncodingGuess = { enc: t.slice(0, o[0]), why: t.slice(o[0]) };
          if (o[2]) g.ascii = true;
          return g;
        }
        off = o[0]; len = o[1]; step = 1;
      }
    } finally { k.free8(p, cap); }
  });
}

// -------------------------------------------------------------------------------------------------
// 【移動 0.1006】delivery/file-kinds.ts から移した。【変更 0.2501】中身は detectTextEncoding。Shift_JIS の名前は今までどおり 'Shift_JIS' で返す
export function sniffTextEncoding(u8: Uint8Array) {
  const e = detectTextEncoding(u8).enc;
  return e === 'shift_jis' ? 'Shift_JIS' : e;
}

/* 【追加 0.2501】情報の欄に出す文字コードの名前 */
export function encodingDisplayName(enc: string): string {
  return opStr(11, String(enc || '')) ?? enc;
}

/* 【追加 0.2501】UTF-8 として読めた字が、Shift_JIS の半角カナの見間違いらしいか (短い文字列の見方。P7) */
export function utf8LooksLikeSjisKana(t: string): boolean {
  return withTe((k, put) => k.text_enc_op(12, put(utf16Bytes(t)), t.length)) === 1;
}

const sharedDecoders = new Map<string, TextDecoder>();
/*
 * 【追加 0.5631】同じ文字コード (と fatal) の TextDecoder を 1 つ作って使い回す。流し読み (stream: true) には使わないこと (状態を持つ)。
 */
export function textDecoder(label: string, fatal = false): TextDecoder {
  const key = (fatal ? '!' : '') + label;
  let d = sharedDecoders.get(key);
  if (!d) sharedDecoders.set(key, d = new TextDecoder(label, { fatal }));
  return d;
}

/* Shift_JIS として私用領域 (外字) なしに読めれば、その文字。読めなければ null */
export function sjisStrict(b: Uint8Array): string | null { return opBytes(6, b); }

/* 【追加 0.2501】短い文字列 (EXIF・書庫の中の名前・DGN・DWF の字) を UTF-8 か Shift_JIS で読む。どちらでも読めなければ null */
export function decodeShortText(b: Uint8Array): string | null { return opBytes(5, b); }

/*
 * 【追加 0.2501】Shift_JIS として読むと日本語らしいか (P6。宣言が Windows-1252 の DXF の中身を確かめる)。置換文字・私用領域 (外字) が
 * 無く、2 バイトの字 (かな・漢字・全角の記号) が 2 つ以上あり、ASCII でない字の半分以上がそれであること
 */
export function sjisLooksJapanese(u8: Uint8Array): boolean { return opBytesNum(7, u8) === 1; }

/*
 * 【追加 0.9972】書庫の中の名前をまとめて文字にする (text_encoding.rs の text_enc_names)。zip は ZIP の決め方 (flags は名前ごとに 1 = UTF-8 の印、
 * 2 = Unicode Path があるので読まない (空を返す))、ほか (LZH・tar・ISO・RAR) は書庫ごとに UTF-8・Shift_JIS・1 つずつを決める
 * (0.2501 の archiveNameMode)。0.9971 までの決め方は common/archive/zip.ts の _nameAll と common/archive/archive.ts の archiveNameMode
 */
export function archiveNames(names: Uint8Array[], zipFlags?: number[]): string[] {
  if (!names.length) return [];
  let total = 0;
  for (const b of names) total += b.length;
  const all = new Uint8Array(total);
  const meta = new Float64Array(names.length * 2);
  let p = 0;
  names.forEach((b, i) => { all.set(b, p); p += b.length; meta[2 * i] = b.length; meta[2 * i + 1] = zipFlags?.[i] ?? 0; });
  return withTe((k, put) => {
    k.text_enc_names(zipFlags ? 1 : 0, put(all), all.length, put(new Uint8Array(meta.buffer)), names.length);
    const lens = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    let n = 0;
    for (const l of lens) n += l;
    // 名前は TextDecoder・CP437 で作った字だけ (対になっていないサロゲートが無い) なので、UTF-16LE として一度に読む (速い)
    const t = n ? new TextDecoder('utf-16le', { ignoreBOM: true }).decode(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, n)) : '';
    const out: string[] = [];
    let q = 0;
    for (const l of lens) { out.push(t.slice(q, q + l)); q += l; }
    return out;
  });
}
/* 【追加 0.9972】書庫の名前 1 つ (ASCII だけならそのまま、decodeShortText、読めなければ Shift_JIS)。0.9971 までは common/archive.ts の nameText */
export function archiveNameText(b: Uint8Array): string { return opBytes(16, b)!; }
/* 【移動 0.9972】CP437 (ZIP の決まりで、UTF-8 の印の無い名前の既定の文字コード。RTF の 437 も)。0.9971 までは common/zip.ts */
export function cp437(b: Uint8Array): string { return opBytes(15, b)!; }
