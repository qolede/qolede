// @vitest-environment happy-dom
// 【追加 0.1044】簡易整合確認の直し (使う人の目で通しで使った確認_1011 の #6・#7・#21)
import { expect, test } from 'vitest';
import { pdfFindings, specCheck } from '../../src/common/delivery/spec-check';

test('決まった名前のファイル (PRE-PIC・POST-PIC) は管理ファイルに書かれていないと言わない (#7)', () => {
  const x = (path: string, text: string) => ({ path, text, encoding: 'UTF-8' });
  const files = ['R/INDEX_C.XML', 'R/INDE_C09.DTD', 'R/REGISTER/REGISTER.XML', 'R/REGISTER/PRE-PIC.JPG', 'R/REGISTER/POST-PIC.JPG', 'R/REGISTER/ORG001/REG0001.PDF', 'R/REGISTER/ORG001/X.PDF'];
  const xmls = [x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報></constdata>'),
    x('R/REGISTER/REGISTER.XML', '<registerdata><台帳情報><オリジナルファイル名>REG0001.PDF</オリジナルファイル名></台帳情報></registerdata>')];
  const f = specCheck({ files, xmls, dtds: new Map(), knownFolders: new Set(['REGISTER']) }).findings;
  expect(f.some(m => /PRE-PIC|POST-PIC/.test(m.path) && /書かれていない/.test(m.msg))).toBe(false);
  expect(f.some(m => m.path === 'R/REGISTER/ORG001/X.PDF' && /書かれていない/.test(m.msg))).toBe(true);
});

// 【削除 0.1062】写真の撮影日と工期・Exif・画素数 (#6) の試験は photo-check-1062.test.ts (common/photo-check にまとめた)

test('PDF の保護・フォント・しおり (#21)', () => {
  const base = { encrypted: false, fonts: 2, fontFiles: 2, outlines: true, compressed: false };
  const f = pdfFindings([
    { path: 'R/REPORT/REPORT01.PDF', ...base, outlines: false },
    { path: 'R/REPORT/ORG/A.PDF', ...base, outlines: false },
    { path: 'R/MEET/ORG/M.PDF', ...base, encrypted: true, fontFiles: 0 },
    { path: 'R/MEET/ORG/N.PDF', ...base, fontFiles: 0, compressed: true }]).map(x => x.path + ' ' + x.msg);
  // 【変更 0.1061】保護・しおりは PDFium で開いて確かめる (pdfSpecFindings、other-viewers-1061 の試験) ので、ここではフォントの埋め込みだけ
  expect(f).toEqual(['R/MEET/ORG/M.PDF PDF のフォントが埋め込まれていません (2 個)']);
});
