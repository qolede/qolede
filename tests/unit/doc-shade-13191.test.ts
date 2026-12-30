import { expect, test } from 'vitest';
import { readDocTap } from '../../src/office-core/word/reader';

// 【追加 0.13191】表のセルの割合の模様の網掛けは、地の色に模様の色を割合で混ぜる
function tap(fore: number[], back: number[], ipat: number) {
  const wd = new Uint8Array(64);
  wd[0] = 1; new DataView(wd.buffer).setInt16(3, 1000, true);   // セル 1 つ (境目 0 と 1000)
  wd.set([...fore, ...back, ipat, 0], 30);
  const t = readDocTap({ tdef: [0, 25], shd: [30, 40] }, wd, false) as unknown;
  return JSON.stringify(t);
}

test('割合の模様', () => {
  expect(tap([0, 255, 0, 0], [0, 0, 0, 0], 0x34)).toContain('"#00A600"');
  expect(tap([255, 0, 0, 0], [0, 0, 0, 0], 0x34)).toContain('"#A60000"');
  expect(tap([192, 192, 192, 0], [0, 0, 0, 0], 0x34)).toContain('"#7D7D7D"');
  expect(tap([0, 0, 0, 255], [0, 0, 0, 255], 8)).toContain('"#808080"');
});

test('模様なしは地の色のまま', () => {
  expect(tap([0, 0, 0, 255], [255, 255, 0, 0], 0)).toContain('"#FFFF00"');
});
