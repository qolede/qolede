// @vitest-environment happy-dom
// 【追加 0.954】フォルダの中の ZIP: 包みの段を外さずに取り出す、ツリーの行と記録を作る、目次の数・電子成果品の見分け
import { describe, expect, it } from 'vitest';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { ZipReader } from '../../src/common/archive/zip';
import { zipChildren, zipSummary } from '../../src/app/delivery/zip-children';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => Buffer.from(s, 'utf8');
const zipOf = (entries: any[], name = '添付.zip') => new File([buildZip(entries)], name, { lastModified: 1 });

describe('フォルダの中の ZIP', () => {
  it('base を渡すと PRODUCT/ を外さず、customPath は「base/中のパス」', async () => {
    const z = zipOf([
      { name: 'PRODUCT/INDEX_C.XML', data: B('<a/>') },
      { name: 'PRODUCT/OTHRS/memo.txt', data: B('メモ') },
      { name: 'chkres.pdf', data: B('%PDF') }
    ]);
    const r = await ZipDelivery.read(z, () => {}, { base: '工事/OTHRS/添付.zip' });
    expect(r.rootName).toBe('工事/OTHRS/添付.zip');
    expect(r.files.map(f => f.customPath)).toEqual([
      '工事/OTHRS/添付.zip/PRODUCT/INDEX_C.XML', '工事/OTHRS/添付.zip/PRODUCT/OTHRS/memo.txt', '工事/OTHRS/添付.zip/chkres.pdf']);
    // base を渡さなければ今までどおり (納品 ZIP は PRODUCT/ を外す)
    const d = await ZipDelivery.read(z);
    expect(d.files.map(f => f.customPath)).toEqual(['添付/INDEX_C.XML', '添付/OTHRS/memo.txt', '添付/chkres.pdf']);
  });

  it('記録と木の行: id は ZIP の行の id の下、フォルダが先、件数つき、隠すファイルは出さない', async () => {
    const z = zipOf([
      { name: 'b.pdf', data: B('%PDF') },
      { name: 'PHOTO/P0000001.JPG', data: B('jpg') },
      { name: 'PHOTO/sub/P0000002.JPG', data: B('jpg') },
      { name: 'PHOTO/PHOTO.XML', data: B('<x/>') },
      { name: 'a.zip', data: B('PK') }
    ]);
    const base = 'root/OTHRS/添付.zip';
    const r = await ZipDelivery.read(z, () => {}, { base });
    const c = zipChildren('root/OTHRS/添付.zip', '添付.zip', base, r.files, (x, p) => x === 'xml' && /PHOTO\.XML$/.test(p), 100);
    expect(c.fileCount).toBe(4);
    expect(c.nodes.map(n => [n.id, n.text, n.icon])).toEqual([
      ['root/OTHRS/添付.zip/PHOTO', 'PHOTO  (2)', '📁'],
      ['root/OTHRS/添付.zip/b.pdf', 'b.pdf', '📄'],
      ['root/OTHRS/添付.zip/a.zip', 'a.zip', '📄']
    ]);
    const photo = c.nodes[0];
    expect(photo.children!.map(n => n.id)).toEqual(['root/OTHRS/添付.zip/PHOTO/sub', 'root/OTHRS/添付.zip/PHOTO/P0000001.JPG']);
    expect(photo.state).toEqual({ collapsed: true });
    const byId = new Map(c.recs.map(x => [x.id, x]));
    expect(byId.get('root/OTHRS/添付.zip/PHOTO')!.type).toBe('folder');
    expect(byId.get('root/OTHRS/添付.zip/b.pdf')!.type).toBe('doc');
    expect(byId.get('root/OTHRS/添付.zip/PHOTO/P0000001.JPG')!.type).toBe('image');
    expect(byId.get('root/OTHRS/添付.zip/a.zip')!.type).toBe('archive');   // 中の ZIP も同じように広げられる
    expect(byId.has('root/OTHRS/添付.zip/PHOTO/PHOTO.XML')).toBe(false);
    expect(byId.get('root/OTHRS/添付.zip/b.pdf')!.attrHtml).toContain('ZIP「添付.zip」の中のファイル');
    expect(await byId.get('root/OTHRS/添付.zip/b.pdf')!.file!.text()).toBe('%PDF');
    expect(c.metas.map(([id, m]) => [id.split('/').pop(), m.scanOrder])).toEqual([['b.pdf', 100], ['P0000001.JPG', 101], ['P0000002.JPG', 102], ['a.zip', 103]]);
  });

  it('名前に < を含むファイル・フォルダも文字のまま (木の行は文字。HTML にしない)', async () => {
    const base = 'root/x.zip';
    const r = await ZipDelivery.read(zipOf([{ name: 'L<100m/図<1>.pdf', data: B('%PDF') }]), () => {}, { base });
    const c = zipChildren('root/x.zip', 'x.zip', base, r.files);
    expect(c.nodes[0].text).toBe('L<100m  (1)');
    expect(c.nodes[0].children![0].text).toBe('図<1>.pdf');
    expect(c.recs[1].attrHtml).toContain('図&lt;1&gt;.pdf');
  });

  it('目次の数と、電子成果品を圧縮したものかの見分け', async () => {
    const plain = zipSummary(await ZipReader.listEntriesOfBlob(zipOf([
      { name: 'dir/', data: Buffer.alloc(0), method: 0 }, { name: 'dir/a.txt', data: B('12345') }, { name: '__MACOSX/._a', data: B('x') }])));
    expect(plain.files.length).toBe(2);
    expect(plain.paths).toEqual(['dir/a.txt']);
    expect(plain.bytes).toBe(6);
    expect(plain.delivery).toBe(false);
    for (const n of ['INDEX_C.XML', 'PRODUCT/INDEX_D.XML', '工事/INDEX_C.XML']) {
      const s = zipSummary(await ZipReader.listEntriesOfBlob(zipOf([{ name: n, data: B('<a/>') }, { name: 'chkres.pdf', data: B('%PDF') }])));
      expect(s.delivery).toBe(true);
    }
  });
});
