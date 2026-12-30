// @vitest-environment happy-dom
// 【追加 0.1714】27 回目のコード全体レビューの試験 (R3 MPEG の見分けの切れた頭・R4 VFP の _NullFlags・R5 文字コードの見本・R6 EMF の弧)。
// R1・R2 (MPEG-1 の作り直しの順番待ち・音を捨てる) はブラウザーの符号化が要るので煙試験 tests/regress/mpeg1-smoke.mjs
import { describe, expect, test } from 'vitest';
import { Dbf, ShpView } from '../../src/app/formats/geo/shapefile-view';
import { mpegVideoKind } from '../../src/app/formats/media/mpeg-kind';
import { Jtd } from '../../src/office-core/jtd/entry';

type F = { name: string; type: string; len: number; dec?: number; flags?: number };
/** 決まりどおりの .dbf を作る (cells は項目ごとの生のバイト。tests/unit/dbf-vfp-1711 と同じ作り) */
function makeTable(version: number, fields: F[], rows: Uint8Array[][], ldid = 0x13): Uint8Array {
  const headerLen = 32 + 32 * fields.length + 1 + (version >= 0x30 ? 263 : 0);
  const recordLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const out = new Uint8Array(headerLen + recordLen * rows.length + 1);
  const dv = new DataView(out.buffer);
  out[0] = version; out[1] = 124; out[2] = 1; out[3] = 2;
  dv.setUint32(4, rows.length, true); dv.setUint16(8, headerLen, true); dv.setUint16(10, recordLen, true);
  out[29] = ldid;
  let off = 1;
  fields.forEach((f, i) => {
    const p = 32 + 32 * i;
    out.set(new TextEncoder().encode(f.name).subarray(0, 10), p);
    out[p + 11] = f.type.charCodeAt(0);
    dv.setUint32(p + 12, off, true);
    out[p + 16] = f.len; out[p + 17] = f.dec || 0; out[p + 18] = f.flags || 0;
    off += f.len;
  });
  out[32 + 32 * fields.length] = 0x0D;
  rows.forEach((r, i) => {
    let p = headerLen + i * recordLen;
    out[p++] = 0x20;
    fields.forEach((f, j) => { const c = new Uint8Array(f.len); c.set(r[j].subarray(0, f.len)); out.set(c, p); p += f.len; });
  });
  out[out.length - 1] = 0x1A;
  return out;
}
const txt = (s: string, len: number, pad = 0x20) => { const u = new Uint8Array(len).fill(pad); u.set(new TextEncoder().encode(s).subarray(0, len)); return u; };
/** VFP の Varchar の短い値: 中身・0 で埋める・最後のバイトが長さ */
const vshort = (s: string, len: number) => { const e = new TextEncoder().encode(s), u = new Uint8Array(len); u.set(e); u[len - 1] = e.length; return u; };
const i32 = (n: number) => { const u = new Uint8Array(4); new DataView(u.buffer).setInt32(0, n, true); return u; };

describe('R3 MPEG の見分け: 頭が系列の見出しの途中で切れていれば分からない', () => {
  const SEQ = [0, 0, 1, 0xB3, 0x14, 0x00, 0xF0, 0x13, 0xFF, 0xFF, 0xE2, 0x18];   // 量子化の表あり (load_intra_quantiser_matrix)
  test('表の途中で切れた頭は null (0.1713 は MPEG-1 とした)', () => {
    expect(mpegVideoKind(new Uint8Array([...SEQ, ...new Array(40).fill(16)]))).toBeNull();
  });
  test('開始符号が見えれば今までどおり', () => {
    expect(mpegVideoKind(new Uint8Array([...SEQ, ...new Array(64).fill(16), 0, 0, 1, 0xB8, 0, 8, 0, 0]))).toBe('mpeg1');
    expect(mpegVideoKind(new Uint8Array([...SEQ, ...new Array(64).fill(16), 0, 0, 1, 0xB5, 0x14, 0x8A, 0, 1]))).toBe('mpeg2');
  });
  test('見出しの後ろが 160 バイト以上見えて開始符号が無ければ MPEG-1 (0.1713 と同じ)', () => {
    expect(mpegVideoKind(new Uint8Array([...SEQ, ...new Array(200).fill(0xFF)]))).toBe('mpeg1');
  });
});

describe('R4 VFP の _NullFlags (値なしと Varchar の長さ)', () => {
  // 項目: 名前 V(10、値なし可) → ビット 0 長さ・1 値なし、数 N(5、値なし可) → ビット 2、コード C(4) → なし、_NullFlags (1 バイト)
  const fields: F[] = [
    { name: 'NAME', type: 'V', len: 10, flags: 0x02 }, { name: 'QTY', type: 'N', len: 5, flags: 0x02 },
    { name: 'CODE', type: 'C', len: 4 }, { name: '_NullFlags', type: '0', len: 1, flags: 0x05 },
  ];
  const rows = [
    [vshort('abc', 10), txt('   12', 5), txt('A1', 4), Uint8Array.of(0b001)],          // 短い名前
    [txt('0123456789', 10), txt('    7', 5), txt('B2', 4), Uint8Array.of(0b000)],       // 名前が満杯 (長さのバイトは無い)
    [new Uint8Array(10), txt('     ', 5), txt('C3', 4), Uint8Array.of(0b110)],          // 名前も数も値なし
    [vshort('', 10), txt('    0', 5), txt('D4', 4), Uint8Array.of(0b001)],              // 長さ 0 の名前 (空の文字。値なしではない)
  ];
  const t = makeTable(0x32, fields, rows);
  test('ビットの割り当てと場所', () => {
    const h = Dbf.head(t);
    expect(h.fields.map(f => [f.type, f.varBit, f.nullBit])).toEqual([['V', 0, 1], ['N', undefined, 2], ['C', undefined, undefined]]);
    expect(h.nulls).toEqual({ off: 20, len: 1 });
  });
  test('短い Varchar の後ろの長さのバイトを出さず、値なしは空 (0.1713 は "abc\\x03" と、値なしの所に空白を出した)', () => {
    const r = Dbf.toCsv(t, 'utf-8');
    expect(r.csv.split('\r\n').slice(0, 5)).toEqual(['NAME,QTY,CODE', 'abc,12,A1', '0123456789,7,B2', ',,C3', ',0,D4']);
  });
  test('VFP でない表や、_NullFlags の無い VFP の表は今までどおり', () => {
    const plain = makeTable(0x03, [{ name: 'A', type: 'C', len: 4, flags: 0x02 }], [[txt('xy', 4)]]);
    expect(Dbf.head(plain).nulls).toBeNull();
    expect(Dbf.toCsv(plain, 'utf-8').csv.split('\r\n')[1]).toBe('xy');
    const vfp = makeTable(0x30, [{ name: 'A', type: 'C', len: 4 }], [[txt('xy', 4)]]);
    expect(Dbf.head(vfp).nulls).toBeNull();
  });
});

describe('R5 文字コードを推し量る見本は文字の項目だけ', () => {
  // 言語ドライバ ID 0 (分からない)・.cpg なしの UTF-8 の表に、負の整数 (FF FF FF FF) の項目がある
  const fields: F[] = [{ name: 'NAME', type: 'C', len: 12 }, { name: 'N', type: 'I', len: 4 }];
  const t = makeTable(0x30, fields, [[txt('東京都', 12), i32(-1)], [txt('新潟市', 12), i32(-200)]], 0);
  test('textBytes は C・V の所だけを返す', () => {
    const h = Dbf.head(t);
    const rows = t.subarray(h.headerLen, h.headerLen + h.recordLen * 2);
    const tb = Dbf.textBytes(h, rows);
    expect(new TextDecoder().decode(tb)).toBe('東京都    新潟市    ');
  });
  test('UTF-8 と推し量る (0.1713 は整数のバイトで UTF-8 として読めず Shift_JIS とし、字が化けた)', async () => {
    const o = await ShpView.openDbf(new Blob([t]), null);
    expect(o.enc).toBe('utf-8');
    expect(Dbf.toCsv(t, o.enc).csv.split('\r\n')[1]).toBe('東京都,-1');
  });
  test('文字の項目だけの表は見本をそのまま使う', () => {
    const h = Dbf.head(makeTable(0x03, [{ name: 'A', type: 'C', len: 4 }], [[txt('ab', 4)]]));
    const rows = new Uint8Array([0x20, 0x61, 0x62, 0x20, 0x20]);
    expect(Dbf.textBytes(h, rows)).toBe(rows);
  });
});

describe('R6 EMF の弧・弦・扇形 (RTF の図)', () => {
  /** 見出し (88 バイト) + 命令 + EOF の EMF を作る */
  function emf(records: number[][]): Uint8Array {
    const recs = records.map(r => { const u = new Uint8Array(r.length * 4); const dv = new DataView(u.buffer); r.forEach((v, i) => dv.setInt32(i * 4, v, true)); return u; });
    const body = recs.reduce((n, r) => n + r.length, 0), total = 88 + body + 20;
    const out = new Uint8Array(total), dv = new DataView(out.buffer);
    dv.setUint32(0, 1, true); dv.setUint32(4, 88, true);
    [0, 0, 99, 99].forEach((v, i) => dv.setInt32(8 + i * 4, v, true));      // 範囲
    [0, 0, 2600, 2600].forEach((v, i) => dv.setInt32(24 + i * 4, v, true));  // 枠 (0.01 mm)
    out.set(new TextEncoder().encode(' EMF'), 40);
    dv.setUint32(44, 0x10000, true); dv.setUint32(48, total, true); dv.setUint32(52, records.length + 2, true);
    let p = 88; for (const r of recs) { out.set(r, p); p += r.length; }
    dv.setUint32(p, 14, true); dv.setUint32(p + 4, 20, true); dv.setUint32(p + 16, 20, true);
    return out;
  }
  const arc = (type: number, s: [number, number], e: [number, number]) => [type, 40, 0, 0, 100, 100, s[0], s[1], e[0], e[1]];
  const svgOf = (u8: Uint8Array) => { const v = Jtd.emfSvg(u8, 0, u8.length, 1000, true); expect(v).not.toBeNull(); return v!; };
  test('弧 (左回り、右から上へ = 画面で右から上を通る 4 分の 1)', () => {
    const v = svgOf(emf([arc(45, [100, 50], [50, 0])]));
    expect(v.unsupportedRecords).toEqual([]);
    expect(v.svg).toContain('<path d="M100,50 A50,50 0 0 0 50,0"');
    expect(v.svg).toContain('fill="none"');
  });
  test('右回り (EMR_SETARCDIRECTION 2) なら下を通る 4 分の 3', () => {
    const v = svgOf(emf([[57, 12, 2], arc(45, [100, 50], [50, 0])]));
    expect(v.svg).toContain('<path d="M100,50 A50,50 0 1 1 50,0"');
  });
  test('始まりと終わりが同じなら全周 (半周 2 つ)、扇形は中心へ、弦は閉じる', () => {
    const full = svgOf(emf([arc(45, [100, 50], [100, 50])])).svg;
    expect(full).toContain('<path d="M100,50 A50,50 0 0 0 0,50 A50,50 0 0 0 100,50"');
    expect(svgOf(emf([arc(47, [100, 50], [50, 0])])).svg).toContain('L50,50 Z"');
    expect(svgOf(emf([arc(46, [100, 50], [50, 0])])).svg).toMatch(/A50,50 0 0 0 50,0 Z"/);
  });
  test('一太郎の図 (more でない) は今までどおり描かずに数える', () => {
    const v = Jtd.emfSvg(emf([arc(45, [100, 50], [50, 0])]), 0, 88 + 40 + 20, 1000, false);
    expect(v && v.unsupportedRecords).toContain(45);
  });
});

describe('R7 点群の升ごとの集計の鍵 (12 回目の X4 を見直しで採用)', () => {
  test('Y の番号が 2^21 を超えても隣の列の升と重ならない', async () => {
    const { diffStats } = await import('../../src/app/formats/points/point-compare');
    // 升 0.1 m。点 A (x 0, y 0) と点 B (x -0.1, y 2^22 × 0.1)。0.1713 は鍵が同じ (−1 × 2^22 + 2^22 = 0) で 1 つの升に数えた
    const pos = new Float32Array([0.05, 0.05, 0, -0.05, 4194304 * 0.1 + 0.05, 0]);
    const st = diffStats(new Float32Array([0.01, 0.03]), 2, 0.05, 0.1, pos);
    expect(st.cells?.n).toBe(2);
  });
});
