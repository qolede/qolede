// 【追加 0.4521】DOS 版 Jw_cad の図形 (部品) のファイル JWK (src/cad-engine/jwk.ts)。
//   作り試験の小さな JWK (この中で組み立てる。作りは jwk.ts の頭の説明のとおり) と、手元に見本のフォルダーがあれば
//   JWK_SAMPLES=<フォルダー> で全部を読む (作者の PC の samples/jwk・C:\jww の図形・farchi の図形集、計 1,222 件で確かめた。
//   見本は配布の条件があるのでリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { JwkReader } from '../../src/cad-engine/jww/jwk';
import { CadArc, CadCircle, CadEllipse, CadLine, CadPoint, CadText, ParseWarn } from '../../src/cad-engine/common/model';

const enc = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
const f32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat32(4 * i, x, true)); return [...b]; };
const i32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setInt32(4 * i, x, true)); return [...b]; };
const u16 = (v: number) => [v & 255, v >> 8];
/** 線: 座標 + 線種・線色・グループ<<4|レイヤ・0・フラグ */
const line = (x1: number, y1: number, x2: number, y2: number, style = 1, color = 2, lay = 0x00) => [...f32(x1, y1, x2, y2), style, color, lay, 0, ...u16(2)];
const arc = (cx: number, cy: number, r: number, s: number, e: number, opt: { flat?: number; tilt?: number; color?: number; lay?: number } = {}) =>
  [...f32(cx, cy, r), ...u16(opt.flat ?? 10000), ...i32(Math.round(s * 65536), Math.round(e * 65536), Math.round((opt.tilt ?? 0) * 65536)), 1, opt.color ?? 1, opt.lay ?? 0, 0, ...u16(2)];
const point = (x: number, y: number, color = 5, lay = 0) => [...f32(x, y), lay, color, ...u16(0x227)];
const text = (x1: number, y1: number, x2: number, y2: number, ref: number, preset = 2, lay = 0) => [...f32(x1, y1, x2, y2), ...i32(ref), preset, lay, 2, 0];

/** JWK を組み立てる。texts の文字は CP932 のバイト (番地は far ポインタ 4000:xxxx) */
function makeJwk(o: { lines?: number[][]; arcs?: number[][]; points?: number[][]; texts?: Array<{ rec: (ref: number) => number[]; bytes: number[] }>; scale?: string; name?: number[]; trailing?: number[] }) {
  const L = o.lines || [], A = o.arcs || [], P = o.points || [], T = o.texts || [];
  const pool: number[] = [];
  const recs: number[] = [];
  for (const t of T) { recs.push(...t.rec(0x40000000 + pool.length)); pool.push(...t.bytes, 0); }
  const head = new Array(400).fill(0x20);
  head.splice(0, 40, ...enc('jw_cad(c)sym' + '.'.repeat(27) + '\0'));
  const name = o.name || [];
  for (let i = 40; i < 104; i++) head[i] = 0;
  head.splice(40, name.length, ...name);
  head[199] = 0x0A;
  const csv = enc([L.length, A.length, P.length, T.length, '4.000000', '4.000000', '0.048889', pool.length, o.scale ?? '100'].join(','));
  head.splice(200, csv.length, ...csv);
  head[200 + csv.length] = 0;
  head[399] = 0x0A;
  return new Uint8Array([...head, ...L.flat(), ...A.flat(), ...P.flat(), ...recs, ...pool, ...(o.trailing || [])]);
}
const sj = (s: string) => [...Buffer.from(s, 'latin1')];
const cp932 = (hex: string) => [...Buffer.from(hex.replaceAll(' ', ''), 'hex')];
const ents = (doc: any) => doc.entities() as any[];

describe('JWK (DOS 版 Jw_cad の図形)', () => {
  test('線・円弧・点・文字を、実寸を縮尺の分母で割った用紙の mm で読む', async () => {
    const u8 = makeJwk({
      lines: [line(0, 0, 1800, 0), line(1800, 0, 1800, 600, 2, 3, 0x12)],
      arcs: [arc(900, 300, 100, 0, 0), arc(100, 100, 50, 283.5, 0)],
      points: [point(500, 500)],
      texts: [{ rec: ref => text(0, 700, 1000, 700, ref, 3), bytes: sj('ABC') }, { rec: ref => text(0, 900, 500, 900, ref, 2, 0x21), bytes: cp932('82 60 82 61') }],
      scale: '100', name: cp932('89 9f 93 fc 81 40 8c 9a 8b ef')   // 押入　建具
    });
    const doc: any = await JwkReader.parse(u8.buffer, 'a.jwk');
    const e = ents(doc);
    expect(doc.paperLayouts().length).toBe(0);
    const lines = e.filter(x => x instanceof CadLine);
    expect(lines.length).toBe(2);
    expect(lines[0].start().x).toBeCloseTo(0); expect(lines[0].end().x).toBeCloseTo(18);
    expect(lines[1].end().y).toBeCloseTo(6);
    expect(lines[1]._props.layerName).toBe('1-2');
    expect(lines[1]._props.penNumber).toBe(3);
    expect(e.filter(x => x instanceof CadCircle).length).toBe(1);
    const a = e.find(x => x instanceof CadArc);
    expect(a.radius()).toBeCloseTo(0.5);
    expect(a.startAngle()).toBeCloseTo(283.5, 3);
    expect(e.filter(x => x instanceof CadPoint).length).toBe(1);
    const t = e.filter(x => x instanceof CadText);
    expect(t.map(x => x.text())).toEqual(['ABC', 'ＡＢ']);
    // 字の大きさは始点と終点の長さから (間隔は 0 とみなす): "ABC" は 10 mm、"ＡＢ" は 5 mm
    expect(t[0].height()).toBeCloseTo(10 / 1.5);
    expect(t[1].height()).toBeCloseTo(2.5);
    expect(t[1]._props.layerName).toBe('2-1');
    const v = doc.header().variables;
    expect(v.$JWCPROFILE).toBe('jwk_sym_v1');
    expect(v.$JWKNAME).toBe('押入　建具');
    expect(v.$JWKSCALE).toBe('100');
    expect(doc._jww.groups.map((g: any) => g.scale)).toEqual([100, 100, 100]);
  });

  test('楕円 (扁平率 < 1、傾き) と、縮尺 1 の図形', async () => {
    const u8 = makeJwk({ arcs: [arc(0, 0, 10, 0, 0, { flat: 5000, tilt: 30 })], scale: '1' });
    const e = ents(await JwkReader.parse(u8.buffer));
    expect(e.length).toBe(1);
    expect(e[0] instanceof CadEllipse || e[0] instanceof CadArc || e[0] instanceof CadCircle).toBe(true);
  });

  test('数えた記録の後ろの余り (前のメモリの残り) は描かず、属性に出す', async () => {
    const u8 = makeJwk({ lines: [line(0, 0, 100, 0)], trailing: line(5, 5, 6, 6) });
    const doc: any = await JwkReader.parse(u8.buffer);
    expect(ents(doc).length).toBe(1);
    expect(doc.header().variables.$JWKTRAILING).toBe('22');
  });

  test('文字の番地が 0 から始まるもの (レールの図形) と、番地の合わないもの', async () => {
    const u8 = makeJwk({ texts: [{ rec: () => text(0, 0, 10, 0, 0), bytes: sj('X1') }, { rec: () => text(0, 10, 10, 10, 0x7fff0000), bytes: sj('Y2') }] });
    const t = ents(await JwkReader.parse(u8.buffer)).filter(x => x instanceof CadText);
    expect(t.map(x => x.text())).toEqual(['X1', 'X1']);   // 【変更 0.13871】番地の下位をそのまま使う (下位が 0 なら置き場の頭)
  });

  test('座標が数でない記録は飛ばして数える', async () => {
    ParseWarn.reset();
    const u8 = makeJwk({ lines: [line(0, 0, 1, 1), line(NaN, 0, 1, 1)] });
    expect(ents(await JwkReader.parse(u8.buffer)).length).toBe(1);
    expect(ParseWarn.count).toBe(1);
  });

  test('壊れたもの・違うものは断る', async () => {
    const ok = makeJwk({ lines: [line(0, 0, 1, 1)] });
    await expect(JwkReader.parse(ok.slice(0, 300).buffer)).rejects.toThrow(/400/);
    await expect(JwkReader.parse(ok.slice(0, 410).buffer)).rejects.toThrow(/短い/);
    const noLf = ok.slice(); noLf[399] = 0x20;
    await expect(JwkReader.parse(noLf.buffer)).rejects.toThrow(/改行/);
    const badCsv = ok.slice(); badCsv[200] = 0x41;
    await expect(JwkReader.parse(badCsv.buffer)).rejects.toThrow(/数字/);
    await expect(JwkReader.parse(enc('jw_cad(c)data' + ' '.repeat(500)).buffer)).rejects.toThrow(/jw_cad\(c\)sym/);
    expect(JwkReader.isJwk(ok)).toBe(true);
    expect(JwkReader.isJwk(enc('jw_cad(c)data'))).toBe(false);
  });

  // 手元の見本 (JWK_SAMPLES=<フォルダー>、下のフォルダーも見る)。全部が読め、図形の数が見出しの数 (座標の壊れたものを除く) と合うこと
  const dir = process.env.JWK_SAMPLES;
  test.skipIf(!dir)('手元の見本をすべて読む', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.jwk$/i.test(n)) files.push(p); } };
    walk(dir!);
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = [];
    let n = 0, texts = 0, trailing = 0;
    for (const p of files) {
      const u8 = new Uint8Array(fs.readFileSync(p));
      try {
        ParseWarn.reset();
        const h = JwkReader.readHeader(u8);
        const recs = JwkReader.readRecords(u8, h);
        const c = h.counts;
        if (recs.length + ParseWarn.count !== c.lines + c.arcs + c.points + c.texts) bad.push(p + ': 数が合わない');
        for (const r of recs) if (r.kind === 'text' && r.bytes > 0 && /\uFFFD/.test(r.content)) bad.push(p + ': 文字化け ' + r.content);
        const doc: any = await JwkReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
        if (!ents(doc).length && c.lines + c.arcs + c.points + c.texts) bad.push(p + ': 何も描かない');
        texts += c.texts; if (h.trailing) trailing++;
        n++;
      } catch (e: any) { bad.push(p + ': ' + e.message); }
    }
    console.log('JWK の見本', n, '件 (文字', texts, '・余りのあるもの', trailing, ')');
    expect(bad).toEqual([]);
  }, 120_000);
});

describe('JWK の文字の字送り', () => {
  test('縦書きは表の間隔を残して終点に合わせる (1.5〜30 mm の外は表の大きさ)', async () => {
    const vert = async (len: number) => {
      const t = (ref: number) => [...f32(0, 0, 0, -len), ...i32(ref), 3, 0, 0x20, 0];
      return ents(await JwkReader.parse(makeJwk({ texts: [{ rec: t, bytes: cp932('82 a0 82 a2') }], scale: '100' }).buffer)).find(x => x instanceof CadText) as any;
    };
    expect((await vert(850)).height()).toBeCloseTo(4);   // 8.5 mm = 2 字 × 4 + 間隔 0.5
    expect((await vert(100000)).height()).toBeCloseTo(3);
  });
  const one = async (len: number, str: string, preset = 3) => {
    const u8 = makeJwk({ texts: [{ rec: ref => text(0, 0, len, 0, ref, preset), bytes: sj(str) }], scale: '100' });
    return ents(await JwkReader.parse(u8.buffer)).find(x => x instanceof CadText) as any;
  };
  test('始点と終点の長さに字送りを合わせる。高さは幅と同じ', async () => {
    const t = await one(800, 'ABCD');   // 用紙の 8 mm、半角 4 字 = 全角 2 字分
    expect(t.height()).toBeCloseTo(4);   // 表の間隔は使わない
  });
  test('長さが無い・表の字の幅の 0.05 倍より短い・^ の指定がある文字は、文字種の表の大きさ', async () => {
    expect((await one(0, 'ABCD')).height()).toBeCloseTo(3);
    expect((await one(10, 'AB')).height()).toBeCloseTo(3);   // 0.1 mm < 3 × 0.05
    expect((await one(100000, 'AB')).height()).toBeCloseTo(1000);   // 上の限りは無い
    expect((await one(800, 'm^u2')).height()).toBeCloseTo(3);
  });
});
