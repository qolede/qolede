// =================================================================================================
// 【追加 0.2062】3D メッシュ (glTF・GLB・OBJ) に貼る画像 (テクスチャー) を読み、IfcGl に渡す (StepView が形を描いた後に呼ぶ)。
//   ・中身はファイルの中 (GLB の bufferView・data: の URI) か、同じフォルダの画像 (OBJ の map_Kd・glTF の外の uri)。
//     同じフォルダの画像は名前で探す (formats/step/mesh-side の meshTextureFile。インターネットや PC の別の場所からは読まない)。
//   ・画像の復号はブラウザ (createImageBitmap) に任せる。PNG・JPEG・WebP・GIF・BMP・AVIF。DDS・KTX2 (Basis) は読めない。
//     【追加 0.2063】ブラウザが読めない TGA (3ds Max などの 3DS・FBX・OBJ がよく使う) は自前で読む (decodeTga。three.js の TGALoader (MIT) の
//     読み方を Truevision の TGA 2.0 の決まりと照らして書いたもの)。
//     画像の向き (EXIF の回転) は使わない (three.js の読み取りも同じ。テクスチャーの座標は画素の並びのままで決まっているため)。
//   ・大きさ: 1 つのファイルは MESH_TEXTURE_BYTES まで、数は MESH_TEXTURES まで。一辺は MESH_TEXTURE_SIDE と GPU の上限の小さい方まで縮め、
//     画素の合計が MESH_TEXTURE_PIXELS を超えるときはさらに縮める (写真測量の OBJ は 8192 画素の画像を何枚も持つことがある)。
// =================================================================================================
import type { MeshTexture } from '../../../mesh/types';
import { MESH_TEXTURE_BYTES, MESH_TEXTURE_PIXELS, MESH_TEXTURE_SIDE, MESH_TEXTURES } from '../../../common/limits';

/**
 * 【追加 0.2063】TGA (Truevision TGA) を RGBA の画素にする。型 1・2・3 (色の表・フルカラー・白黒) と RLE の 9・10・11、
 * 画素の深さ 8・15・16・24・32、原点 (左下が既定。記述子の bit 4 が右から、bit 5 が上から)。読めなければ null
 */
/** 【追加 0.2281】TGA の見出しの幅 × 高さ (画素数)。見出しが短ければ 0 */
export function tgaPixels(b: Uint8Array): number {
  return b.length < 18 ? 0 : (b[12] | b[13] << 8) * (b[14] | b[15] << 8);
}
// TGA を RGBA にする (色の表・RLE・上下の向きに対応)。読めなければ null
export function decodeTga(b: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (b.length < 18) return null;
  const idLen = b[0], cmType = b[1], type = b[2];
  const cmFirst = b[3] | b[4] << 8, cmLen = b[5] | b[6] << 8, cmDepth = b[7];
  const w = b[12] | b[13] << 8, h = b[14] | b[15] << 8, depth = b[16], desc = b[17];
  const base = type & ~8, rle = (type & 8) !== 0;
  if (![1, 2, 3].includes(base) || !w || !h || w * h > MESH_TEXTURE_PIXELS) return null;
  if (base === 1 && (cmType !== 1 || (depth !== 8 && depth !== 16))) return null;
  if (base === 2 && ![15, 16, 24, 32].includes(depth)) return null;
  if (base === 3 && depth !== 8 && depth !== 16) return null;
  const alphaBits = desc & 15;
  let p = 18 + idLen;
  // 色の表 (型 1)
  let pal: Uint8Array | null = null;
  if (cmType === 1) {
    const cb = Math.ceil(cmDepth / 8);
    if (![2, 3, 4].includes(cb) || p + cmLen * cb > b.length) return null;
    if (base === 1) {
      pal = new Uint8Array(cmLen * 4);
      for (let i = 0; i < cmLen; i++) {
        const o = p + i * cb;
        rgbaOf(b, o, cb === 2 ? 16 : cb * 8, pal, i * 4, alphaBits);
      }
    }
    p += cmLen * cb;
  }
  const pb = base === 3 && depth === 16 ? 2 : Math.ceil(depth / 8);   // 1 画素のバイト数
  const n = w * h, px = new Uint8Array(n * pb);
  if (!rle) {
    if (p + n * pb > b.length) return null;
    px.set(b.subarray(p, p + n * pb));
  } else {
    let k = 0;
    while (k < n) {
      if (p >= b.length) return null;
      const c = b[p++], cnt = (c & 127) + 1;
      if (k + cnt > n) return null;
      if (c & 128) {
        if (p + pb > b.length) return null;
        for (let i = 0; i < cnt; i++) px.set(b.subarray(p, p + pb), (k + i) * pb);
        p += pb;
      } else {
        if (p + cnt * pb > b.length) return null;
        px.set(b.subarray(p, p + cnt * pb), k * pb);
        p += cnt * pb;
      }
      k += cnt;
    }
  }
  const out = new Uint8ClampedArray(n * 4), tmp = new Uint8Array(4);
  const right = (desc & 16) !== 0, top = (desc & 32) !== 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * pb;
    if (base === 1) {
      const idx = (pb === 2 ? px[s] | px[s + 1] << 8 : px[s]) - cmFirst;
      if (pal && idx >= 0 && idx < cmLen) { tmp[0] = pal[idx * 4]; tmp[1] = pal[idx * 4 + 1]; tmp[2] = pal[idx * 4 + 2]; tmp[3] = pal[idx * 4 + 3]; } else tmp.fill(0);
    } else if (base === 3) { tmp[0] = tmp[1] = tmp[2] = px[s]; tmp[3] = pb === 2 && alphaBits ? px[s + 1] : 255; }
    else rgbaOf(px, s, depth, tmp, 0, alphaBits);
    const dx = right ? w - 1 - x : x, dy = top ? y : h - 1 - y;
    out.set(tmp, (dy * w + dx) * 4);
  }
  return { width: w, height: h, data: out };
}
/** 色の 1 つ (BGR の順。15・16 ビットは 5 ビットずつ、32 ビットは 4 つ目が α) を RGBA にする。α のビットが記述子に無ければ不透明 */
function rgbaOf(src: Uint8Array, o: number, bits: number, dst: Uint8Array, d: number, alphaBits: number) {
  if (bits === 15 || bits === 16) {
    const v = src[o] | src[o + 1] << 8;
    dst[d] = (v >> 10 & 31) * 255 / 31 | 0; dst[d + 1] = (v >> 5 & 31) * 255 / 31 | 0; dst[d + 2] = (v & 31) * 255 / 31 | 0;
    dst[d + 3] = bits === 16 && alphaBits ? (v & 0x8000 ? 255 : 0) : 255;
  } else {
    dst[d] = src[o + 2]; dst[d + 1] = src[o + 1]; dst[d + 2] = src[o];
    dst[d + 3] = bits === 32 && alphaBits ? src[o + 3] : 255;
  }
}
const isTga = (t: MeshTexture) => /\.(tga|tpic|icb|vda|vst)$/i.test(t.name || '') || /x-tga|x-targa/i.test(t.mime || '');

/** 貼る画像を受け取る側 (IfcGl の setTexture・maxTextureSize) */
export interface TextureSink { setTexture(i: number, src: TexImageSource, wrap: [number, number], cut: boolean): void; readonly maxTextureSize: number }
export interface TextureReport { shown: number; missing: string[]; unreadable: string[]; tooMany: number; tooBig: string[]; shrunk: number }

const label = (t: MeshTexture, i: number) => t.name || (t.mime ? '埋め込みの画像 ' + (i + 1) + ' (' + t.mime + ')' : '埋め込みの画像 ' + (i + 1));

/** 縮める倍率 (1 以下): 一辺の上限と、残りの画素の枠に収める */
export function textureScale(w: number, h: number, side: number, budget: number): number {
  if (!(w > 0 && h > 0)) return 0;
  let k = Math.min(1, side / Math.max(w, h));
  if (w * h * k * k > budget) k = Math.sqrt(Math.max(0, budget) / (w * h));
  return k;
}

/** 画像を読んで渡す。ok が偽になったら途中でやめる。返すのは知らせの材料 */
export async function loadMeshTextures(list: MeshTexture[], sink: TextureSink, find: ((name: string) => Blob | null) | null, ok: () => boolean): Promise<TextureReport> {
  const rep: TextureReport = { shown: 0, missing: [], unreadable: [], tooMany: Math.max(0, list.length - MESH_TEXTURES), tooBig: [], shrunk: 0 };
  const side = Math.min(MESH_TEXTURE_SIDE, sink.maxTextureSize || MESH_TEXTURE_SIDE);
  let budget = MESH_TEXTURE_PIXELS;
  for (let i = 0; i < Math.min(list.length, MESH_TEXTURES); i++) {
    if (!ok()) return rep;
    const t = list[i];
    let blob: Blob | null = null;
    if (t.bytes && t.bytes.length) blob = new Blob([t.bytes as BlobPart], t.mime ? { type: t.mime } : {});
    else if (t.name && find) blob = find(t.name);
    if (!blob) { rep.missing.push(label(t, i)); continue; }
    if (blob.size > MESH_TEXTURE_BYTES) { rep.tooBig.push(label(t, i)); continue; }
    let bmp: ImageBitmap | null = null;
    try {
      // 【追加 0.2063】TGA は自前で画素にしてから (ブラウザは読めない)
      let src: Blob | ImageData = blob;
      if (isTga(t)) {
        const tb = new Uint8Array(await blob.arrayBuffer());
        // 【追加 0.2281】画素数が上限 (MESH_TEXTURE_PIXELS) を超える TGA は、読めない画像でなく大きすぎる画像として知らせる (decodeTga はどちらも null。
        //   0.2261 までは「読めない画像 (DDS・KTX2 や壊れた画像など)」と出た。47 回目のレビューの見送りの見直し。48 回目のレビュー R3)
        if (tgaPixels(tb) > MESH_TEXTURE_PIXELS) { rep.tooBig.push(label(t, i)); continue; }
        const g = decodeTga(tb);
        if (!g) throw new Error('TGA');
        src = new ImageData(g.data as Uint8ClampedArray<ArrayBuffer>, g.width, g.height);
      }
      bmp = await createImageBitmap(src, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const k = textureScale(bmp.width, bmp.height, side, budget);
      if (k < 1) {
        const w = Math.max(1, Math.floor(bmp.width * k)), h = Math.max(1, Math.floor(bmp.height * k));
        if (w < 16 || h < 16) { bmp.close(); bmp = null; rep.tooBig.push(label(t, i)); continue; }
        const small = await createImageBitmap(src, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
        bmp.close();
        bmp = small;
        rep.shrunk++;
      }
      if (!ok()) { bmp.close(); return rep; }
      budget -= bmp.width * bmp.height;
      sink.setTexture(i, bmp, t.wrap || [10497, 10497], !!t.cut);
      rep.shown++;
    } catch (e) {
      rep.unreadable.push(label(t, i));
    } finally {
      bmp?.close();
    }
  }
  return rep;
}

/** 知らせの文 (帯に出す) */
export function textureNotes(r: TextureReport): string[] {
  const out: string[] = [];
  const names = (a: string[]) => a.slice(0, 3).join('、') + (a.length > 3 ? ' ほか ' + (a.length - 3).toLocaleString('ja-JP') + ' 枚' : '');
  if (r.shown) out.push('貼る画像 (テクスチャー) ' + r.shown.toLocaleString('ja-JP') + ' 枚を貼りました' + (r.shrunk ? ' (うち ' + r.shrunk.toLocaleString('ja-JP') + ' 枚は大きいので縮めました)' : ''));
  if (r.missing.length) out.push('貼る画像が同じフォルダに見つからないので、その面は材質の色で描きました (' + names(r.missing) + ')');
  if (r.unreadable.length) out.push('読めない画像 (DDS・KTX2 や壊れた画像など) は貼っていません (' + names(r.unreadable) + ')');
  if (r.tooBig.length) out.push('大きすぎる画像は貼っていません (' + names(r.tooBig) + ')');
  if (r.tooMany) out.push('貼る画像が多いので、' + r.tooMany.toLocaleString('ja-JP') + ' 枚は貼っていません');
  return out;
}
