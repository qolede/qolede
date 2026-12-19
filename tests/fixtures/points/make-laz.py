# 【追加 0.10011】LAZ の展開 (rust/laszip = laz-rs) を laz-perf (tests/unit/ref/lazperf) と比べる見本を作る。
#   python -m pip install laspy lazrs numpy のあと、python make-laz.py 出力フォルダー
# 点形式 0〜10 (波形の 4・5・9・10 も)・LAS 1.2〜1.4・余分なバイト (extra bytes)・塊の大きさ (既定の 50000・小さい 1000)・
# 塊の表が無いもの (表の位置を -1 にしたもの) を作る。plain/ に同じ点の LAS も置く。塊の点の数が変わるもの (COPC) は make-copc.py。乱数の種は固定。見本はリポジトリに入れない。
import io, os, struct, sys
import numpy as np, laspy, lazrs

out = sys.argv[1] if len(sys.argv) > 1 else 'laz-corpus'
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(10011)

def make(pf, ver, n, extra=0, chunk=None, name=None, notable=False, rgb8=False):
    h = laspy.LasHeader(point_format=pf, version=ver)
    if extra:
        h.add_extra_dims([laspy.ExtraBytesParams(name='e%d' % i, type=np.uint8) for i in range(extra)])
    h.scales = [0.001] * 3; h.offsets = [-12000, -34000, 0]
    las = laspy.LasData(h)
    las.x = -12000 + rng.uniform(0, 300, n); las.y = -34000 + rng.uniform(0, 300, n); las.z = rng.uniform(-5, 50, n)
    las.intensity = rng.integers(0, 65535, n)
    las.classification = rng.integers(0, 31 if pf < 6 else 255, n)
    if pf >= 6: las.classification_flags = rng.integers(0, 16, n)
    else:
        las.synthetic = rng.integers(0, 2, n); las.withheld = (rng.uniform(0, 1, n) < 0.05)
    las.return_number = rng.integers(1, 4, n); las.number_of_returns = np.full(n, 3)
    if 'red' in las.point_format.dimension_names:
        m = 255 if rgb8 else 65535
        las.red = rng.integers(0, m, n); las.green = rng.integers(0, m, n); las.blue = rng.integers(0, m, n)
    if 'gps_time' in las.point_format.dimension_names: las.gps_time = np.sort(rng.uniform(1e8, 1e8 + 1000, n))
    if 'nir' in las.point_format.dimension_names: las.nir = rng.integers(0, 65535, n)
    if 'wavepacket_index' in las.point_format.dimension_names:
        las.wavepacket_index = rng.integers(0, 3, n); las.wavepacket_offset = rng.integers(0, 1 << 40, n)
        las.wavepacket_size = rng.integers(0, 1 << 20, n); las.return_point_wave_location = rng.uniform(0, 1, n)
        las.x_t = rng.uniform(-1, 1, n); las.y_t = rng.uniform(-1, 1, n); las.z_t = rng.uniform(-1, 1, n)
    for i in range(extra): las['e%d' % i] = rng.integers(0, 255, n)
    nm = name or 'pf%d_v%s_n%d%s%s' % (pf, ver.replace('.', ''), n, '_x%d' % extra if extra else '', '_c%d' % chunk if chunk else '')
    path = os.path.join(out, nm + '.laz')
    b = io.BytesIO()
    las.write(b, do_compress=True, laz_backend=laspy.LazBackend.Lazrs)
    d = bytearray(b.getvalue())
    if chunk:
        # 塊の大きさを変えて作り直す (laspy は 50000 固定なので、lazrs で直に)
        r = laspy.read(io.BytesIO(bytes(d)))
        raw = io.BytesIO(); r.write(raw, do_compress=False); rawb = raw.getvalue()
        hdr = r.header
        vlr = lazrs.LazVlr.new_for_compression(pf, extra)
        # lazrs の VLR の塊の大きさを書き換える (VLR の 12 バイト目から u32)
        vb = bytearray(vlr.record_data()); struct.pack_into('<I', vb, 12, chunk); vlr = lazrs.LazVlr(bytes(vb))
        c = io.BytesIO(); comp = lazrs.LasZipCompressor(c, vlr); ro = struct.unpack_from('<I', rawb, 96)[0]; comp.compress_many(rawb[ro:ro + n * las.point_format.size]); comp.done()
        body = c.getvalue()
        # laspy が書いた LAZ の見出しと VLR を使い、laszip の VLR の中身と点の記録を差し替える
        L = laspy.read(io.BytesIO(bytes(d)))
        data_off = L.header.offset_to_point_data
        head = bytearray(d[:data_off])
        old = None
        at = struct.unpack_from('<H', d, 94)[0]
        for _ in range(struct.unpack_from('<I', d, 100)[0]):
            user = bytes(head[at + 2:at + 18]).rstrip(b'\0'); rid = struct.unpack_from('<H', head, at + 18)[0]; ln = struct.unpack_from('<H', head, at + 20)[0]
            if user == b'laszip encoded' and rid == 22204: old = (at + 54, ln); break
            at += 54 + ln
        assert old and old[1] == len(vb)
        head[old[0]:old[0] + old[1]] = vb
        # 表の位置は点の記録の始まりからの相対 → ファイルの位置に直す
        toff = struct.unpack_from('<q', body, 0)[0]
        body = bytearray(body); struct.pack_into('<q', body, 0, toff + data_off)
        d = head + body
    if notable:
        L = laspy.read(io.BytesIO(bytes(d)))
        struct.pack_into('<q', d, L.header.offset_to_point_data, -1)
    open(path, 'wb').write(d)
    # 同じ点の LAS (圧縮しないもの) を plain/ に (laz-perf が読めない波形つきの答え合わせ)
    os.makedirs(os.path.join(out, 'plain'), exist_ok=True)
    las.write(os.path.join(out, 'plain', nm + '.las'))
    return path

made = []
for pf in range(11):
    for ver in (['1.2', '1.3', '1.4'] if pf <= 3 else (['1.3', '1.4'] if pf <= 5 else ['1.4'])):
        made.append(make(pf, ver, 4000))
for pf in (1, 3, 7, 8): made.append(make(pf, '1.4', 7000, extra=3))
for pf in (0, 2, 6, 8, 10): made.append(make(pf, '1.4', 12345, chunk=1000))
for pf in (3, 7): made.append(make(pf, '1.4', 120000))
for pf in (1, 7): made.append(make(pf, '1.4', 5000, notable=True, name='pf%d_notable' % pf))
made.append(make(3, '1.2', 3000, rgb8=True, name='pf3_rgb8'))
made.append(make(7, '1.4', 1, name='pf7_one'))
print(len(made), 'files')
