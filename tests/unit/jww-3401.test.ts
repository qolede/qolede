// 【追加 0.3401】Jw_cad の特殊文字 (^u 上付き・^d 下付き・^c 中付き・^o ^w ^n 重ね文字・末尾の ^1〜^9・^* ^^) を描く
import { describe, expect, test } from 'vitest';
import { jwwSpecialLayout } from './ref/jww-special-ts';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadText } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, buf, header, newClass, text, w } from './jww-make';
import { makeJwc } from './jwc-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;

describe('特殊文字の並び', () => {
  test('印の無い文字は null (今までどおり)', () => {
    expect(jwwSpecialLayout('面積(mm2)')).toBeNull();
    expect(jwwSpecialLayout('a^zb')).toBeNull();
  });
  test('^u 上付き・^d 下付き・^c 中付きは半分の大きさで、元の字の幅をとる', () => {
    const l = jwwSpecialLayout('mm^u2')!;
    expect(l.plain).toBe('mm2');
    expect(l.glyphs.map(g => [g.t, g.w, g.adv, g.s, g.y])).toEqual([['m', 0.5, true, 1, 0], ['m', 0.5, true, 1, 0], ['2', 0.5, true, 0.5, 0.5]]);
    expect(jwwSpecialLayout('O^d2')!.glyphs[1]).toEqual({ t: '2', w: 0.5, adv: true, s: 0.5, y: 0 });
    expect(jwwSpecialLayout('A^c字')!.glyphs[1]).toEqual({ t: '字', w: 1, adv: true, s: 0.5, y: 0.25 });
  });
  test('^o・^w は 0.6 倍、^n ^b ^B は同じ大きさで前の字に重ねる (送らない)', () => {
    expect(jwwSpecialLayout('◯^o丸')!.glyphs[1]).toEqual({ t: '丸', w: 1, adv: false, s: 0.6, y: 0.2 });
    expect(jwwSpecialLayout('□^w99')!.glyphs[1]).toEqual({ t: '99', w: 1, adv: false, s: 0.6, y: 0.2 });
    for (const c of 'nbB') expect(jwwSpecialLayout('○^' + c + '×')!.glyphs[1]).toEqual({ t: '×', w: 1, adv: false, s: 1, y: 0 });
    // 前の字が無いときは自分の升目 (縮めた幅) をとる
    expect(jwwSpecialLayout('^o丸')!.glyphs[0]).toEqual({ t: '丸', w: 0.6, adv: true, s: 0.6, y: 0.2 });
  });
  test('均等縮小の ^1〜^9 は文字の終わりだけ描かない。式の途中の ^2 は書いたまま', () => {
    expect(jwwSpecialLayout('水平円射影面積^8')!.plain).toBe('水平円射影面積');
    expect(jwwSpecialLayout('3.432^2*(180.000/360)*Pi-')).toBeNull();
  });
  test('^* から ^^ までは書いたまま (印そのものは描かない)', () => {
    expect(jwwSpecialLayout('^*m^u2^^m^u2')!.plain).toBe('m^u2m2');
  });
});

describe('図面', () => {
  test('JWW の横書きの文字は印を除いた文字と字の並びを持つ。縦字はそのまま', async () => {
    const mk = (font: string) => buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('mm^u2'), { font }), ...w(0)]);
    const t = allEntities(await JwwReader.parse(mk('MS Gothic')))[0] as CadText;
    expect(t.text()).toBe('mm2');
    expect(t.jwwGlyphs?.length).toBe(3);
    const v = allEntities(await JwwReader.parse(mk('@MS Gothic')))[0] as CadText;
    expect(v.text()).toBe('mm^u2');
    expect(v.jwwGlyphs).toBeUndefined();
  });
  test('JWC の文字も同じ', async () => {
    const u8 = makeJwc({ texts: [{ s: [0, 0], e: [10, 0], preset: 1, layer: 0, bytes: ascii('mm^u2') }] });
    const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
    const t = allEntities(doc).find((e: any) => e instanceof CadText) as CadText;
    expect(t.text()).toBe('mm2');
    expect(t.jwwGlyphs?.length).toBe(3);
  });
});

describe('描き方', () => {
  test('上付きの字は半分の大きさで、升目の上に描く', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('mm^u2'), { ex: 3.75 }), ...w(0)]));
    const t = allEntities(doc)[0] as CadText;
    const log: string[] = [];
    const ctx: any = new Proxy({}, { get: (o: any, k: string) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : (...a: any[]) => { if (['translate', 'scale', 'fillText'].includes(k)) log.push(k + ':' + a.map((v: any) => typeof v === 'number' ? Math.round(v * 100) / 100 : v).join(',')); }), set: (o: any, k: string, v: any) => { o[k] = v; return true; } });
    const r: any = Object.create(CadRenderer.prototype);
    r.ctx = ctx; r.view = { scale: 10 }; r.theme = 'white'; r.doc = null;
    r.toScreen = (x: number, y: number) => [x * 10, -y * 10];
    r._minFontPx = () => 1;
    r._paintText(t, 10);
    const draws = log.filter(s => s.startsWith('fillText'));
    expect(draws.map(s => s.split(':')[1].split(',')[0])).toEqual(['m', 'm', '2']);
    // 字の高さ 2.5 mm = 25 画素。上付きは 12.5 画素上げて 0.5 倍 (0.3403 から、小さな字も字の枠の下の端をそろえるので 0.14 × 25 × 0.5 だけ下げる)
    expect(log).toContain('translate:31.25,-10.75');
    expect(log).toContain('scale:1,0.5');   // 【変更 0.12991】半角の字は半角の幅のまま、高さだけ半分 (仕様書 8.2.1)
  });
});
