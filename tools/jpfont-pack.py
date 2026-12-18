# 【追加 0.1126】PDFium の埋め込み (src/vendor/packs/qd-pdfium-pack.b64) の明朝を、BIZ UD明朝 (OFL-1.1、モリサワ) を CP932 の字に絞ったものにする。
# 【変更 0.1129】ゴシックも BIZ UDゴシックにした。名前を serif-pack.py から jpfont-pack.py に変え、どちらの書体も同じやり方で入れ替える。
#   python3 tools/jpfont-pack.py mincho <BIZUDMincho_400Regular.ttf>
#   python3 tools/jpfont-pack.py gothic <BIZUDGothic_400Regular.ttf>
# 元の書体は npm の @expo-google-fonts/biz-udmincho 0.4.0 の 400Regular/BIZUDMincho_400Regular.ttf (Version 1.06) と、
# @expo-google-fonts/biz-udgothic 0.4.0 の 400Regular/BIZUDGothic_400Regular.ttf (Version 1.05)。太字 (ネットから取る) も同じ包み。
# 要るもの: fontTools (pip install fonttools)。
#   ・CP932 で表せる字 (1 バイトの英数・半角カナと、2 バイトの全部の字。9,364 字) だけを残し、ヒンティングは外す。字の形と縦書きの置き換え (vert) は残す。
#   ・明朝: 埋め込みの中の NotoSerifJP-Regular-cp932.ttf (0.192〜0.1125) を BIZUDMincho-Regular-cp932.ttf に置き換える。
#   ・ゴシック: NotoSansJP-Regular-cp932.otf (0.186〜0.1128) を BIZUDGothic-Regular-cp932.ttf に置き換える。ほかの部品は触らない。
# PDF に埋め込まれていない明朝・ゴシック (ＭＳ 明朝・ＭＳ ゴシックなど) を描くときに使う (src/pdfium/worker-glue.ts)。MS 明朝・MS ゴシックと同じ
# 等幅の UD 書体を使う (UDP は字の幅が違い、PDF の全角の送りで括弧・句点の前後が空く)。
import io, json, os, struct, subprocess, sys, tempfile
from fontTools import subset
from fontTools.ttLib import TTFont

# 埋め込みの置き場と、書体の種類ごとの (置き換える前の部品の名前, 新しい部品の名前, 書体の名前, 版)
PACK = 'src/vendor/packs/qd-pdfium-pack.b64'
KINDS = {
    'mincho': ('NotoSerifJP-Regular-cp932.ttf', 'BIZUDMincho-Regular-cp932.ttf', 'BIZ UDMincho', 'Version 1.06'),
    'gothic': ('NotoSansJP-Regular-cp932.otf', 'BIZUDGothic-Regular-cp932.ttf', 'BIZ UDGothic', 'Version 1.05'),
}
if len(sys.argv) != 3 or sys.argv[1] not in KINDS: sys.exit('使い方: python3 tools/jpfont-pack.py mincho|gothic <書体.ttf>')
OLD, NEW, FAMILY, VERSION = KINDS[sys.argv[1]]
src = sys.argv[2]
font = TTFont(src)
if font['name'].getDebugName(1) != FAMILY or font['name'].getDebugName(2) != 'Regular' or font['name'].getDebugName(5) != VERSION:
    sys.exit(FAMILY + ' ' + VERSION + ' の Regular ではありません: ' + str(font['name'].getDebugName(1)) + ' ' + str(font['name'].getDebugName(5)))
# CP932 で表せる字: 1 バイトの英数・半角カナと、2 バイトの字 (前のバイト 0x81〜0x9F・0xE0〜0xFC、後ろのバイト 0x40〜0xFC) を全部
cs = set(range(0x20, 0x7f)) | {ord(bytes([b]).decode('cp932')) for b in range(0xa1, 0xe0)}
for hi in list(range(0x81, 0xa0)) + list(range(0xe0, 0xfd)):
    for lo in list(range(0x40, 0x7f)) + list(range(0x80, 0xfd)):
        try: cs.add(ord(bytes([hi, lo]).decode('cp932')))
        except UnicodeDecodeError: pass
# 字を絞る。組版の機能 (縦書きなど) と名前の表は全部残し、ヒンティングは外す
opt = subset.Options()
opt.layout_features = ['*']
opt.notdef_outline = True
opt.hinting = False
opt.name_IDs = ['*']
opt.drop_tables += ['meta']
sub = subset.Subsetter(opt)
sub.populate(unicodes=sorted(cs))
sub.subset(font)
buf = io.BytesIO()
font.save(buf)
ttf = buf.getvalue()

# 埋め込みを開き ([見出しの長さ 4 バイト][見出し JSON][部品の本文])、古い (または前に入れた) 書体の部品を差し替えて書き直す
# 【変更 0.9472】埋め込みは Brotli + base64 (0.9471 までは gzip)。広げる・縮めるのは tools/pack-codec.mjs (Node) に任せる
def pack_codec(cmd, src, dst):
    subprocess.run(['node', os.path.join('tools', 'pack-codec.mjs'), cmd, src, dst], check=True)
with tempfile.TemporaryDirectory() as tmp:
    pack_codec('decode', PACK, os.path.join(tmp, 'raw.bin'))
    raw = open(os.path.join(tmp, 'raw.bin'), 'rb').read()
hl = struct.unpack('<I', raw[:4])[0]
head = json.loads(raw[4:4 + hl])
parts = []
for n, v in head.items():
    body = raw[4 + hl + v['o']:4 + hl + v['o'] + v['n']]
    if n == OLD or n == NEW: n, body = NEW, ttf
    parts.append((n, body))
if not any(n == NEW for n, _ in parts): sys.exit('埋め込みに ' + OLD + ' の部品がありません')
newhead, o = {}, 0
for n, b in parts: newhead[n] = {'o': o, 'n': len(b)}; o += len(b)
h = json.dumps(newhead, ensure_ascii=False, separators=(',', ':')).encode()
out = struct.pack('<I', len(h)) + h + b''.join(b for _, b in parts)
with tempfile.TemporaryDirectory() as tmp:
    open(os.path.join(tmp, 'raw.bin'), 'wb').write(out)
    pack_codec('encode', os.path.join(tmp, 'raw.bin'), os.path.join(tmp, 'pack.b64'))
    open(PACK, 'w').write(open(os.path.join(tmp, 'pack.b64')).read().rstrip())
print(NEW + ': ' + str(len(cs)) + ' 字、' + format(len(ttf), ',') + ' バイト。' + PACK + ' を書き直した')
