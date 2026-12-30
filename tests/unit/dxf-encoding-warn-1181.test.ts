// 【追加 0.1181】Shift_JIS の DXF・コードページの無い R12 の DXF (acad-ts の見本 sample_AC1009_ascii.dxf と同じ形) は、UTF-8 でないことを
// 読み込みの記録 (問題) に出さない。文字は今までどおり読む。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadText, ParseWarn } from '../../src/cad-engine/common/model';

const sjis: Record<string, number[]> = { 'あ': [0x82, 0xa0], '図': [0x90, 0x7d] };
const bytes = (parts: (string | number[])[]) => new Uint8Array(parts.flatMap(p => typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)).buffer;
const head = (cp: string | null) => '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n' + (cp ? '9\n$DWGCODEPAGE\n3\n' + cp + '\n' : '') + '0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\n0\n10\n0\n20\n0\n40\n2.5\n1\n';
const tail = '\n0\nENDSEC\n0\nEOF\n';
describe('UTF-8 でない DXF', () => {
  test('ANSI_932 の Shift_JIS: 記録 0 件、文字は日本語', async () => {
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(bytes([head('ANSI_932'), sjis['あ'], sjis['図'], tail]), 's.dxf');
    expect(ParseWarn.count).toBe(0);
    expect(doc.entities().find((e: any) => e instanceof CadText).txt).toBe('あ図');
  });
  test('コードページの無い R12 の西欧の文字 (Ø): 記録 0 件', async () => {
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(bytes([head(null), [0xd8], '45,6', tail]), 'r.dxf');
    expect(ParseWarn.count).toBe(0);
    expect(doc.entities().length).toBe(1);
  });
});
