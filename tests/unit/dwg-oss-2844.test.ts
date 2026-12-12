// 【追加 0.2844】DWG も $LWDISPLAY (ヘッダーの FLAGS の 0x200) に従って線の太さを出し分ける。DXF は 0.106 から同じ
import { describe, test, expect } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';

const policy = (vars: Record<string, string>) =>
  (CadRenderer.prototype as any)._lwPolicy.call({ doc: { header: () => ({ variables: vars }) } });

describe('0.2844 DWG の線の太さの表示', () => {
  test('DWG ($ACADVER が無く $LWDISPLAY がある) で 0 なら太さを出さない、1 なら出す', () => {
    expect(policy({ $LWDISPLAY: '0', $INSUNITS: '4' }).show).toBe(false);
    expect(policy({ $LWDISPLAY: '1', $INSUNITS: '4' }).show).toBe(true);
  });
  test('DXF は今までどおり (無ければ出さない)', () => {
    expect(policy({ $ACADVER: 'AC1027', $LWDISPLAY: '1' }).show).toBe(true);
    expect(policy({ $ACADVER: 'AC1027' }).show).toBe(false);
  });
  test('ヘッダーを読めなかった DWG・ほかの形式 ($LWDISPLAY が無い) は今までどおり出す', () => {
    expect(policy({ $INSUNITS: '4' }).show).toBe(true);
    expect(policy({}).show).toBe(true);
  });
  test('ヘッダーの表: FLAGS の 0x200 が立つと $LWDISPLAY = 0', () => {
    expect(DwgHelpers.headerRecord({ insUnits: 4, lwDisplay: true } as any).$LWDISPLAY).toBe('1');
    expect(DwgHelpers.headerRecord({ insUnits: 4, lwDisplay: false } as any).$LWDISPLAY).toBe('0');
  });
});
