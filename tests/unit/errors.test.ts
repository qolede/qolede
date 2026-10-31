// @vitest-environment happy-dom
// 【追加 0.563】エラーの種類 (src/common/errors.ts) の試験。文言と name は Error と同じで、種類だけが増える。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { FormatError, UserError } from '../../src/common/errors';
import { ZipReader } from '../../src/common/zip';
import { PointRead } from '../../src/app/30-point-read';
import { OfficeError } from '../../src/office-core/00-prelude';

describe('型', () => {
  test('name と message は Error と同じ', () => {
    for (const C of [UserError, FormatError]) {
      const e = new C('文言');
      expect(e).toBeInstanceOf(Error);
      expect(e.name).toBe('Error');
      expect(e.message).toBe('文言');
      expect(String(e)).toBe('Error: 文言');
    }
    expect(new UserError('a')).not.toBeInstanceOf(FormatError);
  });
  test('OfficeError は UserError の仲間で、instanceof の見分けは今までどおり', () => {
    const e = new OfficeError('a');
    expect(e).toBeInstanceOf(OfficeError);
    expect(e).toBeInstanceOf(UserError);
    expect(new UserError('a')).not.toBeInstanceOf(OfficeError);
  });
  test('Object.assign で印を付けても種類と文言は残る', () => {
    const e = Object.assign(new UserError('a'), { tooLarge: true });
    expect(e).toBeInstanceOf(UserError);
    expect(e.tooLarge).toBe(true);
  });
});

describe('当てた throw', () => {
  const file = (name: string, body = 'x') => new File([body], name);
  test('形式の誤りは FormatError、文言はそのまま', async () => {
    const e = await PointRead.read(file('a.las', 'x'.repeat(300))).catch(x => x);
    expect(e).toBeInstanceOf(FormatError);
    expect(e.message).toBe('LAS ファイルではありません (先頭が LASF ではない)');
  });
  test('対応していない形式は UserError、文言はそのまま', async () => {
    const e = await PointRead.read(file('a.abc')).catch(x => x);
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe('対応していない点群の形式です');
  });
  test('ZIP の読めないものは FormatError', () => {
    let e: any = null;
    try { ZipReader.listEntries(new Uint8Array(30).buffer); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(FormatError);
    expect(e.message).toBe('ZIP 書庫として読めませんでした (終端レコードがありません)。');
  });
  test('点群と ZIP の throw の種類ごとの数', () => {
    const count = (p: string) => {
      const code = fs.readFileSync(p, 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
      return { user: (code.match(/new UserError\(/g) || []).length, format: (code.match(/new FormatError\(/g) || []).length, plain: (code.match(/new Error\(/g) || []).length };
    };
    expect(count('src/app/30-point-read.ts')).toMatchSnapshot();
    expect(count('src/common/zip.ts')).toMatchSnapshot();
  });
});
