// ISO 10303-21 の文字の符号 (IFC): \\ は \、\S\ は ISO 8859-1 の上半分、\X2\ は UTF-16
import { describe, expect, test } from 'vitest';
import { parseIfcArgs } from '../../src/app/formats/ifc/ifc-read';

describe('IFC の文字の符号', () => {
  test('\\\\ と \\S\\ と \\X2\\', () => {
    expect(parseIfcArgs(String.raw`'a\\b','M\S\|ller','\X2\5C64\X0\','it''s'`)).toEqual(['a\\b', 'Müller', '層', "it's"]);
  });
});
