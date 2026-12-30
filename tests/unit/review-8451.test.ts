// @vitest-environment happy-dom
// 【追加 0.8451】誤り・安定のレビュー 16 巡目の 5 回目の試験。
//   S1 MS Project の計画で、0001 年や 9999 年のような遠い日付が 1 つあると、ガントチャートの日付の欄が 90 万 px になり、毎月の目盛り (12 万本) を
//      ページごとに描いて 17 秒止まった。欄の幅を MPP_GANTT_PX までにし、上の段の区切りを 40 px 以上空く月数 (四半期・年・10 年…) ごとにした
//   S2 MSPDI の 0〜99 年の日付が 1900 年代になっていた (Date.UTC の決まり)。0001-01-01 は 0001/01/01 と出す
import { describe, expect, test } from 'vitest';
import { openMspdi } from '../../src/office-core/mpp/index';
import { ganttScale } from '../../src/office-core/mpp/render';
import { fromMspdi } from '../../src/office-core/mpp/model';
import { parseXml } from '../../src/office-core/common/prelude';
import { MPP_GANTT_PX } from '../../src/common/limits';

const task = (uid: number, s: string, f: string) => '<Task><UID>' + uid + '</UID><ID>' + uid + '</ID><Name>作業' + uid + '</Name><OutlineLevel>1</OutlineLevel><Start>' + s +
  '</Start><Finish>' + f + '</Finish><Duration>PT8H0M0S</Duration><DurationFormat>7</DurationFormat><Milestone>0</Milestone><Summary>0</Summary></Task>';
const xml = (ts: string[]) => '<Project xmlns="http://schemas.microsoft.com/project"><Name>x</Name><Title>t</Title><Tasks>' + ts.join('') + '</Tasks></Project>';

describe('0.8451 MS Project の遠い日付', () => {
  test('S1 9999 年までの計画でも、日付の欄の幅と目盛りの数が限られる', async () => {
    const ts = [task(1, '2026-01-01T08:00:00', '9999-12-31T17:00:00')];
    for (let i = 2; i <= 81; i++) ts.push(task(i, '2026-04-01T08:00:00', '2026-05-01T17:00:00'));
    const pd = fromMspdi(parseXml(xml(ts), 'x'));
    expect(ganttScale(pd).width).toBeLessThanOrEqual(MPP_GANTT_PX + 1);
    const doc = openMspdi(xml(ts), {}, () => {});
    const host = document.createElement('div');
    const t0 = performance.now();
    await doc.render(host);
    expect(performance.now() - t0).toBeLessThan(5000);
    const svg = host.querySelector('svg')!;
    expect(svg.querySelectorAll('line').length).toBeLessThan(2000);   // 0.8441 までは 1 ページに 12 万本
    expect(host.textContent).toContain('9999/12/31');
  });
  test('S1 ふつうの計画は前と同じ (1 日 28 px まで・毎月の目盛り)', () => {
    const pd = fromMspdi(parseXml(xml([task(1, '2026-04-01T08:00:00', '2026-04-10T17:00:00')]), 'x'));
    expect(ganttScale(pd).perDay).toBe(28);
    const long = fromMspdi(parseXml(xml([task(1, '2016-04-01T08:00:00', '2036-04-10T17:00:00')]), 'x'));
    expect(ganttScale(long).perDay).toBe(0.25);   // 20 年は前と同じ下限
  });
  test('S2 0〜99 年の日付をそのまま読む', async () => {
    const pd = fromMspdi(parseXml(xml([task(1, '0001-01-01T08:00:00', '0099-02-28T17:00:00')]), 'x'));
    expect(pd.tasks[0].start!.getUTCFullYear()).toBe(1);
    expect(pd.tasks[0].finish!.getUTCFullYear()).toBe(99);
    expect(pd.tasks[0].finish!.getUTCMonth()).toBe(1);
    const doc = openMspdi(xml([task(1, '0001-01-01T08:00:00', '2026-01-01T17:00:00')]), {}, () => {});
    const host = document.createElement('div');
    await doc.render(host);
    expect(host.textContent).toContain('0001/01/01');
  });
});
