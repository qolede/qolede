// @vitest-environment happy-dom
// 【追加 0.2141】44 回目のコード全体レビュー (速さが主眼) で直した所の試験。直した前後で結果が同じであることを、前の書き方を写した参照と比べて確かめる
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { nextInTree, specCheck, specCheckSteps, specDoc } from '../../src/common/spec-check';
import type { SpecXml } from '../../src/common/spec-check';
import { photoPlan, photoSpecFindings } from '../../src/common/photo-check';
import type { SpecPhoto } from '../../src/common/photo-check';
import { escapeHtml } from '../../src/common/html';
import { extractFolderItems, folderShallowLeaves } from '../../src/app/delivery/file-kinds';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
afterEach(() => vi.restoreAllMocks());

// 写真 n 枚の PHOTO.XML (写真管理基準の形)
const photoXml = (n: number) => '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n<photodata><基礎情報><写真フォルダ名>PHOTO/PIC</写真フォルダ名></基礎情報>' +
  Array.from({ length: n }, (_, i) => `<写真情報><写真ファイル情報><シリアル番号>${i + 1}</シリアル番号><写真ファイル名>P${String(i + 1).padStart(7, '0')}.JPG</写真ファイル名></写真ファイル情報><撮影工種区分><写真-大分類>工事</写真-大分類><写真区分>施工状況写真</写真区分><工種>工種${i % 7}</工種></撮影工種区分><撮影年月日>2026-06-01</撮影年月日></写真情報>`).join('') + '</photodata>';
const INDEX = '<?xml version="1.0" encoding="Shift_JIS"?>\n<constdata DTD_version="09"><基礎情報><適用要領基準>土木202603-01</適用要領基準></基礎情報><工事件名等><工期開始日>2026-04-01</工期開始日><工期終了日>2027-03-31</工期終了日></工事件名等></constdata>';
const delivery = (n: number) => {
  const files = ['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML'];
  for (let i = 1; i <= n; i++) files.push('R/PHOTO/PIC/P' + String(i).padStart(7, '0') + '.JPG');
  const xmls: SpecXml[] = [{ path: 'R/INDEX_C.XML', text: INDEX, encoding: 'Shift_JIS' }, { path: 'R/PHOTO/PHOTO.XML', text: photoXml(n), encoding: 'Shift_JIS' }];
  return { files, xmls, dtds: new Map<string, string>(), knownFolders: new Set(['PHOTO', 'PIC']) };
};

describe('簡易整合確認を区切って進める (specCheckSteps)', () => {
  test('nextInTree は前からたどる順 (親が先) で、根の外へ出ない', () => {
    for (let t = 0; t < 50; t++) {
      const mk = (d: number): string => { const k = d > 3 ? 0 : rnd(4); let s = '<e' + d + '>'; for (let i = 0; i < k; i++) s += mk(d + 1); return s + '</e' + d + '>'; };
      const doc = new DOMParser().parseFromString('<r><before/>' + mk(0) + '<after/></r>', 'text/xml');
      const top = doc.documentElement.children[1];
      const want: Element[] = [];
      const rec = (e: Element) => { want.push(e); for (const c of Array.from(e.children)) rec(c); };
      rec(top);
      const got: Element[] = [];
      for (let e: Element | null = top; e; e = nextInTree(e, top)) got.push(e);
      expect(got).toEqual(want);
    }
  });
  test('写真の多い成果品では途中で何度も手を離し、結果は区切らずに回したときと同じ', () => {
    const inp = delivery(3000);
    const it = specCheckSteps(inp);
    let yields = 0, r = it.next();
    while (!r.done) { yields++; r = it.next(); }
    expect(yields).toBeGreaterThan(3);   // 要素 2 万個ごと・管理ファイルごと
    expect(r.value).toEqual(specCheck(inp));
  });
  test('簡易整合確認と写真の段取りに同じ控え (docs) を渡すと、PHOTO.XML を 1 回だけ読む', () => {
    const inp = delivery(20);
    const spy = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const docs = new Map<SpecXml, Document>();
    specCheck({ ...inp, docs });
    const plan = photoPlan(inp.files, inp.xmls, docs);
    expect(plan).toHaveLength(20);
    expect(spy.mock.calls.filter(c => String(c[0]).includes('<photodata'))).toHaveLength(1);
    expect(plan).toEqual(photoPlan(inp.files, inp.xmls));   // 控えなしでも同じ
    expect(specDoc(inp.xmls[1], docs)).toBe(docs.get(inp.xmls[1]));
  });
  test('画面の側は区切って回し、写真の段取りの後で控えを放す', () => {
    const s = src('app/delivery/spec-check-view.ts');
    expect(s).toMatch(/specCheckSteps\(\{[^}]*docs \}\)/);
    expect(s).toMatch(/photoPlan\(files, xmls, docs\)[^]*?docs\.clear\(\)/);
    expect(s).not.toMatch(/\bspecCheck\(\{/);
  });
});

describe('中身の同じ写真 (photoSpecFindings)', () => {
  // 0.2140 までの書き方 (1 枚ごとに全部から自分を除いた並び) の写し
  const eg = (list: SpecPhoto[]) => list.slice(0, 3).map(q => (q.path as string).split('/').pop()).join('・') + (list.length > 3 ? ' ほか' : '');
  const oldDup = (list: SpecPhoto[]) => list.map(p => '中身が同じ写真があります (' + eg(list.filter(q => q !== p)) + ')');
  const ps = (n: number) => Array.from({ length: n }, (_, i) => ({ xml: 'R/PHOTO/PHOTO.XML', name: 'P' + i + '.JPG', path: 'R/PHOTO/PIC/P' + i + '.JPG', date: '', division: '', start: '', end: '', construction: false, hash: 'h', size: 1 } as SpecPhoto));
  test('1〜9 枚で文が前と同じ', () => {
    for (let n = 1; n <= 9; n++) expect(photoSpecFindings(ps(n)).map(f => f.msg)).toEqual(n < 2 ? [] : oldDup(ps(n)));
  });
  test('同じ中身が 2 万枚でもすぐ終わる (前は枚数の 2 乗)', () => {
    const t = performance.now();
    expect(photoSpecFindings(ps(20000))).toHaveLength(20000);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe('HTML のエスケープ (escapeHtml)', () => {
  const old = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&#39;');
  test('乱数の文字で前の 5 回の置き換えと同じ', () => {
    const pool = 'ab&<>"\'写真 ;#x\n　';
    for (let t = 0; t < 2000; t++) {
      let s = ''; const n = rnd(20); for (let i = 0; i < n; i++) s += pool[rnd(pool.length)];
      expect(escapeHtml(s)).toBe(old(s));
    }
    expect(escapeHtml('&amp;')).toBe('&amp;amp;');
    expect(escapeHtml(5)).toBe('');
    expect(escapeHtml('写真')).toBe('写真');
  });
});

describe('フォルダの管理ファイルの項目 (extractFolderItems)', () => {
  const doc = (s: string) => new DOMParser().parseFromString(s, 'text/xml');
  test('写真 1 枚ごとの記録は入れず、基礎情報は入れる', () => {
    const items = extractFolderItems(doc(photoXml(3000).replace(/^[^\n]*\n[^\n]*\n/, '')));
    expect(items).toEqual([{ tag: '写真フォルダ名', value: 'PHOTO/PIC', isRef: false }]);
  });
  test('リポジトリの見本の PHOTO.XML (記録だけ) は項目なし', () => {
    const xml = fs.readFileSync(path.resolve(__dirname, '../fixtures/PHOTO.XML'), 'utf8');
    expect(extractFolderItems(doc(xml))).toEqual([]);
  });
  test('ルートの子にファイルの名前があれば (報告書ファイル情報・図面情報) その子の葉を除き、ファイルの名前の無い子は今までどおり', () => {
    const d = doc('<reportdata><共通情報><適用要領基準>土木</適用要領基準></共通情報><報告書ファイル情報><報告書名>A</報告書名><報告書ファイル名>REP01.PDF</報告書ファイル名></報告書ファイル情報>' +
      '<報告書ファイル情報><報告書名>B</報告書名><報告書ファイル日本語名>b.pdf</報告書ファイル日本語名></報告書ファイル情報>' +
      '<サブフォルダ情報><サブフォルダ名>ORG001</サブフォルダ名><資料><ファイル><オリジナルファイル名>X.DOCX</オリジナルファイル名></ファイル></資料></サブフォルダ情報></reportdata>');
    expect(extractFolderItems(d).map(i => i.tag + '=' + i.value)).toEqual(['適用要領基準=土木', '報告書名=B', '報告書ファイル日本語名=b.pdf', 'サブフォルダ名=ORG001']);
    expect(folderShallowLeaves(d.documentElement).map(e => e.nodeName)).toEqual(['適用要領基準', '報告書名', '報告書ファイル日本語名', 'サブフォルダ名']);
  });
  test('深い項目 (deep、INDEX_C など) は今までどおり全部', () => {
    const d = doc('<constdata><基礎情報><写真ファイル名>P1.JPG</写真ファイル名></基礎情報><a><b><c><e>深い</e></c></b></a></constdata>');
    expect(extractFolderItems(d, true).map(i => i.value)).toEqual(['P1.JPG', '深い']);
  });
});

describe('XML の子は兄弟のつながりでたどる (children を作らない)', () => {
  test('大きな管理ファイルを回す所に el.children.length・Array.from(el.children) を戻さない', () => {
    expect(src('app/delivery/folder-scan.ts')).not.toMatch(/el\.children\.length|\(el: any\) => el\.children\.length/);
    expect(src('app/shell/tree-sort.ts')).not.toMatch(/function childByName[^}]*Array\.from\(el\.children\)/);
    expect(src('common/photo-check.ts')).not.toMatch(/kids = e\.children|e\.children\.length - 1/);
    expect(src('common/spec-check.ts')).not.toMatch(/for \(const c of Array\.from\(el\.children\)\) walk/);
  });
  test('folder-scan は大きな管理ファイルの葉の途中でも手を離す', () => {
    expect(src('app/delivery/folder-scan.ts')).toMatch(/performance\.now\(\) - sliceT0 > SCAN_SLICE_MS[^]*?LoadCancel\.check\(\)/);
  });
});
