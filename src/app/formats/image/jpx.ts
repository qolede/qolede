import { FormatError, UserError } from '../../../common/errors';   // 【追加 0.846】
import { JPX_FILE_BYTES, JPX_HEAD_BYTES, JPX_PIXELS, JPX_VIEW_PIXELS } from '../../../common/limits';
import { ignored } from '../../../common/ignore';
import { kernelsF64, takeResult, withKernels } from '../../../common/kernels';
import { canReduce, JpxReduce, pickLevel, sizeAt } from './jpx-reduce';
// =================================================================================================
// 【追加 0.606】JPEG 2000 (.jp2 .j2k .j2c .jpx .jpf .jpc) を表示する (Jpx)
//
// ブラウザー (Edge・Chrome) は JPEG 2000 を表示できない。PDFium の中に JPEG 2000 の復号部品
// (OpenJPEG) が入っているので、新しい部品は足さず、画像 1 枚だけを貼った最小の PDF (JPXDecode) を
// その場で作って PDFium で描き、PNG にして <img> へ渡す。
//   ・ファイルの中身はそのまま PDF に包むだけ (再圧縮しない)。
//   ・アルファ (透明) 付きは白地に重ねて出す。
//   ・復号は PDFium の Worker で 1 件ずつ。画素数が JPX_PIXELS を超えるものは断る。
//     JPX_VIEW_PIXELS を超える大きさは、縮めて描く。
//   ・【追加 0.1123】縮める必要があるもの (JPX_VIEW_PIXELS を超える・縮小画像) は、rusty_jpx (【変更 0.12071】それまでは OpenJPEG) で縮めた解像度 (1/2・1/4…) を
//     直接復号する (jpx-reduce.ts)。元が JPX_PIXELS を超えても、縮めた段が JPX_PIXELS 以下なら表示できる。
// =================================================================================================
const NAME_RE = /\.(jp2|j2k|j2c|jpx|jpf|jpc)$/i;
export interface JpxInfo {   // JPEG 2000 の見出し
  container: 'jp2' | 'j2k';
  width: number; height: number;
  components: number; bits: number;
  // 【追加 0.1123】縮めた解像度で復号する (jpx-reduce.ts) ための欄
  /** コードストリーム (FF4F) の始まり */
  codestream: number;
  /** ウェーブレットの分解の段数 (COD。読めなければ 0 = 縮めて復号できない) */
  levels: number;
  /** 符号付きの成分がある */
  signed: boolean;
  /** 成分ごとの間引き (XRsiz・YRsiz) がある */
  subsampled: boolean;
  /** jp2 の色の表 (pclr) がある */
  palette: boolean;
  /** jp2 の色空間 (colr の EnumCS。16 = sRGB・17 = 灰色・18 = sYCC・12 = CMYK。無ければ 0) */
  enumcs: number;
}
export const Jpx = {
  isName(name: string | null | undefined) { return NAME_RE.test(String(name || '')); },   // JPEG 2000 の名前か

  /** 先頭の印と SIZ (画像と大きさ) を読む。JPEG 2000 でなければ null。
   *  【変更 0.10717】読みは Rust (rust/kernels/src/jpx.rs の jpx_parse)。0.10716 までの TypeScript は tests/unit/ref/jpx-ts.ts */
  parse(u8: Uint8Array): JpxInfo | null {
    return withKernels((k, put) => {
      const p = put(u8);
      if (!k.jpx_parse(p.ptr, p.len)) return null;
      const v = kernelsF64(k);
      const r: JpxInfo = { container: v[0] ? 'j2k' : 'jp2', width: v[1]!, height: v[2]!, components: v[3]!, bits: v[4]!, codestream: v[5]!, levels: v[6]!,
        signed: v[7] === 1, subsampled: v[8] === 1, palette: v[9] === 1, enumcs: v[10]! };
      k.f64_free();
      return r;
    });
  },

  /** 画像 1 枚だけの PDF を作る (1 画素 = 1 pt)。【変更 0.10717】中身の前と後ろは Rust の jpx_pdf が組み、ここは中身を挟むだけ */
  wrapPdf(data: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
    const [parts, head] = withKernels(k => { const n = k.jpx_pdf(w, h, data.length) >>> 0; return [takeResult(k), n] as const; });
    const out = new Uint8Array(parts.length + data.length);
    out.set(parts.subarray(0, head), 0);
    out.set(data, head);
    out.set(parts.subarray(head), head + data.length);
    return out;
  },

  // PDFium の Worker は 1 本なので、復号は 1 件ずつ並べる
  tail: Promise.resolve() as Promise<unknown>,
  // 展開した PNG を新しい順に 2 件だけ覚える (← → で行き来するとき)
  cache: new Map<Blob, Promise<Blob>>(),
  CACHE_MAX: 2,

  /**
   * JPEG 2000 を PNG にする。maxSide を渡すと、長辺がそれ以下になるように縮める (縮小画像用)。
   * 読めないときは、利用者に見せる理由を message に入れた Error を投げる。
   * stale が true を返すようになったら、順番が来た時点でやめる (AbortError)。
   */
  toPng(file: Blob, opts?: { maxSide?: number; remember?: boolean; stale?: () => boolean }): Promise<Blob> {
    const o = opts || {};
    const remember = o.remember !== false && !o.maxSide;
    if (remember) {
      const hit = Jpx.cache.get(file);
      if (hit) {
        Jpx.cache.delete(file); Jpx.cache.set(file, hit);
        // 【修正 0.859】覚えてある Promise の stale は、それを作った (前の) 呼び出しのもの。前の表示が取り消されて AbortError で終わっても、
        //   今の呼び出しがまだ有効なら作り直す (JPEG XL・XR の 0.760 の直しと同じ形)。0.858 までは、← → で行ってすぐ戻ると、戻った先の画像が出なかった (0.642 のレビュー X09)
        return hit.catch(e => {
          if (e && e.name === 'AbortError' && !(o.stale && o.stale())) return Jpx.toPng(file, o);
          throw e;
        });
      }
    }
    const run = Jpx.tail.then(() => Jpx._toPng(file, o.maxSide || 0, o.stale));
    Jpx.tail = run.catch(e => ignored('順番待ちの列は止めない (失敗は呼んだ側へ run で返る)', e));
    if (remember) {
      Jpx.cache.set(file, run);
      for (const k of Jpx.cache.keys()) { if (Jpx.cache.size <= Jpx.CACHE_MAX) break; Jpx.cache.delete(k); }
      run.catch(() => { if (Jpx.cache.get(file) === run) Jpx.cache.delete(file); });   // 【修正 0.886】JPEG XL・XR と同じ (古い失敗が新しい記録を消さない)
    }
    return run;
  },

  // JPEG 2000 を PNG にする (画素数は先頭で確かめ、上限の内のときだけ全部読む。大きければ縮めて読む)
  async _toPng(file: Blob, maxSide: number, stale?: () => boolean): Promise<Blob> {
    if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
    // 【0.952】画素数は先頭だけで確かめ、全部は上限の内のときだけ読む (数百 MB のオルソ画像を一覧で通っただけで全部読んでいた)
    const headLen = Math.min(file.size, JPX_HEAD_BYTES);
    const head = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
    let info = Jpx.parse(head);
    // ファイルの大きさが上限を超えたときの知らせ
    const tooBig = () => new UserError('ファイルが大きすぎて表示できません (' + (file.size / 1048576).toFixed(0) + ' MB。上限は ' + (JPX_FILE_BYTES / 1048576) + ' MB)。');
    // 【追加 0.1123】縮めて復号する段 (0 = 縮めない)。縮めた大きさで画素数の上限を見る
    const target = maxSide ? (2 * maxSide) ** 2 : JPX_VIEW_PIXELS;
    // levelOf は表示に足りる大きさまで縮めて復号する段 (縮められない画像は 0)。tooMany はその大きさでも画素数の上限を超えるか。
    // refuse はそのときの知らせ
    const levelOf = (i: JpxInfo) => canReduce(i) ? pickLevel(i, target) : 0;
    const tooMany = (i: JpxInfo) => { const s = sizeAt(i.width, i.height, levelOf(i)); return s.width * s.height > JPX_PIXELS; };   // 縮めても画素数の上限を超えるか
    const refuse = (i: JpxInfo) => new UserError('画像が大きすぎて表示できません (' + i.width + ' × ' + i.height + ' px。上限は ' + (JPX_PIXELS / 1e8).toFixed(1) + ' 億画素' +   // 大きすぎるときの知らせ
      (i.levels && canReduce(i) ? '。縮めた解像度でも上限を超えます' : '') + ')。');
    if (info && tooMany(info)) throw refuse(info);
    if (file.size > JPX_FILE_BYTES) throw tooBig();
    if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
    const u8 = headLen === file.size ? head : new Uint8Array(await file.arrayBuffer());
    if (!info) info = Jpx.parse(u8);
    if (!info) throw new FormatError('JPEG 2000 として読めません (先頭の印または画像の大きさの欄が壊れています)。');
    if (tooMany(info)) throw refuse(info);   // 【変更 0.688】「百万画素」は「万画素」と読み違えやすい
    const level = levelOf(info);
    if (level > 0) return Jpx._reduced(u8, info, level, maxSide, stale);
    const pixels = info.width * info.height;
    let scale = Math.min(1, Math.sqrt(JPX_VIEW_PIXELS / pixels));
    if (maxSide) scale = Math.min(scale, maxSide / Math.max(info.width, info.height));
    if (!window.pdfjsLib) throw new Error('PDF の描画エンジンを用意できませんでした。');
    const pdf = Jpx.wrapPdf(u8, info.width, info.height);
    const task = window.pdfjsLib.getDocument({ data: pdf });
    try {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('画像を描く領域を用意できませんでした。');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
      await page.render({ canvasContext: ctx, viewport: { width: canvas.width, height: canvas.height } }).promise;
      const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/png'));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('PNG にできませんでした。');
      return blob;
    } catch (e: any) {
      if (e && e.name === 'AbortError') throw e;
      if (e instanceof UserError || e instanceof FormatError) throw e;   // 【変更 0.846】種類の分かるものは包まない (文が二重になっていた)
    throw new Error('この JPEG 2000 は表示できません。' + (e && e.message ? e.message : ''));
    } finally {
      try { await task.destroy(); } catch { /* 片付けの失敗は表示に影響しない */ }
    }
  },

  /** 【追加 0.1123】部品 (rust/jpx) で段 level (1/2^level) を復号し、まだ大きければ縮めて PNG にする */
  async _reduced(u8: Uint8Array, info: JpxInfo, level: number, maxSide: number, stale?: () => boolean): Promise<Blob> {
    if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
    let r;
    try { r = await JpxReduce.decode(u8, info, level); } catch (e: any) {
      if (e instanceof UserError || e instanceof FormatError) throw e;
      throw new Error('この JPEG 2000 は表示できません。' + (e && e.message ? e.message : ''));
    }
    if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
    const src = new OffscreenCanvas(r.width, r.height);
    src.getContext('2d')!.putImageData(new ImageData(r.rgba as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
    let scale = Math.min(1, Math.sqrt(JPX_VIEW_PIXELS / (r.width * r.height)));
    if (maxSide) scale = Math.min(scale, maxSide / Math.max(r.width, r.height));
    if (scale >= 1) return src.convertToBlob({ type: 'image/png' });
    const c = new OffscreenCanvas(Math.max(1, Math.round(r.width * scale)), Math.max(1, Math.round(r.height * scale)));
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    return c.convertToBlob({ type: 'image/png' });
  },
};
