// 【追加 0.974】SXF の図面確認 (SXF 表示機能及び確認機能要件書 (案) R7.12 の 5 図面確認機能、表 2 定型確認機能) のうち、図面のデータだけで決まるもの。
// CAD 製図基準に沿っているかを一括で確かめ、合わない内容を文で返す (属性の欄に出す)。電子納品チェックシステムの代わりではない。
//   許容差 (要件書 5-1 (1)): 整数は 0。用紙の大きさは ±2 mm (A2〜A4)・±3 mm (A0・A1)、線幅は ±10 %、文字の高さは ±0.01 mm
//   SUV・C-ORD のレイヤ (測量の基準点・座標) は用紙外図形などの確認から外す (要件書 5-2 の注)
// 【変更 0.11945】確かめと文を作る所は rust/kernels の sxf/check.rs。ここは図形の値と名前を拾って渡し、知らせを受け取るだけ
import { Bounds2D, CadArc, CadCircle, CadHatch, CadInsert, CadLine, CadPolyline, CadSpline, CadText, Point2D } from '../common/model';
import type { CadEntity } from '../common/model';
import { FlatBuf } from '../common/flat';
import { type KernelsExports, f64Bytes, kernelsTextExact, takeI32, utf16Bytes, withKernels } from '../../common/wasm/kernels';

export interface SxfCheckNote { level: 'error' | 'warn' | 'info'; item: string; text: string }   // 表示確認の結果 1 件
/* 読み取りのときに分かること (sxf-sfc.ts の sxfFeatDoc と sxf-p21.ts が集める) */
export interface SxfParseFacts {
  sheetSeen: boolean; sheetType: number; orient: number; sheetW: number; sheetH: number;
  layers: string[]; userColors: number; userFonts: string[]; userWidths: number[]; usedWidths: number[];
  vertHoriz: number; nonJis: number; version: string;
}
/* 【追加 0.7902】長さ寸法 1 つ: 測る 2 点の寸法線の向きの間隔 (部分図の中の座標) と、書かれた数字 */
export interface SxfDimFact { len: number; text: string }

/** 【追加 0.14381】本体と同じ: 文字は文字範囲の矩形を回した所、ベジェのスプラインは曲線の上の点で範囲を取る */
function sheetBounds(e: CadEntity) {
  if (e instanceof CadText && e.fitW > 0) {
    const w = e.isVert ? e.h : e.fitW, h = e.isVert ? e.fitW : e.h, x0 = -w * (e.ha === 1 ? 0.5 : e.ha === 2 ? 1 : 0), y0 = -h * (e.va === 2 ? 0.5 : e.va === 3 ? 1 : 0);
    const a = e.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return Bounds2D.ofPoints([[x0, y0], [x0 + w, y0], [x0, y0 + h], [x0 + w, y0 + h]].map(([x, y]) => new Point2D(e.pos.x + x * c - y * s, e.pos.y + x * s + y * c)));
  }
  if (e instanceof CadSpline && e.cpts.length >= 4) {
    const c = e.cpts, pts = [c[0]];
    for (let k = 0; k + 3 < c.length; k += 3) for (let i = 1; i <= 16; i++) {
      const t = i / 16, u = 1 - t, q = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      pts.push(new Point2D(q.reduce((s, v, j) => s + v * c[k + j].x, 0), q.reduce((s, v, j) => s + v * c[k + j].y, 0)));
    }
    return Bounds2D.ofPoints(pts);
  }
  return e.bounds();
}

const LEVELS = ['error', 'warn', 'info'] as const;
const ATRU = '$$ATRU$$';
// 部品が置いた知らせを受け取る
function notes(k: KernelsExports): SxfCheckNote[] {
  const o = takeI32(k), text = kernelsTextExact(k), out: SxfCheckNote[] = [];
  for (let i = 0, at = 0; i < o.length; i += 3) {
    out.push({ level: LEVELS[o[i]], item: text(at, o[i + 1]), text: text(at + o[i + 1], o[i + 2]) });
    at += o[i + 1] + o[i + 2];
  }
  k.text_free();
  return out;
}

export const SxfCheck = {
  /*
   * 【追加 0.7902】長さ寸法の数字と、図形の上で測った長さが合うか (document-svg の SXF_FIDELITY.md にある考え。図面確認の欄に「参考」で出す)。
   *   数字で読めない寸法 (「L」「2@1500=3000」など) は比べない。縮尺どおりに描いていない図 (ノンスケール) は合わないので、誤りとは限らない
   */
  dimNote(dims: SxfDimFact[]): SxfCheckNote | null {
    if (!dims.length) return null;
    const ts = dims.map(d => String(d.text || ''));
    return withKernels((k, put) => {
      const t = put(utf16Bytes(ts.join('')));
      k.sxf_dim_note(t.ptr, t.len / 2, put(f64Bytes(dims.flatMap((d, i) => [d.len, ts[i].length]))).ptr, dims.length);
      return notes(k)[0] ?? null;
    });
  },
  /*
   * 【追加 0.2544】属性付加機構の背景色 (作図グループの名前 $$ATRU$$番号$$背景色$$色$$R_G_B。作図した CAD の画面の地の色) を、図面確認の欄に知らせる。
   *   画面ではこの色を地にして表示する (作者の決定 2026-12-30。無ければ設定の白・黒)。
   *   text はファイルの中身 (P21 の名前は \X2\…\X0\ のまま)。無ければ null
   */
  background(text: string): { note: SxfCheckNote; color: string } | null {
    // $$ATRU$$ の所だけを 256 個ずつ部品に渡す (大きなファイルの中身を丸ごと渡さない)
    for (let at = text.indexOf(ATRU), seen = 0; at >= 0 && seen < 64;) {
      const part: string[] = [];
      for (; at >= 0 && part.length < 256; at = text.indexOf(ATRU, at + 1)) part.push(text.slice(at, at + 400));
      const r = withKernels((k, put) => { const t = put(utf16Bytes(part.join('\0'))); seen = k.sxf_background(t.ptr, t.len / 2, seen); return seen < 0 ? { note: notes(k)[0], color: '#' + (-seen - 1).toString(16).padStart(6, '0') } : null; });
      if (r) return r;
    }
    return null;
  },
  backgroundNote(text: string): SxfCheckNote | null { return SxfCheck.background(text)?.note ?? null; },
  /* 読み取りで分かる確認 (表 2 の 1・5・6・9・11・12・14・15・16) */
  atParse(f: SxfParseFacts): SxfCheckNote[] {
    const v = f.version || '';
    return withKernels((k, put) => {
      const t = put(utf16Bytes(f.layers.join('') + f.userFonts.join('') + v));
      const d = [f.sheetSeen ? 1 : 0, f.sheetW, f.sheetH, f.userColors, f.nonJis, f.vertHoriz, f.layers.length, f.userFonts.length, f.usedWidths.length, v.length,
        ...f.layers.map(s => s.length), ...f.userFonts.map(s => s.length), ...f.usedWidths];
      k.sxf_at_parse(t.ptr, t.len / 2, put(f64Bytes(d)).ptr, d.length);
      return notes(k);
    });
  },
  /*
   * 用紙に並べた後で分かる確認 (表 2 の 2・3・4・7・8・13)。ents は用紙の座標 (mm) の図形
   *  用紙外図形: 用紙の外にはみ出す図形 / 重複図形: 仕様の要素で数えた数 (dupFigures)。無ければ同じ形・同じ属性の線・円・円弧 / ショートベクトル: 長さ 0.01 mm 未満の線分 / 文字の大きさ: 0.6〜20 mm / 輪郭線・余白
   */
  afterLayout(ents: CadEntity[], sheetW: number, sheetH: number, bg = 0xffffff, patterns: Record<string, number[]> = {}, defs: CadEntity[][] = [], dupFigures?: number): SxfCheckNote[] {
    return withKernels(k => {
      k.sxf_sheet_begin(sheetW, sheetH, bg);
      const b = new FlatBuf(), ids = new Map<string, number>();
      const word = (s: string | null | undefined) => {   // 文字を部品に渡して番号にする (同じ文字は 1 度だけ渡す)
        let i = ids.get(s || '');
        if (i === undefined) {
          ids.set(s || '', i = ids.size);
          const u = utf16Bytes(s || ''), p = k.alloc8(u.length) >>> 0;
          new Uint8Array(k.memory.buffer, p, u.length).set(u);
          k.sxf_sheet_word(p, u.length / 2);
          k.free8(p, u.length);
          const pat = s && s.startsWith('SXF_USER_') ? patterns[s] : undefined;   // ユーザ定義線種の模様
          if (pat?.length) {
            const q = k.alloc8(pat.length * 8) >>> 0;
            new Float64Array(k.memory.buffer, q, pat.length).set(pat);
            k.sxf_sheet_pattern(i, q, pat.length);
            k.free8(q, pat.length * 8);
          }
        }
        return i;
      };
      // 【追加 0.14401】図形の記録を 1 つ足す。group = 定義ごとの重複の確認 (範囲は要らない。配置とそのほかの形も比べる)
      const add = (e: CadEntity, group: boolean) => {
        const p = e.properties(), c = p.color, w = p.lineWeightMm;
        let op = e instanceof CadText ? 1 : e instanceof CadLine ? 2 : e instanceof CadArc ? 3 : e instanceof CadCircle ? 4 : e instanceof CadPolyline ? 5 : 0;
        if (group) op = e instanceof CadInsert ? 6 : op === 0 || (e instanceof CadPolyline && e.verticesArr.length > 64) ? 7 : op;
        b.push(op, word(p.layerName), (c ? 1 : 0) + (w === undefined || w === null ? 0 : 2), c ? c.r : 0, c ? c.g : 0, c ? c.b : 0, word(p.lineTypeName), w ?? 0);
        let q = !group && sheetW > 0 && sheetH > 0 && !(e instanceof CadHatch && !e.boundariesArr.length) && typeof e.bounds === 'function' ? sheetBounds(e) : null;
        // 画像 (ラスタ) の枠は、一部でも用紙の中にあれば用紙の中とする (要件書 5-2 (2))
        if (q && typeof p.rasterIdx === 'number' && q.maxX >= 0 && q.minX <= sheetW && q.maxY >= 0 && q.minY <= sheetH) q = null;
        if (q) b.push(q.minX, q.minY, q.maxX, q.maxY); else b.push(NaN, NaN, NaN, NaN);
        // 文字は中身のほか、書体・配置基点・幅・間隔・傾きも同じものを重なりとする。縦書きは大きさの確認の対象外 (5-2 (13))
        if (op === 1) { const t = e as CadText; b.push(t.isVert ? NaN : t.h, t.h, t.pos.x, t.pos.y, t.rot, word(JSON.stringify([t.txt, t.style, t.ha, t.va, t.isVert, t.fitW, t.fitSp, t.oblique]))); }
        else if (op === 2) { const l = e as CadLine; b.push(l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y); }
        else if (op === 3) { const a = e as CadArc; b.push(a.centerPt.x, a.centerPt.y, a.r, a.sa, a.ea, a.isCw ? 1 : 0); }
        else if (op === 4) { const o = e as CadCircle; b.push(o.centerPt.x, o.centerPt.y, o.r); }
        else if (op === 5) {
          const pl = e as CadPolyline, v = pl.verticesArr;
          b.push(pl.closedFlag ? 1 : 0, v.length);
          b.room(v.length * 2);
          for (const x of v) { b.d[b.n++] = x.point.x; b.d[b.n++] = x.point.y; }
        } else if (op === 6) { const s = e as CadInsert; b.push(word(s.blockName()), s.pos.x, s.pos.y, s.sx, s.sy, s.rot); }
        else if (op === 7) b.push(word(JSON.stringify(e, (key, v) => (key === '_props' ? undefined : v))));
        if (b.n > 1 << 16) b.send(k, (q, n) => k.sxf_sheet_add(q, n));
      };
      for (const e of ents) add(e, false);
      b.send(k, (q, n) => k.sxf_sheet_add(q, n));
      // 重複図形は、用紙と複合図形の定義ごとに判定する (要件書 5-2 (3))
      // 【追加 0.14571】仕様の要素で数えた数 (dupFigures) があれば、描く形では数えずにそれを出す
      for (const g of dupFigures === undefined ? defs : []) {
        k.sxf_sheet_group();
        for (const e of g) add(e, true);
        b.send(k, (q, n) => k.sxf_sheet_add(q, n));
      }
      k.sxf_sheet_end();
      const out = notes(k);
      if (dupFigures !== undefined) {
        const i = out.findIndex(n => n.item === '重複図形');
        const dup: SxfCheckNote[] = dupFigures > 0 ? [{ level: 'warn', item: '重複図形', text: '同じ位置・同じ属性の図形が ' + dupFigures + ' 個あります' }] : [];
        out.splice(i < 0 ? out.length : i, i < 0 ? 0 : 1, ...dup);
      }
      return out;
    });
  },
};
