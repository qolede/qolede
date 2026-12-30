// @vitest-environment happy-dom
// 【追加 0.13271】画面で確かめた文字の描き方 (%%c・縦書きの半角・負の字間・Shift_JIS として正しくないバイト)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-kernel';
import { ascii, base, buf, header, line, newClass, text, w } from './jww-make';

const all = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const one = async (cls: string, body: number[], head = header()) => all(await JwwReader.parse(buf([...head, ...w(1), ...newClass(cls), ...body, ...w(0)])));

describe('%%c', () => {
  test('Jw_cad の文字の %%c は記号にせず書いたまま出す', async () => {
    const [t] = await one('CDataMoji', text(ascii('%%c180')));
    expect(t.plainText()).toBe('%%c180');
  });
});

describe('Shift_JIS として正しくないバイト', () => {
  const read = async (s: number[]) => (await one('CDataMoji', text(s)))[0].plainText();
  test('第 1 バイトの値は次のバイトが正しくなくても 2 バイトで全角 1 字', async () => {
    expect(await read([0x41, 0x86, 0x33, 0x42])).toBe('A・B');
  });
  test('単独の 80 は全角の空白', async () => {
    expect(await read([0x41, 0x80, 0x42])).toBe('A　B');
  });
  test('正しい並びは前と同じ字', async () => {
    const sj = new TextDecoder('shift_jis');
    const bytes = [0x41, 0x20, 0xb1, 0xdf, 0x82, 0xa0, 0x8a, 0xbf, 0x87, 0x40, 0xfa, 0x40, 0x5c, 0x7e];
    expect(await read(bytes)).toBe(sj.decode(new Uint8Array(bytes)));
  });
  test('末尾の第 1 バイトは前のまま', async () => {
    expect(await read([0x41, 0x86])).toBe('A\uFFFD');
  });
});

describe('線色 9 の文字と印刷', () => {
  const vis = async (color: number, jw: any, screen: boolean, cls = 'CDataMoji') => {
    const b = base({ color });
    const [e] = await one(cls, cls === 'CDataMoji' ? text(ascii('A'), { base: b }) : line(0, 0, 10, 0, b));
    return CadRenderer.jwwVisibility(e, jw, screen);
  };
  const only = (gray: boolean, noPrint: boolean) => ({ dispOnly: { layers: ['0-0'], screenGray: '#c0c0c0', printGray: '#7b7b7b', gray, noPrint } });
  test('編集できるレイヤの線色 9 の文字は、画面の色のときだけ描く', async () => {
    expect(await vis(9, {}, false)).toBe(false);
    expect(await vis(9, {}, true)).toBe(true);
    expect(await vis(2, {}, false)).toBe(true);
    expect(await vis(9, {}, false, 'CDataSen')).toBe(true);
  });
  test('表示のみレイヤの線色 9 の文字と線は黒', async () => {
    expect(await vis(9, only(false, false), false)).toBe('#000000');
    expect(await vis(9, only(false, false), false, 'CDataSen')).toBe('#000000');
    expect(await vis(2, only(false, false), false)).toBe(true);
    expect(await vis(9, only(true, false), false)).toBe('#7b7b7b');
    expect(await vis(9, only(false, true), false)).toBe(false);
  });
});

describe('縦字の半角の縦の位置', () => {
  test('半角は次も半角の時だけ 2 字で 1 行。相手のいない半角は半分だけ送る', async () => {
    const out: [string, number, number][] = [];
    const st: Record<string, unknown> = {};
    const ctx: any = new Proxy(st, {
      get: (t, k: string) => k in t ? t[k] : k === 'fillText' ? (c: string, x: number, y: number) => out.push([c, x, y]) : k === 'getLineDash' ? () => [] : () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
      set: (t, k: string, v) => { t[k] = v; return true; }
    });
    const canvas: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }), addEventListener() {}, removeEventListener() {} };
    const doc = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text([...ascii('2,3'), 0x82, 0xa0, ...ascii('5')], { base: base({ color: 2 }).map((v, i, a) => i === a.length - 2 ? 0x20 : v), x: 0, y: 40, ex: 0, ey: 28, sx: 3, sy: 3, rot: -90 }), ...w(0)]));
    const was = CadDrawKernel.enabled;
    CadDrawKernel.enabled = false;
    try { new CadRenderer(canvas, false).render(doc); } finally { CadDrawKernel.enabled = was; }
    const g = out.slice(-5);
    expect(g.map(v => v[0])).toEqual(['2', ',', '3', 'あ', '5']);
    const cell = (g[3][2] - g[0][2]) / 1.5;   // 「2」の行の中央から「あ」の中央まで 1.5 行
    expect(g.map(v => +((v[2] - g[0][2]) / cell + 0.5).toFixed(3))).toEqual([0.5, 0.5, 1.25, 2, 2.75]);
    expect(g[0][1]).toBeLessThan(g[1][1]);
    expect(g[2][1]).toBe(g[0][1]);
  });
});
