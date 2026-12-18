// @vitest-environment happy-dom
// 【追加 0.956】SIMA (測量データ共通フォーマット) の読み取り・属性の欄・点や画地を押す・地図に重ねる候補
//   見本はここで作る (手元の見本ファイルはリポジトリに入れない)
import { describe, expect, test } from 'vitest';
import { ParseWarn, SimaReader, looksLikeSima, simaDecode } from '../../src/cad-engine/index';
import { SimaView } from '../../src/app/formats/geo/sima-view';
import { GeoOverlay } from '../../src/app/formats/geo/geo-overlay';
import { AppState } from '../../src/app/base/app-state';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';

const enc = (s: string) => new TextEncoder().encode(s);
const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
/** 文字の一部を Shift_JIS のバイトに置き換える (「左」= 8D B6、「右」= 89 45) */
const sjis = (s: string) => {
  const out: number[] = [];
  for (const ch of s) {
    if (ch === '左') out.push(0x8D, 0xB6);
    else if (ch === '右') out.push(0x89, 0x45);
    else out.push(...enc(ch));
  }
  return new Uint8Array(out);
};

// 1 辺 10 m の正方形の画地と三角形の画地 (点番号の前の空白・標高の空欄・8 桁の小数も入れる)
const PLAN = [
  'Z00, // コメント',
  'G00,01,TEST,',
  'Z00, // 座標データ,',
  'A00,',
  'A01,    1,P1,100.00000000,200.00000000,1.50000000,',
  'A01,    2,P2,100.000,210.000,,',
  'A01,3,P3,110.000,210.000,0.000,',
  'A01,4,P4,110.000,200.000,0.000,',
  'A01,5,P5,120.000,205.000,0.000,',
  'A99,',
  'Z00, // 結線・画地データ,',
  'D00,    4,             SQ,1,',
  'B01,    1,             P1,',
  'B01,    2,             P2,',
  'B01,    3,             P3,',
  'B01,    4,             P4,',
  'D99,',
  'D00,3,TRI,1,',
  'B01,4,P4,',
  'B01,3,P3,',
  'B01,,P5,',   // 点番号が無ければ点名で引く
  'D99,',
  'D00,3,BAD,1,',   // 書かれた数 (3) と B01 の数 (2) が違う
  'B01,9,P9,',  // 無い点
  'B01,1,P1,',
  'D99,',
].join('\r\n') + '\r\n';

describe('SimaReader.read (記録を読む)', () => {
  const m = SimaReader.read(PLAN);
  test('G00・A01 (X は北・Y は東、空欄の標高は null)', () => {
    expect(m.version).toBe('01');
    expect(m.title).toBe('TEST');
    expect(m.points).toHaveLength(5);
    expect(m.points[0]).toMatchObject({ no: '1', name: 'P1', x: 100, y: 200, h: 1.5, line: 5 });
    expect(m.points[1].h).toBeNull();
    expect(m.bbox).toEqual([100, 200, 120, 210]);
  });
  test('画地 (D00・B01・D99) と座標法の面積・周長。無い点は missing', () => {
    expect(m.parcels.map(p => p.name)).toEqual(['SQ', 'TRI', 'BAD']);
    expect(m.parcels[0]).toMatchObject({ refs: [0, 1, 2, 3], area: 100, perim: 40, declared: 4 });
    expect(m.parcels[1].refs).toEqual([3, 2, 4]);
    expect(m.parcels[1].area).toBeCloseTo(50, 9);
    expect(m.parcels[2].missing).toEqual(['P9']);
    expect(m.parcels[2].refs).toEqual([0]);
  });
  test('面積は点の向き (右回り・左回り) によらない', () => {
    // 【変更 0.9451】面積の計算は rust/kernels/src/sima.rs に移したので、読んだ画地で見る
    const pts = 'A01,1,a,0,0,\nA01,2,b,0,3,\nA01,3,c,4,3,\nA01,4,d,4,0,\n';
    const t = SimaReader.read('G00,01,,\n' + pts + 'D00,4,P1,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nB01,4,d,\nD99,\nD00,4,P2,1,\nB01,4,d,\nB01,3,c,\nB01,2,b,\nB01,1,a,\nD99,\n');
    expect(t.parcels.map(p => p.area)).toEqual([12, 12]);
    expect(t.parcels[0].perim).toBe(14);
  });
  test('縦断 (H01): 追加距離・地盤高・区分。高さの倍率は 1・2・5 の並び', () => {
    const t = SimaReader.read('G00,02,,\nH00,,,\nH01,NO.0,0.000,8.22,,1,\nH01,,2.500,8.38,,2,\nH01,NO.1,20.000,8.59,,1,\nH99,\n');
    expect(t.profile).toEqual([{ name: 'NO.0', dist: 0, h: 8.22, kind: '1' }, { name: '', dist: 2.5, h: 8.38, kind: '2' }, { name: 'NO.1', dist: 20, h: 8.59, kind: '1' }]);
    // 【変更 0.9451】倍率の計算は sima.rs に移したので、読んだ縦断で見る
    const k = (d: number, h: number) => SimaReader.read('G00,02,,\nH01,a,0,0,,1,\nH01,b,' + d + ',' + h + ',,1,\n').profileK;
    expect(t.profileK).toBe(10);
    expect(k(20, 0.37)).toBe(10);   // 0.37 × 10 = 3.7 ≥ 20 / 8
    expect(k(100, 50)).toBe(1);
    expect(k(0, 1)).toBe(1);
  });
  test('横断 (I01・I02): 左右の印。正で書いた左は負に直す', () => {
    const t = SimaReader.read('G00,02,,\nI00,,,\nI01,BP,,10.000,,\nI02,左,-5.000,9.5,\nI02,左,3.000,9.8,\nI02,右,4.000,9.0,\nI99,\n');
    expect(t.sections).toHaveLength(1);
    expect(t.sections[0]).toMatchObject({ name: 'BP', h: 10 });
    expect(t.sections[0].pts.map(p => p.d)).toEqual([-5, -3, 4]);
  });
  test('路線 (F00〜F99) は中の B01 を順に結ぶ。知らない記録は数える。壊れた行は読み飛ばしに数える', () => {
    ParseWarn.reset();
    const t = SimaReader.read('G00,01,,\nA01,1,a,0,0,\nA01,2,b,0,10,\nA01,3,c,10,10,\nA01,x,bad,abc,1,\nF00,1,R1,\nB01,1,a,\nC01,1,100,\nB01,2,b,\nB01,3,c,\nF99,\nE00,1,\nE99,\nB01,1,a,\n');
    expect(t.points).toHaveLength(3);
    expect(t.routes).toEqual([{ name: 'R1', refs: [0, 1, 2], missing: [], line: 6, curves: 1 }]);
    expect(t.others).toEqual({ E00: 1, E99: 1 });
    expect(ParseWarn.snapshot().count).toBe(2);   // 座標が数でない A01 と、画地・路線の外の B01
  });
});

describe('文字コード・SIMA らしさ', () => {
  test('UTF-8 として正しくなければ Shift_JIS', () => {
    expect(simaDecode(enc('G00,01,現場,')).encoding).toBe('utf-8');
    const s = simaDecode(sjis('I02,左,-1,2,\n'));
    expect(s.encoding).toBe('shift_jis');
    expect(s.text).toBe('I02,左,-1,2,\n');
  });
  test('先頭の行が記録の形 (英字 1 字と数字 2 字、カンマ)', () => {
    expect(looksLikeSima(PLAN)).toBe(true);
    expect(looksLikeSima('G00,02,,\nH00,,,\n')).toBe(true);
    expect(looksLikeSima('name,x,y\n1,2,3\n')).toBe(false);
    expect(looksLikeSima('Z00, // only\n')).toBe(false);   // 記録の中身が無い
    expect(looksLikeSima('')).toBe(false);
  });
});

describe('SimaReader.parse (図にする)', () => {
  test('平面: x = Y (東)、y = X (北)。点・点名・画地・画地名のレイヤー', () => {
    const doc = SimaReader.parse(buf(enc(PLAN)), 'a.sim');
    expect(Object.keys(doc.layers())).toEqual(['座標点', '点名', '画地', '画地名']);
    const pts = doc.entities().filter((e: any) => e.properties().layerName === '座標点') as any[];
    expect(pts).toHaveLength(5);
    expect([pts[0].pos.x, pts[0].pos.y]).toEqual([200, 100]);
    const polys = doc.entities().filter((e: any) => e.properties().layerName === '画地') as any[];
    expect(polys.map(p => p.properties().handle)).toEqual(['D0', 'D1']);   // BAD は見つかった点が 1 つだけなので線にしない
    expect(doc._sima!.parcels).toHaveLength(3);
  });
  test('縦断・横断だけのファイルも図になる (Shift_JIS の左右)', () => {
    const t = sjis('G00,02,,\r\nI00,,,\r\nI01,NO.0,,35.930,,\r\nI02,左,-5.000,35.975,\r\nI02,左,0.000,35.930,\r\nI02,右,3.050,36.040,\r\nI99,\r\n');
    const doc = SimaReader.parse(buf(t), 'x.sim');
    expect(Object.keys(doc.layers())).toEqual(['横断 地盤線', '横断 中心']);
    expect(doc._sima!.encoding).toBe('shift_jis');
    const h = SimaReader.parse(buf(enc('G00,02,,\nH00,,,\nH01,NO.0,0,8.2,,1,\nH01,NO.1,20,8.6,,1,\nH99,\n')), 'h.sim');
    expect(Object.keys(h.layers())).toEqual(['縦断 地盤線', '縦断 測点']);
  });
  test('SIMA でないもの・描けるものの無いものは理由を出す', () => {
    expect(() => SimaReader.parse(buf(enc('hello,world\n')), 'x.sim')).toThrow(/SIMA の記録/);
    expect(() => SimaReader.parse(buf(enc('G00,01,,\nA00,\nA99,\n')), 'x.sim')).toThrow(/座標・画地・縦断・横断の記録がありません/);
  });
});

describe('SimaView (属性の欄・押して選ぶ)', () => {
  const m = SimaReader.read(PLAN);
  test('属性の欄: 現場名・範囲・画地の面積と合計。値はエスケープ', () => {
    const h = SimaView.summary(SimaReader.read(PLAN.replace('TEST', '<b>x</b>')));
    expect(h).toContain('座標 5 点、画地 3');
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(h).not.toContain('<b>x</b>');
    expect(h).toContain('100.000 m²・4 点');
    expect(h).toContain('合計 150.000 m²');   // BAD (点が足りない) は合計に入れない
    expect(h).toContain('見つからない点 P9');
    expect(h).toContain('D00 に書かれた構成点の数と B01 の数が違う画地が 1');
  });
  test('点の近くは点、画地の中は画地 (小さい方)、外は無し。隠したレイヤーは選ばない', () => {
    // 図の座標は (x 東 = Y, y 北 = X)
    expect(SimaView.pick(m, 200.2, 100.1, 0.5)).toBe('P0');
    expect(SimaView.pick(m, 205, 105, 0.5)).toBe('D0');
    expect(SimaView.pick(m, 205, 112, 0.5)).toBe('D1');
    expect(SimaView.pick(m, 300, 300, 0.5)).toBe('');
    expect(SimaView.pick(m, 200.2, 100.1, 0.5, l => l !== '座標点' && l !== '点名')).toBe('D0');
    expect(SimaView.pick(m, 205, 105, 0.5, () => false)).toBe('');
  });
});

describe('つなぎ・地図に重ねる候補', () => {
  test('sim は CAD の図', () => {
    expect(FileTypeConfig.cad.exts).toEqual(expect.arrayContaining(['sim', 'sima']));
    expect(Icons.kindOf('a.sim')).toBe('cad');
  });
  test('座標 (A01) のある SIMA は地図を開ける。縦断・横断だけのものは開けない。候補に入る', async () => {
    const files: Record<string, string> = {
      'r/A/plan.sim': PLAN, 'r/A/prof.sim': 'G00,02,,\nH00,,,\nH01,NO.0,0,8,,1,\nH99,\n', 'r/A/p.shp': 'x', 'r/B/q.sim': PLAN
    };
    AppState.files = Object.keys(files).map(id => ({ id, name: id.split('/').pop(), type: 'cad', file: new Blob([files[id]]) } as any));
    AppState.fileNameAll.clear();
    AppState.files.forEach((f, i) => { const k = f.name.toLowerCase(); AppState.fileNameAll.set(k, (AppState.fileNameAll.get(k) || []).concat([i])); });
    expect(await GeoOverlay.subjectOf(AppState.files[0])).toBe(AppState.files[0]);
    expect(await GeoOverlay.subjectOf(AppState.files[1])).toBeNull();
    const items = await GeoOverlay.collect(AppState.files[2]);
    expect(items.map(i => [i.rec.name, i.kind])).toEqual([['p.shp', 'shp'], ['plan.sim', 'sima']]);
    expect(items.every(i => i.on)).toBe(true);
  });
});
