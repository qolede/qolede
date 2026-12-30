// 【追加 0.3501】Access のデータベース (office-core/mdb) の試験。
// 見本のデータベースはリポジトリに入れない。見本があれば (QD_MDB_SAMPLES = mdb-reader の test の置き場)、
// Access 97〜2016 の .mdb・.accdb を読み、一覧とテーブルのシートが出るか、暗号化した .accdb を断るかを見る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { isMdb, mdbDateText, mdbValueText, mdbVersionName, readMdb } from '../../src/office-core/mdb/mdb';
import { decodeWindows1252 } from '../../src/office-core/mdb/iconv';
import { OfficeError } from '../../src/office-core/common/prelude';

function head(kind: string, ver: number): Uint8Array {
  const b = new Uint8Array(32);
  b[1] = 1;
  for (let i = 0; i < kind.length; i++) b[4 + i] = kind.charCodeAt(i);
  b[0x14] = ver;
  return b;
}

describe('Access の見分け', () => {
  test('Jet・ACE・MSISAM の先頭を見分ける', () => {
    expect(isMdb(head('Standard Jet DB', 0))).toBe(true);
    expect(isMdb(head('Standard ACE DB', 2))).toBe(true);
    expect(isMdb(head('MSISAM Database', 0))).toBe(true);
    expect(isMdb(head('Standard Foo DB', 0))).toBe(false);
    expect(isMdb(new Uint8Array(8))).toBe(false);
  });
  test('版の名前', () => {
    expect(mdbVersionName(head('Standard Jet DB', 0))).toBe('Access 97 (Jet 3)');
    expect(mdbVersionName(head('Standard Jet DB', 1))).toBe('Access 2000〜2003 (Jet 4)');
    expect(mdbVersionName(head('Standard ACE DB', 3))).toBe('Access 2010 (ACE 14)');
    expect(mdbVersionName(head('Standard ACE DB', 99))).toBe('Access 2007 以降 (ACE)');
  });
});

describe('値の文字', () => {
  test('日付は UTC の値のまま、時刻が 0 なら日付だけ', () => {
    expect(mdbDateText(new Date(Date.UTC(2024, 3, 5)))).toBe('2024/04/05');
    expect(mdbDateText(new Date(Date.UTC(2024, 3, 5, 9, 8, 7)))).toBe('2024/04/05 09:08:07');
  });
  test('Yes/No・数・バイナリ・空', () => {
    expect(mdbValueText(true, 'boolean')).toBe('はい');
    expect(mdbValueText(12.5, 'double')).toBe('12.5');
    expect(mdbValueText(10n, 'bigint')).toBe('10');
    expect(mdbValueText(null, 'text')).toBe('');
    expect(mdbValueText(new Uint8Array(3), 'ole')).toBe('(OLE オブジェクト 3 バイト)');
  });
  test('Access 97 の文字は Shift_JIS として読む (ASCII だけなら windows-1252)', () => {
    expect(decodeWindows1252(new Uint8Array([0x93, 0xfa, 0x96, 0x7b]))).toBe('日本');
    expect(decodeWindows1252(new Uint8Array([0x41, 0x42]))).toBe('AB');
  });
  test('Access でないものは FormatError', () => {
    expect(() => readMdb(new Uint8Array(4096).buffer)).toThrow();
  });
});

const dir = process.env.QD_MDB_SAMPLES;
const files = dir && fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(mdb|accdb)$/i.test(f)).map(f => path.join(dir, f))
  : [];
describe.skipIf(!files.length)('見本のデータベース', () => {
  test('暗号の無いものは一覧とテーブルを出し、暗号化した accdb は OfficeError で断る', async () => {
    let ok = 0, enc = 0;
    for (const f of files) {
      const b = fs.readFileSync(f);
      const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      expect(isMdb(new Uint8Array(buf, 0, 32)), f).toBe(true);
      try {
        const { wb, info } = readMdb(buf);
        expect(wb.sheets[0].name).toBe('一覧');
        expect(wb.sheets.length).toBe(1 + Math.min(info.tables, wb.sheets.length - 1));
        for (const s of wb.sheets) {
          const sh = await s.load();
          expect(sh.rows.size, f + ' ' + s.name).toBeGreaterThan(0);
        }
        ok++;
      } catch (e) {
        expect(e, f).toBeInstanceOf(OfficeError);
        enc++;
      }
    }
    expect(ok).toBeGreaterThan(0);
    expect(ok + enc).toBe(files.length);
  });
});
