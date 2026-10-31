# 試験用の COPC (八分木の LAZ) を作る。python -m pip install laspy lazrs numpy のあと、python make-copc.py
# 深さ 0 に 300 点、深さ 1 の 8 つの区画に残りの 1700 点 (計 2000 点)。点形式 7 (色つき)。
import io, struct, numpy as np, laspy, lazrs, os
rng = np.random.default_rng(3)
n = 2000
h = laspy.LasHeader(point_format=7, version='1.4'); h.scales = [0.001] * 3; h.offsets = [-12000, -34000, 0]
las = laspy.LasData(h)
las.x = -12000 + rng.uniform(0, 100, n); las.y = -34000 + rng.uniform(0, 100, n); las.z = rng.uniform(0, 20, n)
las.red[:] = 200 * 256; las.green[:] = 100 * 256; las.blue[:] = 50 * 256
rl = las.header.point_format.size
raw = np.frombuffer(las.points.array.tobytes(), dtype=np.uint8).reshape(n, rl)
cx, cy, cz, half = -12000 + 50, -34000 + 50, 10, 50
xs, ys, zs = np.array(las.x), np.array(las.y), np.array(las.z)
root_idx = np.arange(300)
rest = np.arange(300, n)
cell = ((xs[rest] > cx).astype(int)) + 2 * ((ys[rest] > cy).astype(int)) + 4 * ((zs[rest] > cz).astype(int))
nodes = [((0, 0, 0, 0), root_idx)]
for c in range(8):
    idx = rest[cell == c]
    if len(idx): nodes.append(((1, c & 1, (c >> 1) & 1, (c >> 2) & 1), idx))
vlr = lazrs.LazVlr.new_for_compression(7, 0)
def compress(points):
    b = io.BytesIO(); c = lazrs.LasZipCompressor(b, vlr); c.compress_many(points.tobytes()); c.done()
    d = b.getvalue(); table = struct.unpack('<q', d[:8])[0]
    return d[8:table]
chunks = [compress(raw[idx]) for _, idx in nodes]
laszip = vlr.record_data()
vlr_total = (54 + 160) + (54 + len(laszip))
data_off = 375 + vlr_total
pos = data_off + 8
offsets = []
for ch in chunks: offsets.append(pos); pos += len(ch)
table_pos = pos
point_end = table_pos + 8
evlr_at = point_end
hier = b''.join(struct.pack('<iiiiqii', *k, o, len(ch), len(idx)) for (k, idx), o, ch in zip(nodes, offsets, chunks))
hdr = bytearray(375)
hdr[0:4] = b'LASF'; hdr[24] = 1; hdr[25] = 4
struct.pack_into('<H', hdr, 94, 375); struct.pack_into('<I', hdr, 96, data_off); struct.pack_into('<I', hdr, 100, 2)
hdr[104] = 7 | 0x80; struct.pack_into('<H', hdr, 105, rl)
for i in range(3): struct.pack_into('<d', hdr, 131 + 8 * i, 0.001); struct.pack_into('<d', hdr, 155 + 8 * i, [-12000, -34000, 0][i])
for k, (mx, mn) in enumerate([(xs.max(), xs.min()), (ys.max(), ys.min()), (zs.max(), zs.min())]):
    struct.pack_into('<dd', hdr, 179 + 16 * k, mx, mn)
struct.pack_into('<Q', hdr, 235, evlr_at); struct.pack_into('<I', hdr, 243, 1); struct.pack_into('<Q', hdr, 247, n)
def vhead(user, rid, ln): return struct.pack('<H16sHH32s', 0, user, rid, ln, b'')
info = struct.pack('<4dQQ', cx, cy, cz, half, 0) if False else struct.pack('<ddddd', cx, cy, cz, half, 1.0) + struct.pack('<QQ', 0, len(hier)) + b'\0' * (160 - 56)
hier_data_off = evlr_at + 60
info = bytearray(info); struct.pack_into('<Q', info, 40, hier_data_off); struct.pack_into('<Q', info, 48, len(hier))
out = bytes(hdr) + vhead(b'copc', 1, 160) + bytes(info) + vhead(b'laszip encoded', 22204, len(laszip)) + laszip
assert len(out) == data_off
out += struct.pack('<q', table_pos) + b''.join(chunks) + struct.pack('<II', 0, 0)
out += struct.pack('<H16sHQ32s', 0, b'copc', 1000, len(hier), b'') + hier
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'copc7.laz'), 'wb').write(out)
print(len(out), [(k, len(i)) for k, i in nodes])
