// 【追加 0.9840】0.9839 の src/office-core/wordml.ts を凍結したもの (Word 2003 の XML の組み直しを rust/kernels/src/wordml.rs に移した版と突き合わせる)
// =================================================================================================
// 【追加 0.1138】Word 2003 の「XML 文書」(WordprocessingML 2003。<w:wordDocument>、拡張子 .xml) を docx に組み直して開く
//
// Word 2003 の XML は、Word 2007 以降の docx (WordprocessingML) の元になった形で、要素の名前の大半が同じ
// (w:p・w:r・w:t・w:pPr・w:rPr・w:tbl・w:styles など)。違う所だけを直して docx の部品を作り、ZIP (圧縮しない) に入れて
// docx と同じ表示 (表示用ライブラリ、使えなければ内蔵の読み取り) で開く。
//   ・名前空間 http://schemas.microsoft.com/office/word/2003/wordml → …/wordprocessingml/2006/main
//   ・本文は wx:sect・wx:sub-section で包まれる (外す)。wx: (表示のための補助の情報。番号の文字など) は捨てる
//   ・属性の名前の書き方 (w:h-ansi → w:hAnsi、w:line-rule → w:lineRule、w:fareast → w:eastAsia)、w:vmerge → w:vMerge など
//   ・箇条書き: w:lists の w:listDef → numbering.xml の w:abstractNum、w:list (w:ilst) → w:num、段落の w:listPr → w:numPr。
//     番号の種類は数 (w:nfc) → 名前 (w:numFmt)
//   ・画像: w:pict の w:binData (base64) → word/media の部品。v:imagedata の src (wordml://…) → r:id
//   ・リンク: w:hlink (w:dest) → w:hyperlink (r:id。外への関係)
//   ・脚注・文末脚注は本文の中に書かれる (w:footnote) → footnotes.xml・endnotes.xml と w:footnoteReference
//   ・ヘッダー・フッターは w:sectPr の中に書かれる (w:hdr・w:ftr) → header*.xml・footer*.xml と w:headerReference
//   ・変更履歴 (aml:annotation): 挿入は中身を残し、削除・コメント・ブックマークは捨てる
//   ・文書のプロパティ (o:DocumentProperties) → docProps/core.xml
// 0.1137 までは、ただの XML として木で出していた。
// =================================================================================================
import { OfficeError, parseXml } from '../../../src/office-core/common/prelude';
import { decodeXmlBytes } from '../../../src/common/text/encoding';   // 【変更 0.1563】0.1562 までは prelude の (BOM だけを見て宣言の encoding を見ない) もの
import { base64ToBytes } from '../../../src/common/wasm/base64';   // 【追加 0.1821】
import { partsToZip } from '../../../src/office-core/ooxml/flat-opc';
import type { FlatPart } from '../../../src/office-core/ooxml/flat-opc';

const W03 = 'http://schemas.microsoft.com/office/word/2003/wordml';
const W06 = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WX = 'http://schemas.microsoft.com/office/word/2003/auxHint';
const AML = 'http://schemas.microsoft.com/aml/2001/core';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';

/** 番号の種類 (w:nfc の数。MS-DOC の nfc と同じ並び) → docx の w:numFmt の名前 */
const NFC = ['decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter', 'ordinal', 'cardinalText', 'ordinalText', 'hex', 'chicago',
  'ideographDigital', 'japaneseCounting', 'aiueo', 'iroha', 'decimalFullWidth', 'decimalHalfWidth', 'japaneseLegal', 'japaneseDigitalTenThousand',
  'decimalEnclosedCircle', 'decimalFullWidth2', 'aiueoFullWidth', 'irohaFullWidth', 'decimalZero', 'bullet', 'ganada', 'chosung',
  'decimalEnclosedFullstop', 'decimalEnclosedParen', 'decimalEnclosedCircleChinese', 'ideographEnclosedCircle', 'ideographTraditional',
  'ideographZodiac', 'ideographZodiacTraditional', 'taiwaneseCounting', 'ideographLegalTraditional', 'taiwaneseCountingThousand',
  'taiwaneseDigital', 'chineseCounting', 'chineseLegalSimplified', 'chineseCountingThousand', 'decimal', 'koreanDigital', 'koreanCounting',
  'koreanLegal', 'koreanDigital2', 'vietnameseCounting', 'russianLower', 'russianUpper', 'none', 'numberInDash', 'hebrew1', 'hebrew2',
  'arabicAlpha', 'arabicAbjad', 'hindiVowels', 'hindiConsonants', 'hindiNumbers', 'hindiCounting', 'thaiLetters', 'thaiNumbers', 'thaiCounting'];
/** 要素の名前の違い (Word 2003 → docx) */
const EL_NAME: Record<string, string> = { vmerge: 'vMerge', hmerge: 'hMerge', lsid: 'nsid', plt: 'multiLevelType', listPr: 'numPr', ilfo: 'numId', nfc: 'numFmt', listDef: 'abstractNum', list: 'num', ilst: 'abstractNumId' };
/** 属性の名前の違い (ハイフンの付いた名前は下で詰める) */
const AT_NAME: Record<string, string> = { fareast: 'eastAsia', listDefId: 'abstractNumId', ilfo: 'numId' };

const KNOWN_NS: Record<string, string> = { w: W03, wx: WX, aml: AML, v: 'urn:schemas-microsoft-com:vml', o: 'urn:schemas-microsoft-com:office:office', w10: 'urn:schemas-microsoft-com:office:word', xml: 'http://www.w3.org/XML/1998/namespace' };
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const camel = (s: string) => s.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());

interface Ctx {
  ns: Map<string, string>;            // 部品の中で使った接頭辞 → 名前空間
  rels: string[];                     // この部品の関係 (Relationship の行)
  media: Map<string, string>;         // wordml:// の名前 → 関係の id (部品ごと)
  bin: Map<string, FlatPart>;         // wordml:// の名前 → 画像の部品
  out: FlatPart[];                    // 足した部品 (画像・ヘッダー・フッター)
  notes: { foot: string[]; end: string[] };
  hdrN: { n: number };
  rid: { n: number };
}
// 【変更 0.1821】base64 は common/base64 で解く (0.1820 までは atob の写し。31 回目のレビュー F1)。base64 でない字は今までどおり先に除く
const b64 = (s: string) => base64ToBytes(s.replace(/[^A-Za-z0-9+/=]/g, ''));
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', wmf: 'image/x-wmf', emf: 'image/x-emf', tif: 'image/tiff', tiff: 'image/tiff' };

// 要素の名前空間の接頭辞を決める。Word 2003 の名前空間は w (2006 の名前空間) に読み替える
function prefixOf(ctx: Ctx, e: Element): string {
  const uri = e.namespaceURI || '';
  if (uri === W03 || uri === W06) { ctx.ns.set('w', W06); return 'w'; }
  const p = e.prefix || '';
  if (p && uri) ctx.ns.set(p, uri);
  return p;
}
const nameOf = (ctx: Ctx, e: Element) => {
  const p = prefixOf(ctx, e);
  const ln = e.localName || e.nodeName;
  const w = p === 'w';
  return (p ? p + ':' : '') + (w ? (EL_NAME[ln] || camel(ln)) : ln);   // w:sz-cs → w:szCs など
};
/** 要素の属性を docx の書き方で (w: の属性は名前を直す。名前空間の宣言は捨てて、部品の根でまとめて書く) */
function attrsOf(ctx: Ctx, e: Element, skip?: (ln: string) => boolean): string {
  let s = '';
  for (let i = 0; i < e.attributes.length; i++) {
    const a = e.attributes[i];
    if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) continue;
    let ln = a.localName || a.name, pre = a.prefix || '', uri = a.namespaceURI || '';
    // 名前空間を属性に付けない DOM (試験の happy-dom など) では、名前の接頭辞から引く
    const k = a.name.indexOf(':');
    if (!uri && k > 0) { pre = a.name.slice(0, k); ln = a.name.slice(k + 1); uri = (typeof e.lookupNamespaceURI === 'function' ? e.lookupNamespaceURI(pre) : null) || KNOWN_NS[pre] || ''; }
    if (skip && skip(ln)) continue;
    let nm: string;
    if (uri === W03 || uri === W06) { ctx.ns.set('w', W06); nm = 'w:' + (AT_NAME[ln] || camel(ln)); }
    else if (uri === WX || uri === AML) continue;
    else if (pre && uri) { ctx.ns.set(pre, uri); nm = pre + ':' + ln; }
    else nm = ln;
    s += ' ' + nm + '="' + esc(a.value) + '"';
  }
  return s;
}
// wAttr は Word 2003 の名前空間 (w:) の属性の値 (無ければ '')。isW は Word 2003 の名前空間の要素 ln か
const wAttr = (e: Element, name: string) => e.getAttributeNS(W03, name) || e.getAttribute('w:' + name) || '';
const isW = (e: Element, ln: string) => e.namespaceURI === W03 && e.localName === ln;

/** 1 つの節を docx の書き方の文字にする */
function conv(ctx: Ctx, n: Node): string {
  if (n.nodeType === 3 || n.nodeType === 4) return esc(n.nodeValue || '');
  if (n.nodeType !== 1) return '';
  const e = n as Element;
  const uri = e.namespaceURI || '';
  const ln = e.localName || e.nodeName;
  const inner = () => { let s = ''; for (let c = e.firstChild; c; c = c.nextSibling) s += conv(ctx, c); return s; };
  if (uri === WX) return (ln === 'sect' || ln === 'sub-section' || ln === 'pBdrGroup') ? inner() : '';
  if (uri === AML) {
    // 変更履歴などの注釈。挿入は中身を残す。削除・コメント・ブックマークは捨てる
    if (ln === 'annotation') return /Insertion/.test(wAttr(e, 'type')) ? inner() : '';
    if (ln === 'content') return inner();
    return '';
  }
  if (uri === W03) {
    switch (ln) {
      case 'binData': return '';   // 画像の中身は先に部品にした (wordMlParts の始め)
      case 'hlink': {
        const dest = wAttr(e, 'dest');
        const bm = wAttr(e, 'bookmark');
        ctx.ns.set('w', W06);
        if (dest) {
          const id = 'rIdL' + (++ctx.rid.n);
          ctx.rels.push('<Relationship Id="' + id + '" Type="' + REL + 'hyperlink" Target="' + esc(dest) + '" TargetMode="External"/>');
          ctx.ns.set('r', R);
          return '<w:hyperlink r:id="' + id + '">' + inner() + '</w:hyperlink>';
        }
        return bm ? '<w:hyperlink w:anchor="' + esc(bm) + '">' + inner() + '</w:hyperlink>' : inner();
      }
      case 'footnote': case 'endnote': {
        // 本文の中の脚注 → 別の部品へ移し、ここには参照を置く (docPr の区切りの定義は docPr ごと捨てる)
        const list = ln === 'footnote' ? ctx.notes.foot : ctx.notes.end;
        const id = list.length + 1;
        list.push('<w:' + ln + ' w:id="' + id + '">' + inner() + '</w:' + ln + '>');
        ctx.ns.set('w', W06);
        return '<w:' + ln + 'Reference w:id="' + id + '"/>';
      }
      case 'hdr': case 'ftr': {
        const kind = ln === 'hdr' ? 'header' : 'footer';
        const sub = { ...ctx, ns: new Map<string, string>(), rels: [] as string[], media: new Map<string, string>() };
        let s = '';
        for (let c = e.firstChild; c; c = c.nextSibling) s += conv(sub, c);
        const file = kind + (++ctx.hdrN.n) + '.xml';
        sub.ns.set('w', W06);
        ctx.out.push(partOf('word/' + file, CT + kind + '+xml', 'w:' + (ln === 'hdr' ? 'hdr' : 'ftr'), s, sub));
        if (sub.rels.length) ctx.out.push(relsPart('word/_rels/' + file + '.rels', sub.rels));
        const id = 'rIdH' + (++ctx.rid.n);
        ctx.rels.push('<Relationship Id="' + id + '" Type="' + REL + kind + '" Target="' + file + '"/>');
        ctx.ns.set('r', R);
        return '<w:' + kind + 'Reference w:type="' + esc(wAttr(e, 'type') || 'odd') + '" r:id="' + id + '"/>';
      }
      case 'docPr': case 'ignoreSubtree': case 'ignoreElements': case 'fonts': case 'lists': case 'styles': case 'latentStyles': return '';
      case 'nfc': { ctx.ns.set('w', W06); return '<w:numFmt w:val="' + (NFC[+wAttr(e, 'val')] || 'decimal') + '"/>'; }
      case 'sectPr': {
        // docx では、ヘッダー・フッターの参照が sectPr の先頭に来る
        const refs: string[] = [], rest: string[] = [];
        for (let c = e.firstChild; c; c = c.nextSibling) (c.nodeType === 1 && (isW(c as Element, 'hdr') || isW(c as Element, 'ftr')) ? refs : rest).push(conv(ctx, c));
        return '<w:sectPr' + attrsOf(ctx, e) + '>' + refs.join('') + rest.join('') + '</w:sectPr>';
      }
    }
  }
  if (uri === 'urn:schemas-microsoft-com:vml' && ln === 'imagedata') {
    const src = e.getAttribute('src') || '';
    const part = ctx.bin.get(src);
    let rid = '';
    if (part) {
      rid = ctx.media.get(src) || '';
      if (!rid) {
        rid = 'rIdM' + (++ctx.rid.n);
        ctx.media.set(src, rid);
        ctx.rels.push('<Relationship Id="' + rid + '" Type="' + REL + 'image" Target="' + part.name.replace(/^word\//, '') + '"/>');
      }
      ctx.ns.set('r', R);
    }
    const nm = nameOf(ctx, e);
    const body = inner();
    return '<' + nm + attrsOf(ctx, e, a => a === 'src') + (rid ? ' r:id="' + rid + '"' : '') + (body ? '>' + body + '</' + nm + '>' : '/>');
  }
  const nm = nameOf(ctx, e);
  const body = inner();
  let at = attrsOf(ctx, e);
  if (uri === W03 && (ln === 't' || ln === 'instrText') && !/xml:space=/.test(at)) at += ' xml:space="preserve"';   // Word 2003 は空白を残す
  if (uri === W03 && ln === 'plt') at = at.replace(/w:val="(\w)/, (_m, c: string) => 'w:val="' + c.toLowerCase());   // Multilevel → multilevel
  return '<' + nm + at + (body ? '>' + body + '</' + nm + '>' : '/>');
}
function partOf(name: string, type: string, root: string, body: string, ctx: Ctx, extra = ''): FlatPart {
  const decl = Array.from(ctx.ns).map(([p, u]) => ' xmlns:' + p + '="' + esc(u) + '"').join('');
  return { name, type, data: new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<' + root + decl + extra + '>' + body + '</' + root + '>') };
}
function relsPart(name: string, rels: string[]): FlatPart {
  return { name, type: 'application/vnd.openxmlformats-package.relationships+xml',
    data: new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>') };
}
/** 子孫の要素 (名前空間と局所名で。getElementsByTagNameNS に頼らない) */
function descNS(root: Element, ns: string, ln: string): Element[] {
  const out: Element[] = [];
  const walk = (e: Element) => { for (let c = e.firstElementChild; c; c = c.nextElementSibling) { if (c.namespaceURI === ns && c.localName === ln) out.push(c); walk(c); } };
  walk(root);
  return out;
}
// 子のうち Word 2003 の名前空間の要素 ln を並べる
const childW = (e: Element | null, ln: string) => e ? Array.from(e.children).filter(c => isW(c, ln)) : [];

/** Word 2003 の XML 文書の文字を、docx の部品にする */
export function wordMlParts(text: string): FlatPart[] {
  const doc = parseXml(text, 'Word 2003 XML');
  const root = doc.documentElement;
  if (!root || !isW(root, 'wordDocument')) throw new OfficeError('Word 2003 の XML 文書として読めませんでした。');
  const shared = { bin: new Map<string, FlatPart>(), out: [] as FlatPart[], notes: { foot: [] as string[], end: [] as string[] }, hdrN: { n: 0 }, rid: { n: 0 } };
  const mk = (): Ctx => ({ ns: new Map([['w', W06]]), rels: [], media: new Map(), ...shared });
  // 画像 (w:binData) は本文より先に部品にしておく (v:imagedata が w:binData より前に来る形もあるため)
  for (const bd of descNS(root, W03, 'binData')) {
    const name = wAttr(bd, 'name');
    if (!name || shared.bin.has(name)) continue;
    const ext = (/\.([A-Za-z0-9]+)$/.exec(name) || ['', 'png'])[1].toLowerCase();
    const part: FlatPart = { name: 'word/media/image' + (shared.bin.size + 1) + '.' + ext, type: MIME[ext] || 'application/octet-stream', data: b64(bd.textContent || '') };
    shared.bin.set(name, part);
    shared.out.push(part);
  }
  const parts: FlatPart[] = [];
  // 書式 (w:styles)。docx と同じ形 (w:latentStyles・w:versionOfBuiltInStylenames は捨てる)
  const st = childW(root, 'styles')[0];
  if (st) {
    const c = mk();
    // 既定の書体 (w:fonts の w:defaultFonts) は docx では styles.xml の w:docDefaults に置く
    const df = childW(childW(root, 'fonts')[0] || null, 'defaultFonts')[0];
    let s = df ? '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts' + attrsOf(c, df) + '/></w:rPr></w:rPrDefault></w:docDefaults>' : '';
    for (const x of Array.from(st.children)) if (isW(x, 'style')) s += conv(c, x);
    parts.push(partOf('word/styles.xml', CT + 'styles+xml', 'w:styles', s, c));
  }
  // 箇条書き (w:lists → numbering.xml)。abstractNum を先に、num を後に並べる
  const ls = childW(root, 'lists')[0];
  if (ls) {
    const c = mk();
    const defs = childW(ls, 'listDef').map(x => conv(c, x)).join('');
    const nums = childW(ls, 'list').map(x => conv(c, x)).join('');
    parts.push(partOf('word/numbering.xml', CT + 'numbering+xml', 'w:numbering', defs + nums, c));
  }
  // 本文
  const body = childW(root, 'body')[0];
  const dc = mk();
  const bodyXml = body ? conv(dc, body) : '<w:body/>';
  dc.ns.set('w', W06);
  if (shared.notes.foot.length || shared.notes.end.length) dc.ns.set('w', W06);
  const docRels = dc.rels;
  // 脚注・文末脚注 (区切りの 2 つ (-1・0) は docx の決まりの形で足す)
  const sep = (k: string) => '<w:' + k + ' w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:' + k + '>' +
    '<w:' + k + ' w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:' + k + '>';
  for (const [k, list] of [['footnote', shared.notes.foot], ['endnote', shared.notes.end]] as const) {
    if (!list.length) continue;
    const c = mk();
    for (const [p, u] of dc.ns) c.ns.set(p, u);
    parts.push(partOf('word/' + k + 's.xml', CT + k + 's+xml', 'w:' + k + 's', sep(k) + list.join(''), c));
    docRels.push('<Relationship Id="rIdN' + k + '" Type="' + REL + k + 's" Target="' + k + 's.xml"/>');
  }
  if (st) docRels.push('<Relationship Id="rIdStyles" Type="' + REL + 'styles" Target="styles.xml"/>');
  if (ls) docRels.push('<Relationship Id="rIdNumbering" Type="' + REL + 'numbering" Target="numbering.xml"/>');
  parts.unshift(partOf('word/document.xml', CT + 'document.main+xml', 'w:document', bodyXml, dc));
  parts.push(relsPart('word/_rels/document.xml.rels', docRels));
  // 文書のプロパティ
  const O = 'urn:schemas-microsoft-com:office:office';
  const dp = descNS(root, O, 'DocumentProperties')[0];
  const pv = (n: string) => { const x = dp ? descNS(dp, O, n)[0] : null; return x?.textContent ? esc(x.textContent.trim()) : ''; };
  const core = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (pv('Title') ? '<dc:title>' + pv('Title') + '</dc:title>' : '') + (pv('Subject') ? '<dc:subject>' + pv('Subject') + '</dc:subject>' : '') +
    (pv('Author') ? '<dc:creator>' + pv('Author') + '</dc:creator>' : '') + (pv('LastAuthor') ? '<cp:lastModifiedBy>' + pv('LastAuthor') + '</cp:lastModifiedBy>' : '') +
    (pv('Created') ? '<dcterms:created xsi:type="dcterms:W3CDTF">' + pv('Created') + '</dcterms:created>' : '') +
    (pv('LastSaved') ? '<dcterms:modified xsi:type="dcterms:W3CDTF">' + pv('LastSaved') + '</dcterms:modified>' : '') + '</cp:coreProperties>';
  parts.push({ name: 'docProps/core.xml', type: 'application/vnd.openxmlformats-package.core-properties+xml', data: new TextEncoder().encode(core) });
  parts.push(relsPart('_rels/.rels', ['<Relationship Id="rId1" Type="' + REL + 'officeDocument" Target="word/document.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>']));
  return [...parts, ...shared.out];
}

/** Word 2003 の XML 文書 (バイト列) を docx の ZIP にする */
export function wordMlToZip(u8: Uint8Array): Uint8Array {
  return partsToZip(wordMlParts(decodeXmlBytes(u8)));
}
