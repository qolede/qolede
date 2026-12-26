// =================================================================================================
// 【追加 0.17171】DVI (TeX の出力) を PDF に組み直して、PDF と同じ画面 (PDFium) で見る。変換は rust/tex (tex-wasm)。
//
// ・DVI には字の形が入っていない。欧文と数式は同梱の AMSFonts、日本語は PDFium の側の書体 (游明朝・同梱の書体) で出す。
// ・DVI は種類を別 (FileTypeConfig.dvi) にしてある。PDF のように sandbox の無い iframe (標準PDF) には入れない。PDFium で描くのは
//   ここで作った PDF だけ。
// ・画像は成果品の中のものを JPEG にして PDF に入れる。EPS など描けないものは枠と名前だけになる。
// =================================================================================================
import { DVI_FILE_BYTES, DVI_IMAGE_BYTES, DVI_IMAGE_PIXELS, DVI_IMAGES, DVI_IMAGES_BYTES } from '../../../common/limits';
import { UserError } from '../../../common/errors';
import { mbText } from '../../../common/size-text';
import { ignored } from '../../../common/ignore';
import { dviToPdf, type TexImage, type TexInfo } from './tex-wasm';
import { findTexFile, RASTER_EXTS } from './tex-files';

/* JPEG の大きさと色の数 (枠の見出し SOF から)。PDF にそのまま入れられない (CMYK・算術符号など) なら null */
export function jpegSize(u: Uint8Array): { w: number; h: number; comps: number } | null {
  if (u[0] !== 0xFF || u[1] !== 0xD8) return null;
  for (let i = 2; i + 9 < u.length;) {
    if (u[i] !== 0xFF) return null;
    const m = u[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      const comps = u[i + 9];
      const r = { h: u[i + 5] << 8 | u[i + 6], w: u[i + 7] << 8 | u[i + 8], comps };
      return m <= 0xC2 && u[i + 4] === 8 && (comps === 1 || comps === 3) && r.w && r.h ? r : null;
    }
    if (m === 0xDA || m === 0xD9) return null;
    i += 2 + (u[i + 2] << 8 | u[i + 3]);
  }
  return null;
}
async function imageOf(name: string, file: File): Promise<TexImage | null> {   // 成果品の中の画像を JPEG にする (できなければ null)
  if (file.size > DVI_IMAGE_BYTES) return null;
  try {
    const u = new Uint8Array(await file.arrayBuffer()), s = jpegSize(u);
    if (s) return { name, jpeg: u, ...s };
    if (/\.svg$/i.test(file.name)) return null;
    const bmp = await createImageBitmap(file);
    try {
      const k = Math.min(1, Math.sqrt(DVI_IMAGE_PIXELS / (bmp.width * bmp.height)));
      const cv = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
      const g = cv.getContext('2d');
      if (!g) return null;
      g.fillStyle = '#fff';   // JPEG に透明は無いので、紙の白に重ねる
      g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(bmp, 0, 0, cv.width, cv.height);
      const b = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      return { name, jpeg: new Uint8Array(await b.arrayBuffer()), w: cv.width, h: cv.height, comps: 3 };
    } finally { bmp.close(); }
  } catch (e) { ignored('読めない画像は枠と名前だけにする', e); return null; }
}

function notesOf(info: TexInfo, lost: string[]): string[] {   // 開いたときに伝えること
  const f = Number(info.flags?.[0] || 0), out: string[] = [];
  if (f & 1) out.push('DVI が途中で切れています。読めた所までを表示しています');
  if (f & 8) out.push('ページが多いため、先頭の ' + (info.pages?.[0] || '') + ' ページまでを表示しています');
  if (f & 2) out.push('PostScript で描いた図 (TikZ・PSTricks など) は表示できません');
  if (lost.length) out.push('表示できない画像があります (枠だけを出しています): ' + lost.slice(0, 3).join('、') + (lost.length > 3 ? ' ほか ' + (lost.length - 3) + ' 件' : ''));
  if (info.font?.length) out.push('同梱していない字体は似た字体で表示しています: ' + info.font.slice(0, 5).join('、') + (info.font.length > 5 ? ' ほか' : ''));
  if (f & 4) out.push('表示できない文字があります');
  return out;
}
/* DVI のファイルを PDF にする。id があれば成果品の中の画像も入れる */
export async function dviPdfOf(file: File, id: string | null, stale: () => boolean = () => false): Promise<{ blob: Blob; notes: string[]; pages: number } | null> {
  if (file.size > DVI_FILE_BYTES) throw new UserError('DVI が大きすぎます (' + mbText(DVI_FILE_BYTES) + ' まで)。');
  const u8 = new Uint8Array(await file.arrayBuffer());
  if (stale()) return null;
  let r = await dviToPdf(u8);
  const lost: string[] = [], names = r.info.image || [];
  if (id !== null && names.length) {
    const got: TexImage[] = [];
    let sum = 0;
    for (const n of names) {
      const f = got.length < DVI_IMAGES && sum < DVI_IMAGES_BYTES ? findTexFile(id, n, RASTER_EXTS) : null;
      const im = f && await imageOf(n, f.file);
      if (stale()) return null;
      if (im) { got.push(im); sum += im.jpeg.length; } else lost.push(n);
    }
    if (got.length) r = await dviToPdf(u8, got);
  }
  if (stale()) return null;
  const out = { blob: new Blob([r.pdf], { type: 'application/pdf' }), notes: notesOf(r.info, lost), pages: Number(r.info.pages?.[0] || 0) };
  if (id !== null) last = { file, pages: out.pages, notes: out.notes };
  return out;
}
let last: { file: File; pages: number; notes: string[] } | null = null;
/* 最後に表示した DVI のページ数と知らせ (属性の欄のため。別のファイルなら null) */
export const dviMade = (file: File) => last && last.file === file ? last : null;
/* DVI の見出しに TeX が書いた 1 行 (「TeX output 2026.01.02:0304」など。無ければ空) */
export async function dviHead(file: Blob): Promise<string> {
  const u = new Uint8Array(await file.slice(0, 270).arrayBuffer());
  return u[0] === 247 ? new TextDecoder().decode(u.subarray(15, 15 + u[14])).replace(/[^\x20-\x7e]/g, '').trim() : '';
}
