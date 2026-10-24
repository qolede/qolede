// @vitest-environment happy-dom
// 【追加 0.448】リポジトリの中の小さな見本 (tests/fixtures/。node tests/fixtures/make.mjs で作る) を読む試験。
// 外の見本 (電子成果品CADsample・一太郎の sample など) と違い、無ければ飛ばさずに失敗する。どの PC でも必ず走る。
// 数はすべて見本を作ったときに決めた値 (記録との比べ合わせではない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DxfReader, SfcReader, SxfZipReader } from '../../src/cad-engine/index';
import { OfficeCore } from '../../src/office-core/index';
import { extractRecordFields, findRecordNode } from '../../src/app/11-file-types-records';

const DIR = path.resolve(__dirname, '../fixtures');
const bytes = (name: string) => {
  const full = path.join(DIR, name);
  if (!fs.existsSync(full)) throw new Error('見本がありません: tests/fixtures/' + name + ' (node tests/fixtures/make.mjs で作る)');
  const u8 = fs.readFileSync(full);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
};
const kinds = (doc: any) => {
  const k: Record<string, number> = {};
  for (const e of doc.entities()) k[e.constructor.name] = (k[e.constructor.name] || 0) + 1;
  return k;
};

describe('CAD', () => {
  test('DXF: 線 2・円 1・円弧 1・文字 1、レイヤ 0 と WALL', async () => {
    const doc = await DxfReader.parse(bytes('min.dxf'), 'min.dxf');
    expect(kinds(doc)).toEqual({ CadArc: 1, CadCircle: 1, CadLine: 2, CadText: 1 });
    expect(Object.keys(doc.layers()).sort()).toEqual(['0', 'WALL']);
    const text = doc.entities().find((e: any) => e.constructor.name === 'CadText') as any;
    expect(text.text()).toBe('PLAN-1');
  });
  test('SFC: 線 3、レイヤ kabe と hojo、用紙 1', async () => {
    const doc = await SfcReader.parse(bytes('min.sfc'), 'min.sfc');
    expect(kinds(doc)).toEqual({ CadLine: 3 });
    expect(Object.keys(doc.layers())).toEqual(expect.arrayContaining(['kabe', 'hojo']));
    expect(doc.paperLayouts().length).toBe(1);
  });
  test('SFZ (ZIP にした SFC) は、SFC と同じ図形になる', async () => {
    const a = await SfcReader.parse(bytes('min.sfc'), 'min.sfc');
    const b = await SxfZipReader.parse(bytes('min.sfz'), 'min.sfz');
    expect(kinds(b)).toEqual(kinds(a));
    expect(Object.keys(b.layers()).sort()).toEqual(Object.keys(a.layers()).sort());
  });
});

describe('Office', () => {
  test('RTF: 日本語 (Shift_JIS) と 2 つの段落', async () => {
    const doc: any = await OfficeCore.open(new File([bytes('min.rtf')], 'min.rtf'));
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'rtf']);
      // 「電子」(2 字) + 空白 2 + seika (5) と second line (11) で 19 字、段落 2
      expect(doc.stats).toMatchObject({ chars: 19, paragraphs: 2, rows: 0, images: 0, sections: 1 });
    } finally { if (doc.destroy) doc.destroy(); }
  });
  // シートの名前などの XML の中身は、試験用の DOM (happy-dom) では名前空間の扱いがブラウザと違って読めないので、種類だけを見る
  test('docx・xlsx の種類', async () => {
    expect((await OfficeCore.sniff(bytes('min.docx'))).kind).toBe('docx');
    expect((await OfficeCore.sniff(bytes('min.xlsx'))).kind).toBe('xlsx');
    expect((await OfficeCore.sniff(bytes('min.rtf'))).zip).toBe(false);
  });
});

describe('管理ファイル (XML)', () => {
  test('写真ファイル名から 1 件分の要素を探し、管理項目を並べて取り出す', () => {
    const xml = new TextDecoder().decode(bytes('PHOTO.XML'));
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const names = Array.from(doc.getElementsByTagName('写真ファイル名'));
    expect(names.map(n => n.textContent)).toEqual(['P0000001.JPG', 'P0000002.JPG']);
    const rec = findRecordNode(names[0].firstChild as Node, 'PHOTO') as Element;
    expect(rec.nodeName).toBe('写真情報');
    // 空の項目 (写真ファイル日本語名) は出さない
    expect(extractRecordFields(rec)).toEqual([['シリアル番号', '1'], ['写真ファイル名', 'P0000001.JPG'],
      ['写真-大分類', '工事'], ['写真区分', '施工状況写真'], ['工種', '土工'], ['参考図ファイル名', 'D0000001.JPG']]);
  });
});
