// @vitest-environment happy-dom
// 【追加 0.952】2 回目のコード全体のレビュー (0.951 が対象) の直しのうち、本体 (src/app) の分を確かめる。
import { describe, expect, test } from 'vitest';
import { Prj, ShpEncoding, ShpView } from '../../src/app/formats/geo/shapefile-view';
import { compareFileName } from '../../src/app/shell/tree-sort';
import { Exif } from '../../src/app/formats/image/exif';
import { isThumbNear } from '../../src/app/shell/thumbnails';
import { makeDbf } from './shp-make';

describe('N-01 .dbf の文字コード: 見本を行の切れ目で切る', () => {
  test('長さ 40 の行が 7,000 行の UTF-8 (256 KB の切れ目が字の途中)', async () => {
    const v = '東京都千代田区霞が関一丁目二番三';   // 13 字 = 39 バイト
    const u8 = makeDbf([{ name: 'NAME', type: 'C', len: 39 }], Array.from({ length: 7000 }, () => [v.slice(0, 13)]));
    const o = await ShpView.openDbf(new Blob([u8]), null);
    expect(o.enc).toBe('utf-8');   // 0.951 までは shift_jis
  });
});

describe('N-02 表題の並べ替え: 表題の中の「.」を拡張子とみなさない', () => {
  test('No.9 → No.9+15.5 → No.10 → No.10+5.5 → No.11', () => {
    const t = ['横断図 No.11', '横断図 No.10+5.5', '横断図 No.9+15.5', '横断図 No.10', '横断図 No.9'];
    expect(t.sort(compareFileName)).toEqual(['横断図 No.9', '横断図 No.9+15.5', '横断図 No.10', '横断図 No.10+5.5', '横断図 No.11']);
    expect(['図 (10).pdf', '図 (2).pdf', '図.pdf'].sort(compareFileName)).toEqual(['図.pdf', '図 (2).pdf', '図 (10).pdf']);
  });
});

describe('N-03 .prj の EPSG: 外側の座標系の番号だけ', () => {
  test('外側に AUTHORITY の無い WKT で、単位の 9001 を出さない', () => {
    const w = 'PROJCS["custom",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],UNIT["metre",1,AUTHORITY["EPSG","9001"]]]';
    expect(Prj.describe(w).label).not.toContain('9001');
    const w2 = 'PROJCS["JGD2011 / Japan Plane Rectangular CS VIII",GEOGCS["JGD2011",AUTHORITY["EPSG","6668"]],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","6676"]]';
    expect(Prj.describe(w2).label).toContain('EPSG:6676');
  });
});

describe('N-04 .cpg の中国語・韓国語・タイ語のコードページ', () => {
  test('936・949・950・874', () => {
    expect(ShpEncoding.fromCpg('936')).toBe('gbk');
    expect(ShpEncoding.fromCpg('CP949')).toBe('euc-kr');
    expect(ShpEncoding.fromCpg('950')).toBe('big5');
    expect(ShpEncoding.fromCpg('874')).toBe('windows-874');
    expect(ShpEncoding.fromCpg('1252')).toBe('windows-1252');
  });
});

describe('C-08 EXIF の文字の欄: UTF-8・Shift_JIS の日本語', () => {
  const tiff = (bytes: number[]) => {
    const b = new DataView(new ArrayBuffer(64));
    b.setUint8(0, 0x49); b.setUint8(1, 0x49); b.setUint16(2, 42, true); b.setUint32(4, 8, true);
    b.setUint16(8, 1, true);
    b.setUint16(10, 0x013B, true); b.setUint16(12, 2, true); b.setUint32(14, bytes.length + 1, true); b.setUint32(18, 40, true);
    bytes.forEach((x, i) => b.setUint8(40 + i, x));
    return b.buffer;
  };
  test('作成者', () => {
    expect((Exif.fromTiff(tiff(Array.from(new TextEncoder().encode('山田')))) as any)['作成者']).toBe('山田');
    expect((Exif.fromTiff(tiff([0x8E, 0x52, 0x93, 0x63])) as any)['作成者']).toBe('山田');
    expect((Exif.fromTiff(tiff(Array.from(new TextEncoder().encode('Taro')))) as any)['作成者']).toBe('Taro');
  });
});

describe('AS-01 一覧を隠したら、一覧のタイルは作らない', () => {
  test('#view-folder が display: none なら中に無いとみなす', () => {
    document.body.innerHTML = '<div id="view-folder"><div id="gallery-container"><div class="gallery-item"><canvas></canvas></div></div></div><canvas id="other"></canvas>';
    const cv = document.querySelector('#gallery-container canvas')!;
    expect(isThumbNear(cv)).toBe(true);   // 大きさが取れないときは今までどおり作る
    (document.getElementById('view-folder') as HTMLElement).style.display = 'none';
    expect(isThumbNear(cv)).toBe(false);
    expect(isThumbNear(document.getElementById('other')!)).toBe(true);
  });
});
