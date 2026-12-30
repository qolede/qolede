// 【追加 0.12001】古い一太郎 (Ver.5・6) に貼った花子の図の試験。見本は使わず、taro_fig.rs に書いた決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';
import { Jtd } from '../../src/office-core/jtd/entry';

const u16 = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const asc = (s: string) => [...s].map(c => c.charCodeAt(0));
const END = [0xFE, 0x41];

/** 控えの命令 1 つ */
const op = (type: number, body: number[]) => [...u32((8 + body.length) / 2), ...u16(type, 9), ...body];
/** 図の控え (幅・高さは 1/40 mm) */
const snap = (w: number, h: number, ops: number[][]) => [...u16(4, w, h, 0, 1, 0, 0, 0, 0, 0x150, ops.length, 0x1000, 0, 0, 0, 0), ...ops.flat()];
/** 図の枠: [行, 図の番号, 0 左・1 右・2 中央, 高さ, 幅] */
type Frame = [number, number, number, number, number];

/** 文書。lines は行ごとの本文 (行の終わりの印を含む)。soft の行は段落の途中 */
function doc(ver: 2 | 3, lines: number[][], frames: Frame[], snaps: number[][], soft: number[] = [], kind = 1): Uint8Array {
  const unit = 0x200, dir = 0x600, base = 0x800, six = ver === 3;
  const rec = (tag: number, c: number[]) => [...u16(tag, c.length + 4), ...c];
  const long = (c: number[]) => [...u32(c.length + 4), ...c];
  const table = [...u16(lines.length), ...lines.flatMap((l, i) => soft.includes(i) ? u16(l.length | 0x8000, 0) : [...u16(l.length, 1), ...new Array(18).fill(0)])];
  const secs: [number, number[]][] = [
    [2, long(lines.flat())],
    [0, long([...rec(0x3061, u16(0, 0, 11880, 8400, 1000, 1000, 1080, 1280)), ...rec(0x3062, u16(0, 72, 88, 34, 88, 22, 87, 30, 317, 0, 142))])],
    [14, long(table)],
    [21, long(frames.flatMap(([line, fig, side, h, w], i) => u16(line, i, kind, fig, side, h, w, 0, 42, 2, 32, 64, 30)))]
  ];
  const next: number[] = [], data: number[] = [], heads: number[] = [];
  const end = six ? 0xFFFFFFFF : 0xFFFF;
  const add = (c: number[]) => {
    const n = Math.max(1, Math.ceil(c.length / unit)), at = next.length + 1;
    for (let i = 0; i < n; i++) next.push(i + 1 < n ? at + i + 1 : end);
    data.push(...c, ...new Array(n * unit - c.length).fill(0));
    return at;
  };
  for (const [, c] of secs) heads.push(add(c));
  for (const s of snaps) add(s);
  const b = new Uint8Array(base + data.length), num = (v: number) => six ? u32(v) : u16(v);
  const put = (at: number, x: number[]) => b.set(x, at);
  put(0, asc('DOC')); put(0x12, u16(ver)); put(0xe2, u16(dir, 8, base, unit));
  put(0x100, [1, next.length, 0].flatMap(num)); put(0x100 + (six ? 0x20 : 0x10), next.flatMap(num));
  secs.forEach(([k, c], i) => { put(dir + i * 64, [...u16(1, k), ...u32(0), ...u32(heads[i])]); put(dir + i * 64 + (six ? 0x10 : 0x0c), u32(c.length)); });
  b.fill(255, dir + secs.length * 64, dir + secs.length * 64 + 64);
  put(base, data);
  return b;
}
const line = (x: number, y: number, x1: number, y1: number) => op(0x1D, u16(x, y, x1, y1));
const chars = (...c: [number, number, number][]) => op(0x70, [...u16(c.length), ...c.flatMap(([x, y, k]) => [...u16(x, y), ...u32(k)])]);
const svgOf = (ops: number[][]) => readOldTaro(doc(2, [END], [[0, 0, 0, 100, 100]], [snap(400, 200, ops)])).model.vectors[0].svg;
const A = (s: string) => [...asc(s), ...END];

describe('古い一太郎に貼った花子の図', () => {
  for (const ver of [2, 3] as const) test('Ver.' + (ver + 3) + ': 図を、枠の表の行に、左右・中央と大きさを決めて置く', () => {
    const snaps = [snap(400, 200, [line(0, 0, 9, 9)]), snap(800, 200, [line(1, 1, 8, 8)]), snap(100, 100, [line(2, 2, 7, 7)])];
    const m = readOldTaro(doc(ver, [A('one'), asc('two '), A('three'), A('four')], [[3, 1, 1, 440, 880], [1, 0, 2, 220, 400]], snaps, [1])).model;
    const runs = (m.formatted.blocks as unknown as { runs: { text: string; anchor?: number }[] }[]).map(p => p.runs.map(r => r.anchor === undefined ? r.text : '<' + r.anchor + '>').join(''));
    expect(runs).toEqual(['one', '<0>two three', '<1>four']);
    expect(m.anchors).toHaveLength(2);
    expect(m.vectors.map(v => v.geometry && [v.geometry.x, v.geometry.y, v.geometry.width, v.geometry.height, v.geometry.anchorByte])).toEqual([
      [(210 - 25 - 25 - 10) * 50, 0, 1000, 550, 0], [0, 0, 2200, 1100, 1], undefined   // 3 つ目は置き場所の表に無いので、本文の後ろへ
    ]);
    expect(m.vectors.map(v => v.svg.match(/M\d+ \d+L/)?.[0])).toEqual(['M0 0L', 'M1 1L', 'M2 2L']);
    expect([m.formatted.rightFrames, m.formatted.wrapFrames]).toEqual([[1], [1]]);
    expect(m.stats.chars).toBe(15);   // 図の目印は文字に数えない
  });
  test('図でない枠と、無い図を指す枠は使わない', () => {
    const s = [snap(400, 200, [line(0, 0, 9, 9)])];
    for (const m of [readOldTaro(doc(2, [A('a')], [[0, 0, 0, 9, 9]], s, [], 3)).model, readOldTaro(doc(2, [A('a')], [[0, 5, 0, 9, 9], [7, 0, 0, 9, 9]], s)).model]) {
      expect(m.anchors).toEqual([]);
      expect(m.vectors.map(v => v.geometry)).toEqual([undefined]);
    }
  });
  test('線・折れ線・多角形・長方形・円弧・黒丸', () => {
    const s = svgOf([
      op(0x13, [...u16(7), 255, 255, 255, 0]), op(0x19, u16(16)), op(0x17, u16(0, 40)), line(0, 1, 2, 3),
      op(0x13, [...u16(2), 255, 0, 0, 0]), op(0x17, u16(1, 40)), op(0x1E, u16(2, 0, 0, 5, 0, 5, 5)),
      op(0x13, [...u16(4), 4, 0, 0, 0]), op(0x17, u16(0, 40)), op(0x22, u16(50, 60, 10, 20, 0, 0x5A00, 0, 0)), op(0x22, u16(0, 0, 10, 10, 0, 90 * 64, 0, 0)),
      op(0x15, u16(8)), op(0x16, u16(16)), op(0x5E, u16(1, 3, 0, 0, 9, 0, 9, 9)), op(0x16, u16(24)), op(0x5E, u16(2, 3, 3, 0, 0, 9, 0, 9, 9, 1, 1, 2, 1, 2, 2)),
      op(0x15, u16(32)), op(0x1F, u16(9, 8, 1, 2, 1)), op(0x71, u16(3, 4, 0, 19))
    ]);
    expect(s).toContain('<path d="M0 1L2 3" stroke="#000000" stroke-width="16"');   // 白 (7) は描く色なので黒
    expect(s).toMatch(/M0 0L5 0L5 5" stroke="#ff0000"[^>]*stroke-dasharray="72 36"/);
    expect(s).toContain('<ellipse cx="50" cy="60" rx="10" ry="20" stroke="#00ff00"');
    expect(s).toMatch(/M10(\.0)? 0(\.0)?A10 10 0 0 1 0(\.0)? 10(\.0)?"/);
    expect(s).toContain('M0 0L9 0L9 9Z" fill="#00ff00"');
    expect(s).toContain('M0 0L9 0L9 9ZM1 1L2 1L2 2Z" fill="url(#a)"');
    expect(s).toContain('M1 2H9V8H1Z" fill="#ffffff"');
    expect(s).toContain('<circle cx="3" cy="4" r="19"');
  });
  test('ビットの並びの線種', () => {
    // 20 ビット: 16 ビットの語と、残りの 4 ビット (下のバイトの上側)
    expect(svgOf([op(0x17, u16(0xFFFF, 40, 20, 0xFF5F, 0xF0)), line(0, 0, 1, 1)])).toContain('stroke-dasharray="96 12 12 12 108 0"');
  });
  test('文字: 1 字ずつの位置・大きさ・縦組み・外字・記号', () => {
    const v = readOldTaro(doc(2, [END], [], [snap(400, 200, [op(0x37, u16(141)), chars([10, 20, 0x41], [30, 20, 0x93FA], [50, 20, 0xEB9F], [70, 20, 0x26]), op(0x3C, u16(3)), chars([5, 6, 0x815B])])])).model.vectors[0];
    expect(v.svg).toContain('<text x="10 30 50 70" y="20 20 20 20" font-size="141"');
    expect(v.svg).toContain('>A日〓&amp;</text>');
    expect(v.svg).toMatch(/'vert'">ー</);
    expect(v.texts).toEqual(['A日〓& ー']);
    expect(new DOMParserLike(v.svg).ok).toBe(true);
  });
  test('画像 (24 ビット、上の行から) は BMP にする', () => {
    const a = new Array(112).fill(0), put = (k: number, v: number) => { [a[k], a[k + 1]] = u16(v); };
    put(6, 300); put(8, 150); put(68, 1); put(70, 2); put(72, 4); put(74, 24);
    const s = svgOf([op(0x5C, [...a, 1, 2, 3, 0, 4, 5, 6, 0])]);
    expect(s).toContain('<image x="0" y="0" width="300" height="150"');
    const bmp = Buffer.from(s.match(/base64,([^"]+)/)![1], 'base64');
    expect([bmp.readUInt32LE(18), bmp.readUInt32LE(22), [...bmp.subarray(54)]]).toEqual([1, 2, [4, 5, 6, 0, 1, 2, 3, 0]]);
  });
  test('壊れた図でも止まらない', () => {
    const full = doc(3, [A('one'), A('two')], [[1, 0, 1, 100, 200]], [snap(400, 200, [line(0, 0, 9, 9), chars([1, 1, 0x41]), op(0x5E, u16(1, 3, 0, 0, 9, 0, 9, 9)), op(0x17, u16(0xFFFF)), op(0x5C, u16(1, 2, 3))])]);
    let seed = 12001;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed % n; };
    for (let k = 0; k < 600; k++) {
      const b = full.slice();
      for (let i = 0; i < 4; i++) b[0x100 + rnd(b.length - 0x100)] = rnd(256);
      try { readOldTaro(b, 'x.jbw'); } catch (e) { expect((e as Error).message).toMatch(/^古い一太郎の文書として読めませんでした/); }
    }
  });
});
/** 開いた印と閉じた印が合うか (XML として読めないと、図がまるごと出ない) */
class DOMParserLike {
  ok: boolean;
  constructor(s: string) {
    const open: string[] = [];
    this.ok = !/&(?!amp;|lt;|gt;)/.test(s);
    for (const [, close, name, self] of s.matchAll(/<(\/?)([a-z]+)[^>]*?(\/?)>/g)) { if (close) this.ok &&= open.pop() === name; else if (!self) open.push(name); }
    this.ok &&= open.length === 0;
  }
}

describe('0.12171 今の一太郎・花子に貼った図の、古い控え (JSSnapShot)', () => {
  const old = (body: number[], head = 0x504, name = 'JSSnapShot') => new Uint8Array([...asc(name), ...new Array(head - name.length).fill(0), ...body]);
  const flat = (n: number) => op(0x67, [...u16(1, 3, n), ...u32(7), ...u16(...Array.from({ length: n * 2 }, (_, i) => i))]);
  test('見出しの後ろの命令の並びを、古い一太郎の図の控えと同じに描く', () => {
    const v = Jtd.parseEmbeddedPress(old(snap(400, 200, [op(0x37, u16(99)), op(0x3E, u16(24, 100, 0x36)), op(0x3E, u16(70, 100, 0x3C)), op(0x3E, u16(120, 100, 0x82A0)), line(1, 2, 3, 4), flat(7), op(0x5A, u16(1, 2, 3, 4, 5, 6, 0))])))!;
    expect([v.format, Math.round(v.width * 25.4 / 96), Math.round(v.height * 25.4 / 96), v.texts]).toEqual(['snapshot', 10, 5, ['6<あ']]);
    expect(v.svg).toContain('<text x="24" y="100" font-size="99" fill="#000000" text-anchor="middle" dominant-baseline="central">6</text>');
    expect(v.svg).toContain('&lt;</text>');
    expect(v.svg).toContain('d="M1 2L3 4"');
    expect(v.svg).toContain('d="M0 1C2 3 4 5 6 7C8 9 10 11 12 13Z" fill="#000000"');
    expect(v.svg).toContain('d="M1 2Q3 4 5 6"');
  });
  test('続きの線・塗りつぶしの多角形・塗りの模様', () => {
    const s = Jtd.parseEmbeddedPress(old(snap(400, 200, [op(0x58, u16(1, 2)), op(0x59, u16(3, 4)), op(0x59, u16(5, 6)), op(0x16, u16(29)), op(0x20, u16(3, 0, 0, 9, 0, 0, 9, 0))])))!.svg;
    expect(s).toContain('d="M1 2L3 4"');
    expect(s).toContain('d="M3 4L5 6"');
    expect(s).toContain('d="M0 0L9 0L0 9Z" fill="url(#e)"');
    expect(s).toMatch(/<pattern id="e"[^>]*rotate\(90\)/);
  });
  test('入れ物の中のブロックをたどる。途中に挟まった表のブロックは読まない', () => {
    // 1 ブロック 512 バイト。1・2 が並びの前半、3 が次の番号の表の続き、4 が後半
    const ops = Array.from({ length: 70 }, (_, i) => line(i, 0, 9, 9)), body = snap(400, 200, ops), unit = 0x200, base = 0x800;
    expect(body.length).toBeGreaterThan(2 * unit);
    const c = new Uint8Array(base + 5 * unit), put = (at: number, x: number[]) => c.set(x, at), W = (...v: number[]) => v.flatMap(u32);
    put(0, asc('DOC')); put(0x12, u16(3)); put(0xe2, u16(0x600, 8, base, unit));
    put(0x100, W(1, 2, 3)); put(0x120, W(2, 4)); put(base + 2 * unit, W(3, 4, 0)); put(base + 2 * unit + 0x20, W(0xFFFFFFFF, 0xFFFFFFFF));
    put(0x600, [...u16(1, 12), ...u32(0), ...u32(1), ...u32(0), ...u32(body.length)]); c.fill(255, 0x640, 0x680);
    put(base, body.slice(0, 2 * unit)); put(base + 3 * unit, body.slice(2 * unit));
    expect(Jtd.parseEmbeddedPress(old([...c], 0x204))!.svg.match(/<path d="M\d+ 0L9 9"/g)).toHaveLength(70);
  });
  test('命令の並びが無い・32 の付く形・途中で切れた物', () => {
    expect(Jtd.parseEmbeddedPress(old(new Array(200).fill(0)))).toBeNull();
    expect(Jtd.parseEmbeddedPress(old(snap(400, 200, [line(1, 2, 3, 4)]), 0x504, 'JSSnapShot32'))).toBeNull();
    const good = old(snap(400, 200, [line(1, 2, 3, 4), flat(7), op(0x3E, u16(1, 1, 0x36))]));
    for (let n = 0; n < good.length; n += 5) Jtd.parseEmbeddedPress(good.slice(0, n));
  });
});
