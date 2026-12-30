// @vitest-environment happy-dom
// 【追加 0.874】0.848 のレビュー (担当 D) の直しの試験: 壊れた .doc・.jtdc のエラーの種類 (D7)、
// 結合にかかる行・列を添字で出す直し (0.418 のレビュー O6 の再検討) で、出る表が変わらないこと
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { SheetView } from '../../src/office-core/common/sheet-view';
import { unwrapJtdc } from '../../src/office-core/jtd/lh5';
import { FormatError, errorKind } from '../../src/common/errors';

/** 小さい複合文書 (CFB、512 バイトのセクタ)。流れはどれも 4,096 バイト (ミニの流れにしない大きさ) */
function cfb(streams: { name: string; data: Uint8Array }[]) {
  const SEC = 512, per = 8;
  const n = 2 + streams.length * per;
  const u8 = new Uint8Array(SEC * (1 + n)), dv = new DataView(u8.buffer);
  u8.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], 0);
  dv.setUint16(24, 0x3E, true); dv.setUint16(26, 3, true); dv.setUint16(28, 0xFFFE, true); dv.setUint16(30, 9, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, 1, true); dv.setUint32(48, 1, true); dv.setUint32(56, 4096, true); dv.setUint32(60, 0xFFFFFFFE, true); dv.setUint32(68, 0xFFFFFFFE, true);
  for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i === 0 ? 0 : 0xFFFFFFFF, true);
  const sec = (i: number) => SEC * (1 + i);
  // FAT (セクタ 0): 0 = FAT、1 = ディレクトリ (終わり)、あとは流れの鎖
  for (let i = 0; i < SEC / 4; i++) dv.setUint32(sec(0) + i * 4, 0xFFFFFFFF, true);
  dv.setUint32(sec(0), 0xFFFFFFFD, true); dv.setUint32(sec(0) + 4, 0xFFFFFFFE, true);
  const entry = (i: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const o = sec(1) + i * 128;
    for (let k = 0; k < name.length; k++) dv.setUint16(o + k * 2, name.charCodeAt(k), true);
    dv.setUint16(o + 64, (name.length + 1) * 2, true); u8[o + 66] = type; u8[o + 67] = 1;
    dv.setUint32(o + 68, 0xFFFFFFFF, true); dv.setUint32(o + 72, right, true); dv.setUint32(o + 76, child, true);
    dv.setUint32(o + 116, start, true); dv.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFF, 0xFFFFFFFE, 0);
  streams.forEach((s, k) => {
    const first = 2 + k * per;
    for (let i = 0; i < per; i++) dv.setUint32(sec(0) + (first + i) * 4, i === per - 1 ? 0xFFFFFFFE : first + i + 1, true);
    u8.set(s.data.subarray(0, SEC * per), sec(first));
    entry(1 + k, s.name, 2, 0xFFFFFFFF, k + 1 < streams.length ? 2 + k : 0xFFFFFFFF, first, SEC * per);
  });
  return u8.buffer as ArrayBuffer;
}
/** ピース表の位置 (clx) だけを持つ Word 文書。clxAt から lcb バイト、ピース表の中の長さは inner */
function docBytes(clxAt: number, lcb: number, inner: number) {
  const wd = new Uint8Array(4096), dv = new DataView(wd.buffer);
  dv.setUint16(0, 0xA5EC, true); dv.setUint16(2, 0xC1, true);
  dv.setUint16(32, 14, true); dv.setUint16(62, 22, true);   // csw・cslw
  const fl = 34 + 14 * 2 + 2 + 22 * 4 + 2;
  dv.setUint32(fl + 33 * 8, clxAt, true); dv.setUint32(fl + 33 * 8 + 4, lcb, true);
  const tbl = new Uint8Array(4096);
  if (clxAt + 5 <= 4096) { tbl[clxAt] = 2; new DataView(tbl.buffer).setUint32(clxAt + 1, inner, true); }
  return cfb([{ name: 'WordDocument', data: wd }, { name: '0Table', data: tbl }]);
}
const openErr = (name: string, ab: ArrayBuffer) => OfficeCore.open(new File([ab], name), ab).then((d: any) => { d.destroy(); return null; }, (e: Error) => e);

describe('D7 壊れた .doc・.jtdc は「ファイルの壊れ」として伝える', () => {
  test('.doc: ピース表が表の流れの外まで続く (0.873 までは DataView の RangeError がそのまま出た)', async () => {
    const e = await openErr('a.doc', docBytes(4090, 100, 400));
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toBe('Word 文書 (.doc) の中身が壊れているため、読めませんでした。');
    expect(errorKind(e)).toBe('format');
  });
  test('.doc: 今までの案内 (本文の位置を読めない) はそのまま', async () => {
    const e = await openErr('a.doc', docBytes(100, 0, 0));
    expect(e && e.message).toBe('Word 文書の本文の位置を読めませんでした。');
    expect(errorKind(e)).toBe('user');
  });
  test('.jtdc: 展開できない中身', () => {
    const b = new Uint8Array(80);
    b[0] = 38;
    for (let i = 0; i < 22; i++) b[2 + i] = 'JustCompressedDocument'.charCodeAt(i);
    const e = (() => { try { unwrapJtdc(b); } catch (x) { return x as Error; } return null; })();
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toContain('圧縮した一太郎文書を展開できませんでした');
    const e2 = (() => { try { unwrapJtdc(new Uint8Array(4)); } catch (x) { return x as Error; } return null; })();
    expect(errorKind(e2)).toBe('format');
  });
});

describe('0.418 のレビュー O6 (再検討): 結合にかかる見える行・列', () => {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
    'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
  const fods = (rows: string) => '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS +
    ' office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet><table:table table:name="S">' + rows +
    '</table:table></office:spreadsheet></office:body></office:document>';
  const cell = (t: string, attr = '') => '<table:table-cell office:value-type="string"' + attr + '><text:p>' + t + '</text:p></table:table-cell>';
  const cov = (n = 1) => '<table:covered-table-cell' + (n > 1 ? ' table:number-columns-repeated="' + n + '"' : '') + '/>';
  const row = (inner: string, attr = '') => '<table:table-row' + attr + '>' + inner + '</table:table-row>';
  async function open(xml: string) {
    const b = Buffer.from(xml, 'utf8');
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fods'), ab);
    return { doc, sh: await doc.sheets[0].load() };
  }
  /** 0.873 までの出し方 (結合ごとに、見える行・列を全部なめる)。直した後の結果と比べる */
  function reference(v: any, sh: any) {
    const mergeAt = new Map<number, any>(), covered = new Set<number>();
    const maxC = Math.max(...v.vc);
    for (const m of sh.merges) {
      const rs = v.vr.filter((r: number) => r >= m.r1 && r <= m.r2), cs = v.vc.filter((c: number) => c >= m.c1 && c <= Math.min(m.c2, maxC));
      if (!rs.length || !cs.length) continue;
      mergeAt.set(v.K(rs[0], cs[0]), { rs: rs.length, cs: cs.length, m, r0: rs[0], c0: cs[0], rl: rs[rs.length - 1], cl: cs[cs.length - 1] });
      for (const r of rs) for (const c of cs) if (r !== rs[0] || c !== cs[0]) covered.add(v.K(r, c));
    }
    return { mergeAt, covered };
  }
  test('非表示の行・列をまたぐ結合、全部が非表示の結合、縦横の結合: 0.873 までの出し方と同じ', async () => {
    const hid = ' table:visibility="collapse"';
    const rows =
      '<table:table-column/><table:table-column' + hid + '/><table:table-column table:number-columns-repeated="4"/>' +
      row(cell('横 3 (中の列が非表示)', ' table:number-columns-spanned="3"') + cov(2) + cell('d') + cell('e') + cell('f')) +
      row(cell('縦 3 (中の行が非表示)', ' table:number-rows-spanned="3"') + cell('b') + cell('縦横', ' table:number-columns-spanned="2" table:number-rows-spanned="2"') + cov() + cell('e') + cell('f')) +
      row(cov() + cell('b') + cov(2) + cell('e') + cell('f'), hid) +
      row(cov() + cell('先頭が非表示の列', ' table:number-columns-spanned="2"') + cov() + cell('d') + cell('e') + cell('f')) +
      row(cell('全部が非表示の行', ' table:number-columns-spanned="2"') + cov() + cell('c') + cell('d') + cell('e') + cell('f'), hid) +
      row(cell('繰り返しの行の結合', ' table:number-columns-spanned="2"') + cov() + cell('c') + cell('d') + cell('e') + cell('f'), ' table:number-rows-repeated="30"');
    const { doc, sh } = await open(fods(rows));
    try {
      const v: any = new SheetView(doc, sh, document.createElement('div'));
      await v.build().catch(() => undefined);
      expect(sh.merges.length).toBe(5 + 30);
      const ref = reference(v, sh);
      expect(ref.mergeAt.size).toBe(4 + 30);   // 全部が非表示の行の結合は出ない
      expect(Array.from(v.mergeAt.entries())).toEqual(Array.from(ref.mergeAt.entries()));
      expect(Array.from(v.covered).sort((a: any, b: any) => a - b)).toEqual(Array.from(ref.covered).sort((a, b) => a - b));
      // 目で確かめる値: 1 行目の横 3 は、非表示の B 列を除いて 2 列ぶん。2〜4 行目の縦 3 は、非表示の 3 行目を除いて 2 行ぶん
      expect(v.mergeAt.get(v.K(1, 1))).toMatchObject({ rs: 1, cs: 2, r0: 1, c0: 1, cl: 3 });
      expect(v.mergeAt.get(v.K(2, 1))).toMatchObject({ rs: 2, cs: 1, rl: 4 });
      expect(v.mergeAt.get(v.K(4, 3))).toMatchObject({ rs: 1, cs: 1, c0: 3 });   // B 列 (非表示) から始まる結合は、見える C 列から
      expect(v.covered.has(v.K(1, 3))).toBe(true);
      expect(v.covered.has(v.K(1, 2))).toBe(false);   // 非表示の列は数えない
    } finally { doc.destroy(); }
  });
  test('結合のある行を 20,000 回繰り返した表も、行の数だけ結合を持って組み立てられる', async () => {
    const { doc, sh } = await open(fods(row(cell('H', ' table:number-columns-spanned="2"') + cov() + cell('x'), ' table:number-rows-repeated="20000"')));
    try {
      expect(sh.merges.length).toBe(20000);
      const v: any = new SheetView(doc, sh, document.createElement('div'));
      await v.build().catch(() => undefined);
      expect(v.mergeAt.size).toBe(20000);
      expect(v.covered.size).toBe(20000);
      expect(v.mergeAt.get(v.K(20000, 1))).toMatchObject({ rs: 1, cs: 2, r0: 20000, c0: 1, cl: 2 });
    } finally { doc.destroy(); }
  });
});
