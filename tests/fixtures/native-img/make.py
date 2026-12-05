# 【追加 0.802】ブラウザが画像の形式を表示できるかを確かめる見本 (src/app/formats/image/native-img-samples.ts) を作る (Pillow の分)。
#   python tests/fixtures/native-img/make.py <出力フォルダー>
# 絵は tests/fixtures/jxl-jxr-make.py と同じ式 (R = x * 7、G = y * 9、B = 64。左上 8 × 8 だけ B = 255)。
# 右へ赤、下へ緑が増え、左上だけ青いので、色と向き (回転・裏返し) を同時に確かめられる。
# JPEG XL は既存の見本 (tests/fixtures/jxl-jxr/lossless.jxl)、JPEG XR は WPF、HEIC は Windows の HEIF 拡張で作る (make-win.ps1)。
import os, sys
import numpy as np
from PIL import Image

W, H = 32, 24
y, x = np.mgrid[0:H, 0:W]
r = (x * 7).astype(np.uint8)
g = (y * 9).astype(np.uint8)
b = np.full((H, W), 64, np.uint8)
b[:8, :8] = 255
img = Image.fromarray(np.dstack([r, g, b]), 'RGB')
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
# TIFF は Deflate (LZW・PackBits より小さい)。JPEG 2000 は可逆 (非可逆の rates 20 では四隅の色が 39 ずれた)
img.save(os.path.join(out, 'sample.tif'), compression='tiff_adobe_deflate')
img.save(os.path.join(out, 'lossless.jp2'))
img.save(os.path.join(out, 'sample.avif'), quality=80, subsampling='4:4:4')
img.save(os.path.join(out, 'sample.bmp'))   # make-win.ps1 の元 (コミットしない)
for n in sorted(os.listdir(out)):
    print(n, os.path.getsize(os.path.join(out, n)))
