// 【追加 0.9969】0.9968 までの src/common/mime.ts を試験の答えとして凍結した (MIME の読みは rust/kernels/src/mime.rs に移した)。import の位置だけ直した。直さない。
// =================================================================================================
// 【追加 0.2951】MIME (RFC 5322・2045〜2047・2231) の読み取り。メール (.eml) と、保存した Web ページ (.mht・.mhtml) に使う
// (表示は formats/text/mail-view)。打合せの記録をメールのまま納めることがある。0.2401 までは開けず、文字のまま出るだけだった。
//
// ・見出し: 折り返しをつなぎ、=?charset?B/Q?…?= (RFC 2047) を戻す。符号化していない 8 ビットの見出し (ISO-2022-JP・Shift_JIS・UTF-8 を
//   そのまま書いたもの) は、中身から文字コードを推し量る。引数は RFC 2231 (name*=UTF-8''%E3%81%82、name*0*= の続き) も読む。
// ・本文: base64・quoted-printable を戻す。multipart は境界で分け、入れ子もたどる (深さ MIME_DEPTH、部分の数 MIME_PARTS まで)。
// ・壊れた入力でも例外を投げず、読めた所までを返す。ほかの部品を読まない (どこからでも・Node の試験からも使えるように)。
// =================================================================================================

export const MIME_DEPTH = 20;
export const MIME_PARTS = 2000;

export interface MimePart {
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

const latin1 = (u8: Uint8Array) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return s; };
const bytesOf = (s: string) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff; return u; };

// 【追加 0.6071】ブラウザーの TextDecoder (WHATWG) が知らない文字コードの名前の読み替え。postal-mime 4.2.1 (MIT) の charsetAliases・
//   codePageAliases に倣った (日本語に関わるものだけ)。名前は頭の x-・x-ms-・cs と区切り (- _ . 空白) を除いて引く。
//   0.6070 までは cp932・ms932・windows-31j・x-sjis・sjis と ISO-2022-JP の 3 つだけを読み替え、x-euc-jp 以外の EUC-JP の書き方 (euc_jp・
//   eucJP-ms・cp51932)・cp50220〜cp50222 (Outlook など Windows の ISO-2022-JP)・windows-932・iso-2022-jp-3 は推し量りに回した
//   (推し量りは ISO-2022-JP → UTF-8 → Shift_JIS の順なので、EUC-JP の本文は Shift_JIS と読んで化けた)
const CHARSET_ALIASES: Record<string, string> = {
  shiftjis: 'shift_jis', windows31j: 'shift_jis', mskanji: 'shift_jis', sjis: 'shift_jis',
  eucjp: 'euc-jp', eucjpms: 'euc-jp', eucjpopen: 'euc-jp',
  iso2022jp: 'iso-2022-jp', iso2022jp1: 'iso-2022-jp', iso2022jp2: 'iso-2022-jp', iso2022jp3: 'iso-2022-jp', iso2022jpms: 'iso-2022-jp', junet: 'iso-2022-jp',
};
const CODE_PAGES: Record<string, string> = { 932: 'shift_jis', 51932: 'euc-jp', 50220: 'iso-2022-jp', 50221: 'iso-2022-jp', 50222: 'iso-2022-jp', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874' };
/** 【追加 0.6071】TextDecoder に渡す名前 (読み替えの無い名前はそのまま) */
export function charsetLabel(cs: string): string {
  const key = cs.replace(/^(?:x-ms-|x-|cs)/, '').replace(/[\s._-]+/g, '');
  const m = /^(?:cp|windows|ms|ibm)(\d+)$/.exec(key);
  return CHARSET_ALIASES[key] || (m && CODE_PAGES[m[1]!]) || cs;
}
/** 文字コードの名前で文字にする。知らない名前・失敗は推し量りに回す */
export function decodeCharset(u8: Uint8Array, charset: string): string {
  const cs = String(charset || '').trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (cs && cs !== 'us-ascii' && cs !== 'unknown-8bit' && cs !== 'x-unknown') {
    // 【変更 0.6071】ブラウザーの知る名前はそのまま、知らない名前は読み替えてから (charsetLabel)
    for (const label of [cs, charsetLabel(cs)]) {
      try { return new TextDecoder(label).decode(u8); } catch { /* 次の名前・推し量りへ */ }
    }
  }
  return guessDecode(u8);
}
/** 文字コードの書かれていない文字を推し量って文字にする (ISO-2022-JP → UTF-8 → Shift_JIS) */
export function guessDecode(u8: Uint8Array): string {
  let ascii = true, esc = false;
  for (let i = 0; i < u8.length; i++) { const b = u8[i]!; if (b >= 0x80) { ascii = false; break; } if (b === 0x1b) esc = true; }
  if (ascii) {
    if (esc) { try { return new TextDecoder('iso-2022-jp').decode(u8); } catch { /* 下へ */ } }
    return latin1(u8);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { /* 下へ */ }
  try { return new TextDecoder('shift_jis').decode(u8); } catch { return latin1(u8); }
}

/** 【追加 0.3791】base64 の字の番号 (0〜127) → 値。- _ (URL 向けの書き方) も受ける。ほかの字は -1、= は -2 */
const B64 = (() => {
  const t = new Int8Array(128).fill(-1);
  const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < 64; i++) t[T.charCodeAt(i)] = i;
  t[45] = 62; t[95] = 63; t[61] = -2;
  return t;
})();
/** base64 を戻す (空白・不正な字は飛ばす。端の欠けも読めた所まで)。【変更 0.3791】字の値は表で引く (0.3781 までは 64 字の文字の indexOf) */
export function decodeBase64(s: string): Uint8Array {
  const out = new Uint8Array(Math.floor(s.length * 3 / 4) + 3);
  let n = 0, acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64[c] : -1;
    if (v === -2) break;   // =
    if (v < 0) continue;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; }
  }
  return out.subarray(0, n);
}
/** 【追加 0.3791】バイトの並びのままの base64 を戻す (decodeBase64(latin1(u8)) と同じ。メールの添付を文字にしない) */
export function decodeBase64Bytes(u8: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.floor(u8.length * 3 / 4) + 3);
  let n = 0, acc = 0, bits = 0;
  for (let i = 0; i < u8.length; i++) {
    const c = u8[i]!;
    const v = c < 128 ? B64[c] : -1;
    if (v === -2) break;
    if (v < 0) continue;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; }
  }
  return out.subarray(0, n);
}
/** 【追加 0.3791】16 進の数字の値 (0〜15)。数字でなければ -1 (NaN も) */
const hexVal = (c: number) => c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
/** quoted-printable を戻す。header が true なら _ を空白に (RFC 2047 の Q) */
export function decodeQP(s: string, header = false): Uint8Array {
  const out = new Uint8Array(s.length);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    const wsp = (j: number) => s[j] === ' ' || s[j] === '\t';
    if (!header && wsp(i)) {   // 【追加】本文の行末の空白は捨てる
      let j = i + 1;
      while (wsp(j)) j++;
      if (j < s.length && s[j] !== '\r' && s[j] !== '\n') for (let q = i; q < j; q++) out[n++] = s.charCodeAt(q);
      i = j - 1;
      continue;
    }
    if (c === '=') {
      let k = i + 1;
      if (!header) while (wsp(k)) k++;
      if (s[k] === '\r' && s[k + 1] === '\n') { i = k + 1; continue; }   // 柔らかい改行
      if (s[k] === '\n') { i = k; continue; }
      // 【変更 0.3791】16 進の 2 字は表で引く (0.3781 までは = ごとに slice・正規表現・parseInt)
      const a = hexVal(s.charCodeAt(i + 1)), b = hexVal(s.charCodeAt(i + 2));
      if (a >= 0 && b >= 0) { out[n++] = a << 4 | b; i += 2; continue; }
      out[n++] = 61;
    } else if (header && c === '_') out[n++] = 32;
    else out[n++] = s.charCodeAt(i) & 0xff;
  }
  return out.subarray(0, n);
}

/** 見出しの値の =?charset?B/Q?…?= を戻す。並んだ符号語の間の空白は捨てる。符号化していない 8 ビットの字は推し量る */
export function decodeHeader(raw: string): string {
  const re = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;
  let out = '', last = 0, prevWord = false;
  // 同じ文字コードで続く符号語は、バイトをつないでから文字にする (ISO-2022-JP や UTF-8 の字が語の境で切れていることがある)
  let pend: { cs: string; bytes: number[] } | null = null;
  const flush = () => { if (pend) { out += decodeCharset(Uint8Array.from(pend.bytes), pend.cs); pend = null; } };
  for (let m; (m = re.exec(raw));) {
    const gap = raw.slice(last, m.index);
    if (!(prevWord && /^[ \t\r\n]*$/.test(gap))) { flush(); out += gap ? guessDecode(bytesOf(gap)) : ''; }
    const cs = m[1]!.replace(/\*.*$/, '');   // RFC 2231 の言語 (charset*lang) は捨てる
    const b = /[Bb]/.test(m[2]!) ? decodeBase64(m[3]!) : decodeQP(m[3]!, true);
    if (pend && pend.cs.toLowerCase() !== cs.toLowerCase()) flush();
    if (!pend) pend = { cs, bytes: [] };
    // 【修正 0.3881】ISO-2022-JP の符号語は 1 つずつ ASCII に戻して終わる (ESC ( B) ので、次の語の頭の ESC $ B とつなぐと、間に字の無い
    //   切り替えが 2 つ続き、ブラウザーの TextDecoder (WHATWG) が U+FFFD を出す。つなぎ目の ESC ( B / ESC ( J は捨てる。
    //   0.3871 までは、長い件名を語に分けた日本語のメール (よくある形) の件名・添付ファイルの名前に「�」が入った (61 回目のレビュー)
    const pb = pend.bytes, k = pb.length;
    if (k >= 3 && b.length >= 2 && pb[k - 3] === 0x1b && pb[k - 2] === 0x28 && (pb[k - 1] === 0x42 || pb[k - 1] === 0x4a) && b[0] === 0x1b && b[1] === 0x24 && /^iso-2022/i.test(cs)) pb.length = k - 3;
    for (const x of b) pend.bytes.push(x);
    last = re.lastIndex; prevWord = true;
  }
  flush();
  const rest = raw.slice(last);
  if (rest) out += guessDecode(bytesOf(rest));
  return out.replace(/[\r\n]+[ \t]*/g, ' ').trim();
}

/** 見出しの値を「値」と引数に分ける (Content-Type・Content-Disposition)。RFC 2231 の name*・name*0*= も */
export function parseParams(raw: string): { value: string; params: Map<string, string> } {
  const parts: string[] = [];
  // 【修正 0.5841】引用の中の \ は次の 1 字を写すだけ (0.5831 までは前の字が \ かだけを見たので、"C:\\" のように \\ で終わる値で
  //   引用が閉じないとみなし、後ろの引数 (name・charset など) を値に呑み込んだ)
  let cur = '', q = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (q && c === '\\' && i + 1 < raw.length) { cur += c + raw[i + 1]; i++; continue; }
    if (c === '"') q = !q;
    if (c === ';' && !q) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  const value = (parts.shift() || '').trim().toLowerCase();
  const plain = new Map<string, string>();
  const ext = new Map<string, { cs: string; segs: [number, string, boolean][] }>();
  for (const p of parts) {
    const k = p.indexOf('=');
    if (k < 0) continue;
    let name = p.slice(0, k).trim().toLowerCase();
    let v = p.slice(k + 1).trim();
    if (v.startsWith('"')) v = v.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
    const m = /^([^*]+)\*(?:(\d+)(\*)?|)$/.exec(name);
    const star = name.endsWith('*');
    if (m && (star || m[2] !== undefined)) {
      name = m[1]!;
      const idx = m[2] !== undefined ? +m[2] : 0;
      const enc = star;
      let e = ext.get(name);
      if (!e) ext.set(name, e = { cs: '', segs: [] });
      if (enc && idx === 0) { const mm = /^([^']*)'[^']*'(.*)$/.exec(v); if (mm) { e.cs = mm[1]!; v = mm[2]!; } }
      e.segs.push([idx, v, enc]);
    } else plain.set(name, v);
  }
  for (const [name, e] of ext) {
    const bytes: number[] = [];
    for (const [, v, enc] of e.segs.sort((a, b) => a[0] - b[0])) {
      if (enc) for (let i = 0; i < v.length; i++) {
        if (v[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(v.slice(i + 1, i + 3))) { bytes.push(parseInt(v.slice(i + 1, i + 3), 16)); i += 2; }
        else bytes.push(v.charCodeAt(i) & 0xff);
      } else for (const x of bytesOf(v)) bytes.push(x);
    }
    plain.set(name, decodeCharset(Uint8Array.from(bytes), e.cs || 'utf-8'));
  }
  // 名前の値に RFC 2047 の符号語をそのまま入れるソフトが多い (Outlook など)
  for (const [k, v] of plain) if (!ext.has(k)) plain.set(k, decodeHeader(v));
  return { value, params: plain };
}

/** 見出しと本文の境 (空行) を探す。[見出しの終わり, 本文の始まり] */
function splitHead(u8: Uint8Array, from: number, to: number): [number, number] {
  // 【修正 0.8491】見出しの無い部分 (境界の行のすぐ後ろが空行。RFC 2046 の 5.1.1 で text/plain とみなす) は、頭の空行が境。
  //   0.8481 までは次の空行を探したので、本文の 1 段落目を見出しとみなして捨てた (「名前: 値」でない行は見出しにもならず消えた)
  if (from < to && u8[from] === 10) return [from, from + 1];
  if (from + 1 < to && u8[from] === 13 && u8[from + 1] === 10) return [from, from + 2];
  for (let i = from; i < to; i++) {
    if (u8[i] !== 10) continue;
    if (u8[i + 1] === 10) return [i, i + 2];
    if (u8[i + 1] === 13 && u8[i + 2] === 10) return [i, i + 3];
  }
  return [to, to];
}
// メールの見出しの行 (続きの行を前の行につなぐ) を、名前 → 値の並びの表にする
function parseHeaderBlock(s: string): Map<string, string[]> {
  const h = new Map<string, string[]>();
  const lines = s.split(/\r?\n/);
  let cur: [string, string] | null = null;
  const put = () => { if (cur) { const a = h.get(cur[0]); if (a) a.push(cur[1]); else h.set(cur[0], [cur[1]]); } };
  for (const ln of lines) {
    if (/^[ \t]/.test(ln) && cur) { cur[1] += ' ' + ln.trim(); continue; }
    put(); cur = null;
    const k = ln.indexOf(':');
    if (k > 0 && !/\s/.test(ln.slice(0, k))) cur = [ln.slice(0, k).toLowerCase(), ln.slice(k + 1).trim()];
  }
  put();
  return h;
}

/** MIME の文書を読む。壊れていても例外を投げない */
export function parseMime(src: Uint8Array): MimePart {
  let count = 0;
  // from〜to の部分 1 つを読む (見出し・本文。multipart なら区切りごとに中の部分を読む)。defType は Content-Type が無いときの種類
  const parse = (u8: Uint8Array, from: number, to: number, depth: number, defType: string): MimePart => {
    count++;
    const [he, bs] = splitHead(u8, from, to);
    const headers = parseHeaderBlock(latin1(u8.subarray(from, he)));
    const one = (k: string) => (headers.get(k) || [])[0] || '';
    const ct = parseParams(one('content-type'));
    const cd = parseParams(one('content-disposition'));
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(ct.value) ? ct.value : defType;
    const part: MimePart = {
      headers, type, params: ct.params, disposition: cd.value,
      filename: cd.params.get('filename') || ct.params.get('name') || '',
      contentId: one('content-id').trim().replace(/^<|>$/g, ''),
      location: decodeHeader(one('content-location')).trim(),
      body: new Uint8Array(0), children: [],
    };
    const boundary = ct.params.get('boundary');
    if (type.startsWith('multipart/') && depth < MIME_DEPTH) {
      const found = boundary ? splitMultipart(u8, bs, to, boundary) : [];
      if (found.length) {
        const inner = type === 'multipart/digest' ? 'message/rfc822' : 'text/plain';
        for (const [s, e] of found) {
          if (count >= MIME_PARTS) break;
          part.children.push(parse(u8, s, e, depth + 1, inner));
        }
        return part;
      }
      // 区切りの行が 1 つも無い multipart は、本文を捨てずに文字として読む (RFC 2045 5.2)
      if (u8.subarray(bs, to).some(c => c !== 9 && c !== 10 && c !== 13 && c !== 32)) part.type = 'text/plain';
    }
    const enc = one('content-transfer-encoding').trim().toLowerCase();
    const raw = u8.subarray(bs, to);
    part.body = enc === 'base64' ? decodeBase64Bytes(raw) : enc === 'quoted-printable' ? decodeQP(latin1(raw)) : raw;
    // 中に包んだメール (転送など) も、同じ深さの数え方で読む
    if (type === 'message/rfc822' && depth < MIME_DEPTH && count < MIME_PARTS && part.body.length) part.children.push(parse(part.body, 0, part.body.length, depth + 1, 'text/plain'));
    return part;
  };
  return parse(src, 0, src.length, 0, 'text/plain');
}
/** multipart の本文を境界で分ける。[始まり, 終わり] の並び (前置き・後書きは捨てる) */
function splitMultipart(u8: Uint8Array, from: number, to: number, boundary: string): [number, number][] {
  const mark = bytesOf('--' + boundary);
  const out: [number, number][] = [];
  let start = -1;
  for (let i = from; i <= to - mark.length; i++) {
    if (i !== from && u8[i - 1] !== 10) continue;   // 行の頭だけ
    let ok = true;
    for (let k = 0; k < mark.length; k++) if (u8[i + k] !== mark[k]) { ok = false; break; }
    if (!ok) continue;
    // 【修正 0.3881】境界の後ろは「--」(閉じ) か、空白だけで行の終わり (RFC 2046 の 5.1.1)。0.3871 までは頭が合えば境界とみなし、
    //   外の境界を頭に持つ内側の境界 (例: 外 "b1"・内 "b1_alt") や「--b1x」で始まる本文の行で部分を切り分け、本文や添付ファイルが欠けた (61 回目のレビュー)
    {
      let q = i + mark.length;
      if (!(u8[q] === 45 && u8[q + 1] === 45)) {
        while (q < to && (u8[q] === 32 || u8[q] === 9)) q++;
        if (q < to && u8[q] !== 13 && u8[q] !== 10) continue;
      }
    }
    if (start >= 0) {
      let e = i;
      if (e > start && u8[e - 1] === 10) e--;
      if (e > start && u8[e - 1] === 13) e--;
      out.push([start, e]);
    }
    const close = u8[i + mark.length] === 45 && u8[i + mark.length + 1] === 45;
    if (close) return out;
    let j = i + mark.length;
    while (j < to && u8[j] !== 10) j++;
    start = j + 1;
    i = j;
  }
  if (start >= 0 && start < to) out.push([start, to]);   // 閉じの境界が無い (切れたファイル)
  return out;
}

/** 部分の本文を文字にする (charset の引数、無ければ推し量る)。【変更 0.6071】format=flowed の text/plain は折り返しを戻す */
export function partText(p: MimePart): string {
  const s = decodeCharset(p.body, p.params.get('charset') || '');
  if (p.type !== 'text/plain' || !/^flowed$/i.test(p.params.get('format') || '')) return s;
  return decodeFlowed(s.replace(/\r\n/g, '\n'), /^yes$/i.test(p.params.get('delsp') || ''));
}
/**
 * 【追加 0.6071】format=flowed (RFC 3676) の本文の折り返しを戻す。postal-mime 4.2.1 (MIT) の decodeFlowedText と同じ読み方:
 * 行は「引用の > の並び・詰めの空白 1 つ・中身」で、中身が空白で終わる行は、次の同じ引用の深さの行へ続く (段落の途中で折り返した)。
 * 段落は空白で終わらない行・引用の深さの変わる所・署名の区切り (「-- 」) で終わる。delsp=yes なら、続きの前の空白 (折り返しのために足したもの) を捨てる。
 * 段落の 1 行目の引用の印と詰めは書かれたまま残す (引用の無い行の詰めの空白は捨てる)。
 * 0.6070 までは Thunderbird などが送る format=flowed のメールを、送った側の画面の幅 (72 字ほど) で折り返したまま出し、行の終わりに空白が残った
 */
export function decodeFlowed(str: string, delSp: boolean): string {
  const parts: string[] = [];
  let flowed = false, depth = 0;
  for (let at = 0; at <= str.length;) {
    let end = str.indexOf('\n', at);
    if (end < 0) end = str.length;
    const line = str.slice(at, end);
    let q = 0;
    while (line.charCodeAt(q) === 0x3e) q++;
    const content = line.slice(line.charCodeAt(q) === 0x20 ? q + 1 : q);
    const sig = content === '-- ';
    if (flowed && q === depth && !sig) {
      if (delSp) parts[parts.length - 1] = parts[parts.length - 1]!.slice(0, -1);
      parts.push(content);
    } else {
      if (at) parts.push('\n');
      parts.push(q ? line : content);
    }
    flowed = !sig && content.endsWith(' ');
    depth = q;
    at = end + 1;
  }
  return parts.join('');
}
/** 木を順にたどる */
export function* walkParts(p: MimePart): Generator<MimePart> { yield p; for (const c of p.children) yield* walkParts(c); }
/**
 * 【追加 0.8491】木を順にたどるが、包んだメール (message/rfc822) の中には入らない (根がそれなら根の中は読む)。
 * 転送したメールの本文・添付を、外のメールの本文・添付と取り違えないため
 */
export function* ownParts(p: MimePart, top = true): Generator<MimePart> {
  yield p;
  if (!top && p.type === 'message/rfc822') return;
  for (const c of p.children) yield* ownParts(c, false);
}
/** 見出しの値 (1 つめ) を戻した文字で */
export function headerText(p: MimePart, name: string): string { return decodeHeader((p.headers.get(name) || [])[0] || ''); }
