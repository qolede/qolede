// 【追加 0.10715】座標系の名前・番号の見分け (rust/kernels/src/cs_name.rs の plane_info) を、0.10714 までの TypeScript
// (tests/unit/ref/plane-coords-info-ts.ts の info) と比べる。乱した名前 (英語・日本語の系の書き方・ローマ数字 (全角のⅨも)・全角の数字・
// 測地系の名前・EPSG の番号と接頭辞・空白 (全角・BOM)・サロゲートの片割れ) で、系・測地系・表示の文字が同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
import * as Ref from './ref/plane-coords-info-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10715) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const BITS = ['Japan ', 'Plane Rectangular', ' CS', ' cs', 'PLANE RECTANGULAR', ' ', '  ', '\u3000', '\uFEFF', '\t', 'Zone', ' zone ', 'VII', 'vii', 'IX', 'Ⅸ', 'XX', 'IIII',
  '7', '07', '19', '20', '123', '９', '1', '第', '系', '座標', '座標系', '平面直角座標', '平面直角座標系', '(X,Y)', '( Y , X )', '(X, Y', 'JGD2011', 'jgd2000',
  '日本測地系', '日本測地系 (2011', '日本測地系２０２４', '測地成果2024', '測地成果 20x', 'Tokyo', 'TOKYO', '旧日本測地系', '世界測地系', 'WGS 84', 'itrf', 'TD', 'ＴＤ', 'td',
  '_', 'a', '5b', '\uD800', 'é', '-', 'Ⅶ'];
function s(): string { let t = ''; for (let i = rnd(rnd(4) ? 5 : 12); i > 0; i--) t += pick(BITS); return t; }
const EPSG = ['', 'EPSG:6677', 'epsg:6669', ' EPSG:6677', '6687', '2443', '2461', '６６７７', '10162', '11336', '4326', 'EPSG:', 'x', '6677.5', '0x1A15', ' 6670 ', '\u30006671', '-6669'];
const opt = (f: () => string) => (rnd(4) ? f() : pick([null, undefined, '']));

describe('0.10715 座標系の名前の見分け (Rust と前の TypeScript)', () => {
  test('乱した名前と番号', () => {
    for (let t = 0; t < FUZZ; t++) {
      const a = { name: opt(s), desc: opt(s), horizontalDatum: opt(() => pick(['', 'JGD2011', 'TD', 'ＴＤ', 'Tokyo', '日本測地系', '日本測地系2011', 'x', s()])),
        horizontalCoordinateSystemName: opt(() => (rnd(2) ? pick(['7', ' 9 (X,Y)', 'IX(Y,X)', 'X', '20', '7 (X,Y', '  13  ', 'Ⅸ', '１２']) : s())), epsgCode: opt(() => pick(EPSG)) };
      expect(PlaneCoords.info(a as never), JSON.stringify(a)).toEqual(Ref.info(a as never));
    }
  });
});
