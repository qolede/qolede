// @vitest-environment happy-dom
// 【追加 0.536】ボーリング柱状図の読み取り (BED0500 の要素名)。表示は試さない (煙試験 tests/regress/boring-smoke.mjs で見る)
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BoringDraw, buildSvg, readBoring } from '../../src/app/formats/geotech/boring-draw';

const XML = `<?xml version="1.0" encoding="Shift_JIS"?>
<!DOCTYPE ボーリング情報 SYSTEM "BED0500.DTD">
<ボーリング情報 DTD_version="5.00">
  <標題情報>
    <調査基本情報><調査名>試験調査</調査名><ボーリング名>B-1</ボーリング名></調査基本情報>
    <ボーリング基本情報><孔口標高>10.50</孔口標高><総削孔長>6.00</総削孔長></ボーリング基本情報>
  </標題情報>
  <コア情報>
    <工学的地質区分名現場土質名>
      <工学的地質区分名現場土質名_下端深度>2.00</工学的地質区分名現場土質名_下端深度>
      <工学的地質区分名現場土質名_工学的地質区分名現場土質名>盛土（砂質土）</工学的地質区分名現場土質名_工学的地質区分名現場土質名>
      <工学的地質区分名現場土質名_工学的地質区分名現場土質名記号>B</工学的地質区分名現場土質名_工学的地質区分名現場土質名記号>
    </工学的地質区分名現場土質名>
    <工学的地質区分名現場土質名>
      <工学的地質区分名現場土質名_下端深度>6.00</工学的地質区分名現場土質名_下端深度>
      <工学的地質区分名現場土質名_工学的地質区分名現場土質名>粘土</工学的地質区分名現場土質名_工学的地質区分名現場土質名>
    </工学的地質区分名現場土質名>
    <観察記事><観察記事_上端深度>0.00</観察記事_上端深度><観察記事_下端深度>2.00</観察記事_下端深度><観察記事_記事>含水少ない。¥n木片混入。</観察記事_記事></観察記事>
    <標準貫入試験>
      <標準貫入試験_開始深度>2.15</標準貫入試験_開始深度><標準貫入試験_合計打撃回数>12</標準貫入試験_合計打撃回数><標準貫入試験_合計貫入量>300</標準貫入試験_合計貫入量>
    </標準貫入試験>
    <標準貫入試験>
      <標準貫入試験_開始深度>4.15</標準貫入試験_開始深度><標準貫入試験_合計打撃回数>50</標準貫入試験_合計打撃回数><標準貫入試験_合計貫入量>150</標準貫入試験_合計貫入量>
    </標準貫入試験>
    <硬軟区分判定表><硬軟区分判定表_コード>910</硬軟区分判定表_コード><硬軟区分判定表_記号>I</硬軟区分判定表_記号></硬軟区分判定表>
    <硬軟区分><硬軟区分_下端深度>6.00</硬軟区分_下端深度><硬軟区分_硬軟区分>910</硬軟区分_硬軟区分></硬軟区分>
    <孔内水位><孔内水位_測定年月日>2001-05-21</孔内水位_測定年月日><孔内水位_削孔状況コード>1</孔内水位_削孔状況コード><孔内水位_孔内水位>3.20</孔内水位_孔内水位></孔内水位>
  </コア情報>
</ボーリング情報>`;
const parse = (s: string) => s;   // 【変更 0.11342】readBoring は XML の文字を読む (rust/kernels の boring.rs)
// 模様の種類は、地層 1 つの BED を読んで見る
const soilKind = (name: string, sym: string) => { const L = '工学的地質区分名現場土質名'; return readBoring('<ボーリング情報><コア情報><' + L + '><' + L + '_下端深度>1</' + L + '_下端深度><' + L + '_' + L + '>' + name + '</' + L + '_' + L + '><' + L + '_' + L + '記号>' + sym + '</' + L + '_' + L + '記号></' + L + '></コア情報></ボーリング情報>')!.layers[0].kind; };

describe('ボーリング柱状図', () => {
  it('BED の見分け', () => {
    expect(BoringDraw.isBed('<?xml version="1.0"?>\n<!DOCTYPE X SYSTEM "BED0500.DTD">')).toBe(true);
    expect(BoringDraw.isBed('<LandXML version="1.2">')).toBe(false);
    expect(BoringDraw.isBed('<BORING DTD_version="2.00"><ボーリング情報><ボーリング名>B</ボーリング名>')).toBe(false);
  });
  it('地層・N値・観察記事・水位・岩盤の欄を読む', () => {
    const m = readBoring(parse(XML))!;
    expect(m).not.toBeNull();
    expect(m.elev).toBe(10.5);
    expect(m.layers.map(l => [l.top, l.bottom, l.text, l.kind])).toEqual([[0, 2, '盛土（砂質土）', 'fill'], [2, 6, '粘土', 'clay']]);
    expect(m.notes[0].text).toBe('含水少ない。\n木片混入。');
    expect(m.spt.map(s => [s.depth, s.label, s.plot])).toEqual([[2.15, '12', 12], [4.15, '50/15', 50]]);
    expect(m.water).toEqual([{ date: '2001-05-21', depth: 3.2, memo: '' }]);
    expect(m.rock.map(r => [r.label, r.bands[0].text])).toEqual([['硬軟', 'I']]);
    expect(m.total).toBe(6);
  });
  it('BED でないものは null', () => {
    expect(readBoring(parse('<BORING><ボーリング情報/></BORING>'))).toBeNull();
  });
  it('縮尺で高さが変わる', () => {
    const m = readBoring(parse(XML))!;
    const a = +buildSvg(m, 20).getAttribute('height')!, b = +buildSvg(m, 40).getAttribute('height')!;
    expect(b - a).toBeCloseTo(6 * 20, 5);
  });
  it('土質の模様の分け方', () => {
    expect(soilKind('砂質シルト', 'MS')).toBe('silt');
    expect(soilKind('砂岩', '')).toBe('rock');
    expect(soilKind('', 'GM')).toBe('gravel');
    expect(soilKind('', '')).toBe('other');
  });
  const ext = '../国土交通省電子納品チェックシステム/checksys_c2200/Data1/bedxxxxr0802.xml';
  it.skipIf(!fs.existsSync(ext))('外の見本 (令和 8 年版): 柱状図にできる', () => {
    const s = new TextDecoder('shift_jis').decode(fs.readFileSync(ext));
    const m = readBoring(parse(s))!;
    expect(m.layers.length).toBeGreaterThan(5);
    expect(m.spt.length).toBe(15);
    expect(m.rock.length).toBeGreaterThan(2);
  });
});
