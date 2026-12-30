// 【追加 0.3143】一太郎のシートの予備の読み方 (DOCS_ は 16 進、名前は格納庫の番号で当てる) と、途中で切れたファイルの知らせ (cfb の short)
import { describe, expect, test } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/common/cfb';
import { readJtdSheets } from '../../src/office-core/jtd/read';

const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const utf16 = (s: string) => [...s].flatMap(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);

describe('一太郎のシートの予備の読み方', () => {
  // SheetInfo の無い文書 (sheetsByInfo が読めず、予備の読み方になる)。DocItemInfo の並びと格納庫の番号の順はわざと逆にする
  const item = (name: string, id: number) => [...le32(0), ...le32(name.length), ...utf16(name), ...le32(id), ...new Array(26).fill(0)];
  const items = new Uint8Array([...le32(2), ...item('十番目', 10), ...item('一番目', 1)]);
  const text = (s: string) => new Uint8Array(utf16(s));
  const fake: Cfb = {
    has: () => false, names: () => [], stream: () => null,
    sub: (...n: string[]) => n.join('/') === 'ObjectSheets/DocSheet' ? ['DocItemInfo', 'DOCS_000A', 'DOCS_0001'] : [],
    at: (...n: string[]) => {
      const p = n.join('/');
      if (p === 'ObjectSheets/DocSheet/DocItemInfo') return items;
      if (p === 'ObjectSheets/DocSheet/DOCS_000A/DocumentText') return text('A');
      if (p === 'ObjectSheets/DocSheet/DOCS_0001/DocumentText') return text('1');
      return null;
    }
  };
  test('16 進の DOCS_000A も拾い、番号の順に並べ、名前は番号で当てる', () => {
    const r = readJtdSheets(fake)!;
    expect(r.sheets.map(s => [s.dir ?? null, s.name])).toEqual([[null, 'Sheet1'], ['DOCS_0001', '一番目'], ['DOCS_000A', '十番目']]);
  });
});

describe('途中で切れた複合文書', () => {
  // 512 バイトのセクタ。0 = FAT、1 = 目次、2〜17 = 8 KB の流れ DocumentText
  const build = () => {
    const sec = (b: number[]) => { const a = b.slice(0, 512); while (a.length < 512) a.push(0); return a; };
    const head = new Array(512).fill(0);
    [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((v, i) => { head[i] = v; });
    const put = (o: number, b: number[]) => b.forEach((v, i) => { head[o + i] = v; });
    put(24, [0x3e, 0, 3, 0, 0xfe, 0xff, 9, 0, 6, 0]);
    put(44, le32(1)); put(48, le32(1)); put(56, le32(4096)); put(60, le32(0xfffffffe)); put(68, le32(0xfffffffe));
    put(76, le32(0));
    for (let i = 1; i < 109; i++) put(76 + i * 4, le32(0xffffffff));
    const fat: number[] = [0xfffffffd, 0xfffffffe];
    for (let s = 2; s < 17; s++) fat.push(s + 1);
    fat.push(0xfffffffe);
    while (fat.length < 128) fat.push(0xffffffff);
    const ent = (name: string, type: number, child: number, start: number, size: number) => {
      const e = new Array(128).fill(0), n = utf16(name + '\0');
      n.forEach((v, i) => { e[i] = v; });
      e[64] = n.length; e[66] = type;
      [...le32(0xffffffff), ...le32(0xffffffff), ...le32(child)].forEach((v, i) => { e[68 + i] = v; });
      le32(start).forEach((v, i) => { e[116 + i] = v; });
      le32(size).forEach((v, i) => { e[120 + i] = v; });
      return e;
    };
    const dir = [...ent('Root Entry', 5, 1, 0xfffffffe, 0), ...ent('DocumentText', 2, 0xffffffff, 2, 8192)];
    const data = new Array(8192).fill(0x41);
    return new Uint8Array([...head, ...sec(fat.flatMap(le32)), ...sec(dir), ...data]);
  };
  test('切れていなければ short は空', () => {
    const c = readCfb(build().buffer);
    expect(c.stream('DocumentText')!.length).toBe(8192);
    expect(c.short!()).toEqual([]);
  });
  test('流れの途中で切れたら、その名前を返す', () => {
    const b = build().slice(0, 512 * 3 + 5000);
    const c = readCfb(b.buffer);
    c.stream('DocumentText');
    expect(c.short!()).toEqual(['DocumentText']);
  });
  test('目次の前で切れたら、切れていると書いて断る', () => {
    const b = build().slice(0, 512 * 2);
    expect(() => readCfb(b.buffer)).toThrow(/途中で切れていて、目次がありません/);
  });
});
