// 【追加 0.970】DWG の仕様書 (Open Design Specification for .dwg files 5.4.1) と突き合わせた直しの試験
//   区画のページの位置 (0 のページ・詰め物)・暗号化の印・色見本の色の RGB・BLL の長さ・ヘッダーの線種の尺度・
//   図形の線種の尺度・コードページの番号
import { describe, expect, test } from 'vitest';
import { CadLine, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { DwgKernel } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { assembleVia } from './dwg-r2004-secs-make';   // 【変更 0.11441】assemblePages は部品に移した
import { UserError } from '../../src/common/errors';

/** ビットを順に書く道具 (dwg-0580.test.ts と同じ) */
class W {
  bits: number[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  bd(v: number) { this.n(0, 2); return this.rd(v); }
  text(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
  bytes() {
    const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 8);
    this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
    return u;
  }
}

describe('区画のページの組み立て (仕様書 4.5・5)', () => {
  const pg = (start: number, ...v: number[]) => ({ data: new Uint8Array(v), start });
  test('書かれていない (0 だけの) ページの所は 0 で埋め、後ろのページは「始まりの位置」に置く', () => {
    const out = assembleVia([pg(0, 1, 2), pg(4, 5, 6)], 6);
    expect([...out]).toEqual([1, 2, 0, 0, 5, 6]);
  });
  test('区画の大きさより後ろ (最後のページの詰め物) は切る', () => {
    const out = assembleVia([pg(0, 1, 2, 3, 4), pg(4, 5, 6, 9, 9)], 6);
    expect([...out]).toEqual([1, 2, 3, 4, 5, 6]);
  });
  test('位置の記録がおかしい (重なる) ときは並んだ順につなぐ', () => {
    const out = assembleVia([pg(0, 1, 2), pg(1, 3, 4)], 4);
    expect([...out]).toEqual([1, 2, 3, 4]);
  });
});

describe('区画の表 (R2004 形式)', () => {
  /** 区画の表を 1 区画分作る。ページは圧縮なし (comp = 1) */
  const map = (name: string, encrypted: number, pages: [number, number, number][], size: number) => {
    const u = new Uint8Array(20 + 96 + pages.length * 16);
    const dv = new DataView(u.buffer);
    dv.setInt32(0, 1, true);
    const p = 20;
    dv.setBigUint64(p, BigInt(size), true);
    dv.setInt32(p + 8, pages.length, true);
    dv.setInt32(p + 12, 0x7400, true);
    dv.setInt32(p + 20, 1, true);
    dv.setInt32(p + 28, encrypted, true);
    for (let i = 0; i < name.length; i++) u[p + 32 + i] = name.charCodeAt(i);
    pages.forEach(([id, dSize, start], i) => {
      const q = p + 96 + i * 16;
      dv.setInt32(q, id, true); dv.setInt32(q + 4, dSize, true); dv.setBigUint64(q + 8, BigInt(start), true);
    });
    return u;
  };
  // ファイル: ページ 1 は 0x00 から、ページ 2 は 0x40 から (どちらも 32 バイトの見出しの後ろに中身)
  const file = new Uint8Array(0x80);
  file.set([1, 2, 3, 4], 32);
  file.set([7, 8], 0x40 + 32);
  const pages = [{ id: 1, addr: 0 }, { id: 2, addr: 0x40 }];
  test('ページの位置どおりに組み立てる (間の 0 のページを埋める)', () => {
    const secs = DwgHelpers.readR2004DataSections(file, map('AcDb:Handles', 0, [[1, 4, 0], [2, 2, 8]], 10), pages, ['AcDb:Handles']);
    expect([...secs.get('AcDb:Handles')!]).toEqual([1, 2, 3, 4, 0, 0, 0, 0, 7, 8]);
  });
  test('暗号化された区画 (Encrypted = 1) は、パスワードで保護されていると知らせる', () => {
    expect(() => DwgHelpers.readR2004DataSections(file, map('AcDb:Handles', 1, [[1, 4, 0]], 4), pages, ['AcDb:Handles'])).toThrow(UserError);
    expect(DwgHelpers.encryptedError().message).toContain('パスワード');
  });
  test('使わない区画は暗号化されていても読み飛ばす', () => {
    const secs = DwgHelpers.readR2004DataSections(file, map('AcDb:Preview', 1, [[1, 4, 0]], 4), pages, ['AcDb:Handles']);
    expect(secs.size).toBe(0);
  });
});

describe('ビットの読み方', () => {
  // 【変更 0.1223】0.970 は 0x4000 でも RGB を読んだが、LibreDWG・ACadSharp・libdxfrw はどれも読まない (dwg-bits.ts の readENC)。
  // 試験は libdxfrw-1221.test.ts と dwg-0580.test.ts に移した
  // 【変更 0.11001】BLL の読みは計算の部品 (dwg_bits.rs の bll)。部品は R2010 からの図形の見出しで代理図形の大きさを BLL で読むので、
  // その大きさ (REC 9) と、続く mode (BB、REC 10) がずれないかを見る。0.10962 までは DwgBitReader.readBLL を直に試した
  test('BLL の長さは 3 ビットの数 (1 は 001。3B なら 0 と読んでずれた)', () => {
    const head = (w: W) => { for (let i = 0; i < 32; i++) w.rc(0); const u = w.bytes(); return new DwgKernel(u).head(0, u.length * 8, 24, 1 | 2, 1e6); };
    const gfx = (w: W, n: number) => { for (let i = 0; i < n; i++) w.rc(i); return w; };
    const R = head(gfx(new W().n(1, 1).n(1, 3).rc(0x0A), 0x0A).n(2, 2).bl(0));
    expect(R[9]).toBe(0x0A);
    expect(R[10]).toBe(2);
    const R2 = head(gfx(new W().n(1, 1).n(2, 3).rc(0x0C).rc(0x00), 0x0C).n(1, 2).bl(0));
    expect(R2[9]).toBe(0x0C);
    expect(R2[10]).toBe(1);
  });
});

describe('ヘッダーの変数 (仕様書 9 章) の線種の尺度', () => {
  const SENT = [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F];
  /** ver の並びでヘッダーを書く。ltScale・textSize の前は既定の値 */
  const header = (ver: number, maint: number, ltScale: number, textSize: number) => {
    const w = new W();
    if (ver >= 27) w.n(0, 3);   // REQUIREDVERSIONS (BLL、長さ 0)
    w.bd(412148564080.0).bd(1).bd(1).bd(1);
    if (ver < 21) w.text('').text('').text('').text('');
    w.bl(24).bl(0);
    if (ver <= 14) w.bs(0);
    if (ver < 18) w.n(0, 8);   // 現在のビューポートのハンドル (空)
    let nb = 20;
    if (ver <= 14) nb += 6;
    if (ver >= 18) nb += 1;
    for (let i = 0; i < nb; i++) w.b(0);
    w.bs(0);   // PROXYGRAPHICS
    if (ver <= 14) w.bs(0);
    w.bs(3).bs(2).bs(4).bs(0).bs(0);   // TREEDEPTH・LUNITS・LUPREC・AUNITS・AUPREC
    if (ver <= 14) w.bs(0);
    w.bs(0);
    if (ver <= 14) w.bs(0);
    w.bs(0);
    if (ver <= 14) w.bs(0);
    if (ver >= 18) w.bl(0).bl(0).bl(0);
    for (let i = 0; i < 19; i++) w.bs(0);
    w.bd(ltScale).bd(textSize);
    const body = w.bytes();
    const pre = [...SENT, 0, 0, 0, 0];
    if (((ver === 24 || ver === 27) && maint > 3) || ver >= 32) pre.push(0, 0, 0, 0);
    if (ver >= 21) pre.push(0, 0, 0, 0);   // 本体の長さ (ビット)
    const u = new Uint8Array(pre.length + body.length);
    u.set(pre, 0);
    u.set(body, pre.length);
    return u;
  };
  for (const [ver, maint] of [[12, 0], [14, 0], [15, 0], [18, 0], [21, 0], [24, 6], [27, 8], [32, 0]]) {
    test(`AC10${ver} (保守版 ${maint}) の LTSCALE と TEXTSIZE`, () => {
      const hv = DwgHelpers.readHeaderVars(header(ver, maint, 2.5, 3.5), ver, maint, null);
      expect(hv).toMatchObject({ ltScale: 2.5, textSize: 3.5, lunits: 2 });   // 0.1212 から後ろの変数も持つ
    });
  }
  test('先頭の決まった値が合わなければ読まない (null)', () => {
    const u = header(15, 0, 2.5, 3.5);
    u[20] ^= 0xFF;
    expect(DwgHelpers.readHeaderVars(u, 15, 0, null)).toBe(null);
  });
  test('全体の線種の尺度を線種の表に掛ける (1 なら変えない)', () => {
    expect(DwgHelpers.applyLtScale({ DASHED: [10, -5] }, 2)).toEqual({ DASHED: [20, -10] });
    expect(DwgHelpers.applyLtScale({ DASHED: [10, -5] }, 1)).toEqual({ DASHED: [10, -5] });
    expect(DwgHelpers.applyLtScale({ DASHED: [10, -5] }, null)).toEqual({ DASHED: [10, -5] });
  });
});

describe('図形の線種の尺度とコードページ', () => {
  const line = () => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.defaults());
  test('図形の線種の尺度 (DXF の 48) を持つ。1 なら持たない', () => {
    expect(DwgHelpers.setEntityProps(line(), 0x10n, '0', 7, '', 29, null, 0.5).properties().ltScale).toBe(0.5);
    expect(DwgHelpers.setEntityProps(line(), 0x10n, '0', 7, '', 29, null, 1).properties().ltScale).toBeUndefined();
  });
  test('コードページの番号 0〜44 は、どれもブラウザーで読める名前になる', () => {
    for (let cp = 0; cp <= 44; cp++) expect(() => new TextDecoder(DwgHelpers.getCharset(cp))).not.toThrow();
    expect(DwgHelpers.getCharset(39)).toBe('gbk');   // ANSI_936 (中国語の簡体字)
    expect(DwgHelpers.getCharset(30)).toBe('windows-1252');
    expect(DwgHelpers.getCharset(38)).toBe('shift_jis');
  });
});
