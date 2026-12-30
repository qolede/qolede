// 【追加 0.858】DWFx: IsFilled="false" の PathFigure は塗りに入れない (0.701 のレビュー 701-013)。
import { deflateRawSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { DwfReader } from '../../src/cad-engine/dwf/reader';

function makeZip(files: [string, string][]) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const nm = Buffer.from(name, 'utf8'), data = Buffer.from(text), body = deflateRawSync(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  const u = Buffer.concat([...locals, cd, eocd]);
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}
const fig = (x: number, extra: string) => `<PathFigure StartPoint="${x},0" IsClosed="true"${extra}><PolyLineSegment Points="${x + 10},0 ${x + 10},10"/></PathFigure>`;
const dwfx = (figs: string) => makeZip([
  ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
  ['_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/F.fdseq" Id="r"/></Relationships>'],
  ['F.fdseq', '<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="/Documents/1/F.fdoc"/></FixedDocumentSequence>'],
  ['Documents/1/F.fdoc', '<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="Pages/1.fpage"/></FixedDocument>'],
  ['Documents/1/Pages/1.fpage', `<FixedPage Width="96" Height="96" xmlns="http://schemas.microsoft.com/xps/2005/06"><Path Fill="#FF0000FF" Stroke="#FF000000"><Path.Data><PathGeometry>${figs}</PathGeometry></Path.Data></Path></FixedPage>`]]);
const count = async (figs: string) => {
  const ents: any[] = (await DwfReader.parse(dwfx(figs))).paperLayouts()[0].entities();
  const h = ents.filter(e => e.constructor.name === 'CadHatch');
  return { hatch: h.length, loops: h.reduce((n, e) => n + e.boundaries().length, 0), lines: ents.filter(e => e.constructor.name === 'CadPolyline').length };
};

test('IsFilled="false" の輪郭は塗らず、線は描く', async () => {
  expect(await count(fig(0, '') + fig(20, ''))).toEqual({ hatch: 1, loops: 2, lines: 2 });
  expect(await count(fig(0, '') + fig(20, ' IsFilled="false"'))).toEqual({ hatch: 1, loops: 1, lines: 2 });   // 0.857 までは loops 2
  expect(await count(fig(0, ' IsFilled="false"'))).toEqual({ hatch: 0, loops: 0, lines: 1 });                 // 0.857 までは塗っていた
});
