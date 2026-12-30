// @vitest-environment happy-dom
// 【追加 0.4612】R2000 以前の DWG にも最終保存者・編集時間などを出す (作者の依頼)。
// R13〜R2000 は XRECORD「DWGPROPS COOKIE」とヘッダーの TDINDWG・HYPERLINKBASE、R10〜R12 は頭の決まった位置の日時。
// 見本の図面はリポジトリに入れないので、バイト列を手で組み立てる
import { describe, expect, test } from 'vitest';
import { DwgReader } from '../../src/cad-engine/index';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { DwgPos } from '../../src/cad-engine/dwg/wasm';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { DwgInfo, editText } from '../../src/app/formats/cad/dwg-info-view';

/** BL のあとの中身は 8 ビットの境目に揃わないので、ビット列として組み立てる */
function xrecordBytes(items: [number, string | number][], uni = false) {
  const body: number[] = [];
  const rs = (v: number) => body.push(v & 255, (v >> 8) & 255);
  for (const [code, v] of items) {
    rs(code);
    if (typeof v === 'string') {
      if (uni) { rs(v.length); for (const c of v) rs(c.charCodeAt(0)); }
      else { const b = new TextEncoder().encode(v); rs(b.length); body.push(30); body.push(...b); }
    } else if (code >= 40 && code <= 59) body.push(...new Uint8Array(new Float64Array([v]).buffer));
    else if (code >= 90 && code <= 99) { rs(v); rs(0); }
    else rs(v);
  }
  const bits: number[] = [0, 0];
  const n = body.length;
  for (let i = 0; i < 4; i++) for (let k = 7; k >= 0; k--) bits.push((((n >>> (8 * i)) & 255) >> k) & 1);
  for (const b of body) for (let k = 7; k >= 0; k--) bits.push((b >> k) & 1);
  while (bits.length % 8) bits.push(0);
  const out = new Uint8Array(bits.length / 8);
  for (let i = 0; i < out.length; i++) out[i] = bits.slice(i * 8, i * 8 + 8).reduce((s, b) => s * 2 + b, 0);
  return out;
}
/** XRECORD だけを持つ読み手の代わり (見出しは読んだ所から始める) */
function fakeParser(recs: Uint8Array[], ver = 15, types?: number[]) {
  const data = new Uint8Array(recs.reduce((s, r) => s + r.length, 0));
  const map = new Map<bigint, number>();
  let p = 0;
  recs.forEach((r, i) => { data.set(r, p); map.set(BigInt(i + 1), p); p += r.length; });
  // 【変更 0.10961】読みは部品 (dwg_xrec) なので、部品を呼べるよう BaseDwgParser の性質を持たせる (0.10954 までは素の物)
  return Object.assign(Object.create(BaseDwgParser.prototype), {
    ver, objectsData: data, objectMap: map, xrecordHandles: [...map.keys()], textDecoder: new TextDecoder('utf-8'),
    classNames: new Map([[537, 'XRECORD']]),
    getObjectReaderAndType(off: number) {
      const i = [...map.values()].indexOf(off);
      return { reader: new DwgPos(data, off * 8, (off + recs[i].length) * 8), type: types ? types[i] : 79 };
    },
    _objHead() { return { numReactors: 0, xDicMissing: false }; }
  });
}
const PROPS: [number, string | number][] = [[1, 'DWGPROPS COOKIE'], [2, '平面図'], [3, ''], [4, '作者'], [6, ''], [7, ''], [8, '保存した人'], [9, ''],
  [300, '工事名=〇〇工事'], [301, '='], [40, 0.5], [41, 2460100.25], [42, 2460200.75], [1, ''], [90, 0]];

describe('0.4612 R13〜R2000 の DWGPROPS COOKIE', () => {
  test('ほかの XRECORD を飛ばし、最終保存者・表題・カスタム・日時・編集時間を読む', () => {
    const p = fakeParser([xrecordBytes([[1, 'ほか'], [2, 'x']]), xrecordBytes([[70, 3], [1, 'DWGPROPS COOKIE']]), xrecordBytes(PROPS)], 15, [79, 79, 537]);
    const info: any = {};
    BaseDwgParser.prototype._readDwgProps.call(p as any, info);
    expect(info).toEqual({ title: '平面図', author: '作者', lastSavedBy: '保存した人', custom: [['工事名', '〇〇工事']], editDays: 0.5, created: 2460100.25, updated: 2460200.75 });
  });
  test('R2007 からの UTF-16 の文字。区画 (SummaryInfo) で読めた値は替えない', () => {
    const p = fakeParser([xrecordBytes([[1, 'DWGPROPS COOKIE'], [2, 'T'], [8, 'osamu'], [40, 0.25]], true)], 24);
    const info: any = { title: '区画の表題' };
    BaseDwgParser.prototype._readDwgProps.call(p as any, info);
    expect(info).toEqual({ title: '区画の表題', lastSavedBy: 'osamu', editDays: 0.25 });
  });
  test('途中で切れた XRECORD は読めた所まで。知らない番号ではやめる', () => {
    const whole = xrecordBytes([[1, 'DWGPROPS COOKIE'], [8, 'a'], [1071, 5], [4, 'b']]);
    const info: any = {};
    BaseDwgParser.prototype._readDwgProps.call(fakeParser([whole]) as any, info);
    expect(info).toEqual({ lastSavedBy: 'a' });
    const cut: any = {};
    BaseDwgParser.prototype._readDwgProps.call(fakeParser([whole.slice(0, 31)]) as any, cut);
    expect(cut).toEqual({ lastSavedBy: 'a' });
  });
  test('ヘッダーの編集時間・ハイパーリンクの基準を DXF と同じ名前で残す', () => {
    const h = DwgHelpers.headerRecord({ ltScale: 1, textSize: 2.5, lunits: 2, tdInDwg: 0.125, hyperlinkBase: 'http://example.com/' });
    expect(h.$TDINDWG).toBe('0.125');
    expect(h.$HYPERLINKBASE).toBe('http://example.com/');
  });
  test('1 分に満たない編集時間', () => {
    expect(editText(8.9 / 86400)).toBe('1 分未満');
    expect(editText(0.5 / 1440)).toBe('1 分');
  });
});

const hv = (doc: any, k: string) => { const v = doc.header().variable(k); return v === undefined || v === null ? undefined : Number(v); };
describe('0.4612 R10〜R12 の頭の日時', () => {
  /** 頭 (0x600 バイト) と LINE 1 本の R11/R12 の DWG (dwg-r12-1088.test.ts と同じ組み立て) */
  function r12(times: [number, number][], ver = 'AC1009') {
    const HEAD = 0x600;
    const u8: number[] = new Array(HEAD).fill(0);
    [...ver].forEach((c, i) => { u8[i] = c.charCodeAt(0); });
    const set32 = (at: number, v: number) => { for (let i = 0; i < 4; i++) u8[at + i] = (v >>> (8 * i)) & 255; };
    const body = [1, 0, 0, 0, 0, 0, 0, 0, ...[0, 0, 10, 5].flatMap(v => [...new Uint8Array(new Float64Array([v]).buffer)]), 0, 0];
    body[2] = body.length;
    set32(0x14, HEAD); set32(0x18, HEAD + body.length); set32(0x1c, HEAD + body.length); set32(0x20, 0x40000000);
    set32(0x24, HEAD + body.length); set32(0x28, 0x80000000);
    new Float64Array([1e20, 1e20, 1e20, -1e20, -1e20, -1e20]).forEach((v, i) => { new Uint8Array(new Float64Array([v]).buffer).forEach((x, k) => { u8[0x78 + 8 * i + k] = x; }); });
    times.forEach(([d, ms], i) => { set32(0x31f + 8 * i, d); set32(0x323 + 8 * i, ms); });
    return new Uint8Array([...u8, ...body]).buffer;
  }
  test('作った・更新した日時 (その PC の時刻) と編集時間 (LibreDWG の R11 の見本と同じ並び)', async () => {
    const doc: any = await DwgReader.parse(r12([[2459714, 37853160], [2459714, 37862060], [0, 5400000]]), 'a.dwg');
    expect(hv(doc, '$TDCREATE')).toBeCloseTo(2459714.438115, 6);
    expect(doc._dwgInfo).toEqual({ editDays: 0.0625 });
    const html = DwgInfo.rows(doc);
    for (const s of ['作成日時', '更新日時', '編集時間', '1 時間 30 分']) expect(html).toContain(s);
  });
  test('0 や壊れた値は出さない', async () => {
    const doc: any = await DwgReader.parse(r12([[0, 0], [-5, 3], [0, 0]]), 'b.dwg');
    expect(hv(doc, '$TDCREATE')).toBeUndefined();
    expect(hv(doc, '$TDUPDATE')).toBeUndefined();
    expect(doc._dwgInfo).toBeUndefined();
  });
});
