// @vitest-environment happy-dom
// 【追加 0.957】数値地形図データ (DM・拡張 DM) の読み取り・属性の欄・要素を押す・地図に重ねる候補
//   見本はここで作る (手元の見本ファイルはリポジトリに入れない)。図郭番号・名前はどれも架空のもの
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadLine, CadPoint, CadPolyline, CadText, DmReader, ParseWarn, dmCodeName, looksLikeDm } from '../../src/cad-engine/index';
import { DmView, dmYm } from '../../src/app/formats/geo/dm-view';
import { GeoOverlay } from '../../src/app/formats/geo/geo-overlay';
import { AppState } from '../../src/app/base/app-state';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';

const enc = (s: string) => new TextEncoder().encode(s);
const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
// Shift_JIS のバイト (カタカナの「テスト」と全角空白だけ。ほかは ASCII)
const SJ: Record<string, number[]> = { 'テ': [0x83, 0x65], 'ス': [0x83, 0x58], 'ト': [0x83, 0x67], '　': [0x81, 0x40] };
const sj = (s: string) => { const out: number[] = []; for (const ch of s) out.push(...(SJ[ch] || Array.from(enc(ch)))); return out; };
/** 1 レコード (84 バイト)。parts は [桁の位置 (0 から), 文字] の並び */
const rec = (...parts: [number, string][]) => {
  const r = new Array(84).fill(0x20);
  for (const [at, s] of parts) sj(s).forEach((b, k) => { r[at + k] = b; });
  return r;
};
const I = (v: number | string, w: number) => String(v).padStart(w, ' ');
/** 要素レコード */
const E = (t: string, code: number, id: number, dk: number, n: number, nrec: number, rx: number | null = null, ry: number | null = null, extra: [number, string][] = []) =>
  rec([0, t], [2, I(code, 4)], [12, I(id, 4)], [16, ' 2'], [18, ' 0'], [20, String(dk)], [21, '36'], [23, '0'], [24, ' 0'], [26, '0'], [27, I(n, 4)], [31, I(nrec, 4)],
    [35, rx === null ? '       ' : I(rx, 7)], [42, ry === null ? '       ' : I(ry, 7)], [65, '1103'], [69, '0000'], [73, '0000'], [83, '1'], ...extra);
/** 二次元座標レコード (6 組まで) */
const XY = (...ps: [number, number][]) => rec(...ps.flatMap(([x, y], k) => [[k * 14, I(x, 7)], [k * 14 + 7, I(y, 7)]] as [number, string][]));

// 架空の図郭 09LD123 (第 9 系の区画 L・D に入る座標)。地図情報レベル 2500、座標は cm
const LLX = -40000, LLY = -20000;
const M_LINES = [
  rec([0, 'M '], [2, '09LD123 '], [10, 'テスト　'], [30, ' 2500'], [35, 'テスト'], [65, ' 1'], [67, '1'], [68, '0']),
  rec([0, I(LLX, 7)], [7, I(LLY, 7)], [14, I(LLX + 1500, 7)], [21, I(LLY + 2000, 7)], [31, I(9, 6)], [37, I(20, 7)], [44, ' 10']),
  rec([0, '09LD112 09LD121 '], [24, '09LD124 ']),                                   // (c) 隣接図郭 (空きもある)
  rec([0, '0303020711'], [10, 'TEST-1'], [40, 'A-1'], [70, '100']),                 // (d) 作成 (世界測地系)
  rec([0, 'テスト'], [40, '  10  20   0   0   0   0   0   0']),                      // (e) 作業機関名・端数 (左下 X +0.10 m、Y +0.20 m)
  rec([0, 'C1  0302 10000101  10']),                                                  // (f) 撮影コース
  rec([0, '0803000000'], [10, 'TEST-2'], [70, '300']),                               // (d) 修正 1 (測地成果識別コードは仕様に無い 3)
  rec([0, 'テスト'], [40, '   0   0   0   0   0   0   0   0']),                      // (e)
];
const DATA = [
  rec([0, 'H '], [2, '3000'], [16, ' 1'], [18, I(2, 5)]),
  E('E1', 3001, 1, 2, 5, 1),
  XY([1000, 1000], [1000, 2000], [2000, 2000], [2000, 1000], [1000, 1000]),           // 10 m 四方の建物 (閉じた面)
  rec([0, 'H '], [2, '2100'], [16, ' 1'], [18, I(1, 5)]),
  E('E2', 2101, 1, 2, 7, 2),
  XY([0, 0], [100, 0], [200, 0], [300, 0], [400, 0], [500, 0]), XY([600, 0]),        // 7 点の線 (2 レコード)
  E('E3', 4205, 1, 2, 3, 1),
  XY([5000, 5100], [5100, 5000], [5000, 4900]),                                      // 中心 (50 m, 50 m)・半径 1 m の円
  E('E4', 2101, 2, 2, 3, 1),
  XY([0, 10000], [1000, 11000], [0, 12000]),                                         // 円弧
  E('E5', 7312, 1, 0, 0, 0, 3000, 4000, [[49, I(12500, 7)]]),                         // 実データの無い点 (代表点)・属性数値 12.5 m
  E('E6', 4219, 1, 2, 2, 1),
  XY([7000, 7000], [7100, 7100]),
  E('E7', 7312, 2, 4, 4, 1, 3000, 4100, [[23, '2']]),                                // 英数の注記 (データ数 4)
  rec([0, '0'], [1, I(0, 7)], [8, I(15, 5)], [13, I(4, 5)], [18, ' 4'], [20, '12.5']),
  E('E7', 8181, 1, 4, 3, 1, 8000, 3000, [[23, '1']]),                                // 縦書きの漢字の注記
  rec([0, '1'], [1, I(-90, 7)], [8, I(35, 5)], [13, I(17, 5)], [18, ' 6'], [20, 'テスト']),
  E('E8', 3001, 9, 5, 1, 1),
  rec([0, 'ATTR=1']),
];
const FILE = (lines: number[][], nl = '\r\n') => {
  const out: number[] = [];
  for (const l of lines) { out.push(...l); if (nl) out.push(...enc(nl)); }
  return new Uint8Array(out);
};
const SAMPLE = FILE([...M_LINES, ...DATA]);

describe('レコードに分ける・見分ける', () => {
  test('CRLF・LF・改行なし (84 バイトずつ)・末尾の空白を削った行・末尾の 0x1A', () => {
    // 【変更 0.9741】レコードの分けは rust/kernels/src/dm.rs に移したので、読んだ行の数 (meta.lines) で見る
    const lines = [...M_LINES, ...DATA];
    expect(DmReader.read(SAMPLE).meta.lines).toBe(lines.length);
    expect(DmReader.read(FILE(lines, '\n')).meta.lines).toBe(lines.length);
    expect(DmReader.read(FILE(lines, '')).meta.lines).toBe(lines.length);
    const trimmed = new Uint8Array([...enc('M 09LD123\r\n'), ...enc(' -40000 -20000\r\n'), 0x1A]);
    expect(DmReader.read(trimmed).meta.lines).toBe(2);
  });
  test('DM らしさ: M の次が図郭座標、または I で始まる。SIMA・CSV は違う', () => {
    expect(looksLikeDm(SAMPLE)).toBe(true);
    expect(looksLikeDm(FILE([rec([0, 'I '], [2, ' 9'])]))).toBe(true);
    expect(looksLikeDm(enc('G00,01,TEST,\r\nA01,1,P1,1,2,3,\r\n'))).toBe(false);
    expect(looksLikeDm(enc('M 1,2,3\r\nfoo\r\n'))).toBe(false);
  });
  test('データの始まりのレコード: 決まった桁が数でない行 (撮影コースの行など) は見出しにしない', () => {
    // 【変更 0.9741】見分けは dm.rs に移したので、読んだ要素の数で見る
    const c = DmReader.read(FILE([...M_LINES, E('E2', 2101, 1, 2, 1, 1), XY([0, 0]), rec([0, 'E1  0302 1000 0101  10'])])).meta.counts;
    expect(c.E2).toBe(1);
    expect(c.E1).toBeUndefined();
  });
});

describe('DmReader', () => {
  ParseWarn.reset();
  const doc = DmReader.parse(buf(SAMPLE), 'a.dm');
  const parseWarns = ParseWarn.snapshot().count;   // 【変更 0.9741】ほかの試験の read の知らせが混ざらないように、読んだ直後の数
  const m = doc._dm!;
  const ents = doc.entities();
  const byH = (h: number) => ents.filter(e => e.properties().handle === String(h));
  test('図郭: 番号・名称・レベル・単位・端数込みの範囲・隣接・履歴', () => {
    expect(parseWarns).toBe(0);
    expect(m.sheets.length).toBe(1);
    const s = m.sheets[0];
    expect([s.id, s.name, s.level, s.title, s.mods, s.unit]).toEqual(['09LD123', 'テスト', 2500, 'テスト', 1, 10]);
    expect(s.ll[0]).toBeCloseTo(LLX + 0.1, 6);
    expect(s.ll[1]).toBeCloseTo(LLY + 0.2, 6);
    expect(s.neighbors).toEqual(['09LD112', '09LD121', '', '09LD124', '', '', '', '']);
    expect(s.history.map(h => [h.made, h.geodetic, h.device])).toEqual([['0303', 1, 'TEST-1'], ['0803', 3, 'TEST-2']]);
    expect(m.geodetic).toBe(1);   // 仕様に無い 3 は使わない
    expect(m.zone).toBe(9);
    expect(m.zoneWhy).toContain('09LD123');
  });
  test('要素の数と種類。レイヤーは分類コードと名前', () => {
    expect(m.counts).toEqual({ E1: 1, E2: 1, E3: 1, E4: 1, E5: 1, E6: 1, E7: 2, E8: 1 });
    expect(m.attrs).toBe(1);
    expect(Object.keys(doc.layers())).toEqual(expect.arrayContaining(['図郭', '3001 普通建物', '2101 道路縁（街区線）', '7312 図化標高点']));
    expect(m.layers.find(l => l.code === 2101)!.n).toBe(2);
  });
  test('座標は図郭の左下 (端数込み) + 値 × 単位 (cm)。図は x = 東、y = 北', () => {
    const [bld] = byH(0) as CadPolyline[];
    expect(bld).toBeInstanceOf(CadPolyline);
    expect(bld.closed()).toBe(true);
    expect(bld.vertices().length).toBe(4);   // 閉じる点は落とす
    const p = bld.vertices()[0].point;
    expect(p.x).toBeCloseTo(LLY + 0.2 + 10, 6);
    expect(p.y).toBeCloseTo(LLX + 0.1 + 10, 6);
    const [line] = byH(1) as CadPolyline[];
    expect(line.closed()).toBe(false);
    expect(line.vertices().length).toBe(7);   // 2 レコードにまたがる
    expect(line.vertices()[6].point.y - line.vertices()[0].point.y).toBeCloseTo(6, 6);
  });
  test('円 (3 点)・円弧・代表点の点・方向・属性数値', () => {
    const [c] = byH(2) as CadCircle[];
    expect(c).toBeInstanceOf(CadCircle);
    expect(c.radius()).toBeCloseTo(1, 6);
    expect(c.center().x - (LLY + 0.2)).toBeCloseTo(50, 6);
    expect(byH(3)[0]).toBeInstanceOf(CadArc);
    expect((byH(3)[0] as CadArc).radius()).toBeCloseTo(10, 6);
    const [pt] = byH(4) as CadPoint[];
    expect(pt).toBeInstanceOf(CadPoint);
    expect(pt.pos.y - (LLX + 0.1)).toBeCloseTo(30, 6);
    expect(m.elems[4].av).toBe(12500);
    expect(byH(5).some(e => e instanceof CadLine)).toBe(true);
  });
  test('注記: 文字は 21 バイト目から (20 バイト目までは線号)。字大は図上 0.1 mm × レベル、字隔は空き。縦書き', () => {
    const [t1] = byH(6) as CadText[];
    expect(t1.text()).toBe('12.5');
    expect(m.elems[6].text).toBe('12.5');
    expect(t1.height()).toBeCloseTo(15 * 2500 / 10000, 6);   // 3.75 m
    expect(t1.fitSp).toBeCloseTo(4 * 2500 / 10000, 6);
    expect(t1.verticalStyle()).toBe(false);
    const [t2] = byH(7) as CadText[];
    expect(t2.text()).toBe('テスト');
    expect(t2.verticalStyle()).toBe(true);
    expect(t2.rotation()).toBeCloseTo(0, 6);   // -90 度 (下向き) の縦書きは、まっすぐ立てた縦書き
    expect(t2.fitW).toBeCloseTo(3 * 35 * 0.25 + 2 * 17 * 0.25, 6);
    expect(m.elems[8].text).toBe('ATTR=1');
  });
  test('図郭の枠を描く。描くものが無ければ断る', () => {
    expect(ents.some(e => e.properties().handle === '-1' && e instanceof CadPolyline)).toBe(true);
    expect(() => DmReader.parse(buf(enc('G00,01,\r\n')), 'x.dm')).toThrow();
    expect(() => DmReader.parse(buf(FILE(M_LINES)), 'x.dm')).not.toThrow();   // 図郭だけ (枠を描く)
  });
  test('座標系: インデックスの座標系を先に使う。測地成果 0 は旧日本測地系', () => {
    const idx = rec([0, 'I '], [2, ' 6'], [4, 'TEST'], [34, '  1'], [37, ' 0'], [39, '   0']);
    const old = M_LINES.map((l, k) => (k === 3 ? rec([0, '0303020711'], [70, '000']) : l));
    const r = DmReader.read(FILE([idx, ...old, ...DATA]));
    expect(r.meta.zone).toBe(6);
    expect(r.meta.geodetic).toBe(0);
    expect(r.meta.index!.planner).toBe('TEST');
  });
  test('図郭番号から系: 区画と座標が合うときだけ', () => {
    // 【変更 0.9741】決め方は dm.rs に移したので、インデックスの無いファイルを読んだ系で見る
    const zone = (id: string, ll: [number, number], ur: [number, number]) => DmReader.read(FILE([
      rec([0, 'M '], [2, id.padEnd(8, ' ')], [30, ' 2500']),
      rec([0, I(ll[0], 7)], [7, I(ll[1], 7)], [14, I(ur[0], 7)], [21, I(ur[1], 7)], [44, '  1'])])).meta.zone;
    expect(zone('09LD123', [-40000, -20000], [-38500, -18000])).toBe(9);
    expect(zone('09AA123', [-40000, -20000], [-38500, -18000])).toBeNull();
    expect(zone('Samp1000', [0, 0], [600, 800])).toBeNull();
    expect(zone('20LD123', [-40000, -20000], [-38500, -18000])).toBeNull();
  });
  test('分類コードの名前', () => {
    expect(dmCodeName(3001)).toBe('普通建物');
    expect(dmCodeName(7101)).toBe('等高線（計曲線）');
    expect(dmCodeName(9999)).toBe('');
  });
});

describe('DmView (属性の欄・押して選ぶ)', () => {
  const doc = DmReader.parse(buf(SAMPLE), 'a.dm');
  const m = doc._dm!;
  test('属性の欄: 図郭・座標系・測地系・分類コードの数。値はエスケープ', () => {
    const h = DmView.summary(m);
    expect(h).toContain('図郭 09LD123');
    expect(h).toContain('平面直角座標系 第 9 系');
    expect(h).toContain('世界測地系で作成');
    expect(h).toContain('3001');
    expect(h).toContain('普通建物');
    expect(h).toContain('作成 2003 年 3 月 (0303)');
    const bad = DmReader.parse(buf(FILE([rec([0, 'M '], [2, '<b>x</b>'], [30, ' 2500']), ...M_LINES.slice(1), ...DATA])), 'b.dm')._dm!;
    const hb = DmView.summary(bad);
    expect(hb).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(hb).not.toContain('<b>x</b>');
  });
  test('線の近くは線、面の中は面、外は無し。隠したレイヤーは選ばない', () => {
    const byElem = new Map<number, any[]>();
    for (const e of doc.entities()) { const k = Number(e.properties().handle); if (k >= 0) byElem.set(k, (byElem.get(k) || []).concat([e])); }
    const st: any = { meta: m, byElem, sel: -1 };
    const ox = LLY + 0.2, oy = LLX + 0.1;
    expect(DmView.pick(st, ox + 15, oy + 15, 0.5)).toBe(0);           // 建物の中
    expect(DmView.pick(st, ox + 0.1, oy + 3, 0.5)).toBe(1);           // 線の近く
    expect(DmView.pick(st, ox + 51, oy + 50, 0.5)).toBe(2);           // 円の周
    expect(DmView.pick(st, ox + 500, oy + 500, 0.5)).toBe(-1);
    expect(DmView.pick(st, ox + 15, oy + 15, 0.5, l => l !== '3001 普通建物')).toBe(-1);
  });
  test('要素の行: 分類コード・種類・属性数値・取得年月', () => {
    const rows = Object.fromEntries(DmView.elemRows(m, m.elems[4]));
    expect(rows['分類コード']).toBe('7312 図化標高点');
    expect(rows['種類']).toContain('点 (E5)');
    expect(rows['属性数値']).toContain('12.5 m');
    expect(rows['取得年月']).toBe('2011 年 3 月 (1103)');
    expect(dmYm('0000')).toBe('');
  });
});

describe('つなぎ・地図に重ねる候補', () => {
  test('dm は CAD の図', () => {
    expect(FileTypeConfig.cad.exts).toEqual(expect.arrayContaining(['dm']));
    expect(Icons.kindOf('a.DM')).toBe('cad');
  });
  test('DM は地図を開ける。中身が DM でないものは開けない。同じフォルダの DM が候補に入る', async () => {
    const files: Record<string, Uint8Array> = { 'r/A/a.dm': SAMPLE, 'r/A/b.dm': enc('not dm'), 'r/A/c.dm': SAMPLE, 'r/A/p.shp': enc('x'), 'r/B/d.dm': SAMPLE };
    AppState.files = Object.keys(files).map(id => ({ id, name: id.split('/').pop(), type: 'cad', file: new Blob([files[id] as BlobPart]) } as any));
    AppState.fileNameAll.clear();
    AppState.files.forEach((f, i) => { const k = f.name.toLowerCase(); AppState.fileNameAll.set(k, (AppState.fileNameAll.get(k) || []).concat([i])); });
    expect(await GeoOverlay.subjectOf(AppState.files[0])).toBe(AppState.files[0]);
    expect(await GeoOverlay.subjectOf(AppState.files[1])).toBeNull();
    const items = await GeoOverlay.collect(AppState.files[2]);
    expect(items.map(i => [i.rec.name, i.kind])).toEqual([['c.dm', 'dm'], ['a.dm', 'dm'], ['p.shp', 'shp']]);
    expect(items.every(i => i.on)).toBe(true);
  });
});
