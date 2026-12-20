// 【追加 0.11203】展開した SOG (meta.json) の見分け (GsView.isSogMeta)。meta.json でも SOG でない JSON (GeoJSON・設定など) は取らない。
import { describe, expect, test } from 'vitest';
import { GsView } from '../../src/app/formats/points/gs-view';

const meta = { version: 3, count: 10, means: { mins: [0, 0, 0], maxs: [1, 1, 1], files: ['means_l.webp', 'means_u.webp'] }, scales: { codebook: [0], files: ['scales.webp'] }, quats: { files: ['quats.webp'] }, sh0: { codebook: [0], files: ['sh0.webp'] } };
describe('展開した SOG の meta.json の見分け', () => {
  test('SOG の meta.json', () => { expect(GsView.isSogMeta(meta)).toBe(true); });
  test('SOG でない JSON', () => {
    for (const o of [null, 1, {}, { version: 3 }, { type: 'FeatureCollection', features: [] }, { ...meta, version: '3' }, { ...meta, count: undefined }, { ...meta, quats: undefined }, { ...meta, sh0: {} }]) expect(GsView.isSogMeta(o)).toBe(false);
  });
});
