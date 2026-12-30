// =================================================================================================
// 【追加 0.9031】EPUB の XML を rust/kernels (book/epub_xml.rs) で読む所。作者の依頼「EPUB の処理を Rust/WebAssembly に安全に移す」(2026-12-18)。
//
// ・kernelXmlTree: 目録 (OPF)・container.xml・encryption.xml・目次 (NCX・nav.xhtml)・表紙を探す最初の章を、DOMParser の代わりに
//   部品で読み、要素の木 (XmlDoc・XmlEl) にする。XmlEl は epub-read が使う Element の所 (localName・nodeName・children・
//   getElementsByTagName('*')・getAttribute・getAttributeNS・attributes・textContent) だけを、DOM と同じ値で持つ。
//   値を読むだけなので、画面には入れない (画面に出す本文は今までどおり epub-view が DOMParser で読み、DOMPurify で消毒する)。
// ・kernelEpubText: 本文で探す用の章の文字 (EpubBook.texts)。DOM を作らずに取り出す。
//
// 部品は、確かに DOMParser と同じに読める整形式の XML だけを読み、ほか (壊れた XML、&nbsp; などの実体参照、DOCTYPE の内部サブセット
// など) は「読まない」を返す。そのとき・部品が使えないときは null を返し、呼んだ側は前の DOMParser の道で読む (誤りの文も前のまま)。
// 前と同じ値になることは tests/unit/epub-9031.test.ts と、Chrome の DOMParser と比べる tests/regress/epub-wasm-compare.mjs で確かめる。
// =================================================================================================
import { withKernels } from '../../../common/wasm/kernels';

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });   // 【変更 0.9761】ignoreBOM: 本文の文字が U+FEFF で始まるとき消さない (0.9753 までは消えて DOM の道と違った)
const enc = new TextEncoder();

type Node = XmlEl | string;   // 要素か文字
interface XmlAttr { name: string; localName: string; namespaceURI: string | null; value: string }   // 属性 1 つ
const localOf = (q: string) => { const i = q.indexOf(':'); return i < 0 ? q : q.slice(i + 1); };   // 名前から接頭辞を除く

/* 部品で読んだ要素 (DOM の Element のうち、EPUB の目録・目次を読むのに使う所だけ) */
export class XmlEl {
  readonly nodeName: string;
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly attributes: XmlAttr[];
  readonly kids: Node[];
  private _children: XmlEl[] | null = null;
  private _text: string | null = null;
  constructor(raw: unknown[]) {
    this.nodeName = raw[0] as string;
    this.localName = localOf(this.nodeName);
    this.namespaceURI = raw[1] as string | null;
    const a = raw[2] as (string | null)[];
    this.attributes = [];
    for (let i = 0; i + 2 < a.length; i += 3) {
      const name = a[i] as string;
      this.attributes.push({ name, localName: localOf(name), namespaceURI: a[i + 1], value: a[i + 2] as string });
    }
    this.kids = [];
    for (let i = 3; i < raw.length; i++) {
      const c = raw[i];
      this.kids.push(typeof c === 'string' ? c : new XmlEl(c as unknown[]));
    }
  }
  /* 子の要素 (文字は除く) */
  get children(): XmlEl[] { return this._children ??= this.kids.filter((c): c is XmlEl => typeof c !== 'string'); }
  /* 子孫の文字をつないだもの (注釈・処理命令は入っていない) */
  get textContent(): string {
    if (this._text === null) {
      let s = '';
      for (const c of this.kids) s += typeof c === 'string' ? c : c.textContent;
      this._text = s;
    }
    return this._text;
  }
  /* 書かれたままの名前で引く (XML の文書なので大文字・小文字を区別する) */
  getAttribute(name: string): string | null {
    for (const a of this.attributes) if (a.name === name) return a.value;
    return null;
  }
  getAttributeNS(ns: string | null, local: string): string | null {   // 名前空間 ns の属性 local の値 (無ければ null)
    const n = ns || null;
    for (const a of this.attributes) if (a.namespaceURI === n && a.localName === local) return a.value;
    return null;
  }
  /* '*' だけ: 子孫の要素を文書の順に (自分は入れない。DOM と同じ) */
  getElementsByTagName(name: string): XmlEl[] {
    const out: XmlEl[] = [];
    const walk = (e: XmlEl) => { for (const c of e.kids) if (typeof c !== 'string') { if (name === '*' || c.nodeName === name) out.push(c); walk(c); } };   // 子孫をたどって、名前の合う要素を集める
    walk(this);
    return out;
  }
}
/* 部品で読んだ文書。getElementsByTagName('*') は根の要素も入れる (DOM の Document と同じ) */
export class XmlDoc {
  readonly documentElement: XmlEl;
  constructor(root: XmlEl) { this.documentElement = root; }
  getElementsByTagName(name: string): XmlEl[] {   // 名前が name の要素の並び (根も含む)
    const r = this.documentElement;
    return (name === '*' || r.nodeName === name ? [r] : []).concat(r.getElementsByTagName(name));
  }
}

/* UTF-8 にして部品に渡し、状態と結果の文字を返す。部品が使えない・止まったときは null */
function call(fn: 'epub_tree' | 'epub_text', src: string): { st: number; out: string } | null {
  try {
    return withKernels((k, put) => {
      const p = put(enc.encode(src));
      const st = k[fn](p.ptr, p.len) >>> 0;
      const ptr = k.result_ptr() >>> 0, len = k.result_len() >>> 0;
      const out = st === 0 && len ? utf8.decode(new Uint8Array(k.memory.buffer, ptr, len)) : '';
      k.result_clear();
      return { st, out };
    });
  } catch {
    return null;   // 部品が無い (古い環境)・止まった: 前の道で読む
  }
}

/* XML を部品で読む。読まないもの (DOMParser と違うかもしれない形) は null (呼んだ側は DOMParser で読む) */
export function kernelXmlTree(src: string): XmlDoc | null {
  const r = call('epub_tree', src);
  if (!r || r.st !== 0) return null;
  return new XmlDoc(new XmlEl(JSON.parse(r.out) as unknown[]));
}

/*
 * 本文で探す用の章の文字 (空白を詰める前)。body の中の文字を、rt・rp・script・style を除き、p・br・div・li の終わりに改行を足してつなぐ。
 * body が無ければ ''、部品が読まないものは null (呼んだ側は DOM で読む)
 */
export function kernelEpubText(src: string): string | null {
  const r = call('epub_text', src);
  if (!r || (r.st !== 0 && r.st !== 2)) return null;
  return r.st === 2 ? '' : r.out;
}
