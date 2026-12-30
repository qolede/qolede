// @vitest-environment happy-dom
// 0.966: 0.965 のコード全体のレビュー (5 回目) で直したところの試験。直す前のコードでは落ちる。
// 写真台帳の準備の途中で設定を変えたとき・表紙の欄を空にしたときは、画面の煙試験 (tests/regress/photo-album-smoke.mjs) で確かめる。
import { describe, expect, test } from 'vitest';
import { ALBUM_PAGE, albumFrame } from '../../src/common/delivery/photo-album';
import { specCheck } from '../../src/common/delivery/spec-check';
import { SimaReader } from '../../src/cad-engine/index';
import { SimaView } from '../../src/app/formats/geo/sima-view';
import { GridRead } from '../../src/app/formats/geo/grid-read';
import { gridShade } from '../../src/app/formats/geo/grid-view';

describe('写真台帳', () => {
  test('A-3 見出しが 2 行でも、3 枚の枠と見出しが本文の高さ (画面の .pa-page と同じ 296.4 mm から上下の余白を引いた 270.4 mm) に収まる', () => {
    expect(ALBUM_PAGE.H - ALBUM_PAGE.TOP - ALBUM_PAGE.BOTTOM - 0.6).toBeCloseTo(ALBUM_PAGE.BODY_H, 6);
    for (const heads of [0, 1, 2, 3]) {
      const f = albumFrame(3, heads);
      expect(f.h * 3 + ALBUM_PAGE.GAP * 2 + ALBUM_PAGE.HEAD * heads).toBeLessThanOrEqual(270.4 + 1e-9);
    }
  });
});

describe('グリッドの陰影', () => {
  // 5×5 の格子で、真ん中のコマの明るさ (r+g+b)
  const mk = (f: (u: number, v: number) => number) => {
    let t = 'ncols 5\nnrows 5\nxllcorner 0\nyllcorner 0\ncellsize 1\n';
    for (let v = 0; v < 5; v++) { const r: number[] = []; for (let u = 0; u < 5; u++) r.push(f(u, v)); t += r.join(' ') + '\n'; }
    return GridRead.parse(t, 'asc');
  };
  const lum = (g: any) => { const im = gridShade(g, { lo: -100, hi: 100, shade: true, contour: 0, stride: 1 }); const p = (2 * 5 + 2) * 4; return im.rgba[p] + im.rgba[p + 1] + im.rgba[p + 2]; };
  test('G-1 光は北西から。北西を向いた面が明るく、南東を向いた面が暗い (南北が逆になっていない)', () => {
    // ASCII グリッドの 1 行目 (v = 0) は北
    const facesNorth = lum(mk((u, v) => v)), facesSouth = lum(mk((u, v) => 4 - v));
    const facesWest = lum(mk(u => u)), facesEast = lum(mk(u => 4 - u));
    const flat = lum(mk(() => 0));
    expect(facesNorth).toBeGreaterThan(flat);
    expect(facesSouth).toBeLessThan(flat);
    expect(facesWest).toBeGreaterThan(flat);
    expect(facesEast).toBeLessThan(flat);
    expect(facesNorth).toBe(facesWest);
  });
});

describe('点の多いファイル', () => {
  test('S-1 SIMA の点が 16 万あっても、属性の欄 (標高の範囲) を作れる', () => {
    const L = ['G00,01,TEST,', 'A00,'];
    for (let i = 1; i <= 160000; i++) L.push('A01,' + i + ',P' + i + ',' + (i % 400) + '.000,' + Math.floor(i / 400) + '.000,' + (10 + i % 7) + '.000,');
    L.push('A99,');
    const m = SimaReader.read(L.join('\n'));
    expect(m.points.length).toBe(160000);
    const h = SimaView.summary(m);
    expect(h).toContain('10.000 〜 16.000');
  }, 60000);
  test('S-2 簡易整合確認で、写真のシリアル番号が 16 万あっても止まらない', () => {
    const recs: string[] = [];
    for (let n = 1; n <= 160000; n++) recs.push('<写真情報><シリアル番号>' + (n === 5 ? 1 : n) + '</シリアル番号></写真情報>');
    const x = (path: string, body: string) => ({ path, encoding: 'Shift_JIS', text: '<?xml version="1.0" encoding="Shift_JIS"?>\n' + body });
    const r = specCheck({
      files: ['K/INDEX_C.XML', 'K/PHOTO/PHOTO.XML'], dtds: new Map(), knownFolders: new Set(['PHOTO', 'PIC']),
      xmls: [x('K/INDEX_C.XML', '<constdata><基礎情報><写真フォルダ名>PHOTO</写真フォルダ名></基礎情報></constdata>'), x('K/PHOTO/PHOTO.XML', '<photodata>' + recs.join('') + '</photodata>')]
    });
    expect(r.findings.some(f => f.msg.includes('シリアル番号が重なっています') && f.msg.includes('(1)'))).toBe(true);
    expect(r.findings.some(f => f.msg.includes('シリアル番号に抜けがあります') && f.msg.includes('(5)'))).toBe(true);
  }, 60000);
});
