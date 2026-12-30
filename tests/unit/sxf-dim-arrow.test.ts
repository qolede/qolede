// 寸法線が文字の側へ延びて矢印が端に無いとき、もう一方が「矢印なし」(内外 0) でも書いてある点から向きを決める
import { test, expect } from 'vitest';
import { SfcReader, CadPolyline } from '../../src/cad-engine/index';

test('内向きの矢印は、相手の点の側を向く', async () => {
  const z = (n: number) => Array(n).fill("'0'").join(',');
  const dim = `linear_dim_feature('1','8','1','1','10','50','60','50','0',${z(6)},'0',${z(6)},'9','2','55','50','1','9','0','60','50','1','0',${z(11)})`;
  const src = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n"
    + ["drawing_sheet_feature(\\'s\\','9','1','140','100')", "layer_feature(\\'a\\','1')", dim].map((r, i) => `/*SXF\n#${i * 10 + 10} = ${r}\nSXF*/\n`).join('') + 'ENDSEC;\nEND-ISO-10303-21;\n';
  const doc = await SfcReader.parse(new TextEncoder().encode(src).buffer as ArrayBuffer);
  const arrow = doc.entities().find(e => e instanceof CadPolyline) as CadPolyline;
  const xs = arrow.verticesArr.map(v => v.point.x);
  expect(Math.max(...xs)).toBeCloseTo(55);   // 先は 55、羽根は左
  expect(Math.min(...xs)).toBeLessThan(55);
});
