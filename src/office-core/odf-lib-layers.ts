// =================================================================================================
// 表示用ライブラリで開く odp (odg を組み直したものも) から、画面に出さない層の図形を除く (ODF 1.4 Part 3 の draw:layer)
//
// 表示用ライブラリ (@silurus/ooxml-opendocument 0.91.2) は層の draw:display を見ず、隠した層の図形も描く。
// styles.xml の draw:layer-set で draw:display が none (出さない)・printer (印刷だけ) の層の図形を、渡す前の XML から除く。
// 隠した層が無ければ元のバイト列のまま渡す。内蔵の読み取り (rust/kernels/src/odp.rs) は自分で同じに除く
// =================================================================================================
import { ODS_LIB_NUMFMT_BYTES } from '../common/limits';
import { ignored } from '../common/ignore';
import { ZipReader } from '../common/zip';
import { storedZip } from './flat-opc';
import { openZip, parseXml } from './prelude';

const DRAW = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0';
const attr = (e: Element, name: string) => e.getAttributeNS(DRAW, name) || e.getAttribute('draw:' + name);

/* 除く層の名前 (styles.xml の文字から) */
export function odfHiddenLayers(stylesXml: string): Set<string> {
  const out = new Set<string>();
  if (!/:display\s*=\s*["'](?:none|printer)["']/.test(stylesXml) || !/:layer[\s/>]/.test(stylesXml)) return out;
  const doc = parseXml(stylesXml, 'odp の styles.xml');
  for (const e of Array.from(doc.getElementsByTagName('*'))) {
    if (e.localName !== 'layer') continue;
    const name = attr(e, 'name'), display = attr(e, 'display');
    if (name && (display === 'none' || display === 'printer')) out.add(name);
  }
  return out;
}

/* XML の文字から、その層の図形を除く。除くものが無ければ null */
export function odfDropLayers(xml: string, hidden: Set<string>): string | null {
  const doc = parseXml(xml, 'odp の部品');
  let n = 0;
  for (const e of Array.from(doc.getElementsByTagName('*'))) {
    const layer = attr(e, 'layer');
    if (layer && hidden.has(layer)) { e.remove(); n++; }
  }
  return n ? new XMLSerializer().serializeToString(doc) : null;
}

/* ライブラリへ渡す odp (ZIP)。除くものが無い・読めない・大きすぎるときは null (呼ぶ側は元のまま渡す) */
export async function odfLibLayerZip(buf: ArrayBuffer): Promise<Uint8Array | null> {
  try {
    const z = await openZip(buf);
    if (z.size('content.xml') > ODS_LIB_NUMFMT_BYTES || z.size('styles.xml') > ODS_LIB_NUMFMT_BYTES) return null;
    const styles = (await z.text('styles.xml')) || '';
    const hidden = odfHiddenLayers(styles);
    if (!hidden.size) return null;
    const content = await z.text('content.xml');
    if (!content) return null;
    const newContent = odfDropLayers(content, hidden), newStyles = odfDropLayers(styles, hidden);
    if (newContent === null && newStyles === null) return null;
    const enc = new TextEncoder();
    const files: { name: string; data: Uint8Array }[] = [];
    // mimetype を先頭に (ライブラリは先頭の mimetype で種類を見る)
    const names = ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, '')).filter(n => !n.endsWith('/'));
    names.sort((a, b) => Number(!/^mimetype$/i.test(a)) - Number(!/^mimetype$/i.test(b)));
    for (const name of names) {
      if (/^content\.xml$/i.test(name) && newContent !== null) files.push({ name, data: enc.encode(newContent) });
      else if (/^styles\.xml$/i.test(name) && newStyles !== null) files.push({ name, data: enc.encode(newStyles) });
      else { const b = await z.bytes(name); if (b) files.push({ name, data: b }); }
    }
    return storedZip(files);
  } catch (e) {
    ignored('隠した層を除けない odp は元のまま渡す', e);
    return null;
  }
}
