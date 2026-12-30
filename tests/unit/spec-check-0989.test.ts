// @vitest-environment happy-dom
// 【追加 0.989】簡易整合確認: 直し方・INDEX_C の整合・管理ファイルの名前の打ち間違い。【追加 0.989】フォルダの中身 (0 件・形式・書庫)
import { describe, expect, test } from 'vitest';
import { fiscalYear, fixFor, indexTypos, specCheck } from '../../src/common/delivery/spec-check';

const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
const index = (inner: string) => x('R/INDEX_C.XML', '<constdata DTD_version="08"><基礎情報><適用要領基準>土木202603-01</適用要領基準></基礎情報>' + inner + '<メディア番号>1</メディア番号><メディア総枚数>1</メディア総枚数></constdata>');
const run = (files: string[], xmls = [index('')]) => specCheck({ files, xmls, dtds: new Map(), knownFolders: new Set(['PHOTO', 'PIC', 'DRA', 'DRAWINGF', 'PLAN', 'MEET']) });
const msgs = (files: string[], xmls?: ReturnType<typeof x>[], path?: string) =>
  run(files, xmls).findings.filter(f => !path || f.path === path).map(f => f.level + ' ' + f.msg);

describe('INDEX_C の整合', () => {
  const at = (inner: string) => msgs(['R/INDEX_C.XML'], [index(inner)], 'R/INDEX_C.XML').filter(m => !/^(info|warn) (適用|DOCTYPE)/.test(m));
  test('工期の前後', () => {
    expect(at('<工期開始日>2026-04-01</工期開始日><工期終了日>2026-03-31</工期終了日>')).toContain('error 工期の始まり (2026-04-01) が終わり (2026-03-31) より後になっています');
    expect(at('<工期開始日>2026-04-01</工期開始日><工期終了日>2026-04-01</工期終了日>')).toEqual([]);
  });
  test('住所コード・発注者コードの桁', () => {
    const f = at('<住所コード>1520</住所コード><発注者コード>12345678</発注者コード>');
    expect(f).toContain('warn <住所コード> 「1520」 が 5 桁の数字ではありません');
    expect(f.some(m => m.includes('発注者コード'))).toBe(false);
  });
  test('発注年度は工期の始まりの年度 (1〜3 月は前の年) と比べ、注意にとどめる', () => {
    expect(at('<発注年度>2025</発注年度><工期開始日>2026-03-15</工期開始日>')).toEqual([]);
    expect(at('<発注年度>2026</発注年度><工期開始日>2026-03-15</工期開始日>')).toContain('warn <発注年度> 2026 が、工期の始まり (2026-03-15) の年度 (2025 年度) と違います');
    expect(fiscalYear('２０２５年度')).toBe(2025);
    expect(fiscalYear('令和7年度')).toBe(null);
  });
  test('境界座標: 7 桁・60 進・西 ≦ 東・南 ≦ 北・日本の範囲', () => {
    const c = (w: string, e: string, s: string, n: string) => at('<境界座標情報><西側境界座標経度>' + w + '</西側境界座標経度><東側境界座標経度>' + e + '</東側境界座標経度><南側境界座標緯度>' + s + '</南側境界座標緯度><北側境界座標緯度>' + n + '</北側境界座標緯度></境界座標情報>');
    expect(c('1390000', '1390100', '0370000', '0370100')).toEqual([]);
    expect(c('139000', '1390100', '0370000', '0370100')).toContain('warn <西側境界座標経度> 「139000」 が 7 桁の数字 (度 3 桁・分 2 桁・秒 2 桁) ではありません');
    expect(c('1397000', '1390100', '0370000', '0370100')).toContain('error <西側境界座標経度> 「1397000」 の分か秒が 60 以上です');
    expect(c('1390200', '1390100', '0370000', '0370100')).toContain('error 西側境界座標経度 (1390200) が東側境界座標経度 (1390100) より東になっています');
    expect(c('1390000', '1390100', '0370200', '0370100')).toContain('error 南側境界座標緯度 (0370200) が北側境界座標緯度 (0370100) より北になっています');
    expect(c('0370000', '0370100', '1390000', '1390100').filter(m => m.includes('おおよその範囲')).length).toBe(4);
    expect(c('9999999', '9999999', '9999999', '9999999')).toEqual([]);
    // 【追加 0.6731】8 桁の 99999999 (要領によっては該当なしをこう書く) も不明として見ない
    expect(c('99999999', '99999999', '99999999', '99999999')).toEqual([]);
  });
});

describe('管理ファイルの名前の打ち間違い', () => {
  test('INDEX_C.XLM などを拾い、INDEX_C.XML があるフォルダでは拾わない', () => {
    expect(indexTypos(['A/INDEX_C.XLM', 'B/INDEX-C.XML', 'C/INDEX_C.XML', 'C/INDEX_C.BAK', 'D/INDEXC.XML.TXT', 'E/INDEX_C.PDF']).map(t => t.path))
      .toEqual(['A/INDEX_C.XLM', 'B/INDEX-C.XML', 'D/INDEXC.XML.TXT']);
  });
  test('根が無くても誤りとして出る', () => {
    const r = specCheck({ files: ['A/INDEX_C.XLM', 'A/PHOTO/PHOTO.XML'], xmls: [], dtds: new Map(), knownFolders: new Set() });
    expect(r.findings.map(f => f.level + ' ' + f.path)).toEqual(['error A/INDEX_C.XLM']);
    expect(r.findings[0].fix).toMatch(/INDEX_C\.XML/);
  });
});

describe('直し方', () => {
  test('指摘の種類ごとに付く。知らせには付かない', () => {
    expect(fixFor('<撮影年月日> の日付 「2026/04/02」 が CCYY-MM-DD の形ではありません')).toMatch(/2026-04-01/);
    expect(fixFor('<写真タイトル> に機種依存文字があります (「①」)')).toMatch(/\(1\)/);
    expect(fixFor('適用要領基準 土木202603-01')).toBe('');
    const r = run(['R/INDEX_C.XML', 'R/X.TXT']);
    const root = r.findings.find(f => f.path === 'R/X.TXT')!;
    expect(root.fix).toBeTruthy();
    expect(r.findings.find(f => f.level === 'info')!.fix).toBeUndefined();
  });
});

describe('フォルダの中身 (0.989)', () => {
  test('PIC に写真が無い・JPEG でない・DRA の形式・図面が無い・管理ファイルが無い・書庫', () => {
    const f = msgs(['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML', 'R/PHOTO/DRA/D0000001.PDF', 'R/DRAWINGF/DRAWINGF.XML', 'R/DRAWINGF/README.TXT',
      'R/PLAN/ORG/KEIKAKU.ZIP']);
    expect(f).toContain('warn PHOTO/PIC に写真が 1 枚もありません');
    expect(f).toContain('warn PHOTO/DRA に JPEG・TIFF でない参考図が 1 個あります (D0000001.PDF)');
    expect(f).toContain('warn フォルダ DRAWINGF に図面 (SXF の P21・SFC・P2Z・SFZ) が 1 つもありません');
    expect(f).toContain('warn フォルダ PLAN に管理ファイル PLAN.XML がありません');
    expect(f).toContain('warn 書庫 (ZIP) のまま納められています');
    const g = msgs(['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML', 'R/PHOTO/PIC/P0000001.JPG', 'R/PHOTO/PIC/P0000002.PNG']);
    expect(g).toContain('warn PHOTO/PIC に JPEG でないファイルが 1 個あります (P0000002.PNG)');
    expect(g.some(m => m.includes('1 枚もありません'))).toBe(false);
  });
});

// 【追加 0.991】要領の版ごとの決まり
import { specEdition } from '../../src/common/delivery/spec-check';
describe('要領の版ごとの決まり (0.991)', () => {
  const KNOWN = new Set(['PHOTO', 'PIC', 'DRAWINGF', 'MEET', 'REGISTER', 'SPEC', 'DRAWINGS']);
  const idx = (dtd: string) => x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "' + dtd + '">\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202602-01</適用要領基準></基礎情報></constdata>');
  const go = (dtd: string, files: string[]) => specCheck({ files: ['R/INDEX_C.XML', 'R/' + dtd, ...files], xmls: [idx(dtd)], dtds: new Map(), knownFolders: KNOWN }).findings.map(f => f.level + ' ' + f.msg);
  test('DTD の名前から版', () => {
    // 【変更 0.1109】同じ DTD を使う版があるので、DTD だけでは版を並べて出す。適用要領基準があればその版 (spec-check-1109.test.ts)
    expect(specEdition('INDE_C09.DTD')!.label).toBe('工事 R5.3・R8.2');
    expect(specEdition('x/inde_d08.dtd')!.label).toBe('業務 R5.3・R6.3・R8.2');
    expect(specEdition('INDE_C05.DTD')).toBeNull();
  });
  test('工事 R8.2: 着手前・完成の写真と、版に無いフォルダ', () => {
    const f = go('INDE_C09.DTD', ['R/PHOTO/PHOTO.XML', 'R/PHOTO/PIC/P0000001.JPG', 'R/REGISTER/REGISTER.XML', 'R/REGISTER/PRE-PIC.JPG']);
    // 【変更 0.1044】工事の PHOTO は注意にせず参考 (info) で、写真管理基準なら問題ないと書く
    expect(f.some(m => m.startsWith('info フォルダ PHOTO は 工事 R8.2 の工事完成図書の要領のフォルダ構成にはありません'))).toBe(true);
    expect(f.some(m => m.startsWith('warn フォルダ PHOTO'))).toBe(false);
    expect(f).toContain('warn 工事 R8.2 の要領で決まった 完成の写真 (REGISTER/POST-PIC.JPG) がありません');
    expect(f.some(m => m.includes('PRE-PIC'))).toBe(false);
    expect(f.some(m => m.startsWith('info 適用要領基準') && m.includes('工事 R8.2 のフォルダ構成でも見ています'))).toBe(true);
  });
  test('表に無い版では見ない', () => {
    // 【変更 0.1109】C08 は R4.3 として表に入ったので、表に無い古い版 (H20.5 の C05) にした。適用要領基準も古い版にする (R8.2 の適用要領基準なら R8.2 で見る)
    const old = x('R/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C05.DTD">\n<constdata DTD_version="05"><基礎情報><適用要領基準>土木200805-01</適用要領基準></基礎情報></constdata>');
    const f = specCheck({ files: ['R/INDEX_C.XML', 'R/INDE_C05.DTD', 'R/PHOTO/PHOTO.XML', 'R/PHOTO/PIC/P0000001.JPG'], xmls: [old], dtds: new Map(), knownFolders: KNOWN }).findings.map(f => f.level + ' ' + f.msg);
    expect(f.some(m => m.includes('フォルダ構成にありません') || m.includes('要領で決まった'))).toBe(false);
  });
});
