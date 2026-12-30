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
// 【変更 0.9967】画素の並びを PNG・TIFF にする所 (色表の確かめ・PNG の無圧縮の塊と CRC・Adler-32・T.6 を包む TIFF・色の決まりの書き換え) は
// rust/kernels の cad/dwf/image.rs (0.9966 までの TypeScript を写したもの。前の版は tests/unit/ref/dwf-image-ts.ts)。ここは形の名前を整えて番号にし、
// 誤りの文を作るだけ。幅・高さが整数でない生の画素は描かない (「画素がありません」。0.9966 までは小数のまま並べた)。
import { DWF_IMAGE_BYTES } from '../../common/limits';
import { kernelsF64, takeResult, withKernels } from '../../common/wasm/kernels';

export interface DwfImageOut {   // 描ける形にした画像
  /* 描く形のバイト列 (PNG・JPEG・TIFF) */
  bytes: Uint8Array;
  /* 白黒 (TIFF) のとき、点を描く色 (r, g, b)。それ以外は null */
  ink: number[] | null;
}

/* 形の名前 (整えたもの) から部品の番号 (cad/dwf/image.rs) */
const KIND: Record<string, number> = { png: 1, jpeg: 2, jpg: 2, rgb: 3, rgba: 4, indexed: 5, mapped: 5, bitonal: 6, bitonal_mapped: 6, group4: 7, group4x: 7, group4x_mapped: 7 };

/* W2D の画像を描ける形にする。描けない (形が分からない・中身が合わない・大きすぎる) ときは理由を投げる */
export function dwfImageBytes(format: string, cols: number, rows: number, map: number[], data: Uint8Array): DwfImageOut {
  const f = format.trim().toLowerCase().replace(/[\s-]/g, '_');
  const kind = Object.hasOwn(KIND, f) ? KIND[f] : 0;
  const r = withKernels((k, put) => {
    const m = put(new Uint8Array(new Float64Array(map).buffer)), d = put(data);
    const code = k.dwf_image(kind, cols, rows, m.ptr, map.length, d.ptr, d.len, DWF_IMAGE_BYTES);
    const v = Array.from(kernelsF64(k));
    k.f64_free();
    return { code, v, bytes: code === 1 || code === 2 ? takeResult(k) : null };
  });
  switch (r.code) {
    case 0: return { bytes: data, ink: null };
    case 1: return { bytes: r.bytes!, ink: null };
    case 2: return { bytes: r.bytes!, ink: r.v };
    case -1: throw new RangeError('PNG の頭がありません');
    case -2: throw new RangeError('JPEG の頭がありません');
    case -3: throw new RangeError('画素がありません');
    case -4: throw new RangeError('画素の数 (' + r.v[0] + ' バイト) と中身 (' + r.v[1] + ' バイト) が合いません');
    case -5: throw new RangeError('色表がありません');
    case -6: throw new RangeError('色表の外の色 (' + r.v[0] + ')');
    case -7: throw new RangeError('画像が大きすぎます');
    case -8: throw new RangeError('TIFF の IFD がありません');
    case -9: throw new RangeError('Offset is outside the bounds of the DataView');
    default: throw new RangeError('この画像の形 (' + format + ') は描けません');
  }
}
