// JWW の文字の幅と字間 (0.616)。jwdatafmt.txt の文字データのとおりに作った列と、見本の @2Dxf.jww で確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { CadText } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';

const w = (v: number) => [v & 255, (v >> 8) & 255];
const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const base = () => [...dw(0), 0, ...w(2), ...w(0), ...w(0), ...w(0), ...w(0)];   // 15 バイト (Ver3.51 以降)
const str = (bytes: number[]) => [bytes.length, ...bytes];
// 始点、終点、文字種、横、縦、文字間隔、角度、フォント名、文字列 (文字列は Shift_JIS のバイト)
const moji = (end: number, sx: number, sy: number, sp: number, text: number[]) =>
  [...base(), ...d(0), ...d(0), ...d(end), ...d(0), ...dw(0), ...d(sx), ...d(sy), ...d(sp), ...d(0), ...str([0x4d, 0x53]), ...str(text)];
function read(bytes: number[]): CadText {
  const r = new JwwBinaryReader(new Uint8Array(bytes).buffer);
  const t = (JwwRef as any).parseCDataMoji(r, 700);
  expect(r.remaining()).toBe(0);
  return t;
}
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe('JWW 文字の幅と字間', () => {
  test('全角 2 文字 (横 3、字間 0.5): 長さ 6.5、字間 0.5', () => {
    const t = read(moji(6.5, 3, 3, 0.5, [0x88, 0x9f, 0x88, 0xa0]));   // 「亜唖」
    near(t.wf, 1); near(t.fitW, 6.5); near(t.fitSp, 0.5);
    expect(t.halfSp).toBe(true);
  });
  test('横と縦の比は幅の係数。長さと字間は係数で割る (描画で係数倍に縮める)', () => {
    const t = read(moji(9.5, 4.5, 6, 0.5, [0x41, 0x42, 0x43, 0x44]));   // ABCD: 半角 2.25 × 4 + 字間 0.25 × 3 = 9.75
    near(t.wf, 0.75); near(t.fitW, 9.5 / 0.75); near(t.fitSp, 0.5 / 0.75);
    near(t.height(), 6);
  });
  test('終点が始点と同じなら、送りの合計 (半角は幅も字間も半分) から長さを決める', () => {
    const t = read(moji(0, 3, 3, 0.5, [0x41, 0x88, 0x9f, 0x42]));   // A亜B: 1.5+0.25 + 3+0.5 + 1.5 = 6.75
    near(t.fitW, 6.75);
  });
  test('1 文字で字間が無ければ組まない', () => {
    const t = read(moji(3, 3, 3, 0, [0x88, 0x9f]));
    expect(t.fitW).toBeUndefined();
  });

  const sample = path.resolve(__dirname, '../../../電子成果品CADsample/@2Dxf.jww');
  test.skipIf(!fs.existsSync(sample))('見本 @2Dxf.jww: 半角の「ﾄｲﾚ」(横 3、字間 0.5) は長さ 5 (半角 1.5 × 3 + 字間 0.25 × 2)', async () => {
    const u8 = fs.readFileSync(sample);
    const doc: any = await JwwReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), '@2Dxf.jww');
    const all = doc.entities().concat(...doc.paperLayouts().map((l: any) => l.entitiesArr));
    const t = all.find((e: any) => e instanceof CadText && e.text() === 'ﾄｲﾚ');
    expect(t).toBeTruthy();
    expect(t.halfSp).toBe(true);
    near(t.fitW / t.fitSp, 5 / 0.5);   // 文字高の補正 (図面ごとの倍率) を受けても比は変わらない
  });
});
