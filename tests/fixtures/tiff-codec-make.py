# 【追加 0.12651】ZSTD・LZMA・PNG・CCITT (語の境界)・JPEG 2000・LERC・PixarLog・SGILog で圧縮した TIFF と、複素数の値の TIFF の見本と正解を作る
# (tests/unit/tiff-codec-12651.test.ts が使う)。
#   python tests/fixtures/tiff-codec-make.py      (numpy・tifffile・imagecodecs・pillow と libtiff が要る。npm run fixtures がまとめて走らせる)
# できた tests/fixtures/tiff-codec/ はリポジトリに入れない (.gitignore)。絵は決まった式で作る (乱数を使わない)。
# 正解は「ほかの実装 (imagecodecs・libtiff) で読んだ値を無圧縮で書いた TIFF」(名前.ref.tif) か、libtiff の表示用の RGBA (名前.rgba)
import ctypes
import ctypes.util
import os
import numpy as np
import tifffile
import imagecodecs
from PIL import Image

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiff-codec')
os.makedirs(here, exist_ok=True)
H, W = 150, 200
y, x = np.mgrid[0:H, 0:W]
noise = (x * 7919 + y * 104729 + x * y * 31) % 251
rgb = np.stack([(x * 255) // (W - 1), (y * 255) // (H - 1), ((x + y) * 3) % 256], -1).astype(np.uint8)
gray = ((x * 2 + y) % 256).astype(np.uint8)
smooth = (128 + 60 * np.sin(x / 17.0) + 50 * np.cos(y / 11.0) + noise % 5).astype(np.uint8)
alpha = np.where((x - 100) ** 2 + (y - 75) ** 2 < 60 ** 2, 255, 0).astype(np.uint8)
g16 = ((x * 65535) // (W - 1) + noise).clip(0, 65535).astype(np.uint16)
i16 = (x * 100 - y * 90 + noise).astype(np.int16)
i32 = (x * 100000 - y * 90000 + noise).astype(np.int32)
f32 = (np.sin(x / 23.0) * 100 + y * 0.5 + noise * 0.001).astype(np.float32)
f64 = f32.astype(np.float64) * 1.000001
fnan = f32.copy()
fnan[(x - 60) ** 2 + (y - 50) ** 2 < 30 ** 2] = np.nan
names = []


def out(name):
    names.append(name)
    return os.path.join(here, name + '.tif')


def save(name, data, ref=None, photometric=None, **kw):
    p = out(name)
    ph = photometric or ('rgb' if data.ndim == 3 and data.shape[-1] in (3, 4) else 'minisblack')
    tifffile.imwrite(p, data, photometric=ph, **kw)
    if ref is None:
        ref = tifffile.imread(p)
    rk = {k: v for k, v in kw.items() if k == 'extrasamples'}
    tifffile.imwrite(p[:-4] + '.ref.tif', np.ascontiguousarray(ref), photometric=ph, **rk)


save('zstd-rgb', rgb, rgb, compression='zstd', predictor=True, rowsperstrip=40)
save('zstd-u16-tiled', g16, g16, compression='zstd', tile=(64, 64))
save('lzma-rgb', rgb, rgb, compression='lzma', predictor=True, tile=(64, 64))
save('lzma-f32', f32, f32, compression='lzma', predictor=3)
save('png-rgb', rgb, rgb, compression='png', tile=(64, 64))
save('png-gray', gray, gray, compression='png', rowsperstrip=50)

p = out('ccittrlew')
bw = Image.fromarray(np.where(((x // 9 + y // 7) % 2 == 0) | ((x - 100) ** 2 + (y - 70) ** 2 < 900), 255, 0).astype(np.uint8)).convert('1')
bw.save(p, compression='tiff_raw_16')
bw.save(p[:-4] + '.ref.tif')

lossless = dict(compression='jpeg2000', compressionargs={'level': 0, 'reversible': True, 'codecformat': 'j2k'})
save('jp2k-rgb-tiled', rgb, rgb, tile=(64, 64), **lossless)
save('jp2k-gray16', g16, g16, **lossless)
save('jp2k-jp2', gray, gray, compression='jpeg2000', compressionargs={'level': 0, 'reversible': True, 'codecformat': 'jp2'})
# Aperio の 33003: Y・Cb・Cr をそのまま (成分の間の変換なしで) 持つ JPEG 2000
ycc = np.stack([smooth, 255 - smooth // 2, gray // 2 + 60], -1).astype(np.uint8)
j = imagecodecs.jpeg2k_encode(ycc, level=0, reversible=True, mct=False, codecformat='j2k', colorspace='srgb')
p = out('jp2k-aperio-ycc')
tifffile.imwrite(p, iter([j]), shape=ycc.shape, dtype=np.uint8, photometric='rgb', compression=33003, tile=(H + 10, W + 8) if False else None, rowsperstrip=H)
Y, Cb, Cr = [ycc[..., i].astype(np.float64) for i in range(3)]
Cb -= 128
Cr -= 128
tifffile.imwrite(p[:-4] + '.ref.tif', np.floor(np.stack([Y + 1.402 * Cr, Y - 0.344136 * Cb - 0.714136 * Cr, Y + 1.772 * Cb], -1).clip(0, 255) + 0.5).astype(np.uint8), photometric='rgb')

L = dict(compression='lerc')
save('lerc-u8-rgb', rgb, planarconfig='contig', **L)
save('lerc-u8-huffman', smooth, **L)
save('lerc-u8-noise', noise.astype(np.uint8), tile=(64, 64), **L)
save('lerc-rgba', np.concatenate([rgb, alpha[..., None]], -1), extrasamples=['unassalpha'], planarconfig='contig', **L)
save('lerc-u16', g16, tile=(64, 64), **L)
save('lerc-i16', i16, rowsperstrip=64, **L)
save('lerc-i32', i32, **L)
save('lerc-f32', f32, **L)
save('lerc-f64', f64, **L)
save('lerc-f32-nan', fnan, ref=fnan, **L)
save('lerc-f32-maxz', f32, compression='lerc', compressionargs={'level': 0.05}, tile=(64, 64))
save('lerc-f32-rgb', np.stack([f32, f32 * 2, -f32], -1), planarconfig='contig', **L)
save('lerc-planar', rgb.transpose(2, 0, 1), planarconfig='separate', photometric='rgb', ref=rgb, **L)
save('lerc-deflate', g16, compression='lerc', compressionargs={'compression': 'deflate'})
save('lerc-zstd', f32, compression='lerc', compressionargs={'compression': 'zstd'})
save('lerc-const', np.full((H, W), 77, np.uint8), **L)

# 複素数 (大きさを表示する)
c64 = (f32 + 1j * (x - y)).astype(np.complex64)
for name, c in (('complex64', c64), ('complex128', c64.astype(np.complex128))):
    save(name, c, np.abs(c).astype(np.float32), compression='zlib' if name == 'complex128' else None)
pair = np.stack([i16, (x * 3).astype(np.int16)], -1)
p = out('complex-int16')
tifffile.imwrite(p, pair.reshape(-1).view(np.int32).reshape(H, W), photometric='minisblack')
with tifffile.TiffFile(p, mode='r+b') as t:
    t.pages[0].tags['SampleFormat'].overwrite(5)
tifffile.imwrite(p[:-4] + '.ref.tif', np.hypot(pair[..., 0].astype(np.float64), pair[..., 1]).astype(np.float32), photometric='minisblack')

# SGILog (LogL・LogLuv)。imagecodecs は書けないので libtiff で書き、libtiff の表示用の RGBA を正解にする
lib = ctypes.CDLL(ctypes.util.find_library('tiff'))
lib.TIFFOpen.restype = ctypes.c_void_p
lib.TIFFOpen.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
for f in (lib.TIFFClose, lib.TIFFSetField, lib.TIFFWriteEncodedStrip, lib.TIFFReadRGBAImageOriented, lib.TIFFReadEncodedStrip):
    f.restype = ctypes.c_int
lib.TIFFClose.argtypes = [ctypes.c_void_p]
lib.TIFFWriteEncodedStrip.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_ssize_t]
lib.TIFFReadEncodedStrip.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_ssize_t]
lib.TIFFReadRGBAImageOriented.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_int, ctypes.c_int]


def sgilog(name, data, comp, photometric):
    p = out(name)
    t = lib.TIFFOpen(p.encode(), b'w')
    assert t
    spp = 1 if data.ndim == 2 else 3
    put = lambda tag, v: lib.TIFFSetField(ctypes.c_void_p(t), ctypes.c_uint32(tag), ctypes.c_int(v))
    for tag, v in ((256, W), (257, H), (277, spp), (258, 16), (284, 1), (262, photometric), (259, comp), (278, 40), (65560, 0)):
        assert put(tag, v) == 1, (name, tag)
    for i in range(0, H, 40):
        strip = np.ascontiguousarray(data[i:i + 40], np.float32)
        assert lib.TIFFWriteEncodedStrip(t, i // 40, strip.ctypes.data, strip.nbytes) > 0
    lib.TIFFClose(t)
    t = lib.TIFFOpen(p.encode(), b'r')
    raster = np.zeros((H, W), np.uint32)
    assert lib.TIFFReadRGBAImageOriented(t, W, H, raster.ctypes.data, 1, 1) == 1
    lib.TIFFClose(t)
    raster.view(np.uint8).tofile(p[:-4] + '.rgba')


Ylum = (x / (W - 1.0)) ** 2 * 1.1
xyz = np.stack([Ylum * (0.6 + 0.8 * y / H), Ylum, Ylum * (1.4 - 0.8 * y / H)], -1)
sgilog('sgilog-logl', Ylum, 34676, 32844)
sgilog('sgilog-logluv', xyz, 34676, 32845)
sgilog('sgilog-logluv24', xyz, 34677, 32845)


# PixarLog。imagecodecs は書けないので libtiff で書き、libtiff で読んだ値を正解にする
def pixarlog(name, data, sampleformat, datafmt, ref=None):
    p = out(name)
    spp = 1 if data.ndim == 2 else data.shape[-1]
    ph = 2 if spp == 3 else 1
    t = lib.TIFFOpen(p.encode(), b'w')
    put = lambda tag, v: lib.TIFFSetField(ctypes.c_void_p(t), ctypes.c_uint32(tag), ctypes.c_int(v))
    for tag, v in ((256, W), (257, H), (277, spp), (258, data.itemsize * 8), (339, sampleformat), (284, 1), (262, ph), (259, 32909), (278, 40), (65549, datafmt)):
        assert put(tag, v) == 1, (name, tag)
    for i in range(0, H, 40):
        strip = np.ascontiguousarray(data[i:i + 40])
        assert lib.TIFFWriteEncodedStrip(t, i // 40, strip.ctypes.data, strip.nbytes) > 0
    lib.TIFFClose(t)
    t = lib.TIFFOpen(p.encode(), b'r')
    assert put(65549, datafmt) == 1
    back = np.zeros_like(data)
    for i in range(0, H, 40):
        part = np.zeros_like(data[i:i + 40])
        assert lib.TIFFReadEncodedStrip(t, i // 40, part.ctypes.data, part.nbytes) == part.nbytes
        back[i:i + 40] = part
    lib.TIFFClose(t)
    # 灰色の 16 ビット・float は libtiff の読みが左端の列で乱れるので、書く前の値を正解にする (対数の符号なので少しの差は許す)
    tifffile.imwrite(p[:-4] + '.ref.tif', back if ref is None else ref, photometric='rgb' if spp == 3 else 'minisblack')


pixarlog('pixarlog-u8', rgb, 1, 0)
pixarlog('pixarlog-u16', g16, 1, 4, ref=g16)
unit = (np.abs(f32) / 200).astype(np.float32)
pixarlog('pixarlog-f32', unit, 3, 5, ref=unit)

# 画面の煙試験 (tests/regress/tiff-codec-smoke.mjs) の正解 (RGBA)
for name, a in (('png-rgb', rgb), ('png-gray', gray), ('jp2k-rgb-tiled', rgb), ('zstd-rgb', rgb), ('lerc-u8-rgb', rgb)):
    a = a if a.ndim == 3 else np.stack([a] * 3, -1)
    np.ascontiguousarray(np.concatenate([a, np.full((H, W, 1), 255, np.uint8)], -1)).tofile(os.path.join(here, name + '.rgba'))

print('tiff-codec: %d 個' % len(names))
