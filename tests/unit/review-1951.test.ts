// @vitest-environment happy-dom
// 【追加 0.1951】37 回目のコード全体レビュー: 検査の印の欄を Esc で閉じる (R1)・日時の文字 (RF1)・Windows の色の値 (RF2)
import { describe, expect, test } from 'vitest';
import { jaStamp, localDate, localStamp, localTime } from '../../src/common/date-text';
import { colorrefHex } from '../../src/common/color';
import { recentWhen } from '../../src/common/recent-store';

describe('RF1 日時の文字 (common/date-text)', () => {
  const t = new Date(2026, 0, 5, 7, 3, 9).getTime();   // この PC の時刻で 2026-01-05 07:03:09
  test('今までの写しと同じ形', () => {
    expect(localDate(t)).toBe('2026-01-05');
    expect(localTime(t)).toBe('07:03');
    expect(localTime(t, true)).toBe('07:03:09');
    expect(localStamp(t)).toBe('2026-01-05 07:03');                 // 目録の印刷・検査の印の欄
    expect(localStamp(t, true)).toBe('2026-01-05 07:03:09');        // 検査の印の保存 (CSV)
    expect(jaStamp(t)).toBe('2026年1月5日 7時03分');                 // 印刷の見出しの出力日時
    expect(localStamp(new Date(t))).toBe(localStamp(t));
  });
  test('最近開いた成果品の時刻も同じ書き方のまま', () => {
    expect(recentWhen(t, t + 3600e3)).toBe('今日 07:03');
    expect(recentWhen(t, new Date(2026, 0, 6, 12).getTime())).toBe('昨日 07:03');
    expect(recentWhen(t, new Date(2026, 5, 1).getTime())).toBe('1/5 07:03');
  });
});

describe('RF2 Windows の色の値 (common/color)', () => {
  test('0x00BBGGRR を #rrggbb に (下のバイトが赤)', () => {
    expect(colorrefHex(0x0000ff)).toBe('#ff0000');
    expect(colorrefHex(0x00ff00)).toBe('#00ff00');
    expect(colorrefHex(0xff0000)).toBe('#0000ff');
    expect(colorrefHex(0x123456)).toBe('#563412');
    expect(colorrefHex(0)).toBe('#000000');
  });
  test('今までの式 (map と padStart) と全部の値で同じ (上の 1 バイトは見ない)', () => {
    const old = (c: number) => '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map(x => x.toString(16).padStart(2, '0')).join('');
    for (let c = 0; c < 0x1000000; c += 0x10101 * 7 + 13) expect(colorrefHex(c)).toBe(old(c));
    expect(colorrefHex(0xff123456 | 0)).toBe(old(0xff123456 | 0));
  });
});
