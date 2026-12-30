// 【追加 0.1032】JWW の文字コード (G4)。図面ごとに CP932 か UTF-8 (Wine の Jw_cad) かを見分ける。ezjww (MIT) の読み方と同じ。
import { JwwBinaryReader, prefersUtf8, utf8Prefix } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadText, ParseWarn } from '../../src/cad-engine/common/model';
import { ascii, base, buf, cs, d, dw, header, line, newClass, w } from './jww-make';

const utf8 = (s: string) => Array.from(new TextEncoder().encode(s));
// Shift_JIS のバイト (TextEncoder は Shift_JIS を書けないので手で)
const SJ: Record<string, number[]> = {
  '女子便所': [0x8F, 0x97, 0x8E, 0x71, 0x95, 0xD6, 0x8F, 0x8A],
  'ＭＳ ゴシック': [0x82, 0x6C, 0x82, 0x72, 0x20, 0x83, 0x53, 0x83, 0x56, 0x83, 0x62, 0x83, 0x4E],
  'ﾒｰ': [0xD2, 0xB0],
};
test('手で書いた Shift_JIS のバイトが正しい', () => {
  for (const k of Object.keys(SJ)) expect(new TextDecoder('shift_jis').decode(Uint8Array.from(SJ[k]))).toBe(k);
});
/** 文字の図形 (書体名・中身はバイトのまま) */
const moji = (font: number[], s: number[], x = 0) => [...base(), ...d(x), ...d(0), ...d(x + 10), ...d(0), ...dw(0), ...d(2.5), ...d(2.5), ...d(0), ...d(0), ...cs(font), ...cs(s)];
/** 線 1 本・文字いくつか・部分図 1 つ (名前はバイトのまま) */
function drawing(texts: Array<[number[], number[]]>, blockName: number[] = ascii('B')) {
  const b = [...header(), ...w(1 + texts.length), ...newClass('CDataSen'), ...line(0, 0, 100, 100)];
  texts.forEach(([f, s], i) => b.push(...(i === 0 ? newClass('CDataMoji') : w(0x8003)), ...moji(f, s, i * 20)));
  b.push(...w(1), ...newClass('CDataList'), ...base(), ...dw(1), ...dw(0), ...dw(0), ...cs(blockName), ...w(1), ...w(0x8001), ...line(0, 0, 1, 1));
  return buf(b);
}
const textOf = (doc: any) => [...(doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities)]
  .filter((e: any) => e instanceof CadText).map((t: any) => t.text());

describe('G4 図面ごとの文字コード', () => {
  test('UTF-8 の文字列 (Wine の Jw_cad) は UTF-8 で読む', async () => {
    const doc: any = await JwwReader.parse(drawing([[utf8('ＭＳ ゴシック'), utf8('女子便所')]], utf8('図形')));
    expect(textOf(doc)).toEqual(['女子便所']);
    expect(doc._blocks['図形']).toBeDefined();
    expect(doc.header().variable('$JWWTEXTENC')).toBe('UTF-8');
  });
  test('書体名だけ CP932 (Wine の Jw_cad が自分の表から写す) でも UTF-8 と見分け、書体名は CP932 で読む', async () => {
    const doc: any = await JwwReader.parse(drawing([[SJ['ＭＳ ゴシック'], utf8('女子便所')]], utf8('図形')));
    expect(textOf(doc)).toEqual(['女子便所']);
    expect(JSON.stringify(doc._entities.concat(...(doc._paperLayouts || []).map((p: any) => p.entitiesArr)))).toContain('ＭＳ ゴシック');
    expect(doc._blocks['図形']).toBeDefined();
  });
  test('CP932 の図面は CP932 のまま', async () => {
    const doc: any = await JwwReader.parse(drawing([[SJ['ＭＳ ゴシック'], SJ['女子便所']]], SJ['女子便所']));
    expect(textOf(doc)).toEqual(['女子便所']);
    expect(doc._blocks['女子便所']).toBeDefined();
    expect(doc.header().variable('$JWWTEXTENC')).toBeUndefined();
  });
  test('UTF-8 にもなる Shift_JIS の文字列 (半角カナ ﾒｰ) を化かさない (0.1031 までは 1 文字列ずつ UTF-8 を先に試した)', async () => {
    const doc: any = await JwwReader.parse(drawing([[ascii('MS Gothic'), SJ['ﾒｰ']]]));
    expect(textOf(doc)).toEqual(['ﾒｰ']);
  });
  test('UTF-8 の図面で、終わりで切れた文字は捨てる (固定の長さの領域から写した名前)', async () => {
    const cut = utf8('女子便所').slice(0, 11);   // 「所」の 3 バイトのうち 2 バイト
    const doc: any = await JwwReader.parse(drawing([[ascii('MS Gothic'), utf8('女子便所')], [ascii('MS Gothic'), cut]]));
    expect(textOf(doc)).toEqual(['女子便所', '女子便']);
  });
  test('終わりの NUL は除く', async () => {
    const doc: any = await JwwReader.parse(drawing([[ascii('MS Gothic'), [...ascii('ABC'), 0, 0]]]));
    expect(textOf(doc)).toEqual(['ABC']);
  });
  test('読み直しても読み飛ばしの数を 2 回数えない', async () => {
    ParseWarn.reset();
    const b = new Uint8Array(drawing([[utf8('ＭＳ ゴシック'), utf8('女子便所')]]));
    await JwwReader.parse(b.buffer);
    const once = ParseWarn.count;
    expect(once).toBeGreaterThan(0);   // 見出しの短い試験の図面なので、色の表の読み飛ばしが 1 つある
    ParseWarn.reset();
    const c = new Uint8Array(drawing([[ascii('MS Gothic'), ascii('A')]]));
    await JwwReader.parse(c.buffer);
    expect(ParseWarn.count).toBe(once);
  });
});

describe('UTF-8 らしさの数え方 (ezjww の EncodingEvidence と同じ)', () => {
  const evOf = (strs: number[][]) => {
    const r = new JwwBinaryReader(buf(strs.flatMap(s => cs(s))));
    for (let i = 0; i < strs.length; i++) r.readCString();
    return r.ev;
  };
  test('女子 (2 文字・CP932 で読めない所 1 つ) は UTF-8', () => {
    const ev = evOf([utf8('女子')]);
    expect(ev).toMatchObject({ nonAscii: 1, utf8Valid: 1, seq: 2 });
    expect(ev.anomalies).toBeGreaterThan(0);
    expect(prefersUtf8(ev)).toBe(true);
  });
  test('偶然 UTF-8 になる短い CP932 の文字列 1 つでは UTF-8 にしない', () => {
    const ev = evOf([SJ['ﾒｰ']]);
    expect(ev).toEqual({ nonAscii: 1, utf8Valid: 1, seq: 1, anomalies: 0 });
    expect(prefersUtf8(ev)).toBe(false);
  });
  test('1 つでも UTF-8 でない文字列があれば CP932', () => expect(prefersUtf8(evOf([utf8('女子便所'), SJ['女子便所']]))).toBe(false));
  test('ASCII だけなら CP932', () => expect(prefersUtf8(evOf([ascii('abc')]))).toBe(false));
  test('書体名 (system) は数えない', () => {
    const r = new JwwBinaryReader(buf(cs(utf8('女子便所'))));
    r.readCString(true);
    expect(r.ev.nonAscii).toBe(0);
  });
  test('UTF-8 の正しさ (重複表現・サロゲート・範囲外は誤り、終わりで切れたものは前まで)', () => {
    const u = (a: number[]) => utf8Prefix(Uint8Array.from(a));
    expect(u([0x41, 0xE3, 0x81, 0x82])).toBe(4);
    expect(u([0x41, 0xE3, 0x81])).toBe(1);
    expect(u([0xE3, 0x81])).toBe(-1);
    expect(u([0xC0, 0x80])).toBe(-1);
    expect(u([0xED, 0xA0, 0x80])).toBe(-1);
    expect(u([0xF4, 0x90, 0x80, 0x80])).toBe(-1);
    expect(u([0xE0, 0x80, 0x80])).toBe(-1);
    expect(u([0xF0, 0x9F, 0x98, 0x80])).toBe(4);
  });
});
