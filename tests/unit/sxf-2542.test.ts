// 0.2542 SXF の P21 (AP202) の寸法と記号の誤りの試験 (国土交通省の見本 20 図面がある環境 QD_SXF_SAMPLES でだけ走る)。
// E4 角度・弧長の寸法線の円弧は .F. でも反時計回り、E5 寸法・引出線の部品は寸法のレイヤ・寸法線の太さ、E6 記号の色 (SYMBOL_COLOUR)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadArc, CadInsert, CadPoint, CadPolyline, CadText, DocumentPostProcessor, P21Reader, SfcReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_SXF_SAMPLES || '';
const has = DIR && fs.existsSync(path.join(DIR, 'D1SW002ZP21'));
const rd = (p: string) => { const u = fs.readFileSync(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
const p21 = async (n: string) => flat(await P21Reader.parse(rd(path.join(DIR, n + 'P21', n + '.P21')), n + '.P21'));
const sfc = async (n: string) => flat(await SfcReader.parse(rd(path.join(DIR, n + 'SFC', n + '.SFC')), n + '.SFC'));
const sweep = (a: any) => { let d = a.endAngle() - a.startAngle(); while (d <= 0) d += 360; while (d > 360) d -= 360; return d; };
const r1 = (v: number) => Math.round(v * 2) / 2;
// 文字と 3 点の折れ線 (矢印。SFC の向きの誤りは 0.2543) を除く図形を、形・レイヤ・色・線種・太さで数える
const sig = (es: any[]) => {
  const m = new Map<string, number>();
  for (const e of es) {
    if (e instanceof CadText) continue;
    const pr = e.properties();
    let k = `${e.constructor.name} ${pr.layerName} ${JSON.stringify(pr.color)} ${pr.lineTypeName}`;
    if (e instanceof CadPolyline) { const v = e.vertices().map((q: any) => q.point); if (v.length === 3) continue; k += ` ${v.length} ${r1(v[0].x)},${r1(v[0].y)} ${pr.lineWeightMm}`; }
    else if (e instanceof CadArc) k += ` ${r1(e.center().x)},${r1(e.center().y)} ${Math.round(sweep(e))} ${pr.lineWeightMm}`;
    else if (!(e instanceof CadPoint) && e.constructor.name !== "CadHatch") k += ` ${pr.lineWeightMm}`;   // 点・塗りの太さは描き方に効かない
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
};
describe.skipIf(!has)('見本の P21', () => {
  test('E4 角度・弧長の寸法線の円弧は SFC と同じ短い側', async () => {
    for (const n of ['D1SW002Z', 'D2VP001Z']) {
      const big = (es: any[]) => es.filter(e => e instanceof CadArc && /DIM/.test(e.properties().layerName) && sweep(e) > 180).length;
      expect(big(await p21(n))).toBe(big(await sfc(n)));
    }
  }, 120000);
  test('E5 寸法の補助線・矢印はレイヤ「0」に置かない', async () => {
    const es = await p21('D0LS004Z');
    expect(es.filter(e => !(e instanceof CadText) && e.properties().layerName === '0').length).toBe(0);
  }, 120000);
  test('E6 赤い点マーカは赤', async () => {
    const pts = (await p21('D1GA003Z')).filter(e => e instanceof CadPoint);
    expect(pts.filter(e => e.properties().color.r === 255 && e.properties().color.g === 0).length).toBe(4);
  }, 120000);
  test('20 図面で文字と矢印のほかの図形が SFC と同じ (形・レイヤ・色・線種・太さ)', async () => {
    const names = fs.readdirSync(DIR).filter(d => d.endsWith('SFC') && fs.existsSync(path.join(DIR, d.slice(0, -3) + 'P21'))).map(d => d.slice(0, -3));
    for (const n of names) {
      const a = sig(await sfc(n)), b = sig(await p21(n));
      const diff = [...new Set([...a.keys(), ...b.keys()])].filter(k => (a.get(k) || 0) !== (b.get(k) || 0));
      expect(diff.slice(0, 5), n).toEqual([]);
    }
  }, 600000);
});
