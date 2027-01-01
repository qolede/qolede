// @vitest-environment happy-dom
// 計画のメモ・期限・カレンダーなどの表示の試験。中身は架空の最小の物。
import { describe, expect, test } from 'vitest';
import { dayOff, mppCalendar, rtfPlain } from '../../src/office-core/mpp/extra';
import { fromMspdi } from '../../src/office-core/mpp/model';
import { renderProject } from '../../src/office-core/mpp/render';

const enc = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));

describe('計画の追加の項目', () => {
  test('RTF のメモを素の文字に', () => {
    expect(rtfPlain(enc("{\\rtf1\\ansi\\ansicpg932{\\fonttbl{\\f0\\fcharset128 MS Gothic;}}\\f0 \\'93\\'fa\\'96\\'7b\\par 2\\u26376?\\par}"))).toBe('日本\n2月');
    expect(rtfPlain(enc('plain'))).toBe('');
  });
  test('.mpp のカレンダー: 月曜の時間帯と、休みの日', () => {
    const d = new Uint8Array(420), v = new DataView(d.buffer);
    for (let i = 0; i < 7; i++) v.setUint16(i * 60, 1, true);
    v.setUint16(60, 0, true); v.setUint16(62, 1, true); v.setUint16(68, 4800, true); v.setInt32(80, 2400, true);
    v.setUint16(120, 0, true);   // 火曜は休み
    const c = mppCalendar(1, -1, -1, 'Standard', d, 14);
    expect(c.week[1]).toEqual([[480, 720]]);
    expect(dayOff([c], c, Date.UTC(2026, 0, 5))).toBe(false);   // 月曜
    expect(dayOff([c], c, Date.UTC(2026, 0, 6))).toBe(true);    // 火曜
    expect(dayOff([c], c, Date.UTC(2026, 0, 10))).toBe(true);   // 土曜 (指定が無ければ休み)
  });
  const XML = `<Project><CalendarUID>1</CalendarUID>
    <Calendars><Calendar><UID>1</UID><Name>標準</Name><Exceptions><Exception><Name>創立記念日</Name><TimePeriod><FromDate>2026-01-07T00:00:00</FromDate><ToDate>2026-01-07T23:59:00</ToDate></TimePeriod><DayWorking>0</DayWorking></Exception></Exceptions></Calendar></Calendars>
    <Tasks><Task><UID>1</UID><ID>1</ID><Name>掘削</Name><OutlineLevel>1</OutlineLevel><Start>2026-01-05T08:00:00</Start><Finish>2026-01-09T17:00:00</Finish><Duration>PT32H0M0S</Duration>
    <Priority>700</Priority><Notes>注意</Notes><Deadline>2026-01-08T17:00:00</Deadline><ConstraintType>4</ConstraintType><ConstraintDate>2026-01-05T08:00:00</ConstraintDate>
    <Baseline><Number>0</Number><Start>2026-01-05T08:00:00</Start><Finish>2026-01-08T17:00:00</Finish></Baseline></Task></Tasks></Project>`;
  test('XML: 値があるときだけ列・印・ページを足す', async () => {
    const doc = fromMspdi(new DOMParser().parseFromString(XML, 'application/xml'));
    expect(doc.tasks[0]).toMatchObject({ priority: 700, notes: '注意', constraintText: '指定日以後に開始 2026/01/05' });
    const host = document.createElement('div');
    await renderProject(doc, host, []);
    const t = host.textContent!;
    for (const s of ['期限', '制約', '優先度', '!', 'メモ', 'カレンダー', '創立記念日']) expect(t).toContain(s);
    const plain = fromMspdi(new DOMParser().parseFromString('<Project><Tasks><Task><UID>1</UID><Name>a</Name></Task></Tasks></Project>', 'application/xml'));
    const h2 = document.createElement('div');
    await renderProject(plain, h2, []);
    for (const s of ['期限', '制約', '優先度', 'メモ', 'カレンダー']) expect(h2.textContent).not.toContain(s);
  });
  test('XML: 実績・作業時間・費用があれば「実績と費用」のページを足す', async () => {
    const x = `<Project><CurrencySymbol>¥</CurrencySymbol><CurrencyDigits>0</CurrencyDigits><Tasks><Task><UID>1</UID><ID>1</ID><Name>掘削</Name><Work>PT16H0M0S</Work><ActualWork>PT8H0M0S</ActualWork><Cost>5000000</Cost>
      <ActualStart>2026-01-05T08:00:00</ActualStart><PercentWorkComplete>50</PercentWorkComplete></Task></Tasks></Project>`;
    const doc = fromMspdi(new DOMParser().parseFromString(x, 'application/xml'));
    expect(doc.tasks[0]).toMatchObject({ work: 16, actualWork: 8, cost: 50000, pctWork: 50 });
    const host = document.createElement('div');
    await renderProject(doc, host, []);
    for (const s of ['実績と費用', '達成率', '実績開始日', '作業時間', '費用', '¥50,000']) expect(host.textContent).toContain(s);
    const plain = document.createElement('div');
    await renderProject(fromMspdi(new DOMParser().parseFromString('<Project><Tasks><Task><UID>1</UID><Name>a</Name></Task></Tasks></Project>', 'application/xml')), plain, []);
    expect(plain.textContent).not.toContain('実績と費用');
  });
  test('非アクティブの作業は取り消し線、ユーザー設定の列は別の表', async () => {
    const doc = fromMspdi(new DOMParser().parseFromString('<Project><Tasks><Task><UID>1</UID><ID>1</ID><Name>中止の作業</Name><Active>0</Active></Task></Tasks></Project>', 'application/xml'));
    expect(doc.tasks[0].inactive).toBe(true);
    doc.tasks[0].user = [[1, '甲区'], [101, 99], [701, 1]];
    doc.userNames = { tasks: { 1: '工区' }, resources: {} };
    const host = document.createElement('div');
    await renderProject(doc, host, []);
    expect(host.innerHTML).toContain('line-through');
    for (const s of ['ユーザー設定の列', '工区', '甲区', 'Number1', 'Flag1']) expect(host.textContent).toContain(s);
  });
  test('ファイルの表の列があれば、その並びと見出しにする (無い列は後ろに足す)', async () => {
    const doc = fromMspdi(new DOMParser().parseFromString('<Project><Tasks><Task><UID>1</UID><ID>1</ID><Name>掘削</Name></Task></Tasks></Project>', 'application/xml'));
    doc.tasks[0].user = [[1, '甲区']];
    const col = (field: number, title = '') => ({ field, width: 10, align: 0, title });
    doc.tables = { tasks: [col(23), col(14, '工種'), col(10001, '工区'), col(35)], resources: [] };
    const host = document.createElement('div');
    await renderProject(doc, host, []);
    const t = host.querySelector('svg')!.textContent!;
    expect(t.indexOf('工種')).toBeLessThan(t.indexOf('工区'));
    expect(t.indexOf('工区')).toBeLessThan(t.indexOf('開始日'));
    expect(t.indexOf('開始日')).toBeLessThan(t.indexOf('期間'));
    expect(t).toContain('甲区');
  });
});
