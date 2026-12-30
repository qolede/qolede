// 【追加 0.873】形式の判定 (FormatId)。0.848 のレビュー A1〜A4: 正しいファイルに「拡張子と中身が違う」を出さないこと。
// 入力は同じ形を小さく合成する (実物の SFC・DGN は入れない)。
import { afterEach, describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { crc32 } from '../../src/common/archive/crc32';
import { FormatId } from '../../src/app/delivery/format-id';

const enc = (s: string) => Uint8Array.from(Array.from(s).map(c => c.charCodeAt(0) & 255));
const rec = (name: string, u8: Uint8Array) => ({ name, file: new Blob([u8 as Uint8Array<ArrayBuffer>]) } as never);
const detect = (name: string, u8: Uint8Array) => FormatId.detect(rec(name, u8));
// 小さな ZIP を組む (目次つき)。stored: 無圧縮で入れる
const zip = (items: [string, Uint8Array | string][], stored = false) => {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const [name, body] of items) {
    const raw = Buffer.from(typeof body === 'string' ? enc(body) : body), nm = Buffer.from(name, 'utf8');
    const plain = stored || name === 'mimetype';
    const data = plain ? raw : zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(plain ? 0 : 8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(plain ? 0 : 8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(items.length, 8); e.writeUInt16LE(items.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, e]));
};
const rnd = (n: number) => { const u = new Uint8Array(n); let x = 12345; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; u[i] = x >>> 16; } return u; };
const ooxml = (dir: string, extra: [string, Uint8Array | string][] = []) =>
  zip([['[Content_Types].xml', '<Types/>'], ['_rels/.rels', '<Relationships/>'], [dir + '/main.xml', '<a/>'], ...extra]);
const step = (desc: string, schema: string) => enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${desc}'),'2;1');\nFILE_NAME('a','',(''),(''),'','','');\nFILE_SCHEMA(('${schema}'));\nENDSEC;\nDATA;\n`);
const ole = () => { const u = new Uint8Array(512); u.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]); return u; };

describe('STEP 物理ファイルの仲間 (A1)', () => {
  it('SFC は SFC と出し、食い違いを出さない', async () => {
    const r = await detect('zumen.sfc', step('SCADEC level2 feature_mode', 'ASSOCIATIVE_DRAUGHTING'));
    expect(r!.key).toBe('sfc');
    expect(r!.label).toContain('SFC');
    expect(r!.mismatch).toBe('');
  });
  it('P21・IFC・STEP をそれぞれの名前で出し、どれも食い違いを出さない', async () => {
    const p = await detect('zumen.p21', step('SCADEC level2 AP202_mode', 'ASSOCIATIVE_DRAUGHTING'));
    expect([p!.key, p!.mismatch]).toEqual(['p21', '']);
    const i = await detect('model.ifc', step('ViewDefinition [CoordinationView]', 'IFC4'));
    expect([i!.key, i!.mismatch]).toEqual(['ifc', '']);
    expect(i!.label).not.toContain('SXF');
    const s = await detect('part.stp', step('', 'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
    expect([s!.key, s!.mismatch]).toEqual(['step', '']);
    expect(s!.label).not.toContain('SXF');
  });
  it('見出しから分からないときも、仲間の拡張子では食い違いを出さない。別の形式の拡張子なら出す', async () => {
    const bare = enc('ISO-10303-21;\nHEADER;\n');
    for (const n of ['a.sfc', 'a.sxf', 'a.p21', 'a.ifc', 'a.stp', 'a.step', 'a.dat']) expect((await detect(n, bare))!.mismatch, n).toBe('');
    expect((await detect('a.sfc', step('SCADEC level2 AP202_mode', 'ASSOCIATIVE_DRAUGHTING')))!.mismatch).toBe('');
    expect((await detect('a.sxf', step('SCADEC level2 AP202_mode', 'ASSOCIATIVE_DRAUGHTING')))!.key).toBe('p21');   // sxf は見出しで分ける
    expect((await detect('a.pdf', step('SCADEC level2 feature_mode', 'ASSOCIATIVE_DRAUGHTING')))!.mismatch).toContain('pdf');
  });
});

describe('入れ物 (OLE・ZIP) (A2)', () => {
  afterEach(() => { delete (globalThis as { QD_FORMATS?: unknown }).QD_FORMATS; });
  it('DGN V8 など Office でない OLE に食い違いを出さない', async () => {
    for (const n of ['a.dgn', 'a.xlsx']) {   // 【変更 0.3504】.mpp は MS Project の計画として Office の OLE で開くので外した
      const r = await detect(n, ole());
      expect(r!.key, n).toBe('ole');
      expect(r!.mismatch, n).toBe('');
    }
    expect((await detect('a.xls', ole()))!.key).toBe('ole-office');
    // 【変更 0.3502】Visio の .vsd は Office の OLE として表示するようになった
    expect((await detect('a.vsd', ole()))!.key).toBe('ole-office');
    expect((await detect('a.mpp', ole()))!.key).toBe('ole-office');   // 【追加 0.3504】
    expect((await detect('a.jtd', ole()))!.key).toBe('jtd');
  });
  it('名前は、一覧に拡張子の行があればその行のもの (入れ物の名前にしない)', async () => {
    (globalThis as { QD_FORMATS?: unknown }).QD_FORMATS = [{ id: 'x', name: '', note: '', rows: [
      { ext: ['xls'], name: 'Excel 97-2003', desc: '', spec: 'S1', url: '' }, { ext: ['sfz'], name: 'SXF SFZ', desc: '', spec: 'S2', url: '' },
      { ext: ['dgn'], name: 'DGN', desc: '', spec: 'S3', url: '' }, { ext: ['zip'], name: 'ZIP', desc: '', spec: 'S4', url: '' }] }];
    expect((await detect('a.xls', ole()))!.label).toBe('Excel 97-2003');
    expect((await detect('a.dgn', ole()))!.label).toBe('DGN');
    const z = await detect('a.sfz', zip([['a.sfc', 'ISO-10303-21;']]));
    expect([z!.label, z!.spec, z!.mismatch]).toEqual(['SXF SFZ', 'S2', '']);
    expect((await detect('a.kmz', zip([['doc.kml', '<kml/>']])))!.label).toBe('ZIP 書庫');   // 行が無ければ入れ物の名前
  });
});

describe('ZIP の中の名前 (A3)', () => {
  it('docx・xlsx・pptx・ODF を項目の名前で決める', async () => {
    expect((await detect('a.docx', ooxml('word')))!.key).toBe('docx');
    expect((await detect('a.xlsx', ooxml('xl')))!.key).toBe('xlsx');
    expect((await detect('a.pptx', ooxml('ppt')))!.key).toBe('pptx');
    expect((await detect('a.odt', zip([['mimetype', 'application/vnd.oasis.opendocument.text'], ['content.xml', '<a/>']])))!.key).toBe('odt');
    expect((await detect('a.ods', zip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], ['content.xml', '<a/>']])))!.key).toBe('ods');
    expect((await detect('a.zip', ooxml('xl')))!.mismatch).toContain('Excel');   // 本当の食い違いは今までどおり出す
  });
  it('Excel を埋め込んだ pptx・Word を埋め込んだ xlsx を取り違えない', async () => {
    const inner = (dir: string) => ooxml(dir, [[dir + '/media/image1.png', rnd(20000)]]);
    const p = await detect('a.pptx', ooxml('ppt', [['ppt/embeddings/Microsoft_Excel_Sheet1.xlsx', inner('xl')]]));
    expect([p!.key, p!.mismatch]).toEqual(['pptx', '']);
    const x = await detect('a.xlsx', ooxml('xl', [['xl/embeddings/Microsoft_Word_Document1.docx', inner('word')]]));
    expect([x!.key, x!.mismatch]).toEqual(['xlsx', '']);
  });
  it('文書や PDF を無圧縮で入れた ZIP は ZIP', async () => {
    const z = await detect('seika.zip', zip([['REPORT/REPORT01.docx', ooxml('word')], ['REPORT/REPORT02.xlsx', ooxml('xl')]], true));
    expect([z!.key, z!.mismatch]).toEqual(['zip', '']);
    const p = await detect('seika.zip', zip([['REPORT/REPORT01.PDF', '%PDF-1.6\n1 0 obj\n<<>>\nendobj\n']], true));
    expect([p!.key, p!.mismatch]).toEqual(['zip', '']);
  });
  it('目次の無い (途中で切れた) ZIP は、最初の項目だけで決めて ZIP', async () => {
    const u = ooxml('word');
    const r = await detect('a.docx', u.subarray(0, 60));
    expect([r!.key, r!.mismatch]).toEqual(['zip', '']);
  });
});

describe('弱い印 (A4)', () => {
  it('BM・ID3・GIF8・G で始まる文字、%PDF- を含む文字のファイルを画像・音声・PDF としない', async () => {
    const texts: [string, string][] = [['kijun.csv', 'BM1,35.123,139.456,12.345\r\nBM2,35.2,139.5,10.1\r\n'], ['BM一覧.txt', 'BM.1  H=12.345\n'],
      ['a.csv', 'ID3,name,value\n1,a,b\n'], ['a.txt', 'GIF8 という印の説明\n'], ['memo.md', '# PDF の作り方\n先頭は %PDF-1.7 で始まる\n'],
      ['a.xml', '<?xml version="1.0"?><a>%PDF-1.4</a>'], ['g.txt', ('G' + 'x'.repeat(186) + '\n').repeat(3)]];
    for (const [n, t] of texts) expect(await detect(n, enc(t)), n).toBeNull();   // 一覧が無い試験では、判定なし
  });
  it('本物の BMP・MP3 (ID3)・GIF・TS・PDF は今までどおり', async () => {
    const bmp = new Uint8Array(54); bmp.set(enc('BM')); bmp[2] = 54; bmp[10] = 54; bmp[14] = 40;
    expect((await detect('a.bmp', bmp))!.key).toBe('bmp');
    expect((await detect('a.jpg', bmp))!.mismatch).toContain('BMP');
    expect((await detect('a.mp3', Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0x1F, 0x76, 0, 0])))!.key).toBe('mp3');
    expect((await detect('a.gif', enc('GIF89a\x01\0\x01\0')))!.key).toBe('gif');
    const ts = new Uint8Array(188 * 5); for (let i = 0; i < 5; i++) ts[i * 188] = 0x47;
    expect((await detect('a.ts', ts))!.label).toContain('トランスポート');
    expect((await detect('a.pdf', enc('%PDF-1.7\n')))!.key).toBe('pdf-1.7');
    expect((await detect('a.pdf', enc('junk\n%PDF-1.4\n')))!.key).toBe('pdf-old');   // 前に余分のある PDF は、拡張子が pdf のとき
    expect((await detect('a.png', enc('%PDF-1.7\n')))!.mismatch).toContain('PDF');
  });
  it('TIFF を土台にした RAW には食い違いを出さない。別の形式の拡張子なら出す', async () => {
    const tif = enc('II*\0\x08\0\0\0');
    expect((await detect('a.dng', tif))!.mismatch).toBe('');
    expect((await detect('a.tif', tif))!.mismatch).toBe('');
    expect((await detect('a.jpg', tif))!.mismatch).toContain('TIFF');
    expect((await detect('a.jpg', enc('\x89PNG\r\n\x1a\n')))!.mismatch).toBe('拡張子は jpg ですが、中身は PNG です');
  });
});
