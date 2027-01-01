// =================================================================================================
// 表示用ライブラリへ渡す前の OpenDocument から、画面に出さないものを除き、ライブラリが読まない形を直す (ODF 1.4 Part 3)
//
// 表示用ライブラリ (@silurus/ooxml-opendocument 0.91.2) は次を見ないので、渡す前の XML で直す。
//   ・全部: 隠した文字 (text:hidden-text)・隠した段落 (text:hidden-paragraph) で text:is-hidden が true のもの
//   ・全部: 埋め込まれたスクリプトの中身 (text:script)
//   ・ods・odp: 文字の書式が text:display="none" の区切り (text:span)
//   ・ods: セルの中の箇条書き (text:list。中の段落が出ないので、段落をセルの直下に移す)
//   ・odt: 畳んだ・絞り込みで隠れた表の行 (table:visibility)
//   ・odp (odg を組み直したものも): 出さない層 (draw:layer の draw:display が none・printer) の図形
//   ・全部: レーダーのグラフは反時計回りになるように控えの表を作り直す (lib-radar)
// どれも無ければ元のバイト列のまま渡す。内蔵の読み取り (rust/kernels の odt・ods・odp) は自分で同じに扱う
// =================================================================================================
import { ODS_LIB_NUMFMT_BYTES } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { ZipReader } from '../../common/archive/zip';
import { storedZip } from '../ooxml/flat-opc';
import { openZip, parseXml } from '../common/prelude';
import { looksRadar, looksRing, radarXml, ringXml } from './lib-radar';
import { odpSlideXml } from './lib-slide';

export type OdfLibKind = 'odt' | 'ods' | 'odp';
const URN = 'urn:oasis:names:tc:opendocument:xmlns:';
const attr = (e: Element, ns: 'drawing' | 'text' | 'table' | 'style', name: string) =>
  e.getAttributeNS(URN + ns + ':1.0', name) || e.getAttribute((ns === 'drawing' ? 'draw' : ns) + ':' + name);
const all = (d: Document) => Array.from(d.getElementsByTagName('*'));

/* 文字の中に直す所がありそうか (XML を読む前の下見) */
function probe(kind: OdfLibKind, content: string, styles: string): boolean {
  if (/:hidden-(?:text|paragraph)[\s/>]|<text:script[\s/>]/.test(content)) return true;
  if (kind !== 'odt' && /:display\s*=\s*["']none["']/.test(content + styles)) return true;
  if (kind === 'ods' && /<(?:[\w.-]+:)?list[\s>]/.test(content)) return true;
  if (kind === 'odt' && /:visibility\s*=\s*["'](?:collapse|filter)["']/.test(content)) return true;
  return kind === 'odp' && /:display\s*=\s*["']printer["']/.test(styles);
}

/* 出さない層と、出さない文字の書式の名前を集める */
function collect(docs: Document[]) {
  const layers = new Set<string>(), texts = new Set<string>();
  for (const d of docs) for (const e of all(d)) {
    if (e.localName === 'layer') {
      const name = attr(e, 'drawing', 'name'), display = attr(e, 'drawing', 'display');
      if (name && (display === 'none' || display === 'printer')) layers.add(name);
    } else if (e.localName === 'text-properties' && attr(e, 'text', 'display') === 'none') {
      const st = e.parentElement;
      if (st && attr(st, 'style', 'family') === 'text') { const n = attr(st, 'style', 'name'); if (n) texts.add(n); }
    }
  }
  return { layers, texts };
}

/* 1 つの部品を直す。直した数を返す */
function fix(kind: OdfLibKind, doc: Document, layers: Set<string>, texts: Set<string>): number {
  let n = 0;
  const drop = (e: Element) => { e.remove(); n++; };
  for (const e of all(doc)) {
    const name = e.localName;
    if (kind === 'odp') { const layer = attr(e, 'drawing', 'layer'); if (layer && layers.has(layer)) { drop(e); continue; } }
    if (name === 'script' && e.namespaceURI === URN + 'text:1.0') { drop(e); continue; }
    if ((name === 'hidden-text' || name === 'hidden-paragraph') && attr(e, 'text', 'is-hidden') === 'true') {
      let p: Element | null = name === 'hidden-paragraph' ? e : null;
      while (p && p.localName !== 'p' && p.localName !== 'h') p = p.parentElement;
      drop(p || e);
    } else if (kind !== 'odt' && name === 'span' && texts.has(attr(e, 'text', 'style-name') || '')) drop(e);
    else if (kind === 'odt' && name === 'table-row' && /^(?:collapse|filter)$/.test(attr(e, 'table', 'visibility') || '')) drop(e);
    else if (kind === 'ods' && name === 'list' && e.parentElement?.localName === 'table-cell') {
      // 【修正 0.14011】いちばん外の段落だけを移す (段落の中の注釈・文字の枠の段落は、そのまま中に残す)
      const para = (x: Element) => x.localName === 'p' || x.localName === 'h';
      const inPara = (x: Element) => { for (let q = x.parentElement; q && q !== e; q = q.parentElement) if (para(q)) return true; return false; };
      for (const p of Array.from(e.getElementsByTagName('*')).filter(x => para(x) && !inPara(x))) e.parentElement.insertBefore(p, e);
      drop(e);
    }
  }
  return n;
}

/* ライブラリへ渡す ODF (ZIP)。直す所が無い・読めない・大きすぎるときは null (呼ぶ側は元のまま渡す) */
export async function odfLibHiddenZip(buf: ArrayBuffer, kind: OdfLibKind): Promise<Uint8Array | null> {
  try {
    const z = await openZip(buf);
    if (z.size('content.xml') > ODS_LIB_NUMFMT_BYTES || z.size('styles.xml') > ODS_LIB_NUMFMT_BYTES) return null;
    const content = await z.text('content.xml');
    const styles = (await z.text('styles.xml')) || '';
    if (!content) return null;
    const enc = new TextEncoder();
    const out = new Map<string, Uint8Array>();
    if (probe(kind, content, styles)) {
      const cd = parseXml(content, 'content.xml'), sd = styles ? parseXml(styles, 'styles.xml') : null;
      const { layers, texts } = collect(sd ? [sd, cd] : [cd]);
      for (const [name, doc] of [['content.xml', cd], ['styles.xml', sd]] as const) {
        if (doc && fix(kind, doc, layers, texts)) out.set(name, enc.encode(new XMLSerializer().serializeToString(doc)));
      }
    }
    // 発表の縦書きと番号の形 (lib-slide)。上で直した部品があれば、その後の XML を直す
    if (kind === 'odp') {
      for (const [name, text] of [['content.xml', content], ['styles.xml', styles]] as const) {
        try {
          const done = out.get(name), fixed = text ? odpSlideXml(done ? new TextDecoder().decode(done) : text, name) : null;
          if (fixed) out.set(name, enc.encode(fixed));
        } catch (err) { ignored('読めない発表の部品はそのまま渡す', err); }
      }
    }
    // 埋め込みのグラフの部品 (<名前>/content.xml) のうち、レーダーの向きとドーナツの輪の順を直す
    for (const e of ZipReader.listEntries(buf)) {
      const name = e.name.replaceAll('\\', '/').replace(/^\/+/, '');
      if (!/\/content\.xml$/i.test(name) || z.size(name) > ODS_LIB_NUMFMT_BYTES) continue;
      try {
        const x = await z.text(name);
        const fixed = !x ? null : looksRadar(x) ? radarXml(x) : looksRing(x) ? ringXml(x) : null;
        if (fixed) out.set(name.toLowerCase(), enc.encode(fixed));
      } catch (err) { ignored('読めないグラフの部品はそのまま渡す', err); }
    }
    if (!out.size) return null;
    const files: { name: string; data: Uint8Array }[] = [];
    // mimetype を先頭に (ライブラリは先頭の mimetype で種類を見る)
    const names = ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, '')).filter(x => !x.endsWith('/'));
    names.sort((a, b) => Number(!/^mimetype$/i.test(a)) - Number(!/^mimetype$/i.test(b)));
    for (const name of names) {
      const data = out.get(name.toLowerCase()) ?? await z.bytes(name);
      if (data) files.push({ name, data });
    }
    return storedZip(files);
  } catch (e) {
    ignored('隠したものを除けない ODF は元のまま渡す', e);
    return null;
  }
}
