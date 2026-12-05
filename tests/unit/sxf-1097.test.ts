// @vitest-environment happy-dom
// 【追加 0.1097】SFZ・P2Z の中の SAF・ラスタ (CAD 製図基準 R7.12 の 1-5-5: P2Z には SAF とラスタも入れる)
import { describe, expect, test } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { SxfArchive } from '../../src/app/formats/cad/sxf-archive';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';
import type { FileRec } from '../../src/app/base/file-rec';

function makeZip(files: { name: string; data: Uint8Array }[]) {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), body = new Uint8Array(deflateRawSync(f.data));
    const lh = new Uint8Array(30 + name.length), dl = new DataView(lh.buffer);
    dl.setUint32(0, 0x04034b50, true); dl.setUint16(6, 0x800, true); dl.setUint16(8, 8, true);
    dl.setUint32(18, body.length, true); dl.setUint32(22, f.data.length, true); dl.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length), dc = new DataView(ch.buffer);
    dc.setUint32(0, 0x02014b50, true); dc.setUint16(8, 0x800, true); dc.setUint16(10, 8, true);
    dc.setUint32(20, body.length, true); dc.setUint32(24, f.data.length, true); dc.setUint16(28, name.length, true);
    dc.setUint32(42, off, true); ch.set(name, 46);
    locals.push(lh, body); centrals.push(ch); off += lh.length + body.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22), de = new DataView(eocd.buffer);
  de.setUint32(0, 0x06054b50, true); de.setUint16(8, files.length, true); de.setUint16(10, files.length, true);
  de.setUint32(12, cdSize, true); de.setUint32(16, off, true);
  return new Blob([...locals, ...centrals, eocd] as BlobPart[]);
}
const t = (s: string) => new TextEncoder().encode(s);
const rec = (name: string, file: Blob) => ({ id: 'root/' + name, name, type: 'cad', file }) as unknown as FileRec;
const SAF = '<SxfAttributeXML version="3.1"><AttributeSet name="橋梁" version="1" designedBy="x">1</AttributeSet>' +
  '<Figure id="7" name="r"><AttrSetRef id="1"/><Attr name="画像">photo.tif</Attr></Figure></SxfAttributeXML>';

describe('書庫の中の SAF・ラスタを探す', () => {
  test('一覧: SFZ・P2Z だけ、ZIP でなければ null、フォルダ・__MACOSX は除く', async () => {
    const z = makeZip([{ name: 'D1.P21', data: t('ISO-10303-21;') }, { name: '__MACOSX/._D1.P21', data: t('x') }, { name: 'sub/', data: t('') }]);
    expect((await SxfArchive.entries(rec('D1.P2Z', z)))!.map(e => e.name)).toEqual(['D1.P21']);
    expect(await SxfArchive.entries(rec('D1.P21', z))).toBeNull();
    expect(await SxfArchive.entries(rec('D1.P2Z', new Blob([t('ISO-10303-21;')])))).toBeNull();
  });
  test('SAF の名前: $$ATRF の名前 → 中の図面の名前 → 書庫の名前 → 1 つだけの SAF', async () => {
    const pick = async (names: string[], file: string, named?: string) => {
      const es = (await SxfArchive.entries(rec(file, makeZip(names.map(name => ({ name, data: t('x') }))))))!;
      const e = SxfArchive.safEntry(es, file, named);
      return e ? e.name : null;
    };
    expect(await pick(['A.P21', 'A.SAF', 'B.SAF'], 'zz.p2z')).toBe('A.SAF');
    expect(await pick(['A.P21', 'A.P21.saf', 'B.SAF'], 'zz.p2z')).toBe('A.P21.saf');
    expect(await pick(['A.P21', 'zz.SAF', 'B.SAF'], 'ZZ.P2Z')).toBe('zz.SAF');
    expect(await pick(['A.P21', 'A.SAF', 'dir/C.saf'], 'zz.p2z', 'c:\\work\\c.SAF')).toBe('dir/C.saf');
    expect(await pick(['A.P21', 'other.saf'], 'zz.p2z')).toBe('other.saf');
    expect(await pick(['A.P21', 'x.saf', 'y.saf'], 'zz.p2z')).toBeNull();
    const es = (await SxfArchive.entries(rec('a.sfz', makeZip([{ name: 'a.SFC', data: t('x') }, { name: 'img/Photo.TIF', data: t('x') }]))))!;
    expect(SxfArchive.find(es, ['C:\\tmp\\photo.tif'])!.name).toBe('img/Photo.TIF');
  });
  test('P2Z の中の SAF を読み、属性の欄に出す (ATRF のラスタに画像の名前を結ぶ)', async () => {
    const z = makeZip([{ name: 'D1.P21', data: t('ISO-10303-21;') }, { name: 'D1.SAF', data: t(SAF) }]);
    const doc: any = { _sxfRasters: [{ figId: '7', file: null }], blocks: () => ({}) };
    const h = await SxfSaf.prepare(rec('D1.P2Z', z), doc);
    expect(h).toContain('属性セット 1 件: 橋梁');
    expect(h).toContain('D1.P2Z の中の D1.SAF');
    expect(doc._sxfRasters[0].file).toBe('photo.tif');
    expect(h).toContain('ラスタ');
  });
  test('書庫の中の SAF が壊れていれば理由を出す', async () => {
    const z = makeZip([{ name: 'D1.P21', data: t('ISO-10303-21;') }, { name: 'D1.SAF', data: t('<a/>') }]);
    const h = await SxfSaf.prepare(rec('D1.P2Z', z), {} as any);
    expect(h).toContain('D1.P2Z の中の D1.SAF を読めませんでした');
  });
});
