// 【追加】Excel 5.0 / 95 (BIFF5) のシートの図形 (OBJ の記録)。ブックはここで組み立てる
import { describe, expect, it } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';

const rec = (type: number, data: number[]) => [type & 255, type >> 8, data.length & 255, data.length >> 8, ...data];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** OBJ の共通の 34 バイト。位置は B2 の左上から D4 の真ん中まで */
const obj = (type: number, rest: number[], { flags = 0x0600, macro = 0, name = '' } = {}) => rec(0x005D, [
  ...u32(1), ...u16(type), ...u16(1), ...u16(flags),
  ...u16(1), ...u16(0), ...u16(1), ...u16(0), ...u16(3), ...u16(512), ...u16(3), ...u16(128),
  ...u16(macro), 0, 0, ...u16(name.length), 0, 0, ...rest]);
const frame = [9, 10, 1, 0, 8, 0, 1, 0, 0, 0];   // 塗り (背景・模様の色 10、ベタ)、線 (色 8)、枠
const textPart = (s: string) => [...frame, ...u16(s.length), 0, 0, ...u16(0), ...u16(0), 0, 0, ...u16(0), ...u16(0), 0, 0, ...u16(0), 0, 0, ...u16(0), ...u16(0), ...u16(0)];

async function sheet(...objs: number[][]) {
  const head = [...rec(0x0809, [...u16(0x0500), ...u16(5), 0, 0, 0, 0]), ...rec(0x0042, u16(1252))];
  const pos = head.length + (4 + 6 + 1 + 1) + 4;
  const wb = new Uint8Array([...head, ...rec(0x0085, [...u32(pos), 0, 0, 1, 65]), ...rec(0x000A, []),
    ...rec(0x0809, [...u16(0x0500), ...u16(0x10), 0, 0, 0, 0]), ...objs.flat(), ...rec(0x000A, [])]);
  const cfb: Cfb = { has: (n) => n === 'Book', names: () => ['Book'], sub: () => [], at: () => null, stream: (n) => (n === 'Book' ? wb : null) };
  return readXls(cfb).sheets[0]!.load!();
}

describe('BIFF5 の図形', () => {
  it('四角・文字の箱・ボタン・線。図形だけのシートも表が広がる', async () => {
    const sh = await sheet(
      obj(2, frame),
      obj(6, [...textPart('Hello'), 4, ...ascii('Box1'), 0, ...ascii('Hello')], { name: 'Box1' }),
      obj(7, [...textPart('OK'), 0xAA, 0xBB, ...ascii('OK')], { macro: 2 }),
      obj(1, [8, 0, 1, 0, ...u16(1), 3, 0]));
    const [r, t, b, l] = sh.drawings;
    expect(r!.from).toMatchObject({ c: 1, r: 1, cFrac: 0, rFrac: 0 });
    expect(r!.to).toMatchObject({ c: 3, r: 3, cFrac: 0.5, rFrac: 0.5 });
    expect(r!.box!.border).toBe('1px solid #000000');
    expect(r!.box!.fill).toMatch(/^#/);
    expect(t!.text).toBe('Hello');
    expect([b!.text, b!.button]).toEqual(['OK', true]);
    expect(l!.diag).toMatchObject({ ends: [0, 1, 1, 0], arrow: 2 });
    expect(sh.rows.get(4)!.cells.has(4)).toBe(true);
  });
  it('描けない種類は名前の箱。隠したものとまとまりは出さない。短い記録は読み飛ばす', async () => {
    const sh = await sheet(obj(8, frame), obj(5, frame), obj(2, frame, { flags: 0x0100 }), obj(0, frame), rec(0x005D, [1, 0, 0, 0]));
    expect(sh.drawings.map((d) => d.text)).toEqual(['図', 'グラフ']);
  });
});
