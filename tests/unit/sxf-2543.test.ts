// 0.2543 SXF の SFC の寸法の矢印の向き。内外コード (1 外向き・2 内向き) は、もう一方の矢印の点 (測る範囲) から見て決める。
// 寸法線が測る範囲より長い (狭い所の寸法で外へ延ばした寸法線) とき、0.2542 までは寸法線の近い端から決めて逆向きに描いた (見本 D1GA003Z・D6AS002Z)
import { describe, expect, test } from 'vitest';
import { CadInsert, CadPolyline, DocumentPostProcessor, SfcReader } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const HEAD = "﻿ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-4T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
const sfc = (body: string): Promise<any> => SfcReader.parse(enc(HEAD + body + "\nENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
const SHEET = F(20, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(30, "layer_feature(\\'D-STR\\','1')");
const q = (v: number | string) => `'${v}'`;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const TAIL = ["'1'", "'1'", "\\'20\\'", q(110), q(51), q(3.5), q(7), q(0), q(0), q(0), q(2), q(1)];
// 寸法線 (x1,50)-(x2,50)、補助線は 100 と 120、矢印は 100 と 120 (9 = open arrow、倍率 0.2)
const LIN = (x1: number, x2: number, io: number) => F(10, 'linear_dim_feature(' + ["'1'", "'2'", "'1'", "'1'", q(x1), q(50), q(x2), q(50),
  "'1'", q(100), q(40), q(100), q(48), q(100), q(52), "'1'", q(120), q(40), q(120), q(48), q(120), q(52),
  "'9'", q(io), q(100), q(50), q(0.2), "'9'", q(io), q(120), q(50), q(0.2), ...TAIL].join(',') + ')');
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
// 矢印の羽根の x (先より右なら先は左向き)
const wingX = async (body: string, at: number) => {
  const a = flat(await sfc(body + SHEET)).find(e => e instanceof CadPolyline && e.properties().fixAt && r3(e.properties().fixAt.x) === at);
  return r3(a.verticesArr[0].point.x);
};
describe('直線寸法の矢印の向き', () => {
  test('寸法線が右へ延びていても、外向き (1) はもう一方の矢印から離れる向き', async () => {
    expect(await wingX(LIN(100, 300, 1), 120)).toBe(118.5);   // 120 の矢印の先は右
    expect(await wingX(LIN(100, 300, 1), 100)).toBe(101.5);   // 100 の矢印の先は左
  });
  test('内向き (2) はもう一方の矢印へ向く (寸法線が両側に延びていても)', async () => {
    expect(await wingX(LIN(100, 300, 2), 120)).toBe(121.5);   // 先は左 (100 の側)
    expect(await wingX(LIN(0, 300, 2), 100)).toBe(98.5);      // 先は右 (120 の側)
  });
  test('寸法線の向きが逆 (x1 > x2) でも同じ', async () => {
    expect(await wingX(LIN(300, 100, 1), 120)).toBe(118.5);
    expect(await wingX(LIN(300, 0, 2), 100)).toBe(98.5);
  });
});
describe('角度寸法の矢印の向き', () => {
  // 中心 (100,100)・半径 50、寸法線 0°〜180°、矢印は 30° と 60°
  const ANG = (io: number) => {
    const p = (d: number) => [q(100 + 50 * Math.cos(d * Math.PI / 180)), q(100 + 50 * Math.sin(d * Math.PI / 180))];
    return F(10, 'angular_dim_feature(' + ["'1'", "'2'", "'1'", "'1'", q(100), q(100), q(50), q(0), q(180),
      "'0'", q(0), q(0), q(0), q(0), q(0), q(0), "'0'", q(0), q(0), q(0), q(0), q(0), q(0),
      "'9'", q(io), ...p(30), q(0.2), "'9'", q(io), ...p(60), q(0.2), ...TAIL].join(',') + ')');
  };
  // 矢印の羽根の中ほどの角度 (度)
  const wingAng = async (io: number, at: number) => {
    const ax = r3(100 + 50 * Math.cos(at * Math.PI / 180));
    const a = flat(await sfc(ANG(io) + SHEET)).find(e => e instanceof CadPolyline && e.properties().fixAt && r3(e.properties().fixAt.x) === ax);
    const v = a.verticesArr.map((x: any) => x.point);
    return Math.atan2((v[0].y + v[2].y) / 2 - 100, (v[0].x + v[2].x) / 2 - 100) * 180 / Math.PI;
  };
  test('外向き (1): 30° の矢印の羽根は 30° より大きい側、60° の矢印は小さい側', async () => {
    expect(await wingAng(1, 30)).toBeGreaterThan(30);
    expect(await wingAng(1, 60)).toBeLessThan(60);
  });
  test('内向き (2): 逆', async () => {
    expect(await wingAng(2, 30)).toBeLessThan(30);
    expect(await wingAng(2, 60)).toBeGreaterThan(60);
  });
});
