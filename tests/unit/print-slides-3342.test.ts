// @vitest-environment happy-dom
// 【追加 0.3342】PowerPoint の全スライドの印刷。パネルの「範囲」・予告の文・上限の台帳 (描くところは Chrome で確かめる)
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PPTX_PRINT_SLIDES } from '../../src/common/limits';

const src = readFileSync('src/app/shell/print.ts', 'utf8');

describe('PowerPoint の全スライドの印刷 (0.3342)', () => {
  test('範囲の設定は既定が表示中のスライド', () => {
    expect(src).toMatch(/slideRange: 'cur' \}/);
    expect(src).toMatch(/\['cur', '表示中のスライド/);
    expect(src).toMatch(/\['all', '全スライド'/);
  });
  test('全スライドは 1 枚ずつ描いて捨て、上限までで止める', () => {
    const body = src.slice(src.indexOf("if (PrintUi.prefs.slideRange === 'all')"), src.indexOf('bmp = await doc.renderSlideToBitmap(idx'));
    expect(body).toMatch(/Math\.min\(doc\.slideCount \| 0, PPTX_PRINT_SLIDES\)/);
    expect(body).toMatch(/b\.close\(\)/);
    expect(body).toMatch(/checkSame\(cur\)/);
    // 閉じた後の絵の幅は 0 になるので、閉じる前に控える
    expect(body.indexOf('const bw = b.width')).toBeLessThan(body.indexOf('b.close()'));
    expect(PPTX_PRINT_SLIDES).toBe(500);
  });
  test('範囲を変えるとパネルを出し直す', () => {
    expect(src).toMatch(/k === 'recPaper' \|\| k === 'slideRange'/);
  });
});
