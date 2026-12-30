// @vitest-environment happy-dom
// 【追加 0.9681】書き方の誤りのある LandXML は、誤りの所までの木で図を描く (lxSalvage)
import { describe, expect, test } from 'vitest';
import { lxSalvage } from '../../src/app/formats/landxml/landxml-draw';
import { setXmlErrorNsForTest } from '../../src/common/text/xml-error';

const XHTML = 'http://www.w3.org/1999/xhtml';
/** Chromium と同じ形: 根の中に parsererror を入れ、誤りの所までの木を残す */
function broken(root: string, kids: string[]) {
  const doc = new DOMParser().parseFromString('<' + root + ' xmlns="http://www.landxml.org/schema/LandXML-1.2">' + kids.join('') + '</' + root + '>', 'application/xml');
  const pe = doc.createElementNS(XHTML, 'parsererror');
  const div = doc.createElementNS(XHTML, 'div');
  div.textContent = 'error on line 9 at column 2: Unexpected end of stream: still inside the root element';
  pe.appendChild(div);
  doc.documentElement.insertBefore(pe, doc.documentElement.firstChild);
  return doc;
}
describe('lxSalvage', () => {
  setXmlErrorNsForTest(XHTML);
  test('誤りの無い文書は空の文', () => {
    const doc = new DOMParser().parseFromString('<LandXML><CgPoints/></LandXML>', 'application/xml');
    expect(lxSalvage(doc)).toBe('');
  });
  test('誤りの所までを使う (誤りの印は取り除く)', () => {
    const doc = broken('LandXML', ['<CgPoints><CgPoint>1 2 3</CgPoint></CgPoints>']);
    const t = lxSalvage(doc);
    expect(t).toContain('誤りの所までを図にしています');
    expect(t).toContain('9 行 2 桁: ファイルが途中で終わっています');
    expect(doc.getElementsByTagName('parsererror').length).toBe(0);
    expect(doc.documentElement.firstElementChild!.localName).toBe('CgPoints');
  });
  test('根が LandXML でない・中身が無いときは描かない', () => {
    expect(lxSalvage(broken('Other', ['<CgPoints/>']))).toBeNull();
    expect(lxSalvage(broken('LandXML', []))).toBeNull();
  });
});
