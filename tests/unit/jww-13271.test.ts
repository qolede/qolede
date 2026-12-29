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
