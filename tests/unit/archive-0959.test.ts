// @vitest-environment happy-dom
// 【追加 0.959】フォルダの中の LZH・tar・gz・tar.gz・ifcZIP (common/archive)
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { archiveKind, gzName, lzhEntries, readArchive, listArchive } from '../../src/common/archive/archive';
import { lh5Decode } from '../../src/common/archive/lh5';
import { zipChildren, zipSummary } from '../../src/app/delivery/zip-children';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildLzh, buildTar, lhEncode } from '../fixtures/lzh-make.mjs';
// @ts-ignore
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
// 「写真」「図」の Shift_JIS
const SJIS_SHASHIN = [0x8e, 0xca, 0x90, 0x5e], SJIS_ZU = [0x90, 0x7d];
// 繰り返しの多い中身 (一致が出る) と、ばらばらの中身 (文字だけ)
const text = (n: number) => { let s = ''; for (let i = 0; s.length < n; i++) s += '測点 No.' + (i % 37) + ' 地盤高 ' + (12.3 + (i % 11)).toFixed(2) + '\n'; return B(s.slice(0, n)); };
const noise = (n: number) => { const u = new Uint8Array(n); let x = 12345; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; u[i] = x >>> 24; } return u; };
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });

describe('archiveKind', () => {
  it('拡張子から種類', () => {
    expect(archiveKind('a.ZIP')).toBe('zip');
    expect(archiveKind('model.ifczip')).toBe('zip');
    expect(archiveKind('古い.LZH')).toBe('lzh');
    expect(archiveKind('x.lha')).toBe('lzh');
    expect(archiveKind('x.tar')).toBe('tar');
    expect(archiveKind('x.tar.gz')).toBe('tgz');
    expect(archiveKind('x.tgz')).toBe('tgz');
    expect(archiveKind('x.csv.gz')).toBe('gz');
    expect(archiveKind('x.7z')).toBe('7z');   // 【変更 0.1193】7z も開く
    expect(archiveKind('x.rar')).toBe('rar');   // 【変更 0.4842】
    expect(archiveKind('x.svgz')).toBe(null);
  });
});

describe('-lh5-・-lh6-・-lh7- の展開', () => {
  for (const m of [5, 6, 7]) {
    it('-lh' + m + '- 往復 (一致の多い中身・ばらばらの中身・空)', () => {
      const np = m === 5 ? 14 : m === 6 ? 16 : 17, pbit = m === 5 ? 4 : 5;
      for (const d of [text(70000), noise(5000), new Uint8Array(0), B('a')]) {
        expect(Buffer.from(lh5Decode(lhEncode(d, m), d.length, { np, pbit })).equals(Buffer.from(d))).toBe(true);
      }
    });
  }
  it('-lh7- の遠い一致 (8 KB より遠い) を -lh5- の表では読めない', () => {
    const d = new Uint8Array([...noise(40000), ...noise(40000).subarray(0, 300)]);
    const enc = lhEncode(d, 7);
    expect(Buffer.from(lh5Decode(enc, d.length, { np: 17, pbit: 5 })).equals(Buffer.from(d))).toBe(true);
    expect(() => lh5Decode(enc, d.length)).toThrow();
  });
});

describe('LZH の目次と取り出し', () => {
  const a = text(20000), b = noise(3000), c = B('無圧縮');
  const lzh = buildLzh([
    { name: ascii('a.txt'), data: a, method: 'lh5', level: 0 },
    { name: SJIS_ZU.concat(ascii('.dat')), dir: SJIS_SHASHIN, data: b, method: 'lh6', level: 1 },
    { name: ascii('c.txt'), dir: ascii('sub/deep'), data: c, method: 'lh0', level: 2 },
    { name: ascii('d.bin'), data: a, method: 'lh7', level: 2 },
    { name: ascii('dir'), method: 'lhd', level: 1 },
    { name: ascii('old.txt'), data: c, method: 'lh3', level: 1 }   // 【変更 0.1110】-lh1- は展開できるようになったので、まだ断る -lh3- にした
  ]);
  it('名前 (Shift_JIS・区切り)・大きさ・方式', () => {
    const e = lzhEntries(lzh);
    expect(e.map(x => x.name)).toEqual(['a.txt', '写真/図.dat', 'sub/deep/c.txt', 'd.bin', 'dir/', 'old.txt']);
    expect(e.map(x => x.uSize)).toEqual([a.length, b.length, c.length, a.length, 0, c.length]);
    expect(e[4].dir).toBe(true);
    expect(e[5].bad).toBe('未対応の方式 -lh3-');
    expect(e.broken).toBeUndefined();
    expect(zipSummary(e).bad).toBe(1);
  });
  it('取り出すと中身が一致し、customPath は「base/中のパス」', async () => {
    const r = await readArchive(fileOf(lzh, '古い.lzh'), '工事/OTHRS/古い.lzh');
    expect(r.files.map(f => (f as any).customPath)).toEqual(['工事/OTHRS/古い.lzh/a.txt', '工事/OTHRS/古い.lzh/写真/図.dat', '工事/OTHRS/古い.lzh/sub/deep/c.txt', '工事/OTHRS/古い.lzh/d.bin']);
    const got = await Promise.all(r.files.map(async f => new Uint8Array(await f.arrayBuffer())));
    expect(Buffer.from(got[0]).equals(Buffer.from(a))).toBe(true);
    expect(Buffer.from(got[1]).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(got[2]).equals(Buffer.from(c))).toBe(true);
    expect(Buffer.from(got[3]).equals(Buffer.from(a))).toBe(true);
    expect(r.notes.join('。')).toContain('取り出せなかった 1 件があります (未対応の方式 -lh3-)');
  });
  it('CRC が合わない中身は取り出さずに知らせる', async () => {
    const bad = buildLzh([{ name: ascii('x.txt'), data: text(500), crc: 1234 }, { name: ascii('y.txt'), data: B('ok') }]);
    const r = await readArchive(fileOf(bad, 'b.lzh'), 'b.lzh');
    expect(r.files.map(f => f.name)).toEqual(['y.txt']);
    expect(r.notes.join('。')).toContain('取り出せなかった 1 件');
  });
  it('途中で切れた書庫は、読めた所まで', () => {
    const cut = lzh.subarray(0, lzh.length - 40);
    const e = lzhEntries(cut);
    expect(e.length).toBeGreaterThan(0);
    expect(e.broken).toBe(1);
  });
  it('自己解凍の書庫 (先頭が MZ) は最初の頭を探す', () => {
    const sfx = new Uint8Array([0x4d, 0x5a, ...new Array(300).fill(0x90), ...lzh]);
    expect(lzhEntries(sfx).map(x => x.name)[0]).toBe('a.txt');
  });
  it('木の行と記録 (呼び名 LZH)', async () => {
    const r = await readArchive(fileOf(lzh, '古い.lzh'), 'root/古い.lzh');
    const c = zipChildren('root/古い.lzh', '古い.lzh', 'root/古い.lzh', r.files, () => false, 0, 'LZH');
    expect(c.fileCount).toBe(4);
    expect(c.nodes.map(n => n.text)).toEqual(['写真  (1)', 'sub  (1)', 'a.txt', 'd.bin']);
    expect(c.recs.find(x => x.name === 'a.txt')!.attrHtml).toContain('LZH「古い.lzh」の中のファイル');
  });
});

describe('tar・gz・tar.gz', () => {
  const tar = buildTar([
    { name: 'PHOTO/', type: '5' },
    { name: 'PHOTO/a.txt', data: B('写真の説明') },
    { name: 'long/' + 'x'.repeat(120) + '.txt', data: B('長い名前'), long: true },
    { name: 'link', type: '2' }
  ]);
  it('tar: ディレクトリ・長い名前・リンク', async () => {
    const e = await listArchive(fileOf(tar, 'a.tar'), 'tar');
    expect(e.map(x => x.name)).toEqual(['PHOTO/', 'PHOTO/a.txt', 'long/' + 'x'.repeat(120) + '.txt', 'link']);
    expect(e[3].bad).toBe('リンク');
    const r = await readArchive(fileOf(tar, 'a.tar'), 'a.tar');
    expect(r.files.map(f => (f as any).customPath)).toEqual(['a.tar/PHOTO/a.txt', 'a.tar/long/' + 'x'.repeat(120) + '.txt']);
    expect(await r.files[0].text()).toBe('写真の説明');
    expect(r.files[0].lastModified).toBe(1700000000 * 1000);
  });
  it('tar.gz', async () => {
    const tgz = new Uint8Array(zlib.gzipSync(tar));
    const r = await readArchive(fileOf(tgz, 'a.tgz'), 'a.tgz');
    expect(r.files.map(f => f.name)).toEqual(['a.txt', 'x'.repeat(120) + '.txt']);
    expect(await r.files[1].text()).toBe('長い名前');
  });
  it('gz: 元の名前は頭から、無ければ .gz を外した名前', async () => {
    const body = B('X,Y\n1,2\n');
    const plain = new Uint8Array(zlib.gzipSync(body));
    expect(gzName(plain)).toBe(null);
    let r = await readArchive(fileOf(plain, '測点.csv.gz'), 'f/測点.csv.gz');
    expect(r.files.map(f => (f as any).customPath)).toEqual(['f/測点.csv.gz/測点.csv']);
    expect(await r.files[0].text()).toBe('X,Y\n1,2\n');
    // FNAME 付きの頭 (flags 0x08)
    const raw = zlib.deflateRawSync(body);
    const crc = zlib.crc32(body);
    const named = new Uint8Array([0x1f, 0x8b, 8, 8, 0, 0, 0, 0, 0, 3, ...Buffer.from('元.csv', 'utf8'), 0, ...raw,
      crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, crc >>> 24, body.length, 0, 0, 0]);
    expect(gzName(named)).toBe('元.csv');
    const e = await listArchive(fileOf(named, 'x.gz'), 'gz');
    expect(e[0].uSize).toBe(body.length);
    r = await readArchive(fileOf(named, 'x.gz'), 'x.gz');
    expect(r.files[0].name).toBe('元.csv');
  });
  it('壊れた gz は形式の誤りとして伝える', async () => {
    const r = readArchive(fileOf(new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 'x.gz'), 'x.gz');
    const res = await r;
    expect(res.files.length).toBe(0);
    expect(res.notes.join('')).toContain('取り出せなかった 1 件');
  });
});

describe('ifcZIP', () => {
  it('中身は ZIP として読む', async () => {
    const z = new File([buildZip([{ name: 'model.ifc', data: B('ISO-10303-21;') }])], 'm.ifczip');
    const r = await readArchive(z, 'f/m.ifczip');
    expect(r.files.map(f => (f as any).customPath)).toEqual(['f/m.ifczip/model.ifc']);
  });
});
