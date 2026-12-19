// @vitest-environment happy-dom
// 【追加 0.9992】DrawingML の形の計算 (既定図形 187 種・自由曲線・定義に無い名前の予備) を rust/kernels/src/dml_geom.rs にした。
// 経路 (d・塗り・線) が 0.9991 の TypeScript (tests/unit/ref/dml-geom-ts.ts・preset-shapes-ts.ts・dml-shape-geom-ts.ts に凍結) と同じになるかを、
// 既定図形すべてと作った形 (tests/unit/dml-geom-gen.ts) で比べる。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { presetNames } from '../../src/office-core/dml-geom';
import { shapePartsK as shapeParts } from './dml-node-help';   // 【変更 0.10671】図の読み dml_node で
import { PRESET_SHAPES } from './ref/preset-shapes-ts';
import { refShapeParts } from './ref/dml-shape-geom-ts';
import { geomGen } from './dml-geom-gen';
import { canon } from './dml-chart-gen';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const el = (x: string) => new DOMParser().parseFromString(x.replace(/^<a:(\w+)/, '<a:$1 xmlns:a="' + A + '"'), 'application/xml').documentElement;
// 【変更 0.10671】形は図形の箱の大きさで計算する (図を描くときは負の大きさを 0 にする。0.10403 までの renderShape と同じ)
const both = (x: string, w0: number, h0: number) => {
  const w = Math.max(0, w0), h = Math.max(0, h0);
  const e = el(x), c = e.localName === 'custGeom';
  const a = (() => { try { return canon(refShapeParts(c ? null : e, c ? e : null, w, h)); } catch (er) { return 'ERR'; } })();
  const b = canon(shapeParts(c ? null : e, c ? e : null, w, h));
  return [a, b];
};

describe('DrawingML の形の計算を rust/kernels に (0.9992)', () => {
  test('既定図形の名前と定義が凍結したものと同じ', () => {
    expect(presetNames()).toEqual(Object.keys(PRESET_SHAPES));
  });
  test('既定図形すべてを、いくつかの大きさと既定の調整値で', () => {
    for (const name of Object.keys(PRESET_SHAPES)) for (const [w, h] of [[120, 80], [10, 300], [0, 0], [33.3, 7.77]]) {
      const [a, b] = both('<a:prstGeom prst="' + name + '"/>', w, h);
      expect(b, name + ' ' + w + 'x' + h).toBe(a);
    }
  });
  test('作った形で 0.9991 の TypeScript と同じ', () => {
    const names = Object.keys(PRESET_SHAPES);
    let fails = 0, cust = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const g = geomGen(10102 + i, names);
      if (g.xml.startsWith('<a:custGeom')) cust++;
      const [a, b] = both(g.xml, g.w, g.h);
      if (a !== b) { fails++; if (ex.length < 3) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + ' ' + g.w + 'x' + g.h + ' ' + a.slice(Math.max(0, k - 150), k + 150) + '\n≠\n' + b.slice(Math.max(0, k - 150), k + 150) + '\n' + g.xml); } }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(cust).toBeGreaterThan(N / 4);
  });
});
