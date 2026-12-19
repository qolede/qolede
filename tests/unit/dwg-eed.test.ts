// @vitest-environment happy-dom
// 【追加 0.600】DWG の拡張データ (EED) のあるブロック定義を捨てない。
// AC1018 の小さな実物を試験のために作るのは難しいので、読み手を台本に置き換えて parseBlocks の流れを試す。
// 外の見本 (samples/dgn の DWG) があれば、未定義の挿入が無いことも確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Dwg2004Parser, DwgReader } from '../../src/cad-engine/dwg';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { CadLine, EntityProperties, Point2D } from '../../src/cad-engine/model';

const h = (offset: bigint) => ({ code: 2, offset, counter: 0 });
/** どの読み方でも、台本の次の値を返す読み手 */
function scripted(values: unknown[]) {
  let i = 0;
  const next = () => { if (i >= values.length) throw new Error('台本が尽きた'); return values[i++]; };
  return {
    position: () => 0, positionSet: () => {}, skipped: 0,
    skip(n: number) { this.skipped += n; },
    readBS: next, readBL: next, readRL: next, readBit: next, readHandle: next, readText: next, read3BD: next, readUnsignedByte: next
  };
}
function blockHeader(name: string, eed: number, ent: bigint) {
  return scripted([
    49, 100, h(0n),                                  // 型・大きさ・自分のハンドル
    ...(eed ? [eed, h(9n)] : []), 0,                 // 拡張データ (大きさ・アプリのハンドル)・終わりの 0
    0, 1,                                            // 応答者の数・外部辞書なしの印
    name, 0, 0, 0, 0, 0, 0, 0, 0,                    // 名前と印
    1, [1, 2, 0], '', 0,                             // 図形の数・基点・説明・プレビューの終わり
    h(0n), h(0n), h(0n), h(ent)                      // 親・最初と最後 (読み飛ばす)・図形
  ]);
}

describe('拡張データのあるブロック', () => {
  test('skipEed は記録がいくつあっても終わりの 0 まで読み飛ばす', () => {
    const r = scripted([31, h(1n), 12, h(2n), 0, 777]);
    Dwg2004Parser.skipEed(r as any);
    expect(r.skipped).toBe((31 + 12) * 8);
    expect(r.readBS()).toBe(777);   // 次の値から読める
  });
  test('parseBlocks は拡張データのある定義も、ブロック表に拡張データがあっても読む', async () => {
    const p: any = Object.create(Dwg2004Parser.prototype);
    // 【変更 0.11801】表の見出しの読み (_objHead) は計算の部品に移したので、台本の読み手には凍結した TypeScript の _objHead を差す
    // (部品の _objHead は dwg-ent-body.test.ts で凍結したものと比べている)
    const { Dwg2004Parser: Ref } = await import('./ref/dwg-ts/dwg-2004');
    p._objHead = (Ref.prototype as any)._objHead;
    // 【変更 0.11814】表の管理のオブジェクトの読み (_openBlockControl) も部品に移したので、凍結した TypeScript を今の形 (nEnt と next) に包んで差す
    p._openBlockControl = function (this: any) {
      const { hr, nEnt } = (Ref.prototype as any)._openBlockControl.call(this);
      return { nEnt, next: () => DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl) };
    };
    p._readBlockHeader = (Ref.prototype as any)._readBlockHeader;   // 【変更 0.11816】ブロックの見出しの読みも部品に移した
    const readers = new Map<number, ReturnType<typeof scripted>>([
      [1, scripted([48, 50, h(0n), 5, h(9n), 0, 0, 1, 2, h(0n), h(10n), h(11n), h(0n), h(0n)])],   // 表 (拡張データつき)。項目 2 つ
      [10, blockHeader('_ArchTick', 31, 100n)],
      [11, blockHeader('PLAIN', 0, 101n)]
    ]);
    p.ver = 18;   // 【追加 0.1512】parseBlocks は BaseDwgParser に 1 つにし、版の番号で読み方を分ける (コンストラクターを通さないので版を入れる)
    p.parserName = 'Dwg2004Parser';
    p.blockCtrl = 1n;
    p.objectMap = new Map([[1n, 1], [10n, 10], [11n, 11]]);
    p.psBlockKeyByHandle = new Map();
    // 【変更 0.9851】オブジェクトを開く読み (createObjReader) は計算の部品に移したので、開いた結果 (型を読んだ後の読み手) を台本で渡す
    p.getObjectReaderAndType = (off: number) => {
      const reader = readers.get(off)!;
      return { reader, type: reader.readBS(), dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, stringReader: null, handleReader: null, start: 0, ds: 0 };
    };
    p.parseEntity = () => new CadLine(new Point2D(0, 0), new Point2D(1, 0), EntityProperties.defaults());
    const blocks = p.parseBlocks();
    expect(Object.keys(blocks).sort()).toEqual(['PLAIN', '_ArchTick']);
    expect(blocks._ArchTick.entities().length).toBe(1);
    expect(blocks._ArchTick.basePoint().x).toBe(1);
  });
});

describe('用紙の単位', () => {
  test('インチの用紙だけ 25.4、ほかは 1', async () => {
    const { CadRenderer } = await import('../../src/app/formats/cad/cad-renderer');
    const L = (paperUnits: number, size = true) => ({ paperUnits, hasPaperSize: () => size });
    expect(CadRenderer.paperMmPerUnit(L(0))).toBe(25.4);
    expect(CadRenderer.paperMmPerUnit(L(1))).toBe(1);
    expect(CadRenderer.paperMmPerUnit(L(0, false))).toBe(1);
    expect(CadRenderer.paperMmPerUnit(null)).toBe(1);
  });
});

const DIR = path.resolve(__dirname, '../../../samples/dgn');
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(n => /\.dwg$/i.test(n)) : [];
describe.skipIf(!files.length)('外の見本 (samples/dgn の DWG)', () => {
  for (const f of files) {
    test(f + ' に未定義の挿入が無い', async () => {
      const u = fs.readFileSync(path.join(DIR, f));
      const doc: any = await DwgReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer, f);
      const blocks = doc.blocks();
      const all = [...doc.entities(), ...doc.paperLayouts().flatMap((l: any) => l.entities()), ...Object.values(blocks).flatMap((b: any) => b.entities())];
      expect(all.filter((e: any) => e.constructor.name === 'CadInsert' && !blocks[e.blockName()]).map((e: any) => e.blockName())).toEqual([]);
    });
  }
});
