// 【追加 0.8481】誤り・安定のレビュー 16 巡目の 8 回目の試験 (見本の CAD 44 個を 20〜40 バイトずつ壊して Chrome で開いた結果から)。
//   S1 DWG のモデル空間への道 (ブロックの記録・図形の鎖) が壊れて図形が 1 つも読めなかったとき、オブジェクトの表から「モデル空間の図形」の
//      印 (entmode = 2) の付いた描ける図形を拾う (BaseDwgParser._salvageModelSpace)。0.8471 までは図形が残っていても「表示できる図形がありません」
//   S2 DXF の知らない名前の節 (壊れて ENT{TIES になったものなど) を黙って捨てず、読んでいないと知らせる
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { DxfReader } from '../../src/cad-engine/dxf';
import { DwgReader } from '../../src/cad-engine/index';
import { CadLine, ParseWarn, Point2D, EntityProperties } from '../../src/cad-engine/common/model';

describe('0.8481 S1 DWG のモデル空間の図形を表から拾う', () => {
  // 読み手の部品を差し替えた偽の読み手: 1・2 は線 (モデル空間)、3 はブロックの中、4 は線でない物、5 は読めない
  const fake = (modes: Record<string, number>) => {
    const line = () => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.of('0', 'CONTINUOUS', '#000000', 'CONTINUOUS', 0.25));
    return Object.assign(Object.create(BaseDwgParser.prototype), {
      parserName: 'Fake', objectsData: new Uint8Array(100),
      objectMap: new Map<bigint, number>([[1n, 10], [2n, 20], [3n, 30], [4n, 40], [5n, 50], [6n, 999]]),
      getObjectReaderAndType(off: number) { if (off === 50) throw new Error('壊れた記録'); return { type: off === 40 ? 42 : 19 }; },
      _openEntity(off: number) { return { mode: modes[off] ?? 2 }; },
      parseEntity(_h: bigint) { return line(); },
    });
  };
  it('印が 2 の描ける図形だけを拾い、知らせる', () => {
    ParseWarn.reset();
    const p = fake({ 10: 2, 20: 2, 30: 0, 40: 2 });
    const ents = p._salvageModelSpace();
    expect(ents.length).toBe(2);
    expect(ParseWarn.samples.join()).toMatch(/オブジェクトの表から図形を 2 個拾って/);
  });
  it('モデル空間の図形が無ければ何も拾わず、知らせもしない', () => {
    ParseWarn.reset();
    expect(fake({ 10: 0, 20: 1, 30: 0, 40: 0 })._salvageModelSpace()).toEqual([]);
    expect(ParseWarn.count).toBe(0);
  });
  // 手元の壊した見本があれば (QD_DWG_BROKEN = 見本の置き場、モデル空間への道が切れた DWG)、図形を拾えること
  const dir = process.env.QD_DWG_BROKEN;
  const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.dwg$/i.test(f)) : [];
  it.skipIf(!files.length)('壊した見本の DWG で図形を拾う', async () => {
    for (const f of files) {
      const b = fs.readFileSync(dir + '/' + f);
      ParseWarn.reset();
      const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), f);
      expect(doc.entities().length, f).toBeGreaterThan(0);
    }
  }, 120000);
});

describe('0.8481 S2 DXF の知らない名前の節', () => {
  const dxf = (name: string) => ['0', 'SECTION', '2', name, '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  it('壊れた名前の節は読まず、そう知らせる', async () => {
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(new TextEncoder().encode(dxf('ENT{TIES')).buffer as ArrayBuffer, 'a.dxf');
    expect(doc.entities().length).toBe(0);
    expect(ParseWarn.samples.join()).toMatch(/知らない名前の節 "ENT\{TIES"/);
  });
  it('正しい名前の節は前と同じ (知らせなし)', async () => {
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(new TextEncoder().encode(dxf('ENTITIES')).buffer as ArrayBuffer, 'a.dxf');
    expect(doc.entities().length).toBe(1);
    expect(ParseWarn.count).toBe(0);
  });
});
