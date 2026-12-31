// =================================================================================================
// 【追加 0.576】SXF のラスタの本体を描く (SxfRasterView)。枠と結び付けは 0.575 (cad-engine の tagRasters・formats/cad/sxf-saf)。
//   ・ファイルは図面と同じフォルダから探す (共通属性セット編 3-4)。ZIP で開いたときは ZIP の中の同じフォルダ。
//     書かれたファイル名は変えずに使う (実装規約 1-9 (3))。大文字小文字だけは問わない。
//   ・TIFF は自前の復号 (src/tiff)、JPEG はブラウザーの復号。縮めてから持つ (上限は common/limits.ts)。
//   ・モノクロ 2 値は実装規約 1-9 (1) のとおり、図形の部分を図面の線の色で描き、地の部分は透かす。
//   ・描くのは formats/cad/cad-renderer の _drawRasters。ほかの図形の下に描く。印刷も同じ経路を通る。
//   ・見つからない・読めないものは 0.575 の青い枠のまま。理由は属性の欄に出す。
//   ・【追加 0.1031】JWW の画像 (^@BM) も同じ経路で描く。図面に同梱したもの (%temp%) は図面の中の中身を展開して使い、
//     ほかは SXF と同じに図面と同じフォルダから探す。BMP・PNG・GIF もブラウザーの復号で読む。
// =================================================================================================
import { ownedUrl } from '../../../common/dispose';
import { SXF_RASTER_FILE_BYTES, SXF_RASTER_HOLD_PX, SXF_RASTER_TOTAL_BYTES } from '../../../common/limits';
import type { CadDocument, SxfRaster } from '../../../cad-engine/index';
import { AppState } from '../../base/app-state';
import type { FileRec } from '../../base/file-rec';
import { decodeTiffPage } from '../image/tiff-queue';
import { gunzip, inflateZlib } from '../../../common/archive/archive';   // 【変更 0.1281】inflateZlib
import { SxfArchive } from './sxf-archive';   // 【追加 0.1097】
import { withKernels } from '../../../common/wasm/kernels';   // 【追加 0.11972】
import { jwwTrimPixelRect } from '../../../cad-engine/jww/image';   // 【追加 0.3404】
import { Jtd } from '../../../office-core/jtd/entry';   // 【追加 0.1362】DynaCAD の図面に貼った表 (WMF) を SVG にする

export interface RasterImg { cv: HTMLCanvasElement; mono: boolean; tint: HTMLCanvasElement | null; tintColor: string; fitAspect?: boolean }   // 図面に貼るラスタ (mono は白黒、tint は線の色に塗り替えたもの)
export interface RasterFail { file: string; reason: string }   // 貼れなかったラスタと理由
interface Decoded { cv: HTMLCanvasElement; mono: boolean }   // 復号したラスタ

// 1 枚を縮める先の長辺。拡大して見ることがあるので画面の 2 倍まで持つ
function holdPx() {
  const s = Math.max(window.screen ? Math.max(window.screen.width, window.screen.height) : 0, 1024) * (window.devicePixelRatio || 1) * 2;
  return Math.min(SXF_RASTER_HOLD_PX, Math.ceil(s));
}
function fitCanvas(src: CanvasImageSource, w: number, h: number, px: number) {   // 絵を縦横とも px 以内に縮めて canvas に描く (大きくはしない)
  const k = Math.min(1, px / w, px / h);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k));
  cv.height = Math.max(1, Math.round(h * k));
  const g = cv.getContext('2d');
  if (!g) throw new Error('canvas が使えません');
  g.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}

/* アイコンで貼った物の画素 (RGBA、下地は透明) から、名前の白い帯 [x, y, 幅, 高さ] を求める。
   描かれた行の間の一番広い空きより下を名前とし、少し広げる。空きが無ければ null */
export function iconNameBand(d: Uint8ClampedArray, w: number, h: number): [number, number, number, number] | null {
  const rows: [number, number, number][] = [];   // 描かれた行: y、左端、右端
  for (let y = 0; y < h; y++) {
    let l = w, r = -1;
    for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3]! > 16) { if (x < l) l = x; r = x; }
    if (r >= 0) rows.push([y, l, r]);
  }
  let at = 0, gap = 0;
  for (let i = 1; i < rows.length; i++) { const g = rows[i]![0] - rows[i - 1]![0] - 1; if (g > gap) { gap = g; at = i; } }
  if (!at) return null;
  const name = rows.slice(at), top = name[0]![0], bottom = name[name.length - 1]![0] + 1;
  const pad = Math.ceil((bottom - top) * 0.2);
  const x0 = Math.max(0, Math.min(...name.map(r => r[1])) - pad), x1 = Math.min(w, Math.max(...name.map(r => r[2])) + 1 + pad);
  const y0 = Math.max(0, top - pad);
  return [x0, y0, x1 - x0, Math.min(h, bottom + pad) - y0];
}

export const SxfRasterView = {
  // 属性の値のファイル名。パスが付いていても、見るのはファイル名だけ (同じフォルダに置く決まり)
  baseName(file: string) { return file.split(/[\\/]/).pop() || file; },
  // SXF の貼った画像のファイルを、図面と同じフォルダから名前で探す
  find(fileData: FileRec, r: SxfRaster): FileRec | null {
    if (!r.file) return null;
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    for (const i of AppState.fileNameAll.get(SxfRasterView.baseName(r.file).toLowerCase()) || []) {
      const c = AppState.files[i];
      if (c?.file && c.id.slice(0, c.id.lastIndexOf('/') + 1) === dir) return c;
    }
    // 【追加 0.4162】DXF・DWG の画像の相対の道 (.\img\a.jpg) は、図面のフォルダーの下のフォルダー
    if (r.dir) {
      const want = (dir + r.dir).toLowerCase();
      for (const i of AppState.fileNameAll.get(SxfRasterView.baseName(r.file).toLowerCase()) || []) {
        const c = AppState.files[i];
        if (c?.file && c.id.slice(0, c.id.lastIndexOf('/') + 1).toLowerCase() === want) return c;
      }
    }
    return null;
  },
  // RGBA の明るさから透明度を作る (黒い図形 → 不透明、白い地 → 透明)。縮めたときの灰色は半透明になる
  // 【変更 0.11972】計算は rust/kernels の view_calc.rs の view_px_mask (0.11971 までの TypeScript は tests/unit/ref/view-11972/view.ts)
  maskFrom(d: Uint8ClampedArray) {
    for (let i = 0; i < d.length; i += 1 << 20) withKernels((k, put) => {   // 1 MB ずつ (部品のメモリーを膨らませない)
      const part = d.subarray(i, i + (1 << 20)), p = put(new Uint8Array(part.buffer, part.byteOffset, part.length));
      k.view_px_mask(p.ptr, p.len);
      part.set(new Uint8Array(k.memory.buffer, p.ptr, p.len));
    });
  },
  // 【追加 0.579】滑らかにするのは縮小するときだけ
  smoothFor(drawnPx: number, imagePx: number) { return drawnPx <= imagePx; },
  kindOf(h: Uint8Array) {   // 頭のバイトから画像の種類を見分ける
    if ((h[0] === 0x49 && h[1] === 0x49 && h[2] === 0x2A) || (h[0] === 0x4D && h[1] === 0x4D && h[3] === 0x2A)) return 'tiff';
    if (h[0] === 0xFF && h[1] === 0xD8) return 'jpeg';
    // 【追加 0.1031】JWW の画像 (Jw_cad は BMP が主。JPEG・PNG・GIF も置ける)
    if (h[0] === 0x42 && h[1] === 0x4D) return 'bmp';
    if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4E && h[3] === 0x47) return 'png';
    if (h[0] === 0x47 && h[1] === 0x49 && h[2] === 0x46) return 'gif';
    if (h[0] === 0x4D && h[1] === 0x45 && h[2] === 0x54 && h[3] === 0x41) return 'wmf';   // 【追加 0.1362】「METAFILE」の頭を付けた WMF (cad-engine/dcz)
    return '';
  },
  // 貼った画像を描ける形にする (JPEG・BMP・PNG・GIF はブラウザで、TIFF は自前で読む)
  async decode(file: Blob, stale: () => boolean, paper = false, icon = false): Promise<Decoded> {
    if (file.size > SXF_RASTER_FILE_BYTES) throw new Error('ファイルが大きすぎます');
    const kind = SxfRasterView.kindOf(new Uint8Array(await file.slice(0, 4).arrayBuffer()));
    const px = holdPx();
    if (kind === 'jpeg' || kind === 'bmp' || kind === 'png' || kind === 'gif') {
      const bm = await createImageBitmap(file);
      try { return { cv: fitCanvas(bm, bm.width, bm.height, px), mono: false }; } finally { bm.close(); }
    }
    if (kind === 'wmf') {
      // 【追加 0.1362】WMF は一太郎・RTF と同じ変換で SVG にし、長い辺が持つ上限 (画面の 2 倍) になる大きさで描く (線の図なので拡大しても粗くならないように)
      const v = Jtd.wmfSvg(new Uint8Array(await file.arrayBuffer()));
      if (!v || !(v.width > 0) || !(v.height > 0)) throw new Error('WMF を読めません');
      using url = ownedUrl(URL.createObjectURL(new Blob([v.svg], { type: 'image/svg+xml' })));
      const im = new Image();
      im.src = url.url;
      await im.decode();
      const k = px / Math.max(v.width, v.height);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(v.width * k));
      cv.height = Math.max(1, Math.round(v.height * k));
      const g = cv.getContext('2d');
      if (!g) throw new Error('canvas が使えません');
      g.drawImage(im, 0, 0, cv.width, cv.height);
      // アイコンで貼った物は名前の帯だけを白くする (絵の左右は下の図を透かす)。帯が分からなければ全体
      const band = icon ? iconNameBand(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height) : null;
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#fff';
      g.fillRect(...(band || [0, 0, cv.width, cv.height] as const));
      return { cv, mono: false };
    }
    if (kind !== 'tiff') throw new Error('対応する画像の形式 (TIFF・JPEG・BMP・PNG・GIF・WMF) ではありません');
    const r = await decodeTiffPage(file, 0, { holdPx: px, stale, opaque: paper });
    using _url = ownedUrl(r.url);   // 【変更 0.1249】抜けるときに手放す (0.1248 までは finally)
    {
      const im = new Image();
      im.src = r.url;
      await im.decode();
      const cv = fitCanvas(im, im.naturalWidth, im.naturalHeight, px);
      const mono = !paper && !!(r.info && r.info.bitsPerSample === 1);   // 【変更 0.13051】paper = 白は白のまま
      if (mono) {
        const g = cv.getContext('2d');
        if (!g) throw new Error('canvas が使えません');
        const id = g.getImageData(0, 0, cv.width, cv.height);
        SxfRasterView.maskFrom(id.data);
        g.putImageData(id, 0, 0);
      }
      return { cv, mono };
    }
  },
  /*
   * 【追加 0.1031】JWW に同梱した画像の中身。Jw_cad は名前に .gz を付けて圧縮して入れる (jwdatafmt.txt は「zlib のアルゴリズム」)。
   * 頭で見分け、gzip・zlib は展開し、どちらでもなければそのまま使う (圧縮しない同梱もできる)
   */
  async unpack(data: Uint8Array, packed: boolean): Promise<Blob> {
    const blob = new Blob([data as BlobPart]);
    if (data[0] === 0x1f && data[1] === 0x8b) return new Blob([await gunzip(blob, SXF_RASTER_FILE_BYTES) as BlobPart]);
    if (data.length > 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0 && typeof DecompressionStream === 'function') {
      // 【修正 0.1281】上限を超えたら展開の途中で止める。0.1280 までは全部展開してから大きさを見ていた (16 回目のレビューの R2)
      return new Blob([await inflateZlib(blob, SXF_RASTER_FILE_BYTES) as BlobPart]);
    }
    if (packed && !SxfRasterView.kindOf(data.subarray(0, 4))) throw new Error('圧縮の形式が分かりません');
    return blob;
  },
  // 属性の欄の文 (枚数は file の分かっているラスタだけ)
  summary(shown: number, total: number, fails: RasterFail[]) {
    if (!fails.length) return total.toLocaleString('ja-JP') + ' 枚を表示';
    const why = fails.slice(0, 5).map(f => f.file + ' (' + f.reason + ')').join('、') + (fails.length > 5 ? ' ほか ' + (fails.length - 5) + ' 枚' : '');
    return total.toLocaleString('ja-JP') + ' 枚中 ' + shown.toLocaleString('ja-JP') + ' 枚を表示。表示できない ' + fails.length.toLocaleString('ja-JP') + ' 枚は青い枠: ' + why;
  },
  // 属性の欄の「ラスタ」の行だけを書き換える
  setRow(renderer: any, text: string) {
    renderer.sxfRows = typeof renderer.sxfRows === 'string' ? renderer.sxfRows.replace(/(<span class="attr-tag">ラスタ<\/span> )[^<]*/, (_: string, h: string) => h + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')) : renderer.sxfRows;
    const el = document.getElementById('overlay-attr');
    if (!el) return;
    for (const r of Array.from(el.children)) {
      const t = r.querySelector('.attr-tag');
      if (t && t.textContent === 'ラスタ' && r.lastChild) r.lastChild.textContent = ' ' + text;
    }
  },
  // 図面を描いた後に呼ぶ。読めたものから描き足す
  async load(renderer: any, fileData: FileRec, doc: CadDocument, stale: () => boolean) {
    const rs = doc._sxfRasters || [];
    const targets = rs.map((r, i) => ({ r, i })).filter(x => x.r.file);
    if (!targets.length) return;
    const imgs = new Map<number, RasterImg>(), fails: RasterFail[] = [];
    let used = 0;
    SxfRasterView.setRow(renderer, targets.length.toLocaleString('ja-JP') + ' 枚 (読み込み中)');
    const ents = targets.some(x => !x.r.embedded) ? await SxfArchive.entries(fileData) : null;
    if (stale()) return;
    for (const { r, i } of targets) {
      const name = r.file || '';
      let blob: Blob | null = null;
      if (r.embedded) {
        if (!r.data) { fails.push({ file: name, reason: '図面に同梱されていません' }); continue; }
      } else {
        // 【追加 0.1097】SFZ・P2Z なら、まず書庫の中 (CAD 製図基準 1-5-5)。無ければ今までどおり同じフォルダ
        const ent = ents ? SxfArchive.find(ents, [r.file]) : null;
        if (ent) {
          try { blob = new Blob([await SxfArchive.read(fileData, ent, SXF_RASTER_FILE_BYTES) as BlobPart]); }
          catch (e) { if (stale()) return; fails.push({ file: name, reason: '書庫から取り出せません: ' + ((e as Error).message || e) }); continue; }
          if (stale()) return;
        } else {
          const rec = SxfRasterView.find(fileData, r);
          if (!rec || !rec.file) { fails.push({ file: name, reason: ents ? '書庫の中にも同じフォルダにも見つかりません' : '同じフォルダに見つかりません' }); continue; }
          blob = rec.file;
        }
      }
      try {
        if (!blob) blob = await SxfRasterView.unpack(r.data as Uint8Array, !!r.packed);
        if (stale()) return;
        const d = await SxfRasterView.decode(blob, stale, r.paper, !!r.px);
        if (stale()) { d.cv.width = 0; return; }
        // 【追加 0.3404】JWW の画像のトリミング。画像のその部分だけを切り出す (枠はトリミングした範囲)。0.3403 までは画像の全体を枠に縮めて描いていた
        if (r.crop) {
          const pr = jwwTrimPixelRect(r.crop, d.cv.width, d.cv.height);
          if (!pr) { d.cv.width = 0; fails.push({ file: name, reason: 'トリミングした範囲が画像の外です' }); continue; }
          const cv = document.createElement('canvas');
          const z = Math.min(1, 8192 / Math.max(pr.cw, pr.ch));   // 【追加 0.12991】指定がでたらめに大きくても大きな画面を作らない
          cv.width = Math.max(1, Math.round(pr.cw * z)); cv.height = Math.max(1, Math.round(pr.ch * z));
          cv.getContext('2d')?.drawImage(d.cv, pr.x, pr.y, pr.w, pr.h, 0, 0, pr.w * z, pr.h * z);
          d.cv.width = 0;
          d.cv = cv;
        }
        // DXF・DWG の反転した切り抜き: 輪の内側を透かす
        if (r.hole) {
          const g = d.cv.getContext('2d');
          if (g) {
            g.globalCompositeOperation = 'destination-out';
            g.beginPath();
            r.hole.forEach(([x, y], k) => g[k ? 'lineTo' : 'moveTo'](x * d.cv.width, y * d.cv.height));
            g.fill();
            g.globalCompositeOperation = 'source-over';
          }
        }
        const bytes = d.cv.width * d.cv.height * 4;
        if (used + bytes > SXF_RASTER_TOTAL_BYTES) { d.cv.width = 0; fails.push({ file: name, reason: 'メモリの上限を超えます' }); continue; }
        used += bytes;
        imgs.set(i, { cv: d.cv, mono: d.mono, tint: null, tintColor: '', fitAspect: r.fitAspect });
        renderer.rasterImgs = imgs;
        if (renderer.canvas) renderer.draw();
      } catch (e) {
        if (stale()) return;
        fails.push({ file: name, reason: '読めません: ' + ((e as Error).message || e) });
      }
    }
    if (!stale()) SxfRasterView.setRow(renderer, SxfRasterView.summary(imgs.size, targets.length, fails));
  },
  // モノクロの型を指定の色に染めたもの (色が変わるまで使い回す)
  tinted(img: RasterImg, color: string) {
    if (img.tint && img.tintColor === color) return img.tint;
    const t = img.tint || document.createElement('canvas');
    t.width = img.cv.width;
    t.height = img.cv.height;
    const g = t.getContext('2d');
    if (!g) return img.cv;
    g.drawImage(img.cv, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, t.width, t.height);
    img.tint = t;
    img.tintColor = color;
    return t;
  },
  free(imgs: Map<number, RasterImg> | null | undefined) {   // 画像の置き場を放す
    if (!imgs) return;
    for (const m of imgs.values()) { m.cv.width = 0; if (m.tint) m.tint.width = 0; }
    imgs.clear();
  }
};
