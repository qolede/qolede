// @vitest-environment happy-dom
// 【追加 0.11011】簡易整合確認 (specCheck) の管理ファイルの中身と表 (住所コード・試験コード・図面のファイル名・JIS X 0208・DTD) を
// rust/kernels の spec_xml.rs・spec_tables.rs に移した。0.11342 までの TypeScript (ref/spec-check-ts/。DOMParser で読む) と、指摘の全体
// (specCheck の findings と roots) が同じかを、乱数で作った成果品で比べる。表を引く小道具 (machineDependentChar・parseDtd・validDate・
// fiscalYear・住所コード・cadName・cadNameIssues・cadKindName・cadNameLabel・soilTestName・soilStdKey) も乱数の字で比べる。
// KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { fiscalYear, fixFor, indexTypos, isManagementXml, machineDependentChar, parseDtd, specCheck, specCheckSteps, specCode, specEdition, specMismatch, specRoots, validDate } from '../../src/common/delivery/spec-check';
import type { SpecInput, SpecXml } from '../../src/common/delivery/spec-check';
import { cadKindName, cadName, cadNameIssues, cadNameLabel } from '../../src/common/delivery/cad-name';
import { soilStdKey, soilTestName } from '../../src/common/delivery/soil-test-codes';
import { SpecOp, specProbe } from '../../src/common/delivery/spec-probe';
import * as Ref from './ref/spec-check-ts/spec-check';
import * as RefCad from './ref/spec-check-ts/cad-name';
import * as RefSoil from './ref/spec-check-ts/soil-test-codes';
import * as RefLg from './ref/spec-check-ts/lg-codes';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11343) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'number' ? (x !== x ? 'NaN' : Object.is(x, -0) ? '-0' : x) : x instanceof Map ? Array.from(x) : x);

const WS = ['', '', '', ' ', '\n  ', '\u3000', '\t'];
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const el = (n: string, b: string) => '<' + n + '>' + b + '</' + n + '>';
const v = (s: string) => pick(WS) + esc(s) + pick(WS);
/** いろいろな字 (半角カナ・機種依存文字・IBM 拡張・JIS の字・サロゲート) */
const CHARS = ['あ', '工', '事', 'A', '1', 'ｶ', 'ﾞ', '①', 'Ⅳ', '㈱', '㎝', '髙', '﨑', '№', '∑', '𠮷', '✓', 'ü', '～', '〜', '−', '－', '¥', '\\', '‾', '~', '　', '・', '々', '｡', '∥', '‖', '¢', '￠', '—', '―', 'ß', 'ı'];   // 対になっていないサロゲートは小道具の試験だけ (文書の字は TextDecoder を通るので出ない)
const str = (n = 6) => { let s = ''; for (let i = rnd(n); i >= 0; i--) s += pick(CHARS); return s; };
const DATE = () => pick(['2026-04-01', '2026-02-30', '2024-02-29', '2023-02-29', '0004-02-29', '0100-02-29', '2026/04/01', '2026-4-1', '２０２６-04-01', '2026-13-01', '2026-00-10', '2026-12-31', '2025-03-31', '2025-04-01', ' 2026-04-01 ', '2000-02-29', '1900-02-29', '0000-02-29', '']);
const CODE5 = () => pick(['13101', '13101', '01101', '01000', '27127', '00000', '99999', '47999', '1310', '131016', 'abc', '１３１０１', '13999', '40131', '14100']);
const ADDR = () => pick(['東京都千代田区丸の内', '東京都 千代田区', '札幌市中央区北 1 条', '北海道札幌市', '大阪府大阪市北区', '大阪市北区', '福岡市東区', '東京都港区', '横浜市', 'ﾁﾖﾀﾞｸ', '千代田区', '']);
const COORD = () => pick(['1390503', '1390503', '0350000', '0353000', '1386060', '9999999', '99999999', '139053', '1600000', '0100000', '0450000', '1395959', '1386000', '0356059', 'abcdefg', '']);
const SER = (n: number) => { if (n >= 2 && rnd(5) === 0) return [...Array.from({ length: n - 1 }, (_, i) => String(i + 1)), String(2 * n + pick([9, 10, 11]))];  // 抜けを知らせる幅の境目
  const a: string[] = []; let k = pick([1, 1, 1, 0, 3, 501]); for (let i = 0; i < n; i++) { a.push(String(k)); k += rnd(12) ? pick([1, 1, 1, 1, 2, 0, -1]) : rnd(40); } if (rnd(6) === 0) a.push(pick(['x', '1.5', '-0', '0x10', '1e2', ' 7 ', '9007199254740993'])); return a; };
const CAD_FILE = () => {
  const r = rnd(10);
  const kind = pick(['PL', 'GP', 'GC', 'ZZ', 'XQ', 'CS', 'GF', 'pl']);
  const user = pick(['', '-', '-平面図', '-ab', '-a b', '-ｶﾅ', '-#', '-①', '-髙', '-_X-1', '-' + '長'.repeat(60), '-\n改行']);
  if (r < 6) return pick(['001', '002', '010', '1A0', '12']) + pick(['D', 'C', 'S', 'M', 'X']) + pick(['0', 'A', 'z']) + kind + pick(['1', 'Z', 'A']) + user + pick(['.P21', '.SFC', '.TIF', '.JPG', '.p21', '.SAF', '']);
  if (r < 8) return pick(['D', 'C']) + pick(['0', 'B']) + kind + pick(['001', '01']) + pick(['Z', '1']) + pick(['.P21', '.TIF']);
  return pick(['ABC.P21', '.P21', 'X', 'DRAW008.P21', '001D0PL1.x.P21']);
};
const TCODE = () => pick(['A1202', 'a1202', 'B2564', 'B2551', 'Q9999', 'A1201', '99999', ' A1218 ', 'constructor', 'C0110']);

function body(kind: 'index' | 'photo' | 'draw' | 'test' | 'meet', files: string[]): string {
  const parts: string[] = [];
  const nm = () => pick(files.map(f => f.split('/').pop() || '').concat(['NONE.JPG', 'P0001.jpg', 'X.PDF', '..\\PIC\\P0002.JPG', 'NODOT', 'P0001.JPG xmlns="x"']));
  if (kind === 'index') {
    if (rnd(3)) parts.push(el('適用要領基準', v(pick(['土木202303-01', '土木202602-01', '土木201903-01', '土木２０２３０３-01', '電気通信設備202303-01', '', '土木 202203', '土木202403-01', '土木202003', '土木\n202103', '土木20230', '土木土木202602']))));
    parts.push(el('工期開始日', v(DATE())) + el('工期終了日', v(DATE())));
    if (rnd(2)) parts.push(el('履行期間-着手', DATE()) + el('履行期間-完了', DATE()));
    for (let i = rnd(3); i > 0; i--) parts.push(el('住所情報', (rnd(5) ? el('住所コード', v(CODE5())) : '') + (rnd(5) ? el('住所', v(ADDR())) : '')));
    if (rnd(2)) parts.push(el('住所コード', v(CODE5())));
    if (rnd(2)) parts.push(el('発注者コード', v(pick(['12345678', '1234567', 'ABCDEFGH', '１２３４５６７８']))));
    if (rnd(2)) parts.push(el('発注年度', v(pick(['2026', '2025', '2025年度', '２０２６年', '令和7年度', '26', '2026 年度']))));
    for (let i = rnd(3); i > 0; i--) parts.push(el('境界座標情報', ['西側境界座標経度', '東側境界座標経度', '南側境界座標緯度', '北側境界座標緯度'].map(n => rnd(5) ? el(n, v(COORD())) : '').join('')));
    parts.push(el('メディア番号', v(pick(['1', '2', 'x', '']))) + el('メディア総枚数', v(pick(['1', '1', '2', '0', '']))));
    for (let i = rnd(3); i > 0; i--) parts.push(el(pick(['工事写真フォルダ名', '図面フォルダ名', 'その他オリジナルファイルフォルダ名', 'サブフォルダ名称', 'フォルダ名']), v(pick(['PHOTO', 'ORG001', 'DRAWINGF/ORG', 'Sub\\Dir', 'ﾌｫﾙﾀﾞ', 'EXTRA', '']))));
  }
  if (kind === 'photo') {
    const n = rnd(12);
    const ser = SER(n);
    for (let i = 0; i < n; i++) {
      parts.push(el('写真情報', el('シリアル番号', v(ser[i] ?? '1')) + el('写真ファイル情報', el('写真ファイル名', v(nm())) + (rnd(4) ? '' : el('写真ファイル日本語名', str()))) +
        (rnd(3) ? '' : el('撮影年月日', v(DATE()))) + (rnd(4) ? '' : el('写真タイトル', v(str(10)))) +
        (rnd(6) ? '' : el('関連資料', el('シリアル番号', '1') + el('参考図ファイル名', nm())))));
    }
  }
  if (kind === 'draw') {
    for (let i = rnd(5); i > 0; i--) parts.push(el('図面情報', el('図面名', v(str())) + el('図面ファイル名', v(pick([CAD_FILE(), 'DRAWINGF\\' + CAD_FILE(), '']))) + (rnd(3) ? el('図面番号', v(pick(['1', '001', '２', '12', 'A', '1000']))) : '') + (rnd(4) ? '' : el('追加図面情報', el('追加図面種類', pick(['XQ', 'ZZ', 'zz', 'X'])) + el('追加図面種類概要', str())))));
    if (rnd(2)) parts.push(el('追加図面種類', pick(['XQ', 'ZZ'])));
  }
  if (kind === 'test') {
    for (let i = rnd(4); i > 0; i--) parts.push(el('試験情報', el('試験コード', v(TCODE())) + (rnd(2) ? el('試験名称', pick(['パルス透過法による岩石の超音波速度測定', '岩石の弾性波速度計測', str()])) : '') +
      (rnd(2) ? el('規格番号', v(pick(['JIS A 1202', 'JIS A 1203', 'ＪＩＳ　Ａ　１２０２', 'jis a1202:2020', 'なし', '']))) : '') + (rnd(2) ? el('基準番号', v(pick(['JGS 2551-2020', 'JGS 2550', 'JGS0101', '']))) : '') +
      el('試験ファイル名', v(nm()))));
  }
  if (kind === 'meet') {
    for (let i = rnd(4); i > 0; i--) parts.push(el('打合せ簿情報', el('シリアル番号', v(pick(['1', '2', '3', '2']))) + el('打合せ簿名称', v(str(12))) + el('作成日付', v(DATE())) + el('打合せ簿ファイル名', v(nm())) +
      (rnd(3) ? '' : el('関連資料', el('関連資料ファイル名', v(nm())) + el('シリアル番号', '9')))));
  }
  if (rnd(6) === 0) parts.push('<!-- ' + str() + ' -->');
  if (rnd(8) === 0) parts.push(el('備考', '&#x2460;&amp;' + esc(str())));
  if (rnd(10) === 0) parts.push('<x:シリアル番号 xmlns:x="urn:x">5</x:シリアル番号>');
  if (rnd(10) === 0) parts.push(el('空', ''));
  return parts.join(rnd(2) ? '\n' : '');
}
const ROOTS: Record<string, string> = { index: 'constdata', photo: 'photodata', draw: 'drawingdata', test: 'grndtstdata', meet: 'meetdata' };
/** 乱数の DTD (根の必須の子・#PCDATA・選択・並び全体の ? *・パラメーター実体・注釈) */
function dtd(kind: string): string {
  const leafs = ['シリアル番号', '写真ファイル名', '撮影年月日', '工期開始日', '適用要領基準', '図面ファイル名', '試験コード', '空', '住所コード', 'メディア番号'];
  const out: string[] = [];
  out.push('<!ELEMENT ' + ROOTS[kind] + ' (' + pick(['写真情報+, 備考?', '図面情報*, 必須の項目', '基礎情報, (a|b), c?', '%x;, 空', '工期開始日, 工期終了日, 適用要領基準', '試験情報+', '打合せ簿情報*']) + ')' + pick(['', '', '*', '?', '+']) + '>');
  for (const l of leafs) if (rnd(2)) out.push('<!ELEMENT ' + l + ' ' + pick(['(#PCDATA)', '(#PCDATA)', 'EMPTY', 'ANY', '(x, y)']) + '>');
  out.push('<!ELEMENT 写真情報 (シリアル番号, 写真ファイル情報, 撮影年月日?, 写真タイトル)>');
  out.push('<!ELEMENT 図面情報 (図面名, 図面ファイル名, 図面番号)>');
  out.push('<!ELEMENT 試験情報 (試験コード, 試験名称, (規格番号|基準番号))>');
  if (rnd(3) === 0) out.push('<!-- <!ELEMENT 写真情報 (隠れた)> -->');
  if (rnd(4) === 0) out.push('<!ELEMENT broken');
  return out.join(pick(['\n', ' ', '']));
}
function decl(): string {
  return pick(['<?xml version="1.0" encoding="Shift_JIS"?>\n', '<?xml version="1.0" encoding="Shift_JIS"?>\n', '<?xml version="1.0"?>\n', "<?xml version='1.0' encoding='UTF-8'?>\n", '<?xml version="1.0" encoding="windows-31j" standalone="yes"?>', '', '\uFEFF<?xml version="1.0" encoding="sjis"?>', '<?xml version="1.0" encoding=""?>', '<?xml-stylesheet href="x.xsl"?>\n', '<?xml version="1.0" xencoding="Shift_JIS"?>', '<?xml version="1.0" encoding_x="sjis" encoding="UTF-8"?>']);
}
function xmlDoc(kind: 'index' | 'photo' | 'draw' | 'test' | 'meet', dtdName: string | null, files: string[]): string {
  const root = ROOTS[kind];
  const dt = dtdName === null ? '' : pick(['<!DOCTYPE ' + root + ' SYSTEM "' + dtdName + '">\n', "<!doctype " + root + " system '" + dtdName + "'>", '<!DOCTYPE ' + root + ' SYSTEM "..\\DTD\\' + dtdName + '">', '<!DOCTYPE ' + root + ' SYSTEM "' + dtdName + '" [<!ENTITY e "x">]>\n']);
  const attrs = (kind === 'index' && rnd(4) ? ' DTD_version="' + pick(['09', '08', '9', '05', '04', 'x']) + '"' : '') + (rnd(5) === 0 ? ' xmlns="http://example.jp/' + kind + '"' : '');
  let b = '<' + root + attrs + '>' + body(kind, files) + '</' + root + '>';
  if (rnd(25) === 0) b = pick([b.slice(0, b.length - 3), '<' + root + '><a></' + root + '>', b + '<extra/>', '']);   // 壊れた XML
  return decl() + (rnd(8) === 0 ? '<!-- 注釈 -->\n' : '') + dt + b;
}
const FOLDERS = ['PHOTO', 'PIC', 'DRA', 'DRAWINGF', 'DRAWING', 'MEET', 'BORING', 'TEST', 'ORG', 'ORG001', 'OTHRS', 'ICON', 'BIMCIM', 'EXTRA', 'Sub', 'ﾌｫﾙﾀﾞ', 'CON', 'REGISTER', 'LANDXML',
  'ORG12', 'BRG0001', 'SIT123', 'DATA', 'bimcim', 'Photo', 'COM1', 'OPENREP', 'PLAN', 'SURVEY', 'REPORT', 'DRAWINGS', 'icon', 'Straße', 'ıcon', 'LPT0', '', 'A B'];
// 【追加 0.11012】名前・置き場所・フォルダの中身 (spec_names.rs) を狙ったファイル名
const NAMES = ['P0001.JPG', 'P0002.JPG', 'p0003.jpg', 'X.PDF', 'LONGNAME123.TXT', 'A.JPEG', 'NUL.TXT', 'ARC.ZIP', 'IMG.TIFF', 'D.TGZ', 'E.iso', 'BIMCIMPLA00_01.PDF', 'BIMCIMPLA0_01.PDF',
  'BIMCIMREP_01.PDF', 'BIMCIMREP01.PDF', 'PRE-PIC.JPG', 'POST-PIC.JPG', 'chkres.pdf', 'SURV_ABC.XML', 'COREPIC.XML', 'X.DTD', 'Y.XSL', 'INDEXC.XML', 'INDEX_C.XML.TXT', 'index c.xml', 'INDEX_D.DTD',
  'INDEX_C.JPG', 'Straße.JPG', 'ıcon.TXT', 'A..B', 'NODOT', '.HIDDEN', 'COM1.TXT', 'LPT9', 'A-B_C.JPG', 'A.B.C', 'a.JPG', 'ABC.JPG\n', 'INDEX_ABC.XML', 'X.P21', 'X.SAF', 'PHOTO.XML', 'DRAWINGF.XML'];
function delivery(): SpecInput {
  const R = pick(['R/', '', 'DISK1/R/']);
  const files: string[] = [];
  const add = (p: string) => { if (!files.includes(p)) files.push(p); };
  for (let i = rnd(25); i > 0; i--) {
    const depth = rnd(3);
    let p = R;
    for (let d = 0; d < depth; d++) p += pick(FOLDERS) + '/';
    add(p + pick([...NAMES, CAD_FILE(), CAD_FILE(), 'IMG_' + rnd(9) + '.JPG']));
  }
  if (rnd(8) === 0) { const p = R + pick(FOLDERS) + '/'; const all = rnd(2) ? '.ZIP' : ''; for (let i = 21 + rnd(6); i > 0; i--) add(p + pick(['a', 'B', 'z.ZIP', 'q.LZH']) + i + (all || pick(['.jpg', '.JPEG1', '.ZIP', '.TXT']))); }   // 同じ種類の指摘が 20 件を超える
  if (rnd(10) === 0) add(R + 'A'.repeat(120) + '/' + 'B'.repeat(pick([120, 130, 140])) + '.JPG');   // パスが 255 文字前後
  if (rnd(10) === 0) for (const q of ['REGISTER/PRE-PIC.JPG', 'BIMCIM/BIMCIMPLA01_02.PDF', 'BIMCIM/BIMCIMREPX.PDF', 'PHOTO/PIC/A.PNG', 'PHOTO/DRA/B.BMP', 'PHOTO/DRA/C.TIF', 'DRAWING/X.TXT', 'OPENREP/R.PDF']) if (rnd(2)) add(R + q);
  const xmls: SpecXml[] = [];
  const dtds = new Map<string, string>();
  const put = (path: string, kind: 'index' | 'photo' | 'draw' | 'test' | 'meet') => {
    const dn = rnd(6) === 0 ? null : pick([kind === 'index' ? pick(['INDE_C09.DTD', 'INDE_D08.DTD', 'IDXC_B04.DTD', 'INDE_C06.DTD', 'INDE_C07.DTD', 'INDE_D05.DTD', 'INDE_D07.DTD', 'idxc_b.dtd', 'INDE_C10.DTD', 'INDE_E01.DTD']) : kind.toUpperCase() + '05.DTD', 'MISSING.DTD']);
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    if (dn && dn !== 'MISSING.DTD' && rnd(5)) { add(dir + dn); if (rnd(6)) dtds.set((dir + dn).toUpperCase(), rnd(10) ? dtd(kind) : ''); }
    add(path);
    xmls.push({ path, text: xmlDoc(kind, dn, files), encoding: pick([null, null, 'Shift_JIS', 'UTF-8', '', ' shift_jis ']), bom: pick([undefined, null, null, 'utf-8', 'utf-16le']) });
  };
  put(R + pick(['INDEX_C.XML', 'INDEX_D.XML', 'index_c.xml', 'INDEX_MC.XML', 'INDEX_D.XML']), 'index');
  if (rnd(8) === 0) put(R + pick(['SUB/INDEX_C.XML', 'PHOTO/INDEX_D.XML']), 'index');   // 根の中にもう 1 つの根
  if (rnd(10) === 0) xmls[0].text = '<?xml version="1.0"?>\n<LandXML version="1.2"><Project/></LandXML>';   // 名前が INDEX でも LandXML の中身
  if (rnd(2)) put(R + 'PHOTO/PHOTO.XML', 'photo');
  if (rnd(2)) put(R + pick(['DRAWINGF/DRAWINGF.XML', 'BORING/DRAWING/DRAWING.XML', 'DRAWING/DRAWING.XML']), 'draw');
  if (rnd(2)) put(R + 'BORING/TEST/GRNDTST.XML', 'test');
  if (rnd(2)) put(R + 'MEET/MEET.XML', 'meet');
  if (rnd(6) === 0) { add(R + 'LANDXML/LANDXML.XML'); xmls.push({ path: R + 'LANDXML/LANDXML.XML', text: pick(['<?xml version="1.0"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"/>', '<lx:LandXML xmlns:lx="u">', '<landxml>']), encoding: null }); }
  if (rnd(8) === 0) put('OUT/OUT.XML', 'meet');   // 根の外
  if (rnd(6) === 0) add(R + pick(['INDEX_C.XLM', 'INDEX-C.XML']));
  if (rnd(3) === 0) for (let i = rnd(4); i >= 0; i--) files.splice(rnd(files.length + 1), 0, files.splice(rnd(files.length), 1)[0]);   // ファイルの順
  const unread = rnd(5) ? undefined : [{ path: R + 'PHOTO/PHOTO.XML', why: '大きすぎる' }, { path: 'OUT/X.XML', why: '読めない' }];
  return { files, xmls, dtds, unread, knownFolders: new Set(['PHOTO', 'PIC', 'DRA', 'DRAWINGF', 'DRAWING', 'MEET', 'BORING', 'ICON', 'REGISTER', 'OTHRS', 'PLAN', 'REPORT', 'SURVEY', 'OPENREP', 'BIMCIM']) };
}

describe('簡易整合確認の管理ファイルの中身 (spec_xml.rs) が前の TypeScript と同じ', () => {
  test('乱数の成果品 ' + N + ' 個', () => {
    let fails = 0, broken = 0, notes = 0;
    for (let i = 0; i < N; i++) {
      const inp = delivery();
      const want = Ref.specCheck({ ...inp, knownFolders: new Set(inp.knownFolders) });
      const got = specCheck(inp);
      notes += want.findings.length;
      broken += want.findings.filter(f => f.msg.startsWith('XML の書き方')).length;
      if (fp(got) !== fp(want)) {
        if (++fails <= 3) { console.log('食い違い', i, JSON.stringify(inp.xmls.map(x => x.text)).slice(0, 3000)); expect(got).toEqual(want); }
      }
    }
    console.log('spec fuzz:', N, '個、指摘', notes, '・壊れた XML', broken);
    expect(fails).toBe(0);
  });
});

describe('【追加 0.11012】名前・置き場所 (spec_names.rs) の区切りと小道具', () => {
  test('ファイル 12,000 個の成果品 (5,000 個ごとの区切り)', () => {
    const inp = delivery();
    const R = specRoots(inp.files)[0] ?? '';
    for (let i = 0; i < 12000; i++) inp.files.push(R + pick(['PHOTO/PIC/', 'MEET/', 'ORG/', 'X/']) + 'F' + i + pick(['.JPG', '.jpg', '.TXT', '.ZIP']));
    const count = (g: Generator<void, unknown, void>) => { let n = 0; for (;;) { const r = g.next(); if (r.done) return [n, r.value] as const; n++; } };
    const [n1, want] = count(Ref.specCheckSteps({ ...inp, knownFolders: new Set(inp.knownFolders) }));
    const [n2, got] = count(specCheckSteps(inp));
    expect(n2).toBe(n1);
    expect(fp(got)).toBe(fp(want));
  });
  test('根・管理ファイルか・打ち間違い・版・直し方', () => {
    for (let i = 0; i < N * 3; i++) {
      const inp = delivery();
      expect(specRoots(inp.files)).toEqual(Ref.specRoots(inp.files));
      expect(indexTypos(inp.files)).toEqual(Ref.indexTypos(inp.files));
      for (const f of inp.files) expect(isManagementXml(f), f).toBe(Ref.isManagementXml(f));
      const dt = pick(['INDE_C09.DTD', 'inde_d08.dtd', '..\\DTD\\INDE_C07.DTD', 'X/INDE_D05.DTD', 'IDXC_B04.DTD', 'INDE_C1.DTD', 'INDE_CAB.DTD', '', 'ß.DTD']);
      const sp = pick(['土木202303-01', '土木 202602', '土木２０２２０３', '土木\n202103', '土木20230', ' 土木202403-01 ', '', 'x土木201903-9']);
      const ver = pick(['09', ' 8 ', '7', '', 'x', '010', '05\n']);
      expect(specCode(sp)).toBe(Ref.specCode(sp));
      expect(specEdition(dt, sp)).toEqual(Ref.specEdition(dt, sp));
      expect(specMismatch(dt, sp, ver)).toBe(Ref.specMismatch(dt, sp, ver));
    }
    const msgs = ['<a>\n<b> に書かれたファイル x が、このメディアにありません', '<a> に書かれたファイル x\n が、', 'x\n境界座標 が 7 桁の数字', '境界座標\nx 境界座標y が 7 桁の数字', 'フォルダ A は 工事 R8.2 の要領のフォルダ構成にありません',
      'フォルダ\nA は B の要領のフォルダ構成にありません', '工事 R8.2 の要領で決まった 着手前の写真 (REGISTER/PRE-PIC.JPG) がありません', '工事 R8.2 の要領で決まった x\n がありません', 'x の要領で決まった y がありませんz',
      '管理ファイル (A.XML) に書かれていないファイルです', '管理ファイル (A\n.XML) に書かれていないファイルです', 'PDF のフォントが埋め込まれていません (2 個)', '', 'の BOM があります', '<規格番号> x と合いません', '<基準番号>\n と合いません'];
    for (const m of msgs) expect(fixFor(m), JSON.stringify(m)).toBe(Ref.fixFor(m));
  });
});

describe('表を引く小道具が前の TypeScript と同じ', () => {
  test('機種依存文字・日付・年度・住所コード', () => {
    for (let i = 0; i < N * 20; i++) {
      let s = str(8);
      if (rnd(3) === 0) s += String.fromCharCode(rnd(0x10000));
      if (rnd(9) === 0) s += pick(['\uD800', '\uDC00x', '\uD83D\uDE00']);
      expect(machineDependentChar(s)).toBe(Ref.machineDependentChar(s));
      const d = rnd(2) ? DATE() : String(rnd(10000)).padStart(4, '0') + '-' + String(rnd(14)).padStart(2, '0') + '-' + String(rnd(33)).padStart(2, '0');
      expect(validDate(d)).toBe(Ref.validDate(d));
      const y = pick(['2026', '２０２６年度', ' 2026 年 ', '2026年度度', '20260', '令和7年度', '']);
      expect(fiscalYear(y)).toBe(Ref.fiscalYear(y));
      const c = rnd(2) ? CODE5() : String(rnd(48)).padStart(2, '0') + String(rnd(1000)).padStart(3, '0') + (rnd(4) ? '' : String(rnd(10)));
      expect(specProbe(SpecOp.LgName, c)).toEqual(RefLg.lgName(c));
    }
    for (let k = 0; k < 0x10000; k++) { const s = String.fromCharCode(k); expect(machineDependentChar(s), 'U+' + k.toString(16)).toBe(Ref.machineDependentChar(s)); }
  });
  test('DTD', () => {
    for (let i = 0; i < N * 5; i++) {
      const t = dtd(pick(['index', 'photo', 'draw', 'test', 'meet'])) + pick(['', '<!ELEMENT a (b,c)*>', '<!ELEMENT a (b)?>', '<!ENTITY % x "b,c"><!ELEMENT a (%x;,d)>', '<!ELEMENT a (b, (c|d)+, e?, f+)>', '<!ELEMENT a (b|c)>', '<!ELEMENT a>', '<!ELEMENT  a\n(b ,c++ , ,)>', '<!ELEMENT a (b)\u3000>', '<!--x<!ELEMENT q (r)>', '<!ELEMENTa (b)>']);
      if (fp(parseDtd(t)) !== fp(Ref.parseDtd(t))) console.log('DTD', JSON.stringify(t));
      expect(fp(parseDtd(t))).toBe(fp(Ref.parseDtd(t)));
    }
  });
  test('図面のファイル名・試験コード', () => {
    for (let i = 0; i < N * 10; i++) {
      const f = CAD_FILE(), g = rnd(2) === 0;
      expect(cadName(f)).toEqual(RefCad.cadName(f));
      expect(cadNameIssues(f)).toEqual(RefCad.cadNameIssues(f, Ref.machineDependentChar));
      expect(cadNameLabel(f, g)).toBe(RefCad.cadNameLabel(f, g));
      const k = pick(['PL', 'GP', 'GC', 'GT', 'ZZ', 'pl', '']);   // 図面種類は cadName の 2 字 (英大文字) だけが来る (前の表は 'toString' で物の関数を返した)
      expect(cadKindName(k, g)).toBe(RefCad.cadKindName(k, g));
      const t = TCODE();
      expect(soilTestName(t)).toBe(RefSoil.soilTestName(t));
      const s = pick(['JIS A 1202', 'ＪＩＳ　Ａ　１２０２：２０２０', 'jis\na 1202', 'JGS 2551-2020', 'JGS2551', 'JIS A12', 'JIS A 123', 'JGS 12', 'xJGS 12345', 'なし', 'JIS B 1202 JGS 0101']);
      expect(soilStdKey(s)).toBe(RefSoil.soilStdKey(s));
    }
  });
});
