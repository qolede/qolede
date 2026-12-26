// =================================================================================================
// 【追加 0.2662】DocuWorks のページの絵 (formats/xdw/xdw-read の XdwDisplay) を canvas に描く。
/*! DocuWorks のページの描き方は EZPZ File XDW のエディタ (web/editor/app.js の path2d・fontFor・loadImages・paint、MIT、コミット dfd9896) を
 *  TypeScript に写したもの。大きさの単位は 1/100 mm で、原点は左上、y は下向き。 */
// 文字は書体を埋め込まない文書が多いので、文書に書かれた書体名 → 明朝・ゴシックの代わりの順に探す。
// =================================================================================================
import type { XdwDisplay, XdwPageData } from './xdw-read';
import { ignored } from '../../../common/ignore';
import { XDW_MEASURE_CACHE } from '../../../common/limits';
import { LoopPath } from '../../../common/loop-path';   // 【追加 0.4441】

const SANS = '"MS Gothic","MS PGothic","Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic","Noto Sans JP","Noto Sans CJK JP",sans-serif';
const SERIF = '"MS Mincho","MS PMincho","Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","Noto Serif CJK JP",serif';
const hex = (n: number) => '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');   // 色の番号を #rrggbb にする

/* 道の数の並び (0 x y = 移る、1 x y = 線、2 x1 y1 x2 y2 x y = 曲線、3 = 閉じる) を Path2D に */
// 【変更 0.4441】閉じる輪の多い道 (文字を輪郭にした図など) は LoopPath で足す (Path2D の closePath は Chrome では輪の数の二乗で遅い)
export function xdwPath(a: number[]): Path2D {
  const p = new LoopPath();
  for (let i = 0; i < a.length;) {
    const c = a[i++];
    if (c === 0) { p.moveTo(a[i], a[i + 1]); i += 2; }
    else if (c === 1) { p.lineTo(a[i], a[i + 1]); i += 2; }
    else if (c === 2) { p.bezierCurveTo(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5]); i += 6; }
    else p.closePath();
  }
  return p.done()!;
}

/* 文字の書体 (CSS の font) */
export function xdwFont(face: string, weight: number, italic: boolean, size: number): string {
  const stack = /明朝|Mincho|Serif|Times|Century/i.test(face) ? SERIF : SANS;
  const f = face ? '"' + face.replaceAll('"', '') + '",' : '';
  return (italic ? 'italic ' : '') + (weight >= 600 ? 700 : 400) + ' ' + size + 'px ' + f + stack;
}

/* ページの画像を描ける形に (読めない画像は null。そのページの他の物は描く) */
export async function xdwBitmaps(pg: XdwPageData): Promise<(ImageBitmap | null)[]> {
  const out: (ImageBitmap | null)[] = [];
  for (let k = 0; k < pg.d.images.length; k++) {
    const im = pg.d.images[k], b = pg.images[k];
    try {
      if (!b || !b.length) out.push(null);
      else if (im.k === 'jpeg') out.push(await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })));
      else if (b.length === im.w * im.h * 4) out.push(await createImageBitmap(new ImageData(new Uint8ClampedArray(b.buffer as ArrayBuffer, b.byteOffset, b.length), im.w, im.h)));
      else out.push(null);
    } catch (e) { ignored('DocuWorks のページの画像が読めない (その画像だけ描かない)', e); out.push(null); }
  }
  return out;
}

const MEASURE = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, c: string) {   // 今の書体での文字の幅 (書体と文字ごとに覚えておく)
  const key = ctx.font + '\u0000' + c;
  let w = MEASURE.get(key);
  if (w === undefined) {
    w = ctx.measureText(c).width;
    if (MEASURE.size > XDW_MEASURE_CACHE) MEASURE.clear();
    MEASURE.set(key, w);
  }
  return w;
}
// 縦書きで行の向きに回る字 (立てない字)
const TURN = new Set(Array.from('「」『』（）【】〔〕［］｛｝〈〉《》ー～〜…‥－＝→←―─'));
// 全角の字か (半角のカタカナは除く)
const isFull = (c: string) => (c.codePointAt(0) as number) >= 0x2e80 && !(c >= '｡' && c <= 'ﾟ');

/* ページの絵 d を ctx に描く。k は 1/100 mm あたりの画素 */
export function xdwPaint(ctx: CanvasRenderingContext2D, d: XdwDisplay, imgs: (ImageBitmap | null)[], k: number) {
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, d.w, d.h);
  const clips = d.clips.map(c => c.map(xdwPath));
  const minW = 0.8 / k;
  let cur = 0;
  ctx.save();
  for (const it of d.items) {
    const t = it[0];
    const clip = t === 'f' ? it[4] : t === 's' ? it[7] : t === 't' ? it[15] : it[3];
    if (clip !== cur) {
      ctx.restore(); ctx.save();
      if (clip) for (const p of clips[clip] || []) ctx.clip(p);
      cur = clip;
    }
    if (t === 'f') {
      ctx.fillStyle = hex(it[2]);
      if (it[5]) { ctx.save(); ctx.globalCompositeOperation = 'multiply'; }
      ctx.fill(xdwPath(it[1]), it[3] ? 'evenodd' : 'nonzero');
      if (it[5]) ctx.restore();
    } else if (t === 's') {
      ctx.strokeStyle = hex(it[2]);
      ctx.lineWidth = Math.max(it[3], minW);
      ctx.setLineDash(it[4]);
      ctx.lineCap = (['round', 'square', 'butt'] as CanvasLineCap[])[it[5]] || 'round';
      ctx.lineJoin = (['round', 'bevel', 'miter'] as CanvasLineJoin[])[it[6]] || 'round';
      ctx.stroke(xdwPath(it[1]));
    } else if (t === 't') {
      const [, x, y, angle, size, sx, face, weight, italic, under, strike, vert, color, text, xs] = it as [string, number, number, number, number, number, string, number, number, number, number, number, number, string, number[]];
      if (size * k < 0.6) continue;
      ctx.save();
      ctx.translate(x, y);
      if (angle) ctx.rotate(-angle * Math.PI / 180);
      if (sx && sx !== 1) ctx.scale(sx, 1);
      ctx.font = xdwFont(face, weight, !!italic, size);
      ctx.fillStyle = hex(color);
      ctx.textBaseline = 'alphabetic';
      const chars = Array.from(text);
      for (let n = 0; n < chars.length; n++) {
        const c = chars[n];
        const cx = xs.length ? xs[n] : n * size;
        const adv = xs.length > n + 1 ? xs[n + 1] - cx : 0;
        if (!vert && adv > 0) {
          // 代わりの書体の字が送りの幅より広いときは、幅に縮めて描く
          const w0 = measure(ctx, c);
          if (w0 > adv * 1.15) {
            ctx.save();
            ctx.translate(cx, 0);
            ctx.scale(adv / w0, 1);
            ctx.fillText(c, 0, 0);
            ctx.restore();
            continue;
          }
        }
        if (vert && isFull(c) && !TURN.has(c)) {
          // 縦書き: 全角の字は立てる
          ctx.save();
          ctx.translate(cx + size * 0.5, -size * 0.38);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(c, 0, 0);
          ctx.restore();
        } else ctx.fillText(c, cx, 0);
      }
      if (under || strike) {
        const w = xs.length ? (xs[xs.length - 1] + size) : chars.length * size;
        ctx.fillRect(0, under ? size * 0.12 : -size * 0.3, w, Math.max(size * 0.05, minW));
      }
      ctx.restore();
    } else if (t === 'i') {
      const img = imgs[it[1]];
      if (!img) continue;
      const m = it[2];
      ctx.save();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      if (it[4] < 1) ctx.globalAlpha = it[4];
      if (it[5]) ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(img, 0, 0, 1, 1);
      ctx.restore();
    }
  }
  ctx.restore();
}
