import fs from 'node:fs';
import path from 'node:path';
// 【追加 0.1211】LibreDWG (GPLv3 以降) の dwg.spec と突き合わせて DWG に足した描き方の試験 (0.1211〜)。
// 見本の図面はリポジトリに入れない。QD_DWG_R12_SAMPLES = LibreDWG の test/test-data があるときだけ、DWG と同じ図面の DXF とを比べる
import { describe, expect, test, vi } from 'vitest';
import { DwgHelpers, DwgReader, DxfReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_DWG_R12_SAMPLES || '';
const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const has = (stem: string) => !!DIR && fs.existsSync(path.join(DIR, stem + '.dwg')) && fs.existsSync(path.join(DIR, stem + '.dxf'));
const round = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
/** 図形の種類ごとの、ハンドル (大文字) と形の値 */
const shapes = (doc: any, kinds: string[]) => doc.entities()
  .filter((e: any) => kinds.includes(e.constructor.name))
  .map((e: any) => round({ k: e.constructor.name, h: String(e.properties().handle).toUpperCase(), p1: e.p1, p2: e.p2, p3: e.p3, p4: e.p4, fit: e.fitPts }))
  .sort();

describe('0.1211 引出線 (LEADER) の矢印とスプライン', () => {
  for (const stem of ['r14/Leader', '2000/Leader', '2004/Leader', '2007/Leader', '2010/Leader', '2013/Leader', '2018/Leader', '2000/TS1']) {
    test.skipIf(!has(stem))(stem + ': 矢印 (SOLID) と曲線の引出線が DXF と同じ', async () => {
      const a = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const sa = shapes(a, ['CadSolid', 'CadSpline']), sb = shapes(b, ['CadSolid', 'CadSpline']);
      expect(sa.length).toBeGreaterThan(0);
      if (stem === 'r14/Leader') {   // R14 の DXF は代理図形の書き方が DWG と違う (DWG は本物の図形) ので、引出線の分だけ比べる
        const lead = (s: string[]) => s.filter(x => /"h":"72E"/.test(x));
        expect(lead(sa)).toEqual(lead(sb));
      } else expect(sa).toEqual(sb);
    }, 60000);
  }
});

describe('0.1212 ヘッダーを LTSCALE より後ろまで読む', () => {
  test('DXF と同じ名前の表にする ($EXTMIN などは入れない。$ACADVER は入れない)', () => {
    const h = DwgHelpers.headerRecord({ ltScale: 2, textSize: 2.5, lunits: 2, attMode: 0, pdMode: 35, pdSize: -5, dimScale: 100, dimAsz: 2.5, dimTxt: 3, dimGap: 1, insUnits: 6, lwDisplay: false, tdCreate: 2458202.5, tdUtc: true, extMin: [0, 0], extMax: [1, 1] });
    expect(h).toEqual({ $LTSCALE: '2', $TEXTSIZE: '2.5', $LUNITS: '2', $ATTMODE: '0', $PDMODE: '35', $PDSIZE: '-5', $DIMSCALE: '100', $DIMASZ: '2.5', $DIMTXT: '3', $DIMGAP: '1', $INSUNITS: '6', $TDUCREATE: '2458202.5', $LWDISPLAY: '0' });
    expect(DwgHelpers.headerRecord(null)).toEqual({});
  });
  // R13〜R2018 の見本で、点の形・属性・寸法・単位の値が同じ図面の DXF と同じ ($INSUNITS は R2000 から)
  const KEYS = ['$ATTMODE', '$PDMODE', '$PDSIZE', '$DIMSCALE', '$DIMASZ', '$DIMTXT', '$DIMGAP', '$INSUNITS', '$LWDISPLAY', '$TDUCREATE'];   // R2000 からの作成日時は世界時。更新日時は DXF を後で書き出したので比べない
  for (const stem of ['example_r13', 'example_r14', 'example_2000', 'example_2004', 'example_2007', 'example_2010', 'example_2013', 'example_2018', '2000/PolyLine2D', '2004/Surface', '2010/gh209_1', '2018/Dynblocks']) {
    test.skipIf(!has(stem))(stem, async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b: any = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const vars = (d: any) => d.header().variables || d.header();   // DWG の読み取り部は素の表を渡す
      const ha = vars(a), hb = vars(b);
      let n = 0;
      for (const k of KEYS) {
        if (hb[k] === undefined || (/^\$(INSUNITS|TDU)/.test(k) && /r1[34]/.test(stem))) continue;
        expect([k, Number(ha[k])]).toEqual([k, expect.closeTo(Number(hb[k]), 4)]);
        n++;
      }
      expect(n).toBeGreaterThanOrEqual(/r1[34]/.test(stem) ? 7 : 9);
    }, 60000);
  }
  test.skipIf(!has('example_2000'))('$PDMODE があれば DWG の点も DXF と同じ形で描く', async () => {
    const spy = vi.spyOn(DwgHelpers, '_readHeaderRest').mockImplementation((_r, _v, out) => { out.pdMode = 3; out.pdSize = 1; });
    try {
      const real = DwgHelpers.readHeaderVars;
      const sp2 = vi.spyOn(DwgHelpers, 'readHeaderVars').mockImplementation((...a: Parameters<typeof real>) => { const v = real.apply(DwgHelpers, a); if (v) v.pdMode = 3; return v; });
      const a: any = await DwgReader.parse(rd(path.join(DIR, 'example_2000.dwg')), 'x');
      sp2.mockRestore();
      expect(a.entities().some((e: any) => e.constructor.name === 'CadPoint')).toBe(false);
    } finally { spy.mockRestore(); }
  }, 60000);
});

describe('0.1213 文字スタイル (STYLE) の名前と縦書き', () => {
  // 文字 (TEXT・ATTRIB) から作った文字だけ。表のセルなどから組み立てた文字はスタイルを持たない
  const texts = (d: any) => [...d._entities, ...Object.values(d._blocks || {}).flatMap((b: any) => b.entities())]
    .filter((e: any) => e.constructor.name === 'CadText' && e.style);
  for (const stem of ['example_r14', 'example_2000', 'example_2004', 'example_2007', 'example_2010', 'example_2013', 'example_2018']) {
    test.skipIf(!has(stem))(stem + ': 文字に文字スタイルの名前が付く (縦書きではない)', async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const ts = texts(a);
      expect(ts.length).toBeGreaterThan(0);
      expect(ts.every((t: any) => String(t.style).toUpperCase() === 'STANDARD' && !t.isVert)).toBe(true);
    }, 60000);
  }
  test.skipIf(!DIR || !fs.existsSync(path.join(DIR, '2013/gh44-error.dwg')))('2013/gh44-error: 名前の違う文字スタイルを引ける', async () => {
    const a: any = await DwgReader.parse(rd(path.join(DIR, '2013/gh44-error.dwg')), 'x');
    const names = new Set<string>(texts(a).map((e: any) => String(e.style).toUpperCase()));
    expect([...names]).toEqual(expect.arrayContaining(['CALIBRI 2MM', 'CALIBRI 7MM']));
  }, 60000);
  test('形の印 (1 つ目) と縦書きの印 (2 つ目) の順', async () => {
    // LibreDWG の dwg.spec の注 (「ODA の文書は誤り」) どおり、形の印が先。見本 (R14〜R2018 の Leader) の ltypeshp.shx のスタイルで確かめた
    const { BaseDwgParser } = await import('../../src/cad-engine/dwg-base');
    const bits = [false, true];
    const fake: any = {
      objectMap: new Map([[1n, 0]]), ver: 15,
      getObjectReaderAndType: () => ({ type: 53, stringReader: null, reader: { readBit: () => bits.shift() ?? false, readBS: () => 0, readText: () => 'TATE' } }),
      _objHead: () => ({}), readNameString: (r: any) => r.readText(),
    };
    // 名前の後ろの 64 の印 B・番号 BS・外部参照 B を読み飛ばしてから 形・縦書き
    bits.unshift(false, false);
    expect(BaseDwgParser.prototype.resolveTextStyle.call(fake, 1n)).toEqual({ name: 'TATE', vertical: true });
  });
  test.skipIf(!has('example_2000'))('縦書きの文字スタイルの文字は縦に組む', async () => {
    const { BaseDwgParser } = await import('../../src/cad-engine/dwg-base');
    const spy = vi.spyOn(BaseDwgParser.prototype, 'resolveTextStyle').mockReturnValue({ name: 'TATE', vertical: true });
    try {
      const a: any = await DwgReader.parse(rd(path.join(DIR, 'example_2000.dwg')), 'x');
      const ts = texts(a);
      expect(ts.length).toBeGreaterThan(0);
      expect(ts.every((t: any) => t.isVert && t.style === 'TATE')).toBe(true);
    } finally { spy.mockRestore(); }
  }, 60000);
});
