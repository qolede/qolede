// @vitest-environment happy-dom
// 【追加 0.5181】速さのレビュー 11 巡目 1 回目 (99 回目) の直しを確かめる。
//   R1 .dbf を表にするとき、ASCII だけの値は TextDecoder を通さない (fieldText)。乱数の表で 0.5161 までの読み方と同じ CSV になる
//   R2 大きな xlsx のシートの行の塊を、決まった形なら DOMParser を通さずに読む (scanSheetRows)。乱数のシートで DOMParser の読み方と同じ
//   R3 SVG の解析を分け合う文書は写さない (SvgParse)。レイヤの欄は書き換えるときだけ写す (SvgLayers.linksOut)
import { describe, expect, test } from 'vitest';
import { Dbf } from '../../src/app/formats/geo/shapefile-view';
import { SvgLayers } from '../../src/app/formats/image/svg-layers';
import { XLSX_SHEET_SPLIT_BYTES } from '../../src/common/limits';
import { defaultXf, readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { XlsxScan, scanSheetRows, readXlsxSheet as refReadXlsxSheet } from './ref/xlsx-ts';   // 【変更 0.9915】0.9914 までのもの (部品 [xlsx.rs] と比べる)
import { parseTheme } from '../../src/office-core/common/prelude';

// 決まった種の乱数 (毎回同じ)
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; }; }

describe('R1 .dbf の文字の項目', () => {
  // 0.5161 までの読み方 (値ごとに TextDecoder)
  const oldCsv = (u8: Uint8Array, enc: string) => {
    const h = Dbf.head(u8), dec = new TextDecoder(enc);
    Dbf.decodeNames(h, dec);
    const q = (s: string) => /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
    const lines = [h.fields.map(f => q(f.name)).join(',')];
    for (let i = 0; i < h.records; i++) {
      const rec = u8.subarray(h.headerLen + i * h.recordLen, h.headerLen + (i + 1) * h.recordLen);
      if (rec[0] === 0x2A) continue;
      lines.push(h.fields.map(f => {
        const b = rec.subarray(f.off, f.off + f.len);
        if (f.type === 'C') return q(dec.decode(b).replace(/[\0 ]+$/, ''));
        if (f.type === 'X') return q(dec.decode(b).replace(/[\0 ]+$/, '').trim());
        return q(Array.from(b, c => String.fromCharCode(c)).join('').replaceAll('\0', '').trim());
      }).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  };
  const make = (rows: number, r: () => number) => {
    const fields: [string, string, number][] = [['NAME', 'C', 20], ['N', 'N', 10], ['NOTE', 'C', 12], ['X', 'X', 8]];
    const recLen = 1 + fields.reduce((a, f) => a + f[2], 0), headLen = 32 + 32 * fields.length + 1;
    const u8 = new Uint8Array(headLen + rows * recLen + 1);
    const dv = new DataView(u8.buffer);
    u8[0] = 3; dv.setUint32(4, rows, true); dv.setUint16(8, headLen, true); dv.setUint16(10, recLen, true);
    let off = 1;
    fields.forEach(([n, t, l], i) => { const p = 32 + 32 * i; for (let k = 0; k < n.length; k++) u8[p + k] = n.charCodeAt(k); u8[p + 11] = t.charCodeAt(0); u8[p + 16] = l; off += l; });
    u8[headLen - 1] = 0x0D;
    // 値の部品: ASCII・Shift_JIS の 2 バイト・半角カナ・NUL・空白・ESC・引用符・カンマ・前後の空白・壊れた 2 バイト
    const parts = [[0x41], [0x7A], [0x20], [0x00], [0x1B], [0x22], [0x2C], [0x82, 0xA0], [0x88, 0x9F], [0xB1], [0x82], [0x5C], [0x0D, 0x0A], [0x09]];
    for (let i = 0; i < rows; i++) {
      const at = headLen + i * recLen;
      u8[at] = r() < 0.05 ? 0x2A : 0x20;
      let p = at + 1;
      for (const [, , l] of fields) {
        const end = p + l;
        let q = p;
        const n = Math.floor(r() * (l + 2));
        for (let k = 0; k < n && q < end; k++) for (const b of parts[Math.floor(r() * parts.length)]) if (q < end) u8[q++] = b;
        const fill = r() < 0.5 ? 0x20 : 0x00;
        while (q < end) u8[q++] = fill;
        p = end;
      }
    }
    u8[u8.length - 1] = 0x1A;
    return u8;
  };
  test('乱数の表 (Shift_JIS・UTF-8・windows-1252・EUC-JP・ISO-2022-JP・UTF-16LE) で 0.5161 までと同じ CSV', () => {
    const r = rng(5181);
    for (const enc of ['shift_jis', 'utf-8', 'windows-1252', 'euc-jp', 'iso-2022-jp', 'utf-16le']) {
      for (let t = 0; t < 6; t++) {
        const u8 = make(400, r);
        expect(Dbf.toCsv(u8, enc).csv, enc).toBe(oldCsv(u8, enc));
      }
    }
  });
});

describe('R2 xlsx のシートの行を DOMParser を通さずに読む', () => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const texts = ['測点', 'A&B', '<tag>', ' 前後 ', 'a_x000D_b', '"q"', "it's", '&#9731;', '改\n行', 'x\r\ny', '1.5', '', '  '];
  const cell = (r: () => number, ref: string | null) => {
    const k = Math.floor(r() * 10), s = r() < 0.3 ? ' s="' + Math.floor(r() * 3) + '"' : '';
    const at = ref ? ' r="' + ref + '"' : '';
    const t = texts[Math.floor(r() * texts.length)];
    const f = r() < 0.2 ? (r() < 0.5 ? '<f>SUM(A1:A2)&gt;0</f>' : '<f t="shared" si="0"/>') : '';
    switch (k) {
      case 0: return '<c' + at + s + ' t="s"><v>' + Math.floor(r() * 4) + '</v></c>';
      case 1: return '<c' + at + s + ' t="inlineStr"><is><t' + (r() < 0.5 ? ' xml:space="preserve"' : '') + '>' + esc(t) + '</t></is></c>';
      case 2: return '<c' + at + s + ' t="str">' + f + '<v>' + esc(t).replaceAll('\r', r() < 0.5 ? '&#13;' : '\r') + '</v></c>';
      case 3: return '<c' + at + s + ' t="b"><v>' + (r() < 0.5 ? '1' : ' 0 ') + '</v></c>';
      case 4: return '<c' + at + s + ' t="e"><v>#N/A</v></c>';
      case 5: return '<c' + at + s + ' t="d"><v>2026-12-1' + Math.floor(r() * 10) + (r() < 0.5 ? 'T10:00:00' : '') + '</v></c>';
      case 6: return '<c' + at + s + '/>';
      case 7: return '<c' + at + s + '>' + f + '<v>' + (r() * 1e6 - 5e5).toFixed(3) + '</v></c>';
      case 8: return '<c' + at + s + ' t="inlineStr"><is/></c>';
      default: return '<c' + at + s + '><v>' + esc(t) + '</v></c>';
    }
  };
  const sheet = (rows: number, r: () => number) => {
    let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="' + NS + '" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac"><sheetData>';
    for (let i = 1; i <= rows; i++) {
      const ra = r() < 0.9 ? ' r="' + i + '"' : '';
      const extra = (r() < 0.3 ? ' spans="1:6"' : '') + (r() < 0.2 ? ' ht="20" customHeight="1"' : '') + (r() < 0.1 ? ' hidden="1"' : '') + (r() < 0.1 ? " s='1' customFormat='1'" : '') + (r() < 0.3 ? ' x14ac:dyDescent="0.25"' : '');
      if (r() < 0.05) { s += '<row' + ra + extra + '/>'; continue; }
      s += '<row' + ra + extra + '>' + (r() < 0.2 ? '\n  ' : '');
      const n = Math.floor(r() * 7);
      for (let c = 0; c < n; c++) s += cell(r, r() < 0.8 ? String.fromCharCode(65 + c) + i : null) + (r() < 0.1 ? '\r\n' : '');
      s += '</row>';
    }
    return s + '</sheetData></worksheet>';
  };
  const sst = [{ text: 'い' }, { text: 'ろ', runs: [{ text: 'ろ', font: null }] }, { text: '' }, { text: 'は&' }];
  const styles = { xfs: [defaultXf(), defaultXf(), defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null };
  const read = (xml: string, f: typeof readXlsxSheet = refReadXlsxSheet) => {
    const z: any = { size: () => XLSX_SHEET_SPLIT_BYTES + 1, text: async (p: string) => (p.endsWith('.rels') ? null : xml), xml: async () => null, bytes: async () => null };
    return f(z, 'xl/worksheets/sheet1.xml', sst as any, parseTheme(null), styles, { get: async () => null } as any, false);
  };
  test('乱数のシート 40 枚で、文字のまま読んでも DOMParser で読んでも同じ行・セル', async () => {
    const r = rng(99);
    let scannedRows = 0;
    for (let t = 0; t < 40; t++) {
      const xml = sheet(300, r);
      const body = xml.slice(xml.indexOf('<sheetData>') + 11, xml.indexOf('</sheetData>'));
      const sc = scanSheetRows(body);
      expect(sc, 'この形は文字のまま読める').not.toBeNull();
      scannedRows += sc!.length;
      XlsxScan.on = false;
      const a = await read(xml);
      XlsxScan.on = true;
      const b = await read(xml);
      expect(JSON.stringify([...b.rows])).toBe(JSON.stringify([...a.rows]));
      const c = await read(xml, readXlsxSheet);   // 【追加 0.9915】部品 (xlsx.rs) で読んでも同じ
      expect(JSON.stringify([...c.rows])).toBe(JSON.stringify([...a.rows]));
    }
    expect(scannedRows).toBeGreaterThan(10000);
  });
  test('値の読み方: 実体参照・文字参照・改行の決まり・属性の空白', () => {
    const rows = scanSheetRows('<row r="1" note="a\tb\r\nc&#10;d"><c r="A1" t="str"><v>x&lt;&amp;&#x41;&#66;\r\ny\rz</v></c><c r="B1" t="inlineStr"><is><t>&quot;&apos;&gt;</t></is></c></row>')!;
    expect(rows[0].a).toEqual([['r', '1'], ['note', 'a b c\nd']]);
    expect(rows[0].cells[0].v).toBe('x<&AB\ny\nz');
    expect(rows[0].cells[1].is).toBe('"\'>');
    expect(rows[0].cells[1].v).toBeNull();
  });
  test('決まった形でないものは null (DOMParser に任せる)', () => {
    const bad = [
      '<row r="1"><c t="inlineStr"><is><r><t>書式</t></r></is></c></row>',   // 書式の付いた文字
      '<row r="1"><c t="inlineStr"><is><t>あ</t><rPh sb="0" eb="1"><t>ア</t></rPh></is></c></row>',   // ふりがな
      '<row r="1"><c t="inlineStr"><is><t>a</t><t>b</t></is></c></row>',   // <t> が 2 つ
      '<row r="1"><x:c r="A1"><x:v>1</x:v></x:c></row>',   // 接頭辞
      '<row r="1" xmlns="urn:other"><c><v>1</v></c></row>',   // 名前空間の宣言
      '<row r="1"><c><v>&nbsp;</v></c></row>',   // XML に無い実体参照
      '<row r="1"><c><v>&#0;</v></c></row>',   // XML に無い文字
      '<row r="1"><c><v>a & b</v></c></row>',   // 裸の &
      '<row r="1"><c><v>1</v><v>2</v></c></row>',   // <v> が 2 つ
      '<row r="1"><c><extLst/></c></row>',   // 知らない子
      '<row r="1">文字<c><v>1</v></c></row>',   // 行の中の文字
      '<row r="1"><c><v>1</v></c>',   // 閉じていない
      '<row r="1"><c><v>1</c></row>',   // 入れ子の誤り
      '<c><v>1</v></c>',   // 行の外のセル
      '<row r="1"><c r="A1"><v>1</v></c></row></row>',
    ];
    for (const b of bad) expect(scanSheetRows(b), b).toBeNull();
    expect(scanSheetRows('')).toEqual([]);
    expect(scanSheetRows(' \n<row/>\r\n')!.length).toBe(1);
  });
});

describe('R3 SVG のレイヤの欄が書き換えうるか', () => {
  const doc = (inner: string) => new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' + inner + '</svg>', 'image/svg+xml');
  test('成果品の中のファイルを指す <image> だけを数える', () => {
    expect(SvgLayers.linksOut(doc('<path d="M0 0"/>'))).toBe(false);
    expect(SvgLayers.linksOut(doc('<image href="data:image/png;base64,AA"/><image xlink:href="#a"/><image href="https://example.invalid/a.png"/><image href="/abs.png"/><image href="C:\\x\\a.png"/>'))).toBe(false);
    expect(SvgLayers.linksOut(doc('<image xlink:href="P0000001.JPG"/>'))).toBe(true);
    expect(SvgLayers.linksOut(doc('<image href="../PIC/a.jpg"/>'))).toBe(true);
  });
});
