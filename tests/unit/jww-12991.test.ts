// 【追加 0.12991】Jw_cad の仕様書 (版 7) と合わせた描き方: 線種の 0x40 の位、円のソリッド、点線の長さ、ランダム線、直線の模様の伸び縮み、
//   特殊文字、均等縮小、画像、SXF の色、版 230 の空の図面
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { jwwTrimPixelRect } from '../../src/cad-engine/jww/image';
import { CadCircle, CadLine, CadText } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, base, buf, d, fullHeader, header, line, newClass, text, w } from './jww-make';

const all = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const one = async (cls: string, body: number[], head = header()) => all(await JwwReader.parse(buf([...head, ...w(1), ...newClass(cls), ...body, ...w(0)])));

describe('線種と色', () => {
  test('線種の 0x40 の位は線の種類に入れない', async () => {
    const [l] = await one('CDataSen', [...base({ style: 0x42 }), ...d(0), ...d(0), ...d(100), ...d(0)]);
    expect(l.properties().penAttr).toBe(2);
    expect(l.properties().lineTypeName).toBe('JWW_DOT1');
  });
  test('線色 101〜116 は SXF の決まった色', async () => {
    const [l] = await one('CDataSen', line(0, 0, 10, 0, base({ color: 102 })));
    expect(l.properties().color.toHex().toLowerCase()).toBe('#ff0000');
  });
  test('ドット単位の図面の点線は、画面では ピッチ ÷ 32、印刷では ピッチ × 25.4 ÷ dpi', async () => {
    const mk = async (maxDraw: number): Promise<any> => JwwReader.parse(buf([...fullHeader({ maxDraw, dpiFlag: 13, lineTypes: { 2: [0xff00ff00, 16, 1, 10] } }), ...w(0), ...w(0), 0, 0, 0, 0]));
    const fine = await mk(-101), dots = await mk(100);
    expect(dots.lineTypes().JWW_DOT1[0]).toBeCloseTo(fine.lineTypes().JWW_DOT1[0]);
    expect(dots._jww.dashPrint).toBeCloseTo(25.4 * 32 / 300);
    expect(fine._jww.dashPrint).toBeUndefined();
  });
});

describe('円のソリッド (線種 101)', () => {
  const solid = async (kind: number, arc: number) => (await one('CDataSolid', [...base({ style: 101, color: 2 }), ...[0, 0, 10, 1, 0, 0, arc, kind].flatMap(v => d(v))]))[0];
  const points = (h: any) => h.boundariesArr[0].length;
  test('形の指定が 10 以上なら全円、4 より大きく 6 未満なら弓形', async () => {
    const whole = points(await solid(100, 2 * Math.PI));
    expect(points(await solid(12, 1))).toBe(whole);
    expect(points(await solid(4.5, 1))).toBe(points(await solid(5, 1)));
    expect(points(await solid(3, 1))).toBe(points(await solid(5, 1)) + 1);   // 扇形は中心が増える
  });
});

describe('版 230 の図形の無い図面', () => {
  test('終わりが FF FF と 0 の 6 バイトなら空の図面として開く', async () => {
    const b = [...header(230), ...new Array(64).fill(0), 0xff, 0xff, 0, 0, 0, 0, 0, 0];
    expect(all(await JwwReader.parse(buf(b)))).toHaveLength(0);
  });
});

describe('直線の模様とランダム線', () => {
  test('直線は整数個の模様が入る長さに伸び縮みする (切り捨て、最小 1)', () => {
    expect(CadRenderer.jwwDashFactor([2, -2], 10, 0, 1, 1)).toBeCloseTo(10 / 8);
    expect(CadRenderer.jwwDashFactor([2, -2], 3, 0, 1, 1)).toBeCloseTo(3 / 4);
    expect(CadRenderer.jwwDashFactor([2, -2], 10, 10, 1, 1)).toBeCloseTo(Math.SQRT2 * 10 / 8);   // 長さは大きいほうの軸で数える
    expect(CadRenderer.jwwDashFactor([2, -2], 10, 0, 1, 0.01)).toBe(1);   // 見えないほど細かい模様はそのまま
  });
  test('用紙の mm の振幅・ピッチは表示の倍率で伸び、振れが小さすぎれば直線', () => {
    const pts = [[0, 0], [100, 0]];
    const w2 = CadRenderer.randomWave(pts, { pattern: 0, wide: 0.1, pitch: 0.5, mm: true }, 20);
    expect(w2[1][0]).toBeCloseTo(14.1);
    expect(w2[1][1]).toBeCloseTo(2);
    expect(CadRenderer.randomWave(pts, { pattern: 0, wide: 0.1, pitch: 0.5, mm: true }, 1)).toBe(pts);
  });
});

describe('文字', () => {
  const t = async (s: string, o: Parameters<typeof text>[1] = {}) => (await one('CDataMoji', text(ascii(s), { sx: 10, sy: 10, ...o })))[0] as CadText;
  test('重ねる字は前の字の左端から置く', async () => {
    const g = (await t('A^oB')).jwwGlyphs!;
    expect([g[1].adv, g[1].s, g[1].x, g[1].y]).toEqual([false, 0.5, 0.1875, 0.25]);   // 前が半角 (幅 0.5) なら 0.375 × 0.5
    expect((await t('A^OB')).jwwGlyphs![1].x).toBe(0);
  });
  test('前の字が無い・直後が空白なら指定にしない。解釈中の ^^ は書いたまま', async () => {
    expect((await t('^oB')).text()).toBe('^oB');
    expect((await t('A^o B')).text()).toBe('A^o B');
    expect((await t('A^^B')).text()).toBe('A^^B');
  });
  test('上付きの全角は半角の幅に縮め、送りは半角 1 字分', async () => {
    const e = (await one('CDataMoji', text([0x41, 0x5e, 0x75, 0x8e, 0x9a], { sx: 10, sy: 10 })))[0] as CadText;
    expect(e.jwwGlyphs![1]).toMatchObject({ w: 0.5, s: 0.5, y: 0.5 });
    expect(e.jwwGlyphs![1].sx).toBeUndefined();
  });
  test('末尾の ^N は (n − N) 字の長さに詰め、字の幅も縮める', async () => {
    const e = await t('0123456789^4', { ex: 30 });
    expect(e.text()).toBe('0123456789');
    expect(e.wf).toBeCloseTo(0.6);
    expect((await t('0123456789^9', { ex: 50 })).wf).toBeCloseTo(1);   // N が n − 4 より大きい
    expect((await t('AB^1', { ex: 10 })).text()).toBe('AB^1');          // 5 字未満は指定にしない
  });
  test('末尾の半角の中点 1 つは均等割付', async () => {
    const e = (await one('CDataMoji', text([0x41, 0x42, 0xa5], { sx: 10, sy: 10, ex: 40 })))[0] as CadText;
    expect(e.text()).toBe('AB');
  });
});

describe('画像', () => {
  test('値が 1 つなら正方形、0.1 未満は描かない、7 番目の値は回転角', async () => {
    const img = async (s: string) => all(await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii(s), { ex: 2.5 }), ...w(0)])));
    const [a] = await img('^@BMa.bmp,24');
    expect(a.vertices().map((v: any) => [v.point.x, v.point.y])).toEqual([[0, 0], [0, 24], [24, 24], [24, 0]]);
    expect(await img('^@BMa.bmp,0.05,10')).toHaveLength(0);
    const [r] = await img('^@BMa.bmp,10,5,0,0,1,90,255,255,255');
    expect(r.vertices()[3].point.y).toBeCloseTo(10);
  });
  test('はみ出す切り抜きは枠の大きさを変えない', () => {
    // 200×100 の画像: 右と下へはみ出す
    expect(jwwTrimPixelRect({ left: 0.75, bottom: -0.1, width: 0.5, aspect: 0.5 }, 200, 100)).toEqual({ x: 150, y: 70, w: 50, h: 30, cw: 100, ch: 50 });
    // 上へはみ出す: 上端を 0 にして高さはそのまま
    expect(jwwTrimPixelRect({ left: -0.1, bottom: 0.4, width: 0.5, aspect: 0.5 }, 200, 100)).toEqual({ x: 0, y: 0, w: 100, h: 50, cw: 100, ch: 50 });
  });
});

describe('文字の長さと字幅', () => {
  test('始点から大きさと間隔どおりに描き、終点には合わせない', async () => {
    const [near] = await one('CDataMoji', text(ascii('ABCD'), { ex: 1 })), [far] = await one('CDataMoji', text(ascii('ABCD'), { ex: 500 }));
    expect(near.fitW).toBeCloseTo(far.fitW);
    expect(near.fitW * near.wf).toBeCloseTo(2 * 2.5);
  });
  test('Shift_JIS で 2 バイトの字は全角', () => {
    for (const c of '×※φΦΩ●○□▽°±→№①Ⅰ―‐’あ') expect(CadRenderer.isJwwFullChar(c)).toBe(true);
    for (const c of 'A1 ｱé') expect(CadRenderer.isJwwFullChar(c)).toBe(false);
  });
});

describe('画面の点線の模様 (画素)', () => {
  // 見出しの画面の値: [模様, 1 ユニットのドット数, 画面のピッチ, 印刷のピッチ]
  const mk = async (): Promise<any> => JwwReader.parse(buf([...fullHeader({ dpiFlag: 0, lineTypes: { 2: [0x0f0f0f0f, 8, 1, 10], 3: [0x11111111, 4, 2, 10] } }), ...w(0), ...w(0), 0, 0, 0, 0]));
  test('1 ビットを画面のピッチの画素にする。印刷の mm は別に持つ', async () => {
    const doc = await mk();
    expect(doc._jww.screenDash.JWW_DOT1).toEqual([4, 4]);
    expect(doc._jww.screenDash.JWW_DOT2).toEqual([2, 6]);
    expect(doc.lineTypes().JWW_DOT1.map(Math.abs)).toEqual([1.25, 1.25]);
  });
  test('画面の模様は devicePixelRatio で割って canvas の単位にする', () => {
    const g = globalThis as any, old = g.window;
    g.window = { devicePixelRatio: 2 };
    try { expect(CadRenderer.jwwScreenDash([4, 4])).toEqual([2, 2]); } finally { g.window = old; }
  });
});

describe('文字は終点まで広げない', () => {
  test('終点が本来の長さより遠い字も、始点から大きさと間隔どおり', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('AB'), { ex: 40, sx: 3, sy: 3 }), ...w(0), 0, 0, 0, 0]));
    const t = all(doc).find((e: any) => e instanceof CadText);
    expect(t.fitW).toBeCloseTo(3);   // 全角半分の 2 字 × 3 mm
    expect(t.jwwEnd).toBeCloseTo(40);
  });
});

// 線色ごとの線を 1 本ずつ置いて、線の太さを見る
const widths = async (hdr: Parameters<typeof fullHeader>[0], colors: number[]): Promise<number[]> => {
  const ents = colors.flatMap((color, i) => [...(i ? w(0x8001) : newClass('CDataSen')), ...line(0, i, 10, i, base({ color }))]);
  const doc: any = await JwwReader.parse(buf([...fullHeader(hdr), ...w(colors.length), ...ents, ...w(0), 0, 0, 0, 0]));
  return all(doc).map((e: any) => e.properties().lineWeightMm);
};
describe('ドット単位の図面の線の太さ', () => {
  test('拡張線色は dpi に関係なく 値 ÷ 100 mm、基本の線色は dpi で換算', async () => {
    for (const dpiFlag of [10, 20]) {
      const [basic, ext] = await widths({ dpiFlag, pens: [0, 3], extPens: { 1: 18 } }, [1, 101]);
      expect(basic).toBeCloseTo(3 * 25.4 / (dpiFlag === 10 ? 300 : 600));
      expect(ext).toBeCloseTo(0.18);
    }
  });
});
describe('版 600 より古いドット単位の図面の線の太さ', () => {
  test('基本の線色 1〜9 は 300 dpi、拡張線色は 値 ÷ 100 mm', async () => {
    const [one, nine, ext] = await widths({ version: 420, pens: [0, 3, 0, 0, 0, 0, 0, 0, 0, 12], extPens: { 1: 18 } }, [1, 9, 101]);
    expect(one).toBeCloseTo(3 * 25.4 / 300);
    expect(nine).toBeCloseTo(12 * 25.4 / 300);
    expect(ext).toBeCloseTo(0.18);
  });
});
