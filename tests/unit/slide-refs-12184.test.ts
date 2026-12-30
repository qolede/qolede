// @vitest-environment happy-dom
// 【追加 0.12184】行き先の無いスライドのある PowerPoint: その 1 枚だけに仮の行き先を付けて組み直す
import { describe, expect, test } from 'vitest';
import { zipStored } from '../../src/common/archive/write';
import { ZipReader } from '../../src/common/archive/zip';
import { lostSlideNote, repairSlideRefs } from '../../src/office-core/common/cut-zip';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const te = new TextEncoder();
const rel = (id: string, t = `Target="slides/${id}.xml"`, type = R + '/slide') => `<Relationship Id="${id}" Type="${type}" ${t}/>`;
const pptx = (ids: string, rels: string, ns = `xmlns:r="${R}"`) => {
  const z = zipStored([
    { name: '[Content_Types].xml', data: te.encode('<Types/>') },
    { name: 'ppt/presentation.xml', data: te.encode(`<p:presentation xmlns:p="x" ${ns}><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="1"/></p:presentation>`) },
    { name: 'ppt/_rels/presentation.xml.rels', data: te.encode(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`) },
  ]);
  return z.slice().buffer as ArrayBuffer;
};
const part = async (zip: Uint8Array, name: string) => { const b = zip.slice().buffer as ArrayBuffer; return new TextDecoder().decode(await ZipReader.extract(b, ZipReader.listEntries(b).find(e => e.name === name)!)); };

describe('行き先の無いスライド', () => {
  test('関連が無い・r:id が無い・行き先が空・種類が違うスライドだけ付け替え、ほかと枚数は変えない', async () => {
    const r = (await repairSlideRefs(pptx(
      '<p:sldId id="256" r:id="a"/><p:sldId id="257" r:id="gone"/><p:sldId id="258"/><p:sldId id="259" r:id="b"/><p:sldId id="260" r:id="c"></p:sldId><p:sldId id="261" r:id="m"/>',
      rel('a') + rel('b') + rel('c', '') + rel('m', undefined, R + '/slideMaster'))))!;
    expect(r.slides).toEqual([2, 3, 5, 6]);
    const px = await part(r.zip, 'ppt/presentation.xml'), rx = await part(r.zip, 'ppt/_rels/presentation.xml.rels');
    const ids = [...px.matchAll(/<p:sldId [^>]*r:id="([^"]*)"/g)].map(m => m[1]);
    expect(ids).toEqual(['a', 'qdLost2', 'qdLost3', 'b', 'qdLost5', 'qdLost6']);
    expect(px).toContain('<p:sldSz cx="1"/>');
    for (const id of ids) expect(rx).toMatch(new RegExp(`Id="${id}"[^>]* Target="slides/`));
    const doc = new DOMParser().parseFromString(rx, 'text/xml');
    expect(doc.getElementsByTagName('Relationship').length).toBe(8);
  });
  test('そろっている・関連の表が壊れている・PowerPoint でないものは null', async () => {
    expect(await repairSlideRefs(pptx('<p:sldId id="1" r:id="a"/>', rel('a')))).toBe(null);
    expect(await repairSlideRefs(pptx('<p:sldId id="1" r:id="q"/>', rel('a'), ''))).toBe(null);
    expect(await repairSlideRefs(zipStored([{ name: 'word/document.xml', data: te.encode('<a/>') }]).slice().buffer as ArrayBuffer)).toBe(null);
    expect(await repairSlideRefs(new ArrayBuffer(8))).toBe(null);
  });
  test('知らせの文', () => {
    expect(lostSlideNote([5])).toContain('スライド 5 の中身');
    expect(lostSlideNote([1, 2, 3, 4, 5, 6])).toContain('合わせて 6 枚');
  });
});
