// 【追加 0.516】上限の台帳 (src/common/limits.ts) の試験。値が動いていないこと、確保の前に弾くヘルパー、src に上限のリテラルが残っていないこと。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import * as L from '../../src/common/limits';

const MB = 1024 * 1024;

describe('台帳の値', () => {
  test('主な上限は台帳に移す前の値のまま', () => {
    expect(L.OFFICE_FILE_BYTES).toBe(300 * MB);
    expect(L.OFFICE_PART_BYTES).toBe(256 * MB);
    expect(L.OFFICE_MEDIA_TOTAL_BYTES).toBe(1024 * MB);   // 【変更 0.2871】512 → 1024 MB
    expect(L.JTDC_EXPANDED_BYTES).toBe(256 * MB);
    expect(L.ZIP_UNKNOWN_SIZE_BYTES).toBe(512 * MB);
    expect(L.ZIP_EXPAND_BYTES).toBe(1024 * MB);
    expect(L.ZIP_FIRST_ALLOC_BYTES).toBe(64 * MB);
    expect(L.MD_WASM_KEEP_BYTES).toBe(64 * MB);   // 【追加 0.10001】
    expect(L.ODT_SPAN).toBe(1024);   // 【追加 0.784】
    expect(L.IFC_GLASS_SORT_PIECES).toBe(4096);   // 【追加 0.787】
    expect(L.IFC_DETAIL_SECTIONS).toBe(2000);   // 【追加 0.875】
    expect(L.IFC_DETAIL_ROWS).toBe(50000);
    expect(L.ZIP_PATH_DEPTH).toBe(128);   // 【追加 0.704】
    expect(L.CAD_FILE_BYTES).toBe(50 * MB);
    expect(L.SAF_FILE_BYTES).toBe(50 * MB);   // 【追加 0.705】
    expect(L.TIFF_FILE_BYTES).toBe(100 * MB);
    expect(L.TIFF_DECODE_BYTES).toBe(500 * MB);
    expect(L.TIFF_MEMORY_BYTES_PER_GB).toBe(268435456);
    expect(L.TIFF_PIXELS).toBe(120000000);
    expect(L.SVGZ_EXPANDED_BYTES).toBe(200 * MB);
    expect(L.JPX_PIXELS).toBe(120000000);
    expect(L.JPX_VIEW_PIXELS).toBe(60000000);
    expect(L.JXL_JXR_FILE_BYTES).toBe(256 * MB);   // 【追加 0.736】【変更 0.2871】100 → 256 MB
    expect(L.JXL_PIXELS).toBe(60000000);
    expect(L.JXR_PIXELS).toBe(120000000);
    expect(L.JXR_DECODE_BYTES).toBe(500 * MB);
    expect(L.JXL_JXR_THUMB_PIXELS).toBe(30000000);
    expect(L.PHOTO_AUTH_BYTES).toBe(200 * MB);
    expect(L.TEXT_FILE_BYTES).toBe(256 * MB);   // 【変更 0.2871】50 → 256 MB
    expect(L.SHEET_ROWS).toBe(1048576);
    expect(L.SHEET_COLS).toBe(16384);
    expect(L.POINT_CLOUD_POINTS).toBe(5000000);
    expect(L.LAZ_FILE_BYTES).toBe(1500000000);
    expect(L.LAS_BLOCK_BYTES).toBe(1000000000);
    expect(L.PCD_UNPACKED_BYTES).toBe(1000000000);
    expect(L.PCD_COMPRESSED_BYTES).toBe(1000000000);
    expect(L.PCD_LZF_RATIO).toBe(88);
    expect(L.COPC_HIERARCHY_PAGES).toBe(100000);
    expect(L.LAS_COLOR_PROBE_POINTS).toBe(20000);
    expect(L.E57_XML_BYTES).toBe(64 * MB);
    expect(L.E57_IMAGE_BYTES).toBe(256 * MB);   // 【追加 0.1426】
    expect(L.LZH_L3_HEADER_BYTES).toBe(1 * MB);   // 【追加 0.1427】
    expect(L.POINT_MAP_POINTS).toBe(300000);
    expect(L.POINT_MAP_GRID_CELL).toBe(1000);   // 【追加 0.814】
    expect(L.POINT_MAP_GRID_MAX).toBe(257);
  });
});

describe('確保の前に弾くヘルパー', () => {
  test('checkedMul は上限ちょうどまで通し、超えたら投げる', () => {
    expect(L.checkedMul(10, 10, 100)).toBe(100);
    expect(() => L.checkedMul(10, 11, 100)).toThrow(RangeError);
  });
  test('checkedMul は桁あふれの大きさも、数でないものも弾く', () => {
    expect(() => L.checkedMul(0xFFFFFFFF, 0xFFFFFFFF, 2 ** 31)).toThrow(RangeError);
    expect(() => L.checkedMul(Infinity, 2, 100)).toThrow(RangeError);
    expect(() => L.checkedMul(NaN, 2, 100)).toThrow(RangeError);
  });
  test('checkedAlloc は確保した配列を返し、範囲の外は確保しない', () => {
    expect(L.checkedAlloc(16, 16)).toHaveLength(16);
    expect(L.checkedAlloc(0, 16)).toHaveLength(0);
    for (const n of [17, -1, 1.5, NaN, Infinity]) expect(() => L.checkedAlloc(n, 16)).toThrow(RangeError);
  });
});

// src に上限らしいリテラルが残っていないかを見る。残すものは下の表に理由と一緒に書く (上限でないもの・別の理由で動かさないもの)。
// [ファイル (src からの位置), 行に含まれる文字 (省略でそのファイルの全部), 理由]
// 【変更 0.9891】office-core/jtd.ts の「Math.abs(n) < 1e6」(座標の値の確かめ) は rust/kernels/src/jtd_pic.rs に移ったので消した
// 【変更 0.9861】office-core/jtdx.ts の 2 つ (文字枠の文字の大きさの範囲・開始ページの値の確かめ) は rust/kernels/src/jtdx.rs に移ったので消した
const ALLOW: [string, string | null, string][] = [
  ['cad-engine/dwg-hatch.ts', 'Math.abs(v) <= 1e8', '接線らしい実数の範囲 (形式の見分け)'],
  ['app/formats/points/point-read.ts', '64 * 1024 + 375', 'LAS の先頭だけ読む長さ'],
  ['app/formats/points/point-read.ts', '? off * 1e6 : 1e9', 'LAS 1.5 の GPS 時刻の基準 (Adjusted Standard GPS Time は 10^9 秒、Offset GPS Time は 10^6 × Time Offset 秒。形式の決まり、0.1191)'],
  ['common/reader-context.ts', '(4 * 1024 * 1024)', '少しずつ読む 1 回の長さ'],
  ['app/formats/points/point-read.ts', 'e57Read(file, pos, 4 * 1024 * 1024)', 'E57 を少しずつ読む 1 回の長さ'],
  ['app/formats/points/point-read.ts', 'val < 32767', 'GeoTIFF の EPSG の番号の範囲 (形式の決まり)'],
  ['app/formats/points/point-read.ts', '16 * 1024 * 1024', 'LAZ を少しずつ写す 1 回の長さ'],
  ['app/formats/cad/cad-renderer.ts', '7: 1e6', '単位の換算の表'],
  ['app/formats/media/ffmpeg-remux.ts', 'performance.now() * 1e6', 'WASI の時計 (ナノ秒) にするミリ秒からの換算 (0.11001)'],
  ['app/formats/media/mp4-writer.ts', '3_000_000 * Math.pow', 'ビットレートの式の基 (1080p で 3 Mbps、mediabunny と同じ。0.11002)'],
  ['app/formats/media/mp4-writer.ts', 'Math.round(ts * 1e6)', '秒からマイクロ秒への換算 (0.11002)'],
  ['app/formats/media/mp4-writer.ts', 'this.outN / 48000) * 1e6', '秒からマイクロ秒への換算 (0.11002)'],
  ['app/formats/media/mpeg2.ts', 'Math.round(ac3Time * 1e6)', '秒からマイクロ秒への換算 (0.11002)'],
  ['app/formats/media/mpeg2.ts', 'Math.round(aacTime * 1e6)', '秒からマイクロ秒への換算 (0.11002)'],
  ['common/num-text.ts', 'const P10 = [1e0', '10 のべき (double で正確な 10^22 まで) の表。上限ではない'],   // 【追加 0.986】
  ['app/shell/thumbnails.ts', 'HEAD: 24 * 1024', '先頭だけ読む長さ'],
  ['app/formats/text/text-view.ts', 't.length >= 65536', '先頭だけ読んだかの目印'],
  ['app/formats/text/text-view.ts', 'head: () => 16384', '点の並びかを見る先頭の長さ (形式の見分けの表。0.851)'],
  ['app/formats/text/text-view.ts', 'text.length <= 256 * 1024', '一度に入れるか分けて入れるかの境目'],
  ['app/shell/file-info.ts', '512 * 1024', '先頭だけ読む長さ'],
  ['app/formats/landxml/landxml-draw.ts', 'K_MAX = 1e7', '拡大率の範囲'],
  ['app/formats/landxml/landxml-draw.ts', '8 * 1024 * 1024', '流し読みで画面に順番を返す間隔'],
  // 【変更 0.1107】plane-coords.ts の EPSG の番号 (30161 など) は表 (EPSG_ZONES) にして、比べる形の数が無くなった
  ['cad-engine/dcz-thumb.ts', 'w <= 20000', '用紙の幅・高さ (mm) の値の確かめ (形式の決まりではない。0.1781)'],
  ['office-core/numfmt.ts', 'ms >= 86400000', '1 日のミリ秒'],
  ['cad-engine/dwg-helpers.ts', 'd < 1e7', 'ヘッダーの日時 (ユリウス日) の確かめ'],
  // 【変更 0.9731】dwg-r12.ts の「d < 1e7」(R12 の頭の日時の確かめ) は rust/kernels/src/dwg_r12.rs に移った
  ['app/formats/cad/dwg-info.ts', 'jd < 3e6', 'ユリウス日の範囲 (日付が書かれているか)'],
  ['cad-engine/dwg-info.ts', 'edit < 1e6', '編集時間 (日) の範囲'],
  ['cad-engine/dwg-info.ts', 'cre < 3e6', 'ユリウス日の範囲 (日付が書かれているか)'],
  ['cad-engine/dwg-info.ts', 'upd < 3e6', 'ユリウス日の範囲 (日付が書かれているか)'],
  ['tiff/check-memory.ts', 'pixels / 1e8', '文言の単位 (億画素。0.688 で百万画素から)'],
  ['app/shell/preview-strategies.ts', '(px / 1e8)', '文言の単位 (億画素。0.688)'],
  ['app/shell/preview-strategies.ts', '(limit / 1e8)', '文言の単位 (億画素。0.688)'],
  ['app/formats/image/jpx.ts', 'JPX_PIXELS / 1e8', '文言の単位 (億画素。0.688 で百万画素から)'],
  // 【削除 0.9791】mesh/common.ts の const q = 1e6 / size (頂点を重ねる格子の細かさ) は featureEdges ごと rust/kernels の mesh.rs に移した
  ['app/formats/cad/cad-renderer.ts', 'total / pitch > 20000', 'ランダム線を波にする点の数の目安 (超えたら直線のまま描く。読み込みの上限ではない。0.1233)'],
  ['common/photo-check.ts', 'PIXELS_LOW = 950_000', '写真管理基準の画素数の目安 (100万〜300万画素程度。読み込みの上限ではない。0.1062)'],
  ['cad-engine/annot.ts', 'Math.abs(a0) < 1e9', '円弧に沿う文字の角度の確かめ (壊れた値で繰り返しが終わらないのを防ぐ。読み込みの上限ではない。0.10051)'],
  ['cad-engine/thumb-compare.ts', 'max = 400000', '開発用の縮小画像との見比べで線分にする数の目安と、無限の線を描く長さの既定 (読み込みの上限ではない。0.4402)'],
];

// 上限らしい形: N * 1024、268435456、比較の相手の 5 桁以上の数、1e6 以上の指数の書き方、3 桁区切りの数
// 【変更 0.849】N * MB と mb(N) も見る (台帳の外に MB の定数を作って書いたもの。N2)
const SUSPECT = /\b\d+\s*\*\s*MB\b|\bmb\(\d+\)|\b\d+\s*\*\s*1024\b|\b268435456\b|[<>]=?\s*\d{5,}\b|\b\d+(\.\d+)?e[6-9]\b|\b\d{1,3}(_\d{3})+\b/;

function codeLines(file: string): string[] {
  return fs.readFileSync(file, 'utf8').split('\n')
    .map(l => /^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l.replace(/\s\/\/ .*$/, ''));
}
function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') sources(p, out); }
    else if (/\.(ts|js|mjs)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);   // 【変更 0.849】.js・.mjs も見る (N2)
  }
  return out;
}

describe('src に上限のリテラルを残さない', () => {
  const src = path.resolve('src');
  test('台帳の外にある上限らしいリテラルは、許可の表にあるものだけ', () => {
    const used = new Set<number>();
    const left: string[] = [];
    for (const f of sources(src)) {
      const rel = path.relative(src, f).split(path.sep).join('/');
      if (rel === 'common/limits.ts') continue;
      codeLines(f).forEach((l, i) => {
        if (!SUSPECT.test(l)) return;
        const k = ALLOW.findIndex(([af, s]) => af === rel && (s === null || l.includes(s)));
        if (k >= 0) used.add(k); else left.push(rel + ':' + (i + 1) + ': ' + l.trim().slice(0, 120));
      });
    }
    expect(left).toEqual([]);
    expect(ALLOW.filter((_, k) => !used.has(k)).map(a => a[0] + ' ' + a[1])).toEqual([]);   // もう要らない許可は消す
  });
});

// 【追加 0.849】台帳の上限は mb(N) で書く。「N * MB」で書くと、使わない上限が名前の無い式として HTML に残る (F1。0.817)
describe('台帳の書き方 (N2)', () => {
  test('src/common/limits.ts に「N * MB」の形が無い', () => {
    const left = codeLines(path.resolve('src/common/limits.ts')).map((l, i) => /\b\d+\s*\*\s*MB\b/.test(l) ? (i + 1) + ': ' + l.trim() : '').filter(Boolean);
    expect(left).toEqual([]);
  });
});