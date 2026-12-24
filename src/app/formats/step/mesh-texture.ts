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
import { takeResult, withKernels } from '../../../common/kernels';   // 【追加 0.10982】

/** 【追加 0.2281】TGA の見出しの幅 × 高さ (画素数)。見出しが短ければ 0 */
export function tgaPixels(b: Uint8Array): number {
  return withKernels((k, put) => { const d = put(b.subarray(0, 18)); return k.tga_pixels(d.ptr, d.len); });
}
/**
 * 【追加 0.2063】TGA (Truevision TGA) を RGBA の画素にする。型 1・2・3 (色の表・フルカラー・白黒) と RLE の 9・10・11、
 * 画素の深さ 8・15・16・24・32、原点 (左下が既定。記述子の bit 4 が右から、bit 5 が上から)。読めなければ null
 * 【変更 0.10982】読みは計算の部品 (rust/kernels の mesh_tex.rs の tga_pixels・tga_decode) に移した。0.10981 までの TypeScript は tests/unit/ref/mesh-10982/tga.ts
 */
export function decodeTga(b: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } | null {
  return withKernels((k, put) => {
    const d = put(b);
    const wh = k.tga_decode(d.ptr, d.len, MESH_TEXTURE_PIXELS) >>> 0;
    if (!wh) return null;
    const px = takeResult(k);
    return { width: wh >>> 16, height: wh & 0xffff, data: new Uint8ClampedArray(px.buffer, px.byteOffset, px.length) };
  });
}
const isTga = (t: MeshTexture) => /\.(tga|tpic|icb|vda|vst)$/i.test(t.name || '') || /x-tga|x-targa/i.test(t.mime || '');   // TGA の画像か

/** 貼る画像を受け取る側 (IfcGl の setTexture・maxTextureSize) */
export interface TextureSink { setTexture(i: number, src: TexImageSource, wrap: [number, number], cut: boolean): void; readonly maxTextureSize: number }
export interface TextureReport { shown: number; missing: string[]; unreadable: string[]; tooMany: number; tooBig: string[]; shrunk: number }   // 貼る画像の数え (貼れた・無い・読めない・多すぎた・大きすぎた)

const label = (t: MeshTexture, i: number) => t.name || (t.mime ? '埋め込みの画像 ' + (i + 1) + ' (' + t.mime + ')' : '埋め込みの画像 ' + (i + 1));   // 画像の呼び名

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
    } catch {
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
  const names = (a: string[]) => a.slice(0, 3).join('、') + (a.length > 3 ? ' ほか ' + (a.length - 3).toLocaleString('ja-JP') + ' 枚' : '');   // 画像の名前を 3 つまで並べ、残りは枚数にする
  if (r.shown) out.push('貼る画像 (テクスチャー) ' + r.shown.toLocaleString('ja-JP') + ' 枚を貼りました' + (r.shrunk ? ' (うち ' + r.shrunk.toLocaleString('ja-JP') + ' 枚は大きいので縮めました)' : ''));
  if (r.missing.length) out.push('貼る画像が同じフォルダに見つからないので、その面は材質の色で描きました (' + names(r.missing) + ')');
  if (r.unreadable.length) out.push('読めない画像 (DDS・KTX2 や壊れた画像など) は貼っていません (' + names(r.unreadable) + ')');
  if (r.tooBig.length) out.push('大きすぎる画像は貼っていません (' + names(r.tooBig) + ')');
  if (r.tooMany) out.push('貼る画像が多いので、' + r.tooMany.toLocaleString('ja-JP') + ' 枚は貼っていません');
  return out;
}
