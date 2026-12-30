// @vitest-environment happy-dom
// 【追加 0.4841】ZIP 以外の書庫 (LZH・7z・tar・tar.gz・中身が tar の .gz) に圧縮した成果品を、納品 ZIP と同じように開く
// (common/archive/archive の readDeliveryArchive・deliveryKind。包みの段の外し方は zip-delivery の stripWrapper)
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { archiveLabel, deliveryKind, readArchive, readDeliveryArchive } from '../../src/common/archive/archive';
import { stripWrapper, zipRootName } from '../../src/common/delivery/zip-delivery';
import { zipSummary } from '../../src/app/delivery/zip-children';
import { listArchive } from '../../src/common/archive/archive';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildLzh, buildTar } from '../fixtures/lzh-make.mjs';
// @ts-ignore
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });
const td = new TextDecoder();
const INDEX = B('<?xml version="1.0" encoding="Shift_JIS"?><constdata/>');
const PDF = B('%PDF-1.4 dummy');
const contents = async (files: File[]) => new Map(await Promise.all(files.map(async f => [(f as any).customPath as string, td.decode(new Uint8Array(await f.arrayBuffer()))] as const)));

// 7-Zip 23.01 で作った小さな書庫 (sevenz-1193 と同じ): a.txt・empty.dat・写真/測点.txt
const SEVENZ = Uint8Array.from(Buffer.from('N3q8ryccAAS8o1LCvwAAAAAAAAAiAAAAAAAAAPaWFszgBYAANV0ANBlJ7o3pBhLsgZ0eVoLqlnxRsXLOly9T60kNCHgCG8P9ZY+lrsDq1oHswaHgczWCEV1e+QAAAACBMweuD9HFlIygkKB3XsVAGJ/h+Lz+FWdO7vH+MwnU+pOcbOcrA9Yteb75mSOUK3YUFppSagVFA9SHT6fwXNxV2a+jxfbUTBP/f2R16ki+uV+be4HobeGS/GY8VNU46EDPlybyEbQChDEgEWDkoYzs4j4P43+JrVWwFVNoHAAAABcGPQEJgIIABwsBAAEjAwEBBV0AEAAADIC2CgGhw78nAAA=', 'base64'));

describe('成果品として開ける書庫の種類', () => {
  it('deliveryKind・呼び名', () => {
    expect(deliveryKind('R7_工事.zip')).toBe('zip');
    expect(deliveryKind('R7_工事.LZH')).toBe('lzh');
    expect(deliveryKind('R7_工事.lha')).toBe('lzh');
    expect(deliveryKind('R7_工事.7z')).toBe('7z');
    expect(deliveryKind('R7_工事.tar')).toBe('tar');
    expect(deliveryKind('R7_工事.tar.gz')).toBe('tgz');
    expect(deliveryKind('R7_工事.tgz')).toBe('tgz');
    expect(deliveryKind('R7_工事.gz')).toBe('gz');
    expect(deliveryKind('model.ifczip')).toBe(null);   // IFC の形の書庫は成果品にしない
    expect(deliveryKind('R7_工事.rar')).toBe('rar');   // 【変更 0.4842】
    expect(deliveryKind('R7_工事')).toBe(null);
    expect(archiveLabel('lzh')).toBe('LZH');
    expect(archiveLabel('tgz')).toBe('tar.gz');
    expect(archiveLabel('7z')).toBe('7z');
    expect(archiveLabel('zip')).toBe('ZIP');
  });
  it('根の名前は書庫の名前から拡張子を外したもの', () => {
    for (const n of ['A工事.zip', 'A工事.LZH', 'A工事.lha', 'A工事.7z', 'A工事.tar', 'A工事.tgz', 'A工事.tar.gz', 'A工事.gz']) expect(zipRootName(n)).toBe('A工事');
  });
});

describe('包みの段の外し方 (stripWrapper。ZIP と分け合う)', () => {
  it('PRODUCT を入れたフォルダごと圧縮したもの', () => {
    const r = stripWrapper([{ path: 'A工事/PRODUCT/INDEX_C.XML' }, { path: 'A工事/PRODUCT/DRAWINGF/D1.P21' }, { path: 'A工事/chkres.pdf' }]);
    expect(r.kept.map(w => w.path)).toEqual(['INDEX_C.XML', 'DRAWINGF/D1.P21', 'chkres.pdf']);
    expect(r.dup).toBe(0);
  });
  it('外さないときはそのまま', () => {
    const w = [{ path: 'INDEX_C.XML' }, { path: 'A/b.txt' }];
    expect(stripWrapper(w).kept).toBe(w);
  });
});

describe('LZH の成果品', () => {
  // 成果品のフォルダごと圧縮した形 (Windows で LZH にしたもの。名前は Shift_JIS、区切りは \)。工事 = 0x8d 0x48 0x8e 0x96
  const KOUJI = [0x8d, 0x48, 0x8e, 0x96];
  const lzh = buildLzh([
    { name: ascii('INDEX_C.XML'), dir: KOUJI, data: INDEX, method: 'lh5', level: 2 },
    { name: ascii('D1.P21'), dir: KOUJI.concat(ascii('/DRAWINGF')), data: B('ISO-10303-21;'), method: 'lh5', level: 2 },
    { name: ascii('readme.txt'), dir: KOUJI.concat(ascii('/OTHRS')), data: B('その他'), method: 'lh0', level: 2 },
  ]);
  it('包みのフォルダ (工事/) を外し、書庫の名前を根にする', async () => {
    const r = await readDeliveryArchive(fileOf(lzh, 'R7_成果品.lzh'));
    expect(r.rootName).toBe('R7_成果品');
    const by = await contents(r.files);
    expect([...by.keys()].sort()).toEqual(['R7_成果品/DRAWINGF/D1.P21', 'R7_成果品/INDEX_C.XML', 'R7_成果品/OTHRS/readme.txt']);
    expect(by.get('R7_成果品/OTHRS/readme.txt')).toBe('その他');
    expect(r.notes).toEqual([]);
  });
  it('進み具合を知らせる', async () => {
    const seen: [number, number][] = [];
    await readDeliveryArchive(fileOf(lzh, 'x.lzh'), (i, n) => seen.push([i, n]));
    expect(seen[0]).toEqual([0, 3]);
    expect(seen[seen.length - 1]).toEqual([3, 3]);
  });
  it('目次から「電子成果品として開き直す」を出せる (zipSummary の delivery)', async () => {
    const l = await listArchive(fileOf(lzh, 'y.lzh'), 'lzh');
    expect(zipSummary(l).delivery).toBe(true);
  });
});

describe('tar・tar.gz の成果品', () => {
  const tar = buildTar([
    { name: 'PRODUCT/', type: '5' },
    { name: 'PRODUCT/INDEX_C.XML', data: INDEX },
    { name: 'PRODUCT/PHOTO/PIC/P0000001.JPG', data: B('jpeg') },
    { name: 'chkres.pdf', data: PDF },
    { name: '__MACOSX/._chkres.pdf', data: B('x') },
  ]);
  it('tar: PRODUCT/ を外す (chkres.pdf はそのまま、__MACOSX は除く)', async () => {
    const r = await readDeliveryArchive(fileOf(tar, '成果品.tar'));
    const by = await contents(r.files);
    expect([...by.keys()].sort()).toEqual(['成果品/INDEX_C.XML', '成果品/PHOTO/PIC/P0000001.JPG', '成果品/chkres.pdf']);
    expect(by.get('成果品/PHOTO/PIC/P0000001.JPG')).toBe('jpeg');
  });
  it('tar の中身は書庫の範囲をそのまま使う (写さない)。フォルダの中の tar を広げるときも同じ', async () => {
    const r = await readArchive(fileOf(tar, 'a.tar'), 'X/a.tar');
    const by = await contents(r.files);
    expect(by.get('X/a.tar/PRODUCT/INDEX_C.XML')).toBe(td.decode(INDEX));
    expect(by.get('X/a.tar/__MACOSX/._chkres.pdf')).toBe('x');   // 広げるときは今までどおり除かない
  });
  it('tar.gz・.tgz・中身が tar の .gz', async () => {
    const gz = zlib.gzipSync(tar);
    for (const name of ['成果品.tar.gz', '成果品.tgz', '成果品.gz']) {
      const r = await readDeliveryArchive(fileOf(gz, name));
      expect(r.rootName).toBe('成果品');
      expect(r.files.map(f => (f as any).customPath).sort()).toEqual(['成果品/INDEX_C.XML', '成果品/PHOTO/PIC/P0000001.JPG', '成果品/chkres.pdf']);
    }
  });
  it('中身が tar でない .gz は断る', async () => {
    const gz = zlib.gzipSync(B('ただの文字のファイル。tar ではない。'.repeat(40)));
    await expect(readDeliveryArchive(fileOf(gz, 'memo.gz'))).rejects.toThrow(/tar 書庫ではない/);
  });
});

// py7zr 1.x で作った成果品の書庫 (R7_A工事/PRODUCT/INDEX_C.XML・R7_A工事/PRODUCT/DRAWINGF/D1.P21・R7_A工事/chkres.pdf と、フォルダの記録)
const SEVENZ_DELIVERY = Uint8Array.from(Buffer.from('N3q8ryccAAQdjaU+AAEAAAAAAAAWAAAAAAAAAFc+RioBADtJU08tMTAzMDMtMjE7PD94bWwgdmVyc2lvbj0iMS4wIj8+PGNvbnN0ZGF0YS8+JVBERi0xLjQgZHVtbXkA4AGFALhdAACBMweuD9Hy+/1Au5RkHH7rYmP2uZeSKtl0Ulr2rEfYja3Dgp5QqWeBiL40aMmq5Q2uG3gdY653wa3YdrTDqLBB7107+IupgR3TU9NRYShUIZZ8/12XMuqdQxBRxih5R1YN5HXy75Nk2xhQWrxONy77XlM50BiXaSdzBIC2xNeFpDCQ1jFL23anK8QE3ZR3AcmfqVVBOGxjmDhksDR2m5Qi7yKC/2KiISpg4SfleTgHzNjsjbL9AAAAFwZAAQmAwAAHCwEAASEhARgMgYYAAA==', 'base64'));

describe('7z の成果品', () => {
  it('PRODUCT を入れたフォルダごと圧縮したものは、その 2 段を外す', async () => {
    const r = await readDeliveryArchive(fileOf(SEVENZ_DELIVERY, 'R7_A工事.7z'));
    expect(r.rootName).toBe('R7_A工事');
    const by = await contents(r.files);
    expect([...by.keys()].sort()).toEqual(['R7_A工事/DRAWINGF/D1.P21', 'R7_A工事/INDEX_C.XML', 'R7_A工事/chkres.pdf']);
    expect(by.get('R7_A工事/DRAWINGF/D1.P21')).toBe('ISO-10303-21;');
    expect(r.notes).toEqual([]);
  });
  it('包みが無ければそのまま、根は書庫の名前', async () => {
    const r = await readDeliveryArchive(fileOf(SEVENZ, '成果.7z'));
    expect(r.rootName).toBe('成果');
    const by = await contents(r.files);
    expect(by.get('成果/a.txt')).toBe('hello 7z\n');
    expect(by.has('成果/写真/測点.txt')).toBe(true);
  });
});

describe('ZIP はこれまでどおり (ZipDelivery.read)', () => {
  it('readDeliveryArchive に ZIP を渡すと PRODUCT/ を外す', async () => {
    const zip = buildZip([{ name: 'PRODUCT/INDEX_C.XML', data: INDEX }, { name: 'chkres.pdf', data: PDF }]);
    const r = await readDeliveryArchive(fileOf(zip, 'Z.zip'));
    expect(r.rootName).toBe('Z');
    expect(r.files.map(f => (f as any).customPath).sort()).toEqual(['Z/INDEX_C.XML', 'Z/chkres.pdf']);
  });
});
