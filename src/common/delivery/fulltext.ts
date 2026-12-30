// =================================================================================================
// 【追加 0.1069】本文で探す (他の電子納品ビューアにある機能_1011 の A5・E2、通しの実装計画の #49b) の、画面に触らない部分。
//   ・探す文字と本文は、全角・半角 (NFKC)、大文字・小文字、空白・改行の違いを見ないで比べる。
//     見つけた所は、元の本文の何文字目からいくつか (PDF の印を付けるため) で返す。
//   ・前後の文字を少し添えた抜き出し (結果の一覧に出す)。
//   ・Word (word/document.xml)・PowerPoint (ppt/slides/slideN.xml) の XML から本文を拾う (Excel は common/delivery/office-diff の xlsxCells)。
// =================================================================================================

import { takeJson, utf16Bytes, withKernels } from '../wasm/kernels';   // 【追加 0.11973】

// 【変更 0.2101】1 文字ずつ normalize・toLowerCase・正規表現を呼ばず、ASCII はその場で直し、ほかの文字は直した結果を覚えて使い回す
//   (42 回目のレビュー R2)。結果は 0.2091 までと同じ (tests/unit/review-2101.test.ts が前の写しと比べる)。本文で探す (S) で、覚えた本文を
//   探し直すときも毎回この直しが走り、本文 600 万字で 0.8 秒かかっていた (→ 0.18 秒)。当たりの無い本文は位置の表を作らない (findAll)
const NORM_MEMO = new Map<string, string>();
const NORM_MEMO_MAX = 65536;   // 覚える文字の種類の上限 (超えたら覚えずに直す)
/* 半角カナの濁点・半濁点と結合用の濁点・半濁点 (前の文字と 1 つにして直す) */
const isSoundMark = (c: number) => c === 0xFF9E || c === 0xFF9F || c === 0x3099 || c === 0x309A;
/* 1 文字 (サロゲートの組・後ろの濁点を含む) を比べる形に。ASCII の 1 文字は呼ぶ側で直す */
function normChar(ch: string): string {
  let n = NORM_MEMO.get(ch);
  if (n === undefined) {
    n = ch.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    if (NORM_MEMO.size < NORM_MEMO_MAX) NORM_MEMO.set(ch, n);
  }
  return n;
}
/* 【追加 0.4881】NFKC・小文字にしても変わらない、よく出る文字 (ひらがな・カタカナ・CJK 統合漢字の基本の範囲)。表を引かずにそのまま足す。
 *  U+309B・U+309C (濁点・半濁点の文字) と U+3000 (全角の空白) は変わるので入れない */
const isPlainCjk = (c: number) => (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3041 && c <= 0x3096) || (c >= 0x30A1 && c <= 0x30FA) || c === 0x30FC;
/* i から始まる 1 文字の長さ (サロゲートの組・後ろに続く濁点を含む) */
function unitLen(src: string, i: number): number {
  const L = src.length, c = src.charCodeAt(i);
  let len = c >= 0xD800 && c <= 0xDBFF && i + 1 < L ? 2 : 1;
  while (i + len < L && isSoundMark(src.charCodeAt(i + len))) len++;
  return len;
}
/* 【追加 0.4881】src の i 文字目から、limit 文字目を越えるまでの 1 文字ずつを比べる形にして足す (s は呼ぶ側でつなぐ)。返り値は次に読む位置。
 *  normWithMap と findAll の塊ごとの読みが分け合う */
function normRangeMapped(src: string, i: number, limit: number, map: number[], end: number[]): { s: string; next: number } {
  let s = '';
  for (; i < limit; i++) {
    const c = src.charCodeAt(i);
    const len = unitLen(src, i);
    if (len === 1 && c < 0x80) {   // ASCII: NFKC は変えない。空白 (\t\n\v\f\r と空白) は除き、大文字は小文字に
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      s += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : src[i];
      map.push(i); end.push(i + 1);
      continue;
    }
    if (len === 1 && isPlainCjk(c)) { s += src[i]; map.push(i); end.push(i + 1); continue; }   // 【追加 0.4881】
    const n = normChar(len === 1 ? src[i] : src.slice(i, i + len));
    for (let k = 0; k < n.length; k++) { map.push(i); end.push(i + len); }   // s の 1 単位 (UTF-16) ごとに 1 つ
    s += n;
    i += len - 1;
  }
  return { s, next: i };
}
/* 比べるための形にした本文と、その 1 文字ずつが元の本文の何文字目か */
export function normWithMap(text: string): { s: string; map: number[]; end: number[] } {
  const src = String(text || '');
  const map: number[] = [], end: number[] = [];   // end: その文字の元の終わり (次の文字の始まり)
  const { s } = normRangeMapped(src, 0, src.length, map, end);
  return { s, map, end };
}
/* 【追加 0.12134】比べる形にしても変わらない字 (後ろに濁点が続かなければ)。続きはまとめて写せる */
const isSameChar = (c: number) => c < 0x80 ? !(c === 32 || (c >= 9 && c <= 13) || (c >= 65 && c <= 90)) : isPlainCjk(c) || c === 0x3001 || c === 0x3002;
/* 【追加 0.2101】normWithMap の s だけ (位置の表を作らない)。
 *  【変更 0.12134】変わらない字は 1 字ずつ足さず、続きをまとめて写す (漢字かな交じりの本文で 2〜3 倍速い。結果は同じ) */
export function normText(text: string): string {
  let s = '', from = 0;
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (isSameChar(c) && !isSoundMark(src.charCodeAt(i + 1))) continue;
    if (from < i) s += src.slice(from, i);
    const len = unitLen(src, i);
    if (len === 1 && c < 0x80) {
      if (!(c === 32 || (c >= 9 && c <= 13))) s += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : src[i];
    } else if (len === 1 && isPlainCjk(c)) s += src[i];
    else { s += normChar(len === 1 ? src[i] : src.slice(i, i + len)); i += len - 1; }
    from = i + 1;
  }
  return from === 0 ? src : s + src.slice(from);
}
export function normQuery(q: string): string { return String(q || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }   // 探す文字をそろえる (NFKC・小文字・空白なし)

/* 【追加 0.4881】findAll が一度に比べる形にする元の文字の数 */
const FIND_CHUNK = 1 << 16;
/* 本文の中の、探す文字の場所 (元の本文の [始まり, 長さ])。max 件まで
 *  【変更 0.4881】本文を FIND_CHUNK 字ずつの塊に分けて直し、max 件見つけたらやめる (84 回目のコード全体レビュー、速さ 2/2)。
 *  0.4861 までは当たりがあると本文の全体を直して位置の表 (1 字に 2 つの数) を作っていた。本文で探す (S) で 44 MB の文字のファイルに
 *  当たると、表を作る片付けで 5〜6 秒止まった。結果は同じ: 塊の境をまたぐ当たりのため、前の塊の終わりの (探す文字の長さ - 1) 字を
 *  次の塊の頭に残して探し、探し始める位置 (前の当たりの終わり) は直した文字の通し番号で持つ */
export function findAll(text: string, query: string, max = 1000): [number, number][] {
  const it = findAllSteps(text, query, max);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
/* 【追加 0.4881】findAll を塊ごとに区切って進める形。塊を 1 つ調べるたびに止まる (呼ぶ側が手を離せる)。終わると見つけた所を返す */
export function* findAllSteps(text: string, query: string, max = 1000): Generator<void, [number, number][], void> {
  const q = normQuery(query);
  if (!q || max <= 0) return [];
  const src = String(text || '');
  if (src.length <= FIND_CHUNK && !normText(src).includes(q)) return [];   // 【追加 0.2101】当たりが無ければ位置の表を作らない (短い本文)
  const out: [number, number][] = [];
  const keep = q.length - 1;
  let s = '', map: number[] = [], end: number[] = [];
  let base = 0;      // s の頭の、直した文字の通し番号
  let from = 0;      // 次に探し始める通し番号 (前の当たりの終わり)
  let i = 0;
  while (i < src.length && out.length < max) {
    const r = normRangeMapped(src, i, Math.min(src.length, i + FIND_CHUNK), map, end);
    i = r.next;
    s += r.s;
    let at = s.indexOf(q, Math.max(0, from - base));
    while (at >= 0 && out.length < max) {
      const a = map[at], b = end[at + q.length - 1];
      out.push([a, b - a]);
      from = base + at + q.length;
      at = s.indexOf(q, at + q.length);
    }
    // 塊の終わりの (探す文字の長さ - 1) 字だけを残す (それより前で始まる当たりは、この塊の中で探し終えている)
    const cut = Math.max(0, s.length - keep);
    if (cut > 0) { s = s.slice(cut); map = map.slice(cut); end = end.slice(cut); base += cut; }
    if (i < src.length && out.length < max) yield;
  }
  return out;
}

/* 【追加 0.13431】字をそのままの形で探す (全角・半角などをそろえない)。返り値は findAll と同じ [位置, 長さ] */
export function findExact(text: string, query: string, max = 200): [number, number][] {
  const out: [number, number][] = [];
  if (!query) return out;
  for (let i = text.indexOf(query); i >= 0 && out.length < max; i = text.indexOf(query, i + query.length)) out.push([i, query.length]);
  return out;
}

/* 見つけた所の前後 ctx 文字を添えた抜き出し。改行・続く空白は 1 つの空白にし、切った側に … を付ける */
export function snippet(text: string, start: number, len: number, ctx = 24): { before: string; hit: string; after: string } {
  const flat = (v: string) => v.replace(/\s+/g, ' ');   // 続く空白を 1 つにする
  const a = Math.max(0, start - ctx), b = Math.min(text.length, start + len + ctx);
  return {
    before: (a > 0 ? '…' : '') + flat(text.slice(a, start)).replace(/^ /, ''),
    hit: flat(text.slice(start, start + len)),
    after: flat(text.slice(start + len, b)).replace(/ $/, '') + (b < text.length ? '…' : '')
  };
}

// 【削除 0.11973】decodeXmlEntities は部品の中だけで使う (chalkboard.rs の decode_ents)
/* 【追加 0.1871】段落 (<ns:p>) ごとの文字 (<ns:t> をつなぐ)。入れ子の段落は別の段落にし、段落の始まりの順に返す。空の段落は除く。
 *  tab: <ns:tab/> を \t にする (Word)。common/delivery/office-diff の docxParagraphs と pptxSlideText が使う */
export function xmlParagraphs(xml: string, ns: 'a' | 'w', tab: boolean): string[] {
  return withKernels((k, put) => { k.xml_paras(put(utf16Bytes(xml)).ptr, xml.length, ns.charCodeAt(0), tab ? 1 : 0); return takeJson(k); });   // 【変更 0.11973】rust/kernels の text_calc.rs
}
/* PowerPoint のスライドの XML の文字 (段落ごとに改行)。
 *  【変更 0.1871】段落の読み方を xmlParagraphs に (Word と同じ)。0.1870 までは「<a:p から次の </a:p> まで」で、
 *  空の段落 (<a:p/>) があると次の段落とつながって 1 行になり、属性付きの <a:t> の文字を拾わなかった (33 回目のレビュー R3) */
export function pptxSlideText(xml: string): string {
  return xmlParagraphs(String(xml || ''), 'a', false).join('\n');
}
/* ppt/slides/slideN.xml の名前を N の順に */
export function pptxSlideNames(names: string[]): string[] {
  return names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
}
