// 【追加 0.10911】29 回目のコード全体レビュー (誤り・安定。壊したファイルを読ませる試験で見つけたもの)
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { beforeAll, describe, expect, test } from 'vitest';
import { dczMarkSubViews } from '../../src/cad-engine/dcz';
import { DwgDecompressor } from '../../src/cad-engine/dwg-bits';
import { Point2D } from '../../src/cad-engine/model';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { FormatError } from '../../src/common/errors';

describe('A2 頭で切れた図面は「壊れている」と知らせる (ビューワの不具合としない)', () => {
  type Reply = { job: number; success: boolean; error?: string; kind?: string };
  const replies: Reply[] = [];
  let onmsg: (e: { data: unknown }) => Promise<void>;
  beforeAll(async () => {
    const g = globalThis as any;
    g.self = globalThis;
    g.postMessage = (m: Reply) => { replies.push(m); };
    const texts = new Map<string, string>();
    const OrigBlob = g.Blob;
    g.Blob = class extends OrigBlob { qdText: string; constructor(p: string[], o?: object) { super(p, o); this.qdText = p.join(''); } };
    let n = 0;
    g.URL.createObjectURL = (b: { qdText: string }) => { const u = 'blob:test/' + (++n); texts.set(u, b.qdText); return u; };
    g.URL.revokeObjectURL = (u: string) => { texts.delete(u); };
    g.importScripts = (u: string) => { vm.runInThisContext(texts.get(u)!); };
    await import('../../src/cad-engine/worker');
    onmsg = g.onmessage;
  });
  test('先頭 16 バイトで切れた JWW', async () => {
    const b = fs.readFileSync('tests/fixtures/cgts/jww/golden_scale_1_100.jww').subarray(0, 16);
    await onmsg({ data: { job: 1, buffer: new Uint8Array(b).buffer, fileName: 'x.jww', ext: 'jww' } });
    const r = replies[replies.length - 1];
    expect(r.success).toBe(false);
    expect(r.kind).toBe('format');   // 0.10910 までは internal (「ビューワの不具合かもしれません」)
    expect(r.error).toBe('ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)');
  });
});

test('A3 DWG の圧縮の切れの知らせに中の名前 (DwgDecompressor:) を出さない', () => {
  let msg = '';
  try { DwgDecompressor.decompress(new Uint8Array([0x20]), 64); } catch (e) { msg = (e as Error).message; }
  expect(msg).toBe('DWG の圧縮データが途中で終わっています');
});

describe('A6 部品のファイル (.pzd) の版 7 の部品の中身を部分図の中身と見ない', () => {
  const ROW = 32;
  /** dcz-4501 の試験と同じ並び: 部品の表の行 10、名前 11、区分の表 12〜14、中身 15〜24 */
  const make = () => {
    const data = new Uint8Array(40 * ROW), dv = new DataView(data.buffer);
    const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
    const rows = { U32: (r: number, o: number) => dv.getUint32(r * ROW + o, true), B: (r: number, o: number) => data[r * ROW + o] } as any;
    set(11, 4, 1); set(11, 8, 0x8a8a); set(12, 4, 3); set(12, 8, 10);
    set(13, 4, 0); set(13, 8, 6); set(13, 12, 3); set(14, 4, 6); set(14, 8, 4); set(14, 12, 5);
    const P0 = new Point2D(0, 0);
    const defs = [{ base: P0, min: P0, max: P0, ents: [] as unknown[], flagged: false, row: 10 }];
    const recs = [{ t: 0x81, r: 15, n: 3, part: false, hidden: false } as { t: number; r: number; n: number; part: boolean; hidden: boolean; sub?: boolean }];
    return { rows, defs, recs };
  };
  test('図面 (.dcz) は今までどおり部分図の中身に印を付ける', () => {
    const { rows, defs, recs } = make();
    expect(dczMarkSubViews(rows, recs, defs as any, '7')).toBe(1);
    expect(recs[0].sub).toBe(true);
  });
  test('部品のファイルは印を付けない (0.10910 までは中身を描かず「描ける図形が見つかりません」で開けなかった)', () => {
    const { rows, defs, recs } = make();
    expect(dczMarkSubViews(rows, recs, defs as any, '7', true)).toBe(0);
    expect(recs[0].sub).toBeFalsy();
    expect(defs[0].ents).toEqual([]);
  });
});

/** 4×4 の 8 ビット灰色、Deflate (8)、2 行ずつのストリップ 2 本の TIFF */
function deflateTiff(strips: Uint8Array[]) {
  const tags: [number, number, number, number][] = [];   // tag, type, count, value
  const head = 8, nTags = 9, ifdLen = 2 + nTags * 12 + 4;
  let pos = head + ifdLen;
  const offs: number[] = [];
  for (const s of strips) { offs.push(pos); pos += s.length; }
  const offArr = pos; pos += 8;
  const cntArr = pos; pos += 8;
  tags.push([256, 3, 1, 4], [257, 3, 1, 4], [258, 3, 1, 8], [259, 3, 1, 8], [262, 3, 1, 1], [273, 4, 2, offArr], [277, 3, 1, 1], [278, 3, 1, 2], [279, 4, 2, cntArr]);
  const u = new Uint8Array(pos), dv = new DataView(u.buffer);
  u.set([0x49, 0x49, 42, 0]); dv.setUint32(4, head, true);
  dv.setUint16(head, nTags, true);
  tags.forEach(([t, ty, c, v], i) => {
    const o = head + 2 + i * 12;
    dv.setUint16(o, t, true); dv.setUint16(o + 2, ty, true); dv.setUint32(o + 4, c, true);
    if (ty === 3 && c === 1) dv.setUint16(o + 8, v, true); else dv.setUint32(o + 8, v, true);
  });
  strips.forEach((s, i) => { u.set(s, offs[i]); dv.setUint32(offArr + 4 * i, offs[i], true); dv.setUint32(cntArr + 4 * i, s.length, true); });
  return u;
}
describe('A7 TIFF の Deflate の壊れたストリップは飛ばして残りを描く', () => {
  const good = new Uint8Array(zlib.deflateSync(Buffer.from(new Uint8Array(8).fill(200))));
  const bad = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  test('2 本目が壊れていても 1 本目の行を描く (0.10910 まではページ全体が開けなかった)', async () => {
    const r: any = await TiffDecoder.decode(deflateTiff([good, bad]).buffer, 0, {});
    expect([r.width, r.height]).toEqual([4, 4]);
    expect(r.rgba[0]).toBe(200);              // 1 行目
    expect(r.rgba[4 * 4 * 2]).toBe(0);        // 3 行目 (壊れたストリップ) は描かない
  });
  test('全部壊れていれば今までどおり失敗にする', async () => {
    await expect(TiffDecoder.decode(deflateTiff([bad, bad]).buffer, 0, {})).rejects.toBeInstanceOf(FormatError);
  });
});
