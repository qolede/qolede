import { describe, expect, it } from 'vitest';
import { fixDuplicateRules } from '../../src/office-core/ooxml/xlsx-lib-fix';

const cf = (sqref: string, rules: string) => '<worksheet><conditionalFormatting sqref="' + sqref + '">' + rules + '</conditionalFormatting></worksheet>';

describe('0.18401 重複・一意の条件付き書式を式の条件にする', () => {
  it('重複は COUNTIF > 1、起点は範囲全体の左上、複数の範囲は足す', () => {
    expect(fixDuplicateRules(cf('C5:D6 A8', '<cfRule type="duplicateValues" dxfId="0" priority="1"/>'))).toBe(
      cf('C5:D6 A8', '<cfRule type="expression" dxfId="0" priority="1"><formula>AND(LEN(A5)&gt;0,(COUNTIF($C$5:$D$6,A5)+COUNTIF($A$8:$A$8,A5))&gt;1)</formula></cfRule>'));
  });
  it('一意は = 1。名前空間の接頭辞と、ほかの条件はそのまま', () => {
    const xml = '<x:conditionalFormatting sqref="$B$2:$B$9"><x:cfRule type="cellIs" operator="equal"><x:formula>1</x:formula></x:cfRule><x:cfRule type="uniqueValues" priority="2"></x:cfRule></x:conditionalFormatting>';
    expect(fixDuplicateRules(xml)).toContain('<x:cfRule type="expression" priority="2"><x:formula>AND(LEN(B2)&gt;0,(COUNTIF($B$2:$B$9,B2))=1)</x:formula></x:cfRule>');
    expect(fixDuplicateRules(xml)).toContain('<x:cfRule type="cellIs" operator="equal"><x:formula>1</x:formula></x:cfRule>');
  });
  it('広すぎる範囲と読めない範囲は直さない', () => {
    for (const sqref of ['A1:A100000', 'A:A']) {
      const xml = cf(sqref, '<cfRule type="duplicateValues"/>');
      expect(fixDuplicateRules(xml)).toBe(xml);
    }
  });
});
