// @vitest-environment happy-dom
// 【追加 0.1066】成果品の地図 (F1): 管理ファイルの境界座標・写真の GPS・枠の内外
import { expect, test } from 'vitest';
import { boxesFromIndex, gpsOf, insideAny } from '../../src/common/delivery-geo';

const idx = (w: string, e: string, s: string, n: string) => '<?xml version="1.0" encoding="Shift_JIS"?><!DOCTYPE constdata SYSTEM "INDE_C09.DTD"><constdata DTD_version="09"><工事件名等><工事名称>試験工事</工事名称>' +
  '<境界座標情報><西側境界座標経度>' + w + '</西側境界座標経度><東側境界座標経度>' + e + '</東側境界座標経度><北側境界座標緯度>' + n + '</北側境界座標緯度><南側境界座標緯度>' + s + '</南側境界座標緯度></境界座標情報></工事件名等></constdata>';

test('境界座標 (度 3 桁・分 2 桁・秒 2 桁) を枠にする。不明・取り違え・読めない値は出さない', () => {
  const b = boxesFromIndex(idx('1394500', '1394530', '0354000', '0354030'));
  expect(b.length).toBe(1);
  expect(b[0].label).toBe('試験工事');
  expect(b[0].west).toBeCloseTo(139.75, 6);
  expect(b[0].east).toBeCloseTo(139 + 45 / 60 + 30 / 3600, 6);
  expect(b[0].north).toBeCloseTo(35 + 40 / 60 + 30 / 3600, 6);
  expect(boxesFromIndex(idx('9999999', '9999999', '9999999', '9999999'))).toEqual([]);
  expect(boxesFromIndex(idx('1394530', '1394500', '0354000', '0354030'))).toEqual([]);   // 西と東の取り違え
  expect(boxesFromIndex(idx('1396000', '1394530', '0354000', '0354030'))).toEqual([]);   // 分が 60
  expect(boxesFromIndex(idx('１３９４５００', '1394530', '0354000', '0354030')).length).toBe(1);   // 全角の数字
  expect(boxesFromIndex('<壊れた')).toEqual([]);
});

test('写真の GPS を緯度経度に、枠の内外 (50 m ほどの余裕)', () => {
  expect(gpsOf({ 'GPS緯度': 'N 35.6751°', 'GPS経度': 'E 139.7541°', 'GPS測地系': 'WGS-84' })).toEqual({ lat: 35.6751, lon: 139.7541, datum: 'WGS-84' });
  expect(gpsOf({ 'GPS緯度': 'S 33.9°', 'GPS経度': 'W 70.6°' })).toEqual({ lat: -33.9, lon: -70.6, datum: '' });
  expect(gpsOf({ 'GPS緯度': 'N 0°', 'GPS経度': 'E 0°' })).toBeNull();
  expect(gpsOf({})).toBeNull();
  expect(gpsOf(null)).toBeNull();
  const b = boxesFromIndex(idx('1394500', '1394530', '0354000', '0354030'));
  expect(insideAny(b, 35.6720, 139.7520)).toBe(true);
  expect(insideAny(b, 35.6668 - 0.0003, 139.7520)).toBe(true);   // 南の辺のすぐ外 (余裕の中)
  expect(insideAny(b, 35.70, 139.7520)).toBe(false);
  expect(insideAny([], 35.67, 139.75)).toBeNull();
});
