import { FormatError, UserError } from '../../../common/errors';   // 【追加 0.846】
import { JPX_FILE_BYTES, JPX_HEAD_BYTES, JPX_PIXELS, JPX_VIEW_PIXELS } from '../../../common/limits';
import { ignored } from '../../../common/ignore';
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
//   ・【追加 0.1123】縮める必要があるもの (JPX_VIEW_PIXELS を超える・縮小画像) は、OpenJPEG で縮めた解像度 (1/2・1/4…) を
//     直接復号する (jpx-reduce.ts)。元が JPX_PIXELS を超えても、縮めた段が JPX_PIXELS 以下なら表示できる。
// =================================================================================================
const NAME_RE = /\.(jp2|j2k|j2c|jpx|jpf|jpc)$/i;
const SIG_JP2 = [0x00, 0x00, 0x00, 0x0C, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
const SIG_J2K = [0xFF, 0x4F, 0xFF, 0x51];

export interface JpxInfo {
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
// ビッグエンディアンの 4 バイト・2 バイトの数と、頭のバイトの並びの見比べ
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);

export const Jpx = {
  isName(name: string | null | undefined) { return NAME_RE.test(String(name || '')); },

  /** 先頭の印と SIZ (画像と大きさ) を読む。JPEG 2000 でなければ null */
  parse(u8: Uint8Array): JpxInfo | null {
    const container = startsWith(u8, SIG_JP2) ? 'jp2' : startsWith(u8, SIG_J2K) ? 'j2k' : null;
    if (!container) return null;
    // コードストリームの先頭 (FF4F FF51) を探す。jp2 では jp2c の箱の中。
    let at = -1, palette = false, enumcs = 0;
    if (container === 'j2k') at = 0;
    else {
      // 箱をたどって jp2c を探す (箱が壊れていれば先頭から FF4F FF51 を探す)
      let p = 0;
      while (p + 8 <= u8.length) {
        let len = u32(u8, p);
        const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
        let head = 8;
        if (len === 1) { if (p + 16 > u8.length || u32(u8, p + 8) !== 0) break; len = u32(u8, p + 12); head = 16; }
        else if (len === 0) len = u8.length - p;
        if (len < head) break;
        if (type === 'jp2c') { at = p + head; break; }
        if (type === 'jp2h') {   // 【追加 0.1123】中の箱 (colr・pclr) を見る
          for (let q = p + head; q + 8 <= Math.min(u8.length, p + len);) {
            const l2 = u32(u8, q), t2 = String.fromCharCode(u8[q + 4], u8[q + 5], u8[q + 6], u8[q + 7]);
            if (t2 === 'pclr') palette = true;
            if (t2 === 'colr' && !enumcs && q + 15 <= u8.length && u8[q + 8] === 1) enumcs = u32(u8, q + 11);
            if (l2 < 8) break;
            q += l2;
          }
        }
        p += len;
      }
      if (at < 0 || !startsWith(u8.subarray(at), SIG_J2K)) {
        at = -1;
        for (let i = 0; i + 4 <= u8.length; i++) {
          if (u8[i] === 0xFF && u8[i + 1] === 0x4F && u8[i + 2] === 0xFF && u8[i + 3] === 0x51) { at = i; break; }
        }
      }
    }
    if (at < 0 || at + 41 > u8.length) return null;
    const s = at + 4;   // FF51 の次: Lsiz(2) Rsiz(2) Xsiz Ysiz XOsiz YOsiz ... Csiz(2) Ssiz(1)...
    const width = u32(u8, s + 4) - u32(u8, s + 12);
    const height = u32(u8, s + 8) - u32(u8, s + 16);
    const components = u16(u8, s + 36);
    const bits = (u8[s + 38] & 0x7F) + 1;
    if (!(width > 0 && height > 0 && components > 0)) return null;
    // 【追加 0.1123】成分ごとの符号・間引きと、主見出しの COD (分解の段数)
    let signed = false, subsampled = false;
    for (let c = 0; c < components && s + 40 + 3 * c < u8.length; c++) {
      if (u8[s + 38 + 3 * c] & 0x80) signed = true;
      if (u8[s + 39 + 3 * c] !== 1 || u8[s + 40 + 3 * c] !== 1) subsampled = true;
    }
    let levels = 0;
    for (let p = at + 4 + u16(u8, at + 4); p + 4 <= u8.length;) {
      if (u8[p] !== 0xFF) break;
      const m = u8[p + 1];
      if (m === 0x90 || m === 0x93 || m === 0xD9) break;   // SOT・SOD・EOC (主見出しの終わり)
      const len = u16(u8, p + 2);
      if (m === 0x52 && p + 9 < u8.length) { levels = u8[p + 9]; break; }   // COD: Lcod Scod 進み方 層 MCT 段数
      if (len < 2) break;
      p += 2 + len;
    }
    return { container, width, height, components, bits, codestream: at, levels, signed, subsampled, palette, enumcs };
  },

  /** 画像 1 枚だけの PDF を作る (1 画素 = 1 pt) */
  wrapPdf(data: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
    const enc = new TextEncoder();
    const parts: Uint8Array[] = [];
    const xref: number[] = [];
    let off = 0;
    const push = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); off += b.length; };
    const content = 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im0 Do Q';
    push('%PDF-1.5\n');
    const objs: Array<string | Array<string | Uint8Array>> = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>',
      ['<< /Length ' + content.length + ' >>\nstream\n', content, '\nendstream'],
      ['<< /Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /SMaskInData 1 /Filter /JPXDecode /Length ' + data.length + ' >>\nstream\n', data, '\nendstream'],
    ];
    objs.forEach((o, i) => {
      xref.push(off);
      push((i + 1) + ' 0 obj\n');
      (Array.isArray(o) ? o : [o]).forEach(push);
      push('\nendobj\n');
    });
    const xrefAt = off;
    push('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + xref.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join(''));
    push('trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');
    const out = new Uint8Array(off);
    let p = 0;
    for (const b of parts) { out.set(b, p); p += b.length; }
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
    const tooMany = (i: JpxInfo) => { const s = sizeAt(i.width, i.height, levelOf(i)); return s.width * s.height > JPX_PIXELS; };
    const refuse = (i: JpxInfo) => new UserError('画像が大きすぎて表示できません (' + i.width + ' × ' + i.height + ' px。上限は ' + (JPX_PIXELS / 1e8).toFixed(1) + ' 億画素' +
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

  /** 【追加 0.1123】OpenJPEG で段 level (1/2^level) を復号し、まだ大きければ縮めて PNG にする */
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
