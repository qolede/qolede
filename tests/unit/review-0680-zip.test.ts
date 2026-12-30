// @vitest-environment happy-dom
// 【追加 0.704】0.680 のレビューの ZIP 展開上限・SXF の属性・ZIP の深いパス・ZIP 選択の競合と、0.701 のレビューの ZIP 目次の途中破損。
// 入力はレビューの台本 (reports/review-0680-import-zip-limits-check.cjs・review-0680-tree-deep-path.cjs・review-0680-zip-picker-race.cjs・
// review-0701-zip-central-truncation-check.cjs) と同じ形。展開の合計の上限は、台本と同じく小さくして試す (ここでは 64 バイト)
import { afterEach, describe, expect, test, vi } from 'vitest';
vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig<typeof import('../../src/common/limits')>()), ZIP_DELIVERY_BYTES: 64 }));
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { ZipReader } from '../../src/common/archive/zip';
import { ZIP_PATH_DEPTH } from '../../src/common/limits';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => Buffer.from(s, 'utf8');
/** 中央ディレクトリの k 件目 (0 から) の頭の位置 */
function centralAt(z: Buffer, k: number) {
  const eocd = z.length - 22, cdOff = z.readUInt32LE(eocd + 16);
  let p = cdOff;
  for (let i = 0; i < k; i++) p += 46 + z.readUInt16LE(p + 28) + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32);
  return p;
}
afterEach(() => { vi.restoreAllMocks(); });

describe('ZIP 目次の途中破損', () => {
  test('2 件目の識別子が壊れていたら、読めた 1 件と欠けた件数を知らせる', async () => {
    const z = buildZip([{ name: 'a.txt', data: B('AAAA'), method: 0 }, { name: 'b.txt', data: B('BBBB'), method: 0 }]);
    const ok = await ZipDelivery.read(new File([z], 'ok.zip'));
    expect([ok.files.length, ok.notes]).toEqual([2, []]);
    z[centralAt(z, 1)] ^= 0xff;
    const r = await ZipDelivery.read(new File([z], 'bad.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['bad/a.txt']);
    expect(r.notes).toEqual(['書庫の目次が途中で壊れているため、残り 1 件は開いていません']);
  });
});

describe('展開の合計の上限', () => {
  const two = () => buildZip([{ name: 'a.bin', data: Buffer.alloc(40, 1), method: 0 }, { name: 'b.bin', data: Buffer.alloc(40, 2), method: 8 }]);
  test('大きさの記録がある 2 件目は、展開の前に止める', async () => {
    const r = await ZipDelivery.read(new File([two()], 't.zip'));
    expect(r.files.length).toBe(1);
    expect(r.notes[0]).toContain('を超えるため、1 件は開いていません');   // 【変更 0.948】「残り」をやめた (飛ばして後ろを開く)
  });
  test('大きさの記録が 0 の 2 件目も、残りの量 (24 バイト) を超えたところで止める', async () => {
    const z = two();
    z.writeUInt32LE(0, centralAt(z, 1) + 24);   // 目次の展開後の大きさを 0 (分からない) にする
    const r = await ZipDelivery.read(new File([z], 't.zip'));
    expect(r.files.length).toBe(1);   // 0.701 までは 2 件・80 バイトを取り込んだ
    expect(r.notes[0]).toContain('を超えるため、1 件は開いていません');
  });
});

describe('ZIP の深いパス', () => {
  test('階層が上限を超えるパスは飛ばして知らせる。上限ちょうどは開く', async () => {
    const path = (n: number) => 'a/'.repeat(n - 1) + 'f.txt';
    const z = buildZip([{ name: path(ZIP_PATH_DEPTH), data: B('x'), method: 0 }, { name: path(ZIP_PATH_DEPTH + 1), data: B('y'), method: 0 }, { name: path(6000), data: B('z'), method: 0 }]);
    const r = await ZipDelivery.read(new File([z], 'deep.zip'));
    expect(r.files.length).toBe(1);
    expect(r.notes).toEqual(['フォルダの階層が ' + ZIP_PATH_DEPTH + ' を超える 2 件を飛ばしました']);
  });
});

describe('SXF の属性で書庫の全体を読まない', () => {
  test('目次と取り出す 1 件の範囲だけを読む', async () => {
    const p21 = B("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\n");
    const z = buildZip([{ name: 'drawing.p21', data: p21, method: 8 }, { name: 'unrelated.bin', data: Buffer.alloc(1 << 20, 7), method: 0 }]);
    const file = new File([z], 'a.p2z');
    const sizes: number[] = [];
    const real = Blob.prototype.arrayBuffer;
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) { sizes.push(this.size); return real.call(this); });
    const entries = await ZipReader.listEntriesOfBlob(file);
    const target = entries.find(e => e.name === 'drawing.p21');
    expect(target).toBeTruthy();
    if (!target) return;
    const raw = await ZipReader.extractOfBlob(file, target, 4096);
    expect(new TextDecoder().decode(raw)).toContain('SCADEC');
    expect(Math.max(...sizes)).toBeLessThan(80 * 1024);   // 書庫の全体は 1 MB 余り
  });
});
