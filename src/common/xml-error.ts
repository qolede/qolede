// 【追加 0.1931】XML の読み取りの誤り (ブラウザーが DOMParser の結果に入れる <parsererror>) を見分け、知らせの文にする小さな部品。ほかの分野を import しない。
// 0.1911 までは 20 か所ほどが doc.getElementsByTagName('parsererror').length をそれぞれ書き、データツリー (Xml.errorNs) と
// Office (prelude の xmlBroken) の 2 か所だけが名前空間で見分けていた。名前で見るだけだと、正しい XML の中の「parsererror」という名前の
// 要素まで誤りと見る (0.653 のレビューの X44 と同じ)。ここに集めて名前空間で見分ける (36 回目のレビュー RF1)。
// 理由の文も直した (R1): Chromium の parsererror の textContent は改行の無い 1 続きで
//   "This page contains the following errors:error on line 3 at column 13: Entity too bigBelow is a rendering of the page up to the first error."
// となるため、0.1911 までは理由の後ろに「Below is a rendering …」が付いたり (データツリー)、英語の前置きごと出たり (簡易整合確認) していた。
// 中の <div> (誤りの本文) だけを読む。
import { clipText } from './text-clip';   // 【追加 0.1971】

let errNs: string | null | undefined;

/** ブラウザーが parsererror を入れる名前空間 (わざと壊した XML を読んで調べる。分からなければ null = 名前だけで見る) */
export function xmlErrorNs(): string | null {
  if (errNs === undefined) {
    try { const pe = new DOMParser().parseFromString('<', 'application/xml').getElementsByTagName('parsererror')[0]; errNs = pe ? pe.namespaceURI : null; }
    catch { errNs = null; }
  }
  return errNs ?? null;
}

/** ブラウザーが入れた parsererror の要素 (無ければ null)。Chromium は壊れた所までの木を残して parsererror を足す */
export function xmlParserError(doc: Document | null | undefined): Element | null {
  if (!doc) return null;
  const ns = xmlErrorNs();
  for (const e of Array.from(doc.getElementsByTagName('parsererror'))) if (ns === null || e.namespaceURI === ns) return e;
  return null;
}

/** XML として壊れているか (parsererror があるか、根の要素が無いか) */
export function xmlBroken(doc: Document | null | undefined): boolean {
  return !doc || !doc.documentElement || !!xmlParserError(doc);
}

// 【追加 0.8771】ブラウザーの XML の読み取りの理由 (英語) のよくあるものに日本語を添える (原文は括弧の中に残す)。0.8761 までは
//   切れた LandXML で「60805 行 2 桁: Unexpected end of stream: still inside the root element」と英語だけが出て、切れていると分からなかった。
//   Chromium 158 の読み取り (Unexpected …) と、それより前・Firefox の libxml2 系 (Premature end of data …) の両方
const XML_REASON_JA: [RegExp, string][] = [
  [/^Unexpected end of stream: still inside the root element|^Premature end of data|^EndTag: '<\/' not found/i, 'ファイルが途中で終わっています (要素が閉じていません。途中で切れているかもしれません)'],
  [/^Unexpected end of stream: no root element|^Document is empty|^Start tag expected|^no element found/i, '要素がありません (空か、XML ではありません)'],
  [/^Unexpected end of stream|^unclosed token/i, 'ファイルが途中で終わっています'],
  [/^Unexpected closing tag|^Opening and ending tag mismatch|^mismatched tag/i, '開きタグと閉じタグが合いません'],
  [/^Unexpected entity|^Entity '[^']*' not defined|^undefined entity/i, '定義されていない実体参照 (&名前;) があります'],
  [/^Attribute '?[^ ']*'? (?:is )?redefined|^duplicate attribute/i, '同じ属性が 2 度書かれています'],
  [/^Invalid character|^PCDATA invalid Char value|^not well-formed \(invalid token\)|^Char 0x[0-9A-F]+ out of allowed range/i, 'XML で使えない文字があります'],
  [/^Unexpected characters outside the root element|^Extra content at the end of the document|^junk after document element/i, '根の要素の外に文字や要素があります'],
  [/prefix is unbound|^Namespace prefix .* is not defined|^unbound prefix/i, '名前空間の接頭辞が宣言されていません'],
  [/^Unexpected token|^not well-formed|^attributes construct error|^StartTag: invalid element name|^error parsing attribute name/i, '書き方の誤りです (その位置に置けない字があります)'],   // 【追加 0.8791】
  [/^Entity too big|^Detected an entity reference loop|^Maximum entity amplification/i, '実体の展開が大きすぎます'],
];
/** 理由 (英語) に日本語を添える。知らない理由はそのまま */
export function xmlReasonJa(reason: string): string {
  for (const [re, ja] of XML_REASON_JA) if (re.test(reason)) return ja + ' (' + reason + ')';
  return reason;
}

/** 誤りの理由の文。「3 行 13 桁: Entity too big」の形 (行・桁が取れなければ理由だけ)。max で長さを切る (サロゲートの片割れは残さない) */
export function xmlErrorText(pe: Element | null, max = 200): string {
  if (!pe) return '';
  // Chromium: <h3>…</h3><div>error on line L at column C: 理由</div><h3>…</h3>。Firefox は本文が直に入り <sourcetext> が付く
  const div = Array.from(pe.children).find(c => c.localName === 'div');
  let t = (div ? div.textContent : Array.from(pe.childNodes).filter(n => n.nodeType === 3).map(n => n.nodeValue).join(' ') || pe.textContent) || '';
  t = t.replace(/\s+/g, ' ').trim();
  const m = /line (\d+) at column (\d+):\s*(.*)$/.exec(t) || /^(?:XML Parsing Error:\s*)?(.*?)\s*Location:.*?Line Number (\d+), Column (\d+)/.exec(t);
  let out: string;
  if (m && /^\d+$/.test(m[1])) out = m[1] + ' 行 ' + m[2] + ' 桁: ' + xmlReasonJa(m[3].trim());
  else if (m) out = m[2] + ' 行 ' + m[3] + ' 桁: ' + xmlReasonJa(m[1].trim());
  else out = t.replace(/^This page contains the following errors:\s*/, '').replace(/\s*Below is a rendering of the page up to the first error\.?$/, '');
  out = out || 'XML として読み取れません';
  return clipText(out, max);   // 【変更 0.1971】common/text-clip (同じ働きの写しだった)
}

/** 試験用: 名前空間の見分けを決め打ちにする (undefined で調べ直す) */
export function setXmlErrorNsForTest(ns: string | null | undefined) { errNs = ns; }
