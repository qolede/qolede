// @vitest-environment happy-dom
// 【追加 0.1066】住所コードを地方公共団体コードの表で引き、<住所> と見比べる (B4)
import { describe, expect, test } from 'vitest';
import { SpecOp, specProbe } from '../../src/common/delivery/spec-probe';   // 【変更 0.11011】表は rust/kernels の spec_tables.rs (lg-codes.ts は無くした)
const lgName = (code: string) => specProbe<{ pref: string; city: string } | null>(SpecOp.LgName, code);
import { specCheck } from '../../src/common/delivery/spec-check';

const idx = (pairs: [string, string][]) => '<?xml version="1.0" encoding="Shift_JIS"?><constdata DTD_version="09"><工事件名等><場所情報>' +
  pairs.map(([c, a]) => '<住所情報><住所コード>' + c + '</住所コード><住所>' + a + '</住所></住所情報>').join('') + '</場所情報></工事件名等></constdata>';
const run = (pairs: [string, string][]) => specCheck({ files: ['R/INDEX_C.XML'], xmls: [{ path: 'R/INDEX_C.XML', text: idx(pairs), encoding: 'Shift_JIS' }], dtds: new Map(), knownFolders: new Set() })
  .findings.map(f => f.msg).filter(m => /住所/.test(m));

describe('B4 住所コード', () => {
  test('表を引く (5 桁・6 桁、都道府県、政令市の区)', () => {
    expect(lgName('13101')).toEqual({ pref: '東京都', city: '千代田区' });
    expect(lgName('131016')).toEqual({ pref: '東京都', city: '千代田区' });
    expect(lgName('01000')).toEqual({ pref: '北海道', city: '' });
    expect(lgName('01101')).toEqual({ pref: '北海道', city: '札幌市中央区' });
    expect(lgName('47999')).toBeNull();
    expect(lgName('abc')).toBeNull();
  });
  test('住所に市区町村名があれば何も言わない。違えば注意、表に無ければ注意', () => {
    expect(run([['13101', '東京都千代田区霞が関２丁目']])).toEqual([]);
    expect(run([['01101', '札幌市 中央区北1条西']])).toEqual([]);
    expect(run([['99999', '不明']])).toEqual([]);
    const bad = run([['13101', '神奈川県横浜市中区']]);
    expect(bad).toContain('<住所コード> の市区町村と <住所> が合いません (13101 = 東京都千代田区・<住所> 神奈川県横浜市中区)');
    expect(run([['47999', '沖縄県']])).toContain('<住所コード> が地方公共団体コードの表 (令和 6 年 1 月 1 日現在) にありません (47999)');
  });
});
