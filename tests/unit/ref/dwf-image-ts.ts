// 【追加 0.9967】0.9966 までの src/cad-engine/dwf-image.ts をそのまま凍結した (rust/kernels の dwf_image.rs と比べる答え)。import の位置だけ直した。直さない。
// 【追加 0.1091】DWF の W2D の画像の記録 (Image) を、ブラウザーか本ビューワの TIFF の読み取りで描ける形のバイト列にする。
// W2D は画像を 10 通りの形で持つ (命令 0x02〜0x09・0x0C・0x0D、または拡張 ASCII の (Image 形 …))。
//   PNG・JPEG … そのまま
//   rgb・rgba・indexed (今の色表を引く)・mapped (記録の色表を引く)・bitonal_mapped (1 ビット) … 上の行から並んだ生の画素。PNG に包む
//   group4 … CCITT T.6 の流れ。1 ビットの TIFF (圧縮 4) に包む
//   group4x_mapped … 1 ビットの TIFF (中は T.6)。色の決まり (PhotometricInterpretation) は当てにせず、記録の色表で決め直す
//   group3x_mapped … まだ読まない (数えるだけ)
// 2 色の画像は、色表の 0 番がビット 0、1 番がビット 1 の色 (ezdwf の記録: Autodesk の書き手はどの画像にも同じ TIFF の頭を付けるので、
// 頭の色の決まりは色表と食い違うことがある)。TIFF にしたものは本ビューワの「白黒のラスタ」として、暗いほうの色の点だけを描き、地を透かす。
// 決まりは ezdwf 0.0.16 (MIT) の w2d/decoder.rs と raster.rs で確かめた。コードは写していない。
import { crc32 } from '../../../src/common/archive/crc32';
import { DWF_IMAGE_BYTES } from '../../../src/common/limits';

export interface DwfImageOut {
  /** 描く形のバイト列 (PNG・JPEG・TIFF) */
  bytes: Uint8Array;
  /** 白黒 (TIFF) のとき、点を描く色 (r, g, b)。それ以外は null */
  ink: number[] | null;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (d: Uint8Array) => PNG_SIG.every((v, i) => d[i] === v);
const isJpeg = (d: Uint8Array) => d[0] === 0xff && d[1] === 0xd8;
const isTiff = (d: Uint8Array) => (d[0] === 0x49 && d[1] === 0x49 && d[2] === 0x2a && d[3] === 0) || (d[0] === 0x4d && d[1] === 0x4d && d[2] === 0 && d[3] === 0x2a);

/** 色表 (r, g, b, a の平らな並び) の i 番 */
const mapAt = (map: number[], i: number) => map.slice(i * 4, i * 4 + 4);
/** 2 色: 色表の 0・1 番。無ければ白の地に黒 */
function twoColors(map: number[]) {
  return map.length >= 8 ? [mapAt(map, 0), mapAt(map, 1)] : [[255, 255, 255, 255], [0, 0, 0, 255]];
}
// 明るさ (×1000。白黒の 2 色の画像でどちらが黒かを決める)
const lum = (c: number[]) => c[0] * 299 + c[1] * 587 + c[2] * 114;

/** W2D の画像を描ける形にする。描けない (形が分からない・中身が合わない・大きすぎる) ときは理由を投げる */
export function dwfImageBytes(format: string, cols: number, rows: number, map: number[], data: Uint8Array): DwfImageOut {
  const f = format.trim().toLowerCase().replace(/[\s-]/g, '_');
  if (isPng(data)) return { bytes: data, ink: null };
  if (f === 'png') throw new RangeError('PNG の頭がありません');
  if (f === 'jpeg' || f === 'jpg') { if (!isJpeg(data)) throw new RangeError('JPEG の頭がありません'); return { bytes: data, ink: null }; }
  if (!(cols > 0 && rows > 0)) throw new RangeError('画素がありません');
  const px = cols * rows;
  // 中身の長さが n バイトでなければ理由を投げる
  const need = (n: number) => { if (data.length !== n) throw new RangeError('画素の数 (' + n + ' バイト) と中身 (' + data.length + ' バイト) が合いません'); };
  switch (f) {
    case 'rgb': need(px * 3); return { bytes: encodePng(cols, rows, 8, 2, null, data, cols * 3), ink: null };
    case 'rgba': need(px * 4); return { bytes: encodePng(cols, rows, 8, 6, null, data, cols * 4), ink: null };
    case 'indexed': case 'mapped': {
      need(px);
      const n = map.length >> 2;
      if (n < 1 || n > 256) throw new RangeError('色表がありません');
      for (let i = 0; i < data.length; i++) if (data[i] >= n) throw new RangeError('色表の外の色 (' + data[i] + ')');
      return { bytes: encodePng(cols, rows, 8, 3, map.slice(0, n * 4), data, cols), ink: null };
    }
    case 'bitonal': case 'bitonal_mapped': {
      const stride = (cols + 7) >> 3;
      need(stride * rows);
      return { bytes: encodePng(cols, rows, 1, 3, twoColors(map).flat(), data, stride), ink: null };
    }
    case 'group4': case 'group4x': case 'group4x_mapped': {
      const [c0, c1] = twoColors(map);
      // 暗いほうの色を「インク」にする。インクがビット 1 なら WhiteIsZero (0)、ビット 0 なら BlackIsZero (1)
      const inkIs1 = lum(c1) <= lum(c0);
      const photometric = inkIs1 ? 0 : 1;
      const ink = (inkIs1 ? c1 : c0).slice(0, 3);
      if (isTiff(data)) return { bytes: setPhotometric(data, photometric), ink };
      return { bytes: g4Tiff(cols, rows, data, photometric), ink };
    }
    default: throw new RangeError('この画像の形 (' + format + ') は描けません');
  }
}

// ---- PNG (圧縮しない deflate の塊で包む。大きさは生の画素とほぼ同じ) ------------------------------
function encodePng(w: number, h: number, depth: number, colorType: number, palette: number[] | null, raw: Uint8Array, stride: number) {
  const body = h * (stride + 1);
  const blocks = Math.max(1, Math.ceil(body / 65535));
  const total = 8 + 25 + (palette ? 12 + (palette.length >> 2) * 3 + 12 + (palette.length >> 2) : 0) + 12 + 2 + body + blocks * 5 + 4 + 12;
  if (total > DWF_IMAGE_BYTES) throw new RangeError('画像が大きすぎます');
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let p = 0;
  out.set(PNG_SIG, 0); p = 8;
  const chunk = (type: string, len: number, fill: (at: number) => void) => {
    dv.setUint32(p, len); 
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    fill(p + 8);
    dv.setUint32(p + 8 + len, crc32(out.subarray(p + 4, p + 8 + len)));
    p += 12 + len;
  };
  chunk('IHDR', 13, a => { dv.setUint32(a, w); dv.setUint32(a + 4, h); out[a + 8] = depth; out[a + 9] = colorType; });
  if (palette) {
    const n = palette.length >> 2;
    chunk('PLTE', n * 3, a => { for (let i = 0; i < n; i++) { out[a + i * 3] = palette[i * 4]; out[a + i * 3 + 1] = palette[i * 4 + 1]; out[a + i * 3 + 2] = palette[i * 4 + 2]; } });
    chunk('tRNS', n, a => { for (let i = 0; i < n; i++) out[a + i] = palette[i * 4 + 3] ?? 255; });
  }
  const idat = 2 + body + blocks * 5 + 4;
  chunk('IDAT', idat, a => {
    out[a] = 0x78; out[a + 1] = 0x01;
    // 行ごとに「filter なし」の 0 を前に付けた並びを、65535 バイトずつの無圧縮の塊にする
    let q = a + 2, left = body, s1 = 1, s2 = 0, row = 0, col = -1;
    const next = () => {
      let v: number;
      if (col < 0) v = 0; else v = raw[row * stride + col];
      if (++col >= stride) { col = -1; row++; }
      return v;
    };
    while (left > 0) {
      const n = Math.min(65535, left);
      left -= n;
      out[q] = left ? 0 : 1; out[q + 1] = n & 255; out[q + 2] = n >> 8; out[q + 3] = ~n & 255; out[q + 4] = (~n >> 8) & 255;
      q += 5;
      for (let i = 0; i < n; i++) { const v = next(); out[q++] = v; s1 = (s1 + v) % 65521; s2 = (s2 + s1) % 65521; }
    }
    dv.setUint32(q, ((s2 << 16) | s1) >>> 0);
  });
  chunk('IEND', 0, () => { /* 中身なし */ });
  return out;
}

// ---- TIFF ----------------------------------------------------------------------------------------
/** 裸の T.6 の流れを、1 枚の 1 ビットの TIFF (小さい端) に包む */
function g4Tiff(w: number, h: number, g4: Uint8Array, photometric: number) {
  if (g4.length + 256 > DWF_IMAGE_BYTES) throw new RangeError('画像が大きすぎます');
  const tags: [number, number, number][] = [[256, 4, w], [257, 4, h], [258, 3, 1], [259, 3, 4], [262, 3, photometric], [273, 4, 0], [277, 3, 1], [278, 4, h], [279, 4, g4.length]];
  const ifd = 8, dataAt = ifd + 2 + tags.length * 12 + 4;
  const out = new Uint8Array(dataAt + g4.length);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 0x2a, 0], 0);
  dv.setUint32(4, ifd, true);
  dv.setUint16(ifd, tags.length, true);
  tags.forEach(([tag, type, v], i) => {
    const a = ifd + 2 + i * 12;
    dv.setUint16(a, tag, true); dv.setUint16(a + 2, type, true); dv.setUint32(a + 4, 1, true);
    if (tag === 273) v = dataAt;
    if (type === 3) dv.setUint16(a + 8, v, true); else dv.setUint32(a + 8, v, true);
  });
  dv.setUint32(ifd + 2 + tags.length * 12, 0, true);
  out.set(g4, dataAt);
  return out;
}
/** TIFF の最初の IFD の色の決まり (262) を書き換えた写し。タグが無ければ写しをそのまま返す */
function setPhotometric(t: Uint8Array, photometric: number) {
  if (t.length > DWF_IMAGE_BYTES) throw new RangeError('画像が大きすぎます');
  const out = t.slice();
  const dv = new DataView(out.buffer);
  const le = out[0] === 0x49;
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > out.length) throw new RangeError('TIFF の IFD がありません');
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n && ifd + 2 + i * 12 + 12 <= out.length; i++) {
    const a = ifd + 2 + i * 12;
    if (dv.getUint16(a, le) !== 262) continue;
    if (dv.getUint16(a + 2, le) === 3) dv.setUint16(a + 8, photometric, le); else dv.setUint32(a + 8, photometric, le);
  }
  return out;
}
