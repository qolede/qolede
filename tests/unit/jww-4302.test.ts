// @vitest-environment happy-dom
// 【追加 0.4302】同じ位置に重なった違う文字を属性の欄で知らせる (soul の jww-reader の罠 6)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwwInfo } from '../../src/app/formats/cad/jww-info';
import { ascii, base, buf, header, newClass, text, w } from './jww-make';

describe('同じ位置に重なった違う文字', () => {
  const parse = (items: Array<{ s: string; x: number; y: number; rot?: number; layer?: number }>) => {
    const bytes: number[] = [...header(), ...w(items.length), ...newClass('CDataMoji')];
    items.forEach((it, i) => { if (i > 0) bytes.push(...w(0x8001)); bytes.push(...text(ascii(it.s), { x: it.x, y: it.y, rot: it.rot, base: base({ layer: it.layer ?? 0 }) })); });
    bytes.push(...w(0));
    return JwwReader.parse(buf(bytes), 'c.jww');
  };
  test('位置が同じで中身が違う文字を数える', async () => {
    const doc = await parse([{ s: 'G1', x: 10, y: 10 }, { s: 'G2', x: 10, y: 10 }, { s: 'G3', x: 50, y: 10 }]);
    expect(doc._jww?.overlaps).toEqual({ count: 1, samples: [['G1', 'G2']] });
    const html = JwwInfo.rows(doc);
    expect(html).toContain('重なった文字');
    expect(html).toContain('1 か所');
    expect(html).toContain('「G1」と「G2」');
  });
  test('違うレイヤの同じ位置は数えない (レイヤを切り替えて見せる図面)', async () => {
    const doc = await parse([{ s: 'A', x: 10, y: 10, layer: 1 }, { s: 'B', x: 10, y: 10, layer: 2 }]);
    expect(doc._jww?.overlaps).toBeUndefined();
  });
  test('中身まで同じ二重書き・位置や角度が違う文字は数えない', async () => {
    const doc = await parse([{ s: 'A', x: 10, y: 10 }, { s: 'A', x: 10, y: 10 }, { s: 'B', x: 10.01, y: 10 }, { s: 'C', x: 30, y: 30 }, { s: 'D', x: 30, y: 30, rot: 90 }]);
    expect(doc._jww?.overlaps).toBeUndefined();
    expect(JwwInfo.rows(doc)).not.toContain('重なった文字');
  });
});
