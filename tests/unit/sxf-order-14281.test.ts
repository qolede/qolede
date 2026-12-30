// @vitest-environment happy-dom
// 【追加 0.14281】P21 の塗りのある図面は定義の順に描く (実装規約 2-1)
import { describe, expect, test } from 'vitest';
import { P21Reader } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const wrap = (mode: string, body: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 ${mode}'),'2;1');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`;

describe('SXF の塗り', () => {
  test('P21 の塗りのある図面は定義の順に描く。塗りが無ければ今までどおり', async () => {
    const pts = "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(10.,0.));\n#3=CARTESIAN_POINT('',(10.,10.));\n#4=POLYLINE('',(#1,#2,#3,#1));\n";
    const fill = "#5=FILL_AREA_STYLE_COLOUR('',#99);\n#6=FILL_AREA_STYLE('',(#5));\n#7=PRESENTATION_STYLE_ASSIGNMENT((#6));\n#8=ANNOTATION_FILL_AREA('',(#4));\n#9=(ANNOTATION_FILL_AREA_OCCURRENCE(#1)ANNOTATION_OCCURRENCE()STYLED_ITEM((#7),#8));\n";
    const a: any = await P21Reader.parse(enc(wrap('AP202_mode', pts + fill)), 'a.p21');
    expect(a._drawOrder).toBe(true);
    const b: any = await P21Reader.parse(enc(wrap('AP202_mode', pts)), 'b.p21');
    expect(b._drawOrder).toBeFalsy();
  });
});
