// 【追加 0.439】全体のコードレビュー (reports/コードレビュー_全体_0418_Claude.md) で直した所の試験。
// 細工した小さな入力で、0.418 までの「固まる・大きく確保する・図面が消える」が起きないことを確かめる。
import { describe, expect, test } from 'vitest';
import { CadBlock, CadDocument, CadInsert, CadLine, DocumentPostProcessor, EntityProperties, Point2D, SxfZipReader } from '../../src/cad-engine/index';
import { Jtd, OfficeError, readCfb } from '../../src/office-core/index';

const props = () => EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const line = (x1: number, y1: number, x2: number, y2: number) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), props());
const ins = (name: string, x = 0, y = 0) => new CadInsert(name, new Point2D(x, y), 1, 1, 0, props());

describe('CAD', () => {
  test('C2 部分図の展開は図面全体で EXPAND_DOC_MAX まで (上の段の INSERT ごとに 0 に戻らない)', () => {
    // C に線 100 本、B に C を 100 個 → B の展開 1 回で 1 万件。上の段に B を並べる
    const C = new CadBlock('C', new Point2D(0, 0), Array.from({ length: 100 }, (_, i) => line(i, 0, i, 1)));
    const B = new CadBlock('B', new Point2D(0, 0), Array.from({ length: 100 }, (_, i) => ins('C', 0, i)));
    const blocks = { B, C };
    const save = DocumentPostProcessor.EXPAND_DOC_MAX;
    DocumentPostProcessor.EXPAND_DOC_MAX = 30000;
    try {
      const expand = DocumentPostProcessor.expandBudget();
      let total = 0;
      for (let k = 0; k < 10; k++) total += expand(ins('B', k * 1000, 0), B, blocks).length;
      // 1 回 1 万件。3 万件を超えた後は展開しない (超える前の最後の 1 回の分だけはみ出す)
      expect(total).toBe(40000);
      // 新しい予算 (別の図面) は 0 から
      expect(DocumentPostProcessor.expandBudget()(ins('B'), B, blocks).length).toBe(10000);
    } finally {
      DocumentPostProcessor.EXPAND_DOC_MAX = save;
    }
  });
  test('C3 座標に NaN のある図形は図面の範囲に入れない', () => {
    const doc = new CadDocument({}, {}, {}, [line(0, 0, 10, 5), line(NaN, 0, 3, 3)], [], {});
    const b = doc.effectiveBounds();
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, 0, 10, 5]);
  });
});

describe('Office・一太郎', () => {
  test('O1 閉じていないインライン (0x1D) が多い本文でも 2 乗に遅くならない', () => {
    const N = 160000;   // 0.418 は 33 秒かかった大きさ
    const u = new Uint8Array(N * 2);
    for (let i = 0; i < N / 2; i++) { u[i * 4 + 1] = 28; u[i * 4 + 3] = 29; }
    const t = performance.now();
    Jtd.parse(u);
    expect(performance.now() - t).toBeLessThan(5000);
  });
  test('O1 閉じのある読み飛ばしの区間は今までどおり読み飛ばす', () => {
    // 28, 29, "AB", 30, "CD" (並びは big-endian の 2 バイトずつ)。29 の前が 28 なので読み飛ばす区間
    const units = [31, 0x41, 28, 29, 0x42, 0x43, 30, 0x44];
    const u = new Uint8Array(units.length * 2);
    units.forEach((c, i) => { u[i * 2] = c >> 8; u[i * 2 + 1] = c & 255; });
    const toks = Jtd.parse(u);
    expect(toks.some((t: any) => t.kind === 'skipped' && t.text === 'BC')).toBe(true);
  });
  test('O2 OLE のセクタの大きさの指数が外れていれば、確保する前に断る', () => {
    for (const shift of [0, 1, 6, 17, 20, 30, 31]) {
      const b = new Uint8Array(1024);
      b.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
      const dv = new DataView(b.buffer);
      dv.setUint16(30, shift, true); dv.setUint16(32, 6, true); dv.setUint32(44, 2, true);
      expect(() => readCfb(b.buffer)).toThrow(OfficeError);
    }
  });
});

describe('ZIP', () => {
  test('O3 大きさが 0 と書かれた部品も、展開した量で上限を守る', async () => {
    // 0 を 3 MB 並べたものを Deflate で縮め、大きさ 0 の項目として渡す
    const plain = new Uint8Array(3 * 1024 * 1024);
    const cs = new CompressionStream('deflate-raw');
    const comp = new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(cs)).arrayBuffer());
    const head = new Uint8Array(30 + 1);
    const dv = new DataView(head.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(26, 1, true); head[30] = 0x61;
    const buf = new Uint8Array(head.length + comp.length);
    buf.set(head); buf.set(comp, head.length);
    const entry = { name: 'a', method: 8, cSize: comp.length, uSize: 0, lho: 0, encrypted: false };
    await expect(SxfZipReader.extract(buf.buffer, entry, 0, 1024 * 1024)).rejects.toMatchObject({ tooLarge: true });
    // 上限を渡さないときと、上限に収まるときは今までどおり全部を返す
    expect((await SxfZipReader.extract(buf.buffer, entry)).length).toBe(plain.length);
    expect((await SxfZipReader.extract(buf.buffer, entry, 0, plain.length)).length).toBe(plain.length);
  });
});
