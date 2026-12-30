// =================================================================================================
// 【追加 0.2951】MIME (RFC 5322・2045〜2047・2231) の読み取り。メール (.eml) と、保存した Web ページ (.mht・.mhtml) に使う
// (表示は formats/text/mail-view)。打合せの記録をメールのまま納めることがある。0.2401 までは開けず、文字のまま出るだけだった。
//
// ・見出し: 折り返しをつなぎ、=?charset?B/Q?…?= (RFC 2047) を戻す。符号化していない 8 ビットの見出し (ISO-2022-JP・Shift_JIS・UTF-8 を
//   そのまま書いたもの) は、中身から文字コードを推し量る。引数は RFC 2231 (name*=UTF-8''%E3%81%82、name*0*= の続き) も読む。
// ・本文: base64・quoted-printable を戻す。multipart は境界で分け、入れ子もたどる (深さ MIME_DEPTH、部分の数 MIME_PARTS まで)。
// ・壊れた入力でも例外を投げず、読めた所までを返す。
// 【変更 0.9969】読み方はすべて rust/kernels/src/mime.rs に移した (見出しの行・折り返し・符号語の戻し・引数・境界での切り分け・base64・
//   quoted-printable・format=flowed・文字コードの名前の読み替えと推し量りの順)。ここは部品を呼んで結果から MimePart の木を作るだけ。
//   バイトを文字にする所は、部品の中の encoding_rs (textdec.rs。【変更 0.10041】)。0.9968 までの TypeScript は tests/unit/ref/mime-ts.ts に凍結した。
// =================================================================================================
import { kernelsTextExact, takeF64, takeResult, withKernels } from './wasm/kernels';

export const MIME_DEPTH = 20;   // 読み手は rust/kernels の mime.rs にある同じ値を使う (変えるときは両方)
export const MIME_PARTS = 2000;

export interface MimePart {   // メールの部分 1 つ
  headers: Map<string, string[]>;   // 名前 (小文字) → 生の値 (折り返しをつないだもの。latin1 の文字)
  type: string;                     // text/plain など (小文字)。無ければ text/plain (multipart/digest の中は message/rfc822)
  params: Map<string, string>;      // Content-Type の引数 (名前は小文字、値は戻したもの)
  disposition: string;              // attachment・inline・'' (小文字)
  filename: string;                 // Content-Disposition の filename か Content-Type の name (戻したもの)
  contentId: string;                // <> を外した Content-ID
  location: string;                 // Content-Location
  body: Uint8Array;                 // 転送の符号化を戻した中身 (multipart では空)
  children: MimePart[];
}

const u16Of = (s: string) => { const u = new Uint16Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Uint8Array(u.buffer); };   // 文字列を UTF-16 のバイト列にする
/* 部品の mime_str を呼ぶ。文字を返す op は文字、バイトを返す op は bytes に */
function str(op: number, s: string, data?: Uint8Array, a = 0, b = 0, c = 0): string {
  return withKernels((k, put) => {
    const d = data ? put(data) : { ptr: 0, len: 0 };
    const t = put(u16Of(s));
    const n = k.mime_str(op, d.ptr, d.len, t.ptr, s.length, a, b, c);
    const r = kernelsTextExact(k)(0, n);
    k.text_free();
    return r;
  });
}
function bin(op: number, s: string, data?: Uint8Array, a = 0): Uint8Array {   // 部品の mime_str を呼び、バイト列の答えを受け取る
  return withKernels((k, put) => {
    const d = data ? put(data) : { ptr: 0, len: 0 };
    const t = put(u16Of(s));
    k.mime_str(op, d.ptr, d.len, t.ptr, s.length, a, 0, 0);
    return takeResult(k);
  });
}

/* 【追加 0.6071】TextDecoder に渡す名前 (読み替えの無い名前はそのまま)。名前の表は mime.rs の CHARSET_ALIASES・CODE_PAGES */
export function charsetLabel(cs: string): string { return str(2, cs); }
/* 文字コードの名前で文字にする。知らない名前・失敗は推し量りに回す */
export function decodeCharset(u8: Uint8Array, charset: string): string { return str(3, String(charset || ''), u8); }
/* 文字コードの書かれていない文字を推し量って文字にする (ISO-2022-JP → UTF-8 → Shift_JIS) */
export function guessDecode(u8: Uint8Array): string { return str(4, '', u8); }
/* base64 を戻す (空白・不正な字は飛ばす。端の欠けも読めた所まで)。- _ (URL 向けの書き方) も受ける */
export function decodeBase64(s: string): Uint8Array { return bin(7, s); }
/* バイトの並びのままの base64 を戻す (decodeBase64(latin1(u8)) と同じ) */
export function decodeBase64Bytes(u8: Uint8Array): Uint8Array { return bin(8, '', u8); }
/* quoted-printable を戻す。header が true なら _ を空白に (RFC 2047 の Q) */
export function decodeQP(s: string, header = false): Uint8Array { return bin(6, s, undefined, header ? 1 : 0); }
/* 見出しの値の =?charset?B/Q?…?= を戻す。並んだ符号語の間の空白は捨てる。符号化していない 8 ビットの字は推し量る */
export function decodeHeader(raw: string): string { return str(0, raw); }

/* 見出しの値を「値」と引数に分ける (Content-Type・Content-Disposition)。RFC 2231 の name*・name*0*= も */
export function parseParams(raw: string): { value: string; params: Map<string, string> } {
  return withKernels((k, put) => {
    const t = put(u16Of(raw));
    k.mime_str(1, 0, 0, t.ptr, raw.length, 0, 0, 0);
    const f = takeF64(k), tx = kernelsTextExact(k);
    k.text_free();
    const value = tx(f[0]!, f[1]!), params = new Map<string, string>();
    for (let i = 0, at = 3; i < f[2]!; i++, at += 4) params.set(tx(f[at]!, f[at + 1]!), tx(f[at + 2]!, f[at + 3]!));
    return { value, params };
  });
}

/* MIME の文書を読む。壊れていても例外を投げない */
export function parseMime(src: Uint8Array): MimePart {
  return withKernels((k, put) => {
    const d = put(src);
    k.mime_parse(d.ptr, d.len);
    const f = takeF64(k), tx = kernelsTextExact(k), res = takeResult(k);
    k.text_free();
    let at = 0;
    const num = () => f[at++]!;   // 並びの次の数
    const txt = () => { const p = f[at++]!; return tx(p, f[at++]!); };   // 並びの次の文字 (位置と長さ)
    const n = num();
    const parts: MimePart[] = [], bodies: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const parent = num(), type = txt(), params = new Map<string, string>();
      for (let j = num(); j > 0; j--) { const key = txt(); params.set(key, txt()); }
      const disposition = txt(), filename = txt(), contentId = txt(), location = txt();
      bodies.push([num(), num(), num()]);
      const headers = new Map<string, string[]>();
      for (let j = num(); j > 0; j--) { const key = txt(), vs: string[] = []; for (let m = num(); m > 0; m--) vs.push(txt()); headers.set(key, vs); }
      const p: MimePart = { headers, type, params, disposition, filename, contentId, location, body: new Uint8Array(0), children: [] };
      parts.push(p);
      if (parent >= 0) parts[parent]!.children.push(p);
    }
    const arena: number[] = [];
    for (let j = num(); j > 0; j--) arena.push(num(), num());
    parts.forEach((p, i) => {
      const [b, s, l] = bodies[i]!;
      p.body = b === 0 ? src.subarray(s, s + l) : res.subarray(arena[(b - 1) * 2]! + s, arena[(b - 1) * 2]! + s + l);
    });
    return parts[0]!;
  });
}

/* 部分の本文を文字にする (charset の引数、無ければ推し量る)。【変更 0.6071】format=flowed の text/plain は折り返しを戻す */
export function partText(p: MimePart): string {
  const cs = p.params.get('charset') || '', fmt = p.params.get('format') || '', dsp = p.params.get('delsp') || '';
  return str(5, cs + p.type + fmt + dsp, p.body, cs.length, p.type.length, fmt.length);
}
/* 【追加 0.6071】format=flowed (RFC 3676) の本文の折り返しを戻す (読み方は mime.rs の decode_flowed。postal-mime 4.2.1 の decodeFlowedText と同じ) */
export function decodeFlowed(str_: string, delSp: boolean): string { return str(9, str_, undefined, delSp ? 1 : 0); }
/* 木を順にたどる */
export function* walkParts(p: MimePart): Generator<MimePart> { yield p; for (const c of p.children) yield* walkParts(c); }
/*
 * 【追加 0.8491】木を順にたどるが、包んだメール (message/rfc822) の中には入らない (根がそれなら根の中は読む)。
 * 転送したメールの本文・添付を、外のメールの本文・添付と取り違えないため
 */
export function* ownParts(p: MimePart, top = true): Generator<MimePart> {
  yield p;
  if (!top && p.type === 'message/rfc822') return;
  for (const c of p.children) yield* ownParts(c, false);
}
/* 見出しの値 (1 つめ) を戻した文字で */
export function headerText(p: MimePart, name: string): string { return decodeHeader((p.headers.get(name) || [])[0] || ''); }
