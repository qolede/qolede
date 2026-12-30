// 【追加 0.1263】JWW の縦字。Jw_cad で「縦字」に印を付けて書いた見本 (作者の PC で作った 縦字の見本.jww) では、属性のフラグ (CData の
//   最後の WORD) が 0x20 で、書体名に「@」は付かなかった。始点・終点は横書きと同じ (角度の向きに文字列の長さ)。
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadText } from '../../src/cad-engine/common/model';
import { ascii, buf, dw, text, w } from './jww-make';

/** 属性のフラグを指定した CData の頭 */
const baseF = (flag: number) => [...dw(0), 1, ...w(2), ...w(0), ...w(0), ...w(0), ...w(flag)];
const read = (bytes: number[]) => (JwwRef as any).parseCDataMoji(new JwwBinaryReader(buf(bytes)), 600) as CadText;

describe('縦字 (属性のフラグの 0x20)', () => {
  test('垂直 (角度 -90°) の縦字は、始点から下へ積む縦書きにする (描画の角度は 0°、始点は列の上の左)', () => {
    // 見本の「縦字と垂直の見本AB３」と同じ形: 始点 (211.18, 148.32)、終点は 34.5 下、字 3 × 3、字間 0.5
    const t = read(text(ascii('ABCDEFG'), { base: baseF(0x20), x: 211.18, y: 148.32, ex: 211.18, ey: 148.32 - 11.5, sx: 3, sy: 3, rot: -90 }));
    expect(t.isVert).toBe(true);
    expect(t.rot).toBe(0);
    expect([t.ha, t.va]).toEqual([0, 3]);
    expect([t.pos.x, t.pos.y]).toEqual([211.18, 148.32]);
    expect(t.fitW).toBeCloseTo(11.5);
    expect(t.halfSp).toBe(true);
  });
  test('角度 0° の縦字は、右へ積む (描画の角度は 90°)', () => {
    const t = read(text(ascii('AB'), { base: baseF(0x20), x: 10, y: 20, ex: 13.5, ey: 20, sx: 3, sy: 3, rot: 0 }));
    expect(t.isVert).toBe(true);
    expect(t.rot).toBe(90);
  });
  test('横の大きさが違う縦字も、字送りは図面の長さのまま (横の伸びを掛けない)', () => {
    const t = read(text(ascii('AB'), { base: baseF(0x20), x: 0, y: 0, ex: 0, ey: -6, sx: 6, sy: 3, rot: -90 }));
    expect(t.wf).toBe(1);
    expect(t.fitW).toBeCloseTo(6);
  });
  test('均等割付 (末尾の「・」) の扱いは縦字では使わない', () => {
    const dot = [0x81, 0x45];   // 「・」(CP932)
    const t = read(text([...ascii('AB'), ...dot, ...dot], { base: baseF(0x20), x: 0, y: 0, ex: 0, ey: -10, rot: -90 }));
    expect(t.isVert).toBe(true);
    expect(t.ha).toBe(0);
  });
  test('書体名の頭の「@」も縦字として扱い、書体名からは外す', () => {
    const t = read(text(ascii('AB'), { base: baseF(0), font: '@MS Gothic', ex: 5, rot: -90 }));
    expect(t.isVert).toBe(true);
    expect(t.style).toBe('MS Gothic');
  });
  test('フラグの無い文字は今までどおり横書き', () => {
    const t = read(text(ascii('AB'), { base: baseF(0), ex: 5, rot: -90 }));
    expect(t.isVert).toBe(false);
    expect(t.rot).toBe(-90);
    expect([t.ha, t.va]).toEqual([0, 0]);
  });
});
