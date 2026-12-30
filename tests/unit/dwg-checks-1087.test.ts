// @vitest-environment happy-dom
// 【追加 0.1087】ezdwg 0.22 の CHANGELOG の失敗の型 3 つとの突き合わせ。
//   1. R2004 以降の BLOCK_HEADER の所有の数は、外部参照でも上書きでもないブロックだけが持つ (dwg-2004/2007/2010 の parseBlocks を直した)
//   2. R2007 以降の HATCH の模様の名前は文字列の流れから読む (0.580 から対応済み。readDwgHatch の T)
//   3. 原点から 1e8 を超える座標 (平面直角座標を mm で描いた図面、1.5e8 まで) を捨てない (もっともらしさの上限は持っていない)
// DWG の見本 (外部参照のある R2013 の図面) は QD_DWG_XREF_SAMPLE を渡したときだけ試す (見本はリポジトリに入れない)。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { CadEmpty } from '../../src/app/formats/cad/cad-empty';

const dxf = (lines: string[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];

describe('外部参照', () => {
  test('ParseWarn.xref は名前とファイル名 (フォルダーは除く) を、同じものは 1 つ、20 個まで控える', () => {
    ParseWarn.reset();
    ParseWarn.xref('PLAN', 'N:\\2017\\site\\PLAN-A.dwg');
    ParseWarn.xref('PLAN', 'N:\\2017\\site\\PLAN-A.dwg');
    ParseWarn.xref('BASE', '../base/BASE');
    ParseWarn.xref('X', '');
    expect(ParseWarn.snapshot().xrefs).toEqual(['PLAN (PLAN-A.dwg)', 'BASE', 'X']);
    for (let i = 0; i < 40; i++) ParseWarn.xref('B' + i, '');
    expect(ParseWarn.xrefs.length).toBe(20);
    ParseWarn.reset();
    expect(ParseWarn.xrefs).toEqual([]);
  });
  test('DXF の BLOCK の 70 が 4 (外部参照)・8 (上書き) なら控え、ふつうのブロックは控えない', async () => {
    const blk = (name: string, flag: number, file: string) => ['0', 'BLOCK', '8', '0', '2', name, '70', String(flag), '10', '0', '20', '0', '30', '0', '3', name, '1', file, '0', 'ENDBLK', '8', '0'];
    const lines = [...sec('BLOCKS', [...blk('XR1', 4, 'C:\\a\\XR1.dwg'), ...blk('XR2', 12, 'XR2.dwg'), ...blk('NORMAL', 0, '')]),
      ...sec('ENTITIES', ['0', 'INSERT', '8', '0', '2', 'XR1', '10', '0', '20', '0', '30', '0']), '0', 'EOF'];
    ParseWarn.reset();
    await DxfReader.parse(dxf(lines), 'x.dxf');
    expect(ParseWarn.xrefs).toEqual(['XR1 (XR1.dwg)', 'XR2 (XR2.dwg)']);
  });
  test('描けるものが無く外部参照があるときは、そのファイルを開くよう案内する', () => {
    const t = CadEmpty.text(1, 0, 0, ['XR1 (XR1.dwg)']);
    expect(t).toContain('外部参照 (XR1 (XR1.dwg))');
    expect(t).toContain('そのファイルを開いてください');
    expect(CadEmpty.text(1, 3, 0, ['A'])).toContain('3 件を読み飛ばしています');
    expect(CadEmpty.text(0, 0, 0)).toBe('この図面には図形が 1 つもありません (空の図面か、壊れている可能性があります)。');   // 外部参照が無ければ今までどおり
    expect(CadEmpty.text(0, 0, 5, ['A'])).toContain('3D のソリッド');   // 3D があればそちらを言う
  });
  const f = process.env.QD_DWG_XREF_SAMPLE || '';
  test.skipIf(!f || !fs.existsSync(f))('R2013 の DWG (外部参照 2 つ) で、外部参照のブロックの後ろがずれない', async () => {
    const b = fs.readFileSync(f);
    ParseWarn.reset();
    const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'x.dwg');
    expect(doc.entities().length).toBeGreaterThan(0);
    // ずれて読むとファイル名が化ける。正しく読めれば名前と同じファイル名 + .dwg
    expect(ParseWarn.xrefs.length).toBe(2);
    for (const x of ParseWarn.xrefs) expect(x).toMatch(/^(\S+) \(\1\.dwg\)$/);
  });
});

describe('原点から 1e8 を超える座標', () => {
  test('平面直角座標を mm で描いた図面 (1.5e8) の線・ハッチの境界をそのまま読む', async () => {
    const X = 150_123_456.5, Y = -120_987_654.25;
    const hatch = ['0', 'HATCH', '8', '0', '10', '0', '20', '0', '30', '0', '210', '0', '220', '0', '230', '1', '2', 'SOLID', '70', '1', '71', '0', '91', '1',
      '92', '2', '72', '0', '73', '1', '93', '3', '10', String(X), '20', String(Y), '10', String(X + 1000), '20', String(Y), '10', String(X), '20', String(Y + 1000), '97', '0',
      '75', '0', '76', '1', '98', '0'];
    const lines = [...sec('ENTITIES', ['0', 'LINE', '8', '0', '10', String(X), '20', String(Y), '30', '0', '11', String(X + 5000), '21', String(Y + 5000), '31', '0', ...hatch]), '0', 'EOF'];
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(dxf(lines), 'big.dxf');
    const es = doc.entities();
    const line = es.find((e: any) => e.constructor.name === 'CadLine');
    expect(line.start().x).toBe(X);
    expect(line.end().y).toBe(Y + 5000);
    const h = es.find((e: any) => e.constructor.name === 'CadHatch');
    expect(h).toBeTruthy();
    expect(ParseWarn.count).toBe(0);
  });
});
