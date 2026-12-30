// @vitest-environment happy-dom
// 【追加 0.11203】展開した SOG (meta.json) の見分け (GsView.isSogMeta)。meta.json でも SOG でない JSON (GeoJSON・設定など) は取らない。
import { describe, expect, test } from 'vitest';
import { GsView } from '../../src/app/formats/points/gs-view';
import { sniffText } from '../../src/app/formats/text/text-view';

const meta = { version: 3, count: 10, means: { mins: [0, 0, 0], maxs: [1, 1, 1], files: ['means_l.webp', 'means_u.webp'] }, scales: { codebook: [0], files: ['scales.webp'] }, quats: { files: ['quats.webp'] }, sh0: { codebook: [0], files: ['sh0.webp'] } };
// 【追加 0.11303】version 1 (version が無く、個数は means.shape、scales・sh0 は mins・maxs)
const v1 = { means: { shape: [10, 4], mins: [0, 0, 0], maxs: [1, 1, 1], files: ['means_l.webp', 'means_u.webp'] }, scales: { mins: [0, 0, 0], maxs: [1, 1, 1], files: ['scales.webp'] }, quats: { files: ['quats.webp'] }, sh0: { mins: [0, 0, 0, 0], maxs: [1, 1, 1, 1], files: ['sh0.webp'] } };
describe('version 1 の SOG の meta.json の見分け', () => {
  test('version 1 を取る', () => { expect(GsView.isSogMeta(v1)).toBe(true); });
  test('足りない物・ほかの JSON は取らない', () => {
    for (const o of [{ ...v1, means: { ...v1.means, shape: undefined } }, { ...v1, quats: undefined }, { ...v1, sh0: { files: [] } }, { ...v1, scales: { files: [] } }]) expect(GsView.isSogMeta(o)).toBe(false);
  });
});
describe('展開した SOG の meta.json の見分け', () => {
  test('SOG の meta.json', () => { expect(GsView.isSogMeta(meta)).toBe(true); });
  test('SOG でない JSON', () => {
    for (const o of [null, 1, {}, { version: 3 }, { type: 'FeatureCollection', features: [] }, { ...meta, version: '3' }, { ...meta, count: undefined }, { ...meta, quats: undefined }, { ...meta, sh0: {} }]) expect(GsView.isSogMeta(o)).toBe(false);
  });
});
// 【追加 0.13931】小さい lod-meta.json (JSON として全部読める大きさ) も「点群」になる
describe('段階つき SOG の目録の中身の見分け', () => {
  const sniff = (o: unknown) => sniffText('json', new TextEncoder().encode(JSON.stringify(o)), null).isPts;
  test('lod-meta.json を取る', () => { expect(sniff({ version: 1, count: 5, lodLevels: 2, filenames: ['0_0/meta.json'], tree: { lods: {} } })).toBe(true); });
  test('ほかの JSON は取らない', () => { expect(sniff({ lodLevels: 2, filenames: [] })).toBe(false); });
});
