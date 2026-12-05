// @vitest-environment happy-dom
// 【追加 0.1044】要領の下見の直し (使う人の目で通しで使った確認_1011 の #6・#7・#21)
import { expect, test } from 'vitest';
import { pdfFindings, photoDates, photoFindings, specCheck, workPeriod } from '../../src/common/spec-check';

test('決まった名前のファイル (PRE-PIC・POST-PIC) は管理ファイルに書かれていないと言わない (#7)', () => {
  const x = (path: string, text: string) => ({ path, text, encoding: 'UTF-8' });
  const files = ['R/INDEX_C.XML', 'R/INDE_C09.DTD', 'R/REGISTER/REGISTER.XML', 'R/REGISTER/PRE-PIC.JPG', 'R/REGISTER/POST-PIC.JPG', 'R/REGISTER/ORG001/REG0001.PDF', 'R/REGISTER/ORG001/X.PDF'];
  const xmls = [x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報></constdata>'),
    x('R/REGISTER/REGISTER.XML', '<registerdata><台帳情報><オリジナルファイル名>REG0001.PDF</オリジナルファイル名></台帳情報></registerdata>')];
  const f = specCheck({ files, xmls, dtds: new Map(), knownFolders: new Set(['REGISTER']) }).findings;
  expect(f.some(m => /PRE-PIC|POST-PIC/.test(m.path) && /書かれていない/.test(m.msg))).toBe(false);
  expect(f.some(m => m.path === 'R/REGISTER/ORG001/X.PDF' && /書かれていない/.test(m.msg))).toBe(true);
});

test('写真の撮影日と工期・Exif・画素数 (#6)', () => {
  const ph = photoDates('<photodata><写真情報><写真ファイル情報><写真ファイル名>P0000001.JPG</写真ファイル名></写真ファイル情報><撮影情報><撮影年月日>2026-04-30</撮影年月日></撮影情報></写真情報>' +
    '<写真情報><写真ファイル情報><写真ファイル名>P0000002.JPG</写真ファイル名></写真ファイル情報><撮影情報><撮影年月日>2026-06-05</撮影年月日></撮影情報></写真情報></photodata>');
  expect(ph).toEqual([{ name: 'P0000001.JPG', date: '2026-04-30' }, { name: 'P0000002.JPG', date: '2026-06-05' }]);
  const wp = workPeriod('<工期開始日>2026-05-01</工期開始日><工期終了日>2026-10-31</工期終了日>')!;
  const f = photoFindings([
    { path: 'a', date: '2026-04-30', w: 1600, h: 1200 },
    { path: 'b', date: '2026-06-05', exifDate: '2026:06:04 10:00:00', w: 4000, h: 3000 },
    { path: 'c', date: '2026-06-05', exifDate: '2026:06:05 10:00:00', w: 1280, h: 960 }], wp.start, wp.end).map(x => x.path + ' ' + x.msg);
  expect(f.filter(m => m.startsWith('a ')).join()).toMatch(/工期 \(2026-05-01〜2026-10-31\) の外/);
  expect(f.filter(m => m.startsWith('b ')).length).toBe(2);
  expect(f.some(m => m.startsWith('c '))).toBe(false);
});

test('PDF の保護・フォント・しおり (#21)', () => {
  const base = { encrypted: false, fonts: 2, fontFiles: 2, outlines: true, compressed: false };
  const f = pdfFindings([
    { path: 'R/REPORT/REPORT01.PDF', ...base, outlines: false },
    { path: 'R/REPORT/ORG/A.PDF', ...base, outlines: false },
    { path: 'R/MEET/ORG/M.PDF', ...base, encrypted: true, fontFiles: 0 },
    { path: 'R/MEET/ORG/N.PDF', ...base, fontFiles: 0, compressed: true }]).map(x => x.path + ' ' + x.msg);
  expect(f).toEqual(['R/REPORT/REPORT01.PDF PDF にしおりがありません (報告書の PDF)',
    'R/MEET/ORG/M.PDF PDF に保護 (暗号化) がかかっています (印刷・複写の禁止やパスワード)', 'R/MEET/ORG/M.PDF PDF のフォントが埋め込まれていません (2 個)']);
});
