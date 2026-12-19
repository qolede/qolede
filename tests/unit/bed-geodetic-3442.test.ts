// @vitest-environment happy-dom
// 【追加 0.3442】地質 (BED・土質試験) の測地系と標高の基準
import { describe, expect, test } from 'vitest';
import { readBoring } from '../../src/app/formats/geotech/boring-draw';
// 【変更 0.11342】測地系のコードの名前は rust/kernels の geotech.rs。柱状図の見出しで見る
const L = '工学的地質区分名現場土質名';
const geodeticName = (code: string) => new Map(readBoring('<ボーリング情報><標題情報><測地系>' + code + '</測地系></標題情報><コア情報><' + L + '><' + L + '_下端深度>1</' + L + '_下端深度></' + L + '></コア情報></ボーリング情報>')!.head).get('測地系') ?? '';

describe('地質の測地系と標高の基準 (0.3442)', () => {
  test('測地系のコード (R8.2 の 00〜03 と、前の版の 1)', () => {
    expect(geodeticName('03')).toBe('世界測地系 (JGD2024) [03]');
    expect(geodeticName('00')).toBe('日本測地系 (旧) [00]');
    expect(geodeticName('1')).toBe('世界測地系 [1]');
    expect(geodeticName('')).toBe('');
    expect(geodeticName('9')).toContain('要領の表にありません');
  });
  test('柱状図の見出しに測地系と T.P.', () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><ボーリング情報 DTD_version="5.00"><標題情報><調査基本情報><調査名>試験</調査名></調査基本情報>' +
      '<経度緯度情報><経度_度>139</経度_度><経度_分>0</経度_分><経度_秒>0</経度_秒><緯度_度>37</緯度_度><緯度_分>0</緯度_分><緯度_秒>0</緯度_秒><測地系>03</測地系></経度緯度情報>' +
      '<ボーリング基本情報><孔口標高>10.50</孔口標高><総削孔長>6.00</総削孔長></ボーリング基本情報></標題情報>' +
      '<コア情報><工学的地質区分名現場土質名><工学的地質区分名現場土質名_下端深度>6.00</工学的地質区分名現場土質名_下端深度><工学的地質区分名現場土質名_工学的地質区分名現場土質名>砂</工学的地質区分名現場土質名_工学的地質区分名現場土質名></工学的地質区分名現場土質名></コア情報></ボーリング情報>';
    const m = readBoring(xml)!;
    const h = new Map(m.head);
    expect(h.get('測地系')).toBe('世界測地系 (JGD2024) [03]');
    expect(h.get('孔口標高')).toBe('10.5 m (T.P.)');
  });
});
