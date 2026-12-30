// @vitest-environment happy-dom
// 【追加 0.1189】図面・SAF・ラスタのファイル名を CAD 製図基準の形で見る (要領の 8 字の決まりを当てない)
import { describe, expect, test } from 'vitest';
import { cadName, cadNameIssues } from '../../src/common/delivery/cad-name';
import { machineDependentChar, specCheck } from '../../src/common/delivery/spec-check';

const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
const KNOWN = new Set(['DRAWINGF', 'DRAWINGS', 'DRAWING', 'BORING', 'REGISTER', 'PHOTO', 'PIC']);
const run = (files: string[]) => {
  const idx = 'R/INDEX_C.XML';
  const xml = x(idx, '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報></constdata>');
  const draw = x('R/DRAWINGF/DRAWINGF.XML', '<!DOCTYPE drawingdata SYSTEM "DRAW04.DTD">\n<drawingdata>' +
    files.filter(f => f.startsWith('R/DRAWINGF/')).map(f => '<図面情報><図面ファイル名>' + f.slice(11) + '</図面ファイル名></図面情報>').join('') + '</drawingdata>');
  return specCheck({ files: [idx, 'R/INDE_C09.DTD', 'R/DRAWINGF/DRAWINGF.XML', 'R/DRAWINGF/DRAW04.DTD', ...files], xmls: [xml, draw], dtds: new Map(), knownFolders: KNOWN })
    .findings.map(f => f.level + ' ' + f.path + ' ' + f.msg);
};
const issues = (f: string) => cadNameIssues(f, machineDependentChar);

describe('名前を読む', () => {
  test('新しい形 (CAD 製図基準 1-5-2)', () => {
    expect(cadName('001D0PL1-○○区間平面図.P21')).toEqual({ form: 'new', number: '001', life: 'D', seq: '0', kind: 'PL', rev: '1', user: '○○区間平面図', ext: 'P21' });
    expect(cadName('002C0PLZ.P2Z')).toMatchObject({ form: 'new', number: '002', kind: 'PL', rev: 'Z', user: '' });
    expect(cadName('001S1GP1-地質平面図.P21')).toMatchObject({ life: 'S', seq: '1', kind: 'GP' });   // 地質要領 R8.2 の正誤表の例
  });
  test('古い形 (L + 整理番号 + 図面種類 + 図面番号 + 改訂)', () => {
    expect(cadName('D0PL001Z.P21')).toMatchObject({ form: 'old', number: '001', life: 'D', kind: 'PL', rev: 'Z' });
    expect(cadName('S1GP0011.P21')).toMatchObject({ form: 'old', kind: 'GP' });
  });
  test('形に合わない', () => {
    expect(cadName('ZUMEN01.P21')).toBeNull();
    expect(cadName('001X0PL1.P21')).toBeNull();
    expect(issues('ZUMEN01.P21')[0]).toMatch(/^図面のファイル名が CAD 製図基準の形/);
  });
});

describe('指摘', () => {
  test('基準どおりなら何も言わない', () => {
    expect(issues('001D0PL1-○○区間平面図.P21')).toEqual([]);
    expect(issues('001D0PL1-A1橋台.SAF')).toEqual([]);
    expect(issues('001D0PL1-STA_NO-10.P21')).toEqual([]);
  });
  test('64 字・ユーザ定義領域 52 字', () => {
    const long = '001D0PL1-' + 'あ'.repeat(52) + '.P21';
    expect(issues(long)).toEqual(expect.arrayContaining([expect.stringMatching(/64 字を超えています \(65 字\)/), expect.stringMatching(/52 字を超えています \(53 字\)/)]));
    expect(issues('001D0PL1-' + 'あ'.repeat(51) + '.P21')).toEqual([]);
  });
  test('ユーザ定義領域の文字', () => {
    expect(issues('001D0PL1-.P21')).toContain('図面のファイル名の「-」の後ろが空です');
    expect(issues('001D0PL1-heimen.P21')[0]).toMatch(/英小文字/);
    expect(issues('001D0PL1-平面 図.P21')[0]).toMatch(/空白/);
    expect(issues('001D0PL1-ﾍｲﾒﾝ.P21')[0]).toMatch(/半角カナ/);
    expect(issues('001D0PL1-平面(1).P21')[0]).toMatch(/半角の記号/);
    expect(issues('001D0PL1-①平面図.P21')[0]).toMatch(/機種依存文字「①」/);
  });
});

describe('簡易整合確認 (specCheck)', () => {
  test('基準どおりの図面・SAF・ラスタに、8 字・半角の決まりの警告を出さない (0.1188 までは出た)', () => {
    const f = run(['R/DRAWINGF/001C0PL1-全体平面図.P21', 'R/DRAWINGF/001C0PL1-全体平面図.SAF', 'R/DRAWINGF/001C0PL1-全体平面図.TIF', 'R/DRAWINGF/002C0PLZ.P21']);
    expect(f.filter(m => m.includes('/DRAWINGF/0'))).toEqual([]);
  });
  test('古い形も合格', () => {
    expect(run(['R/DRAWINGF/C0PL001Z.P21']).filter(m => m.includes('C0PL001Z'))).toEqual([]);
  });
  test('形に合わない図面は CAD 製図基準の指摘と直し方', () => {
    const r = specCheck({ files: ['R/INDEX_C.XML', 'R/DRAWINGF/ZUMEN.P21'], dtds: new Map(), knownFolders: KNOWN,
      xmls: [x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"></constdata>')] });
    const f = r.findings.find(f => f.path === 'R/DRAWINGF/ZUMEN.P21' && f.msg.startsWith('図面のファイル名が'));
    expect(f && f.level).toBe('warn');
    expect(f!.fix).toContain('001D0PL1');
  });
  test('拡張子の小文字は今までどおり言う', () => {
    expect(run(['R/DRAWINGF/001C0PL1-平面図.p21']).some(m => m.includes('半角英大文字・数字・_ 以外'))).toBe(true);
  });
  test('図面のフォルダの外の JPG は今までどおり 8 字で見る', () => {
    const r = specCheck({ files: ['R/INDEX_C.XML', 'R/PHOTO/PIC/001C0PL1-写真.JPG'], dtds: new Map(), knownFolders: KNOWN,
      xmls: [x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"></constdata>')] });
    expect(r.findings.some(f => f.msg.startsWith('ファイル名が 8 文字を超えています'))).toBe(true);
  });
  test('地質の BORING/DRAWING も同じ', () => {
    const r = specCheck({ files: ['R/INDEX_D.XML', 'R/BORING/DRAWING/001S1GP1-地質平面図.P21'], dtds: new Map(), knownFolders: KNOWN,
      xmls: [x('R/INDEX_D.XML', '<!DOCTYPE gyomudata SYSTEM "INDE_D08.DTD">\n<gyomudata DTD_version="08"></gyomudata>')] });
    expect(r.findings.filter(f => f.path.endsWith('.P21') && /8 文字|半角英大文字|図面のファイル名/.test(f.msg))).toEqual([]);
  });
});
