// @vitest-environment happy-dom
// 【追加 0.695】0.653 のレビューの X19・X47・X48 と、0.680 のレビューの旧版 BED 柱状図・柱状図の標高と孔内水位・土質表の算定不能と NP。
// 入力はレビューの台本 (reports/review-0653-boring-*・soil-*、review-0680-boring-*・soil-list-sentinel-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { buildSvg, readBoring } from '../../src/app/formats/geotech/boring-draw';
import { readSoil } from '../../src/app/formats/geotech/soil-table';
// 【変更 0.11341】読みは rust/kernels の soil.rs (readSoil が文字から読む。版は ver)
const readSoilList = (t: string) => { const r = readSoil(t); if (!r || r.kind !== 'list') throw new Error('一覧表でない'); return r; };

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const bed = (ver: string, base: string, core: string) => '<?xml version="1.0"?><!DOCTYPE ボーリング情報 SYSTEM "BED0' + ver.replace('.', '') + '.DTD"><ボーリング情報 DTD_version="' + ver + '">' +
  '<標題情報><ボーリング基本情報>' + base + '</ボーリング基本情報></標題情報><コア情報>' + core + '</コア情報></ボーリング情報>';
const L = '工学的地質区分名現場土質名';
const layer = (b: string, n: string) => '<' + L + '><' + L + '_下端深度>' + b + '</' + L + '_下端深度><' + L + '_' + L + '>' + n + '</' + L + '_' + L + '></' + L + '>';
const spt = (d: string, hits: string, pen: string) => '<標準貫入試験><標準貫入試験_開始深度>' + d + '</標準貫入試験_開始深度><標準貫入試験_合計打撃回数>' + hits + '</標準貫入試験_合計打撃回数><標準貫入試験_合計貫入量>' + pen + '</標準貫入試験_合計貫入量></標準貫入試験>';
const texts = (svg: SVGSVGElement) => Array.from(svg.querySelectorAll('text')).map(t => t.textContent || '');

describe('旧版 BED (BED0210・BED0300)', () => {
  const old = bed('3.00', '<孔口標高>10</孔口標高><総掘進長>23.00</総掘進長>',
    '<土質岩種区分><土質岩種区分_下端深度>1.80</土質岩種区分_下端深度><土質岩種区分_土質岩種区分1>埋土</土質岩種区分_土質岩種区分1><土質岩種区分_土質岩種記号1>FI</土質岩種区分_土質岩種記号1></土質岩種区分>' + spt('3.15', '17', '30'));
  test('地層を 土質岩種区分 から、総長を 総掘進長 から読む', () => {
    const m = readBoring(xml(old));
    expect(m && m.layers.map(l => [l.bottom, l.text, l.sym])).toEqual([[1.8, '埋土', 'FI']]);
    expect(m && m.total).toBe(23);
    expect(m && Object.fromEntries(m.head)['総削孔長']).toBe('23.00 m');
  });
  test('合計貫入量は cm なので mm に直す (30 cm で 17 回は N値 17)', () => {
    const m = readBoring(xml(old));
    expect(m && m.spt[0].label).toBe('17');
    expect(m && m.spt[0].plot).toBe(17);
    const nw = readBoring(xml(bed('5.00', '<総削孔長>5</総削孔長>', layer('5', '砂') + spt('3.15', '17', '300'))));
    expect(nw && nw.spt[0].label).toBe('17');
  });
});

describe('柱状図の標高と孔内水位', () => {
  const core = (water: string) => layer('10', '砂') + water;
  const water = (d: string, date: string) => '<孔内水位><孔内水位_測定年月日>' + date + '</孔内水位_測定年月日><孔内水位_孔内水位>' + d + '</孔内水位_孔内水位></孔内水位>';
  test('削孔角度の鉛直の成分で標高を出す (90° なら孔口と同じ)', () => {
    for (const [ang, want] of [['0', '-9.77'], ['90', '0.23'], ['15', (0.23 - 10 * Math.cos(15 * Math.PI / 180)).toFixed(2)]]) {
      const m = readBoring(xml(bed('5.00', '<孔口標高>0.23</孔口標高><総削孔長>10</総削孔長><角度>' + ang + '</角度>', core(''))));
      expect(texts(buildSvg(m!, 24))).toContain(want);
    }
  });
  test('地表より高い水位も図の中に描き、GL+ と書く', () => {
    const m = readBoring(xml(bed('5.00', '<総削孔長>10</総削孔長>', core(water('-3.00', '2001-05-20')))));
    const svg = buildSvg(m!, 24);
    const lab = Array.from(svg.querySelectorAll('text')).find(t => (t.textContent || '').startsWith('GL+3.00 m'));
    expect(lab).toBeTruthy();
    expect(Number(lab!.getAttribute('y'))).toBeGreaterThan(0);
  });
  test('同じ水位を別の日に測ったものは 1 つのラベルに日付を並べる', () => {
    const m = readBoring(xml(bed('5.00', '<総削孔長>10</総削孔長>', core(water('5.05', '2001-05-20') + water('5.05', '2001-05-21')))));
    const labs = texts(buildSvg(m!, 24)).filter(s => s.startsWith('5.05 m'));
    expect(labs).toEqual(['5.05 m (2001-05-20、2001-05-21)']);
  });
});

describe('X19 観察記事が図の外に出ない', () => {
  test('孔底の近くの長い記事に合わせて図の高さを伸ばす', () => {
    const note = '<観察記事><観察記事_上端深度>0.9</観察記事_上端深度><観察記事_下端深度>1.0</観察記事_下端深度><観察記事_記事>1行目¥n2行目¥n3行目¥n4行目</観察記事_記事></観察記事>';
    const m = readBoring(xml(bed('5.00', '<総削孔長>1</総削孔長>', layer('1', '砂') + note)));
    const svg = buildSvg(m!, 24);
    const h = Number(svg.getAttribute('height'));
    const maxY = Math.max(...Array.from(svg.querySelectorAll('text')).filter(t => /行目/.test(t.textContent || '')).map(t => Number(t.getAttribute('y'))));
    expect(maxY).toBeLessThan(h);
  });
});

describe('土質試験の一覧表', () => {
  const list = (attr: string, doctype: string, body: string) => '<?xml version="1.0"?>' + doctype + '<SOILTESTLIST' + attr + '><標題情報/><試験情報>' + body + '</試験情報></SOILTESTLIST>';
  test('X47 繰り返しの試験 (せん断 2 件) の欠けた値は、その試験の位置に置く', () => {
    const r = readSoilList(list(' DTD_version="5.00"', '', '<せん断><試験条件>B0524</試験条件><せん断強さ>100</せん断強さ></せん断><せん断><試験条件>B0521</試験条件><せん断強さ>200</せん断強さ><せん断抵抗角>30</せん断抵抗角></せん断>'));
    const at = (label: string) => r.rows[0][r.cols.findIndex(c => c.label === label)];
    expect(at('試験条件')).toBe('B0524\nB0521');
    expect(at('せん断抵抗角')).toBe('\n30');
  });
  test('X48 DTD_version が無ければ DOCTYPE の ST0500.DTD から版 5.00。分からなければ版で変わる単位を出さない', () => {
    const withDoc = list('', '<!DOCTYPE SOILTESTLIST SYSTEM "ST0500.DTD">', '<透水><透水係数>0.00001</透水係数></透水>');
    expect(readSoilList(withDoc).ver).toBe(5);
    expect(readSoilList(withDoc).cols.find(c => c.label === '透水係数')?.unit).toBe('m/s');
    const none = readSoilList(list('', '', '<透水><透水係数>0.00001</透水係数></透水>'));
    expect(none.cols.find(c => c.label === '透水係数')?.unit).toBe('');
    expect(none.notes.join('/')).toMatch(/版が分からない/);
  });
  test('-1 は項目に応じて 算定不能・NP と出す。ほかの項目の負の数はそのまま', () => {
    const r = readSoilList(list(' DTD_version="5.00"', '', '<粒度><D50>-1</D50><D10>0.031</D10><均等係数>-1</均等係数></粒度><コンシステンシー特性><液性限界>-1</液性限界><塑性指数>-1</塑性指数></コンシステンシー特性><その他><項目名>膨張比</項目名><試験値>-0.14</試験値></その他>'));
    const at = (label: string) => r.rows[0][r.cols.findIndex(c => c.label === label)];
    expect([at('D50'), at('D10'), at('均等係数'), at('液性限界'), at('塑性指数'), at('膨張比')]).toEqual(['算定不能', '0.031', '算定不能', 'NP', 'NP', '-0.14']);
  });
});
