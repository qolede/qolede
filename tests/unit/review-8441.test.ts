// 【追加 0.8441】誤り・安定のレビュー 16 巡目の 4 回目の試験。
//   S1 後ろが欠けた (終端レコードの無い) ZIP を、頭からローカルヘッダーをたどって、中身が最後まである分だけ拾う (ZipReader.salvageEntries)。
//      データ記述子 (フラグのビット 3) のものは、記述子の印の後の大きさが中身の長さに合う所で区切る。listEntries は今までどおり断る
//   S2 Office の文書は、拾えた部品だけで圧縮しない ZIP に組み直す (office-core/common/cut-zip の repairCutZip)。0.8431 までは
//      「ZIP 書庫として読めませんでした (終端レコードがありません)」で、pptx は表示用ライブラリの英語の断りだった。画面は Chrome で確かめた
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { ZipReader } from '../../src/common/archive/zip';
import { zipStored } from '../../src/common/archive/write';
import { crc32 } from '../../src/common/archive/crc32';
import { repairCutZip } from '../../src/office-core/common/cut-zip';

const enc = new TextEncoder(), dec = new TextDecoder();
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
// データ記述子つき・Deflate の ZIP (Word・LibreOffice・Python の書き方)
function descriptorZip(files: { name: string; text: string }[]): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 255, (v >> 8) & 255);
  const u32 = (a: number[], v: number) => a.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  for (const f of files) {
    const off = parts.length, nm = enc.encode(f.name), raw = enc.encode(f.text), z = zlib.deflateRawSync(raw), crc = crc32(raw);
    u32(parts, 0x04034b50); u16(parts, 20); u16(parts, 0x808); u16(parts, 8); u16(parts, 0); u16(parts, 0x21); u32(parts, 0); u32(parts, 0); u32(parts, 0); u16(parts, nm.length); u16(parts, 0);
    parts.push(...nm, ...z);
    u32(parts, 0x08074b50); u32(parts, crc); u32(parts, z.length); u32(parts, raw.length);
    u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, 0x808); u16(central, 8); u16(central, 0); u16(central, 0x21);
    u32(central, crc); u32(central, z.length); u32(central, raw.length); u16(central, nm.length); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0); u32(central, 0); u32(central, off);
    central.push(...nm);
  }
  const cdOff = parts.length, end: number[] = [];
  u32(end, 0x06054b50); u16(end, 0); u16(end, 0); u16(end, files.length); u16(end, files.length); u32(end, central.length); u32(end, cdOff); u16(end, 0);
  return new Uint8Array([...parts, ...central, ...end]);
}

describe('0.8441 S1 後ろが欠けた ZIP を頭から拾う', () => {
  const files = [{ name: 'a.xml', text: '<a>' + 'あ'.repeat(300) + '</a>' }, { name: 'フォルダ/b.xml', text: '<b>' + 'x'.repeat(5000) + '</b>' }, { name: 'c.bin', text: 'c'.repeat(9000) }];
  it('大きさの記録がある ZIP: 最後まである 2 件を拾い、cut を付ける。listEntries は今までどおり断る', async () => {
    const z = zipStored(files.map(f => ({ name: f.name, data: enc.encode(f.text) })));
    const cut = z.slice(0, z.length - 5000);
    expect(() => ZipReader.listEntries(ab(cut))).toThrow(/終端レコード/);
    const got = ZipReader.salvageEntries(ab(cut));
    expect(got.map(e => e.name)).toEqual(['a.xml', 'フォルダ/b.xml']);
    expect(got.cut).toBe(true);
    expect(dec.decode(await ZipReader.extract(ab(cut), got[1]))).toBe(files[1].text);
  });
  it('データ記述子つき (Deflate) の ZIP も、記述子で区切って拾う', async () => {
    const z = descriptorZip(files);
    expect(ZipReader.listEntries(ab(z)).length).toBe(3);   // 作った ZIP が正しいこと
    for (const keep of [z.length - 200, Math.floor(z.length * 0.6)]) {
      const cut = z.slice(0, keep);
      const got = ZipReader.salvageEntries(ab(cut));
      expect(got.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < got.length; i++) {
        expect(got[i].name).toBe(files[i].name);
        expect(dec.decode(await ZipReader.extract(ab(cut), got[i]))).toBe(files[i].text);
      }
    }
  });
  it('終端レコードのある ZIP・ZIP でないもの・頭の 1 件も最後まで無いものは空', () => {
    expect(ZipReader.salvageEntries(ab(zipStored([{ name: 'a', data: enc.encode('a') }])))).toEqual([]);
    expect(ZipReader.salvageEntries(ab(enc.encode('ただの文字')))).toEqual([]);
    expect(ZipReader.salvageEntries(new ArrayBuffer(0))).toEqual([]);
    expect(ZipReader.salvageEntries(ab(descriptorZip(files).slice(0, 60)))).toEqual([]);
  });
});

describe('0.8441 S2 Office の後ろが欠けた ZIP を組み直す', () => {
  it('拾えた部品を書いてあった順のまま、正しい ZIP に入れ直す', async () => {
    const parts = [{ name: 'mimetype', text: 'application/vnd.oasis.opendocument.text' }, { name: 'content.xml', text: '<office:document-content/>' }, { name: 'Pictures/p.png', text: Buffer.from(Array.from({ length: 15000 }, (_, i) => (i * 7919 + (i >> 3) * 104729) % 251)).toString('base64') }];
    const z = descriptorZip(parts);
    const r = await repairCutZip(ab(z.slice(0, z.length - 3000)));
    expect(r).not.toBeNull();
    expect(r!.kept).toBe(2);
    const fixed = ab(r!.zip);
    const list = ZipReader.listEntries(fixed);
    expect(list.map(e => e.name)).toEqual(['mimetype', 'content.xml']);
    expect(dec.decode(await ZipReader.extract(fixed, list[1]))).toBe(parts[1].text);
  });
  it('欠けていない ZIP・ZIP でないものは null (そのまま開く)', async () => {
    expect(await repairCutZip(ab(descriptorZip([{ name: 'a', text: 'a' }])))).toBeNull();
    expect(await repairCutZip(ab(enc.encode('PK')))).toBeNull();
    expect(await repairCutZip(new ArrayBuffer(0))).toBeNull();
  });
});
