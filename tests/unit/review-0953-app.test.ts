// @vitest-environment happy-dom
// 【追加 0.953】3 回目のコード全体のレビュー (0.952 が対象) の直しのうち、本体 (src/app) と DOM の要る分を確かめる。
import { describe, expect, test } from 'vitest';
import { extractRecordItems, findRecordNode } from './ref/folder-scan-ts/records';
import { extractSmartLabel } from './ref/folder-scan-ts/smart';
import { isTreeManagementXml } from '../../src/app/delivery/xml-in-tree';
import { Exif } from '../../src/app/formats/image/exif';
import { DataSearch } from '../../src/app/formats/data/data-search';
import { DataTreeState } from '../../src/app/formats/data/data-state';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadMtext, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { shdFill } from '../../src/office-core/ooxml/docx';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const leafOf = (d: Document, text: string) => Array.from(d.querySelectorAll('*')).find(e => e.children.length === 0 && (e.textContent || '').trim() === text) as Element;

const REPORT = `<reportdata DTD_version="04">
<報告書ファイル情報><報告書名>設計報告書</報告書名><報告書ファイル名>REPORT01.PDF</報告書ファイル名><報告書ファイル日本語名>報告書01.pdf</報告書ファイル日本語名>
<報告書オリジナルファイル情報><報告書オリジナルファイル名>REP01_01.DOC</報告書オリジナルファイル名><報告書オリジナルファイル日本語名>報告書01_01.DOC</報告書オリジナルファイル日本語名></報告書オリジナルファイル情報>
<報告書オリジナルファイル情報><報告書オリジナルファイル名>REP01_02.XLS</報告書オリジナルファイル名><報告書オリジナルファイル日本語名>報告書01_02.XLS</報告書オリジナルファイル日本語名></報告書オリジナルファイル情報>
</報告書ファイル情報>
<報告書ファイル情報><報告書名>数量計算書</報告書名><報告書ファイル名>REPORT02.PDF</報告書ファイル名><報告書ファイル日本語名>報告書02.pdf</報告書ファイル日本語名>
<報告書オリジナルファイル情報><報告書オリジナルファイル名>REP02_01.DOC</報告書オリジナルファイル名><報告書オリジナルファイル日本語名>報告書02_01.DOC</報告書オリジナルファイル日本語名></報告書オリジナルファイル情報>
</報告書ファイル情報></reportdata>`;

describe('D-01 REPORT.XML: 報告書が 2 件以上でも、記録は自分の報告書だけ', () => {
  const d = xml(REPORT);
  test('記録は 報告書ファイル情報 (文書の全体ではない)', () => {
    const rec = findRecordNode(leafOf(d, 'REPORT02.PDF'), 'REPORT') as Element;
    expect(rec.nodeName).toBe('報告書ファイル情報');   // 0.952 までは reportdata
    const items = extractRecordItems(rec, 'REPORT02.PDF');
    expect(items.some(i => i.value === '数量計算書')).toBe(true);
    expect(items.some(i => i.value === '設計報告書')).toBe(false);
  });
  test('表題は自分の報告書名と日本語名', () => {
    const rec = findRecordNode(leafOf(d, 'REPORT01.PDF'), 'REPORT');
    expect(extractSmartLabel(rec, 'REPORT01.PDF')!.title).toBe('設計報告書');   // 拡張子で終わる日本語名 (報告書01.pdf) は今までどおり表題に入れない
    expect(extractSmartLabel(findRecordNode(leafOf(d, 'REPORT02.PDF'), 'REPORT'), 'REPORT02.PDF')!.title).toBe('数量計算書');   // 0.952 までは別の報告書の名前
    const rec2 = findRecordNode(leafOf(d, 'REP01_02.XLS'), 'REPORT');
    expect(extractSmartLabel(rec2, 'REP01_02.XLS')!.title).toBe('設計報告書：報告書01_02.XLS');
  });
  test('写真 (写真情報 > 写真ファイル情報) は今までどおり 写真情報', () => {
    const p = xml('<photodata><写真情報><写真ファイル情報><写真ファイル名>P0000001.JPG</写真ファイル名></写真ファイル情報><撮影工種区分><写真タイトル>掘削状況</写真タイトル></撮影工種区分></写真情報></photodata>');
    expect((findRecordNode(leafOf(p, 'P0000001.JPG'), 'PHOTO') as Element).nodeName).toBe('写真情報');
  });
});

describe('D-02・D-04 参考図: ファイルの名前だけを参考図とし、参考図の日本語名を写真の表題にしない', () => {
  const p = xml(`<photodata><写真情報><写真ファイル情報><写真ファイル名>P0000001.JPG</写真ファイル名><写真ファイル日本語名></写真ファイル日本語名></写真ファイル情報>
<撮影工種区分><写真タイトル>掘削状況</写真タイトル></撮影工種区分>
<付加情報><参考図ファイル名>D0000001.JPG</参考図ファイル名><参考図ファイル日本語名>位置図.JPG</参考図ファイル日本語名><参考図タイトル>No.5 付近 位置図</参考図タイトル></付加情報></写真情報></photodata>`);
  const rec = findRecordNode(leafOf(p, 'P0000001.JPG'), 'PHOTO');
  test('参考図は D0000001.JPG だけ', () => {
    expect(extractRecordItems(rec, 'P0000001.JPG').filter(i => i.isRef).map(i => i.value)).toEqual(['D0000001.JPG']);   // 0.952 までは 位置図.JPG も
  });
  test('表題は 掘削状況 だけ', () => {
    expect(extractSmartLabel(rec, 'P0000001.JPG')!.title).toBe('掘削状況');
  });
});

describe('D-06 地質・土質調査の、フォルダと名前の違う管理ファイル', () => {
  test('COREPIC.XML・GRNDTST.XML・OTHRFLS.XML', () => {
    expect(isTreeManagementXml('BORING/PIC/COREPIC.XML')).toBe(true);
    expect(isTreeManagementXml('BORING/TEST/GRNDTST.XML')).toBe(true);
    expect(isTreeManagementXml('BORING/OTHRS/OTHRFLS.XML')).toBe(true);
    expect(isTreeManagementXml('BORING/DATA/BED0001.XML')).toBe(false);
  });
});

describe('M-2 XML の木の検索: 「名前」は要素名と属性の名前、「値」は属性の値と中の文字', () => {
  test('名前で PHOTO_FILE が見つかり、値では見つからない', () => {
    const d = xml('<photodata><PHOTO_INFO id="7"><PHOTO_FILE>P0001.JPG</PHOTO_FILE></PHOTO_INFO></photodata>');
    const file = { k: null, v: d.getElementsByTagName('PHOTO_FILE')[0], p: '', d: 2 } as any, info = { k: null, v: d.getElementsByTagName('PHOTO_INFO')[0], p: '', d: 1 } as any;
    const old = DataTreeState.target;
    try {
      DataTreeState.target = 'key';
      expect(DataSearch.targetText(file, null)).toContain('PHOTO_FILE');   // 0.952 までは ''
      expect(DataSearch.targetText(info, null)).toContain('id');
      DataTreeState.target = 'value';
      expect(DataSearch.targetText(file, null)).toBe('P0001.JPG');
      expect(DataSearch.targetText(info, null)).toBe('7');
    } finally { DataTreeState.target = old; }
  });
});

describe('M-5 EXIF: GPS の測地系を出す', () => {
  test('TOKYO', () => {
    // 【変更 0.9471】GPS の文字は rust/kernels の exif.rs (Exif._formatGps は移した)。GPS の IFD に緯度・経度・測地系を書いた TIFF を読む
    const b: number[] = [0x49, 0x49, 42, 0, 8, 0, 0, 0];
    const u16 = (v: number) => b.push(v & 255, v >> 8), u32 = (v: number) => b.push(v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24);
    u16(1); u16(0x8825); u16(4); u32(1); u32(26); u32(0);   // IFD0: GPS の IFD は 26
    u16(3);
    u16(0x0002); u16(5); u32(3); u32(68);
    u16(0x0004); u16(5); u32(3); u32(92);
    u16(0x0012); u16(2); u32(6); u32(116);
    u32(0);
    for (const v of [35, 0, 0, 139, 0, 0]) { u32(v); u32(1); }
    b.push(...[...'TOKYO'].map(c => c.charCodeAt(0)), 0);
    const out = Exif.fromTiff(Uint8Array.from(b).buffer)!;
    expect(out['GPS測地系']).toBe('TOKYO');
    expect(out['GPS緯度']).toBe('N 35°');
    expect(out['GPS経度']).toBe('E 139°');
  });
});

describe('V-1 文字を描くか省くかの外接矩形は、回転・行の数を見込む', () => {
  const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
  test('40 行の MTEXT は基準点の下まで、90 度の TEXT は上まで', () => {
    const mt = new CadMtext(new Point2D(0, 0), 3.5, Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\\P'), 0, 0, 1, '', P);
    const b = CadRenderer.cullBounds(mt as any)!;
    expect(b.minY).toBeLessThan(-40 * 3.5 * 1.2);   // bounds() は -3.5 まで
    const tx = new CadText(new Point2D(0, 0), 2.5, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 90, 1, '', 0, 0, null, false, P);
    expect(CadRenderer.cullBounds(tx as any)!.maxY).toBeGreaterThan(26 * 2.5 * 0.6);
  });
});

describe('F-6 docx の網掛け (w:shd)', () => {
  // 属性は名前空間の接頭辞を除いた名前 (localName) で引くので、試験では属性の並びだけを持つ代わりの要素を使う
  const el = (attrs: string) => ({ attributes: Array.from(attrs.matchAll(/w:(\w+)="([^"]*)"/g)).map(m => ({ localName: m[1], value: m[2] })) }) as unknown as Element;
  test('solid は w:color、pct は混ぜる、clear は w:fill', () => {
    expect(shdFill(el('w:val="solid" w:color="000000" w:fill="auto"'))).toBe('#000000');   // 0.952 までは塗りなし
    expect(shdFill(el('w:val="clear" w:color="auto" w:fill="FFFF00"'))).toBe('#FFFF00');
    expect(shdFill(el('w:val="pct50" w:color="000000" w:fill="FFFFFF"'))).toMatch(/^#(7F7F7F|808080)$/);
    expect(shdFill(el('w:val="clear" w:color="auto" w:fill="auto"'))).toBe(null);
  });
});
