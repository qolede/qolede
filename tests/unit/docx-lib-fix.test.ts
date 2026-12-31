// @vitest-environment happy-dom
// 0.14181 表示用ライブラリへ渡す前の docx の手直し (office-core/ooxml/docx-lib-fix)
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
import { docxLibFixZip } from '../../src/office-core/ooxml/docx-lib-fix';
import { openZip } from '../../src/office-core/common/prelude';

// happy-dom は接頭辞の付いた属性の localName が「w:val」になるので、既定の名前空間 (接頭辞なし) で書く
const W = 'xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const B = (s: string) => Buffer.from(s, 'utf8');
function docx(body: string, styles = '') {
  const z = buildZip([
    { name: 'word/document.xml', data: B(`<document ${W}><body>${body}</body></document>`) },
    { name: 'word/styles.xml', data: B(`<styles ${W}>${styles}</styles>`) },
  ]);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
const fixed = async (buf: ArrayBuffer) => {
  const out = await docxLibFixZip(buf);
  return out ? (await openZip(out.buffer as ArrayBuffer)).text('word/document.xml') : null;
};
const st = (type: string, id: string, rPr: string) => `<style type="${type}" styleId="${id}"><rPr>${rPr}</rPr></style>`;
const styles = st('paragraph', 'P', '<b/>') + st('character', 'C', '<b/>') + st('character', 'N', '<b val="0"/>');
const run = (c: string, more = '') => `<r><rPr><rStyle val="${c}"/>${more}</rPr><t>x</t></r>`;
const para = (inner: string) => `<p><pPr><pStyle val="P"/></pPr>${inner}</p>`;

describe('ライブラリへ渡す前の docx の手直し', () => {
  it('切り替えの性質: 両方入なら切、文字の側が切なら入。直接の書式があれば足さない', async () => {
    const x = (await fixed(docx(para(run('C')) + para(run('N')) + para(run('C', '<b/>')), styles)))!;
    expect([...x.matchAll(/<b\b[^>]*>/g)].map(m => /val="(\d)"/.exec(m[0])?.[1] ?? '-')).toEqual(['0', '1', '-']);
  });
  it('表のスタイルに同じ性質がある表の中と、docDefaults で入の性質は手を入れない', async () => {
    const tbl = `<tbl><tblPr><tblStyle val="T"/></tblPr><tr><tc>${para(run('C'))}</tc></tr></tbl>`;
    expect(await fixed(docx(tbl, styles + st('table', 'T', '<b/>')))).toBeNull();
    expect(await fixed(docx(para(run('C')), '<docDefaults><rPrDefault><rPr><b/></rPr></rPrDefault></docDefaults>' + styles))).toBeNull();
  });
  it('移動先の段落をほどき、hMerge を gridSpan にし、ROMAN を Roman にする', async () => {
    const x = (await fixed(docx('<tbl><tr><tc><tcPr><hMerge val="restart"/></tcPr><p/></tc><tc><tcPr><hMerge/></tcPr><p/></tc></tr></tbl>'
      + '<moveTo id="1"><p><r><t>moved</t></r></p></moveTo><p><fldSimple instr=" PAGE \\* ROMAN "/></p>')))!;
    expect(x).not.toContain('moveTo');
    expect(x).not.toContain('hMerge');
    expect(x).toMatch(/gridSpan[^>]*val="2"/);
    expect(x.match(/<tc>/g)).toHaveLength(1);
    expect(x).toContain('\\* Roman');
  });
  it('直す所が無ければ元のまま', async () => {
    expect(await docxLibFixZip(docx(para(run('X')), styles))).toBeNull();
  });
  it('部品が算用数字にする番号の形式 (イロハ・⑶ など) は、番号の字を持つ番号に付け替える', async () => {
    const lvl = (i: number, fmt: string, text: string) => `<lvl ilvl="${i}"><start val="1"/><numFmt val="${fmt}"/><lvlText val="${text}"/></lvl>`;
    const num = `<numbering ${W}><abstractNum abstractNumId="0">${lvl(0, 'decimal', '%1.')}${lvl(1, 'iroha', '%2)')}</abstractNum>`
      + `<abstractNum abstractNumId="1">${lvl(0, 'decimalEnclosedCircle', '%1')}</abstractNum>`
      + '<num numId="1"><abstractNumId val="0"/></num><num numId="2"><abstractNumId val="1"/></num></numbering>';
    const np = (n: number, i: number) => `<p><pPr><numPr><ilvl val="${i}"/><numId val="${n}"/></numPr></pPr><r><t>x</t></r></p>`;
    const zip = (body: string) => {
      const z = buildZip([
        { name: 'word/document.xml', data: B(`<document ${W}><body>${body}</body></document>`) },
        { name: 'word/numbering.xml', data: B(num) },
      ]);
      return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    };
    const out = (await docxLibFixZip(zip(np(1, 0) + np(1, 1) + np(1, 1) + np(1, 0) + np(1, 1))))!;
    const z = await openZip(out.buffer as ArrayBuffer);
    const n = (await z.text('word/numbering.xml'))!;
    const texts = [...n.matchAll(/numFmt[^>]*val="bullet"[^>]*\/><(?:\w+:)?lvlText[^>]*val="([^"]*)"/g)].map(m => m[1]);
    expect(texts).toEqual(['1.', 'ｲ)', 'ﾛ)', '2.']);
    expect([...(await z.text('word/document.xml'))!.matchAll(/numId[^>]*val="(\d+)"/g)].map(m => +m[1])).toEqual([3, 4, 5, 6, 4]);
    // 丸数字は 20 までは部品が出せるので手を入れない
    expect(await docxLibFixZip(zip(np(2, 0).repeat(20)))).toBeNull();
    expect(await docxLibFixZip(zip(np(2, 0).repeat(21)))).not.toBeNull();
  });
});
