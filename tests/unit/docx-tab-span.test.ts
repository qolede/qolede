// 0.14171 Word の簡易表示: 中央・右のタブで、後ろの字の幅を 2 倍に数えない
import { describe, expect, it } from 'vitest';
import { lineSpan } from '../../src/office-core/common/page-flow';

describe('タブの後ろの字の幅', () => {
  it('span の箱と中の字の箱が重なって返っても、左端から右端まで', () => {
    expect(lineSpan([{ left: 18, right: 116 }, { left: 18, right: 116 }])).toBe(98);
    expect(lineSpan([{ left: 10, right: 30 }, { left: 30, right: 45 }])).toBe(35);
    expect(lineSpan([])).toBe(0);
  });
});
