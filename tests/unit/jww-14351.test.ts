// 【追加 0.14351】JWW の仕様書の版 13: 点マークの形 (8・10)、ブロックの中の点マーク (回転だけ)、描く順 (並びの順・ブロックの中の 3 段)、SXF の線種 31〜62
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadBlock, CadColor, CadInsert, CadLine, CadSolid, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { base, buf, dw, fullHeader, line, newClass, w } from './jww-make';

const props = (layer = '0-0') => EntityProperties.of(layer, CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
const xy = (e: any) => { const b = e.bounds(); return [b.minX, b.minY, b.maxX, b.maxY].map(v => Math.round(v * 1000) / 1000 + 0); };

describe('点マーク', () => {
  test('8 (波形) と 10 (斜線) の大きさ', async () => {
    await JwwReader.parse(buf([...fullHeader(), ...w(0), ...w(0), ...dw(0)]));
    const mk = (code: number) => JwwReader.tenMarker(code, 0, 0, 1, 0, 0, 1, props());
    expect(xy(mk(10)[0])).toEqual([-1.768, -1.768, 1.768, 1.768]);
    expect(xy(mk(8)[0])).toEqual([-1.768, -1.768, 1.768, 1.768]);
    expect(xy(mk(2)[0])).toEqual([-1.25, -1.25, 1.25, 1.25]);
  });
  test('ブロックの中では位置だけが倍率を受け、形は裏返らず大きくならない', async () => {
    await JwwReader.parse(buf([...fullHeader(), ...w(0), ...w(0), ...dw(0)]));
    const mark = JwwReader.tenMarker(6, 10, 0, 1, 0, 0, 1, props());   // 右向きの塗り矢印 (先端 10,0)
    const blk = new CadBlock('B', new Point2D(0, 0), mark);
    const out = DocumentPostProcessor.transformInsertEntities(new CadInsert('B', new Point2D(0, 0), -2, 2, 0, props()), blk, { B: blk }, 0);
    expect(xy(out[0])).toEqual([-27.5, -1.25, -20, 1.25]);
    expect(out[0].properties().jwwMark).toBe(true);
  });
});

describe('描く順', () => {
  test('3 段の分け方: 点マークはソリッドでも「その他」、ブロックから展開した図形は分けない', () => {
    const sq = () => new CadSolid(new Point2D(0, 0), new Point2D(1, 0), new Point2D(0, 1), new Point2D(1, 1), props());
    const l = new CadLine(new Point2D(0, 0), new Point2D(1, 1), props()), s = sq(), m = sq(), inBlk = sq();
    m.properties().jwwMark = true;
    inBlk.properties().jwwInBlock = true;
    expect(CadRenderer.jwwSequence({ '': [l, m, inBlk, s] }, { first: 1, solidOrder: 0, textLast: false })).toEqual([s, l, m, inBlk]);
    expect(CadRenderer.jwwSequence({ '': [l, m, inBlk, s] }, { first: 0, solidOrder: 0, textLast: false })).toEqual([l, m, inBlk, s]);
  });
});

describe('SXF の線種', () => {
  test('31〜46 は決まった模様 (画面は 1 ビット 1 画素、印刷は ピッチ ÷ 32 mm)、47〜62 はファイルの値', async () => {
    const h = fullHeader({ lineTypes: { 2: [0x99999999, 4, 5, 5] }, sxf: { 32: { name: 'dashed', mm: [99, 99] }, 47: { name: 'user', mm: [99, 99] } } });
    const doc: any = await JwwReader.parse(buf([...h, ...w(1), ...newClass('CDataSen'), ...line(0, 0, 10, 0, base({ style: 32 })), ...w(0), ...dw(0)]));
    expect(doc._lineTypes.JWW_SXF2).toEqual([6.09375, -1.40625]);
    expect(doc._lineTypes.JWW_SXF7).toEqual([0.21875, -1.53125]);   // 8 ビットのうち 1 ビット、7 ÷ 32 mm
    expect(doc._jww.screenDash.JWW_SXF2.reduce((a: number, b: number) => a + b, 0)).toBe(16);
    expect(doc._jww.screenDash.JWW_SXF4.reduce((a: number, b: number) => a + b, 0)).toBe(32);
    expect(doc._jww.screenDash.JWW_SXF7.reduce((a: number, b: number) => a + b, 0)).toBe(8);
    expect(doc._jww.screenDash.JWW_SXF1).toBeUndefined();   // 31 番は実線
    expect(CadRenderer.JWW_STRETCH.test('JWW_SXF2')).toBe(true);
  });
});
