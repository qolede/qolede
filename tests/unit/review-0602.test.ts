// 【追加 0.604】コードレビュー_0602 (reports/コードレビュー_0602_Claude.md の 5 節) の直しの試験。画面に触らないもの。
// 画面の側 (R5 の KMZ・R6 の印刷) は review-0602-app.test.ts。入力の多くは別レビューの台本 (reports/review-0602-check.cjs) と同じ形。
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { FormatError, UserError } from '../../src/common/errors';
import { W2D_ASCII_DEPTH, W2D_NEST } from '../../src/common/limits';
import { CadPoint, CadPolyline, CadText } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { xmlTags } from './ref/dwf-10989/dwf';   // 【変更 0.10989】XML・XPS の読みは Rust に移した (前の TS を見る。Rust の側は wasm-kernels-10989 で比べる)
import { decodeW2d } from '../../src/cad-engine/dwf/w2d';
import { DgnReader } from '../../src/cad-engine/dgn/v8';   // 【変更 0.9421】複合文書の読み (readCompound) は rust/kernels の dgn.rs に移ったので、DGN として開いて確かめる
import { base64ToBytes } from '../../src/common/wasm/base64';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const ROOT = path.resolve(__dirname, '../..');

// ---- R3: pack の取り出し ---------------------------------------------------------------------------
// 【変更 0.1491】inflate は TypeScript になり pack が無くなったので、同じ取り出し方 (packText) を sha256 の pack で確かめる
// 【変更 0.1631】packText と sha256 の pack が無くなったので、7z の pack を base64ToBytes (空白を読み飛ばす) で確かめる
describe('R3 pack の取り出し', () => {
  test('HTML に入れたときの形 (改行・字下げつき) から取り出せる', () => {
    const b64 = fs.readFileSync(path.join(ROOT, 'src/vendor/sevenz/sevenz.wasm.br.b64.txt'), 'utf8').trim();
    expect(b64).toMatch(/s/);   // 「s」を含む (0.602 の /s+/g はこれを消して壊していた)
    const lines = b64.match(/.{1,76}/g) || [];
    const inHtml = '\n      ' + lines.join('\n      ') + '\n    ';
    expect(base64ToBytes(inHtml)).toEqual(base64ToBytes(b64));
    expect(base64ToBytes(b64).length).toBe(Buffer.from(b64, 'base64').length);
    expect(inHtml.replace(/s+/g, '')).not.toBe(b64);
  });
  test('formats/cad/cad-worker-pool は inflate の pack をもう読まない (ezjww の pack も 0.1481 から無い)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/app/formats/cad/cad-worker-pool.ts'), 'utf8');
    expect(src).not.toMatch(/replace\(\/s\+\/g/);
    expect(src).not.toContain("getElementById('qd-ezjww-pack')");
    expect(src).not.toContain("getElementById('qd-inflate-pack')");
  });
});

// ---- R1・R2: JWW の線種と寸法の矢印 -----------------------------------------------------------------
const w = (v: number) => [v & 255, (v >> 8) & 255];
const dw = (v: number) => [...w(v & 0xffff), ...w(v >>> 16)];
const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const base = (style = 1, color = 1) => [...dw(0), style, ...w(color), ...w(2), ...w(0), ...w(0), ...w(0)];   // 曲線属性・線種 BYTE・線色 WORD・線幅・レイヤ・グループ・フラグ
const line = (x1: number, y1: number, x2: number, y2: number, style = 1, color = 1) => [...base(style, color), ...d(x1), ...d(y1), ...d(x2), ...d(y2)];
const str = (s: string) => [s.length, ...Array.from(Buffer.from(s))];
const moji = (pos = 1) => [...base(pos), ...d(0), ...d(0), ...d(1), ...d(0), ...dw(0), ...d(3), ...d(3), ...d(0), ...d(0), ...str('MS'), ...str('100')];
const ten = (marker = false, kariten = 0) => [...base(marker ? 100 : 1), ...d(5), ...d(5), ...dw(kariten), ...(marker ? [...dw(1), ...d(0), ...d(1)] : [])];
const rd = (parts: number[][]) => new JwwBinaryReader(new Uint8Array(parts.flat()).buffer);

describe('R1 JWW の線種 (BYTE 線種・WORD 線色)', () => {
  test('線種の番号から jw_cad の線の形を選ぶ', () => {
    const name = (style: number) => (JwwRef as any).parseCDataSen(rd([line(0, 0, 10, 0, style)]), 700).properties().lineTypeName;
    expect(name(1)).toBe('');
    expect([2, 3, 4].map(name)).toEqual(['JWW_DOT1', 'JWW_DOT2', 'JWW_DOT3']);
    expect([5, 6].map(name)).toEqual(['JWW_CHAIN1', 'JWW_CHAIN2']);
    expect([7, 8].map(name)).toEqual(['JWW_CHAIN3', 'JWW_CHAIN4']);
    expect(name(9)).toBe('JWW_AUX');
    expect([16, 17, 18, 19].map(name)).toEqual(['JWW_W6', 'JWW_W7', 'JWW_W8', 'JWW_W9']);
    expect([0, 11, 15, 30, 100].map(name)).toEqual(['', '', '', '', '']);   // ランダム線・SXF の拡張線種は実線のまま
    const lts = JwwReader.jwwLineTypes();
    for (const n of ['JWW_DOT1', 'JWW_DOT2', 'JWW_DOT3', 'JWW_CHAIN1', 'JWW_CHAIN2', 'JWW_CHAIN3', 'JWW_CHAIN4', 'JWW_AUX', 'JWW_W6', 'JWW_W7', 'JWW_W8', 'JWW_W9']) expect(lts[n].length).toBeGreaterThan(1);
  });
  test('線色は WORD で読む (上位バイトを線種にしない)。線色 100 以上は拡張線色', () => {
    const e = (JwwRef as any).parseCDataSen(rd([line(0, 0, 10, 0, 1, 0x0105)]), 700);
    expect(e.properties().lineTypeName).toBe('');
    // 【変更 0.758】penNumber はファイルの線色番号のまま (ソリッドの任意色 10 の判定に使う。拡張線色 110 を 10 と取り違えない。0.720 のレビュー)
    expect(e.properties().penNumber).toBe(0x0105);
    expect((JwwRef as any).parseCDataSen(rd([line(0, 0, 10, 0, 1, 8)]), 700).properties().penNumber).toBe(8);
  });
  test('線種の BYTE が 100 の点は印つき。文字の BYTE (基点の位置) は線種にしない', () => {
    // 【変更 0.4101】点コード 1 (白抜きの矢印) は矢印の形 (下を隠す三角) で描く。0.4062 までは点
    const mk = (JwwRef as any).parseCDataTen(rd([ten(true)]), 700) as any;
    expect(Array.isArray(mk) && mk[0].constructor.name).toBe('CadWipeout');
    // 【変更 0.872】仮点でない点 (実点) は描く。描かないのは仮点だけ (0.848 のレビュー C10)
    expect((JwwRef as any).parseCDataTen(rd([ten(false)]), 700)).toBeInstanceOf(CadPoint);
    expect((JwwRef as any).parseCDataTen(rd([ten(false, 1)]), 700)).toBeNull();
    const t = (JwwRef as any).parseCDataMoji(rd([moji(5)]), 700);
    expect(t).toBeInstanceOf(CadText);
    expect(t.properties().lineTypeName).toBe('');
  });
});

describe('R2 JWW の寸法の矢印', () => {
  test('Ver4.20 以降の点 4 つのうち、前の 2 つ (矢印) を描き、後ろの 2 つは読むだけ', () => {
    const r = rd([base(), line(0, 0, 100, 0), moji(), w(1), line(0, 0, 0, 10), line(100, 0, 100, 10), ten(true), ten(true), ten(true), ten(true), line(1, 2, 3, 4)]);
    const out: any[] = [];
    (JwwRef as any).parseEntityInto(r, 'CDataSunpou', 700, out);
    expect(out.filter(e => e.constructor.name === 'CadWipeout').length).toBe(2);   // 【変更 0.4101】矢印の形 (点コード 1)
    expect((JwwRef as any).parseCDataSen(r, 700).end().x).toBe(3);
    expect(r.remaining()).toBe(0);
  });
  test('印の無い矢印の点は描かない', () => {
    const r = rd([base(), line(0, 0, 100, 0), moji(), w(1), line(0, 0, 0, 10), line(100, 0, 100, 10), ten(), ten(), ten(), ten()]);
    const out: any[] = [];
    (JwwRef as any).parseEntityInto(r, 'CDataSunpou', 700, out);
    expect(out.filter(e => e instanceof CadPoint).length).toBe(0);
    expect(r.remaining()).toBe(0);
  });
});

// ---- D1・D2: DGN V8 の複合文書 -----------------------------------------------------------------------
/** 512 バイトのセクタの小さな複合文書。FAT (0)・目次 (1)・中身 (2)。項目 1 が /Dgn~H */
function cfb(o: { left?: number; right?: number; size: number; miniCut?: number }) {
  const u = new Uint8Array(2048), v = new DataView(u.buffer);
  v.setUint16(30, 9, true); v.setUint16(32, 6, true);
  v.setUint32(48, 1, true); v.setUint32(56, o.miniCut ?? 4096, true); v.setUint32(60, 0xfffffffe, true); v.setUint32(68, 0xfffffffe, true);
  v.setUint32(76, 0, true);
  for (let i = 1; i < 109; i++) v.setUint32(76 + i * 4, 0xffffffff, true);
  for (let i = 0; i < 128; i++) v.setUint32(512 + i * 4, 0xffffffff, true);
  v.setUint32(512, 0xfffffffd, true); v.setUint32(516, 0xfffffffe, true); v.setUint32(520, 0xfffffffe, true);
  const ent = (i: number, name: string, type: number, left: number, right: number, child: number, start: number, size: number) => {
    const o2 = 1024 + i * 128;
    for (let k = 0; k < name.length; k++) v.setUint16(o2 + k * 2, name.charCodeAt(k), true);
    v.setUint16(o2 + 64, (name.length + 1) * 2, true); u[o2 + 66] = type;
    v.setUint32(o2 + 68, left, true); v.setUint32(o2 + 72, right, true); v.setUint32(o2 + 76, child, true);
    v.setUint32(o2 + 116, start, true); v.setUint32(o2 + 120, size, true);
  };
  ent(0, 'Root Entry', 5, 0xffffffff, 0xffffffff, 1, 0xfffffffe, 0);
  ent(1, 'Dgn~H', 2, o.left ?? 0xffffffff, o.right ?? 0xffffffff, 0xffffffff, 2, o.size);
  return u;
}

/** 【追加 0.9421】DGN V8 として開ける形にする (/Dgn~H と /Dgn-Md/ を足し、項目 1 を目次の流れ /Dgn^Ix/Dgn~Mix にする) */
function cfbV8(o: Parameters<typeof cfb>[0]) {
  const u = cfb(o), v = new DataView(u.buffer);
  u.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const put = (i: number, name: string, right: number) => {
    const o2 = 1024 + i * 128; u.fill(0, o2, o2 + 128);
    for (let k = 0; k < name.length; k++) v.setUint16(o2 + k * 2, name.charCodeAt(k), true);
    v.setUint16(o2 + 64, (name.length + 1) * 2, true); u[o2 + 66] = 2;
    v.setUint32(o2 + 68, 0xffffffff, true); v.setUint32(o2 + 72, right, true); v.setUint32(o2 + 76, 0xffffffff, true); v.setUint32(o2 + 116, 0xfffffffe, true);
  };
  const n1 = 1024 + 128; for (let k = 0; k < 64; k++) u[n1 + k] = 0;
  const nm = 'Dgn^Ix/Dgn~Mix'; for (let k = 0; k < nm.length; k++) v.setUint16(n1 + k * 2, nm.charCodeAt(k), true); v.setUint16(n1 + 64, (nm.length + 1) * 2, true);
  put(2, 'Dgn-Md/x', 3); put(3, 'Dgn~H', 1);
  v.setUint32(1024 + 76, 2, true);   // 根の子は項目 2 → 3 → 1
  return u;
}
const openV8 = (o: Parameters<typeof cfb>[0]) => DgnReader.parse(cfbV8(o).buffer);

describe('D1・D2 DGN V8 の複合文書', () => {
  test('D1 目次の項目の左右が自分を指しても、すぐに終わる', async () => {
    const t0 = Date.now();
    await expect(openV8({ left: 1, right: 1, size: 512 })).rejects.toThrow(FormatError);
    expect(Date.now() - t0).toBeLessThan(2000);
  }, 10000);
  test('D2 ファイルより大きい流れは確保せずに壊れているとする', async () => {
    await expect(openV8({ size: 0xf0000000 })).rejects.toThrow(/ファイルより大きい/);
  });
  test('D2 小さな流れの境がファイルの値 (0xffffffff) でも 4096 とみなす', async () => {
    await expect(openV8({ size: 0xf0000000, miniCut: 0xffffffff })).rejects.toThrow(/ファイルより大きい/);
  });
  test('D2 小さな流れはルートの流れより大きければ壊れているとする', async () => {
    await expect(openV8({ size: 100 })).rejects.toThrow(/ルートの流れより大きい/);
  });
});

// ---- W1・W2・X1: W2D・DWFx -----------------------------------------------------------------------
const HEAD = '(W2D V06.00)';
const asc = (s: string) => Buffer.from(s, 'latin1');
/** 圧縮の記録 (長さ 0・命令 0x11 = zlib) で inner を包む */
const zrec = (inner: Buffer) => Buffer.concat([Buffer.from([0x7b, 0, 0, 0, 0, 0x11, 0]), deflateSync(inner), Buffer.from([0x7d])]);

describe('W1 W2D の圧縮の入れ子', () => {
  const nested = (n: number) => {
    let b = asc('(Line 0 0 10 10)');
    for (let i = 0; i < n; i++) b = zrec(b);
    return Buffer.concat([asc(HEAD), b]);
  };
  test(W2D_NEST + ' 回までは読む', () => {
    expect(decodeW2d(nested(W2D_NEST)).shapes.length).toBe(1);
  });
  test('それより多い入れ子は上限として止める', () => {
    expect(() => decodeW2d(nested(W2D_NEST + 1))).toThrow(UserError);
  });
});

describe('W2 W2D・DWFx の深さと数の多さ', () => {
  test('括弧の入れ子が深すぎると FormatError (呼び出しの深さの上限で投げない)', () => {
    const n = 20000;
    expect(() => decodeW2d(asc(HEAD + '('.repeat(n) + ')'.repeat(n)))).toThrow(FormatError);
    const ok = W2D_ASCII_DEPTH - 2;
    expect(() => decodeW2d(asc(HEAD + '(Line 0 0 1 1)' + '(' + '('.repeat(ok) + ')'.repeat(ok) + ')'))).not.toThrow();
  });
  test('括弧の中の数が 20 万個でも読む', () => {
    const r = decodeW2d(asc(HEAD + '(Polyline 100000 (' + '1 2 '.repeat(100000) + '))'));
    expect(r.shapes[0].k).toBe('poly');
    expect((r.shapes[0] as { p: number[] }).p.length).toBe(200000);
  });
  test('長い 16 進の文字列・長い数字も読む', () => {
    const r = decodeW2d(asc(HEAD + '(Text 0 0 "' + '0041'.repeat(100000) + '")'));
    expect((r.shapes[0] as { text: string }).text.length).toBe(100000);
    expect(decodeW2d(asc(HEAD + 'L ' + '0'.repeat(200000) + '1 0 5 5')).shapes[0].k).toBe('line');
  });
  test('DWFx の PolyLineSegment の点が 10 万個でもその頁を読む', async () => {
    const pts = Array.from({ length: 100000 }, (_, i) => (i % 96) + ',' + (i % 50)).join(' ');
    const page = '<FixedPage Width="96" Height="96" xmlns="http://schemas.microsoft.com/xps/2005/06"><Path Stroke="#FF000000"><Path.Data><PathGeometry>'
      + '<PathFigure StartPoint="0,0"><PolyLineSegment Points="' + pts + '"/></PathFigure></PathGeometry></Path.Data></Path></FixedPage>';
    const B = (s: string) => Buffer.from(s, 'utf8');
    const zip = buildZip([
      { name: '[Content_Types].xml', data: B('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
      { name: '_rels/.rels', data: B('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R" Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/F.fdseq"/></Relationships>') },
      { name: 'F.fdseq', data: B('<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="Documents/1/F.fdoc"/></FixedDocumentSequence>') },
      { name: 'Documents/1/F.fdoc', data: B('<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="Pages/1.fpage"/></FixedDocument>') },
      { name: 'Documents/1/Pages/1.fpage', data: B(page) }]);
    const doc = await DwfReader.parse(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
    const ents: any[] = doc.paperLayouts()[0].entities();
    const poly = ents.find(e => e instanceof CadPolyline);
    expect(poly.vertices().length).toBe(100001);
  });
});

describe('X1 DWFx の大きすぎる数値参照', () => {
  test('0x10FFFF を超える数値参照は元の文字のまま残し、ほかの属性は読む', () => {
    const t = [...xmlTags('<a b="&#99999999;" c="&#x41;&#66;" d="&#x110000;"/>')][0];
    expect(t.attrs.b).toBe('&#99999999;');
    expect(t.attrs.c).toBe('AB');
    expect(t.attrs.d).toBe('&#x110000;');
  });
});
