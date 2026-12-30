// @vitest-environment happy-dom
// 【追加 0.13451】地質データの項目の確かめ (common/geo-data-check)
import { describe, expect, test } from 'vitest';
import { geoFindings, withoutFoundBeds, type GeoFile } from '../../src/common/delivery/geo-data-check';

const el = (n: string, v: string | number) => '<' + n + '>' + v + '</' + n + '>';
const dms = (axis: string, d: number, m: number, s: string) => el(axis + '_度', d) + el(axis + '_分', m) + el(axis + '_秒', s);
interface H { name?: string; no?: number; elev?: string; total?: string; datum?: string; sec?: string; }
const boringInfo = (o: H, files = 'BED0001.XML') => el('ボーリング情報',
  el('ボーリング名', o.name ?? 'B-1') + el('ボーリング連番', o.no ?? 1) + el('経度', dms('経度', 139, 1, o.sec ?? '10.0000')) + el('緯度', dms('緯度', 37, 2, '20.0000')) +
  el('測地系', o.datum ?? '02') + el('孔口標高', o.elev ?? '10.00') + el('総削孔長', o.total ?? '20.00') + el('ボーリング交換用データ', el('ボーリング交換用データファイル名', files)) +
  el('電子柱状図', el('電子柱状図ファイル名', 'BRG0001.PDF')));
const bed = (o: H = {}) => el('ボーリング情報', el('標題情報', el('調査基本情報', el('ボーリング名', o.name ?? 'B-1') + el('ボーリング連番', o.no ?? 1)) +
  el('経度緯度情報', dms('経度', 139, 1, o.sec ?? '10.0000') + dms('緯度', 37, 2, '20.0000') + el('測地系', o.datum ?? '02')) +
  el('ボーリング基本情報', el('孔口標高', o.elev ?? '10.00') + el('総削孔長', o.total ?? '20.00'))));
const xml = (body: string) => '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body;
const files = (boring: string, extra: Record<string, string> = {}): GeoFile[] =>
  Object.entries({ 'X/BORING/BORING.XML': el('BORING', boring), 'X/BORING/DATA/BED0001.XML': bed(), ...extra }).map(([path, t]) => ({ path, text: xml(t) }));
const msgs = (f: GeoFile[]) => geoFindings(f).map(x => x.msg);
const photo = (file: string, name: string, no: number, top: string, bottom: string) => el('ボーリングコア写真情報',
  el('写真ファイル名', file) + el('ボーリング名', name) + el('ボーリング連番', no) + el('コア上端深度', top) + el('コア下端深度', bottom));
const grnd = (place: string, folder: string, elev: string, test = '') => el('GRNDTEST', el('試験情報', el('地点名', place) + el('フォルダ名', folder) +
  el('ボーリング交換用データファイル名', 'BED0001.XML') + el('位置情報', el('経度', dms('経度', 139, 1, '10.0000')) + el('緯度', dms('緯度', 37, 2, '20.0000')) + el('測地系', '02') + el('標高', elev)) + test));

describe('地質データの項目の確かめ', () => {
  test('そろっていれば指摘は無い', () => {
    expect(geoFindings(files(boringInfo({}), {
      'X/BORING/PIC/COREPIC.XML': el('COREPICTURE', photo('C0001001.JPG', 'B-1', 1, '0.00', '5.00')),
      'X/BORING/TEST/GRNDTST.XML': grnd('B-1', 'BRG0001', '10.00'),
    }))).toEqual([]);
  });
  test('BORING.XML と交換用データの食い違い', () => {
    const r = geoFindings(files(boringInfo({ name: 'B-2', elev: '10.50', total: '21.00', sec: '11.0000', datum: '01' })));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ path: 'X/BORING/BORING.XML', level: 'warn' });
    for (const w of ['ボーリング名 (B-2 と B-1)', '経緯度', '測地系 (01 と 02)', '標高 (10.5 と 10)', '総削孔長 (21 と 20)']) expect(r[0].msg).toContain(w);
  });
  test('ファイル名の番号・測地系のコード・範囲の外', () => {
    const m = msgs(files(boringInfo({ no: 3, datum: '09', sec: '75.0000' }, 'BED0009.XML')));
    expect(m.some(s => s.startsWith('ファイル名の番号'))).toBe(true);
    expect(m.some(s => s.startsWith('測地系のコード'))).toBe(true);
    expect(m.some(s => s.startsWith('経度の度・分・秒'))).toBe(true);
  });
  test('コア写真の連番・名前・深度。同じ指摘はまとめる', () => {
    const m = msgs(files(boringInfo({}), { 'X/BORING/PIC/COREPIC.XML': el('COREPICTURE',
      photo('C0002001.JPG', 'B-1', 1, '5.00', '4.00') + photo('C0001002.JPG', 'B-9', 1, '5.00', '25.00') + photo('C0005001.JPG', 'B-5', 5, '0.00', '1.00') +
      photo('C0001003.JPG', 'B-1', 1, '9.00', '8.00')) }));
    for (const w of ['写真ファイル名の番号', 'ボーリング名が BORING.XML', 'ボーリング連番が BORING.XML にありません', '総削孔長を超えています']) expect(m.some(s => s.includes(w))).toBe(true);
    expect(m.find(s => s.includes('浅くなって'))).toContain('2 件');
  });
  test('土質試験の地点と交換用データ', () => {
    const t = el('各種試験情報', el('試験名称', '密度') + el('試験上端深度', '2.00') + el('試験下端深度', '1.00'));
    const m = msgs(files(boringInfo({}), { 'X/BORING/TEST/GRNDTST.XML': grnd('No.1', 'BRG0002', '11.00', t) }));
    expect(m.some(s => s.includes('地点の項目') && s.includes('ボーリング名 (No.1 と B-1)') && s.includes('標高 (11 と 10)'))).toBe(true);
    expect(m.some(s => s.startsWith('フォルダ名の番号のボーリング連番'))).toBe(true);
    expect(m.some(s => s.startsWith('フォルダ名の番号とボーリング交換用データ'))).toBe(true);
    expect(m.some(s => s.startsWith('試験下端深度'))).toBe(true);
  });
  test('空の項目と、交換用データが無いときは比べない', () => {
    expect(geoFindings(files(boringInfo({ name: '', elev: '', total: '' }, '')))).toEqual([]);
    expect(geoFindings([{ path: 'X/BORING/PIC/COREPIC.XML', text: xml(el('COREPICTURE', photo('C0001001.JPG', 'B-1', 1, '0', '1'))) }])).toEqual([]);
  });
  test('GRNDTST.XML の交換用データは DATA にあれば「ありません」と言わない', () => {
    const f = (path: string, bed: string) => ({ path, level: 'error' as const, msg: '<ボーリング交換用データファイル名> に書かれたファイル ' + bed + ' が、このフォルダの下にありません' });
    const r = withoutFoundBeds([f('X/BORING/TEST/GRNDTST.XML', 'BED0001.XML'), f('X/BORING/TEST/GRNDTST.XML', 'BED0002.XML'), f('X/BORING/BORING.XML', 'BED0001.XML')],
      ['X/BORING/DATA/BED0001.XML']);
    expect(r.map(x => x.path + ' ' + /BED\d+/.exec(x.msg)![0])).toEqual(['X/BORING/TEST/GRNDTST.XML BED0002', 'X/BORING/BORING.XML BED0001']);
  });
});
