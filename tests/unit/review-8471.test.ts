// 【追加 0.8471】誤り・安定のレビュー 16 巡目の 7 回目の試験。
//   S1 中身の部品が壊れた (CRC が合わない・圧縮が壊れた) Office の ZIP は、壊れた部品を除いて組み直す (office-core/common/cut-zip の repairBrokenZip)。
//      画面 (formats/office/office-view) は、開けなかったときに 1 度だけ組み直して開き直し、除いた部品の名前を知らせる。0.8461 までは画像 1 つが
//      壊れただけの docx・pptx・xlsx も「ZIP 書庫の中身の大きさが記録と合いません」などで全体が開けなかった (Chrome で 10〜30 バイトを壊して確かめた)
import { describe, expect, it } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import { zipStored } from '../../src/common/archive/write';
import { brokenZipNote, repairBrokenZip } from '../../src/office-core/common/cut-zip';

const enc = new TextEncoder(), dec = new TextDecoder();
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
const parts = [{ name: '[Content_Types].xml', data: enc.encode('<Types/>') }, { name: 'word/media/image1.png', data: enc.encode('P'.repeat(3000)) }, { name: 'word/document.xml', data: enc.encode('<w:document>本文</w:document>') }];
// 2 番目の部品の中身の 1 バイトを壊す
function broken(): Uint8Array {
  const z = zipStored(parts), at = ZipReader.listEntries(ab(z))[1].lho + 30 + 'word/media/image1.png'.length + 100;
  z[at] ^= 0xff;
  return z;
}

describe('0.8471 S1 壊れた部品を除いて組み直す', () => {
  it('壊れた画像を除き、ほかの部品は書いてあった順のまま', async () => {
    const z = broken();
    await expect((async () => { for (const e of ZipReader.listEntries(ab(z))) await ZipReader.extract(ab(z), e); })()).rejects.toThrow();
    const r = await repairBrokenZip(ab(z));
    expect(r).not.toBeNull();
    expect(r!.dropped).toEqual(['word/media/image1.png']);
    expect(r!.kept).toBe(2);
    const fixed = ab(r!.zip), list = ZipReader.listEntries(fixed);
    expect(list.map(e => e.name)).toEqual(['[Content_Types].xml', 'word/document.xml']);
    expect(dec.decode(await ZipReader.extract(fixed, list[1]))).toContain('本文');
    expect(brokenZipNote(r!.dropped)).toMatch(/壊れている 1 個 \(word\/media\/image1\.png\)/);
  });
  it('部品が全部壊れていれば組み直さない (元の理由を出す)', async () => {
    const z = zipStored([{ name: 'a.xml', data: enc.encode('<a>' + 'y'.repeat(200) + '</a>') }]);
    z[ZipReader.listEntries(ab(z))[0].lho + 30 + 5 + 50] ^= 0xff;
    expect(await repairBrokenZip(ab(z))).toBeNull();
  });
  it('壊れていない ZIP・ZIP でないものは null', async () => {
    expect(await repairBrokenZip(ab(zipStored(parts)))).toBeNull();
    expect(await repairBrokenZip(ab(enc.encode('ただの文字')))).toBeNull();
  });
});
