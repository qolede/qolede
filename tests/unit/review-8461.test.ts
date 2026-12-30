// @vitest-environment happy-dom
// 【追加 0.8461】誤り・安定のレビュー 16 巡目の 6 回目の試験 (19 種の見本を頭から 5・40・90 % で切って Chrome で開いた結果から)。
//   S1 途中で切れたバイナリの STL (見出しの三角形の数がファイルの大きさと合わない) は、中身で見分けられず「見分けられません」だった。
//      拡張子が stl なら readStl に渡し、ある分の三角形を読んで食い違いを知らせる (readStl の切れたものを読む道に届いていなかった)
//   S2 後ろが欠けた .xls を黙って「何も入っていません」「シートが 1 枚もありません」と出していた。読めた所まで出して知らせるか、切れていると断る
//   S3 後ろが欠けた DGN V8 (複合文書の目次が読めない) は「DGN V8 ではありません」と出ていた。切れていると知らせる
//   S4 0.8451 の続き: 0001 年に始まる計画のガントチャートの目盛りが 1901 年からになっていた (Date.UTC の 0〜99 年)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readMesh } from '../../src/mesh/index';
import { openOfficeFile } from '../../src/office-core/office-open';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { FormatError } from '../../src/common/errors';
import { ganttScale } from '../../src/office-core/mpp/render';
import { fromMspdi } from '../../src/office-core/mpp/model';
import { parseXml } from '../../src/office-core/common/prelude';

const fx = (p: string) => new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures', p)));
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;

function binStl(n: number): Uint8Array {
  const b = new Uint8Array(84 + n * 50), dv = new DataView(b.buffer);
  dv.setUint32(80, n, true);
  for (let i = 0; i < n; i++) { const o = 84 + i * 50; dv.setFloat32(o + 8, 1, true); dv.setFloat32(o + 12, i, true); dv.setFloat32(o + 24, i + 1, true); dv.setFloat32(o + 36, i, true); dv.setFloat32(o + 40, 1, true); }
  return b;
}

describe('0.8461 S1 途中で切れたバイナリの STL', () => {
  test('拡張子が stl なら、ある分の三角形を読んで知らせる', async () => {
    const cut = binStl(1000).slice(0, 84 + 400 * 50 + 17);
    await expect(readMesh(cut)).rejects.toThrow(/見分けられません/);   // 手がかりが無ければ今までどおり
    const r = await readMesh(cut, undefined, { hint: 'stl' });
    expect(r.geometry.stats.triangles).toBe(400);
    expect(r.geometry.warnings.join()).toMatch(/1000 個ですが、ファイルには 400 個分/);
  });
  test('欠けていない STL・ほかの形式は前と同じ', async () => {
    expect((await readMesh(binStl(10), undefined, { hint: 'stl' })).geometry.stats.triangles).toBe(10);
    await expect(readMesh(new Uint8Array(40), undefined, { hint: 'stl' })).rejects.toThrow();
  });
});

describe('0.8461 S2 後ろが欠けた .xls', () => {
  const xls = fx('poi-old/60284.xls');   // 既定のパスワードで暗号化したブック (0.8451 までは 5 %・40 % で黙って空)
  test('欠けていなければ知らせなし', async () => {
    const d: any = await openOfficeFile(new File([xls], 'a.xls'), ab(xls));
    expect(d.note || '').not.toMatch(/切れて/);
  });
  test('切れていれば、読めた所まで出して知らせるか、切れていると断る (黙って空にしない)', async () => {
    for (const p of [0.05, 0.4, 0.9]) {
      const cut = xls.slice(0, Math.floor(xls.length * p));
      try {
        const d: any = await openOfficeFile(new File([cut], 'a.xls'), ab(cut));
        expect(d.note).toMatch(/途中で切れている/);
      } catch (e) {
        expect(String((e as Error).message)).toMatch(/途中で切れて/);
      }
    }
  });
});

describe('0.8461 S3 後ろが欠けた DGN V8', () => {
  test('「DGN V8 ではありません」でなく、切れていると知らせる', async () => {
    const u = fx('dgn/v8-min.dgn');
    for (const p of [0.4, 0.9]) {
      const cut = u.slice(0, Math.floor(u.length * p));
      await expect(DgnReader.parse(ab(cut))).rejects.toThrow(FormatError);
      await expect(DgnReader.parse(ab(cut))).rejects.toThrow(/途中で切れて|切れている/);
    }
    expect((await DgnReader.parse(ab(u))).entities().length).toBeGreaterThan(0);
  });
});

describe('0.8461 S4 0001 年に始まる計画の目盛り', () => {
  test('目盛りの始まりは計画の始まりの前日', () => {
    const x = '<Project xmlns="http://schemas.microsoft.com/project"><Tasks><Task><UID>1</UID><ID>1</ID><Name>a</Name><Start>0001-03-04T08:00:00</Start><Finish>0001-03-10T17:00:00</Finish></Task></Tasks></Project>';
    const sc = ganttScale(fromMspdi(parseXml(x, 'x')));
    const d = new Date(sc.t0);
    expect([d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]).toEqual([1, 2, 3]);
  });
});
