// 【追加 0.9101】試験用: Word 2003 の XML 文書 (w:wordDocument) を乱数で作る (wasm-kernels-9101 と、Chromium での突き合わせで使う)
export interface Rnd { seed: number }
const r = (g: Rnd, n: number) => { g.seed = (Math.imul(g.seed, 1664525) + 1013904223) >>> 0; return g.seed % n; };
const pick = <T,>(g: Rnd, a: readonly T[]): T => a[r(g, a.length)];
const maybe = (g: Rnd, p: number) => r(g, 1000) < p * 1000;

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const NS = `xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" xmlns:wx="http://schemas.microsoft.com/office/word/2003/auxHint" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:aml="http://schemas.microsoft.com/aml/2001/core" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:sl="http://schemas.microsoft.com/schemaLibrary/2003/core" xmlns:dt="uuid:C2F41010-65B3-11d1-A29F-00AA00C14882"`;
const W_EL = ['p', 'r', 't', 'pPr', 'rPr', 'tbl', 'tr', 'tc', 'tcPr', 'vmerge', 'hmerge', 'listPr', 'ilvl', 'ilfo', 'spacing', 'rFonts', 'sz', 'sz-cs', 'b', 'b-cs',
  'instrText', 'fldChar', 'tab', 'br', 'pict', 'sectPr', 'pgSz', 'cols', 'lang', 'jc', 'ind', 'u', 'color', 'shd', 'tblPr', 'tblGrid', 'gridCol', 'delText', 'noProof',
  'constructor_', 'proofErr', 'bookmarkStart', 'nfc', 'plt', 'lsid', 'hlink', 'footnote', 'endnote', 'hdr', 'ftr', 'binData', 'docPr', 'fonts', 'styles'];
const W_AT = ['val', 'h-ansi', 'fareast', 'ascii', 'cs', 'line-rule', 'line', 'w', 'h', 'type', 'listDefId', 'ilfo', 'dest', 'bookmark', 'name', 'space', 'fill', 'top-from-text'];
const TEXT = ['', 'a', ' 先頭 ', '本文', 'x&amp;y', '&lt;b&gt;', '&#x1F600;', '&#10;', '"q"', 'R1C1', 'é', '  '];

function attrs(g: Rnd, el: string): string {
  let s = '';
  const used = new Set<string>();
  const add = (k: string, v: string) => { if (!used.has(k)) { used.add(k); s += ` ${k}="${v}"`; } };
  for (let i = r(g, 4); i > 0; i--) {
    const k = r(g, 10);
    if (k < 5) add('w:' + pick(g, W_AT), pick(g, ['1', '0', 'on', 'auto', 'Arial', 'ＭＳ 明朝', 'Multilevel', 'HybridMultilevel', '  x', '23', '1e1', '-0', '99', 'odd', 'even', 'https://e/?a=1&amp;b=2', '', '_x']));
    else if (k === 5) add('wx:' + pick(g, ['val', 'font', 'wTabBefore']), pick(g, ['1', 'x']));
    else if (k === 6) add('xml:space', pick(g, ['preserve', 'default']));
    else if (k === 7) add(pick(g, ['style', 'id', 'src', 'o:title', 'w10:wrap', 'aml:id', 'kind']), pick(g, ['width:10pt', 'a', '', 'wordml://1.png', 'wordml://2.gif', 'Word.Insertion']));
    else if (k === 8 && el === 'annotation') add('w:type', pick(g, ['Word.Insertion', 'Word.Deletion', 'Word.Comment', 'Word.Bookmark.Start']));
    else add('xmlns:z', 'urn:z');
  }
  return s;
}
function tree(g: Rnd, depth: number, imgs: string[]): string {
  let s = '';
  for (let i = r(g, depth > 5 ? 2 : 4); i > 0; i--) {
    const k = r(g, 20);
    if (k < 4) { s += pick(g, TEXT); continue; }
    if (k === 4) { s += maybe(g, 0.5) ? '<!-- c -->' : '<?pi x?>'; continue; }
    let qn: string;
    if (k < 13) qn = 'w:' + pick(g, W_EL);
    else if (k === 13) qn = pick(g, ['wx:sect', 'wx:sub-section', 'wx:pBdrGroup', 'wx:t', 'wx:font']);
    else if (k === 14) qn = pick(g, ['aml:annotation', 'aml:content', 'aml:arc']);
    else if (k === 15) qn = pick(g, ['v:shape', 'v:imagedata', 'v:imagedata', 'v:rect']);
    else if (k === 16) qn = pick(g, ['o:lock', 'w10:wrap', 'sl:schema', 'st1:place']);
    else if (k === 17) qn = 'w:binData';
    else qn = pick(g, ['x', 'z:y', 'Span']);
    let a = attrs(g, qn.replace(/^.*:/, ''));
    if (qn === 'v:imagedata' && maybe(g, 0.8)) a = ` src="${pick(g, [...imgs, 'wordml://none.png'])}"` + a.replace(/ src="[^"]*"/, '');
    if (qn === 'w:binData') { const nm = pick(g, imgs); s += `<w:binData w:name="${nm}">${maybe(g, 0.3) ? PNG.slice(0, 20) + '\n ' + PNG.slice(20) : PNG}</w:binData>`; continue; }
    if (qn === 'st1:place') a += ' xmlns:st1="urn:st1"';
    if (qn === 'z:y' && !a.includes('xmlns:z')) a += ' xmlns:z="urn:z"';
    const inner = depth < 8 && maybe(g, 0.7) ? tree(g, depth + 1, imgs) : '';
    s += inner ? `<${qn}${a}>${inner}</${qn}>` : `<${qn}${a}/>`;
  }
  return s;
}
/** 乱数で Word 2003 の XML 文書を作る (cdata は CDATA を入れるか) */
export function book(g: Rnd, cdata: boolean): string {
  const imgs = ['wordml://1.png', 'wordml://2.gif', 'wordml://3.JPG', 'wordml://4', 'wordml://5.e-mf', ''];
  let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<?mso-application progid="Word.Document"?>\n';
  s += `<w:wordDocument ${NS}${maybe(g, 0.2) ? ' w:macrosPresent="no"' : ''}>`;
  if (maybe(g, 0.6)) {
    s += '<o:DocumentProperties>';
    for (const k of ['Title', 'Subject', 'Author', 'LastAuthor', 'Created', 'LastSaved', 'Pages']) if (maybe(g, 0.5)) s += `<o:${k}>${pick(g, TEXT)}${maybe(g, 0.3) ? '2026-12-18T01:02:03Z' : ''}</o:${k}>`;
    s += '</o:DocumentProperties>';
  }
  if (maybe(g, 0.5)) s += `<w:fonts>${maybe(g, 0.7) ? `<w:defaultFonts${attrs(g, 'defaultFonts').replace(/ w:h-ansi="[^"]*"/, '')} w:h-ansi="Century"/>` : ''}<w:font w:name="x"/></w:fonts>`;
  if (maybe(g, 0.5)) {
    s += '<w:lists>';
    for (let i = r(g, 3); i > 0; i--) s += `<w:listDef w:listDefId="${r(g, 3)}"><w:lsid w:val="1A2B"/><w:plt w:val="${pick(g, ['HybridMultilevel', 'Multilevel', 'singleLevel', '_x', ''])}"/><w:lvl w:ilvl="0"><w:nfc w:val="${pick(g, ['0', '23', '', '61', '-1', '1.5', ' 4 ', 'x', '1e1'])}"/><w:lvlText w:val="・"/>${tree(g, 6, imgs)}</w:lvl></w:listDef>`;
    for (let i = r(g, 3); i > 0; i--) s += `<w:list w:ilfo="${r(g, 3)}"><w:ilst w:val="${r(g, 3)}"/></w:list>`;
    s += '<w:x/></w:lists>';
  }
  if (maybe(g, 0.6)) {
    s += '<w:styles><w:versionOfBuiltInStylenames w:val="7"/><w:latentStyles w:defLockedState="off"/>';
    for (let i = r(g, 4); i > 0; i--) s += `<w:style w:type="paragraph" w:styleId="s${i}"><w:name w:val="n"/><wx:uiName wx:val="標準"/>${tree(g, 5, imgs)}</w:style>`;
    s += '</w:styles>';
  }
  if (maybe(g, 0.3)) s += '<w:docPr><w:footnotePr><w:footnote w:type="separator"><w:p/></w:footnote></w:footnotePr></w:docPr>';
  if (maybe(g, 0.95)) {
    s += '<w:body><wx:sect>';
    s += tree(g, 0, imgs);
    if (maybe(g, 0.5)) s += `<w:p><w:r><w:t>x</w:t><w:footnote><w:p><w:r><w:t>脚注</w:t>${maybe(g, 0.3) ? '<w:endnote><w:p/></w:endnote>' : ''}</w:r></w:p></w:footnote></w:r></w:p>`;
    if (maybe(g, 0.4)) s += `<w:p><w:hlink${pick(g, [' w:dest="https://e.com/a?b=1&amp;c=&quot;2&quot;"', ' w:bookmark="bm1"', '', ' w:dest="" w:bookmark=""'])}><w:r><w:t>リンク</w:t></w:r></w:hlink></w:p>`;
    if (maybe(g, 0.4)) s += `<w:p><w:r><w:pict><v:shape><v:imagedata src="${pick(g, imgs)}" o:title=""/></v:shape><w:binData w:name="${pick(g, imgs)}">${PNG}</w:binData></w:pict></w:r></w:p>`;
    if (cdata && maybe(g, 0.4)) s += '<w:p><w:r><w:t><![CDATA[a<b&c]]></w:t></w:r></w:p>';
    if (maybe(g, 0.6)) {
      s += `<w:sectPr${attrs(g, 'sectPr')}><w:pgSz w:w="11906" w:h="16838"/>`;
      for (let i = r(g, 4); i > 0; i--) { const h = pick(g, ['hdr', 'ftr']); s += `<w:${h}${maybe(g, 0.7) ? ' w:type="' + pick(g, ['odd', 'even', 'first', '']) + '"' : ''}>${tree(g, 4, imgs)}<w:p><w:r><w:t>見出し</w:t></w:r></w:p>${maybe(g, 0.3) ? `<w:p><w:r><w:pict><v:imagedata src="${pick(g, imgs)}"/></w:pict><w:hlink w:dest="https://h/"><w:t>h</w:t></w:hlink></w:r></w:p>` : ''}</w:${h}>`; }
      s += 'text<w:cols w:space="425"/></w:sectPr>';
    }
    s += '</wx:sect></w:body>';
  }
  return s + '</w:wordDocument>';
}
