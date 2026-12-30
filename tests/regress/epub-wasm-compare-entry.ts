// 【追加 0.9031】epub-wasm-compare.mjs が Chrome の中で動かす所 (rolldown でまとめる)。
// 部品 (rust/kernels の epub.rs) の読みと、Chrome の DOMParser の読み (0.9030 までの道) を比べる。
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';
import { kernelEpubText, kernelXmlTree, XmlEl } from '../../src/app/formats/ebook/epub-xml';
import { EpubBook } from '../../src/app/formats/ebook/epub-read';
import { EpubBook as RefBook, elementsNamed } from '../unit/ref/epub-read-ts';
import { xmlParserError } from '../../src/common/text/xml-error';

type Tree = [string, string | null, (string | null)[], ...unknown[]];
/** DOM の要素を部品の木と同じ形に (つながった文字は 1 つ。注釈・処理命令は除く) */
function domTree(e: Element): Tree {
  const attrs: (string | null)[] = [];
  for (const a of Array.from(e.attributes)) attrs.push(a.name, a.namespaceURI, a.value);
  const out: Tree = [e.nodeName, e.namespaceURI, attrs];
  let t: string | null = null;
  for (const c of Array.from(e.childNodes)) {
    if (c.nodeType === 3 || c.nodeType === 4) { t = (t ?? '') + (c as Text).data; continue; }
    if (c.nodeType !== 1) continue;
    if (t !== null) { out.push(t); t = null; }
    out.push(domTree(c as Element));
  }
  if (t !== null && t !== '') out.push(t);
  return out;
}
function kTree(e: XmlEl): Tree {
  const attrs: (string | null)[] = [];
  for (const a of e.attributes) attrs.push(a.name, a.namespaceURI, a.value);
  return [e.nodeName, e.namespaceURI, attrs, ...e.kids.map(c => typeof c === 'string' ? c : kTree(c))];
}
/** 0.9030 までの本文で探す文字 (DOM の道) */
function domText(src: string): string | null {
  const doc = RefBook.parseContent(src);
  const body = elementsNamed(doc, 'body')[0];
  if (!body) return '';
  for (const x of elementsNamed(body, 'rt').concat(elementsNamed(body, 'rp'), elementsNamed(body, 'script'), elementsNamed(body, 'style'))) if (x.parentNode) x.parentNode.removeChild(x);
  for (const x of elementsNamed(body, 'p').concat(elementsNamed(body, 'br'), elementsNamed(body, 'div'), elementsNamed(body, 'li'))) x.appendChild(doc.createTextNode('\n'));
  return body.textContent || '';
}

const w = window as any;
w.provide = (b64: string) => provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>);
/** 1 つの XML を比べる。返り: 'bail' (部品は読まない) | 'ok' | 違いの説明 */
w.cmpOne = (src: string): string => {
  const k = kernelXmlTree(src);
  const kt = kernelEpubText(src);
  if (!k) return kt === null ? 'bail' : 'NG: 木は読まないのに文字は読んだ';
  if (kt === null) return 'NG: 木は読んだのに文字は読まない';
  const want = JSON.stringify(kTree(k.documentElement));
  for (const mime of ['application/xml', 'application/xhtml+xml'] as const) {
    const d = new DOMParser().parseFromString(src, mime);
    if (xmlParserError(d) || !d.documentElement) return 'NG: ' + mime + ' は壊れていると読むのに部品は読んだ';
    const got = JSON.stringify(domTree(d.documentElement));
    if (got !== want) return 'NG: ' + mime + ' の木が違う\n部品 ' + want.slice(0, 400) + '\nDOM  ' + got.slice(0, 400);
    const tc = d.documentElement.textContent || '';
    if (tc !== k.documentElement.textContent) return 'NG: textContent が違う';
  }
  const dt = domText(src);
  if (dt !== kt) return 'NG: 本文で探す文字が違う\n部品 ' + JSON.stringify(kt).slice(0, 300) + '\nDOM  ' + JSON.stringify(dt).slice(0, 300);
  return 'ok';
};
/** 本を新旧で開いて比べる */
w.cmpBook = async (b64: string): Promise<string> => {
  const file = new Blob([base64ToBytes(b64) as BlobPart]);
  const run = async (B: typeof EpubBook | typeof RefBook) => {
    try {
      const b = await B.open(file);
      const pkg = { ...b.pkg, items: Array.from(b.pkg.items.entries()), byPath: Array.from(b.pkg.byPath.entries()) };
      const cover = await b.cover();
      // 【修正】キーを並べ替えて比べる (今の読みは pkg のキーの順が違うだけで、前は中身が同じでも違いに数えた)
      const sorted = (_: string, v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x < y ? -1 : 1)) : v;
      return JSON.stringify({ pkg, toc: b.toc, notes: b.notes, ob: Array.from(b.obfuscated), texts: await b.texts(1e7), cover: cover ? [cover.type, cover.size] : null }, sorted);
    } catch (e) { return 'ERR ' + (e as Error).constructor.name + ' ' + (e as Error).message; }
  };
  const a = await run(RefBook), b = await run(EpubBook);
  return a === b ? 'ok' : 'NG\n前 ' + a.slice(0, 600) + '\n今 ' + b.slice(0, 600);
};
/** 速さ: 同じ文字を n 回読む (ミリ秒) */
w.bench = (src: string, n: number) => {
  const time = (f: () => void) => { f(); const t0 = performance.now(); for (let i = 0; i < n; i++) f(); return (performance.now() - t0) / n; };
  const domOpf = () => { const d = new DOMParser().parseFromString(src, 'application/xml'); elementsNamed(d, 'item').forEach(e => e.getAttribute('href')); d.documentElement.textContent; };
  const kOpf = () => { const d = kernelXmlTree(src)!; elementsNamed(d, 'item').forEach(e => e.getAttribute('href')); d.documentElement.textContent; };
  return { domTree: time(domOpf), kernelTree: time(kOpf), domText: time(() => domText(src)), kernelText: time(() => kernelEpubText(src)) };
};
