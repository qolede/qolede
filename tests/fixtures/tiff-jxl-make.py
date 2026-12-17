# 【追加 0.8521】JPEG XL で圧縮した TIFF (Compression 50002 = GDAL・imagecodecs、52546 = DNG 1.7) の見本と正解を作る
# (tests/unit/tiff-jxl-8521.test.ts が使う)。
#   python tests/fixtures/tiff-jxl-make.py      (numpy・tifffile・imagecodecs が要る。npm run fixtures がまとめて走らせる)
# できた tests/fixtures/tiff-jxl/*.tif・*.rgba はリポジトリに入れない (.gitignore)。絵は決まった式で作る (乱数を使わない)。
# 可逆 (distance 0) のものは元の値が正解。非可逆のものは imagecodecs (libjxl) で読んだ値が正解 (差は数まで許す)
import os
import numpy as np
import tifffile
import imagecodecs

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiff-jxl')
os.makedirs(here, exist_ok=True)
H, W = 150, 200
y, x = np.mgrid[0:H, 0:W]
rgb = np.stack([(x * 255) // (W - 1), (y * 255) // (H - 1), ((x + y) * 3) % 256], -1).astype(np.uint8)
gray = ((x * 2 + y) % 256).astype(np.uint8)
alpha = np.where((x - 100) ** 2 + (y - 75) ** 2 < 60 ** 2, 255, 40).astype(np.uint8)
g16 = ((x * 65535) // (W - 1)).astype(np.uint16)


def rgba_of(a):
    a = np.asarray(a)
    if a.dtype == np.uint16:
        a = np.round(a.astype(np.float64) * 255 / 65535).astype(np.uint8)
    if a.ndim == 2:
        a = a[..., None]
    c = a.shape[-1]
    if c == 1:
        a = np.concatenate([a, a, a, np.full(a.shape[:2] + (1,), 255, np.uint8)], -1)
    elif c == 2:
        a = np.concatenate([a[..., :1], a[..., :1], a[..., :1], a[..., 1:]], -1)
    elif c == 3:
        a = np.concatenate([a, np.full(a.shape[:2] + (1,), 255, np.uint8)], -1)
    return np.ascontiguousarray(a[..., :4])


def save(name, data, answer=None, **kw):
    p = os.path.join(here, name)
    tifffile.imwrite(p, data, **kw)
    if answer is None:
        answer = tifffile.imread(p)   # 非可逆は libjxl で読んだ値を正解に
    rgba_of(answer).tofile(p + '.rgba')


lossless = dict(compression='jpegxl', compressionargs={'distance': 0, 'effort': 3})
save('rgb-tiled.tif', rgb, rgb, tile=(64, 64), photometric='rgb', **lossless)
save('rgb-strips.tif', rgb, rgb, rowsperstrip=48, photometric='rgb', **lossless)
save('gray.tif', gray, gray, rowsperstrip=64, photometric='minisblack', **lossless)
rgba = np.concatenate([rgb, alpha[..., None]], -1)
save('rgba-tiled.tif', rgba, rgba, tile=(64, 64), photometric='rgb', extrasamples=['unassalpha'], **lossless)
save('gray16.tif', g16, g16, rowsperstrip=150, photometric='minisblack', **lossless)
save('rgb-lossy.tif', rgb, None, tile=(64, 64), photometric='rgb', compression='jpegxl', compressionargs={'distance': 1.0})
save('rgb-dng.tif', rgb, rgb, tile=(64, 64), photometric='rgb', compression='jpegxl_dng', compressionargs={'distance': 0, 'effort': 3})
print('tiff-jxl: 7 個')
