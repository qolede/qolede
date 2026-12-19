// @vitest-environment happy-dom
// 【追加 0.543】IFC の読み取りと、土質試験の XML を表にする部分。画面の出来は煙試験 (tests/regress/ifc-soil-smoke.mjs) で見る
import { describe, expect, it } from 'vitest';
import { IfcModel, parseIfcArgs, readIfc, scanIfcText } from '../../src/app/formats/ifc/ifc-read';
import { SoilTable, readSoil } from '../../src/app/formats/geotech/soil-table';
// 【変更 0.11341】読みは rust/kernels の soil.rs (readSoil が文字から読む)
const readSoilList = (t: string) => { const r = readSoil(t); if (!r || r.kind !== 'list') throw new Error('一覧表でない'); return r; };
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { IFC_TEXT, SHEET_A1216, SOIL_LIST } from '../fixtures/ifc-soil-make.mjs';

const model = (text = IFC_TEXT, chunk = 0) => {
  const parts: string[] = [];
  if (chunk) for (let i = 0; i < text.length; i += chunk) parts.push(text.slice(i, i + chunk));
  else parts.push(text);
  return new IfcModel(scanIfcText(parts));
};
const xml = (t: string) => new DOMParser().parseFromString(t, 'application/xml').documentElement;

describe('STEP の値の読み方', () => {
  it('文字・参照・列挙・型つき・入れ子', () => {
    const a = parseIfcArgs(`'a''b;c',$,*,#12,.ELEMENT.,.T.,.F.,.U.,1.5E2,-3,(1,(2,3)),IFCLABEL('x'),'\\X2\\67F1\\X0\\'`);
    expect(a).toEqual(["a'b;c", null, null, { ref: 12 }, { en: 'ELEMENT' }, true, false, null, 150, -3, [1, [2, 3]], { ty: 'IFCLABEL', v: 'x' }, '柱']);
  });
});

describe('IFC の階層', () => {
  it('見出しと単位', () => {
    const m = model();
    expect(m.head.schema).toBe('IFC4');
    expect(m.head.name[2]).toEqual(['〇']);
    expect(m.unitOf('LENGTHUNIT')).toBe('mm');
    expect(m.unitOf('VOLUMEUNIT')).toBe('m³');
  });
  it('事業 → 敷地 → 建物 → 階 → 部材 → 開口', () => {
    const m = model();
    expect(m.roots).toEqual([1]);
    expect(m.kids(1)).toEqual([10]);
    expect(m.kids(10)).toEqual([11]);
    expect(m.kids(12)).toEqual([20, 21]);
    expect(m.kids(20)).toEqual([22]);
    expect(m.label(1)).toBe('橋梁 Project');
    expect(m.pathOf(22)).toEqual([1, 10, 11, 12, 20, 22]);
    expect(m.loose).toEqual([23]);   // 階層に無い物
  });
  it('形状の行は数えるだけで持たない', () => {
    const m = model();
    expect(m.ents.has(33)).toBe(false);
    expect(m.counts.get('IFCCARTESIANPOINT')).toBe(1);
    expect(m.ents.has(20)).toBe(true);
  });
  it('どこで切って渡しても同じ (文字列の中の ; や注釈も)', () => {
    const a = model(), b = model(IFC_TEXT, 7), c = model(IFC_TEXT, 1);
    expect(b.total).toBe(a.total);
    expect(c.total).toBe(a.total);
    expect(b.detail(20)).toEqual(a.detail(20));
    expect(c.detail(10)).toEqual(a.detail(10));
  });
  it('部材の属性・プロパティ・数量・型・材料・分類', () => {
    const d = model().detail(20);
    const base = Object.fromEntries(d.base.map(r => [r.name, r.value]));
    expect(base['名前 (Name)']).toBe("Wall 'A'");
    expect(base['タグ (Tag)']).toBe('TAG-1');
    expect(base['GlobalId']).toBe('4YvctVUKr0kugbFTf53O9L');
    expect(base['区分 (列挙)']).toBe('SOLIDWALL');
    const sec = (t: string) => d.sections.find(s => s.title.startsWith(t));
    const ps = sec('Pset_WallCommon')!;
    expect(ps.rows.find(r => r.name === 'IsExternal')!.value).toBe('はい');
    const w = ps.rows.find(r => r.name === 'Width')!;
    expect([w.value, w.unit]).toEqual(['200', 'mm']);
    expect(ps.rows.find(r => r.name === 'Note')).toMatchObject({ value: 'a;b', note: 'memo' });
    expect(ps.rows.find(r => r.name === 'Status')!.value).toBe('New, Existing');
    expect(ps.rows.find(r => r.name === 'Range')!.value).toBe('1 〜 10');
    const q = sec('BaseQuantities')!;
    expect(q.rows.find(r => r.name === 'Height')).toMatchObject({ value: '3000', unit: 'mm' });
    expect(q.rows.find(r => r.name === 'Volume')).toMatchObject({ value: '1.8', unit: 'm³' });
    expect(sec('型 (Type)')!.rows[0].value).toBe('Type W1');
    expect(sec('Pset_TypeOnly')!.rows[0]).toMatchObject({ name: 'FromType', value: 'yes' });
    expect(sec('材料')!.rows[0]).toMatchObject({ name: '層', value: 'Concrete', unit: '厚さ 200 mm' });
    expect(sec('分類')!.rows[0]).toMatchObject({ name: 'Walls', value: 'A-1' });
  });
  it('敷地の緯度経度と、階の高さ', () => {
    const m = model();
    const site = Object.fromEntries(m.detail(10).base.map(r => [r.name, r.value]));
    expect(site['緯度']).toBe('37°57′26.50″ (37.957361°)');
    expect(site['地番 (LandTitleNumber)']).toBe('LT-1;2');
    expect(m.detail(12).base.find(r => r.name.startsWith('高さ'))).toMatchObject({ value: '3500', unit: 'mm' });
  });
  it('壊れた入力でも止まらない', () => {
    const m = model('ISO-10303-21;\nDATA;\n#1=IFCPROJECT(\'x\n#2=IFCWALL;\n#3=;\n#abc=IFCSITE();\nENDSEC;');
    expect(m.roots).toEqual([]);
    expect(() => model('').detail(1)).not.toThrow();
  });
  it('循環した関係でも経路が止まる', () => {
    const t = IFC_TEXT.replace('ENDSEC;\nEND-ISO', "#99=IFCRELAGGREGATES('MYvctVUKr0kugbFTf53O9L',$,$,$,#22,(#1));\nENDSEC;\nEND-ISO");
    expect(model(t).pathOf(22).length).toBeGreaterThan(0);
  });
  it('ファイルの流し読み (Blob)', async () => {
    const m = await readIfc(new Blob([IFC_TEXT]), 'utf-8', () => true);
    expect(m!.kids(12)).toEqual([20, 21]);
    expect(await readIfc(new Blob([IFC_TEXT]), 'utf-8', () => false)).toBeNull();
  });
});

describe('土質試験の見分け', () => {
  it('DOCTYPE で見分ける', () => {
    expect(SoilTable.kindOf(SOIL_LIST)).toBe('list');
    expect(SoilTable.kindOf(SHEET_A1216)).toBe('sheet');
    expect(SoilTable.kindOf('<!DOCTYPE x SYSTEM "b1711_04.dtd"><x/>')).toBe('sheet');
    expect(SoilTable.kindOf('<!DOCTYPE photodata SYSTEM "PHOTO05.DTD"><photodata/>')).toBeNull();
    expect(SoilTable.kindOf('<!DOCTYPE ボーリング情報 SYSTEM "BED0500.DTD">')).toBeNull();
  });
  it('単位は DTD の版で変わる', () => {
    const unit = (name: string, ver: string) => readSoilList('<SOILTESTLIST DTD_version="' + ver + '"><試験情報><一般><' + name + '>1</' + name + '></一般></試験情報></SOILTESTLIST>').cols[0].unit;
    expect(unit('湿潤密度', '5.00')).toBe('Mg/m³');
    expect(unit('湿潤密度', '4.00')).toBe('g/cm³');
    expect(unit('透水係数', '4.00')).toBe('m/s');
    expect(unit('透水係数', '3.00')).toBe('cm/s');
  });
});

describe('土質試験結果一覧表', () => {
  it('試料 1 つが 1 行、値のある列だけ、繰り返しは 1 つの欄に', () => {
    const m = readSoilList(SOIL_LIST);
    expect(m.rows.length).toBe(2);
    const at = (r: number, label: string) => m.rows[r][m.cols.findIndex(c => c.label === label)];
    expect(at(0, '試料番号')).toBe('L001');
    expect(at(1, '試料番号')).toBe('L002');
    expect(at(0, 'せん断強さ_全応力')).toBe('36.9\n51.3');
    expect(at(0, '鋭敏比 St')).toBe('8.5');
    expect(at(1, '湿潤密度')).toBe('1.771');
    expect(m.cols.some(c => c.label === '間隙比')).toBe(false);   // 空の項目は列にしない
    expect(m.cols[0].group).toBe('試料情報');
    expect(m.cols.find(c => c.label === '湿潤密度')!.unit).toBe('Mg/m³');
    const groups = [...new Set(m.cols.map(c => c.group))];
    expect(groups.indexOf('分類')).toBeLessThan(groups.indexOf('一般'));   // 2 行目にしか無い分類も決まった順に
  });
  it('見出しに調査名・地点・座標', () => {
    const h = Object.fromEntries(readSoilList(SOIL_LIST).head);
    expect(h['調査名']).toBe('○○地区土質調査');
    expect(h['地点名']).toBe('B-1');
    expect(h['経度']).toBe('135°35′58.2″');
    expect(h['ローカル座標']).toBe('X=3000.000');
  });
  it('試験情報が無いときは知らせる', () => {
    expect(readSoilList('<SOILTESTLIST DTD_version="5.00"/>').notes.length).toBe(1);
  });
});

describe('データシート', () => {
  it('繰り返しは表、1 つきりは項目と値、グラフは数えるだけ', () => {
    const r = readSoil(SHEET_A1216);
    if (!r || r.kind !== 'sheet' || !r.block) throw new Error('データシートでない');
    const b = r.block;
    expect(r.graphs).toBe(1);
    const sample = b.blocks.find(x => x.title === '試料情報')!;
    expect(sample.kv).toEqual([['土質名称', '粘土'], ['液性限界', '50.0']]);
    const p1 = b.blocks.find(x => x.title === '供試体 1')!;
    expect(p1.kv).toEqual([['供試体No', '1']]);
    expect(p1.blocks.find(x => x.title === '初期状態')!.kv[0]).toEqual(['直径', '35.0, 35.1']);
    const t = p1.blocks.find(x => x.title.startsWith('軸圧縮過程'))!.table!;
    expect(t.cols).toEqual(['圧縮量', '軸力']);
    expect(t.rows).toEqual([['0.10', '1.2'], ['0.20', '2.4']]);
    expect(b.blocks.find(x => x.title === '供試体 2')!.blocks.find(x => x.title === '試験結果')!.kv).toEqual([['一軸圧縮強さ', '110']]);
  });
});
