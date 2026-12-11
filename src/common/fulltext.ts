// =================================================================================================
// 【追加 0.1069】本文で探す (他の電子納品ビューアにある機能_1011 の A5・E2、通しの実装計画の #49b) の、画面に触らない部分。
//   ・探す文字と本文は、全角・半角 (NFKC)、大文字・小文字、空白・改行の違いを見ないで比べる。
//     見つけた所は、元の本文の何文字目からいくつか (PDF の印を付けるため) で返す。
//   ・前後の文字を少し添えた抜き出し (結果の一覧に出す)。
//   ・Word (word/document.xml)・PowerPoint (ppt/slides/slideN.xml) の XML から本文を拾う (Excel は common/office-diff の xlsxCells)。
// =================================================================================================

// 【変更 0.2101】1 文字ずつ normalize・toLowerCase・正規表現を呼ばず、ASCII はその場で直し、ほかの文字は直した結果を覚えて使い回す
//   (42 回目のレビュー R2)。結果は 0.2091 までと同じ (tests/unit/review-2101.test.ts が前の写しと比べる)。本文で探す (S) で、覚えた本文を
//   探し直すときも毎回この直しが走り、本文 600 万字で 0.8 秒かかっていた (→ 0.18 秒)。当たりの無い本文は位置の表を作らない (findAll)
const NORM_MEMO = new Map<string, string>();
const NORM_MEMO_MAX = 65536;   // 覚える文字の種類の上限 (超えたら覚えずに直す)
/** 半角カナの濁点・半濁点と結合用の濁点・半濁点 (前の文字と 1 つにして直す) */
const isSoundMark = (c: number) => c === 0xFF9E || c === 0xFF9F || c === 0x3099 || c === 0x309A;
/** 1 文字 (サロゲートの組・後ろの濁点を含む) を比べる形に。ASCII の 1 文字は呼ぶ側で直す */
function normChar(ch: string): string {
  let n = NORM_MEMO.get(ch);
  if (n === undefined) {
    n = ch.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    if (NORM_MEMO.size < NORM_MEMO_MAX) NORM_MEMO.set(ch, n);
  }
  return n;
}
/** i から始まる 1 文字の長さ (サロゲートの組・後ろに続く濁点を含む) */
function unitLen(src: string, i: number): number {
  const L = src.length, c = src.charCodeAt(i);
  let len = c >= 0xD800 && c <= 0xDBFF && i + 1 < L ? 2 : 1;
  while (i + len < L && isSoundMark(src.charCodeAt(i + len))) len++;
  return len;
}
/** 比べるための形にした本文と、その 1 文字ずつが元の本文の何文字目か */
export function normWithMap(text: string): { s: string; map: number[]; end: number[] } {
  let s = '';
  const map: number[] = [], end: number[] = [];   // end: その文字の元の終わり (次の文字の始まり)
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    const len = unitLen(src, i);
    if (len === 1 && c < 0x80) {   // ASCII: NFKC は変えない。空白 (\t\n\v\f\r と空白) は除き、大文字は小文字に
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      s += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : src[i];
      map.push(i); end.push(i + 1);
      continue;
    }
    const n = normChar(len === 1 ? src[i] : src.slice(i, i + len));
    for (let k = 0; k < n.length; k++) { s += n[k]; map.push(i); end.push(i + len); }   // s の 1 単位 (UTF-16) ごとに 1 つ
    i += len - 1;
  }
  return { s, map, end };
}
/** 【追加 0.2101】normWithMap の s だけ (位置の表を作らない) */
export function normText(text: string): string {
  let s = '';
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    const len = unitLen(src, i);
    if (len === 1 && c < 0x80) {
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      s += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : src[i];
      continue;
    }
    s += normChar(len === 1 ? src[i] : src.slice(i, i + len));
    i += len - 1;
  }
  return s;
}
export function normQuery(q: string): string { return String(q || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }

/** 本文の中の、探す文字の場所 (元の本文の [始まり, 長さ])。max 件まで */
export function findAll(text: string, query: string, max = 1000): [number, number][] {
  const q = normQuery(query);
  if (!q) return [];
  if (!normText(text).includes(q)) return [];   // 【追加 0.2101】当たりが無ければ位置の表を作らない
  const { s, map, end } = normWithMap(text);
  const out: [number, number][] = [];
  let at = s.indexOf(q);
  while (at >= 0 && out.length < max) {
    const a = map[at], b = end[at + q.length - 1];
    out.push([a, b - a]);
    at = s.indexOf(q, at + q.length);
  }
  return out;
}

/** 見つけた所の前後 ctx 文字を添えた抜き出し。改行・続く空白は 1 つの空白にし、切った側に … を付ける */
export function snippet(text: string, start: number, len: number, ctx = 24): { before: string; hit: string; after: string } {
  const flat = (v: string) => v.replace(/\s+/g, ' ');
  const a = Math.max(0, start - ctx), b = Math.min(text.length, start + len + ctx);
  return {
    before: (a > 0 ? '…' : '') + flat(text.slice(a, start)).replace(/^ /, ''),
    hit: flat(text.slice(start, start + len)),
    after: flat(text.slice(start + len, b)).replace(/ $/, '') + (b < text.length ? '…' : '')
  };
}

/** XML の文字参照を戻す (範囲の外の番号はそのまま残す)。【変更 0.1151】common/office-diff も使う */
export const decodeXmlEntities = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
  const k = e.toLowerCase();
  if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
  const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : m;
});
/** 【追加 0.1871】段落 (<ns:p>) ごとの文字 (<ns:t> をつなぐ)。入れ子の段落は別の段落にし、段落の始まりの順に返す。空の段落は除く。
 *  tab: <ns:tab/> を \t にする (Word)。common/office-diff の docxParagraphs と pptxSlideText が使う */
export function xmlParagraphs(xml: string, ns: string, tab: boolean): string[] {
  // 1: 段落の始まり (2: 空の段落の /)・3: 段落の終わり・4: 文字・5: タブ
  const re = new RegExp('(<' + ns + ':p(?=[\\s/>])[^>]*?(/)?>)|(</' + ns + ':p>)|<' + ns + ':t(?:\\s[^>]*)?>([^<]*)</' + ns + ':t>|(<' + ns + ':tab/>)', 'g');
  const done: { at: number; text: string }[] = [];
  const open: { at: number; buf: string[] }[] = [];
  const close = (p: { at: number; buf: string[] } | undefined) => { if (p) { const t = p.buf.join('').trim(); if (t) done.push({ at: p.at, text: t }); } };
  for (const m of xml.matchAll(re)) {
    if (m[1]) { if (!m[2]) open.push({ at: m.index!, buf: [] }); }   // 空の段落 (<w:p/>) は数えない
    else if (m[3]) close(open.pop());
    else if (open.length) open[open.length - 1].buf.push(m[5] ? (tab ? '\t' : '') : decodeXmlEntities(m[4]));
  }
  while (open.length) close(open.pop());   // 途中で切れた XML の閉じていない段落
  return done.sort((a, b) => a.at - b.at).map(d => d.text);
}
/** PowerPoint のスライドの XML の文字 (段落ごとに改行)。
 *  【変更 0.1871】段落の読み方を xmlParagraphs に (Word と同じ)。0.1870 までは「<a:p から次の </a:p> まで」で、
 *  空の段落 (<a:p/>) があると次の段落とつながって 1 行になり、属性付きの <a:t> の文字を拾わなかった (33 回目のレビュー R3) */
export function pptxSlideText(xml: string): string {
  return xmlParagraphs(String(xml || ''), 'a', false).join('\n');
}
/** ppt/slides/slideN.xml の名前を N の順に */
export function pptxSlideNames(names: string[]): string[] {
  return names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
}
