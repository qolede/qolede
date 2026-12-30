// @vitest-environment happy-dom
// 【追加 0.537】納品 ZIP の読み取り (画面に触らない部分)。表示は試さない (煙試験 tests/regress/zip-smoke.mjs で見る)
import { describe, expect, it } from 'vitest';
import { ZipDelivery, cleanEntryPath, wrapperOf, zipRootName } from '../../src/common/delivery/zip-delivery';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { SJIS_NAME, buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => Buffer.from(s, 'utf8');
const zipOf = (entries: any[], name = '成果品.zip') => new File([buildZip(entries)], name, { lastModified: 1 });

describe('納品 ZIP', () => {
  it('パスのそろえ方', () => {
    expect(cleanEntryPath('PRODUCT\\DRAWINGF/a.p21')).toBe('PRODUCT/DRAWINGF/a.p21');
    expect(cleanEntryPath('/abs/x.txt')).toBe('abs/x.txt');
    expect(cleanEntryPath('a/../b.txt')).toBeNull();
    expect(cleanEntryPath('C:/x.txt')).toBeNull();
    expect(cleanEntryPath('./')).toBeNull();
    expect(zipRootName('R7_工事.ZIP')).toBe('R7_工事');
  });
  it('目次を読み、中身を ZIP の名前の下のパスで取り出す (UTF-8・Shift_JIS・無圧縮・ディレクトリ・重複・危ないパス)', async () => {
    const z = zipOf([
      { name: 'PRODUCT/', data: Buffer.alloc(0), method: 0 },
      { name: 'PRODUCT/INDEX_C.XML', data: B('<a>こんにちは</a>') },
      { name: 'PRODUCT/OTHRS/memo.txt', data: B('メモ'), method: 0 },
      { name: SJIS_NAME, data: B('写真'), utf8: false },
      { name: 'product/index_c.xml', data: B('重複') },
      { name: '../evil.txt', data: B('x') },
      { name: '__MACOSX/._a', data: B('x') }
    ]);
    const r = await ZipDelivery.read(z);
    expect(r.rootName).toBe('成果品');
    expect(r.files.map(f => f.customPath)).toEqual(['成果品/INDEX_C.XML', '成果品/OTHRS/memo.txt', '成果品/PHOTO/写真.txt']);
    expect(r.files.map(f => f.name)).toEqual(['INDEX_C.XML', 'memo.txt', '写真.txt']);
    expect(await r.files[0].text()).toBe('<a>こんにちは</a>');
    expect(await r.files[1].text()).toBe('メモ');
    expect(r.notes.join('/')).toMatch(/パスが正しくない 1 件/);
    expect(r.notes.join('/')).toMatch(/重複 1 件/);
  });
  it('PRODUCT の直下に管理ファイルがあれば、PRODUCT の中身を根にする (chkres.pdf はその外のまま)', async () => {
    const r = await ZipDelivery.read(zipOf([
      { name: 'PRODUCT/INDEX_C.XML', data: B('<a/>') }, { name: 'product/DRAWINGF/a.p21', data: B('x') }, { name: 'chkres.pdf', data: B('x') }
    ], 'R7.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['R7/INDEX_C.XML', 'R7/DRAWINGF/a.p21', 'R7/chkres.pdf']);
  });
  // 【変更 0.920】0.919 までは、PRODUCT 以外の名前で包んだフォルダは外さなかった (A工事/INDEX_C.XML は R7/A工事/INDEX_C.XML のまま)
  it('直下のフォルダが 1 つだけで、その中に管理ファイルがあれば、その段も外す (直下のファイルはそのまま)', async () => {
    const r = await ZipDelivery.read(zipOf([
      { name: 'A工事/', data: Buffer.alloc(0), method: 0 },
      { name: 'A工事/INDEX_C.XML', data: B('<a/>') }, { name: 'a工事/DRAWINGF/a.p21', data: B('x') }, { name: 'chkres.pdf', data: B('x') },
      { name: '__MACOSX/A工事/._INDEX_C.XML', data: B('x') }
    ], 'R7.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['R7/INDEX_C.XML', 'R7/DRAWINGF/a.p21', 'R7/chkres.pdf']);
  });
  // 【追加 0.938】Fable レビュー B7
  it('PRODUCT を入れたフォルダごと圧縮したものは、その 2 段を外す (PRODUCT の外のファイルは包みの段だけ外す)', async () => {
    expect(wrapperOf(['A工事/PRODUCT/INDEX_C.XML', 'A工事/chkres.pdf'])).toBe('A工事/PRODUCT/');
    const r = await ZipDelivery.read(zipOf([
      { name: 'A工事/PRODUCT/INDEX_C.XML', data: B('<a/>') }, { name: 'A工事/PRODUCT/DRAWINGF/a.p21', data: B('x') }, { name: 'A工事/chkres.pdf', data: B('x') }
    ], 'R7.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['R7/INDEX_C.XML', 'R7/DRAWINGF/a.p21', 'R7/chkres.pdf']);
  });
  // 【追加 0.939】Fable レビュー C4
  it('包みの段を外した結果が直下のファイルと同じパスになるときは、1 つだけ残す', async () => {
    const r = await ZipDelivery.read(zipOf([
      { name: 'A工事/PRODUCT/INDEX_C.XML', data: B('<a/>') }, { name: 'A工事/chkres.pdf', data: B('x') }, { name: 'chkres.pdf', data: B('y') }
    ], 'R7.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['R7/INDEX_C.XML', 'R7/chkres.pdf']);
  });
  it('外さないとき: 直下に管理ファイルがある・直下のフォルダが 2 つ以上・包んだフォルダの直下に管理ファイルが無い', () => {
    expect(wrapperOf(['INDEX_C.XML', 'A工事/INDEX_C.XML'])).toBe('');
    expect(wrapperOf(['A工事/INDEX_C.XML', 'B工事/INDEX_C.XML'])).toBe('');
    expect(wrapperOf(['A工事/DRAWINGF/INDEX_D.XML', 'A工事/memo.txt'])).toBe('');
    expect(wrapperOf(['A工事/memo.xml'])).toBe('');
    expect(wrapperOf(['A工事/INDEX_C.XML', 'chkres.pdf'])).toBe('A工事/');
    expect(wrapperOf(['PRODUCT/INDEX_C.XML', 'OTHER/x.txt'])).toBe('PRODUCT/');   // PRODUCT は今までどおり、ほかにフォルダがあっても外す
  });
  it('暗号化は飛ばして知らせる', async () => {
    const r = await ZipDelivery.read(zipOf([{ name: 'a.txt', data: B('a'), encrypted: true }, { name: 'b.txt', data: B('b') }]));
    expect(r.files.map(f => f.name)).toEqual(['b.txt']);
    expect(r.notes.join('')).toMatch(/暗号化された 1 件/);
  });
  it('ZIP でないものは断る', async () => {
    await expect(ZipDelivery.read(new File([new Uint8Array(100)], 'x.zip'))).rejects.toThrow(/ZIP/);
  });
  it('進み具合を知らせる', async () => {
    const seen: string[] = [];
    await ZipDelivery.read(zipOf([{ name: 'a.txt', data: B('a') }, { name: 'b.txt', data: B('b') }]), (i, n, p) => seen.push(i + '/' + n + ' ' + p));
    expect(seen).toEqual(['0/2 a.txt', '1/2 b.txt', '2/2 ']);
  });
});
