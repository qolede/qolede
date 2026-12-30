// @vitest-environment happy-dom
// 【追加 0.374】null の検査 (strictNullChecks) で見つかった「値が欠けた入力」の扱いの試験 (docs/strict-null.md の直す候補)。
// 壊れた・欠けたファイルの一部を小さく作って渡し、例外にならず決めたとおりに扱うことを見る。
import { describe, expect, test, vi } from 'vitest';
import { readRels, parseTheme } from '../../src/office-core/common/prelude';
import { readXlsxSheet, defaultXf } from '../../src/office-core/ooxml/xlsx';
import { Dml } from '../../src/office-core/dml/render';
import { readJtd } from '../../src/office-core/jtd/read';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { Point2D } from '../../src/cad-engine/common/model';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
// 部品の名前 → XML の文字の、小さな書庫の代わり
const zipOf = (parts: Record<string, string>): any => ({
  xml: async (p: string) => (parts[p] !== undefined ? xml(parts[p]) : null),
  text: async (p: string) => (parts[p] !== undefined ? parts[p] : null),   // 【追加 0.9914】
  bytes: async () => null,
  size: () => 0,   // 【追加 0.904】シートの大きさ (小さなシートは丸ごと解析する)
});

describe('Office の関係 (rels)', () => {
  test('Id の無い関係は入れない', async () => {
    // 【変更 0.9914】関係は部品 (ooxml.rs) が文字で読む
    const z: any = { text: async () => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="x/image" Target="a.png"/><Relationship Id="rId2" Type="x/image" Target="b.png"/></Relationships>' };
    const m = await readRels(z, 'xl/worksheets/sheet1.xml');
    expect([...m.keys()]).toEqual(['rId2']);
  });
});

describe('xlsx のシート', () => {
  test('範囲の無い結合・リンクは飛ばす', async () => {
    const z = zipOf({
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData/><mergeCells><mergeCell/><mergeCell ref="A1:B2"/></mergeCells>' +
        '<hyperlinks><hyperlink/><hyperlink ref="C3"/></hyperlinks></worksheet>',
    });
    const styles = { xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null };
    const media: any = { get: async () => null };
    const sh = await readXlsxSheet(z, 'xl/worksheets/sheet1.xml', [], parseTheme(null), styles, media, false);
    expect(sh.merges.length).toBe(1);
    expect(sh.links.size).toBe(0);
  });
});

describe('DrawingML の線', () => {
  test('lnRef に色の子が無くても例外にならず、黒の線で描く', async () => {
    const node = xml('<sp><spPr><prstGeom prst="rect"/></spPr><style><lnRef idx="1"/></style></sp>').documentElement;
    const ctx: any = { theme: parseTheme(null), media: { get: async () => null } };
    const el = await Dml.render(node, { x: 0, y: 0, w: 100, h: 50 }, ctx);
    expect(el).toBeTruthy();
    const p = el!.querySelector('path');
    expect(p && p.getAttribute('stroke')).toBe('#000000');
  });
});

describe('一太郎の本文', () => {
  test('本文の流れが無いときは、読めない理由を出す', () => {
    expect(() => readJtd(null, false)).toThrow(/本文が見つかりません/);
  });
});

describe('図面の寸法 (ブロックの無いもの)', () => {
  const renderer = () => {
    const r: any = Object.create(CadRenderer.prototype);
    r.view = { scale: 1 };
    r.renderLinearDimFromPoints = vi.fn();
    r.renderRadialDimFromPoints = vi.fn();
    r.renderSimpleDimFromPoints = vi.fn();
    return r;
  };
  const dim = (fp1: Point2D | null, fp2: Point2D | null, def: Point2D | null, mid: Point2D | null, type = 0): any => ({
    featurePoint1: () => fp1, featurePoint2: () => fp2, definitionPoint: () => def, textMidpoint: () => mid, dimensionType: () => type,
  });
  test('寸法線の点が欠けていたら描かない (例外にしない)', () => {
    const r = renderer();
    expect(() => r.renderDimensionFromPoints(dim(null, new Point2D(1, 0), null, null))).not.toThrow();
    expect(r.renderLinearDimFromPoints).not.toHaveBeenCalled();
  });
  test('定義点・文字の位置が無ければ、寸法線の点で代えて描く', () => {
    const r = renderer();
    const a = new Point2D(0, 0), b = new Point2D(10, 0);
    r.renderDimensionFromPoints(dim(a, b, null, null));
    expect(r.renderLinearDimFromPoints).toHaveBeenCalledWith(expect.anything(), a, b, b, expect.any(Number));
  });
});

// 【追加 0.381】`!` を確かめる書き方に置き換えた所 (読み取り部)
import { CoordinateTransform } from '../../src/cad-engine/common/transform';
import { checkTiffMemory } from '../../src/tiff/check-memory';
describe('欠けた値の既定 (0.381)', () => {
  test('座標の変換は、高さ・縮尺が渡されなければ 0・1 にする', () => {
    const t: any = new (CoordinateTransform as any)(1, 2);
    expect([t.maxY, t.scale]).toEqual([0, 1]);
  });
  test('TIFF のメモリーの上限が分からないときは、上限をかけない', () => {
    expect(() => checkTiffMemory(1000, 1000, 1000, null, null)).not.toThrow();
    expect(() => checkTiffMemory(1000, 1000, 1000, null, 1)).toThrow();
  });
});
