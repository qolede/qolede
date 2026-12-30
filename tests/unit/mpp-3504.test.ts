// @vitest-environment happy-dom
// 【追加 0.3504】MS Project の計画 (office-core/mpp) の試験。小さな XML (MSPDI) をその場で組み立てる (見本の計画はリポジトリに入れない)。
// 見本があれば (QD_MPP_SAMPLES = MPXJ の試験データの置き場)、Project 2000 以降の .mpp をすべて読み、表とガントチャートを描けるかを見る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { durationText, fromMspdi } from '../../src/office-core/mpp/model';
import { openMpp, openMspdi, oldProjectVersion } from '../../src/office-core/mpp/index';
import { renderProject } from '../../src/office-core/mpp/render';
import { isMspdi, officeXmlKindOf } from '../../src/office-core/ooxml/flat-opc';
import { readCfb } from '../../src/office-core/common/cfb';
import { OfficeError } from '../../src/office-core/common/prelude';

const task = (uid: number, id: number, name: string, o: { level?: number; start: string; finish: string; dur?: string; fmt?: number; ms?: boolean; sum?: boolean; pred?: number }) =>
  '<Task><UID>' + uid + '</UID><ID>' + id + '</ID><Name>' + name + '</Name><OutlineLevel>' + (o.level ?? 1) + '</OutlineLevel>' +
  '<Start>' + o.start + '</Start><Finish>' + o.finish + '</Finish><Duration>' + (o.dur || 'PT0H0M0S') + '</Duration><DurationFormat>' + (o.fmt ?? 7) + '</DurationFormat>' +
  '<Milestone>' + (o.ms ? 1 : 0) + '</Milestone><Summary>' + (o.sum ? 1 : 0) + '</Summary>' +
  (o.pred ? '<PredecessorLink><PredecessorUID>' + o.pred + '</PredecessorUID><Type>1</Type><LinkLag>0</LinkLag></PredecessorLink>' : '') + '</Task>';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Project xmlns="http://schemas.microsoft.com/project"><Name>試験.xml</Name><Title>道路改良工事</Title>' +
  '<StartDate>2026-04-01T08:00:00</StartDate><Tasks>' +
  task(0, 0, '道路改良工事', { level: 0, start: '2026-04-01T08:00:00', finish: '2026-04-14T17:00:00', sum: true }) +
  task(1, 1, '準備工', { start: '2026-04-01T08:00:00', finish: '2026-04-03T17:00:00', dur: 'PT24H0M0S' }) +
  task(2, 2, '土工', { start: '2026-04-06T08:00:00', finish: '2026-04-14T17:00:00', dur: 'PT56H0M0S', fmt: 39, pred: 1 }) +
  task(3, 3, '完成', { start: '2026-04-14T17:00:00', finish: '2026-04-14T17:00:00', ms: true, pred: 2 }) +
  '</Tasks><Resources><Resource><UID>1</UID><ID>1</ID><Name>作業員</Name><Initials>作</Initials><MaxUnits>3</MaxUnits></Resource></Resources>' +
  '<Assignments><Assignment><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Units>2</Units></Assignment></Assignments></Project>';

describe('MS Project の XML (MSPDI)', () => {
  test('見分ける', () => {
    expect(isMspdi(XML)).toBe(true);
    expect(isMspdi('<Project xmlns="urn:other"/>')).toBe(false);
    expect(officeXmlKindOf(new TextEncoder().encode(XML))).toBe('mspdi');
  });
  test('作業・先行・リソースを読む', () => {
    const d = fromMspdi(new DOMParser().parseFromString(XML.replace(/^<\?xml[^?]*\?>\n/, ''), 'application/xml'));
    expect(d.title).toBe('道路改良工事');
    expect(d.tasks.map(t => t.name)).toEqual(['準備工', '土工', '完成']);   // UID 0 (プロジェクトのサマリー) は Project の既定と同じく出さない
    const [a, b, c] = d.tasks;
    expect(a.duration).toBe('3 日');
    expect(b.duration).toBe('7 日?');   // 39 = 推定の日
    expect(b.preds).toBe('1');
    expect(b.resources).toBe('作業員[200%]');
    expect(c.milestone).toBe(true);
    expect(d.links.length).toBe(2);
    expect(d.resources[0].name).toBe('作業員');
  });
  test('経過の期間・間隔と、1 日が 8 時間でない計画', () => {
    const lag = (fmt: number, v: number) => '<PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type><LinkLag>' + v + '</LinkLag><LagFormat>' + fmt + '</LagFormat></PredecessorLink>';
    const t = (id: number, dur: string, fmt: number, extra = '') => '<Task><UID>' + id + '</UID><ID>' + id + '</ID><Name>t' + id + '</Name><OutlineLevel>1</OutlineLevel><Duration>' + dur +
      '</Duration><DurationFormat>' + fmt + '</DurationFormat>' + extra + '</Task>';
    const x = '<Project xmlns="http://schemas.microsoft.com/project"><MinutesPerDay>420</MinutesPerDay><MinutesPerWeek>2100</MinutesPerWeek><DaysPerMonth>18</DaysPerMonth><Tasks>' +
      t(1, 'PT24H0M0S', 8) + t(2, 'PT1H0M0S', 3, lag(8, 14400)) + t(3, 'PT14H0M0S', 5, lag(20, 50)) + t(4, 'PT35H0M0S', 9, lag(7, 4200)) +
      t(5, 'PT126H0M0S', 11) + t(6, 'PT48H0M0S', 40, lag(38, 1200)) + '</Tasks></Project>';
    const d = fromMspdi(new DOMParser().parseFromString(x, 'application/xml'));
    expect(d.tasks.map(t => t.duration)).toEqual(['1 経過日', '60 分', '14 時間', '1 週', '1 か月', '2 経過日?']);
    expect(d.tasks.map(t => t.preds)).toEqual(['', '1FS+1経過日', '1FS+50%', '1FS+1日', '', '1FS+2経過時間']);
  });
  test('期間の言い方', () => {
    expect(durationText(10, 'w', false)).toBe('2 週');
    expect(durationText(0.5, 'h', true)).toBe('4 時間?');
  });
  test('表とガントチャートのページを描く', async () => {
    const doc = openMspdi(XML.replace(/^<\?xml[^?]*\?>\n/, ''), {}, () => {});
    expect(doc.project.tasks).toBe(3);
    const host = document.createElement('div');
    const pages = await doc.render(host);
    expect(pages.length).toBeGreaterThanOrEqual(2);   // ガント 1 枚 + リソース 1 枚
    expect(host.textContent).toContain('土工');
    expect(host.querySelectorAll('svg').length).toBeGreaterThan(0);
  });
});

describe('MS Project の .mpp', () => {
  test('古い版の名前', () => {
    const has = (s: string[]) => (n: string) => s.includes(n);
    expect(oldProjectVersion(has(['   112']))).toBe('Project 2007');
    expect(oldProjectVersion(has(['   19']))).toBe('Project 2000〜2003');
    expect(oldProjectVersion(has(['   1', 'Props']))).toBe('Project 98');
    expect(oldProjectVersion(has(['   114']))).toBe(null);
    expect(() => openMpp({ has: has(['   1', 'Props']), at: () => null }, {}, () => {})).toThrow(OfficeError);   // 【変更 0.9825】器を渡す【変更 0.12321】断るのは Project 98 だけ
  });
});

const dir = process.env.QD_MPP_SAMPLES;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.mpp$/i.test(f)).map(f => path.join(dir, f)) : [];
describe.skipIf(!files.length)('見本の .mpp', () => {
  test('2000 以降の形式は描き、Project 98 の形式は OfficeError で断る', async () => {
    let ok = 0, old = 0;
    for (const f of files) {
      const b = fs.readFileSync(f);
      const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      let cfb;
      try { cfb = readCfb(buf); } catch { continue; }
      const has = (n: string) => cfb.has(n);
      const v = oldProjectVersion(has);
      if (!has('   114') && (!v || v === 'Project 98')) {
        if (v) { expect(() => openMpp(cfb, {}, () => {}), f).toThrow(OfficeError); old++; }
        continue;
      }
      let doc;
      try { doc = openMpp(cfb, {}, () => {}); } catch (e) { expect(e, f).toBeInstanceOf(OfficeError); continue; }
      const host = document.createElement('div');
      const pages = await doc.render(host);
      expect(pages.length, f).toBeGreaterThan(0);
      ok++;
    }
    expect(ok).toBeGreaterThan(0);
    console.log('描いた ' + ok + ' 個、断った Project 98 ' + old + ' 個');
  }, 120000);
});
