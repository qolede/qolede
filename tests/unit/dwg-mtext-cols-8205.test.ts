// 【追加 0.8205】DWG の MTEXT の文字スタイルの幅係数・斜体と段組み (R2018 は図形の欄、R2013 までは拡張データ ACAD)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadMtext, DwgReader, DxfReader } from '../../src/cad-engine/index';
import { DwgKernel } from '../../src/cad-engine/dwg-kernel';

const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
/** 【変更 0.11823】拡張データの中身の読みは計算の部品 (dwg_eed_decode) に移した (0.11822 までは DwgHelpers.decodeEed) */
function decodeEed(b: Uint8Array, ver: number, out: { code: number; value: string }[]) {
  const K = new DwgKernel(b);
  K.k.dwg_eed_decode(0, b.length, ver);
  const n = K.R()[8];
  if (n > 0) out.push(...DwgKernel.eedItems(K.takeBytes(), 0, n));
}
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);

describe('0.8205 拡張データ (EED) の中身を読む', () => {
  test('R2007 からの文字 (UTF-16)・1070・1040・1005 を群コードにする', () => {
    const s = 'ACAD_MTEXT_COLUMN_INFO_BEGIN';
    const b: number[] = [0, s.length, 0];
    for (const ch of s) b.push(ch.charCodeAt(0), 0);
    b.push(70, 75, 0, 70, 1, 0);   // 1070 75, 1070 1
    const f = new DataView(new ArrayBuffer(8)); f.setFloat64(0, 12.5, true);
    b.push(40, ...new Uint8Array(f.buffer));
    b.push(5, 0, 0, 0, 0, 0, 0, 0x02, 0xF5);
    const out: { code: number; value: string }[] = [];
    decodeEed(new Uint8Array(b), 24, out);
    expect(out).toEqual([{ code: 1000, value: s }, { code: 1070, value: '75' }, { code: 1070, value: '1' }, { code: 1040, value: '12.5' }, { code: 1005, value: '2F5' }]);
  });
  test('R2004 までの文字は長さ RC・コードページ RS・バイト', () => {
    const out: { code: number; value: string }[] = [];
    decodeEed(new Uint8Array([0, 2, 0x1E, 0x03, 0x41, 0x42, 2, 0]), 18, out);
    expect(out).toEqual([{ code: 1000, value: 'AB' }, { code: 1002, value: '{' }]);
  });
  test('知らない種類が来たらそこで止める', () => {
    const out: { code: number; value: string }[] = [];
    decodeEed(new Uint8Array([70, 1, 0, 99, 1, 2, 3]), 24, out);
    expect(out).toEqual([{ code: 1070, value: '1' }]);
  });
});

describe('0.8205 AutoCAD の見本 (omd-test-drawings)', () => {
  const sig = async (f: string) => (await load(f)).entities().concat(...(Object.values((await load(f)).blocks()) as any[]).map(b => b.entities()))
    .filter(e => e instanceof CadMtext).map(e => { const m = e as CadMtext; return JSON.stringify([m.styleWf ?? 1, m.styleObl ?? 0, m.cols ? [m.cols.type, m.cols.count, m.cols.width, m.cols.gutter, m.cols.auto] : null, m.refW ?? 0, m.colH ?? 0]); }).sort();
  for (const b of ['stylew-2018', 'stylew-2004', 'mtcols2-2018', 'mtcols2-2013', 'mtcols2-2010', 't4-mtext-columns-2018', 't4-mtext-columns-2013']) {
    test.skipIf(!has(b + '.dwg', b + '.dxf'))(`${b}: 幅係数・斜体・段組みが DXF と同じ`, async () => {
      expect(await sig(b + '.dwg')).toEqual(await sig(b + '.dxf'));
    });
  }
});
