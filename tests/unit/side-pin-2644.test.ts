// @vitest-environment happy-dom
// 【追加 0.2644】書類と図面を並べて見る (shell/side-pin)。描き直す大きさ・キーとボタン・成果品を閉じたときの片付け
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { pinSize } from '../../src/app/shell/side-pin';
import { SIDE_PIN_PX } from '../../src/common/limits';

describe('左に残す (0.2644)', () => {
  test('PDF のページは長い辺を上限の画素に (小さいページも同じ大きさに、極端に小さいものは 8 倍まで)', () => {
    expect(pinSize(595, 842, SIDE_PIN_PX)).toMatchObject({ width: 2894, height: 4096 });
    expect(pinSize(1191, 842, SIDE_PIN_PX)).toMatchObject({ width: 4096, height: 2896 });
    expect(pinSize(10, 20, SIDE_PIN_PX)).toMatchObject({ width: 80, height: 160, scale: 8 });
    expect(pinSize(0, 20, SIDE_PIN_PX)).toEqual({ width: 1, height: 1, scale: 1 });
    expect(SIDE_PIN_PX).toBe(4096);
  });
  test('Y キー・ボタン・ヘルプ・片付け', () => {
    const start = readFileSync('src/app/shell/start.ts', 'utf8');
    expect(start).toMatch(/case 'y':[^\n]*\n\s*case 'Y':\n\s*SidePin\.toggle\(\)/);
    expect(readFileSync('src/html/04-app-screen.html', 'utf8')).toMatch(/id="tb-side-pin"[^>]*>左に残す</);
    expect(readFileSync('src/html/04-app-screen.html', 'utf8')).toMatch(/help-key">Y</);
    expect(readFileSync('src/app/shell/dataset-reset.ts', 'utf8')).toMatch(/SidePin\.reset\(\)/);
  });
});
