// 【追加 0.1114】DGN V8: 隠した要素 (0x0080)・レベルの表示の印・塗り (0x0041) と穴 (0x8000)・タグ (型 37) の値。
//   形式の決まりは cadkit (MIT OR Apache-2.0) の docs/dgn/FORMAT_NOTES.md で確かめた。見本は tests/fixtures/dgn-v8-make.mjs の部品で組む
import { describe, expect, test } from 'vitest';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { ParseWarn } from '../../src/cad-engine/common/model';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { buildDgnV8, gfx, levelObj, obj } from '../fixtures/dgn-v8-make.mjs';

const w32 = (b: Buffer, o: number, v: number) => b.writeUInt32LE(v >>> 0, o);
const wf = (b: Buffer, o: number, v: number) => b.writeDoubleLE(v, o);
const fillAttr = (color: number) => { const a = Buffer.alloc(12); a[0] = 5; a[1] = 0x10; a.writeUInt16LE(0x0041, 2); a.writeUInt16LE(8, 4); w32(a, 8, color); return a; };
// 属性 (塗り) 付きの図形。gfx は属性を付けないので obj で組む
const withAttr = (type: number, size: number, fill: (b: Buffer) => void, attr: Buffer, o: { level?: number; props?: number; role?: number } = {}) => {
  const e = obj(type, size, (b: Buffer) => { w32(b, 0x0c, o.level ?? 64); if (o.props != null) w32(b, 0x28, o.props); w32(b, 0x30, 0xffffffff); w32(b, 0x34, 0xffffffff); fill(b); }, attr);
  if (o.role) w32(e, 0, type | o.role);
  return e;
};
const square = (x: number, y: number, s: number) => (b: Buffer) => { w32(b, 0x68, 5); [x, y, x + s, y, x + s, y + s, x, y + s, x, y].forEach((v, i) => wf(b, 0x70 + i * 8, v)); };
const role = (e: Buffer, r: number) => { e.writeUInt32LE((e.readUInt32LE(0) & 0xffff | r) >>> 0, 0); return e; };
const COMP = 0x40000000, HEAD = 0x20000000;

function build() {
  const named = [levelObj(64, '壁', { flags: 0x00600000 }), levelObj(65, '下書き', { flags: 0x00400000 })];
  const sz = 0x70 + 80;
  const graphics = [
    gfx(3, 0x88, (b: Buffer) => { wf(b, 0x68, 0); wf(b, 0x70, 0); wf(b, 0x78, 100); wf(b, 0x80, 0); }),                            // 見える線
    gfx(3, 0x88, (b: Buffer) => { wf(b, 0x68, 0); wf(b, 0x70, 50); wf(b, 0x78, 100); wf(b, 0x80, 50); }, { props: 0x0080 }),      // 隠した線
    gfx(3, 0x88, (b: Buffer) => { wf(b, 0x68, 0); wf(b, 0x70, 90); wf(b, 0x78, 100); wf(b, 0x80, 90); }, { level: 65 }),          // 非表示のレベルの線
    withAttr(6, sz, square(200, 0, 40), fillAttr(5)),                                                                          // 塗った形 (色 5)
    // セル: 塗った形 + 穴の形 → 1 つのハッチに 2 つの輪
    role(gfx(2, 0xc0, () => {}), HEAD),
    withAttr(6, sz, square(300, 0, 40), fillAttr(0xffffffff), { role: COMP }),
    withAttr(6, sz, square(310, 10, 10), Buffer.alloc(0), { role: COMP, props: 0x8000 }),
    // 複合形 (型 14、部品 2 つ) の塗り
    withAttr(14, 0x70, (b: Buffer) => { w32(b, 0x68, 2); }, fillAttr(3)),
    role(gfx(4, 0x70 + 48, (b: Buffer) => { w32(b, 0x68, 3); [400, 0, 440, 0, 440, 40].forEach((v, i) => wf(b, 0x70 + i * 8, v)); }), COMP),
    role(gfx(3, 0x88, (b: Buffer) => { wf(b, 0x68, 440); wf(b, 0x70, 40); wf(b, 0x78, 400); wf(b, 0x80, 0); }), COMP),
    // 表示するタグ (2D、角度 0、揃え 7 = 中中、値は文字 "A-101")、隠したタグ
    gfx(37, 0x150, (b: Buffer) => {
      wf(b, 0xa0, 100); wf(b, 0xa8, 100); wf(b, 0xb8, 20); wf(b, 0xc0, 10);
      b.writeUInt16LE(1, 0xd0); b.writeUInt16LE(1, 0xd2);
      const m = 30 * 1000 / 6; wf(b, 0xf0, m); wf(b, 0xf8, m);
      w32(b, 0x130, 7); w32(b, 0x138, 6); Buffer.from('A-101\0').copy(b, 0x140);
    }),
    gfx(37, 0x150, (b: Buffer) => { b.writeUInt16LE(1, 0xd2); wf(b, 0xf8, 5000); w32(b, 0x138, 4); Buffer.from('xyz\0').copy(b, 0x140); }, { props: 0x0080 }),
    // 整数の値のタグ
    gfx(37, 0x148, (b: Buffer) => { wf(b, 0xa0, 0); wf(b, 0xa8, 0); b.writeUInt16LE(3, 0xd2); wf(b, 0xf8, 5000); w32(b, 0x130, 99); w32(b, 0x138, 4); b.writeInt32LE(-42, 0x140); }),
  ];
  const u = buildDgnV8(named, graphics) as Buffer;
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

describe('DGN V8 の印・塗り・タグ (0.1114)', () => {
  test('隠した要素は描かず、数を知らせる', async () => {
    ParseWarn.reset();
    const doc = await DgnReader.parse(build());
    const lines = doc.entities().filter((e: any) => e.constructor.name === 'CadLine');
    expect(lines.map((l: any) => l.start().y)).not.toContain(4);   // y = (50 - 原点 10) / 10
    expect(ParseWarn.samples.some(s => /隠した要素 2 件/.test(s))).toBe(true);   // 線と隠したタグ
  });
  test('非表示のレベルの画層は隠す (画層の一覧で戻せる)', async () => {
    ParseWarn.reset();
    const doc = await DgnReader.parse(build());
    expect(doc.layers()['壁'].visible).toBe(true);
    expect(doc.layers()['下書き'].visible).toBe(false);
    expect(doc.layers()['下書き'].plottable).toBe(true);
    expect(ParseWarn.samples.some(s => /非表示のレベル 1 個 \(下書き\)/.test(s))).toBe(true);
  });
  test('塗った形・セルの穴・複合形を塗る', async () => {
    const doc = await DgnReader.parse(build());
    const hatches: any[] = doc.entities().filter((e: any) => e.constructor.name === 'CadHatch');
    expect(hatches.length).toBe(3);
    const loops = hatches.map(h => h.boundaries().length);
    expect(loops).toEqual([1, 2, 1]);
    expect([hatches[0].properties().color.r, hatches[0].properties().color.g, hatches[0].properties().color.b]).toEqual([255, 0, 255]);   // 色 5
    expect(hatches[2].boundaries()[0].length).toBeGreaterThanOrEqual(4);
  });
  test('タグの値を文字で描く (揃え・整数)', async () => {
    const doc = await DgnReader.parse(build());
    const texts: any[] = doc.entities().filter((e: any) => e.constructor.name === 'CadText');
    expect(texts.map(t => t.text())).toEqual(['A-101', '-42']);
    const t = texts[0];
    expect([t.pos.x, t.pos.y]).toEqual([(100 + 20 - 10) / 10, (100 + 10 - 10) / 10]);
    expect(t.height()).toBeCloseTo(3);
    expect([t.ha, t.va]).toEqual([1, 2]);
    expect([texts[1].ha, texts[1].va]).toEqual([0, 0]);
  });
});
