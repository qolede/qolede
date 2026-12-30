// @vitest-environment happy-dom
// 花子 8 までの図面 (.jbh・.jah) の試験。見本は使わず、docs/formats/hanako-old.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';
import { OfficeCore } from '../../src/office-core/index';
import { readOldHanako } from '../../src/office-core/old/jhd';

const w16 = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const w32 = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const O = -16384;
/** 図形の記録: [画層][種類][長さ][+6] と中身 */
const rec = (type: number, flag: number, body: number[]) => [...w16(1, 0x4000 | type, 8 + body.length, flag), ...body];
const style = (width = 16, rgb = [0x11, 0x22, 0x33]) => [...w16(width), ...rgb, 0, 0, 0];
const line = (flag = 0) => rec(1, flag, [...style(), ...w16(O, O, O + 400, O)]);
const poly = () => rec(6, 0, [...style(), ...w16(3, 0, 0, 100, 0, 100, 100)]);
/** 塗りの形: 模様・色 2 つ・輪郭 1 つ */
const area = (pat: number) => {
  const child = poly(), head = 38;
  return rec(10, 1, [...w32(0), ...w32(pat), ...w16(16, 0), ...w16(0, 0, 100, 100), 0, 0, 255, 0, 255, 255, 255, 0, ...w16(head), ...child]);
};
/** 字の枠 (版 3)。units は 000D と 000D 000D を含まない字の並び */
function text(units: number[], o: { flags?: number; turn?: number } = {}) {
  const n = units.length + 1, b = new Array(116).fill(0);
  const put = (at: number, v: number[]) => v.forEach((x, i) => { b[at + i] = x; });
  put(0, w16(1, 0x4014));
  put(8, w16(O, O, O + 600, O + 150));
  put(26, w16(n, o.flags ?? 0, o.turn ?? 0));
  put(44, w16(150));
  put(92, w32(600));
  put(112, w16(n + 1));
  b.push(...w16(13, ...units, 13, 13));
  put(4, w16(b.length));
  return b;
}
/** 版 3 (または 2) の入れ物。区画は [種類, 中身] */
function file(ver: number, secs: [number, number[]][]) {
  const DIR = 0x300, BASE = 0x800, UNIT = 0x200, six = ver === 3;
  const b: number[] = new Array(BASE).fill(0), next: number[] = [], body: number[] = [], dir: number[] = [];
  const put = (at: number, v: number[]) => v.forEach((x, i) => { b[at + i] = x; });
  for (const [kind, data] of secs) {
    const first = next.length + 1, count = Math.max(1, Math.ceil(data.length / UNIT));
    for (let i = 0; i < count; i++) next.push(i === count - 1 ? (six ? 0xFFFFFFFF : 0xFFFF) : first + i + 1);
    body.push(...data, ...new Array(count * UNIT - data.length).fill(0));
    const e = new Array(64).fill(0);
    w16(1, kind).forEach((v, i) => { e[i] = v; });
    (six ? w32(first) : w16(first)).forEach((v, i) => { e[8 + i] = v; });
    w32(data.length).forEach((v, i) => { e[(six ? 0x10 : 0x0C) + i] = v; });
    dir.push(...e);
  }
  put(0, [0x44, 0x4F, 0x43, 0]);
  put(0x12, w16(ver));
  put(0x80, [...'HANA.JEX'].map(c => c.charCodeAt(0)));
  put(0xE2, w16(DIR, 16, BASE, UNIT));
  const num = six ? w32 : w16;
  put(0x100, [...num(1, next.length), ...num(0)]);
  put(0x100 + (six ? 0x20 : 0x10), num(...next));
  put(DIR, [...dir, 0xFF, 0xFF, 0xFF, 0xFF]);
  return new Uint8Array([...b, ...body]);
}
const paper = () => { const b = new Array(32).fill(0); w16(8400, 11880).forEach((v, i) => { b[12 + i] = v; }); return b; };
const svgOf = (r: ReturnType<typeof readOldHanako>) => r!.pages[0]!.filter(p => typeof p === 'string').join('');
const textsOf = (r: ReturnType<typeof readOldHanako>) => r!.pages[0]!.flatMap(p => typeof p !== 'string' && 't' in p ? [p] : []);

describe('古い花子の図面', () => {
  test('用紙と、線・折れ線・線種・色', () => {
    const r = readOldHanako(file(3, [[0, paper()], [4, [...line(), ...line(1), ...poly()]]]))!;
    expect([r.w, r.h, r.x, r.y]).toEqual([210, 297, O, O]);
    const s = svgOf(r);
    expect(s).toContain('d="M-16384 -16384L-15984 -16384"');
    expect(s).toContain('stroke="#112233" stroke-width="16"');
    expect(s.match(/dasharray="40\.6 40\.6"/g)).toHaveLength(1);
    expect(s).toContain('d="M0 0L100 0L100 100"');
    expect(r.cut).toBe(false);
  });
  test('太い点線は、1 升が線の太さ', () => {
    const l = line(1);
    l[8] = 240;
    expect(svgOf(readOldHanako(file(3, [[4, l]])))).toContain('stroke-dasharray="240.0 240.0"');
  });
  test('曲線・円弧・まとめた図形', () => {
    const curve = rec(9, 0, [...style(), ...w16(2, 0, 0, 100, 0), ...w16(10, 10, -10, 10)]);
    const circle = rec(4, 0, [...style(), ...w16(50, 60, 30, 30, 0, 0, 0)]);
    const group = (child: number[]) => rec(11, 1, [...new Array(28).fill(0), ...w16(38), ...child]);
    const s = svgOf(readOldHanako(file(3, [[4, [...curve, ...circle, ...group(line())]]])));
    expect(s).toContain('d="M0 0C10 10 90 10 100 0"');
    expect(s).toMatch(/A30 30 0 0 1[^"]*Z"/);
    expect(s).toContain('L-15984 -16384');
  });
  test('まとめた図形の入れ子は上限の深さまで。自分を指す組でも止まらない', () => {
    const group = (child: number[]) => rec(11, 1, [...new Array(28).fill(0), ...w16(38), ...child]);
    const nest = (n: number) => { let c = line(); for (let i = 0; i < n; i++) c = group(c); return svgOf(readOldHanako(file(3, [[4, c]]))); };
    expect(nest(10)).toContain('<path');
    expect(nest(30)).not.toContain('<path');
    const self = rec(11, 1, [...new Array(28).fill(0), ...w16(0)]);   // 中の記録の位置 0 = 自分
    expect(() => readOldHanako(file(3, [[4, self]]))).not.toThrow();
  });
  test('塗りの形: 色 1 が模様、色 2 が地。版 2 は色と点の並び', () => {
    expect(svgOf(readOldHanako(file(3, [[4, area(0)]])))).toContain('fill="#0000ff"');
    const hatch = svgOf(readOldHanako(file(3, [[4, area(9)]])));
    expect(hatch).toContain('<rect width="8" height="8" fill="#ffffff"/>');   // +16 の下の 1 ビットが 0 なら地は色 2
    const clear = area(9);
    clear[16] = 9;
    expect(svgOf(readOldHanako(file(3, [[4, clear]])))).not.toContain('<rect');   // 1 なら透ける
    expect(hatch).toContain('fill="#0000ff"/>');
    expect(svgOf(readOldHanako(file(3, [[4, area(99)]])))).toContain('r="4.5" fill="#0000ff"');
    const old = [...w16(1, 0x200A, 52, 1), ...new Array(20).fill(0), 0, 0, 255, 0, ...w16(0x2006, 0, 0, 3, 0, 0, 100, 0, 100, 100)];
    expect(svgOf(readOldHanako(file(2, [[4, old]])))).toContain('<path d="M0 0L100 0L100 100Z" fill="#0000ff" stroke="none"/>');
  });
  test('字の枠: Shift_JIS の字、制御の塊は飛ばす、縦書きと回転', () => {
    const units = [0x82A0, 0x0041, 0x0106, 0x0041, 0x0041, 0x0041, 0x0041, 0x0106, 0x82A2];
    const t = textsOf(readOldHanako(file(3, [[2, [...text(units), ...text([0x82A0], { flags: 4, turn: 90 })]]])));
    expect(t[0]).toMatchObject({ x: O, y: O, w: 600, h: 150, v: 0, r: 0, l: [[0, 0, 600, 150, [['あAい', 150, 0, 0]]]] });
    expect(t[1]).toMatchObject({ v: 1, r: 90 });
  });
  test('字の色: +160 からの見た目の表と書体の区切り', () => {
    const b = text([0x82A0, 0x82A2]).slice(0, 116);
    const look = (n: number, rgb: number[]) => { const e = new Array(21).fill(0); e[0] = n; rgb.forEach((v, i) => { e[13 + i] = v; }); return e; };
    while (b.length < 160) b.push(0);
    b.push(...look(2, [0, 0, 0]), ...look(2, [0, 128, 0]), 4, 0x16, 0x21, 0, 0, ...w16(13, 0x82A0, 0x82A2, 13, 13));
    w16(b.length).forEach((v, i) => { b[4 + i] = v; });
    expect(textsOf(readOldHanako(file(3, [[2, b]])))[0]!.l[0]![4]).toEqual([['あ', 150, 0, 0], ['い', 150, '#008000', 0]]);
  });
  test('0x8000 の印でも線を引く。色の変わる塗りの設定', () => {
    expect(svgOf(readOldHanako(file(3, [[4, line(0x8000)]])))).not.toContain('stroke="none"');
    const grad = (set: number[]) => { const a = area(256); a.push(...set); w16(a.length).forEach((v, i) => { a[4 + i] = v; }); return svgOf(readOldHanako(file(3, [[4, a]]))); };
    expect(grad([])).toContain('fill="none" fill-rule');
    expect(grad(w16(1, 20, 0, 0, 0, 0, 0, 0, 0, 0))).toContain('fill="#ffffff" fill-rule');
    expect(grad(w16(1, 20, 0, 0, 5760, 0, 0, 0, 0, 0))).toContain('x2="1" y2="1"');
  });
  test('版 2 (.jah) の字の大きさは、34 バイトごとの表から', () => {
    const b = [...w16(1, 0x2014, 0, 0, 0, 2000, 1500), 0, 0];
    const entry = (n: number, size: number) => { const e = new Array(34).fill(0); w16(n).forEach((v, i) => { e[i] = v; }); w16(size).forEach((v, i) => { e[11 + i] = v; }); return e; };
    b.push(0, ...entry(2, 268), ...entry(2, 706), 0);   // 語数は 000D を数えない   // 表の位置は奇数でもよい
    b.push(...w16(13, 0x82A0, 0x82A2, 13, 0x82A0, 0x82A2, 13, 13));
    w16(b.length).forEach((v, i) => { b[14 + i] = v; });
    const t = textsOf(readOldHanako(file(2, [[2, b]])))[0]!;
    expect(t.l.map(l => l[4][0]![1])).toEqual([268, 706]);
    expect(t.l.map(l => [l[1], l[3]])).toEqual([[175, 268], [618, 706]]);
  });
  test('版 1 で読める記録が無ければ、表示できないと伝える', async () => {
    const ab = file(1, [[4, line()]]).buffer as ArrayBuffer;
    await expect(OfficeCore.open(new File([ab], '図面.jbh'), ab)).rejects.toThrow('この版は表示できません');
    const script = new TextEncoder().encode('var a = 1;\n').buffer as ArrayBuffer;
    await expect(OfficeCore.open(new File([script], 'a.jsh'), script)).rejects.toThrow('この版は表示できません');
  });
  test('版 1 (.jsh): かき混ぜを戻して、線・折れ線・円弧・塗りの形と字を出す', () => {
    // 区画の頭から 1 KB ごとに同じ鍵の列と XOR する
    const mix = (plain: number[], fixed: number, start = 0x5A3C) => {
      const k = start ^ fixed;
      let x = start;
      return plain.map((v, i) => {
        if (i % 1024 === 0) x = start;
        const out = v ^ (i % 2 ? x & 0xFF : x >> 8);
        if (i % 2) x = (((x << 1) | (x >> 15)) & 0xFFFF) ^ (x & 0x80 ? k : 0);
        return out;
      });
    };
    const head = (mark: number, type: number) => w16(mark, type, 0, 0x0701);
    const lineV1 = (mark: number, x0: number, y0: number, x1: number, y1: number) => [...head(mark, 1), ...w16(x0, y0, x1, y1)];
    const polyV1 = [...head(1, 6), ...w16(3, 100, 300, 200, 300, 200, 400)];
    const arcV1 = [...head(1, 4), ...w16(1000, 1000, 200, 100, 0, 1440, 0)];
    const dotsV1 = [0x00, 0xAA, 0x00, 0x55, 0x00, 0xAA, 0x00, 0x55];
    const kids = [...lineV1(0xFF, 500, 500, 600, 500), ...lineV1(0xFF, 600, 500, 600, 600), ...lineV1(0xFF, 600, 600, 500, 500)];
    const groupV1 = (type: number, tail: number[]) => {
      const body = [...w16(3, 0x10, 0x0808, 0, 0, 0x0700, 0, 500, 500, 600, 600, 0x10, 0), ...kids, ...tail];
      return [...w16(1, type, (6 + body.length) / 2), ...body];
    };
    const textV1 = (words: number[]) => {
      const r = new Array(0x70).fill(0);
      w16(1, 0x14, 0, 1000, 2000, 1900, 2142).forEach((v, i) => { r[i] = v; });
      w16(142).forEach((v, i) => { r[0x60 + i] = v; });
      r.push(8, 0, 13, 0, ...w16(...words), 13, 0, 13, 0);
      w16(r.length).forEach((v, i) => { r[14 + i] = v; });
      return r;
    };
    const figs = [...lineV1(1, 100, 100, 200, 100), ...polyV1, ...arcV1, ...groupV1(10, dotsV1)];
    const r = readOldHanako(file(1, [[4, mix(figs, 0x004C, 0x005A)], [2, mix(textV1([0x82A0, 0x82A2]), 0x0F2F, 0x0135)]]))!;
    expect([r.w, r.h, r.x, r.y, r.cut]).toEqual([210, 297, 0, 0, false]);
    const s = svgOf(r);
    expect(s).toContain('d="M100 100L200 100"');
    expect(s).toContain('d="M100 300L200 300L200 400"');
    // 角度は 1/16 度 (1440 = 90 度)
    expect(s).toContain('<path d="M1200.0 1000.0A200 100 0 0 1');
    expect(s).toContain('1000.0 1100.0"');
    const red = readOldHanako(file(1, [[4, mix([...w16(1, 1, 0, 0x0201, 0, 0, 10, 10)], 0x004C)]]))!;
    expect(svgOf(red)).toContain('stroke="#ff0000"');
    expect(s).toContain('<path d="M500 500L600 500L600 600L500 500Z" fill="url(#p1)" fill-rule="evenodd" stroke="none"/>');
    expect(s.indexOf('url(#p1)')).toBeLessThan(s.indexOf('d="M500 500L600 500"'));
    const t = textsOf(r)[0]!;
    expect([t.x, t.y, t.w, t.h, t.l[0]![3]]).toEqual([1000, 2000, 900, 142, 142]);
    expect(t.l[0]![4].map(q => q[0]).join('')).toBe('あい');
    // まとめた図形は塗らない。知らない種類では、そこで止める
    const g = readOldHanako(file(1, [[4, mix([...groupV1(11, []), ...head(1, 9), ...w16(0, 0)], 0x004C)]]))!;
    expect(svgOf(g)).not.toContain('url(#p');
    expect(g.cut).toBe(true);
    // 用紙の外へ出る図は、横置きにする
    expect(readOldHanako(file(1, [[4, mix(lineV1(1, 0, 0, 10000, 100), 0x004C)]]))!.w).toBe(297);
  });
  test('開く所と形式の見分け', async () => {
    const bytes = file(3, [[0, paper()], [4, line()]]), ab = bytes.buffer as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], '図面.jbh'), ab);
    expect([doc.format, doc.pages]).toEqual(['hanako-old', 1]);
    doc.destroy();
    expect(FormatId.sniff(bytes, 'jbh')).toEqual({ key: 'hanako-old' });
  });
  test('途中で切れた・壊れたファイルでも止まらない', () => {
    const full = file(3, [[0, paper()], [4, [...line(), ...area(5), ...rec(11, 1, [...new Array(28).fill(0), ...w16(38), ...poly()])]], [2, text([0x82A0, 0x82A2])]]);
    for (let n = 0; n < full.length; n += 37) readOldHanako(full.subarray(0, n));
    let seed = 13001;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed % n; };
    for (let i = 0; i < 2000; i++) {
      const a = full.slice();
      for (let k = 0; k < 4; k++) a[rnd(2) ? 0x800 + rnd(a.length - 0x800) : rnd(0x400)] = [0, 255, 128, 1, 38][rnd(5)]!;
      const r = readOldHanako(a);
      if (r) expect(Array.isArray(r.pages)).toBe(true);
    }
  });
});
