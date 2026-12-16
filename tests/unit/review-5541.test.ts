// 誤り・安定のレビュー 13 巡目 3 回目 (0.5541): 3D の形の知らせ・属性の欄の説明
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMesh } from '../../src/mesh/index';
import { guessUnits } from '../../src/mesh/common';

const enc = (s: string) => new TextEncoder().encode(s);

describe('S1・S2 形の無い 3D の知らせ', () => {
  test('形が無いときは単位の知らせを出さない (「単位を持たないので、形が無いので」と崩れない)', async () => {
    expect(guessUnits(null).why).toBe('');
    const r = await readMesh(enc('v 1e39 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'));
    expect(r.geometry.stats.triangles).toBe(0);
    expect(r.geometry.warnings.join('\n')).not.toMatch(/ので、形が無いので|単位を持たない/);
  });
  test('三角形の無い STL に英語の知らせ (No triangles found) を出さない', async () => {
    const r = await readMesh(enc('solid t\nendsolid t\n'));
    expect(r.geometry.warnings.join('\n')).not.toMatch(/[A-Za-z]{3,} [A-Za-z]{3,}/);
  });
  test('形のある OBJ は今までどおり単位の見立てを知らせる', async () => {
    const r = await readMesh(enc('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'));
    expect(r.geometry.warnings.some(w => /OBJ は単位を持たないので、一番長い辺が 1\.00 なので m とみなしました/.test(w))).toBe(true);
  });
});

describe('S3 属性の欄の説明', () => {
  test('3D メッシュの説明がテクスチャーを貼ることと合う (0.2062 から貼っている)', () => {
    const src = readFileSync('src/app/formats/step/step-view.ts', 'utf8');
    expect(src).not.toMatch(/テクスチャ \(画像の貼り付け\) は描かず/);
  });
});

import { bytesText } from '../../src/common/size-text';
describe('S4 大きさの文字の繰り上がり', () => {
  test('1024.0 KB・1024.00 MB と出さない', () => {
    expect(bytesText(1048575)).toBe('1.00 MB');
    expect(bytesText(1048524)).toBe('1023.9 KB');
    expect(bytesText(1073741823)).toBe('1.00 GB');
    expect(bytesText(1073741824 - 6 * 1048576)).toBe('1018.00 MB');
    expect(bytesText(1536)).toBe('1.5 KB');
  });
});
import { sizeText } from '../../src/common/size-text';
describe('S4 成果品の合計の大きさ', () => {
  test('1,024 KB・1,024 MB と出さない', () => {
    expect(sizeText(1048575)).toBe('1 MB');
    expect(sizeText(1024 ** 3 - 1)).toBe('1 GB');
    expect(sizeText(1023)).toBe('1,023 バイト');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(5 * 1024 ** 3)).toBe('5 GB');
    expect(sizeText(5000 * 1024 ** 3)).toBe('5,000 GB');
  });
});
