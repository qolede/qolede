// @vitest-environment happy-dom
// 【追加 0.1321】18 回目のコード全体レビューの直し
import { describe, expect, test } from 'vitest';
import { encodingLabel, xmlHeadEncoding, xmlDeclEncoding } from '../../src/common/text/encoding';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { specCheck } from '../../src/common/delivery/spec-check';
import { DataRead } from '../../src/app/formats/data/data-read';
import { DataShow } from '../../src/app/formats/data/data-show';
import { DataSearch } from '../../src/app/formats/data/data-search';
import { DataTreeState } from '../../src/app/formats/data/data-state';

const sjis = (s: string) => {   // 試験の字 (ASCII と「面」「北」) だけの Shift_JIS
  const t: Record<string, number[]> = { '面': [0x96, 0xCA], '北': [0x96, 0x6B] };
  const o: number[] = [];
  for (const ch of s) { if (t[ch]) o.push(...t[ch]); else o.push(ch.charCodeAt(0)); }
  return new Uint8Array(o);
};
const fake = (bytes: Uint8Array, step = 64) => ({
  size: bytes.length,
  stream: () => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += step) c.enqueue(bytes.slice(i, i + step)); c.close(); } })
} as unknown as File);
const lx = (decl: string, name: string) => decl + '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"><Surfaces><Surface name="' + name + '"><Definition surfType="TIN"><Pnts>' +
  '<P id="1">0 0 1</P><P id="2">0 10 2</P><P id="3">10 0 3</P></Pnts><Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>';

describe('R1 XML の文字コードの宣言', () => {
  test('encodingLabel: TextDecoder の知らない cp932・EUC_JP などを言い換える。知っている名前は変えない', () => {
    expect(encodingLabel('cp932')).toBe('shift_jis');
    expect(encodingLabel('CP932')).toBe('shift_jis');
    expect(encodingLabel('Windows-932')).toBe('shift_jis');
    expect(encodingLabel('EUC_JP')).toBe('euc-jp');
    expect(encodingLabel('eucJP')).toBe('euc-jp');
    expect(encodingLabel('utf_8')).toBe('utf-8');
    expect(encodingLabel('Shift_JIS')).toBe('Shift_JIS');
    expect(encodingLabel('MS932')).toBe('MS932');
    expect(encodingLabel('x-unknown-zz')).toBe('x-unknown-zz');
    expect(xmlDeclEncoding('<?xml version="1.0" encoding="cp932"?>')).toBe('cp932');   // 宣言の名前は元のまま (簡易整合確認の知らせに出す)
  });
  test('xmlHeadEncoding: BOM → 宣言。1 バイトの字で読めた encoding="utf-16" は使わない', () => {
    const e = (s: string) => new TextEncoder().encode(s);
    expect(xmlHeadEncoding(new Uint8Array([0xFF, 0xFE, 0x3C, 0]))).toBe('utf-16le');
    expect(xmlHeadEncoding(e('﻿<?xml version="1.0" encoding="Shift_JIS"?>'))).toBe('utf-8');
    expect(xmlHeadEncoding(e('<?xml version="1.0" encoding="utf-16"?><a/>'))).toBeNull();
    expect(xmlHeadEncoding(e('<?xml version="1.0" encoding="cp932"?><a/>'))).toBe('shift_jis');
    expect(xmlHeadEncoding(e('<?xml version="1.0" encoding="EUC_JP"?><a/>'))).toBe('euc-jp');
    expect(xmlHeadEncoding(e('<?xml version="1.0"?><a/>'))).toBeNull();
    expect(xmlHeadEncoding(e('<a encoding="Shift_JIS"/>'))).toBeNull();
  });
  test('大きな LandXML の道: .NET の書いた encoding="utf-16" の UTF-8 でも面を読む (0.1301 までは UTF-16 で読み 0 面)', async () => {
    const bytes = new TextEncoder().encode(lx('<?xml version="1.0" encoding="utf-16"?>', '計画面'));
    const r: any = await LandXmlDraw.scan(fake(bytes), () => true, () => {});
    expect(r.tins.length).toBe(1);
    expect(r.tins[0].n).toBe(3);
    expect(r.tins[0].name).toBe('計画面');
  });
  test('大きな LandXML の道: cp932 の宣言の Shift_JIS も面の名前が化けない', async () => {
    const r: any = await LandXmlDraw.scan(fake(sjis(lx('<?xml version="1.0" encoding="cp932"?>', '北面'))), () => true, () => {});
    expect(r.tins.length).toBe(1);
    expect(r.tins[0].name).toBe('北面');
  });
});

describe('R2 データの木の検索を NFKC で', () => {
  test('全角の「ＤＷＧ」「１２３」・半角カナで当たり、元の字の位置に印が付く', () => {
    const p = DataRead.parse(JSON.stringify({ a: 'dwg の図面', b: '番号 123', c: 'ガイド', d: 'x' }), 'json');
    const host = document.createElement('div');
    document.body.appendChild(host);
    DataShow.show(host, p, 'a.json');
    DataSearch.search('ＤＷＧ');
    expect(DataTreeState.hits.map(c => c[c.length - 1].k)).toEqual(['a']);
    DataSearch.search('１２３');
    expect(DataTreeState.hits.map(c => c[c.length - 1].k)).toEqual(['b']);
    DataSearch.search('ｶﾞｲﾄﾞ');
    expect(DataTreeState.hits.map(c => c[c.length - 1].k)).toEqual(['c']);
    const marks = Array.from(host.querySelectorAll('mark')).map(m => m.textContent);
    expect(marks).toContain('ガイド');
    DataSearch.search('　');
    expect(DataTreeState.hits.length).toBe(0);
    host.remove();
  });
});

describe('R3 分けて納めた成果品の 2 枚目のシリアル番号', () => {
  const KNOWN = new Set(['PHOTO', 'PIC']);
  const idx = (all: number) => ({ path: 'R/INDEX_C.XML', encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n<constdata><基礎情報><メディア番号>2</メディア番号><メディア総枚数>' + all + '</メディア総枚数></基礎情報></constdata>' });
  const photo = (from: number, to: number) => {
    let b = '<?xml version="1.0" encoding="Shift_JIS"?>\n<photodata>';
    for (let i = from; i <= to; i++) b += '<写真情報><シリアル番号>' + i + '</シリアル番号></写真情報>';
    return { path: 'R/PHOTO/PHOTO.XML', encoding: 'Shift_JIS', text: b + '</photodata>' };
  };
  const gaps = (all: number, from: number, to: number) => specCheck({ files: ['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML'], xmls: [idx(all), photo(from, to)], dtds: new Map(), knownFolders: KNOWN })
    .findings.filter(f => /シリアル番号に抜け/.test(f.msg)).map(f => f.msg);
  test('2 枚目 (501〜1000) には抜けを出さない。途中の抜けは出す', () => {
    expect(gaps(2, 501, 1000)).toEqual([]);
    const s = specCheck({ files: ['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML'], xmls: [idx(2), { ...photo(501, 600), text: photo(501, 600).text.replace('<シリアル番号>550<', '<シリアル番号>9999<') }], dtds: new Map(), knownFolders: KNOWN });
    expect(s.findings.some(f => /抜けがあります \(550/.test(f.msg))).toBe(false);   // 9999 で範囲が広がるときは今までどおり出さない
    const t = photo(501, 600);
    const s2 = specCheck({ files: ['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML'], xmls: [idx(2), { ...t, text: t.text.replace('<写真情報><シリアル番号>550</シリアル番号></写真情報>', '') }], dtds: new Map(), knownFolders: KNOWN });
    expect(s2.findings.filter(f => /シリアル番号に抜け/.test(f.msg)).map(f => f.msg)[0]).toMatch(/\(550\)/);
  });
  test('1 枚で納めたものは今までどおり 1 から数える', () => {
    expect(gaps(1, 3, 100)[0]).toMatch(/\(1・2\)/);
  });
});
