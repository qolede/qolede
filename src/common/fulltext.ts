// =================================================================================================
// 【追加 0.1069】本文で探す (他の電子納品ビューアにある機能_1011 の A5・E2、通しの実装計画の #49b) の、画面に触らない部分。
//   ・探す文字と本文は、全角・半角 (NFKC)、大文字・小文字、空白・改行の違いを見ないで比べる。
//     見つけた所は、元の本文の何文字目からいくつか (PDF の印を付けるため) で返す。
//   ・前後の文字を少し添えた抜き出し (結果の一覧に出す)。
//   ・Word (word/document.xml)・PowerPoint (ppt/slides/slideN.xml) の XML から本文を拾う (Excel は common/office-diff の xlsxCells)。
// =================================================================================================

/** 比べるための形にした本文と、その 1 文字ずつが元の本文の何文字目か */
export function normWithMap(text: string): { s: string; map: number[]; end: number[] } {
  let s = '';
  const map: number[] = [], end: number[] = [];   // end: その文字の元の終わり (次の文字の始まり)
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    let ch = src[i];
    const c = ch.charCodeAt(0);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < src.length) ch += src[i + 1];   // サロゲートの組
    // 半角カナの濁点・半濁点 (ｶﾞ) と結合用の濁点は前の文字と 1 つにして直す (1 文字ずつ直すと カ゛ になり ガ で見つからない)
    while (i + ch.length < src.length && /[\uFF9E\uFF9F\u3099\u309A]/.test(src[i + ch.length])) ch += src[i + ch.length];
    const n = ch.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    for (let k = 0; k < n.length; k++) { s += n[k]; map.push(i); end.push(i + ch.length); }   // s の 1 単位 (UTF-16) ごとに 1 つ
    i += ch.length - 1;
  }
  return { s, map, end };
}
export function normQuery(q: string): string { return String(q || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }

/** 本文の中の、探す文字の場所 (元の本文の [始まり, 長さ])。max 件まで */
export function findAll(text: string, query: string, max = 1000): [number, number][] {
  const q = normQuery(query);
  if (!q) return [];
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
/** PowerPoint のスライドの XML の文字 (段落ごとに改行) */
export function pptxSlideText(xml: string): string {
  const out: string[] = [];
  for (const p of String(xml || '').matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)) {
    const t = [...p[0].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => decodeXmlEntities(m[1])).join('');
    if (t.trim()) out.push(t);
  }
  return out.join('\n');
}
/** ppt/slides/slideN.xml の名前を N の順に */
export function pptxSlideNames(names: string[]): string[] {
  return names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
}
