# 【追加 0.7972】ブラウザーが読めない JPEG で圧縮した TIFF (12 ビット・可逆・Adobe の印の無い CMYK) の見本と正解を作る
# (tests/unit/tiff-jpeg-7972.test.ts が使う)。
#   python tests/fixtures/tiff-jpeg-make.py      (numpy・tifffile・imagecodecs が要る。npm run fixtures がまとめて走らせる)
# できた tests/fixtures/tiff-jpeg/*.tif・*.npy.bin はリポジトリに入れない (.gitignore)。絵は決まった式で作る (乱数を使わない)。
# JPEG は imagecodecs (libjpeg-turbo 3) で作り、正解は tifffile (同じ libjpeg-turbo) で読んだ値にする
import os
import numpy as np
import tifffile
import imagecodecs

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiff-jpeg')
os.makedirs(here, exist_ok=True)
H, W, RPS = 96, 128, 32
y, x = np.mgrid[0:H, 0:W]


def strips(arr, **kw):
    for r in range(0, arr.shape[0], RPS):
        yield imagecodecs.jpeg8_encode(arr[r:r + RPS], **kw)


def no_adobe(b):
    # APP14 (Adobe) を抜く (libtiff などが書く、インクの量のままの CMYK の JPEG と同じ形にする)
    b = bytearray(b)
    i = 2
    while i + 3 < len(b):
        m, n = b[i + 1], (b[i + 2] << 8) | b[i + 3]
        if m == 0xEE:
            del b[i:i + 2 + n]
            continue
        if m == 0xDA:
            break
        i += 2 + n
    return bytes(b)


def save(name, **kw):
    p = os.path.join(here, name)
    tifffile.imwrite(p, rowsperstrip=RPS, **kw)
    return p


def answer(path):
    # 正解 (tifffile で読んだ値) を 8 ビットに縮めて RGB で置く (12 ビットは 4095 で 0〜255 に)
    with tifffile.TiffFile(path) as t:
        p = t.pages[0]
        a = p.asarray().astype(np.float64)
        if p.bitspersample > 8:
            a = np.round(a * 255 / (2 ** p.bitspersample - 1))
        if a.ndim == 2:
            a = np.stack([a, a, a], -1)
        elif a.shape[-1] == 4:   # CMYK (インクの量) → 掛け算の式
            k = 255 - a[..., 3]
            a = np.round(np.stack([(255 - a[..., c]) * k / 255 for c in range(3)], -1))
    np.clip(a, 0, 255).astype(np.uint8).tofile(path + '.rgb')


g12 = ((x * 4095) // (W - 1) + (y * 7) % 40).clip(0, 4095).astype(np.uint16)
answer(save('j12-gray.tif', data=strips(g12, level=95, bitspersample=12), shape=(H, W), dtype='uint16', bitspersample=12,
            compression='jpeg', photometric='minisblack'))

rgb12 = np.stack([g12, ((y * 4095) // (H - 1)).astype(np.uint16), np.full((H, W), 2000, np.uint16)], -1)
p = save('jll-rgb.tif', data=strips(rgb12, lossless=True, bitspersample=12, colorspace='RGB', outcolorspace='RGB'), shape=(H, W, 3),
         dtype='uint16', bitspersample=12, compression='jpeg', photometric='rgb')
with tifffile.TiffFile(p, mode='r+b') as t:   # tifffile は JPEG の RGB を YCbCr と書くので、中身どおり RGB (2) に直す
    t.pages[0].tags['PhotometricInterpretation'].overwrite(2)
answer(p)

cmyk = np.stack([((x * 255) // (W - 1)), ((y * 255) // (H - 1)), np.full((H, W), 30), np.full((H, W), 60)], -1).astype(np.uint8)
answer(save('jcmyk-noadobe.tif', data=(no_adobe(b) for b in strips(cmyk, level=95, colorspace='CMYK', outcolorspace='CMYK')),
            shape=(H, W, 4), dtype='uint8', compression='jpeg', photometric='separated'))
print('作った: 3 件 →', here)
