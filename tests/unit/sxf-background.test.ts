// SXF の属性付加機構の背景色
// @vitest-environment happy-dom
import { describe, test, expect } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const sfc = (rows: string[]) => new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n"
  + rows.map((r, i) => `/*SXF\n#${i * 10 + 10} = ${r}\nSXF*/\n`).join('') + 'ENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;
const sheet = "drawing_sheet_feature(\\'s\\','9','1','140','100')";

describe('背景色の属性', () => {
  test('色を図面に持つ', async () => {
    const doc = await SfcReader.parse(sfc([sheet, "sfig_org_feature(\\'$$ATRU$$1$$背景色$$色$$0_128_255\\','3')"]));
    expect(doc._sxfBg).toBe('#0080ff');
  });
});

describe('地の色の切り替え', () => {
  test('開いた時は図面の色、背景色のボタンで白・黒に替わる', () => {
    const r = Object.create(CadRenderer.prototype) as InstanceType<typeof CadRenderer>;
    r.doc = { _sxfBg: '#004040' } as never;
    r.theme = 'black';
    expect(r.bgColor()).toBe('#004040');
    r.userBackground('white');
    expect([r.bgColor(), r.theme]).toEqual(['#ffffff', 'white']);
    r.paperChoice = null;   // 「図面どおり」
    expect(r.bgColor()).toBe('#004040');
  });
});
