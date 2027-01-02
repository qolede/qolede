// DWG の引出線: 拡張データ ACAD の DSTYLE の上書きを読み出す
import { describe, expect, test } from 'vitest';
import { dstyleOverrides } from '../../src/cad-engine/common/annot';

const v = (code: number, value: string) => ({ code, value });

describe('DSTYLE の上書き', () => {
  test('{ } の中の番号と値の組を読み、外は読まない', () => {
    const m = dstyleOverrides([v(1000, 'DSTYLE'), v(1002, '{'), v(1070, '40'), v(1040, '1'), v(1070, '41'), v(1040, '0.111'), v(1002, '}'), v(1070, '176'), v(1070, '3')]);
    expect([...m]).toEqual([[40, '1'], [41, '0.111']]);
    expect(dstyleOverrides(null).size).toBe(0);
  });
});
