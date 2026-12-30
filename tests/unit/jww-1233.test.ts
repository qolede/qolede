// 【追加 0.1233】JWW の保存時の表示・マークジャンプ、ランダム線の波、測る道具の面積の坪 (JwwExchange・jwwkit・jww-cad-specs-jp との突き合わせ)
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { fmtArea } from '../../src/cad-engine/common/measure';
import { buf, fullHeader, w, dw } from './jww-make';

const LT = { 2: [0x99999999, 4, 5, 5] as [number, number, number, number] };
const DEF_RAND: Array<[number, number, number, number, number]> = [[0xccb2b32a, 1, 3, 1, 5], [0xccb2b32a, 1, 4, 1, 10], [0xccb2b32a, 2, 5, 2, 15], [0xccb2b32a, 2, 6, 2, 20], [0xccb2b32a, 2, 7, 2, 25]];

describe('保存時の表示・マークジャンプ', () => {
  test('既定 (倍率 1・中心 0,0) と空の欄は出さない。ほかは用紙 ÷ 倍率の範囲', () => {
    // 【変更 0.10022】範囲にする所は部品 (jww_image.rs の view_marks)。決まりは凍結した前の TypeScript で確かめる (部品と同じかは wasm-kernels-9901 が比べる)
    const m = JwwRef.viewMarks([{ scale: 1, x: 0, y: 0 }, { scale: 0, x: 0, y: 0 }, { scale: 2, x: 10, y: -20 }, { scale: 1, x: 0, y: 0 }, { scale: NaN, x: 0, y: 0 }], 420, 297);
    expect(m).toEqual([{ label: 'マーク 1', box: [10 - 105, -20 - 74.25, 10 + 105, -20 + 74.25] }]);
    expect(JwwRef.viewMarks([{ scale: 1.5, x: 1, y: 2 }], 420, 297)[0].label).toBe('保存時の表示');
  });
  test('見出しから読み、図面の doc._jww.marks に入る (版 700・版 230)', async () => {
    const views: Array<[number, number, number]> = [[1, 0, 0], [1, 0, 0], [1.8, 19, -116.6]];
    const doc: any = await JwwReader.parse(buf([...fullHeader({ lineTypes: LT, views }), ...w(0), ...w(0), ...dw(0)]));
    expect(doc._jww.marks?.map((x: any) => x.label)).toEqual(['マーク 1']);
    // 版 3.00 より前はマークジャンプが 4 つで、レイヤグループを持たない
    const old = (JwwRef as any).readHeader(buf(fullHeader({ version: 230, lineTypes: LT, views })));
    expect(old.views?.length).toBe(6);
    expect(old.views?.[2]).toEqual({ scale: 1.8, x: 19, y: -116.6 });
    const plain: any = await JwwReader.parse(buf([...fullHeader({ lineTypes: LT }), ...w(0), ...w(0), ...dw(0)]));
    expect(plain._jww.marks).toBeUndefined();
  });
});

describe('ランダム線', () => {
  test('見出しの形・振幅・ピッチを読む (でたらめな値は使わない)', () => {
    const h = (JwwRef as any).readHeader(buf(fullHeader({ lineTypes: LT, rand: DEF_RAND })));
    expect(h.randomLines?.[0]).toEqual({ pattern: 0xccb2b32a, wide: 1, pitch: 3 });
    expect(h.randomLines?.length).toBe(5);
    expect((JwwRef as any).readHeader(buf(fullHeader({ lineTypes: LT }))).randomLines).toBeUndefined();
  });
  test('波は形のビットの順に上下へ振幅だけずれ、両端は元の点', () => {
    // 【変更 0.12991】形は上のビットから (0 = 下、1 = 上)、横の線の間隔はピッチ × 1.41 (仕様書 5.2)
    const w2 = CadRenderer.randomWave([[0, 0], [30, 0]], { pattern: 0xa0000000, wide: 2, pitch: 5 });
    expect(w2[0]).toEqual([0, 0]);
    expect(w2[w2.length - 1]).toEqual([30, 0]);
    expect(w2.slice(1, 4).map(p => p[1])).toEqual([-2, 2, -2]);
    expect(w2[1][0]).toBeCloseTo(7.05);
    expect(w2.slice(1, -1).every(p => Math.abs(Math.abs(p[1]) - 2) < 1e-9)).toBe(true);
    // ピッチより短い線・点が多すぎる線はそのまま
    const short = [[0, 0], [2, 0]];
    expect(CadRenderer.randomWave(short, { pattern: 1, wide: 1, pitch: 3 })).toBe(short);
  });
});

describe('面積の坪', () => {
  test('m² のときに坪を添える (1 坪 = 400/121 m²)、mm² には添えない', () => {
    expect(fmtArea(100e6)).toBe('100.000 m² (30.25 坪)');
    expect(fmtArea(5000)).toBe('5,000 mm²');
  });
});
