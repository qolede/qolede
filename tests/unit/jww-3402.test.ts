// 【追加 0.3402】JWW・JWC の表示のみレイヤ・補助線種・カラー印刷・交わるソリッド・扁平率 1 超えの楕円の欄・JWC の画像の文字
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadColor, CadEllipse, CadLine, CadPolyline, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { describeEntity } from '../../src/cad-engine/common/pick';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, base, buf, d, dw, fullHeader, line, newClass, w } from './jww-make';
import { makeJwc } from './jwc-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const lineTypes = { 2: [0x99999999, 4, 5, 5] as [number, number, number, number] };
const docOf = (h: number[], ents: number[][], cls = 'CDataSen') =>
  JwwReader.parse(buf([...h, ...w(ents.length), ...(ents.length ? newClass(cls) : []), ...ents.flatMap((e, i) => i ? [0x01, 0x80, ...e] : e), ...w(0), ...dw(0)]));

describe('印刷の設定', () => {
  test('カラー印刷・表示のみレイヤのグレー出力・表示のみレイヤを出力しない (dpi の十位は除く) を読む', () => {
    const h = Uint8Array.from(fullHeader({ lineTypes, flags: { 5: 1, 9: 1 }, dpiFlag: 21, prtColors: [0, 0x0000ff, 0x00ff00] })).buffer as ArrayBuffer;
    const p = (JwwRef as any).readHeader(h).print!;
    expect([p.color, p.gray, p.noDispOnly]).toEqual([true, true, true]);
    expect(p.printColors.slice(1, 3)).toEqual(['#ff0000', '#00ff00']);
    const q = (JwwRef as any).readHeader(Uint8Array.from(fullHeader({ lineTypes, dpiFlag: 20 })).buffer as ArrayBuffer).print!;
    expect([q.color, q.gray, q.noDispOnly]).toEqual([false, false, false]);
  });
  test('カラー印刷の図面は、線色 1〜8 の印刷向けの色をプリンタ出力色にする', async () => {
    const mk = (cp: number) => docOf(fullHeader({ lineTypes, flags: { 5: cp }, prtColors: [0, 0, 0x0000ff] }), [line(0, 0, 1, 1, base({ color: 2 }))]);
    const c = (doc: any) => (allEntities(doc)[0] as CadLine).properties().color.toHex().toLowerCase();
    expect(c(await mk(1))).toBe('#ff0000');
    expect(c(await mk(0))).toBe('#000000');
  });
});

describe('表示のみレイヤ', () => {
  test('状態 1 のレイヤ (書込みレイヤを除く) を doc._jww.dispOnly に持つ', async () => {
    const h = fullHeader({ lineTypes, flags: { 9: 1 }, states: (g, l) => l === 1 ? 1 : 2 });
    const doc: any = await docOf(h, [line(0, 0, 1, 1, base({ layer: 1 })), line(0, 0, 2, 2, base({ layer: 2 }))]);
    const ents = allEntities(doc);
    const d = doc._jww.dispOnly;
    expect(d.layers).toContain(ents[0].properties().layerName);
    expect(d.layers).not.toContain(ents[1].properties().layerName);
    expect(d.gray).toBe(true);
    expect(d.noPrint).toBe(false);
  });
  const props = (layer: string, penAttr = 1) => { const p = EntityProperties.of(layer, CadColor.fromHex('#000000', CadColor.RGB), '', 0.18); p.penAttr = penAttr; return p; };
  const ln = (layer: string, penAttr = 1) => new CadLine(new Point2D(0, 0), new Point2D(1, 1), props(layer, penAttr));
  const jw = (gray: boolean, noPrint: boolean) => ({ dispOnly: { layers: ['0-1'], screenGray: '#c0c0c0', printGray: '#7b7b7b', gray, noPrint } });
  test('Jw_cad の画面の色ではグレー、既定の描き方と印刷は印刷の設定どおり', () => {
    expect(CadRenderer.jwwVisibility(ln('0-1'), jw(false, false), true)).toBe('#c0c0c0');
    expect(CadRenderer.jwwVisibility(ln('0-1'), jw(false, false), false)).toBe(true);
    expect(CadRenderer.jwwVisibility(ln('0-1'), jw(true, false), false)).toBe('#7b7b7b');
    expect(CadRenderer.jwwVisibility(ln('0-1'), jw(true, true), false)).toBe(false);
    expect(CadRenderer.jwwVisibility(ln('0-2'), jw(true, true), false)).toBe(true);
  });
  test('補助線種 (線種 9) の線は Jw_cad の画面の色のときだけ描く。文字の 9 (基点の位置) は関係ない', () => {
    expect(CadRenderer.jwwVisibility(ln('0-0', 9), {}, false)).toBe(false);
    expect(CadRenderer.jwwVisibility(ln('0-0', 9), {}, true)).toBe(true);
    expect(CadRenderer.jwwVisibility(ln('0-0', 2), {}, false)).toBe(true);
    const t = new CadText(new Point2D(0, 0), 2.5, 'A', 0, 1, '', 0, 0, null, props('0-0', 9));
    expect(CadRenderer.jwwVisibility(t, {}, false)).toBe(true);
  });
});

describe('ソリッド・楕円', () => {
  test('辺が交わるソリッドもファイルの順に角を結ぶ (2 つの三角形)', async () => {
    const solid = [...base(), ...d(0), ...d(0), ...d(1), ...d(1), ...d(1), ...d(0), ...d(0), ...d(1)];
    const doc: any = await docOf(fullHeader({ lineTypes }), [solid], 'CDataSolid');
    const s = allEntities(doc)[0] as CadSolid;
    expect(s).toBeInstanceOf(CadSolid);
    // 描く順 p1 → p2 → p4 → p3 がファイルの順 (0,0) → (1,1) → (1,0) → (0,1)
    expect([s.p1, s.p2, s.p4, s.p3].map(p => `${p.x},${p.y}`)).toEqual(['0,0', '1,1', '1,0', '0,1']);
  });
  test('扁平率が 1 を超える楕円は、長い方を長半径として出す', () => {
    const e = new CadEllipse(new Point2D(0, 0), new Point2D(10, 0), 2, 0, Math.PI * 2, EntityProperties.of('0', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18));
    const s = describeEntity(e, { layer: null, block: '', f: 1 }).join('\n');
    expect(s).toMatch(/長半径 20/);
    expect(s).toMatch(/短半径 10/);
  });
});

describe('JWC', () => {
  test('画像を置く文字は枠に替え、表示のみ (編集しない) のレイヤを持つ', async () => {
    const u8 = makeJwc({ texts: [{ s: [0, 0], e: [30, 0], preset: 1, layer: 1, bytes: ascii('^@BM%temp%a.bmp,20,10') }], lines: [[0, 0, 10, 10, 1, 1, 1]] });
    u8[1861 + 16 + 1] = 0;   // グループ 0 のレイヤ 1 を編集しない
    const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
    const ents = allEntities(doc);
    expect(ents.some((e: any) => e instanceof CadText)).toBe(false);
    const frame = ents.find((e: any) => e instanceof CadPolyline) as CadPolyline;
    expect(frame).toBeTruthy();
    expect(doc._sxfRasters?.length).toBe(1);
    expect(doc._jww.dispOnly.layers).toContain(frame.properties().layerName);
    expect(doc._jww.dispOnly.gray).toBe(false);
  });
});
