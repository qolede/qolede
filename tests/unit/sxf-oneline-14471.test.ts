// @vitest-environment happy-dom
// 【追加 0.14481】囲みと同じ行に書いた SFC のフィーチャも読む (SFC 編の書き方は改行を求めない)
import { expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const HEAD = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-31T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
const sfc = (sep: string) => {
  const f = (v: string, n: number, s: string) => `/*SXF${v}${sep}#${n} = ${s}${sep}SXF${v}*/\n`;
  return HEAD + f('', 1, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + f('', 2, "layer_feature(\\'D-STR\\','1')")
    + f('', 3, "line_feature('1','1','1','1','10','10','20','10')") + f('3', 4, "line_feature('1','1','1','1','10','20','20','20')")
    + f('3.1', 5, "line_feature('1','1','1','1','10','30','20','30')") + 'ENDSEC;\nEND-ISO-10303-21;\n';
};

test('1 行に書いても、行を分けても同じ図形になる', async () => {
  for (const sep of ['\n', ' ', '\r\n']) {
    const d: any = await SfcReader.parse(enc(sfc(sep)), 'a.sfc');
    expect(d.entities().length, JSON.stringify(sep)).toBe(3);
  }
});
