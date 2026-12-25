# 【追加 0.12102】試験用の ZIP (BZip2・LZMA・Zstandard・XZ・PPMd) を作る。中身は作りもの。pip install pyppmd zstandard
# python3 tests/fixtures/zip-methods-make.py → tests/fixtures/zip-methods/*.zip
import base64, bz2, lzma, os, struct, zlib, random
import pyppmd, zstandard

random.seed(12102)
words = ['成果品', '図面', '打合せ記録', '測量', '写真', 'ABC', '123', '\r\n', '、', ' ']
data = ''.join(random.choice(words) for _ in range(1500)).encode('utf-8')

def lzma_zip(d):
    dict_size = 1 << 16
    c = lzma.LZMACompressor(lzma.FORMAT_RAW, filters=[{'id': lzma.FILTER_LZMA1, 'dict_size': dict_size, 'lc': 3, 'lp': 0, 'pb': 2}])
    body = c.compress(d) + c.flush()
    return struct.pack('<BBHBI', 9, 20, 5, (2 * 5 + 0) * 9 + 3, dict_size) + body

def ppmd_zip(d, order=8, mem_mb=16, restore=0):
    e = pyppmd.Ppmd8Encoder(order, mem_mb << 20, restore)
    return struct.pack('<H', (order - 1) | ((mem_mb - 1) << 4) | (restore << 12)) + e.encode(d) + e.flush()

methods = {'bzip2': (12, bz2.compress(data)), 'lzma': (14, lzma_zip(data)), 'zstd': (93, zstandard.ZstdCompressor(level=9).compress(data)),
           'xz': (95, lzma.compress(data, format=lzma.FORMAT_XZ, preset=6)), 'ppmd': (98, ppmd_zip(data))}
# 【追加 0.12181】区切り (frame) が 2 つと読み飛ばす区切りのある Zstandard、流れが 2 つの BZip2 (並列に圧縮する道具の形)、乱数の大きな中身 (塊が大きい)
half = len(data) // 2
zc = lambda d: zstandard.ZstdCompressor(level=9).compress(d)
methods['zstd2'] = (93, struct.pack('<II', 0x184D2A50, 4) + b'skip' + zc(data[:half]) + zc(data[half:]))
methods['bzip22'] = (12, bz2.compress(data[:half]) + bz2.compress(data[half:]))
lines = ['// 【追加 0.12102】tests/fixtures/zip-methods-make.py が作った ZIP (中身は作りもの)。手で直さない']
def emit(name, b):
    lines.append("export const %s = '%s';" % (name, base64.b64encode(b).decode()))
emit('plain', data)
for name, (method, body) in methods.items():
    fn = (name + '.txt').encode()
    flags = 2 if method == 14 else 0   # LZMA は終わりの印あり
    head = struct.pack('<IHHHHHIIIHH', 0x04034b50, 63, flags, method, 0, 0x5B99, zlib.crc32(data), len(body), len(data), len(fn), 0) + fn
    cd = struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 63, 63, flags, method, 0, 0x5B99, zlib.crc32(data), len(body), len(data), len(fn), 0, 0, 0, 0, 0, 0) + fn
    end = struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 1, 1, len(cd), len(head) + len(body), 0)
    emit(name, head + body + cd + end)
with open(os.path.join(os.path.dirname(__file__), '..', 'unit', 'ref', 'zip-methods-data.ts'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(lines) + '\n')
