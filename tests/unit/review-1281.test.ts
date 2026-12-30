// 【追加 0.1281】16 回目のコード全体レビューの直し
import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { csvCell, csvGuard, csvUnguard } from '../../src/common/text/csv';
import { inspectCsv, parseCsvRows } from '../../src/common/delivery/inspect-marks';
import { inflateZlib } from '../../src/common/archive/archive';
import { readMesh } from '../../src/mesh/index';
import { MeshError } from '../../src/mesh/common';
import { readFbx } from '../../src/mesh/fbx';
import { fbxBinary, I, L, S, type FV } from './fbx-make';   // 【変更 0.10980】配列の読みは部品 (fbx_read.rs)。2 進の FBX を作って読ませる
import { SimaReader, simaCountMismatch } from '../../src/cad-engine/index';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { lasNotes } from '../../src/app/formats/points/point-read';
import { gpsLeapSeconds } from './ref/points-10975/point-read';   // 【変更 0.10975】閏秒の表は部品 (pts_head.rs)。前の TS の確かめ

describe('R1 CSV の式の防ぎ (全角の ＝ ＋ －)', () => {
  it('半角と全角の = + - の頭に \' を付ける。＠・頭の空白・ふつうの字は付けない', () => {
    for (const v of ['=1+1', '+2', '-3', '@x', '\tA', '＝1+1', '＋2+3', '－4+1']) expect(csvGuard(v)).toBe("'" + v);
    for (const v of ['＠1+1', ' =1+1', '写真', '1-2', '']) expect(csvGuard(v)).toBe(v);
    expect(csvCell('＝HYPERLINK("x")')).toBe('"\'＝HYPERLINK(""x"")"');
    expect(csvUnguard("'＝1+1")).toBe('＝1+1');
    expect(csvUnguard("'写真")).toBe("'写真");
  });
  it('検査の印の CSV は全角の ＝ も防ぎ、読み戻すと元に戻る', () => {
    const t = inspectCsv([{ path: 'PHOTO/PIC/P0000001.JPG', state: 'issue', note: '＝1+1', at: 0 }]);
    const rows = parseCsvRows(t);
    expect(rows[1][2]).toBe("'＝1+1");
    expect(csvUnguard(rows[1][2])).toBe('＝1+1');
  });
});

// 【変更 0.10980】numArr は部品 (rust/kernels の fbx_read.rs) に移ったので、圧縮した Vertices を持つ 2 進の FBX を読ませて確かめる
const fbxWith = (vert: FV, pvi: number[] = [0, 1, -3]) => fbxBinary([
  { name: 'FBXHeaderExtension', kids: [{ name: 'FBXVersion', props: [I(7400)] }] },
  { name: 'Objects', kids: [
    { name: 'Geometry', props: [L(1), S('g'), S('Mesh')], kids: [{ name: 'Vertices', props: [vert] }, { name: 'PolygonVertexIndex', props: [{ t: 'i', v: pvi }] }] },
    { name: 'Model', props: [L(2), S('m'), S('Mesh')] }] },
  { name: 'Connections', kids: [{ name: 'C', props: [S('OO'), L(1), L(2)] }] },
]);
describe('R2 展開の上限', () => {
  it('FBX の圧縮した配列は、数 × 型の大きさまでしか展開しない (64 MB の 0 を詰めた塊でも 9 個分で止まる)', async () => {
    const z = deflateSync(new Uint8Array(64 << 20));
    const t0 = Date.now();
    const r = await readFbx(fbxWith({ t: 'd', v: [], enc: 1, raw: z, count: 9 }));
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(r.geometry.warnings.join()).not.toMatch(/展開|描いていません \(/);
    // 数 9 の後ろの値 (9) は使わない: 三角形 1 つの範囲は 0〜1
    const w = await readFbx(fbxWith({ t: 'd', v: [], enc: 1, raw: deflateSync(new Uint8Array(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9]).buffer)), count: 9 }));
    expect(w.geometry.stats.triangles).toBe(1);
    expect(w.geometry.bbox!.max.every((v: number) => v < 2)).toBe(true);
  });
  it('FBX の配列の数が上限を超えると、展開する前に断る。壊れた圧縮はその形を描かない知らせ', async () => {
    const big = await readFbx(fbxWith({ t: 'd', v: [], enc: 1, raw: deflateSync(new Uint8Array(16)), count: 0x7fffffff }));
    expect(big.geometry.warnings.join()).toMatch(/配列が大きすぎます/);
    const bad = await readFbx(fbxWith({ t: 'd', v: [], enc: 1, raw: new Uint8Array([1, 2, 3, 4, 5]), count: 4 }));
    expect(bad.geometry.warnings.join()).toMatch(/圧縮した配列を展開できませんでした/);
  });
  it('FBX の節を深く入れ子にした壊れたファイルは、英語の RangeError でなく MeshError', async () => {
    const depth = 100000, len = 27 + depth * 13 + 13;
    const b = new Uint8Array(len), dv = new DataView(b.buffer);
    b.set(new TextEncoder().encode('Kaydara FBX Binary  \0\x1a\0')); dv.setUint32(23, 7400, true);
    let o = 27; for (let i = 0; i < depth; i++) { dv.setUint32(o, len - 13 - i, true); o += 13; }
    const r = await readMesh(b).catch(e => e);
    expect(r).toBeInstanceOf(MeshError);
    expect(String(r.message)).toMatch(/入れ子が深すぎます/);
  });
  it('JWW の画像の zlib は上限を超えたら途中で止める', async () => {
    const z = deflateSync(new Uint8Array(8 << 20));
    await expect(inflateZlib(new Blob([z]), 1 << 20)).rejects.toThrow(/上限/);
    const ok = await inflateZlib(new Blob([deflateSync(new TextEncoder().encode('abc'))]), 1 << 20);
    expect(new TextDecoder().decode(ok)).toBe('abc');
  });
});

describe('R3 glTF の壊れた数', () => {
  it('accessor の count が桁外れでも大きな配列を作らずに、その形を飛ばす', async () => {
    const enc = new TextEncoder();
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const bin = 'data:application/octet-stream;base64,' + Buffer.from(pos.buffer).toString('base64');
    const mk = (count: number, sparse?: object) => enc.encode(JSON.stringify({
      asset: { version: '2.0' }, buffers: [{ byteLength: 36, uri: bin }], bufferViews: [{ buffer: 0, byteLength: 36 }],
      accessors: [{ bufferView: 0, componentType: 5126, count, type: 'VEC3', ...(sparse ? { sparse } : {}) }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
    }));
    const good = await readMesh(mk(3));
    expect(good.geometry.stats.triangles).toBe(1);
    for (const b of [mk(500_000_000), mk(-5), mk(3, { count: 100000, indices: { bufferView: 0, componentType: 5125 }, values: { bufferView: 0 } }), mk(3, { count: 1 })]) {
      const r = await readMesh(b).catch(e => e);
      if (r instanceof Error) expect(r).toBeInstanceOf(MeshError);
      else expect(r.geometry.stats.triangles).toBe(0);
    }
  });
});

describe('R4 SIMA の D00 の 2 つ目の欄', () => {
  const pts = 'A00,\nA01,1,P1,0,0,0,\nA01,2,P2,0,10,0,\nA01,3,P3,10,10,0,\nA01,4,P4,10,0,0,\nA99,\n';
  const parcel = (no: number, name: string) => 'D00,' + no + ',' + name + ',1,\nB01,1,P1,\nB01,2,P2,\nB01,3,P3,\nB01,4,P4,\nD99,\n';
  it('構成点の数を書くファイルで食い違う画地だけを数える', () => {
    const m = SimaReader.read('G00,01,,\n' + pts + parcel(4, 'A') + parcel(5, 'B'));
    expect(simaCountMismatch(m.parcels)).toBe(1);
  });
  it('画地番号を書くファイル (合う画地が無い) は知らせない', () => {
    const m = SimaReader.read('G00,01,,\n' + pts + parcel(103, '135-1') + parcel(104, '135-2'));
    expect(simaCountMismatch(m.parcels)).toBe(0);
  });
});

describe('Excel に合わせた分数 (0.967 の N-2)', () => {
  const f = (v: number, code: string) => NumFmt.format(v, code).text;
  it('整数部の置き場が無い分数で 0 は 0/1・0/4 (Excel と同じ)', () => {
    expect(f(0, '?/?')).toBe('0/1');
    expect(f(0, '?/4')).toBe('0/4');
    expect(f(0.01, '?/?')).toBe('0/1');
    expect(f(0, '# ?/?')).toBe('0    ');   // 【変更 0.1391】分数の幅の空白 (Excel 16 と同じ)
    expect(f(0.25, '?/?')).toBe('1/4');
    expect(f(2, '?/?')).toBe('2/1');
  });
});

describe('R5 LAS 1.5 の計測の日時の閏秒', () => {
  it('時期ごとの閏秒', () => {
    expect(gpsLeapSeconds(Date.UTC(2020, 0, 1))).toBe(18);
    expect(gpsLeapSeconds(Date.UTC(2016, 0, 1))).toBe(17);
    expect(gpsLeapSeconds(Date.UTC(2013, 0, 1))).toBe(16);
    expect(gpsLeapSeconds(Date.UTC(2010, 0, 1))).toBe(15);
  });
  it('2016 年の計測は 17 秒を引く', () => {
    const h = new ArrayBuffer(393), dv = new DataView(h);
    dv.setUint8(24, 1); dv.setUint8(25, 5); dv.setUint16(94, 393, true); dv.setUint8(104, 6); dv.setUint16(6, 0x11, true);
    // 2016-03-01 00:00:00 UTC の GPS 時刻 (Adjusted Standard GPS Time = GPS 秒 − 10^9)
    const gps = (Date.UTC(2016, 2, 1) - Date.UTC(1980, 0, 6)) / 1000 + 17;
    dv.setFloat64(375, gps - 1e9 + 60, true); dv.setFloat64(383, gps - 1e9, true);
    const n = lasNotes(h).join('\n');
    expect(n).toMatch(/2016-03-01 00:00:00 〜 2016-03-01 00:01:00/);
  });
});

describe('0.1282 1900 年 3 月より前の曜日を Excel に合わせる (作者の決定)', () => {
  const f = (v: number, code: string) => NumFmt.format(v, code).text;
  it('作者の PC の Excel と同じ', () => {
    expect(f(1, 'ddd')).toBe('Sun');
    expect(f(1, 'aaa')).toBe('日');
    expect(f(59, 'ddd')).toBe('Tue');
    expect(f(60, 'ddd')).toBe('Wed');
    expect(f(61, 'ddd')).toBe('Thu');
    expect(f(0, 'm/d')).toBe('1/0');
    expect(f(0, 'yyyy-mm-dd')).toBe('1900-01-00');
    expect(f(1, 'yyyy-mm-dd')).toBe('1900-01-01');
    expect(f(45380, 'ddd')).toBe('Fri');   // 2024-03-29 は今までどおり
  });
});
