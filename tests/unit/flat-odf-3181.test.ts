// @vitest-environment happy-dom
// 【追加 0.3181】1 つの XML の OpenDocument (.fodt など) を ZIP の OpenDocument に組み直す (src/office-core/flat-odf.ts)。
import { describe, expect, it } from 'vitest';
import { flatOdfToZip, looksFlatOdfBytes } from '../../src/office-core/flat-odf';
import { openOfficeFile } from '../../src/office-core/office-open';

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"' +
  ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"' +
  ' xmlns:math="http://www.w3.org/1998/Math/MathML"';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const fodt = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document' + NS + ' office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text">' +
  '<office:meta><meta:generator xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:">試験</meta:generator></office:meta>' +
  '<office:font-face-decls><style:font-face style:name="游明朝"/></office:font-face-decls>' +
  '<office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles>' +
  '<office:automatic-styles><style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"/></office:automatic-styles>' +
  '<office:master-styles><style:master-page style:name="Standard"><style:header><text:p>頭書き</text:p></style:header></style:master-page></office:master-styles>' +
  '<office:body><office:text><text:p text:style-name="P1">本文 &amp; 記号</text:p>' +
  '<text:p><draw:frame draw:name="図1" svg:width="1cm" svg:height="1cm"><draw:image><office:binary-data>' + PNG.slice(0, 40) + '\n' + PNG.slice(40) + '</office:binary-data></draw:image></draw:frame></text:p>' +
  '<text:p><draw:frame svg:width="2cm" svg:height="1cm"><draw:object><office:document office:mimetype="application/vnd.oasis.opendocument.formula" office:version="1.3">' +
  '<office:body><office:formula><math:math><math:mi>x</math:mi></math:math></office:formula></office:body></office:document></draw:object></draw:frame></text:p>' +
  '</office:text></office:body></office:document>';
const enc = (s: string) => new TextEncoder().encode(s);
/** 圧縮しない ZIP の中身を名前順のまま読む (試験用) */
function stored(zip: Uint8Array) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out: { name: string; data: Uint8Array }[] = [];
  let p = 0;
  while (p + 30 <= zip.length && dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true), nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(zip.subarray(p + 30, p + 30 + nl));
    out.push({ name, data: zip.subarray(p + 30 + nl + xl, p + 30 + nl + xl + size) });
    p += 30 + nl + xl + size;
  }
  return out;
}

describe('1 つの XML の OpenDocument を ZIP に組み直す (0.3181)', () => {
  it('見分ける', () => {
    expect(looksFlatOdfBytes(enc(fodt).subarray(0, 1024))).toBe(true);
    expect(looksFlatOdfBytes(enc('<?xml version="1.0"?><a/>'))).toBe(false);
  });
  it('mimetype を先頭に、content.xml・styles.xml・meta.xml・画像・埋め込みの数式を部品にする', () => {
    const fz = flatOdfToZip(enc(fodt));
    expect(fz && fz.kind).toBe('odt');
    const files = stored(fz!.zip);
    const names = files.map(f => f.name);
    expect(names[0]).toBe('mimetype');
    expect(new TextDecoder().decode(files[0].data)).toBe('application/vnd.oasis.opendocument.text');
    for (const n of ['content.xml', 'styles.xml', 'meta.xml', 'Pictures/qd1.png', 'Object 1/content.xml', 'META-INF/manifest.xml']) expect(names).toContain(n);
    const get = (n: string) => new TextDecoder().decode(files.find(f => f.name === n)!.data);
    const content = get('content.xml');
    expect(content).toContain('<office:document-content');
    expect(content).toContain('xmlns:xlink=');
    expect(content).not.toContain('office:mimetype');
    expect(content).toContain('本文 &amp; 記号');
    expect(content).toContain('<draw:image xlink:href="Pictures/qd1.png"');
    expect(content).toContain('xlink:href="./Object 1"');
    expect(content).not.toContain('binary-data');
    expect(content).toContain('style:name="游明朝"');
    const styles = get('styles.xml');
    expect(styles).toContain('<office:master-styles>');
    expect(styles).toContain('style:name="P1"');
    expect(styles).not.toContain('<office:body');
    expect(Array.from(files.find(f => f.name === 'Pictures/qd1.png')!.data.subarray(0, 4))).toEqual([0x89, 0x50, 0x4E, 0x47]);
    expect(get('Object 1/content.xml')).toContain('<math:mi>x</math:mi>');
    expect(get('META-INF/manifest.xml')).toContain('manifest:full-path="Object 1/" manifest:media-type="application/vnd.oasis.opendocument.formula"');
  });
  it('組み直した ZIP は odt として開ける。切れた XML・OpenDocument でない XML は null', async () => {
    const fz = flatOdfToZip(enc(fodt))!;
    const buf = fz.zip.slice().buffer as ArrayBuffer;
    const doc = await openOfficeFile(new File([buf], 'a.odt'), buf);
    expect(doc.format).toBe('odt');
    doc.destroy();
    expect(flatOdfToZip(enc(fodt.slice(0, fodt.indexOf('</office:text>'))))).toBeNull();
    expect(flatOdfToZip(enc('<?xml version="1.0"?><a/>'))).toBeNull();
  });
});
