// @vitest-environment happy-dom
// 【追加 0.563】エラーの種類 (src/common/errors.ts) の試験。文言と name は Error と同じで、種類だけが増える。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { FormatError, UserError } from '../../src/common/errors';
import { ZipReader } from '../../src/common/archive/zip';
import { PointRead } from '../../src/app/formats/points/point-read';
import { OfficeError } from '../../src/office-core/common/prelude';
import { DwgReader, JwwReader } from '../../src/cad-engine/index';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { checkTiffMemory } from '../../src/tiff/check-memory';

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

describe('Worker をまたぐ所 (0.567)', () => {
  // Worker は message (TIFF は code も) だけを postMessage で渡す。クラスは渡らないので、画面の側の見分けはこれまでどおり
  test('TIFF の code と文言は変わらない', () => {
    const big = (() => { try { checkTiffMemory(0, 20000, 20000, null, null); } catch (e) { return e as any; } return null; })();
    expect(big).toBeInstanceOf(UserError);
    expect(big.code).toBe('TIFF_SIZE_LIMIT');
    expect(big.name).toBe('Error');
    expect(big.message).toContain('このビューワで原寸に展開できるのは 1.2 億画素までです');   // 【変更 0.688】「百万画素」から「億画素」の書き方に
    const skip = (() => { try { checkTiffMemory(500 * 1024 * 1024, 100, 100, 256, null); } catch (e) { return e as any; } return null; })();
    expect(skip.code).toBe('TIFF_THUMB_SKIPPED');
    expect(skip.message).toBe('大きい画像のため縮小画像を省略しました (100×100)。');
  });
  test('TIFF の形式の誤りは FormatError、BigTIFF は読む (0.870 から。0.869 までは UserError で断っていた)', () => {
    const err = (b: number[]) => { try { TiffDecoder.listPages(new Uint8Array(b).buffer); } catch (e) { return e as Error; } return null; };
    expect(err([1, 2])).toBeInstanceOf(FormatError);
    expect(err([1, 2])?.message).toBe('TIFFとして短すぎます。');
    // 中身の無い BigTIFF の頭は、例外にならずページ 0 件 (自前の decode が「ページ(IFD)が見つかりません」と断る)
    expect(err([0x49, 0x49, 43, 0, 8, 0, 0, 0])).toBeNull();
    expect(TiffDecoder.listPages(new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0]).buffer)).toEqual([]);
    expect(UserError).toBeTruthy();
  });
  test('CAD の文言もそのまま (【変更 0.1301】日本語にした)', async () => {
    const e = await Promise.resolve().then(() => JwwReader.parse(new TextEncoder().encode('NotJww..xxxxxxxxxxxx').buffer, 'a.jww')).catch(x => x);
    expect(e.message).toBeTruthy();
    const d = await Promise.resolve().then(() => DwgReader.parse(new ArrayBuffer(2), 'a.dwg')).catch(x => x);
    expect(d).toBeInstanceOf(FormatError);
    expect(d.message).toBe('DWG ファイルとしては小さすぎます (6 バイト未満)');
  });
  test('当てた後も、文言で比べている所は無い', () => {
    const files = ['sxf/p21', 'dwg/reader', 'dwg/r2004', 'dwg/r2007', 'dwg/r2010', 'dwg/bits', 'sxf/zip', 'jww/reader'].map(n => 'src/cad-engine/' + n + '.ts');
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/\.message\s*(===|!==|==)|instanceof Error\b/);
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
    // 【変更 0.1131】数をこの中に書く。0.1130 までは toMatchSnapshot で、__snapshots__ はリポジトリに入れない (.gitignore) ので、
    //   作業ツリーごとの古い控え (0.1118 で ZIP の数が 9・12 → 11・14 に増える前) と比べて落ちていた。投げる所を足したらここも直す
    expect(count('src/app/formats/points/point-read.ts')).toEqual({ user: 17, format: 28, plain: 0 });   // 【変更 0.11971】使っていなかった LZF の展開を消した (format −4)   // 【変更 0.10977】E57 の XML の見出しを e57.rs に移した (user −1・format −1、文言は同じ)   // 【変更 0.10976】PLY・PCD の見出しの確かめを rust/kernels (pts_text_head.rs) に移し、部品の結果の誤りを投げる所を 1 つに (format −6、文言は同じ)   // 【変更 0.10011】LAZ を laz-rs に (波形の点形式を断らない user −1、表の無い LAZ の上限の文を 1 つに user −1、記録の長さ・塊の表・表の数 format +3)   // 【変更 0.9781】部品で LZF を展開する所 (Sampler.lzfRecords) の壊れ +1   // 【変更 0.3911】点形式 4・5・9・10 の LAZ (user +1)   // 【変更 0.1712】全部が除外の印の点 +1   // 【変更 0.1427】PLY の前の要素 (0.1424)・E57 の写真 (0.1426) で user 17→19・format 30→34
    expect(count('src/common/archive/zip.ts')).toEqual({ user: 10, format: 17, plain: 0 });   // 【変更 0.12102】BZip2 などの展開の誤り (user +1・format +3)   // 【変更 0.9962】目次の読みを rust/kernels (zip_toc.rs) に移し、ZIP64 の誤りを投げる所が 5→2 (文言は同じ、user −3)   // 【変更 0.9591】extractPrefix の暗号化 (user +1)
    expect(count('src/tiff/tiff-decoder.ts')).toEqual({ user: 40, format: 25, plain: 0 });   // 【変更 0.12651】SGILog・複素数・JPEG 2000 の断りと壊れ (user +7・format +6)   // 【変更 0.12361】JBIG・JBIG2 が読めない理由 (format +1)   // 【変更 0.11946】旧方式の JPEG の見出しを ojpeg.rs に移した (format −3、文言は同じ)   // 【変更 0.8521】JPEG XL 圧縮 (面順次・部品が無い user +2、寸法が合わない format +1)   // 【変更 0.7972】12 ビット・可逆・印の無い CMYK の JPEG を読むようにした (user −3)   // 【変更 0.3861】ブラウザーが JPEG を解けない +1
  });
});
