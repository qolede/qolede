// ISO 10303-21 の 7.3.3: \P?\ で \S\ の文字の表 (ISO 8859-1〜9) を切り替える
import { expect, it } from 'vitest';
import { p21DecodeStepString } from '../../src/cad-engine/sxf/p21-text';

it('\\PB\\ (8859-2)・\\PE\\ (キリル) の後の \\S\\', () => {
  expect(p21DecodeStepString('\\S\\#', true)).toBe('£');
  expect(p21DecodeStepString('\\PB\\\\S\\#', true)).toBe('Ł');
  expect(p21DecodeStepString('\\PE\\\\S\\0\\PA\\\\S\\0', true)).toBe('А°');
});
