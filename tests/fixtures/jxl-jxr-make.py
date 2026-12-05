# 【追加 0.736】JPEG XL・JPEG XR の試験 (tests/unit/jxl-jxr.test.ts) の見本を作る。
#   python tests/fixtures/jxl-jxr-make.py      (numpy・imagecodecs が要る。imagecodecs の JPEG XL は libjxl、JPEG XR は jxrlib)
# できた tests/fixtures/jxl-jxr/* は 0.910 からリポジトリに入れていない (.gitignore)。npm run fixtures がほかの見本とまとめて作る (0.1012 で注釈を直した)。
# 絵はどれも決まった式で作る (乱数を使わない)。試験は同じ式で期待の値を作って比べる (tests/unit/jxl-jxr.test.ts の rgbAt など)。
#   R = x * 7 (0..252)、G = y * 9 (0..252)、B = 64 (左上 8×8 だけ 255)。透明は右半分 (x >= 19) を 96。
import os
import numpy as np
import imagecodecs as c

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'jxl-jxr')
os.makedirs(here, exist_ok=True)
W, H = 37, 29
y, x = np.mgrid[0:H, 0:W]
r = (x * 7).astype(np.uint8)
g = (y * 9).astype(np.uint8)
b = np.full((H, W), 64, np.uint8)
b[:8, :8] = 255
rgb = np.dstack([r, g, b])
a = np.where(x >= 19, 96, 255).astype(np.uint8)
rgba = np.dstack([r, g, b, a])
gray16 = (x * 1800 + y * 3).astype(np.uint16)
lin = ((rgb / 255.0) ** 2.2)
cmyk = np.dstack([255 - r, 255 - g, 255 - b, np.zeros((H, W), np.uint8)])

def save(name, data):
    with open(os.path.join(here, name), 'wb') as f:
        f.write(data)
    print(name, len(data), data[:12].hex())

# JPEG XL: 可逆・非可逆・透明つき・16 ビットの灰色 (箱の形になる)
save('lossless.jxl', c.jpegxl_encode(rgb, lossless=True))
save('lossy.jxl', c.jpegxl_encode(rgb, level=90))
save('rgba.jxl', c.jpegxl_encode(rgba, lossless=True))
save('gray16.jxl', c.jpegxl_encode(gray16, lossless=True))
# JPEG XR: 8 ビット RGB (可逆・非可逆)・RGBA・8/16 ビットの灰色・16 ビット RGB・CMYK (8/16)・半精度と単精度の浮動小数点・白黒
save('rgb8.jxr', c.jpegxr_encode(rgb, level=1.0))
save('rgb8-lossy.jxr', c.jpegxr_encode(rgb, level=0.7))
save('rgba8.jxr', c.jpegxr_encode(rgba, level=1.0, hasalpha=True))
save('gray8.jxr', c.jpegxr_encode(g, level=1.0))
save('gray16.jxr', c.jpegxr_encode(gray16, level=1.0))
save('rgb16.jxr', c.jpegxr_encode(rgb.astype(np.uint16) * 257, level=1.0))
save('cmyk8.jxr', c.jpegxr_encode(cmyk, level=1.0, photometric='CMYK'))
save('cmyk16.jxr', c.jpegxr_encode(cmyk.astype(np.uint16) * 257, level=1.0, photometric='CMYK'))
save('rgb-half.jxr', c.jpegxr_encode(lin.astype(np.float16), level=1.0))
save('rgb-float.jxr', c.jpegxr_encode(lin.astype(np.float32), level=1.0))
save('gray-float.jxr', c.jpegxr_encode(((g / 255.0) ** 2.2).astype(np.float32), level=1.0))
save('bw.jxr', c.jpegxr_encode(x >= 19, level=1.0))   # 右半分が True
