// 【追加 0.578】SXF の図面表題 (drawing_attribute_feature・AP202 の DRAUGHTING_TITLE ほか) を読む試験
import { describe, expect, test } from 'vitest';
// 【変更 0.11502】AP202 の読みは Rust (sxf_ap202/doc.rs) に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-11502/sxf-p21';

const raw = (lines: string[]) => {
  const m = new Map<number, any>();
  lines.forEach((l, i) => { const g = /^(\w+)\((.*)\)$/.exec(l)!; m.set(i + 1, { id: i + 1, name: g[1], params: g[2].split(',').map(s => s.trim()) }); });
  return m;
};

describe('AP202 の表題', () => {
  test('図面名・工事名・事業名・尺度・年月日・会社名・事務所名を拾う', () => {
    const t = P21Ap202Parser.readTitle(raw([
      "DRAUGHTING_TITLE((#2),'JAPANESE','平面図')",
      "DRAUGHTING_DRAWING_REVISION('01',#1,'1:500')",
      "CONTRACT_TYPE('工事')",
      "CONTRACT('○○橋工事','道路整備事業',#3)",
      "CALENDAR_DATE(2024,25,12)",
      "ORGANIZATION_ROLE('creator')",
      "ORGANIZATION($,'株式会社甲','')",
      "DRAUGHTING_ORGANIZATION_ASSIGNMENT(#7,#6,(#2))",
      "ORGANIZATION_ROLE('owner')",
      "ORGANIZATION($,'乙事務所','')",
      "DRAUGHTING_ORGANIZATION_ASSIGNMENT(#10,#9,(#2))"
    ]) as any);
    expect(Object.fromEntries(t)).toEqual({ 図面名: '平面図', 工事名: '○○橋工事', 事業名: '道路整備事業', 契約区分: '工事', 尺度: '1:500', 年月日: '2024年12月25日', 会社名: '株式会社甲', 事務所名: '乙事務所' });
  });
  test('何も無ければ空', () => { expect(P21Ap202Parser.readTitle(new Map())).toEqual([]); });
});
