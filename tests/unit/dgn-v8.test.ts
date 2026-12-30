// 【追加 0.592】DGN V8 の読み取り。見本 v8-min.dgn は tests/fixtures/dgn-v8-make.mjs が作る (形式の決まりから組み立てたもの)。
// 環境変数 QD_DGN8_DIR に別の見本のフォルダを渡すと、読めた結果を画面に出す (repo に入れない見本のため)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DgnReader, decodeDgn8Text } from '../../src/cad-engine/dgn/v8';
import { ParseWarn } from '../../src/cad-engine/common/model';

const ab = (full: string) => { const u = fs.readFileSync(full); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const kinds = (ents: any[]) => {
  const k: Record<string, number> = {};
  for (const e of ents) k[e.constructor.name] = (k[e.constructor.name] || 0) + 1;
  return k;
};
const only = (doc: any, kind: string) => doc.entities().filter((e: any) => e.constructor.name === kind);

describe('V8', () => {
  test('図形・単位・レベルの名前・By Level の色', async () => {
    ParseWarn.reset();
    const doc = await DgnReader.parse(ab(path.resolve(__dirname, '../fixtures/dgn/v8-min.dgn')));
    expect(ParseWarn.samples).toEqual(['DGN V8: 無限に伸びた補助線 1 本は描いていません', 'DGN V8: 定義が見つからない共有セルの配置 1 件は描いていません']);
    expect(kinds(doc.entities())).toEqual({ CadLine: 2, CadPolyline: 2, CadCircle: 1, CadArc: 1, CadText: 1 });
    expect(doc.header().variable('$DGNVERSION')).toBe('V8 2D');
    expect(Object.keys(doc.layers())).toEqual(['壁']);
    const l: any = only(doc, 'CadLine')[0];
    expect([l.end().x, l.end().y]).toEqual([9, 19]);    // (uor 100,200 - 原点 10,10) / 10
    const c = l.properties().color;
    expect([c.r, c.g, c.b]).toEqual([255, 0, 0]);       // レベルの色 3
    expect(only(doc, 'CadPolyline')[1].closed()).toBe(true);
    const e: any = only(doc, 'CadCircle')[0];
    expect(e.radius()).toBe(5);
    const a: any = only(doc, 'CadArc')[0];
    expect(a.endAngle()).toBeCloseTo(90);
    const t: any = only(doc, 'CadText')[0];
    expect(t.text()).toBe('図面');
    expect(t.height()).toBeCloseTo(2);
  });
  test('共有セルの配置: 定義の部品に回転・拡大・原点をかける', async () => {
    const doc = await DgnReader.parse(ab(path.resolve(__dirname, '../fixtures/dgn/v8-min.dgn')));
    const l: any = only(doc, 'CadLine')[1];
    expect([l.start().x, l.start().y]).toEqual([10, 10]);    // 原点 (110-10)/10
    expect(l.end().x).toBeCloseTo(10);
    expect(l.end().y).toBeCloseTo(8);                        // (10,0) を 2 倍して回す: 20 UOR = 2 マスター
    expect(l.properties().layerName).toBe('壁');
  });
  test('文字の読み方', () => {
    const u = (a: number[]) => new Uint8Array(a);
    expect(decodeDgn8Text(u([0x90, 0x7d, 0x96, 0xca]))).toBe('図面');
    expect(decodeDgn8Text(u([0xff, 0xfe, 1, 0, 0x90, 0x7d, 0x96, 0xca]))).toBe('図面');
    expect(decodeDgn8Text(u([0xff, 0xfd, 0x41, 0, 0x42, 0]))).toBe('AB');
    expect(decodeDgn8Text(u([0xe3, 0x81, 0x82]))).toBe('あ');
  });
  test('DGN でない複合文書は案内を出す', async () => {
    const b = new Uint8Array(1024);
    b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(DgnReader.parse(b.buffer)).rejects.toThrow();
  });
});

const ext = process.env.QD_DGN8_DIR;
describe.skipIf(!ext)('外の見本', () => {
  for (const f of ext ? fs.readdirSync(ext).filter(n => /\.dgn$/i.test(n)) : []) {
    test(f, async () => {
      ParseWarn.reset();
      const doc = await DgnReader.parse(ab(path.join(ext as string, f)), f);
      console.log(f, JSON.stringify(kinds(doc.entities())), JSON.stringify(doc.header().variables), Object.keys(doc.layers()).join(), ParseWarn.samples, JSON.stringify(doc.bounds()));
      for (const e of doc.entities() as any[]) if (e.constructor.name === 'CadText') console.log(e.text(), e.position(), e.height(), e.rotation());
    });
  }
});
