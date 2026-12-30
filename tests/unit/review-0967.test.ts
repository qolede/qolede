// @vitest-environment happy-dom
// 【追加 0.967】6 回目のコード全体レビュー (0.966 = 00882eb が対象) の直しを確かめる。指摘と採否は reports の外 (共有フォルダーの review-0967/)。
//   M-1 名前が管理ファイルの形の XML は 64 MB まで管理ファイルとして読む (写真 3 万枚の PHOTO.XML は約 22 MB で、0.966 までは 16 MB で切った)
//   D-1 簡易整合確認: XML 宣言・encoding が無い、encoding="UTF-16"、宣言は Shift_JIS で BOM がある、も知らせる
//   D-2 簡易整合確認: 機種依存文字を JIS X 0208 に無い字で見る (髙・﨑・№・℡・∑・〝・Shift_JIS で書けない字)
//   D-3 簡易整合確認: 大きすぎて読まなかった管理ファイルを知らせる
import { beforeAll, describe, expect, test } from 'vitest';
import { MGMT_XML_BYTES, SPEC_XML_BYTES, XML_META_BYTES } from '../../src/common/limits';
import { machineDependentChar, specCheck } from '../../src/common/delivery/spec-check';
import type { SpecXml } from '../../src/common/delivery/spec-check';

// delivery/folder-scan は、読み込むときに画面の部品 (#loading-status) を探すので、置いてから読み込む
let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  F = await import('../../src/app/delivery/folder-scan');
});

describe('M-1 大きな管理ファイル', () => {
  const big = (path: string, head: string, size: number) => {
    const body = new Uint8Array(size);
    body.fill(0x20);
    body.set(new TextEncoder().encode(head));
    const f = new File([body], path.split('/').pop()!) as File & { customPath?: string };
    f.customPath = path;
    return f;
  };
  const PHOTO = '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n<photodata>';
  const n = XML_META_BYTES + 1024 * 1024;   // 16 MB を少し超える
  test('上限は 16 MB (ふつうの XML) と 64 MB (管理ファイルの形)', () => {
    expect(XML_META_BYTES).toBe(16 * 1048576);
    expect(MGMT_XML_BYTES).toBe(64 * 1048576);
    expect(SPEC_XML_BYTES).toBe(MGMT_XML_BYTES);
  });
  test('PHOTO/PHOTO.XML・INDEX_C.XML は 16 MB を超えても読む', async () => {
    expect(await F.metaXmlTooLarge(big('工事/PHOTO/PHOTO.XML', PHOTO, n))).toBe(false);
    expect(await F.metaXmlTooLarge(big('工事/INDEX_C.XML', '<?xml version="1.0"?><constdata>', n))).toBe(false);
  });
  test('管理ファイルの形でない名前・先頭が LandXML のもの・64 MB を超えるものは今までどおり読まない', async () => {
    expect(await F.metaXmlTooLarge(big('工事/ICON/MODEL.XML', PHOTO, n))).toBe(true);
    expect(await F.metaXmlTooLarge(big('工事/LANDXML/LANDXML.XML', '<?xml version="1.0"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2">', n))).toBe(true);
    const huge = { size: MGMT_XML_BYTES + 1, name: 'PHOTO.XML', customPath: '工事/PHOTO/PHOTO.XML' } as any;
    expect(await F.metaXmlTooLarge(huge)).toBe(true);
  });
  test('16 MB 以下はどれも読む', async () => {
    expect(await F.metaXmlTooLarge(big('工事/ICON/MODEL.XML', '<LandXML>', 1000))).toBe(false);
  });
});

describe('D-2 機種依存文字', () => {
  test('IBM 拡張文字・NEC 特殊文字の残り・Shift_JIS で書けない字', () => {
    expect(machineDependentChar('髙橋建設')).toBe('髙');
    expect(machineDependentChar('山﨑')).toBe('﨑');
    for (const ch of ['№', '℡', '∑', '∮', '∟', '⊿', '〝', '〟', '𠮷', '✓', 'ü']) expect(machineDependentChar('a' + ch + 'b')).toBe(ch);
    expect(machineDependentChar('ガードレール①')).toBe('①');   // 今までの範囲 (丸数字など) も今までどおり
  });
  test('JIS X 0208 の字・ASCII・半角カナは機種依存文字にしない', () => {
    expect(machineDependentChar('工事写真 No.120+15.0 左 ～〜−－‐―…℃∥‖＼￥¥ー々〆ヶ・　「」【】※〒≒≡∫√⊥∠∵∩∪')).toBe('');
    expect(machineDependentChar('ｶﾞｰﾄﾞﾚｰﾙ')).toBe('');   // 半角カナは HANKANA で別に知らせる
    expect(machineDependentChar('abc\t\n<>&')).toBe('');
  });
});

describe('D-1・D-2・D-3 簡易整合確認', () => {
  const files = ['工事/INDEX_C.XML', '工事/PHOTO/PHOTO.XML', '工事/PHOTO/PIC/P0000001.JPG', '工事/MEET/MEET.XML'];
  const run = (xmls: SpecXml[], unread?: { path: string; why: string }[]) =>
    specCheck({ files, xmls, dtds: new Map(), knownFolders: new Set(['PHOTO', 'PIC', 'MEET']), unread }).findings;
  const msgs = (fs: ReturnType<typeof run>, path: string) => fs.filter(f => f.path === path).map(f => f.level + ' ' + f.msg);
  const INDEX = '<constdata><基礎情報><適用要領基準>土木202603-01</適用要領基準></基礎情報><受注者名>髙橋建設</受注者名></constdata>';
  test('XML 宣言が無い・encoding が無い・UTF-16 の宣言・Shift_JIS の宣言で BOM がある', () => {
    const fs = run([
      { path: '工事/INDEX_C.XML', text: INDEX, encoding: null },
      { path: '工事/PHOTO/PHOTO.XML', text: '<?xml version="1.0"?>\n<photodata></photodata>', encoding: null },
      { path: '工事/MEET/MEET.XML', text: '<?xml version="1.0" encoding="utf-16"?>\n<meetdata></meetdata>', encoding: null },
    ]);
    expect(msgs(fs, '工事/INDEX_C.XML')).toContain('warn XML 宣言 (<?xml version="1.0" encoding="Shift_JIS"?>) がありません');
    expect(msgs(fs, '工事/PHOTO/PHOTO.XML')).toContain('warn XML 宣言に文字コード (encoding) が書かれていません (XML の決まりでは UTF-8 とみなされます)');
    expect(msgs(fs, '工事/MEET/MEET.XML')).toContain('warn 文字コードの宣言が Shift_JIS ではありません (utf-16)');
    const fb = run([{ path: '工事/INDEX_C.XML', text: '<?xml version="1.0" encoding="Shift_JIS"?>' + INDEX, encoding: 'Shift_JIS', bom: 'utf-8' }]);
    expect(msgs(fb, '工事/INDEX_C.XML')).toContain('warn 宣言は Shift_JIS ですが、先頭に UTF-8 の BOM があります (中身は UTF-8)');
  });
  test('Shift_JIS の宣言で BOM が無ければ、文字コードの指摘は出ない', () => {
    const fs = run([{ path: '工事/INDEX_C.XML', text: '<?xml version="1.0" encoding="Shift_JIS"?>' + INDEX, encoding: 'Shift_JIS', bom: null }]);
    expect(msgs(fs, '工事/INDEX_C.XML').some(m => /文字コード|BOM|XML 宣言/.test(m))).toBe(false);
  });
  test('管理ファイルの項目の 髙 を機種依存文字として知らせる', () => {
    const fs = run([{ path: '工事/INDEX_C.XML', text: '<?xml version="1.0" encoding="Shift_JIS"?>' + INDEX, encoding: 'Shift_JIS' }]);
    expect(msgs(fs, '工事/INDEX_C.XML')).toContain('warn <受注者名> に機種依存文字があります (「髙」)');
  });
  test('読まなかった管理ファイルを知らせる (成果品の外のものは出さない)', () => {
    const fs = run([{ path: '工事/INDEX_C.XML', text: '<?xml version="1.0" encoding="Shift_JIS"?>' + INDEX, encoding: 'Shift_JIS' }],
      [{ path: '工事/PHOTO/PHOTO.XML', why: '70 MB。64 MB までを読みます' }, { path: 'よそ/PHOTO/PHOTO.XML', why: '70 MB' }]);
    expect(msgs(fs, '工事/PHOTO/PHOTO.XML')).toEqual(['warn 管理ファイルを簡易整合確認で読んでいません (70 MB。64 MB までを読みます)。この管理ファイルの項目と、書かれたファイルの有無は見ていません']);
    expect(fs.some(f => f.path.startsWith('よそ/'))).toBe(false);
  });
});
