// 【追加 0.9601】誤り・安定のレビュー 17 巡目の 2 回目。後ろが切れた SFC・P21・SFZ を「途中で切れている」と知らせる、
//   範囲の外を読んだときの英語の文を日本語に
import fs from 'node:fs';
import { crc32 } from 'node:zlib';
import { deflateRawSync } from 'node:zlib';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { SfcReader } from '../../src/cad-engine/sxf/sfc';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
import { SxfZipReader } from '../../src/cad-engine/sxf/zip';
import { sxfEndMissing } from '../../src/cad-engine/sxf/p21-text';
import { DwgReader } from '../../src/cad-engine/dwg/reader';
import { ZipReader } from '../../src/common/archive/zip';

const FIX = path.resolve(__dirname, '../fixtures');
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
const sfc = new Uint8Array(fs.readFileSync(path.join(FIX, 'min.sfc')));
const sfz = new Uint8Array(fs.readFileSync(path.join(FIX, 'min.sfz')));
// 線を 4,000 本足した SFC を Deflate で包んだ SFZ (圧縮の途中が壊れても、前の方は展開できる大きさ)
function bigSfz() {
  const t = Buffer.from(sfc).toString('latin1');
  let add = '';
  for (let i = 0; i < 4000; i++) add += `/*SXF\n#${1000 + i} = line_feature('1','1','1','1','${(i * 7919) % 400}.000000','${(i * 104729) % 280}.000000','${i % 397}.5','${i % 271}.25')\nSXF*/\n\n`;
  const at = t.lastIndexOf('ENDSEC;');
  const text = Buffer.from(t.slice(0, at) + add + t.slice(at), 'latin1');
  const comp = deflateRawSync(text, { level: 9 });
  const nm = Buffer.from('big.sfc');
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(crc32(text), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(text.length, 22); lh.writeUInt16LE(nm.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc32(text), 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(text.length, 24); cd.writeUInt16LE(nm.length, 28);
  const eo = Buffer.alloc(22);
  eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(1, 8); eo.writeUInt16LE(1, 10); eo.writeUInt32LE(46 + nm.length, 12); eo.writeUInt32LE(30 + nm.length + comp.length, 16);
  return { zip: new Uint8Array(Buffer.concat([lh, nm, comp, cd, nm, eo])), dataAt: 30 + nm.length, cSize: comp.length };
}

describe('0.9601 切れた SXF', () => {
  test('終わりの印の見分け', () => {
    expect(sxfEndMissing('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=A();\nENDSEC;\nEND-ISO-10303-21;\n')).toBe(false);
    expect(sxfEndMissing('ISO-10303-21;\nDATA;\n#1=A();\nENDSEC;\nend-iso-10303-21 ;')).toBe(false);
    expect(sxfEndMissing('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=A();\n')).toBe(true);
    expect(sxfEndMissing('ISO-10303-21;\nHEADER;\n')).toBe(false);   // DATA の無いものは別の知らせ
  });
  test('切れていない SFC は知らせなし、切れた SFC は読めた所までを出して知らせる', async () => {
    ParseWarn.reset();
    const whole = await SfcReader.parse(ab(sfc), 'a.sfc');
    expect(ParseWarn.truncated).toBe(false);
    const n = whole.entities().length + whole.paperLayouts().reduce((a: number, l: any) => a + l.entities().length, 0);
    expect(n).toBeGreaterThan(0);
    ParseWarn.reset();
    const end = Buffer.from(sfc).lastIndexOf('ENDSEC;');
    await SfcReader.parse(ab(sfc.subarray(0, end)), 'a.sfc');
    expect(ParseWarn.truncated).toBe(true);
    expect(ParseWarn.samples.join()).toContain('END-ISO-10303-21');
  });
  test('切れた P21 も知らせる', async () => {
    const p21 = 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'SCADEC level2 feature_mode\'),\'2;1\');\nENDSEC;\nDATA;\n';
    ParseWarn.reset();
    try { await P21Reader.parse(ab(new TextEncoder().encode(p21)), 'a.p21'); } catch { /* 図形が無い知らせでもよい */ }
    expect(ParseWarn.truncated).toBe(true);
  });
  test('後ろが欠けた SFZ は中の SFC を読めた所まで読み、知らせる', async () => {
    const [e] = ZipReader.listEntries(ab(sfz));
    const dataAt = e.lho + 30 + 'min.sfc'.length;
    ParseWarn.reset();
    await SxfZipReader.parse(ab(sfz.subarray(0, dataAt + Math.floor(e.cSize * 0.8))), 'a.sfz');
    expect(ParseWarn.truncated).toBe(true);
    expect(ParseWarn.samples.join()).toContain('後ろが欠けています');
  });
  test('中の圧縮が壊れた SFZ も展開できた所まで読み、知らせる', async () => {
    const { zip, dataAt, cSize } = bigSfz();
    const bad = zip.slice();
    bad.fill(0xff, dataAt + Math.floor(cSize * 0.7), dataAt + Math.floor(cSize * 0.7) + 40);
    ParseWarn.reset();
    const doc = await SxfZipReader.parse(ab(bad), 'a.sfz');
    expect(doc.paperLayouts().reduce((a: number, l: any) => a + l.entities().length, 0) + doc.entities().length).toBeGreaterThan(1000);
    expect(ParseWarn.truncated).toBe(true);
    expect(ParseWarn.samples.join()).toContain('圧縮が壊れています');
  });
  test('壊れていない SFZ は今までどおり知らせなし', async () => {
    ParseWarn.reset();
    await SxfZipReader.parse(ab(sfz), 'a.sfz');
    expect(ParseWarn.truncated).toBe(false);
    expect(ParseWarn.samples).toEqual([]);
  });
});

describe('0.9601 範囲の外を読んだときの文', () => {
  test('ParseWarn.skip は DataView の RangeError を日本語で控える', () => {
    ParseWarn.reset();
    try { new DataView(new ArrayBuffer(4)).getUint32(8); } catch (e) { ParseWarn.skip('JWW', e); }
    expect(ParseWarn.samples[0]).toBe('JWW: ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)');
    ParseWarn.skip('X', new RangeError('ほかの範囲の誤り'));
    expect(ParseWarn.samples[1]).toBe('X: ほかの範囲の誤り');
  });
  test('DWG の範囲の外は日本語の文で、元の例外は cause に', () => {
    const re = new RangeError('Offset is outside the bounds of the DataView');
    const fe = DwgReader.asFormatError(re) as Error;
    expect(fe.message).not.toMatch(/Offset/);
    expect(fe.cause).toBe(re);
  });
});
