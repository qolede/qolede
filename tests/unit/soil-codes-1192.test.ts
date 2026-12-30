// @vitest-environment happy-dom
// 【追加 0.1192】地質・土質調査成果電子納品要領 R8.2 (正誤表 2026-09-04 まで) の試験コード
import { describe, expect, test } from 'vitest';
import { soilStdKey, soilTestName } from '../../src/common/delivery/soil-test-codes';
import { SOIL_TEST_CODES } from './ref/spec-check-ts/soil-test-codes';   // 【変更 0.11011】表は rust/kernels の spec_tables.rs。0.11342 の表 (凍結) と見比べる
import { specCheck } from '../../src/common/delivery/spec-check';

const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
const KNOWN = new Set(['BORING']);
const idx = x('R/INDEX_D.XML', '<!DOCTYPE businessdata SYSTEM "INDE_D08.DTD">\n<businessdata DTD_version="08"></businessdata>');
const tst = (code: string, name: string, jis = '', jgs = '') =>
  x('R/BORING/TEST/GRNDTST.XML', '<grndtstdata><試験情報><試験コード>' + code + '</試験コード><試験名称>' + name + '</試験名称>' +
    (jis ? '<規格番号>' + jis + '</規格番号>' : '') + (jgs ? '<基準番号>' + jgs + '</基準番号>' : '') + '</試験情報></grndtstdata>');
const run = (xml: ReturnType<typeof x>) =>
  specCheck({ files: ['R/INDEX_D.XML', xml.path], xmls: [idx, xml], dtds: new Map(), knownFolders: KNOWN }).findings.map(f => f.level + ' ' + f.msg);

describe('試験コードの表', () => {
  test('正誤表を当てた中身', () => {
    expect(Object.keys(SOIL_TEST_CODES).length).toBeGreaterThan(150);
    for (const [code, row] of Object.entries(SOIL_TEST_CODES)) expect(soilTestName(code)).toBe(row[0]);   // 【追加 0.11011】Rust の表が前の表と同じ
    expect(soilTestName('B2564')).toContain('弾性波速度');
    expect(soilTestName('a1202')).toBe(SOIL_TEST_CODES.A1202[0]);
    expect(soilTestName('ZZZZZ')).toBe('');
    expect(SOIL_TEST_CODES.B2551[2]).toContain('2551');
    expect(run(tst('B2551', SOIL_TEST_CODES.B2551[0], '', 'JGS 2550')).some(m => m.includes('の JGS 2551-2020 と合いません'))).toBe(true);   // 【追加 0.11011】
  });
  test('規格の番号の比べ方', () => {
    expect(soilStdKey('ＪＩＳ　Ａ　１２０２：２０２０')).toBe(soilStdKey('JIS A 1202'));
    expect(soilStdKey('JGS 2551-2020')).toBe(soilStdKey('JGS2551'));
    expect(soilStdKey('なし')).toBe('');
  });
});

describe('簡易整合確認', () => {
  test('表に無いコード', () => {
    expect(run(tst('Q9999', '何か'))).toContain('warn <試験コード> 「Q9999」 が、地質・土質調査成果電子納品要領 R8.2 の試験コードの表にありません');
  });
  test('規格・基準の番号の食い違い', () => {
    const [name, jis] = SOIL_TEST_CODES.A1202;
    expect(jis).toBeTruthy();
    expect(run(tst('A1202', name, 'JIS A 1203')).some(m => m.startsWith('warn <規格番号>'))).toBe(true);
    expect(run(tst('A1202', name, jis)).some(m => m.includes('<規格番号>') || m.includes('<試験コード>'))).toBe(false);
  });
  test('消えた試験名で B2564 を使っている', () => {
    expect(run(tst('B2564', 'パルス透過法による岩石の超音波速度測定')).some(m => m.startsWith('info 試験コード B2564'))).toBe(true);
    expect(run(tst('B2564', '岩石の弾性波速度計測')).some(m => m.includes('B2564'))).toBe(false);
  });
});
