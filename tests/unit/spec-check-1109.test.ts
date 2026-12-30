// @vitest-environment happy-dom
// 【追加 0.1109】要領の旧版 (H31.3〜R6.3) の表、適用要領基準と DTD の食い違い、BIM/CIM の実施計画書・報告書の名前
import { describe, expect, test } from 'vitest';
import { specCheck, specCode, specEdition, specMismatch } from '../../src/common/delivery/spec-check';

const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
const KNOWN = new Set(['PHOTO', 'PIC', 'DRAWINGF', 'MEET', 'PLAN', 'REGISTER', 'BIMCIM', 'OTHRS', 'ICON', 'BORING', 'REPORT', 'DRAWING', 'SURVEY', 'OPENREP']);
const run = (dtd: string, ver: string, spec: string, files: string[], kind: 'C' | 'D' = 'C') => {
  const idx = 'R/INDEX_' + kind + '.XML', root = kind === 'C' ? 'constdata' : 'gyomudata';
  const xml = x(idx, '<!DOCTYPE ' + root + ' SYSTEM "' + dtd + '">\n<' + root + ' DTD_version="' + ver + '"><基礎情報><適用要領基準>' + spec + '</適用要領基準></基礎情報></' + root + '>');
  return specCheck({ files: [idx, 'R/' + dtd, ...files], xmls: [xml], dtds: new Map(), knownFolders: KNOWN }).findings.map(f => f.level + ' ' + f.msg);
};

describe('版の表', () => {
  test('適用要領基準の年月で版を決める (DTD が同じ版を見分ける)', () => {
    expect(specCode('土木202303-01')).toBe('202303');
    expect(specCode('土木２０２４０３－０１')).toBe('202403');
    expect(specEdition('INDE_C09.DTD', '土木202303-01')!.label).toBe('工事 R5.3');
    expect(specEdition('INDE_C09.DTD', '土木202602-01')!.label).toBe('工事 R8.2');
    expect(specEdition('INDE_D08.DTD', '土木202403-01')!.label).toBe('業務 R6.3');
    expect(specEdition('INDE_C08.DTD', '土木202203-01')!.label).toBe('工事 R4.3');
    expect(specEdition('INDE_D07.DTD')!.label).toBe('業務 R4.3');
    expect(specEdition('INDE_C07.DTD')!.label).toBe('工事 R2.3・R3.3');
    expect(specEdition('INDE_C06.DTD')!.label).toBe('工事 H31.3');
    expect(specEdition('INDE_C09.DTD', '土木209912-01')!.label).toBe('工事 R5.3・R8.2');   // 表に無い年月は DTD で
  });
  test('フォルダ構成: BIMCIM は工事 R4.3 から、業務の OPENREP・BIMCIM も R4.3 から。着手前・完成の写真は工事 R2.3 から', () => {
    expect(specEdition('INDE_C07.DTD')!.folders).not.toContain('BIMCIM');
    expect(specEdition('INDE_C08.DTD')!.folders).toContain('BIMCIM');
    expect(specEdition('INDE_D06.DTD')!.folders).not.toContain('OPENREP');
    expect(specEdition('INDE_D07.DTD')!.folders).toEqual(expect.arrayContaining(['OPENREP', 'BIMCIM', 'REGISTER']));
    expect(specEdition('INDE_C06.DTD')!.files).toEqual([]);
    expect(specEdition('INDE_C07.DTD')!.files.map(f => f.path)).toEqual(['REGISTER/PRE-PIC.JPG', 'REGISTER/POST-PIC.JPG']);
  });
  test('工事 R3.3 の成果品に BIMCIM があれば、版のフォルダ構成に無いと言う', () => {
    const f = run('INDE_C07.DTD', '07', '土木202103-01', ['R/BIMCIM/MODEL/A.IFC', 'R/REGISTER/PRE-PIC.JPG', 'R/REGISTER/POST-PIC.JPG']);
    expect(f).toContain('warn フォルダ BIMCIM は 工事 R3.3 の要領のフォルダ構成にありません');
    expect(f.some(m => m.startsWith('info 適用要領基準') && m.includes('工事 R3.3 のフォルダ構成でも見ています'))).toBe(true);
  });
});

describe('食い違い', () => {
  test('適用要領基準と DTD の版', () => {
    expect(specMismatch('INDE_C08.DTD', '土木202303-01', '08')).toBe('適用要領基準 (土木202303-01 = 工事 R5.3) と DTD (INDE_C08.DTD = 工事 R4.3) の版が合いません (工事 R5.3 の DTD は INDE_C09.DTD)');
    expect(specMismatch('INDE_C09.DTD', '土木202303-01', '09')).toBe('');
    expect(specMismatch('INDE_D08.DTD', '土木202403-01', '08')).toBe('');
    expect(specMismatch('INDE_C09.DTD', '土木209912-01', '09')).toBe('');   // 表に無い年月は言わない
  });
  test('DTD_version と DTD のファイル名の版番号', () => {
    expect(specMismatch('INDE_C09.DTD', '', '08')).toBe('DTD_version (08) と DTD のファイル名 (INDE_C09.DTD) の版番号が合いません');
    expect(specMismatch('INDE_C09.DTD', '', '')).toBe('');
  });
  test('簡易整合確認の指摘に出て、直し方が付く', () => {
    const r = specCheck({ files: ['R/INDEX_C.XML', 'R/INDE_C08.DTD'], dtds: new Map(), knownFolders: KNOWN,
      xmls: [x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C08.DTD">\n<constdata DTD_version="08"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報></constdata>')] });
    const f = r.findings.find(f => f.msg.startsWith('適用要領基準 (土木202602-01 = 工事 R8.2)'));
    expect(f && f.level).toBe('warn');
    expect(f!.fix).toContain('適用要領基準か DTD');
  });
});

describe('BIM/CIM の実施計画書・報告書の名前 (R5.3 から)', () => {
  test('決まりどおりなら何も言わない。違えば言う', () => {
    const ok = run('INDE_C09.DTD', '09', '土木202602-01', ['R/BIMCIM/DOCUMENT/BIMCIMPLA00_01.PDF', 'R/BIMCIM/DOCUMENT/BIMCIMREP_01.PDF', 'R/BIMCIM/DOCUMENT/OTHER.PDF']);
    expect(ok.some(m => m.includes('BIM/CIM 実施'))).toBe(false);
    const bad = run('INDE_C09.DTD', '09', '土木202602-01', ['R/BIMCIM/DOCUMENT/BIMCIMPLA_01.PDF', 'R/BIMCIM/DOCUMENT/BIMCIMREP01.PDF']);
    expect(bad).toContain('warn BIM/CIM 実施計画書の名前が 工事 R8.2 の要領の決まり (BIMCIMPLAnn_mm.PDF) と違います');
    expect(bad).toContain('warn BIM/CIM 実施報告書の名前が 工事 R8.2 の要領の決まり (BIMCIMREP_mm.PDF) と違います');
  });
  test('R4.3 には名前の決まりが無いので言わない', () => {
    const f = run('INDE_D07.DTD', '07', '土木202203-01', ['R/BIMCIM/DOCUMENT/BIMCIMPLA_1.PDF'], 'D');
    expect(f.some(m => m.includes('BIM/CIM 実施'))).toBe(false);
  });
});
