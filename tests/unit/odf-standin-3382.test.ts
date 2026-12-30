// @vitest-environment happy-dom
// 【追加 0.3382】odg (図形描画)・odm (マスター文書) を odp・odt の形に組み直して表示用ライブラリへ渡す (src/office-core/flat-odf.ts)。
import { describe, expect, it } from 'vitest';
import { flatOdfToZip, odfStandInKind, odfStandInZip } from '../../src/office-core/odf/flat';
import { storedZip } from '../../src/office-core/ooxml/flat-opc';
import { sniffOfficeFile } from '../../src/office-core/office-open';

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
const body = '<office:body><office:drawing><draw:page draw:name="page1" draw:master-page-name="Default"><draw:rect svg:x="1cm" svg:y="1cm" svg:width="2cm" svg:height="1cm"><text:p>四角</text:p></draw:rect></draw:page></office:drawing></office:body>';
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
function stored(zip: Uint8Array) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out: Record<string, Uint8Array> = {};
  const order: string[] = [];
  let p = 0;
  while (p + 30 <= zip.length && dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true), nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    const name = dec(zip.subarray(p + 30, p + 30 + nl));
    order.push(name);
    out[name] = zip.subarray(p + 30 + nl + xl, p + 30 + nl + xl + size);
    p += 30 + nl + xl + size;
  }
  return { out, order };
}

describe('odg・odm を odp・odt の形にする (0.3382)', () => {
  it('代わりの種類', () => {
    expect(odfStandInKind('odg')).toBe('odp');
    expect(odfStandInKind('odm')).toBe('odt');
    expect(odfStandInKind('odt')).toBeNull();
    expect(odfStandInKind(null)).toBeNull();
  });
  it('ZIP の odg: mimetype・manifest の根・本文の office:drawing を替え、ほかの部品はそのまま', async () => {
    const odg = storedZip([
      { name: 'mimetype', data: enc('application/vnd.oasis.opendocument.graphics') },
      { name: 'content.xml', data: enc('<?xml version="1.0"?><office:document-content' + NS + '>' + body + '</office:document-content>') },
      { name: 'styles.xml', data: enc('<office:document-styles' + NS + '/>') },
      { name: 'Pictures/a.png', data: new Uint8Array([0x89, 0x50, 0x4E, 0x47]) },
      { name: 'META-INF/manifest.xml', data: enc('<manifest:manifest><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.graphics"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>') }
    ]);
    const si = await odfStandInZip(odg.slice().buffer as ArrayBuffer, 'odg');
    expect(si && si.kind).toBe('odp');
    expect(si!.from).toBe('odg');
    const { out, order } = stored(si!.zip);
    expect(order[0]).toBe('mimetype');
    expect(dec(out.mimetype)).toBe('application/vnd.oasis.opendocument.presentation');
    const c = dec(out['content.xml']);
    expect(c).toContain('<office:presentation><draw:page');
    expect(c).toContain('</office:presentation></office:body>');
    expect(c).not.toContain('office:drawing');
    expect(dec(out['META-INF/manifest.xml'])).toContain('full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"');
    expect(dec(out['META-INF/manifest.xml'])).toContain('full-path="content.xml" manifest:media-type="text/xml"');
    expect(Array.from(out['Pictures/a.png'])).toEqual([0x89, 0x50, 0x4E, 0x47]);
    const sn = await sniffOfficeFile(si!.zip.slice().buffer as ArrayBuffer);
    expect((sn as { odf?: string }).odf).toBe('odp');
    expect(await odfStandInZip(odg.slice().buffer as ArrayBuffer, 'odt')).toBeNull();
    expect(await odfStandInZip(new Uint8Array([1, 2, 3]).buffer as ArrayBuffer, 'odg')).toBeNull();
  });
  it('1 つの XML の .fodg は odp に、埋め込みの部品の中は替えない', () => {
    const fodg = '<?xml version="1.0"?><office:document' + NS + ' office:mimetype="application/vnd.oasis.opendocument.graphics">' + body + '</office:document>';
    const fz = flatOdfToZip(enc(fodg));
    expect(fz && fz.kind).toBe('odp');
    expect(fz!.from).toBe('odg');
    const { out } = stored(fz!.zip);
    expect(dec(out.mimetype)).toBe('application/vnd.oasis.opendocument.presentation');
    expect(dec(out['content.xml'])).toContain('<office:presentation><draw:page');
    const fodm = '<?xml version="1.0"?><office:document' + NS + ' office:mimetype="application/vnd.oasis.opendocument.text-master"><office:body><office:text><text:p>本文</text:p></office:text></office:body></office:document>';
    const fm = flatOdfToZip(enc(fodm));
    expect(fm && fm.kind).toBe('odt');
    expect(fm!.from).toBe('odm');
    expect(dec(stored(fm!.zip).out.mimetype)).toBe('application/vnd.oasis.opendocument.text');
  });
});
