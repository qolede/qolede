// 【追加 0.12901】版 230 の JWS と、負の倍率の部分図の中の文字 (Jw_cad)。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadBlock, CadInsert, CadLine, CadText, EntityProperties, CadColor } from '../../src/cad-engine/common/model';
import { ascii, buf, d, dw, newClass, w } from './jww-make';

const jws = (ver: number, body: number[]) => {
  const b: number[] = [...ascii('JwsData.')];
  for (let i = 0; i < 192; i++) b.push(0x2E);
  b.push(...dw(ver), ...d(0), ...d(0));
  for (let g = 0; g < 16; g++) b.push(...d(1));
  while (b.length < 452) b.push(0);
  return buf([...b, ...body]);
};
/** 版 3.51 より前の図形の共通の値 (線幅の欄が無い) */
const base230 = [...dw(0), 1, ...w(1), ...w(0), ...w(0), ...w(0)];

describe('JWS (版 230)', () => {
  test('版 230 の JWW と同じ並びなら開く', async () => {
    const doc: any = await JwwReader.parse(jws(230, [...w(1), ...newClass('CDataSen', 230), ...base230, ...d(0), ...d(0), ...d(10), ...d(20), ...w(0)]), 'a.jws');
    const lines = doc.entities().filter((e: any) => e instanceof CadLine);
    expect(lines.length).toBe(1);
    expect([lines[0].endPt.x, lines[0].endPt.y]).toEqual([10, 20]);
  });
  test('本体が読めなければ断る', async () => {
    await expect(JwwReader.parse(jws(230, [...w(3), ...newClass('CDataSen', 230), ...base230]), 'a.jws')).rejects.toThrow(/版/);
  });
});

describe('負の倍率の部分図の中の文字', () => {
  const expand = (sx: number, sy: number) => {
    const pr = EntityProperties.of('T', 'L', CadColor.byIndex(7), '', 0);
    const t = new CadText({ x: 1, y: 2 } as any, 3, 'AB', 0, 1, null as any, 0, 0, null, false, pr);
    t.fitW = 4;
    const block = new CadBlock('B', { x: 0, y: 0 } as any, [t]);
    DocumentPostProcessor._textUnmirrored = true;
    try {
      const [out] = DocumentPostProcessor.transformInsertEntities(new CadInsert('B', { x: 0, y: 0 } as any, sx, sy, 0, pr), block, { B: block }, 0) as CadText[];
      return [out.pos.x, out.pos.y, out.rot].map(v => Math.round(v * 1e6) / 1e6 + 0);
    } finally { DocumentPostProcessor._textUnmirrored = false; }
  };
  // 元の文字の枠は x = 1〜5、y = 2〜5
  test('X が負なら基準点の左側で読める向き', () => expect(expand(-1, 1)).toEqual([-5, 2, 0]));
  test('Y が負なら基準線の下側で正立', () => expect(expand(1, -1)).toEqual([1, -5, 0]));
  test('両方負なら左下の側で正立', () => expect(expand(-1, -1)).toEqual([-5, -5, 0]));
  test('裏返さない置き方は変えない', () => expect(expand(1, 1)).toEqual([1, 2, 0]));
});
