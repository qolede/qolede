// SXF の朱書きファイル (実装規約 3 章)
import { describe, test, expect } from 'vitest';
import { SfcReader, SxfRedline, REDLINE_BASE } from '../../src/cad-engine/index';

const sfc = (rows: string[]) => new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n"
  + rows.map((r, i) => `/*SXF\n#${i * 10 + 10} = ${r}\nSXF*/\n`).join('') + 'ENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;
const sheet = "drawing_sheet_feature(\\'s\\','9','1','140','100')";
const line = (y: number) => `line_feature('1','8','1','1','0','${y}','100','${y}')`;

describe('朱書きファイル', () => {
  test('名前から関連図面を決める', () => {
    expect(SxfRedline.baseStem('Z123456(red)20070601-A.P21')).toBe('Z123456');
    expect(SxfRedline.baseStem('Z123456(RED).sfc')).toBe('Z123456');
    expect(SxfRedline.baseStem('Z123456.P21')).toBeNull();
    expect(SxfRedline.baseStem('(red).P21')).toBeNull();
    expect(SxfRedline.baseNames('Z1(red)20070601-A.SFC')).toEqual(['z1.sfc', 'z1.p21', 'z1.p2z', 'z1.sfz']);
  });
  test('関連図面の上に朱書きを重ね、レイヤは分ける', async () => {
    const base = await SfcReader.parse(sfc([sheet, "layer_feature(\\'A\\','1')", line(10)]));
    const red = await SfcReader.parse(sfc([sheet, "layer_feature(\\'A\\','1')", line(20)]));
    const doc = SxfRedline.overlay(base, red);
    expect(doc.entities().map(e => e.properties().layerName)).toEqual([REDLINE_BASE + 'A', 'A']);
    expect(Object.keys(doc.layers()).filter(n => n !== '0')).toEqual([REDLINE_BASE + 'A', 'A']);
  });
});
