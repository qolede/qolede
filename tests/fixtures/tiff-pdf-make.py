# 【追加 0.685】TIFF を PDF に包む試験 (tests/unit/tiff-pdf.test.ts・tests/regress/tiff-pdf-smoke.mjs) の見本を作る。
#   python tests/fixtures/tiff-pdf-make.py      (Pillow・tifffile・numpy・imagecodecs が要る)
# できた tests/fixtures/tiff-pdf/*.tif は 0.910 からリポジトリに入れていない (.gitignore)。npm run fixtures がほかの見本とまとめて作る (0.1012 で注釈を直した)。
# 絵はどれも決まった式で作る (乱数を使わない)。大きさは奇数にして、ストリップ・タイルの端を試す。
import os
import numpy as np
from PIL import Image
import tifffile

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiff-pdf')
os.makedirs(here, exist_ok=True)
W, H = 77, 45
y, x = np.mgrid[0:H, 0:W]
rgb = np.stack([(x * 3) % 256, (y * 5) % 256, ((x + y) * 7) % 256], axis=-1).astype(np.uint8)
gray = ((x * 3 + y * 2) % 256).astype(np.uint8)
mono = (((x // 5) + (y // 3)) % 2 == 0) | (np.abs(x - y) < 2)   # True = 黒

def p(name):
    return os.path.join(here, name)

def tw(name, data, **kw):
    tifffile.imwrite(p(name), data, metadata=None, **kw)

# ---- 白黒 (CCITT は Pillow の libtiff で) -----------------------------------------------------
def save_mono(name, compression, rows=None, white_is_zero=True, **info):
    # Pillow の "1" は 1 = 白。WhiteIsZero (ファクスの普通の向き) で書くと、黒が 1 になる
    im = Image.fromarray(~mono if not white_is_zero else mono).convert('1')
    tags = {int(k[1:]): v for k, v in info.items()}
    if white_is_zero:
        tags[262] = 0
    if rows:
        tags[278] = rows
    im.save(p(name), compression=compression, tiffinfo=tags)

save_mono('g4.tif', 'group4')
save_mono('g4-strips.tif', 'group4', rows=8)
save_mono('g4-black-is-zero.tif', 'group4', white_is_zero=False)
save_mono('g3-1d.tif', 'group3')
save_mono('g3-2d.tif', 'group3', t292=1)
save_mono('g3-2d-fill.tif', 'group3', t292=5)
save_mono('mh.tif', 'tiff_ccitt')

# ---- カラー・灰色 (tifffile) -------------------------------------------------------------------
tw('rgb-lzw.tif', rgb, compression='lzw', photometric='rgb')
tw('rgb-lzw-pred.tif', rgb, compression='lzw', predictor=True, photometric='rgb')
tw('gray-deflate.tif', gray, compression='zlib', photometric='minisblack')
tw('gray-deflate-pred.tif', gray, compression='zlib', predictor=True, photometric='minisblack')
tw('gray-packbits.tif', gray, compression='packbits', photometric='minisblack')
tw('gray-white-is-zero.tif', gray, compression='lzw', photometric='miniswhite')
tw('rgb-none.tif', rgb, photometric='rgb')
tw('rgb-rows1.tif', rgb, compression='lzw', photometric='rgb', rowsperstrip=1)
tw('rgb-none-rows1.tif', rgb, photometric='rgb', rowsperstrip=1)
tw('rgb-tiles.tif', rgb, compression='lzw', photometric='rgb', tile=(16, 32))
tw('rgb-be-deflate.tif', rgb, compression='zlib', photometric='rgb', byteorder='>')
tw('rgb-jpeg.tif', rgb, compression='jpeg', photometric='rgb')
cmyk = np.stack([(x * 3) % 256, (y * 5) % 256, ((x + y) * 2) % 256, (x * y) % 64], axis=-1).astype(np.uint8)
tw('cmyk-lzw.tif', cmyk, compression='lzw', photometric='separated')
pal = np.zeros((3, 256), np.uint16)
for i in range(256):
    pal[:, i] = [(i * 37 % 256) * 257, (255 - i) * 257, (i * 11 % 256) * 257]
tw('palette8-lzw.tif', ((x * 5 + y) % 256).astype(np.uint8), compression='lzw', photometric='palette', colormap=pal)
g16 = (x * 800 + y * 300).astype(np.uint16)
tw('gray16-be-deflate.tif', g16, compression='zlib', photometric='minisblack', byteorder='>')
tw('gray16-le-none.tif', g16, photometric='minisblack', byteorder='<')
tw('gray16-le-deflate.tif', g16, compression='zlib', photometric='minisblack', byteorder='<')   # 包めない
tw('rgb-bigtiff.tif', rgb, compression='lzw', photometric='rgb', bigtiff=True)
tw('rgb-orient6.tif', rgb, compression='lzw', photometric='rgb', extratags=[(274, 'H', 1, 6, True)])
# 複数ページ
with tifffile.TiffWriter(p('pages3.tif')) as t:
    t.write(rgb, compression='lzw', photometric='rgb', metadata=None)
    t.write(gray, compression='zlib', photometric='minisblack', metadata=None)
    t.write(rgb[::-1].copy(), compression='packbits', photometric='rgb', metadata=None)

# ---- 細い線の図 (縮めて描いたときに線が消えないかを見る。tiff-pdf-smoke.mjs) ------------------------
LW, LH = 1201, 801
ly, lx = np.mgrid[0:LH, 0:LW]
lines = (lx % 37 == 0) | (ly % 29 == 0) | (np.abs(lx * LH - ly * LW) < LW)   # True = 黒 (1 画素の線)
Image.fromarray(lines).convert('1').save(p('g4-lines.tif'), compression='group4', tiffinfo={262: 0})
lrgb = np.where(lines[..., None], np.array([200, 0, 0], np.uint8), np.array([255, 255, 240], np.uint8)).astype(np.uint8)
tw('rgb-lines-rows1.tif', lrgb, compression='lzw', photometric='rgb', rowsperstrip=1)
tw('rgb-lines.tif', lrgb, compression='lzw', photometric='rgb')

# ---- 【追加 0.687】窓で描く白黒 (tests/regress/tiff-pane-smoke.mjs) ------------------------------------------
from PIL import ImageDraw
Image.MAX_IMAGE_PIXELS = None
def g4_drawing(name, W, H, pages=1):
    ims = []
    for k in range(pages):
        im = Image.new('1', (W, H), 1)                  # 1 = 白
        d = ImageDraw.Draw(im)
        step = max(40, W // 12) + k * 17
        for x in range(0, W, step): d.line([(x, 0), (x, H)], fill=0, width=2)
        d.line([(0, 0), (W, H)], fill=0, width=3)
        d.rectangle([W // 10, H // 10, W // 10 + W // 5 * (k + 1) // pages, H // 5], fill=0)   # ページごとに違う黒い四角
        ims.append(im)
    ims[0].save(p(name), compression='group4', save_all=pages > 1, append_images=ims[1:])
g4_drawing('g4-pages3.tif', 600, 400, pages=3)
g4_drawing('g4-huge.tif', 20000, 14000)                 # 2.8 億画素 (自前の上限 1.2 億を超える)。白が多いので小さい

# 【追加 0.688】3000 万画素を超えるカラー (窓で描く)。ほぼ一色で線だけなので、Deflate で小さくなる
big = np.full((4500, 7000, 3), (230, 240, 250), np.uint8)
big[::300] = (200, 0, 0); big[:, ::400] = (0, 0, 160)
tw('rgb-big-flat.tif', big, compression='zlib', predictor=True, photometric='rgb', tile=(256, 256))

# ---- 包めないもの ----------------------------------------------------------------------------
tw('rgb-planar.tif', np.ascontiguousarray(rgb.transpose(2, 0, 1)), compression='lzw', photometric='rgb', planarconfig='separate')
rgba = np.concatenate([rgb, (x % 256).astype(np.uint8)[..., None]], axis=-1)
tw('rgba-lzw.tif', rgba, compression='lzw', photometric='rgb', extrasamples=['unassalpha'])
print('作った:', len(os.listdir(here)), '件 →', here)
