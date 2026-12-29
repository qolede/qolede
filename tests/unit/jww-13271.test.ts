// 【追加 0.13271】画面で確かめた文字の描き方 (%%c・縦書きの半角・負の字間・Shift_JIS として正しくないバイト)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww';
import { ascii, buf, header, newClass, text, w } from './jww-make';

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
