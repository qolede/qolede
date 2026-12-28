import { expect, test } from 'vitest';
import { odfLibFormat } from '../../src/office-core/odf-lib-numfmt';
// 【追加 0.13091】描き手が出せない書式記号は本体の計算で出す
test('和暦と分数', () => {
  const t = (c: string, v = 45000.5) => odfLibFormat(v, c)?.text;
  expect(t('ge.m.d')).toBe('R5.3.15');
  expect(t('gge"年"m"月"d"日"')).toBe('令5年3月15日');
  expect(t('gee')).toBe('R05');
  expect(t('# ?/?', 1.25)).toBe('1 1/4');
  for (const c of ['General', '0.00E+00', 'yyyy/m/d', 'm/d/yy', '[$-411]ge.m.d', '[$-404]e/m/d', '#,##0;[Red]-#,##0', '0"件"', 'h:mm AM/PM', '"eg"0']) expect([c, t(c)]).toEqual([c, undefined]);
});
