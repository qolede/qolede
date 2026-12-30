// 【追加 0.1030】JWW の部分図の件数 (G1) と、裏返した文字 (G2)。ezjww (MIT) の読み方と、cad-geometry-test-suite の見本で確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { JwwBinaryReader, MfcClassTracker, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, CadText } from '../../src/cad-engine/common/model';
import { ascii, base, buf, count, cs, d, dw, header, line, newClass, text, w } from './jww-make';

/** 線 1 本と、部分図 n 個 (どれも線 1 本) の図面。部分図の件数は MFC の書き方 (FFFF + DWORD) */
function manyBlocks(n: number, opt: { nullTags?: boolean } = {}) {
  const b = [...header(), ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...count(n + (opt.nullTags ? 1 : 0))];
  if (opt.nullTags) b.push(0, 0);   // 空のオブジェクト (wNullTag)
  for (let i = 0; i < n; i++) {
    b.push(...(i === 0 ? newClass('CDataList') : w(0x8003)), ...base(), ...dw(i), ...dw(0), ...dw(0), ...cs(ascii('B' + i)), ...w(1), ...w(0x8001), ...line(i, 0, i + 1, 1));
  }
  return buf(b);
}
const allEntities = (doc: any) => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const blockNumbers = (doc: any) => Object.keys(doc._blocks).filter(k => /^BLOCK_\d+$/.test(k));

describe('G1 部分図の件数', () => {
  for (const n of [10000, 10001, 65535, 70000]) {
    test(`部分図 ${n} 個をすべて読む (0.1029 までは 10,000 を超えると全部捨てた)`, async () => {
      const doc: any = await JwwReader.parse(manyBlocks(n));
      expect(blockNumbers(doc).length).toBe(n);
      expect(doc._blocks['B' + (n - 1)].entities()[0]).toBeInstanceOf(CadLine);
      expect(doc._blocks['B' + (n - 1)].entities()[0].start().x).toBe(n - 1);
    });
  }
  test('空のオブジェクトの印は飛ばし、クラスの番号を進めない', async () => {
    const doc: any = await JwwReader.parse(manyBlocks(3, { nullTags: true }));
    expect(blockNumbers(doc).length).toBe(3);
  });
  test('部分図の中の図形の件数も FFFF + DWORD で読む', async () => {
    const n = 70000;
    const b = [...header(), ...w(0), ...w(1), ...newClass('CDataList'), ...base(), ...dw(1), ...dw(0), ...dw(0), ...cs(ascii('BIG')), ...count(n), ...newClass('CDataSen')];
    for (let i = 0; i < n; i++) b.push(...(i ? w(0x8003) : []), ...line(i, 0, i, 1));   // CDataList が 1、部分図が 2、CDataSen が 3
    // 図形の一覧が空 (件数 0) だと始まりを探せないので、読む所を直に試す
    const r = new JwwBinaryReader(buf(b));
    r.setPosition(header().length + 2);
    const blocks: any = {};
    (JwwRef as any).parseBlockDefinitions(r, new MfcClassTracker(), blocks, 600);
    expect(blocks.BIG.entities().length).toBe(n);
  });
  test('ezjww 0.6 より前の書き方 (部分図の件数が DWORD) も読む', async () => {
    const b = [...header(), ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...dw(1),
      ...newClass('CDataList'), ...base(), ...dw(7), ...dw(0), ...dw(0), ...cs(ascii('OLD')), ...w(1), ...w(0x8001), ...line(5, 5, 6, 6)];
    const doc: any = await JwwReader.parse(buf(b));
    expect(doc._blocks.OLD.entities().length).toBe(1);
  });
  test('覚えていないクラスの番号で止める', async () => {
    const b = [...header(), ...w(3), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0x8009), ...line(1, 1, 2, 2), ...w(0x8001), ...line(2, 2, 3, 3), ...w(0)];
    const doc: any = await JwwReader.parse(buf(b));
    expect(allEntities(doc).filter((e: any) => e instanceof CadLine).length).toBe(1);
  });
});

describe('G2 裏返した文字 (Jw_cad 10.03 から、文字の大きさにマイナス)', () => {
  const read = (sx: number, sy: number) => {
    const r = new JwwBinaryReader(buf(text(ascii('ABC'), { sx, sy, ex: sx < 0 ? -7.5 : 7.5 })));
    return (JwwRef as any).parseCDataMoji(r, 600) as CadText;
  };
  test('横がマイナスは左右に裏返す (高さ・幅の比は絶対値)', () => {
    const t = read(-2.5, 3);
    expect(t.mirror).toBe(2);
    expect(t.height()).toBe(3);
    expect(t.wf).toBeCloseTo(2.5 / 3);
  });
  test('縦がマイナスは上下に裏返す (0.1029 までは横の大きさを高さにしていた)', () => {
    const t = read(2.5, -3);
    expect(t.mirror).toBe(4);
    expect(t.height()).toBe(3);
  });
  test('両方マイナスは両方', () => expect(read(-2, -2).mirror).toBe(6));
  test('普通の文字は今までどおり', () => expect(read(2.5, 2.5).mirror).toBeUndefined());
});

// cad-geometry-test-suite v0.2.0 (MIT) の見本。無ければ飛ばす (tests/fixtures/cgts-fetch.mjs が取ってくる)
const CG = path.resolve(__dirname, '../fixtures/cgts');
const manifest = fs.existsSync(path.join(CG, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(CG, 'manifest.json'), 'utf8')) : null;
const open = async (name: string) => {
  const b = fs.readFileSync(path.join(CG, name));
  return JwwReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
describe.skipIf(!manifest)('cad-geometry-test-suite の JWW', () => {
  for (const name of ['jww/golden_scale_1_1.jww', 'jww/golden_scale_1_50.jww', 'jww/golden_scale_1_100.jww', 'jww/sample_plan_golden.jww']) {
    test(name + ': 図形の数・文字・用紙の上の大きさ', async () => {
      const ex = manifest[name].expected;
      const ents = allEntities(await open(name));
      const n = (cls: string) => ents.filter((e: any) => e.constructor.name === cls).length;
      expect(n('CadLine')).toBe(ex.types.LINE ?? 0);
      expect(n('CadCircle')).toBe(ex.types.CIRCLE ?? 0);
      expect(n('CadArc')).toBe(ex.types.ARC ?? 0);
      expect(ents.filter((e: any) => e instanceof CadText).map((e: any) => e.text())).toEqual(ex.text);
      if (ex.radii?.CIRCLE) expect(ents.filter((e: any) => e.constructor.name === 'CadCircle').map((e: any) => e.radius())).toEqual(ex.radii.CIRCLE);
      if (ex.bounds) {
        const inGroup0 = (ln: string) => ex.bounds_layer === undefined ? /^0-/.test(ln) : ln.startsWith('0-' + Number(ex.bounds_layer).toString(16).toUpperCase());   // 期待値はグループ 0 の範囲
        const lines = ents.filter((e: any) => e instanceof CadLine && inGroup0(e._props.layerName));
        const xs = lines.flatMap((e: any) => [e.start().x, e.end().x]), ys = lines.flatMap((e: any) => [e.start().y, e.end().y]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(ex.bounds['0'][0], 6);
        expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(ex.bounds['0'][1], 6);
      }
    });
  }
  test('壊れた見本は形式の誤りとして知らせる', async () => {
    for (const name of ['jww/corrupt_bad_magic.jww', 'jww/corrupt_empty.jww', 'jww/corrupt_truncated.jww', 'jww/corrupt_wrong_ext_pdf.jww']) {
      await expect(open(name), name).rejects.toThrow();
    }
  });
});
void d;
