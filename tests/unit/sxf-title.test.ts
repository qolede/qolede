// AP202 の図面表題欄 (AP202 編 2-1-1): 図面番号・図面種別は、表題の版が指す DRAWING_DEFINITION から読む
import { test, expect } from 'vitest';
import { P21Reader } from '../../src/cad-engine/index';

const p21 = (body: string) => P21Reader.parse(new TextEncoder().encode(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`).buffer as ArrayBuffer, 'a.p21');

test('用紙の版ではなく、表題の版の図面番号・図面種別・尺度を読む', async () => {
  const doc = await p21([
    "#1=DRAWING_DEFINITION('01',$);",
    "#2=DRAWING_SHEET_REVISION('01',(),#9);",
    "#3=DRAUGHTING_TITLE((#2),'JAPANESE','用紙');",
    "#4=DRAWING_DEFINITION('3$$12','平面図');",
    "#5=DRAUGHTING_DRAWING_REVISION('01',#4,'1:500');",
    "#6=DRAUGHTING_TITLE((#5),'JAPANESE','道路平面図');",
  ].join('\n'));
  expect(doc._sxfTitle).toEqual([['図面名', '道路平面図'], ['図面番号', '3 / 12'], ['図面種別', '平面図'], ['尺度', '1:500']]);
});
