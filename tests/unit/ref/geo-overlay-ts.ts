// 【追加 0.9411】0.9401 までの写真地図の重ねの GeoTIFF の座標のタグとワールドファイルの読み (src/app/formats/geo/geo-overlay.ts の
// Affine・affineAt・WorldFile・GeoTiff。すべて TypeScript で読んでいた) を凍結したもの。rust/kernels の geo_photo.rs を使う今の版と
// 同じ結果 (値・null・例外) かを tests/unit/wasm-kernels-9411.test.ts が比べる。
// -------------------------------------------------------------------------------------------------
// 画素 → 座標 (アフィン)。u は左端から右へ、v は上端から下への画素の位置 (画素の縁で数える。中心は +0.5)
//   x = a*u + b*v + c、y = d*u + e*v + f
export interface Affine { a: number; b: number; c: number; d: number; e: number; f: number }
export const affineAt = (t: Affine, u: number, v: number): [number, number] => [t.a * u + t.b * v + t.c, t.d * u + t.e * v + t.f];

/** ワールドファイル (6 行: A・D・B・E・C・F。C・F は左上の画素の中心)。読めなければ null */
export const WorldFile = {
  /** 画像の拡張子から、ワールドファイルの拡張子の候補 (tif → tfw・tifw・tiffw、jpg → jgw・jpgw、どれも wld も) */
  exts(imgExt: string): string[] {
    const e = imgExt.toLowerCase();
    const out = [e[0] + e[e.length - 1] + 'w', e + 'w'];
    if (e === 'tif') out.push('tiffw');
    if (e === 'tiff') out.push('tifw');
    if (e === 'jpg') out.push('jpegw');
    if (e === 'jpeg') out.push('jpgw', 'jgw');
    out.push('wld');
    return Array.from(new Set(out));
  },
  parse(text: string): Affine | null {
    const v = String(text || '').replace(/^﻿/, '').trim().split(/\s+/).slice(0, 6).map(s => Number(s.replace(/[dD]/, 'e')));
    if (v.length < 6 || !v.every(Number.isFinite)) return null;
    const [A, D, B, E, C, F] = v;
    if (A * E - B * D === 0) return null;
    // 中心で数えた式を、縁で数える式に直す (u = 列 + 0.5)
    return { a: A, b: B, c: C - (A + B) / 2, d: D, e: E, f: F - (D + E) / 2 };
  }
};

// -------------------------------------------------------------------------------------------------
// GeoTIFF の座標のタグ (先頭のページだけ)。ファイル全体は読まない (ヘッダー・IFD・タグの値だけを切り出して読む)
export interface GeoTiffInfo { affine: Affine; epsg: number; geographic: boolean; pixelIsPoint: boolean; citation: string }
export const GeoTiff = {
  async read(blob: Blob): Promise<GeoTiffInfo | null> {
    const t = await GeoTiff.tags(blob);
    return t ? GeoTiff.fromTags(t) : null;
  },
  /** 先頭のページの画素の幅・高さ (タグ 256・257)。読めなければ null */
  async size(blob: Blob): Promise<[number, number] | null> {
    const t = await GeoTiff.tags(blob);
    const w = t && Array.isArray(t[256]) ? (t[256] as number[])[0] : 0, h = t && Array.isArray(t[257]) ? (t[257] as number[])[0] : 0;
    return w > 0 && h > 0 ? [w, h] : null;
  },
  /** 先頭の IFD から、幅・高さと座標のタグだけを読む */
  async tags(blob: Blob): Promise<Record<number, number[] | string> | null> {
    // ファイルの off から len バイトを読む
    const get = async (off: number, len: number) => new DataView(await blob.slice(off, off + len).arrayBuffer());
    const h = await get(0, 16);
    if (h.byteLength < 8) return null;
    const le = h.getUint8(0) === 0x49 && h.getUint8(1) === 0x49;
    if (!le && !(h.getUint8(0) === 0x4D && h.getUint8(1) === 0x4D)) return null;
    const magic = h.getUint16(2, le);
    const big = magic === 43;
    if (magic !== 42 && !big) return null;
    const ifdOff = big ? Number(h.getBigUint64(8, le)) : h.getUint32(4, le);
    if (!(ifdOff > 0 && ifdOff < blob.size)) return null;
    const cntDv = await get(ifdOff, 8);
    const n = big ? Number(cntDv.getBigUint64(0, le)) : cntDv.getUint16(0, le);
    if (!(n > 0 && n < 4096)) return null;
    const entSize = big ? 20 : 12, head = big ? 8 : 2;
    const ents = await get(ifdOff + head, n * entSize);
    const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
    const want = new Set([256, 257, 33550, 33922, 34264, 34735, 34736, 34737]);
    const tags: Record<number, number[] | string> = {};
    for (let i = 0; i < n && (i + 1) * entSize <= ents.byteLength; i++) {
      const p = i * entSize;
      const tag = ents.getUint16(p, le);
      if (!want.has(tag)) continue;
      const type = ents.getUint16(p + 2, le);
      const count = big ? Number(ents.getBigUint64(p + 4, le)) : ents.getUint32(p + 4, le);
      const sz = SIZE[type];
      if (!sz || count <= 0 || count > 1 << 16) continue;
      const bytes = sz * count;
      const inline = bytes <= (big ? 8 : 4);
      const at = inline ? 0 : big ? Number(ents.getBigUint64(p + 12, le)) : ents.getUint32(p + 8, le);
      const dv = inline ? new DataView(ents.buffer, ents.byteOffset + p + (big ? 12 : 8), bytes) : await get(at, bytes);
      if (dv.byteLength < bytes) continue;
      if (type === 2) { let s = ''; for (let k = 0; k < count; k++) { const c = dv.getUint8(k); if (c) s += String.fromCharCode(c); } tags[tag] = s; continue; }
      const out: number[] = [];
      for (let k = 0; k < count; k++) {
        const o = k * sz;
        out.push(type === 3 ? dv.getUint16(o, le) : type === 4 ? dv.getUint32(o, le) : type === 8 ? dv.getInt16(o, le) : type === 9 ? dv.getInt32(o, le) :
          type === 11 ? dv.getFloat32(o, le) : type === 12 ? dv.getFloat64(o, le) : type === 16 ? Number(dv.getBigUint64(o, le)) : type === 5 ? dv.getUint32(o, le) / (dv.getUint32(o + 4, le) || 1) : dv.getUint8(o));
      }
      tags[tag] = out;
    }
    return tags;
  },
  /** タグ (番号 → 値) から位置と座標系を決める。座標のタグが無ければ null */
  fromTags(tags: Record<number, number[] | string>): GeoTiffInfo | null {
    const num = (t: number) => (Array.isArray(tags[t]) ? tags[t] as number[] : null);
    // GeoKey の表: 見出し 4 つ (版・改訂・小改訂・キーの数) と、キーごとに 4 つ (番号・場所・数・値)
    const keys = new Map<number, number | string>();
    const dir = num(34735), dbl = num(34736), asc = typeof tags[34737] === 'string' ? tags[34737] as string : '';
    if (dir && dir.length >= 4) {
      for (let i = 0; i < dir[3] && 4 + i * 4 + 3 < dir.length; i++) {
        const [id, loc, cnt, val] = dir.slice(4 + i * 4, 8 + i * 4);
        if (loc === 0) keys.set(id, val);
        else if (loc === 34736 && dbl) keys.set(id, dbl[val]);
        else if (loc === 34737) keys.set(id, asc.slice(val, val + cnt).replace(/\|$/, ''));
      }
    }
    const pixelIsPoint = keys.get(1025) === 2;
    const sh = pixelIsPoint ? 0.5 : 0;   // 点で数える画像は、ラスターの座標 (0, 0) が左上の画素の中心
    let affine: Affine | null = null;
    const mt = num(34264), scale = num(33550), tie = num(33922);
    if (mt && mt.length >= 8) {
      affine = { a: mt[0], b: mt[1], c: mt[3] - (mt[0] + mt[1]) * sh, d: mt[4], e: mt[5], f: mt[7] - (mt[4] + mt[5]) * sh };
    } else if (scale && scale.length >= 2 && tie && tie.length >= 6) {
      const [i, j, , X, Y] = tie;
      affine = { a: scale[0], b: 0, c: X - (i + sh) * scale[0], d: 0, e: -scale[1], f: Y + (j + sh) * scale[1] };
    }
    if (!affine || ![affine.a, affine.b, affine.c, affine.d, affine.e, affine.f].every(Number.isFinite) || affine.a * affine.e - affine.b * affine.d === 0) return null;
    const model = keys.get(1024);
    const pcs = Number(keys.get(3072)) || 0, gcs = Number(keys.get(2048)) || 0;
    const geographic = model === 2 || (!pcs && !!gcs);
    const citation = [keys.get(1026), keys.get(3073), keys.get(2049)].filter(x => typeof x === 'string' && x).join(' ・ ');
    return { affine, epsg: geographic ? gcs : pcs, geographic, pixelIsPoint, citation };
  }
};

