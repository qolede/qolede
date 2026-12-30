// 【追加 0.11253】0.11252 までの thumb-extra.ts の凍結 (wavPeaks・adpcmPeaks が見出しの読みと列ごとの高低を TypeScript で拾っていた版)。
// rust/kernels/src/media/wav_peak.rs の wav_info・wav_peak・wav_peak_i16 と wasm-kernels-11253 が比べる。
// =================================================================================================
// 【追加 0.2241】一覧の縮小画像を作っていなかった形式の縮小画像 (作者の求め「サムネイルを作って表示していないファイル形式において、
// 可能な限りサムネイルを作って表示」)。洗い出しと採否は docs/changes/2241.md。
//   ・3D の形 (STEP・IGES・BREP・glTF・GLB・OBJ・STL・FBX・3DS): Worker で読み、Worker の中で右手前の上から見た絵に描いて画素だけ受け取る
//     (formats/step/step-read の readGeomThumb・common/geom-thumb)。
//   ・点群 (LAS・LAZ・PLY・PCD・PTX・E57・XYZ・PTS): 真上から見た点 (色があれば色、無ければ高さの色)。LAS は全体を読まずに散らばった所から拾う。
//   ・音声 (WAV・MP3・M4A・AAC・FLAC・OGG・OPUS・WEBA): 波形と長さ。WAV は全体を読まずに散らばった所から、ほかはブラウザーが展開する。
//   ・書庫 (ZIP・LZH・7z・tar・gz): 中のファイルの名前の一覧。【変更 0.5621】LZH・7z は大きさを問わない (頭・目次だけ読む)
//   ・dBASE の表 (.dbf): 先頭の行の表 (CSV と同じ描き方)。
//   ・地図の図形 (GeoJSON・TopoJSON・KML・KMZ・GML): 経度・緯度の図形 (面・線・点)。
//   ・グリッドデータ (ESRI ASCII の .asc・JPGIS の格子の .xml/.gml): 段彩と陰影。
// 重いもの (3D の形・点群の LAS 以外・音声の WAV 以外) は、図面・文書の縮小画像の列を待たせないよう、別の列 (thumbnails の ThumbSideLane) で 1 つずつ作る。
// どれも作れなければ false を返し、呼んだ側が今までどおりの縮小画像 (文字) か絵の印にする。
// =================================================================================================
import { AUDIO_THUMB_BYTES, AUDIO_THUMB_RATE, AUDIO_THUMB_WAV_BLOCKS, AUDIO_THUMB_WAV_WHOLE_BYTES, ARCHIVE_THUMB_BYTES, GEO_THUMB_BYTES, GEOM_THUMB_MESH_BYTES, GEOM_THUMB_MS, GEOM_THUMB_STEP_BYTES, GML_SNIFF_BYTES, GRID_THUMB_BYTES,
  POINT_THUMB_BYTES, POINT_THUMB_LAS_BLOCKS, POINT_THUMB_LAZ_BYTES, POINT_THUMB_POINTS } from '../../../src/common/limits';
import type { ThumbPixels } from '../../../src/common/geom-thumb';
import { renderPointsThumb } from '../../../src/common/geom-thumb';
import { must } from '../../../src/app/base/prelude';
import { fileOf } from '../../../src/app/base/file-rec';
import type { FileRec } from '../../../src/app/base/file-rec';
import { detectEncodingAndReadText } from '../../../src/app/delivery/file-kinds';
import { STEP_EXTS, isMeshFormat, readGeomThumb } from '../../../src/app/formats/step/step-read';
import { meshExtras } from '../../../src/app/formats/step/mesh-side';
import { PointRead, sampleLas } from '../../../src/app/formats/points/point-read';
import { ZipReader } from '../../../src/common/archive/zip';
import { archiveKind, listArchive, lzhHeads, sevenzHeads } from '../../../src/common/archive/archive';   // 【変更 0.5621】lzhHeads・sevenzHeads
import { ShpView } from '../../../src/app/formats/geo/shapefile-view';
import { GeoMap } from '../../../src/app/formats/geo/geo-map';
import { GridRead } from '../../../src/app/formats/geo/grid-read';
import { LoopPath, type PathSink } from '../../../src/common/loop-path';   // 【追加 0.4441】
import { cellMeters, gridShade, parseGridBytes } from '../../../src/app/formats/geo/grid-view';
import { fileExt } from '../../../src/common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { adpcmBlock, isAdpcmHead, readWavHead } from '../../../src/app/formats/media/wav-adpcm';   // 【追加 0.3111】
import type { WavHead } from '../../../src/app/formats/media/wav-adpcm';

/** 一覧の縮小画像の canvas (thumbnails の ThumbCanvas と同じ形。回り込みの import を作らないよう、ここにも書く) */
type ThumbCanvas = HTMLCanvasElement & { __renderedPx?: number };
/** 文字の縮小画像の描き手 (thumbnails の TextThumb を渡してもらう。回り込みの import を作らないため) */
export interface TextPainter {
  HEAD: number; SANS: string;
  drawTable(ctx: CanvasRenderingContext2D, text: string, cut: boolean, delim: string, UW: number, UH: number): void;
}
let TextThumb: TextPainter;

export type ExtraKind = 'geom' | 'points' | 'audio' | 'archive' | 'dbf' | 'geo' | 'grid';

/** 画素を canvas に入れる (canvas の大きさも合わせる) */
function putPixels(canvas: ThumbCanvas, px: ThumbPixels) {
  canvas.width = px.w;
  canvas.height = px.h;
  must(canvas.getContext('2d'), '描画の canvas').putImageData(new ImageData(px.rgba as unknown as Uint8ClampedArray<ArrayBuffer>, px.w, px.h), 0, 0);
}
/** 白い紙 (w × h) を用意して ctx を返す (【変更 0.2261】square と paper が分け合う) */
function blank(canvas: ThumbCanvas, w: number, h: number): CanvasRenderingContext2D {
  canvas.width = w;
  canvas.height = h;
  const ctx = must(canvas.getContext('2d'), '描画の canvas');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  return ctx;
}
/** 白い紙 (size × size) を用意して ctx を返す */
function square(canvas: ThumbCanvas, size: number): CanvasRenderingContext2D {
  return blank(canvas, size, size);
}
/** 文字の縮小画像と同じ紙 (横長 320 × 240 の単位) に描く。zoom で字を大きく (単位を小さく) する */
function paper(canvas: ThumbCanvas, size: number, zoom: number, draw: (ctx: CanvasRenderingContext2D, UW: number, UH: number) => void) {
  const UW = 320 / zoom, UH = 240 / zoom;
  const k = size / Math.max(UW, UH);
  const ctx = blank(canvas, Math.max(1, Math.round(UW * k)), Math.max(1, Math.round(UH * k)));
  ctx.setTransform(k, 0, 0, k, 0, 0);
  draw(ctx, UW, UH);
}

/**
 * 【追加 0.2261】.xml・.gml が GML かもしれないか (頭 GML_SNIFF_BYTES だけを読む)。頭に GML の印 (GeoMap.looksGml) が無ければ false。
 * 頭のバイト数は、文字の先頭 65536 字 (geo が全体を読んでから見る範囲。UTF-8 でも 1 字 4 バイトまで) を必ず含む大きさ。
 * Shift_JIS・EUC-JP も ASCII の所 (タグ・名前空間) はそのままなので UTF-8 として見てよい。UTF-16 (BOM か NUL のあるもの) は分からないので true
 */
export async function mayBeGml(file: Blob): Promise<boolean> {
  const u8 = new Uint8Array(await file.slice(0, GML_SNIFF_BYTES).arrayBuffer());
  if ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF) || u8.subarray(0, 512).includes(0)) return true;
  return GeoMap.looksGml(new TextDecoder().decode(u8));
}

export const ThumbExtra = {
  /** この縮小画像の受け持ちか (拡張子と種類で。中身は見ない) */
  kindOf(fd: FileRec): ExtraKind | null {
    const ext = fileExt(fd.name);
    if (fd.type === 'points') return 'points';
    if (fd.type === 'audio') return 'audio';
    if (fd.type === 'archive') return 'archive';
    if (fd.type !== 'text') return null;
    if (Object.hasOwn(STEP_EXTS, ext)) return 'geom';
    if (ext === 'dbf') return 'dbf';
    if (/^(geojson|topojson|kml|kmz|json)$/.test(ext)) return 'geo';
    if (ext === 'asc' || ext === 'xml' || ext === 'gml') return 'grid';   // xml・gml は JPGIS の格子か GML の図形かを中身で (どちらでもなければ文字の縮小画像)
    return null;
  },
  /** 別の列で作るもの (読み取りが重い・待ちが長い) */
  heavy(fd: FileRec): boolean {
    const k = ThumbExtra.kindOf(fd);
    if (k === 'geom') return true;
    if (k === 'points') return fileExt(fd.name) !== 'las';
    if (k === 'audio') return !/^wave?$/.test(fileExt(fd.name));
    return false;
  },
  /** 縮小画像を描く (text は文字・表の描き手)。描けたら true (canvas.__renderedPx も付ける)。受け持ちでない・描けなければ false (投げない) */
  async render(fd: FileRec, canvas: ThumbCanvas, px: number, stale: () => boolean, text: TextPainter): Promise<boolean> {
    TextThumb = text;
    const kind = ThumbExtra.kindOf(fd);
    if (!kind || !fd.file) return false;
    const size = px || 150;
    const until = performance.now() + GEOM_THUMB_MS;
    const alive = () => !stale() && performance.now() < until;
    try {
      let ok = false;
      if (kind === 'geom') ok = await ThumbExtra.geom(fd, canvas, size, alive);
      else if (kind === 'points') ok = await ThumbExtra.points(fileOf(fd), canvas, size, alive);
      else if (kind === 'audio') ok = await ThumbExtra.audio(fileOf(fd), canvas, size, alive);
      else if (kind === 'archive') ok = await ThumbExtra.archive(fileOf(fd), canvas, size, stale);
      else if (kind === 'dbf') ok = await ThumbExtra.dbf(fd, canvas, size, stale);
      else if (kind === 'geo') ok = await ThumbExtra.geo(fileOf(fd), canvas, size, stale);
      else if (kind === 'grid') ok = await ThumbExtra.grid(fileOf(fd), canvas, size, stale);
      if (ok && !stale()) { canvas.__renderedPx = size; return true; }
    } catch (e) {
      console.warn('縮小画像:', fd.name, e);
    }
    return false;
  },

  // ---- 3D の形 ----
  async geom(fd: FileRec, canvas: ThumbCanvas, size: number, alive: () => boolean): Promise<boolean> {
    const file = fileOf(fd), format = STEP_EXTS[fileExt(fd.name)];
    if (file.size > (isMeshFormat(format) ? GEOM_THUMB_MESH_BYTES : GEOM_THUMB_STEP_BYTES)) return false;
    const extras = isMeshFormat(format) ? await meshExtras(fd, format) : null;   // OBJ の .mtl の色・glTF の別のファイルの .bin
    if (!alive()) return false;
    const px = await readGeomThumb(file, format, size, alive, extras);
    if (!px || !alive()) return false;
    putPixels(canvas, px);
    return true;
  },

  // ---- 点群 ----
  async points(file: File, canvas: ThumbCanvas, size: number, alive: () => boolean): Promise<boolean> {
    const ext = fileExt(file.name);
    let ps;
    if (ext === 'las') ps = await sampleLas(file, POINT_THUMB_POINTS, POINT_THUMB_LAS_BLOCKS);
    else {
      if (file.size > (ext === 'laz' ? POINT_THUMB_LAZ_BYTES : POINT_THUMB_BYTES)) return false;
      ps = await PointRead.read(file, { cap: POINT_THUMB_POINTS, alive });
    }
    if (!ps || !alive()) return false;
    const px = renderPointsThumb(ps.pos, ps.n, ps.col, size);
    if (!px) return false;
    putPixels(canvas, px);
    return true;
  },

  // ---- 音声 ----
  async audio(file: File, canvas: ThumbCanvas, size: number, alive: () => boolean): Promise<boolean> {
    // 波形は AUDIO_THUMB_WAV_BLOCKS 列で一度だけ求めて File ごとに覚え、描くときに列の数を合わせる (一覧の大きさが変わって描き直すたびに、
    // MP3 などを展開し直さないため)
    const cols = AUDIO_THUMB_WAV_BLOCKS;
    let w = waves.get(file) || (/^wave?$/.test(fileExt(file.name)) ? await wavPeaks(file, cols) : null);
    if (!w) {
      if (file.size > AUDIO_THUMB_BYTES || typeof OfflineAudioContext === 'undefined') return false;
      const buf = await file.arrayBuffer();
      if (!alive()) return false;
      // 【変更 0.2261】展開の速さ (サンプリング周波数) を AUDIO_THUMB_RATE に。展開した音はこの速さに直して全部をメモリーに置くので、
      //   0.2241 の 44.1 kHz では 24 MB の MP3 (64 kbps・50 分) が約 1 GB になり、展開に 19 秒かかった (8 kHz で 183 MB・11 秒)。波形の形はほぼ同じ
      const ac = new OfflineAudioContext(1, 1, AUDIO_THUMB_RATE);
      const ab = await ac.decodeAudioData(buf);
      if (!alive()) return false;
      const ch = ab.getChannelData(0), lo = new Float32Array(cols), hi = new Float32Array(cols);
      for (let c = 0; c < cols; c++) {
        const a = Math.floor(c * ch.length / cols), b = Math.max(a + 1, Math.floor((c + 1) * ch.length / cols));
        let mn = 0, mx = 0;
        for (let i = a; i < b && i < ch.length; i += 1 + ((b - a) >> 12)) { const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        lo[c] = mn; hi[c] = mx;
      }
      w = { lo, hi, seconds: ab.duration };
    }
    waves.set(file, w);
    if (!alive()) return false;
    drawWave(square(canvas, size), size, w);
    return true;
  },

  // ---- 書庫 ----
  async archive(file: File, canvas: ThumbCanvas, size: number, stale: () => boolean): Promise<boolean> {
    const kind = archiveKind(file.name);
    if (!kind) return false;
    let names: { name: string; dir: boolean }[];
    if (kind === 'zip') names = [...await ZipReader.listEntriesOfBlob(file)].map(e => ({ name: e.name, dir: e.name.endsWith('/') }));
    // 【変更 0.5621】LZH は頭だけを順に読み、7z は末尾の目次だけを読むので、大きさを問わない (作者の依頼 2026-12-17)。
    // 0.5620 までは丸ごと読んで目次を作ったので、16 MB (ARCHIVE_THUMB_BYTES) を超えるとアイコンにしていた
    else if (kind === 'lzh') names = [...await lzhHeads(file, stale)].map(e => ({ name: e.name, dir: !!e.dir || e.name.endsWith('/') }));
    else if (kind === '7z') {
      const r = await sevenzHeads(file, ARCHIVE_THUMB_BYTES);
      if (!r) return false;
      names = r;
    } else {
      if ((kind === 'tgz' || kind === 'rar') && file.size > ARCHIVE_THUMB_BYTES) return false;   // 【変更 0.4842】rar 【変更 0.5621】LZH・7z は上で
      names = [...await listArchive(file, kind)].map(e => ({ name: e.name, dir: !!e.dir || e.name.endsWith('/') }));
    }
    if (stale()) return false;
    names = names.filter(e => !/^__MACOSX\//.test(e.name));
    if (!names.length) return false;
    const files = names.filter(e => !e.dir).length;
    const label = ({ zip: 'ZIP', lzh: 'LZH', '7z': '7z', rar: 'RAR', iso: 'ISO', tar: 'tar', gz: 'gzip', tgz: 'tar.gz' } as Record<string, string>)[kind] || kind;
    // 一覧の小さなタイルでも読めるよう、文字の縮小画像 (紙に印刷した大きさ) よりずっと大きな字で、上に種類と数、下に名前を先頭から 7 個ほど
    const ctx = square(canvas, size);
    const band = size * 0.2, fs = size * 0.095, lh = fs * 1.42, m = size * 0.07;
    ctx.fillStyle = '#efe6d2';
    ctx.fillRect(0, 0, size, band);
    ctx.fillStyle = '#5a4a24';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + (size * 0.12).toFixed(1) + 'px ' + TextThumb.SANS;
    ctx.fillText(label + '  ' + files.toLocaleString('ja-JP') + ' 件', m, band / 2, size - m * 2);
    ctx.font = fs.toFixed(1) + 'px ' + TextThumb.SANS;
    let y = band + lh * 0.75;
    for (const e of names) {
      if (y > size - lh * 0.4) break;
      const parts = e.name.replace(/\/$/, '').split('/'), ind = Math.min(2, parts.length - 1) * fs;
      ctx.fillStyle = e.dir ? '#8a6d2a' : '#222';
      const t = (e.dir ? '▸ ' : '') + parts[parts.length - 1];
      ctx.save();
      ctx.beginPath(); ctx.rect(0, y - lh / 2, size - m * 0.6, lh); ctx.clip();
      ctx.fillText(t, m + ind, y);
      ctx.restore();
      y += lh;
    }
    return true;
  },

  // ---- dBASE の表 ----
  async dbf(fd: FileRec, canvas: ThumbCanvas, size: number, stale: () => boolean): Promise<boolean> {
    const f = fileOf(fd);
    const r = await ShpView.dbfAsCsv(fd, f.slice(0, TextThumb.HEAD));
    if (stale()) return false;
    const csv = new TextDecoder().decode(r.bytes);
    if (!/,|\r\n./.test(csv) || /^dBASE の表 \(\.dbf\) を読めませんでした/.test(csv)) return false;
    paper(canvas, size, 1.8, (ctx, UW, UH) => TextThumb.drawTable(ctx, csv, f.size > TextThumb.HEAD, ',', UW, UH));
    return true;
  },

  // ---- 地図の図形 ----
  async geo(file: File, canvas: ThumbCanvas, size: number, stale: () => boolean): Promise<boolean> {
    if (file.size > GEO_THUMB_BYTES) return false;
    let ext = fileExt(file.name), text: string;
    if (ext === 'json') {   // 中身が GeoJSON・TopoJSON に見えるときだけ (ほかの JSON は全体を読まない)
      const head = await file.slice(0, 4096).text();
      if (!/"type"\s*:\s*"(FeatureCollection|Feature|Topology|Polygon|MultiPolygon|LineString|MultiLineString|Point|MultiPoint|GeometryCollection)"/.test(head)) return false;
      text = await file.text();
      if (!GeoMap.isGeo('json', text)) return false;
    } else if (ext === 'kmz') {
      const list = [...await ZipReader.listEntriesOfBlob(file)].filter(e => /\.kml$/i.test(e.name));
      const e = list.find(x => /(^|\/)doc\.kml$/i.test(x.name)) || list[0];
      if (!e) return false;
      text = new TextDecoder().decode(await ZipReader.extractOfBlob(file, e, 0, GEO_THUMB_BYTES));
      ext = 'kml';
    } else {
      // 【変更 0.2261】.xml・.gml は、先に頭だけで GML かを見る (GML でない XML は全体を読まない)。0.2241 は一覧の .xml (管理ファイル・
      //   LandXML・写真の XML など) を 8 MB まで丸ごと読んで文字コードを見分けてから GML でないと分かり、文字の縮小画像でもう一度読んでいた
      if ((ext === 'gml' || ext === 'xml') && !await mayBeGml(file)) return false;
      text = await detectEncodingAndReadText(file);
      if ((ext === 'gml' || ext === 'xml') && !GeoMap.looksGml(text.slice(0, 65536))) return false;
    }
    if (stale()) return false;
    const conv = GeoMap.convert(text, ext);
    if (!conv.features.length) return false;
    return drawFeatures(square(canvas, size), size, conv.features as { geometry: unknown }[]);
  },

  // ---- グリッドデータ (段彩) ----
  async grid(file: File, canvas: ThumbCanvas, size: number, stale: () => boolean): Promise<boolean> {
    const ext = fileExt(file.name);
    if (file.size > GRID_THUMB_BYTES) return false;
    const head = await file.slice(0, 65536).text();
    const kind = GridRead.sniff(ext, head);
    if (!kind || kind === 'xyz') return ext === 'xml' || ext === 'gml' ? ThumbExtra.geo(file, canvas, size, stale) : false;
    const g = parseGridBytes(new Uint8Array(await file.arrayBuffer()), kind);   // 【変更 0.9702】バイト列のまま
    if (stale() || !(g.valid > 0) || !(g.zmax >= g.zmin)) return false;
    const stride = Math.max(1, Math.ceil(Math.max(g.nx, g.ny) / size));
    const im = gridShade(g, { lo: g.zmin, hi: g.zmax, shade: true, contour: 0, stride });
    const src = document.createElement('canvas');
    src.width = im.w; src.height = im.h;
    must(src.getContext('2d'), '段彩の canvas').putImageData(new ImageData(im.rgba as unknown as Uint8ClampedArray<ArrayBuffer>, im.w, im.h), 0, 0);
    const [mx, my] = cellMeters(g);
    const w0 = im.w * (mx / my || 1), h0 = im.h;
    const k = size * 0.94 / Math.max(w0, h0);
    const ctx = square(canvas, size);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, (size - w0 * k) / 2, (size - h0 * k) / 2, w0 * k, h0 * k);
    src.width = src.height = 0;
    return true;
  },
};

// ---- 音声の波形 ----
interface Wave { lo: Float32Array; hi: Float32Array; seconds: number }
const waves = new WeakMap<Blob, Wave>();
/** WAV (PCM の 8〜32 ビット (8 の倍数でないものは入れ物の大きさで) と 32 ビットの浮動小数) の波形を、全体を読まずに cols か所から拾う。読めない形なら null */
export async function wavPeaks(file: File, cols: number): Promise<Wave | null> {
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const dv = new DataView(head.buffer);
  const tag = (o: number) => String.fromCharCode(head[o], head[o + 1], head[o + 2], head[o + 3]);
  if (head.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  // 【追加 0.3111】IMA ADPCM・Microsoft ADPCM は、塊ごとに独り立ちしているので、cols か所の塊を 1 つずつ展開して拾う
  const ah = readWavHead(head, file.size);
  if (isAdpcmHead(ah)) return adpcmPeaks(file, ah, cols);
  let fmt = 0, ch = 0, rate = 0, bits = 0, align = 0, dataAt = -1, dataLen = 0;
  for (let p = 12; p + 8 <= head.length;) {
    const id = tag(p), len = dv.getUint32(p + 4, true);
    if (id === 'fmt ' && p + 24 <= head.length) {
      fmt = dv.getUint16(p + 8, true); ch = dv.getUint16(p + 10, true); rate = dv.getUint32(p + 12, true); align = dv.getUint16(p + 20, true); bits = dv.getUint16(p + 22, true);
      if (fmt === 0xFFFE && p + 34 <= head.length) fmt = dv.getUint16(p + 32, true);   // WAVE_FORMAT_EXTENSIBLE: 中の形
    } else if (id === 'data') { dataAt = p + 8; dataLen = Math.min(len, file.size - dataAt); break; }
    p += 8 + len + (len & 1);
  }
  const bytes = (bits + 7) >> 3;   // 【変更 0.2261】入れ物のバイト数 (12 ビットは 2 バイト、20 ビットは 3 バイトに左詰め)。0.2241 は切り捨てで 12 ビットを 1 バイトずつ読んだ
  if (dataAt < 0 || !ch || !rate || !align || !(fmt === 1 && bytes >= 1 && bytes <= 4 || fmt === 3 && bytes === 4) || align < ch * bytes) return null;
  const frames = Math.floor(dataLen / align);
  if (!frames) return null;
  const sample = (d: DataView, o: number) => fmt === 3 ? d.getFloat32(o, true)
    : bytes === 1 ? (d.getUint8(o) - 128) / 128 : bytes === 2 ? d.getInt16(o, true) / 32768
    : bytes === 3 ? ((d.getUint8(o) | (d.getUint8(o + 1) << 8) | (d.getInt8(o + 2) << 16)) / 8388608) : d.getInt32(o, true) / 2147483648;
  const lo = new Float32Array(cols), hi = new Float32Array(cols);
  const per = Math.max(1, Math.min(Math.floor(frames / cols), 2048));   // 1 か所で読む数
  // 【追加 0.4561】音のデータが小さければ 1 回で読む (512 か所を 1 つずつ待って読むと、2.8 MB の WAV で 66 ms、1 回なら 3 ms。拾う所は同じ)
  const whole = frames * align <= AUDIO_THUMB_WAV_WHOLE_BYTES ? await file.slice(dataAt, dataAt + frames * align).arrayBuffer() : null;
  for (let c = 0; c < cols; c++) {
    const f0 = Math.floor(c * frames / cols);
    const a = f0 * align, b = Math.min(frames, f0 + per) * align;
    const d = whole ? new DataView(whole, a, b - a) : new DataView(await file.slice(dataAt + a, dataAt + b).arrayBuffer());
    let mn = 0, mx = 0;
    for (let o = 0; o + bytes <= d.byteLength; o += align) { const v = sample(d, o); if (v < mn) mn = v; if (v > mx) mx = v; }
    lo[c] = mn; hi[c] = mx;
  }
  return { lo, hi, seconds: frames / rate };
}
// ADPCM の WAV の波形の高低を列ごとに集める
async function adpcmPeaks(file: File, h: WavHead, cols: number): Promise<Wave | null> {
  const blocks = Math.floor((h.dataLen + h.blockAlign - 1) / h.blockAlign);
  if (!blocks) return null;
  const lo = new Float32Array(cols), hi = new Float32Array(cols);
  let samples = 0;
  // 【追加 0.4561】小さければ 1 回で読む (wavPeaks と同じ)
  const whole = h.dataLen <= AUDIO_THUMB_WAV_WHOLE_BYTES ? new Uint8Array(await file.slice(h.dataAt, h.dataAt + h.dataLen).arrayBuffer()) : null;
  for (let c = 0; c < cols; c++) {
    const k = Math.floor(c * blocks / cols), rel = k * h.blockAlign, end = Math.min(h.dataLen, rel + h.blockAlign);
    const s = adpcmBlock(h, whole ? whole.subarray(rel, end) : new Uint8Array(await file.slice(h.dataAt + rel, h.dataAt + end).arrayBuffer()));
    let mn = 0, mx = 0;
    for (let i = 0; i < s.length; i += h.channels) { const v = s[i] / 32768; if (v < mn) mn = v; if (v > mx) mx = v; }
    lo[c] = mn; hi[c] = mx;
    if (!samples) samples = s.length / h.channels;
  }
  // 長さは 1 塊の標本の数 × 塊の数 (最後の塊は短いことがあるが、波形の長さの表示には足りる)
  return { lo, hi, seconds: samples * blocks / h.rate };
}
// 波形を縮小画像に描く (列は描く幅に合わせて減らす)
function drawWave(ctx: CanvasRenderingContext2D, size: number, w0: Wave) {
  // 列を描く幅に合わせて減らす (1 列 1 画素ほど)
  const n = Math.max(16, Math.min(w0.lo.length, Math.round(size * 0.84))), m = size * 0.08, mid = size * 0.47, amp = size * 0.3;
  const w = { lo: new Float32Array(n), hi: new Float32Array(n), seconds: w0.seconds };
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * w0.lo.length / n), b = Math.max(a + 1, Math.floor((i + 1) * w0.lo.length / n));
    let mn = 0, mx = 0;
    for (let j = a; j < b; j++) { if (w0.lo[j] < mn) mn = w0.lo[j]; if (w0.hi[j] > mx) mx = w0.hi[j]; }
    w.lo[i] = mn; w.hi[i] = mx;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, -w.lo[i], w.hi[i]);
  const g = peak > 0 ? Math.min(1 / peak, 8) : 1;   // 小さな音も形が見えるよう、いちばん大きい所に合わせる (8 倍まで)
  ctx.fillStyle = '#f2f6fb';
  ctx.fillRect(m * 0.5, mid - amp - m * 0.5, size - m, amp * 2 + m);
  ctx.fillStyle = '#c5d3e3';
  ctx.fillRect(m, mid, size - m * 2, Math.max(1, size / 300));
  ctx.fillStyle = '#2f6fb0';
  const cw = (size - m * 2) / n;
  for (let i = 0; i < n; i++) {
    const y0 = mid - w.hi[i] * g * amp, y1 = mid - w.lo[i] * g * amp;
    ctx.fillRect(m + i * cw, y0, Math.max(1, cw * 0.8), Math.max(1, y1 - y0));
  }
  const s = Math.round(w.seconds);
  const t = s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  ctx.fillStyle = '#334';
  ctx.font = 'bold ' + Math.round(size * 0.09) + 'px ' + TextThumb.SANS;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('♪ ' + t, size - m, size - m * 0.9);
  ctx.textAlign = 'left';
}

// ---- 地図の図形 ----
type Pos = number[];
/** GeoJSON の図形 (経度・緯度) を描く。緯度の cos で東西を縮める。何も描けなければ false */
export function drawFeatures(ctx: CanvasRenderingContext2D, size: number, feats: { geometry: unknown }[]): boolean {
  const polys: Pos[][][] = [], lines: Pos[][] = [], pts: Pos[] = [];
  // 【変更 0.5611】図形の集まり (GeometryCollection) の入れ子は 32 段まで (地図の表示 geo-map の GC_DEPTH と同じ)。0.5601 までは限りなく
  //   たどり、5 千段ほどの入れ子で積みが溢れて縮小画像が出なかった (誤り・安定のレビュー 13 巡目の 10 回目 S1)
  const walk = (g: any, depth = 0) => {
    if (!g || typeof g !== 'object' || depth > 32) return;
    const c = g.coordinates;
    switch (g.type) {
      case 'Point': if (Array.isArray(c)) pts.push(c); break;
      // 【変更 0.2281】Multi* は 1 つずつ足す。push(...c) は c が約 12 万個を超えると引数が多すぎて投げ (Maximum call stack size exceeded)、
      //   点の多い MultiPoint などの縮小画像が出なかった (48 回目のレビュー R1)
      case 'MultiPoint': if (Array.isArray(c)) for (const p of c) pts.push(p); break;
      case 'LineString': if (Array.isArray(c)) lines.push(c); break;
      case 'MultiLineString': if (Array.isArray(c)) for (const l of c) lines.push(l); break;
      case 'Polygon': if (Array.isArray(c)) polys.push(c); break;
      case 'MultiPolygon': if (Array.isArray(c)) for (const pl of c) polys.push(pl); break;
      case 'GeometryCollection': if (Array.isArray(g.geometries)) for (const x of g.geometries) walk(x, depth + 1); break;
    }
  };
  for (const f of feats) walk(f.geometry);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  // 【修正 0.5161】座標の値は数 (と数の文字) だけを読む。0.5141 までは +p[0] としたので、座標の所に入れ子の配列 (5,000 段の [[[…]]]) があると
  //   数に直す途中で積みが溢れ (Maximum call stack size exceeded)、null の座標では TypeError で、どちらも縮小画像が出なかった
  const cv = (p: unknown, i: number) => { const v = Array.isArray(p) ? p[i] : undefined; return typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN; };
  const see = (p: Pos) => { const x = cv(p, 0), y = cv(p, 1); if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  polys.forEach(pl => pl.forEach(r => Array.isArray(r) && r.forEach(see)));
  lines.forEach(l => Array.isArray(l) && l.forEach(see));
  pts.forEach(see);
  if (!(x1 >= x0 && y1 >= y0)) return false;
  const cos = Math.max(0.2, Math.cos((y0 + y1) / 2 * Math.PI / 180));
  const span = Math.max((x1 - x0) * cos, y1 - y0) || 1e-6;
  const k = size * 0.88 / span;
  const ox = size / 2 - (x0 + x1) / 2 * cos * k, oy = size / 2 + (y0 + y1) / 2 * k;
  const X = (p: Pos) => ox + cv(p, 0) * cos * k, Y = (p: Pos) => oy - cv(p, 1) * k;
  const path = (r: Pos[], to: PathSink = ctx) => { let first = true; for (const p of r) { if (!Array.isArray(p)) continue; const x = X(p), y = Y(p); if (!Number.isFinite(x) || !Number.isFinite(y)) continue; if (first) { to.moveTo(x, y); first = false; } else to.lineTo(x, y); } };
  const lw = Math.max(1.5, size / 70);
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  if (polys.length) {
    // 【変更 0.4441】輪は LoopPath で足す (ctx.closePath を何千回も呼ぶと Chrome では数の二乗で遅く、多角形 2 万個で数秒止まった)
    ctx.beginPath();
    const lp = new LoopPath(ctx);
    for (const pl of polys) for (const r of pl) if (Array.isArray(r)) { path(r, lp); lp.closePath(); }
    ctx.fillStyle = 'rgba(70,130,200,0.28)';
    lp.fill(ctx, 'evenodd');
    ctx.strokeStyle = '#2d64a8';
    lp.stroke(ctx);
  }
  if (lines.length) {
    ctx.beginPath();
    for (const l of lines) if (Array.isArray(l)) path(l);
    ctx.strokeStyle = '#c0392b';
    ctx.lineWidth = lw * 1.4;
    ctx.stroke();
  }
  if (pts.length) {
    ctx.fillStyle = '#d35400';
    const r = Math.max(1.2, size / (pts.length > 2000 ? 300 : pts.length > 50 ? 120 : 45));   // 点だけの少ない図 (基準点など) は大きな印で
    for (const p of pts.slice(0, 50000)) { const x = X(p), y = Y(p); if (Number.isFinite(x) && Number.isFinite(y)) ctx.fillRect(x - r, y - r, r * 2, r * 2); }
  }
  return true;
}
