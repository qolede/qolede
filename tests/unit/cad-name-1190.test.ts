// @vitest-environment happy-dom
// 【追加 0.1190】図面の名前から図面番号・ライフサイクル・図面種類・改訂履歴を読み、図面管理ファイルと照らす
import { describe, expect, test } from 'vitest';
import { cadKindName, cadNameLabel } from '../../src/common/delivery/cad-name';
import { specCheck } from '../../src/common/delivery/spec-check';

const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
const KNOWN = new Set(['DRAWINGF', 'DRAWING', 'BORING']);
const idx = x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C09.DTD">\n<constdata DTD_version="09"></constdata>');
const draw = (folder: string, infos: string, extra = '') => x('R/' + folder + '/DRAWINGF.XML', '<!DOCTYPE drawingdata SYSTEM "DRAW04.DTD">\n<drawingdata>' + extra + infos + '</drawingdata>');
const info = (file: string, no: string) => '<図面情報><図面名>図</図面名><図面ファイル名>' + file + '</図面ファイル名><図面番号>' + no + '</図面番号></図面情報>';
const run = (files: string[], xml: ReturnType<typeof x>) =>
  specCheck({ files: ['R/INDEX_C.XML', xml.path, ...files], xmls: [idx, xml], dtds: new Map(), knownFolders: KNOWN }).findings.map(f => f.level + ' ' + f.msg);

describe('名前の表示', () => {
  test('新しい形', () => {
    expect(cadNameLabel('001D0PL1-○○区間平面図.P21', false)).toBe('図面番号 001・設計 (D)・整理番号 0・平面図・一般平面図・全体平面図 (PL)・改訂履歴 1');
    expect(cadNameLabel('003C0CSZ-横断図.P2Z', false)).toContain('施工 (C)');
    expect(cadNameLabel('003C0CSZ-横断図.P2Z', false)).toContain('改訂履歴 Z (最終成果)');
  });
  test('地質は地質の表を先に引く', () => {
    expect(cadNameLabel('001S1GP1-地質平面図.P21', true)).toContain('地質平面図 (GP)');
    expect(cadNameLabel('001D0GP1-橋脚.P21', false)).toContain('橋脚構造一般図 (GP)');
    expect(cadKindName('GC', false)).toBe('地質断面図');   // 土木の表に無い略語は地質の表で
  });
  test('ラスタ・古い形・表に無い略語・形に合わない名前', () => {
    expect(cadNameLabel('001D0PL1-平面図.TIF', false)).toContain('改訂履歴またはラスタの番号 1');
    expect(cadNameLabel('D0PL001Z.P21', false)).toContain('[旧基準の名前]');
    expect(cadNameLabel('001D0QQ1.P21', false)).toContain('図面種類 QQ (基準の表に無い略語)');
    expect(cadNameLabel('ZUMEN.P21', false)).toBe('');
  });
});

describe('図面管理ファイルと照らす', () => {
  test('図面番号の食い違い', () => {
    const f = run(['R/DRAWINGF/002C0PLZ-平面図.P21'], draw('DRAWINGF', info('002C0PLZ-平面図.P21', '003')));
    expect(f).toContain('warn <図面番号> 「003」 と図面ファイル名 002C0PLZ-平面図.P21 の図面番号 (先頭の 3 字 002) が合いません');
    expect(run(['R/DRAWINGF/002C0PLZ-平面図.P21'], draw('DRAWINGF', info('002C0PLZ-平面図.P21', '2'))).some(m => m.includes('<図面番号>'))).toBe(false);
  });
  test('完成図の改訂履歴が Z でない', () => {
    const f = run(['R/DRAWINGF/001C0PL2-平面図.P21'], draw('DRAWINGF', info('001C0PL2-平面図.P21', '001')));
    expect(f).toContain('info 完成図 001C0PL2-平面図.P21 の改訂履歴が 2 です (CAD 製図基準では最終成果は Z)');
    // 業務の DRAWING は途中の版でもよい
    const g = specCheck({ files: ['R/INDEX_C.XML', 'R/DRAWING/DRAWING.XML', 'R/DRAWING/001D0PL2-平面図.P21'], dtds: new Map(), knownFolders: KNOWN,
      xmls: [idx, x('R/DRAWING/DRAWING.XML', '<drawingdata>' + info('001D0PL2-平面図.P21', '001') + '</drawingdata>')] }).findings;
    expect(g.some(f => f.msg.includes('改訂履歴が'))).toBe(false);
  });
  test('表に無い略語は 追加図面種類 に書いてあればよい', () => {
    const f = run(['R/DRAWINGF/001C0QQZ.P21'], draw('DRAWINGF', info('001C0QQZ.P21', '001')));
    expect(f).toContain('info 図面ファイル名 001C0QQZ.P21 の図面種類 QQ が、CAD 製図基準の表にも <追加図面種類> にもありません');
    const g = run(['R/DRAWINGF/001C0QQZ.P21'], draw('DRAWINGF', info('001C0QQZ.P21', '001'), '<共通情報><追加図面種類><追加図面種類_略語>QQ</追加図面種類_略語><追加図面種類_概要>特殊図</追加図面種類_概要></追加図面種類></共通情報>'));
    expect(g.some(m => m.includes('図面種類 QQ'))).toBe(false);
  });
});
