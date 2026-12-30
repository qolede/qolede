// 【追加 0.3404】Jw_cad の文字の途中で書体を変える印 (^! ^/ ^_ ^- ^$1〜9 ^# ^\ ^& ^%)
import { describe, expect, test } from 'vitest';
import { jwwSpecialLayout } from './ref/jww-special-ts';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadText } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, buf, header, newClass, text, w } from './jww-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;

describe('書体の途中変更の並び', () => {
  test('印は描かず、印から後の字に書体を付ける', () => {
    const l = jwwSpecialLayout('A^!B^/C^_D^-E')!;
    expect(l.plain).toBe('ABCDE');
    expect(l.glyphs.map(g => g.st || null)).toEqual([null, { b: true }, { b: true, i: true }, { b: true, i: true, u: true }, { b: true, i: true, u: true, x: true }]);
  });
  test('^$n は線色、^# は色を残して書体を戻し、^% は全部戻す', () => {
    const l = jwwSpecialLayout('^$3^!a^#b^%c')!;
    expect(l.plain).toBe('abc');
    expect(l.glyphs.map(g => g.st || null)).toEqual([{ pen: 3, b: true }, { pen: 3 }, null]);
  });
  test('^\\ (¥) は MS ゴシック、^& で戻す', () => {
    const l = jwwSpecialLayout('^\\a^&b')!;
    expect(l.glyphs.map(g => g.st || null)).toEqual([{ g: true }, null]);
  });
  test('^* の後は書いたまま、^$ の後が数字でなければ書いたまま', () => {
    expect(jwwSpecialLayout('^*^!a')!.plain).toBe('^!a');
    expect(jwwSpecialLayout('a^$x')).toBeNull();
  });
  test('上付きと組み合わせられる', () => {
    const l = jwwSpecialLayout('^$2m^u2')!;
    expect(l.plain).toBe('m2');
    expect(l.glyphs[1].s).toBe(0.5);
    expect(l.glyphs[1].st).toEqual({ pen: 2 });
  });
});

describe('読み取りと描き方', () => {
  test('^$n の色は線色の印刷向けの色と画面の色', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('a^$6b'), { ex: 2.5 }), ...w(0)]));
    const t = allEntities(doc)[0] as CadText;
    expect(t.txt).toBe('ab');
    expect(t.jwwGlyphs![1].st).toEqual({ pen: 6, c: '#000000', cs: '#0000ff' });
  });
  test('太字・下線を描く', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('a^!^_b'), { ex: 2.5 }), ...w(0)]));
    const t = allEntities(doc)[0] as CadText;
    const log: string[] = [];
    const ctx: any = new Proxy({ font: '25px x' }, { get: (o: any, k: string) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : (...a: any[]) => { if (['moveTo', 'lineTo', 'fillText'].includes(k)) log.push(k + ':' + a.map((v: any) => typeof v === 'number' ? Math.round(v * 100) / 100 : v).join(',') + (k === 'fillText' ? '|' + o.font : '')); }), set: (o: any, k: string, v: any) => { o[k] = v; return true; } });
    const r: any = Object.create(CadRenderer.prototype);
    r.ctx = ctx; r.view = { scale: 10 }; r.theme = 'white'; r.doc = null;
    r.toScreen = (x: number, y: number) => [x * 10, -y * 10];
    r._minFontPx = () => 1;
    r._paintText(t, 10);
    const fills = log.filter(s => s.startsWith('fillText'));
    expect(fills[0]).not.toMatch(/\|bold/);
    expect(fills[1]).toMatch(/\|bold /);
    // 下線は b の升目 (12.5〜25 画素) の下
    expect(log).toContain('moveTo:12.5,1.75');
    expect(log).toContain('lineTo:25,1.75');
  });
});

describe('画像のトリミング', () => {
  test('4〜6 番目の値 (左・下・幅) を読む。0,0,1 や値が無ければトリミングなし', async () => {
    // 【変更 0.10021】読みは部品 (jww_image.rs)。ここは凍結した前の TypeScript の決まり (部品と同じかは wasm-kernels-9901 が比べる)
    const { jwwImageTrim } = await import('./ref/jww-image-ts');
    const { JwwReader: RefJww } = await import('./ref/jww-9851-ts');
    const parse = (s: string) => RefJww.parseImageText(s)!;
    expect(jwwImageTrim(parse('^@BM%temp%a.bmp,100,50'))).toBeNull();
    expect(jwwImageTrim(parse('^@BM%temp%a.bmp,100,50,0,0,1,0,255,255,255'))).toBeNull();
    expect(jwwImageTrim(parse('^@BM%temp%a.bmp,50,20,0.25,0.1,0.5,0,255,255,255'))).toEqual({ left: 0.25, bottom: 0.1, width: 0.5, aspect: 0.4 });
  });
  test('切り出す画素の範囲 (どれも画像の幅に対する割合、y は上から)', async () => {
    const { jwwTrimPixelRect } = await import('../../src/cad-engine/jww/image');
    // 画像 200×100 画素、左 25 %・下 10 % (20 画素)・幅 50 % (100 画素)、高さは 100 × 0.4 = 40 画素
    expect(jwwTrimPixelRect({ left: 0.25, bottom: 0.1, width: 0.5, aspect: 0.4 }, 200, 100)).toEqual({ x: 50, y: 40, w: 100, h: 40, cw: 100, ch: 40 });
    expect(jwwTrimPixelRect({ left: 1.2, bottom: 0, width: 0.5, aspect: 1 }, 200, 100)).toBeNull();
  });
  test('読み取りでトリミングを画像の一覧に持たせる', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('^@BM%temp%a.bmp,50,20,0.25,0.1,0.5,0,255,255,255'), { ex: 2.5 }), ...w(0)]));
    expect(doc._sxfRasters[0].crop).toEqual({ left: 0.25, bottom: 0.1, width: 0.5, aspect: 0.4 });
  });
});
