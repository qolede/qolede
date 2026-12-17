// 0.7902 長さ寸法の数字と、図形の上で測った長さ (補助線の基点の間) が合うかを図面確認に「参考」で出す
import { describe, expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';
import { SxfCheck } from '../../src/cad-engine/sxf-check';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const HEAD = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a','2026-12-17T0:0:0',(''),(''),'SCADEC_API_Ver3.01','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n`;
const TAIL = '\nENDSEC;\nEND-ISO-10303-21;\n';
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
// 横の長さ寸法: 寸法線 (x1,y)-(x2,y)、補助線の基点 (x1,0)・(x2,0)、文字 txt
const dim = (n: number, x1: number, x2: number, txt: string) => F(n, `linear_dim_feature('1','1','1','1','${x1}','100','${x2}','100',` +
  `'1','${x1}','0','${x1}','2','${x1}','102','1','${x2}','0','${x2}','2','${x2}','102',` +
  `'1','2','${x1}','100','1','1','2','${x2}','100','1','1','1',\\'${txt}\\','${(x1 + x2) / 2}','101','3','2','0','1','0','1','1','0')`);

describe('寸法の数字と図形の長さ', () => {
  test('合うもの (mm・m・桁の区切り) は知らせない', () => {
    expect(SxfCheck.dimNote([{ len: 2500, text: '2500' }, { len: 2500, text: '2.50' }, { len: 12345, text: '12,345' }, { len: 300, text: 'R300' }, { len: 1, text: 'L' }])).toBeNull();
  });
  test('合わないものを数えて例を出す', () => {
    const n = SxfCheck.dimNote([{ len: 2494, text: '2500' }, { len: 1000, text: '1000' }, { len: 20044, text: '20.00' }]);
    expect(n?.level).toBe('info');
    expect(n?.text).toContain('長さ寸法 3 個のうち 2 個');
    expect(n?.text).toContain('「2500」は 2,494');
  });
  test('SFC の linear_dim_feature から読む', async () => {
    const body = F(1, "layer_feature(\\'L\\','1')") + dim(10, 0, 2500, '2500') + dim(20, 0, 2400, '2500') + F(90, "drawing_sheet_feature(\\'s\\','1','1','841','594')");
    const doc: any = await SfcReader.parse(enc(HEAD + body + TAIL), 'a.sfc');
    const n = (doc._sxfCheck || []).find((c: any) => c.item === '寸法の値');
    expect(n?.text).toContain('長さ寸法 2 個のうち 1 個');
    expect(n?.text).toContain('「2500」は 2,400');
  });
});
