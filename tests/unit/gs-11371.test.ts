// 【追加 0.11371】段階つき SOG の目録 lod-meta.json の見分け (GsView.isLodMeta)。
import { describe, expect, test } from 'vitest';
import { GsView } from '../../src/app/formats/points/gs-view';

const ok = { version: 1, count: 30, counts: [20, 10], lodLevels: 2, filenames: ['0_0/meta.json', '1_0/meta.json'], tree: { bound: { min: [0, 0, 0], max: [1, 1, 1] }, lods: { '0': { file: 0, offset: 0, count: 20 }, '1': { file: 1, offset: 0, count: 10 } } } };
describe('lod-meta.json の見分け', () => {
  test('段階つき SOG の目録', () => { expect(GsView.isLodMeta(ok)).toBe(true); });
  test('足りない物・ほかの JSON は取らない', () => {
    for (const o of [null, 1, {}, { ...ok, lodLevels: 0 }, { ...ok, lodLevels: 99 }, { ...ok, filenames: [] }, { ...ok, filenames: [1] }, { ...ok, tree: null }, { type: 'FeatureCollection', features: [] }]) expect(GsView.isLodMeta(o)).toBe(false);
  });
  test('SOG の meta.json は目録ではない', () => { expect(GsView.isLodMeta({ version: 3, count: 1, means: { files: ['a'] } })).toBe(false); });
});
