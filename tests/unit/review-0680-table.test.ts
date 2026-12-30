// 【追加 0.781】0.680・0.701・0.720 のレビューの表・CSV (XLS の固定分母の 0・CSV の複数行のセル)。【変更 0.805】固定分母と閉じていない引用符は
// 0.769 が直したので 0.769 の直し方を残した (固定分母は 0.769 の上で同じ結果になることを見る試験として残す。閉じていない引用符は 0.769 の試験にある)。
// XLSX の広いリンク・シートの切り替え・直接印刷・管理項目一覧の印刷の幅は、レビューの台本を 0.781 の配布 HTML に当てて確かめた
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { parseDelimited, textTable } from '../../src/office-core/office-open';

describe('分数の固定の分母', () => {
  test('?/10・??/100 は分母を 10・100 として読む。0 を含まない分母は今までどおり', () => {
    const f = (c: string) => NumFmt.format(123.456, c).text;
    expect([f('# ?/10'), f('# ??/100'), f('# ?/16'), f('# ??/25'), f('# ?/?')]).toEqual(['123 5/10', '123 46/100', '123 7/16', '123 11/25', '123 1/2']);   // 【変更 0.1391】?/? は連分数の近似分数 (Excel 16 は 123 1/2)
  });
});

describe('CSV', () => {
  test('30 行の欄は 30 行ぶんの高さを取る (0.760 までは 10 行で止めた)', async () => {
    const cellText = Array.from({ length: 30 }, (_, i) => 'L' + (i + 1)).join('\n');
    const doc: any = textTable('a,b\n1,"' + cellText + '"\n');
    const sh = await doc.sheets[0].load();
    expect(sh.rows.get(2).ht).toBeCloseTo(30 * 13.5, 6);
  });
});
