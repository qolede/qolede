// @vitest-environment happy-dom
// 【追加 0.4843】CD・DVD・BD のイメージ (.iso・.udf) の目次と中身、イメージに書いた成果品を開く (common/disc-image・common/archive)
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { archiveKind, archiveLabel, deliveryKind, listArchive, readDeliveryArchive } from '../../src/common/archive/archive';
import { discList, isDiscImageHead } from '../../src/common/archive/disc-image';
import { stripWrapper, wrapperOf, zipRootName } from '../../src/common/delivery/zip-delivery';
import { zipSummary } from '../../src/app/delivery/zip-children';
// @ts-ignore 試験の見本 (.mjs)
import * as D from '../fixtures/disc-images.mjs';

const img = (k: string) => new Uint8Array(zlib.gunzipSync(Buffer.from((D as Record<string, string>)[k], 'base64')));
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });
const td = new TextDecoder();
const contents = async (files: File[]) => new Map(await Promise.all(files.map(async f => [(f as any).customPath as string, td.decode(new Uint8Array(await f.arrayBuffer()))] as const)));
const MEMO = '打合せ記録\nイメージの試験です。';

describe('イメージの見分け', () => {
  it('拡張子と呼び名', () => {
    expect(archiveKind('R7_工事.iso')).toBe('iso');
    expect(archiveKind('R7_工事.UDF')).toBe('iso');
    expect(deliveryKind('R7_工事.ISO')).toBe('iso');
    expect(archiveLabel('iso')).toBe('ディスクイメージ');
    expect(zipRootName('R7_工事.iso')).toBe('R7_工事');
  });
  it('頭の印 (ISO 9660 の CD001・UDF の NSR)', () => {
    expect(isDiscImageHead(img('PY_JOLIET'))).toBe(true);
    expect(isDiscImageHead(img('MK_BDR260'))).toBe(true);
    expect(isDiscImageHead(new Uint8Array(40000))).toBe(false);
  });
  it('イメージでないものは断る', async () => {
    await expect(discList(new Blob([new Uint8Array(40000)]), 100)).rejects.toThrow(/イメージ/);
    await expect(discList(new Blob([new Uint8Array(100)]), 100)).rejects.toThrow(/短すぎ/);
  });
});

describe('ISO 9660', () => {
  it('Joliet (CD-R): 日本語の長い名前', async () => {
    const r = await discList(new Blob([img('PY_JOLIET') as BlobPart]), 100);
    expect(r.kind).toBe('joliet');
    expect(r.items.map(i => i.name)).toEqual(['INDEX_C.XML', 'OTHRS', 'OTHRS/ORG001', 'OTHRS/ORG001/打合せ記録メモ.txt']);
  });
  it('基本の名前 (レベル 1): 版 (;1) を外す', async () => {
    const l = await listArchive(fileOf(img('PY_PLAIN'), 'p.iso'), 'iso');
    expect(l.map(e => e.name)).toEqual(['INDEX_C.XML', 'OTHRS/', 'OTHRS/ORG001/', 'OTHRS/ORG001/MEMO.TXT']);
    expect(td.decode(await l[3].data!())).toBe(MEMO);
  });
  it('Rock Ridge: UTF-8 の名前', async () => {
    const l = await listArchive(fileOf(img('PY_RR'), 'r.iso'), 'iso');
    expect(l.map(e => e.name)).toContain('OTHRS/ORG001/打合せ記録メモ.txt');
  });
  it('Rock Ridge と Joliet の両方があるものは Rock Ridge の名前', async () => {
    const r = await discList(new Blob([img('LA_JOLIET_RR') as BlobPart]), 100);
    expect(r.kind).toBe('rockridge');
    expect(r.items.map(i => td.decode(i.raw!))).toEqual(['dir', 'hardlink', 'long-joliet-file-name.textfile', 'symlink']);
    expect(r.items[3].bad).toBe('リンク');
  });
  it('Rock Ridge の CE (名前の続き)', async () => {
    const r = await discList(new Blob([img('LA_RR_CE') as BlobPart]), 100);
    const long = r.items.map(i => td.decode(i.raw!)).filter(n => /^a+$/.test(n));
    expect(long.length).toBe(3);
    expect(long.map(n => n.length).sort()).toEqual([151, 152, 153]);   // libarchive の試験と同じ (名前の続きは CE の先)
  });
  it('Rock Ridge の CL/RE (深い階層から移したフォルダを元の場所に)', async () => {
    const r = await discList(new Blob([img('LA_RR_MOVED') as BlobPart]), 100);
    const names = r.items.map(i => td.decode(i.raw!));
    expect(names).toContain('dir1/dir2/dir3/dir4/dir5/dir6/dir7/dir8/dir9/dir10/deep');
    expect(names.some(n => /rr_moved/.test(n))).toBe(false);
  });
  it('CL が自分を指す壊れたものでも止まらない', async () => {
    const r = await discList(new Blob([img('LA_CL_RE_CYCLE') as BlobPart]), 100);
    expect(r.items.length).toBeLessThan(10);
  });
  it('複数の範囲に分けたファイルは 1 つにつなぐ', async () => {
    const l = await listArchive(fileOf(img('LA_MULTI'), 'm.iso'), 'iso');
    expect(l.length).toBe(1);
    expect(l[0].uSize).toBe(262280);
    const b = await l[0].data!();
    expect(b.length).toBe(262280);
    expect(td.decode(b.subarray(0, 6))).toBe('head--');
    expect(l[0].part!().size).toBe(262280);
  });
  it('zisofs の圧縮は理由を付けて取り出さない', async () => {
    const l = await listArchive(fileOf(img('LA_ZISOFS'), 'z.iso'), 'iso');
    expect(l.find(e => e.name === 'file')!.bad).toMatch(/zisofs/);
  });
});

describe('UDF', () => {
  it('UDF Bridge (DVD-R): UDF の木を読む', async () => {
    const r = await discList(new Blob([img('PY_BRIDGE') as BlobPart]), 100);
    expect(r.kind).toBe('udf');
    expect(r.items.map(i => i.name)).toEqual(['INDEX_C.XML', 'OTHRS', 'OTHRS/ORG001', 'OTHRS/ORG001/打合せ記録メモ.txt']);
  });
  it('UDF 2.60 だけ (BD-R と同じ形): 日本語の名前と中身', async () => {
    const l = await listArchive(fileOf(img('PY_UDFONLY'), 'u.iso'), 'iso');
    expect(l.map(e => e.name)).toEqual(['PRODUCT/', 'PRODUCT/INDEX_C.XML', 'PRODUCT/写真/', 'PRODUCT/写真/測点1.jpg']);
    expect((await l[3].data!()).length).toBe(5000);
  });
  it('mkudffs の空のボリューム: メタデータパーティション (BD-R 2.50・2.60)・VAT (CD-R 2.01・1.50)・スペアリング (CD-RW)', async () => {
    for (const k of ['MK_BDR250', 'MK_BDR260', 'MK_CDR201', 'MK_CDR150', 'MK_CDRW201']) {
      const r = await discList(new Blob([img(k) as BlobPart]), 100);
      expect([k, r.kind, r.items.length, r.broken]).toEqual([k, 'udf', 0, 0]);
    }
  });
});

describe('イメージに書いた成果品', () => {
  it('Joliet の CD-R: 根の管理ファイルを見つけて成果品として開く (名前はイメージの名前)', async () => {
    const r = await readDeliveryArchive(fileOf(img('PY_JOLIET'), 'R7_成果品.iso'));
    expect(r.rootName).toBe('R7_成果品');
    const by = await contents(r.files);
    expect([...by.keys()].sort()).toEqual(['R7_成果品/INDEX_C.XML', 'R7_成果品/OTHRS/ORG001/打合せ記録メモ.txt']);
    expect(by.get('R7_成果品/OTHRS/ORG001/打合せ記録メモ.txt')).toBe(MEMO);
    expect(by.get('R7_成果品/INDEX_C.XML')).toMatch(/イメージの試験工事/);
    expect(r.notes).toEqual([]);
  });
  it('UDF だけのイメージ: PRODUCT の段を外す', async () => {
    const r = await readDeliveryArchive(fileOf(img('PY_UDFONLY'), 'BD.iso'));
    expect(r.files.map(f => (f as any).customPath).sort()).toEqual(['BD/INDEX_C.XML', 'BD/写真/測点1.jpg']);
  });
  it('中身はイメージのその範囲 (写さない)', async () => {
    const r = await readDeliveryArchive(fileOf(img('PY_BRIDGE'), 'b.iso'));
    expect(r.files.find(f => f.name === 'INDEX_C.XML')!.size).toBe(220);
  });
  it('フォルダの中のイメージから「電子成果品として開き直す」を出せる', async () => {
    const l = await listArchive(fileOf(img('PY_BRIDGE'), 'y.iso'), 'iso');
    expect(zipSummary(l).delivery).toBe(true);
  });
  it('直下の管理ファイルの名前 (INDEX_C・D・EC・ED・MC・MD) はどれでも包みの段を外す・開き直せる', () => {
    for (const n of ['INDEX_C.XML', 'INDEX_D.XML', 'INDEX_EC.XML', 'INDEX_ED.XML', 'INDEX_MC.XML', 'INDEX_MD.XML']) {
      expect(wrapperOf(['R7工事/' + n, 'R7工事/PHOTO/PHOTO.XML'])).toBe('R7工事/');
      expect(stripWrapper([{ path: 'X/PRODUCT/' + n }, { path: 'X/PRODUCT/REPORT/REPORT.XML' }]).kept.map(w => w.path)).toEqual([n, 'REPORT/REPORT.XML']);
    }
  });
});
