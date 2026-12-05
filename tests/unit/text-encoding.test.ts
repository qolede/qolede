// 【追加 0.850】文字コードの見分けの部品 (src/common/text-encoding.ts) の試験。リファクタリング提案 N4。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { bomEncoding, xmlDeclEncoding } from '../../src/common/text-encoding';

const b = (...a: number[]) => new Uint8Array(a);

describe('BOM', () => {
  test('UTF-8・UTF-16LE・UTF-16BE の BOM を見分ける', () => {
    expect(bomEncoding(b(0xEF, 0xBB, 0xBF, 0x41))).toBe('utf-8');
    expect(bomEncoding(b(0xFF, 0xFE, 0x41, 0))).toBe('utf-16le');
    expect(bomEncoding(b(0xFE, 0xFF, 0, 0x41))).toBe('utf-16be');
  });
  test('BOM が無い・短すぎるときは null', () => {
    expect(bomEncoding(b(0x3C, 0x3F))).toBeNull();
    expect(bomEncoding(b(0xEF, 0xBB))).toBeNull();
    expect(bomEncoding(b())).toBeNull();
  });
});

describe('XML 宣言の encoding', () => {
  test('宣言の中の encoding を読む。単一引用符・前の空白・大文字小文字の違いも', () => {
    expect(xmlDeclEncoding('<?xml version="1.0" encoding="Shift_JIS"?><a/>')).toBe('Shift_JIS');
    expect(xmlDeclEncoding("\n  <?xml version='1.0' encoding='utf-8' ?>")).toBe('utf-8');
    expect(xmlDeclEncoding('<?XML version="1.0" ENCODING = "EUC-JP"?>')).toBe('EUC-JP');
  });
  test('宣言の外の encoding="…" (普通の属性) は見ない (0.653 のレビューの X39)', () => {
    expect(xmlDeclEncoding('<?xml version="1.0"?><x encoding="Shift_JIS"/>')).toBeNull();
    expect(xmlDeclEncoding('<root encoding="Shift_JIS"/>')).toBeNull();
    expect(xmlDeclEncoding('text <?xml version="1.0" encoding="utf-8"?>')).toBeNull();
  });
  test('宣言に encoding が無ければ null', () => {
    expect(xmlDeclEncoding('<?xml version="1.0" standalone="yes"?>')).toBeNull();
    expect(xmlDeclEncoding('')).toBeNull();
  });
});

test('集めた所に、BOM と宣言の確かめの書き写しが残っていない', () => {
  for (const f of ['src/app/delivery/file-kinds.ts', 'src/app/formats/text/text-view.ts', 'src/app/shell/file-info.ts']) {
    const s = fs.readFileSync(f, 'utf8');
    expect(s.includes('u8[0] === 0xEF && u8[1] === 0xBB'), f).toBe(false);
    expect(/<\\\?xml\\b\[\^\?\]\*\?\\bencoding/.test(s), f).toBe(false);
  }
});