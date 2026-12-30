// 【追加 0.9911】試験用: ODS の表示形式 (number:*-style) → Excel の書式記号を、rust/kernels/src/ods.rs の format_code で作る
// (0.9840 までの ods.ts の odfFormatCode と同じ呼び方。要素を XML の文字に戻して部品に渡す)
import { takeResult, withKernels } from '../../src/common/wasm/kernels';

const NS = ['office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"', 'style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"',
  'number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"', 'fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"',
  'loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"', 'text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"', 'svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"'].map(x => ' xmlns:' + x).join('');

/** styles の要素を 1 つの styles.xml にして、name の書式記号 (直せなければ null) を返す */
export function odfFormatCode(name: string, styles: Map<string, Element>): string | null {
  const ser = new XMLSerializer();
  const xml = '<office:document-styles' + NS + '><office:styles>' + [...styles.values()].map(e => ser.serializeToString(e)).join('') + '</office:styles></office:document-styles>';
  const all = withKernels((k, put) => {
    const u = new Uint16Array(xml.length);
    for (let i = 0; i < xml.length; i++) u[i] = xml.charCodeAt(i);
    const p = put(new Uint8Array(u.buffer));
    k.odf_numfmt_fixes(p.ptr, xml.length, 0, 0, 1);
    return new Map(JSON.parse(new TextDecoder().decode(takeResult(k))) as [string, string | null][]);
  });
  return all.get(name) ?? null;
}
