// .vsd の文字の飾り・箇条書き・タブ・影の読み取りの試験。中身は架空の最小の物 (圧縮しない流れ)。
import { describe, expect, test } from 'vitest';
import { readVsd } from '../../src/office-core/visio/vsd';
import { layoutPage } from '../../src/office-core/visio/model';

const u16 = (n: number) => [n & 0xFF, (n >> 8) & 0xFF];
const u32 = (n: number) => [...u16(n & 0xFFFF), ...u16(n >>> 16)];
const f64 = (v: number) => [...new Uint8Array(Float64Array.of(v).buffer)];
const num = (v: number) => [0, ...f64(v)];   // 単位 1 バイトと f64
const zeros = (n: number): number[] => new Array(n).fill(0);
const utf16 = (s: string) => [...s].flatMap(c => u16(c.charCodeAt(0)));
/* 版 11 のチャンク: 頭 19 バイト、中身、添え物 (一覧の 0x69〜0x6B は 12、ページの設定は 4) */
const chunk = (type: number, level: number, body: number[], id = 0) => [...u32(type), ...u32(id), ...u32(0), ...u32(body.length), ...u16(level), 0x50, ...body,
  ...zeros(type >= 0x69 && type <= 0x6B ? 12 : type === 0x92 ? 4 : 0)];

function file(chunks: number[]) {
  const out: number[] = zeros(0x40);
  out[0x1a] = 11;
  const add = (b: number[]) => { const at = out.length; out.push(...b); return [at, b.length]; };
  const ptr = (type: number, format: number, [at, n]: number[]) => [...u32(type), 0, 0, 0, 0, ...u32(at), ...u32(n), ...u16(format)];
  // 指しの一覧: u32 一覧の位置、u32 順の表の数、i32 指しの数、4 バイト、指し
  const pointers = (ps: number[][]) => [...u32(8), ...u32(0), ...u32(ps.length), ...u32(0), ...ps.flat()];
  const page = add(chunks);
  const pages = add(pointers([ptr(0x15, 0xd0, page)]));
  const root = add(pointers([ptr(0x27, 0x50, pages)]));
  out.splice(0x24, 18, ...ptr(0x14, 0x50, root));
  return new Uint8Array(out);
}

const head = [...zeros(10), ...u32(0), ...zeros(4), ...u32(0xFFFFFFFF), ...zeros(4), ...u32(0xFFFFFFFF), ...zeros(4), ...u32(0xFFFFFFFF), ...zeros(4), ...u32(0xFFFFFFFF), ...zeros(4), ...u32(0xFFFFFFFF)];
// 塗り: 色 2 つと模様の後に、影の色 (番号と RGBA)、背景の色、模様、種類、ずれ 2 つ
const fill = [0, 255, 0, 0, 0, 0, 0, 0, 255, 0, 1, 0, 10, 20, 30, 51, 0, 0, 0, 0, 0, 1, 1, ...num(0.25), ...num(-0.125)];
// 文字の枠: 余白 4 つ、縦の揃え、背景の番号、RGBA、1 バイト、既定のタブの間隔、12 バイト、文字の向き
const block = [...num(0), ...num(0), ...num(0), ...num(0), 1, 0, 0, 0, 0, 0, 0, ...f64(0.75), ...zeros(12), 1];
const chr = [...u32(2), ...u16(0), 0, 0, 0, 0, 0, 1 | 8, 2, 2, ...u16(8000), 0, 0, ...f64(0.2), 0x01 | 0x04 | 0x20];
const text2 = [0x60, 1, ...utf16('*')];
const para = [...u32(2), ...num(0), ...num(0), ...num(0), ...num(-1.2), ...num(0), ...num(0), 1, 1, ...zeros(123 - 60),
  ...u32(6 + text2.length), 2, 8, ...text2, ...u32(0)];
const tabs = [...u32(2), 2, 0, ...f64(1), 1, 0, 0, ...f64(2.5), 3, 0];

const page = [
  ...chunk(0x15, 0, [...zeros(8), ...u32(0xFFFFFFFF)]),
  ...chunk(0x46, 1, [0]),
  ...chunk(0x92, 2, [...num(8), ...num(11), ...num(0.1), ...num(-0.2), ...num(1), 0, ...f64(1)]),
  ...chunk(0x48, 1, head),
  ...chunk(0x86, 2, fill),
  ...chunk(0x87, 2, block),
  ...chunk(0x0e, 2, [...zeros(8), ...utf16('ab'), 0, 0]),
  ...chunk(0x69, 2, [0]),
  ...chunk(0x94, 3, chr),
  ...chunk(0x6a, 2, [0]),
  ...chunk(0x95, 3, para),
  ...chunk(0x6b, 2, [0]),
  ...chunk(0x96, 3, [...u32(0), 3, 0]),   // 個数と長さが合わない記録は読み飛ばす
  ...chunk(0x96, 3, tabs),
];

describe('.vsd の文字の飾り・箇条書き・タブ・影 (版 11)', () => {
  const p = () => readVsd(file(page)).doc.pages[0];
  test('文字の飾り', () => {
    const c = p().shapes[0].sections.get('Character:')!.rows.get('0')!.cells;
    expect(['Style', 'Case', 'Pos', 'FontScale', 'DblUnderline', 'Strikethru', 'DoubleStrikethrough'].map(k => c.get(k))).toEqual(['9', '2', '2', '0.8', '1', '1', '1']);
  });
  test('箇条書きとタブ', () => {
    const s = p().shapes[0];
    const q = s.sections.get('Paragraph:')!.rows.get('0')!.cells;
    expect([q.get('Bullet'), q.get('BulletStr')]).toEqual(['1', '*']);
    const t = s.sections.get('Tabs:')!.rows.get('0')!.cells;
    expect(['Position0', 'Alignment0', 'Position1', 'Alignment1'].map(k => t.get(k))).toEqual(['1', '1', '2.5', '3']);
  });
  test('文字の枠と影', () => {
    const pg = p(), c = pg.shapes[0].cells;
    expect([c.get('DefaultTabStop'), c.get('TextDirection')]).toEqual(['0.75', '1']);
    expect(['ShdwForegnd', 'ShdwForegndTrans', 'ShdwPattern', 'ShapeShdwType', 'ShapeShdwOffsetX', 'ShapeShdwOffsetY'].map(k => c.get(k)))
      .toEqual(['#0A141E', '0.2', '1', '1', '0.25', '-0.125']);
    expect([pg.cells.get('ShdwOffsetX'), pg.cells.get('ShdwOffsetY')]).toEqual(['0.1', '-0.2']);
  });
  test('途中で切れた中身でも落ちない', () => {
    const b = file(page);
    for (let n = 0x40; n < b.length; n += 5) {
      try { readVsd(b.slice(0, n)); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
});

describe('.vsd の一覧の順', () => {
  // 添え物: u32 飛ばす長さ、u32 順の表の長さ、順の表 (行の番号)
  const order = (ids: number[]) => [...u32(0), ...u32(ids.length * 4), ...ids.flatMap(u32)];
  const list = (type: number, level: number, ids: number[]) => [...u32(type), ...u32(0), ...u32(1), ...u32(order(ids).length), ...u16(level), 0x50, ...order(ids), ...zeros(12)];
  test('形の行は番号の順でなく順の表の順', () => {
    const pt = (id: number, t: number, x: number, y: number) => chunk(t, 3, [...num(x), ...num(y)], id);
    const chunks = [
      ...chunk(0x15, 0, [...zeros(8), ...u32(0xFFFFFFFF)]),
      ...chunk(0x48, 1, head),
      ...chunk(0x9b, 2, [...num(2), ...num(2), ...num(4), ...num(4), ...num(2), ...num(2), ...num(0), 0, 0]),
      // 順の表は長くても最後まで読む
      ...list(0x6c, 2, [1, 2, 3, 4, 6, 5]),
      ...pt(1, 0x8a, 0, 0), ...pt(2, 0x8b, 1, 0), ...pt(3, 0x8b, 1, 1), ...pt(4, 0x8b, 2, 1), ...pt(5, 0x8b, 4, 0), ...pt(6, 0x8b, 4, 4),
    ];
    const r = readVsd(file(chunks));
    expect(r.doc.pages[0].shapes[0].sections.get('Geometry:0')!.cells.get('_Order')).toBe('1,2,3,4,6,5');
    // 順の表を外すと描く形が変わる
    const draw = () => JSON.stringify(layoutPage(structuredClone(r.doc), structuredClone(r.doc.pages[0]), { maxItems: 100 }).items);
    const ordered = draw();
    r.doc.pages[0].shapes[0].sections.get('Geometry:0')!.cells.delete('_Order');
    expect(draw()).not.toBe(ordered);
  });
});

test('.vsd の矢じりの大きさと、文字の背景の色は記録の RGBA', () => {
  const line = [...num(0.01), 0, 0, 0, 0, 0, 1, ...num(0), 4, 2, 13, 0, 1];
  const bg = [...num(0), ...num(0), ...num(0), ...num(0), 1, 3, 255, 255, 255, 0, 0, ...f64(0.5), ...zeros(12), 0];
  const s = readVsd(file([...chunk(0x15, 0, [...zeros(8), ...u32(0xFFFFFFFF)]), ...chunk(0x48, 1, head), ...chunk(0x85, 2, line), ...chunk(0x87, 2, bg)])).doc.pages[0].shapes[0];
  expect(s.cells.get('EndArrowSize')).toBe('4');
  expect(s.cells.get('BeginArrowSize')).toBe('1');
  expect(s.cells.get('TextBkgnd')!.toUpperCase()).toBe('#FFFFFF');
});
