#!/bin/sh
# 【追加 0.11001】rust/ffmpeg/c/glue.c と FFmpeg の部品を、普通の実行ファイルにして AddressSanitizer で壊れた動画にかける (Linux・gcc)。
#   sh tests/regress/ffmpeg-asan/run.sh <FFmpeg 9.1 のソース> <作業フォルダー> <動画 ...>
# FFmpeg を configure-args.txt と同じ選び (ただし --cc=gcc --toolchain=gcc-asan、wasm の指定なし) で組み、glue.c の import・export の印を
# 外して main.c (音は 省く・写す・PCM にして偽の符号化を戻す の 3 通り) とつなぐ。誤りがあれば ASan が止まって知らせる。
# 0.11001 では壊した MPEG-TS・MP4 4,608 本 × 3 通りで ASan・LeakSanitizer の誤り 0。0.11002 で 4 通り目 (書き出しと音の変換) を足し、同じ見本で誤り 0
# (QD_ASAN_MUX_ONLY=1 で 4 通り目だけ)。
set -e
SRC=$(cd "$1" && pwd); W=$2; shift 2
R=$(cd "$(dirname "$0")/../../.." && pwd)
mkdir -p "$W/b" && cd "$W/b"
if [ ! -f libavformat/libavformat.a ]; then
  "$SRC/configure" --cc=gcc --toolchain=gcc-asan --disable-everything --disable-programs --disable-doc --disable-network --disable-autodetect --disable-pthreads \
    --disable-asm --disable-inline-asm --disable-x86asm --disable-avdevice --disable-avfilter --disable-swscale --enable-small --enable-swresample \
    $(tr ' ' '\n' < "$R/rust/ffmpeg/configure-args.txt" | grep -E '^--enable-(demuxer|muxer|parser|decoder|bsf)=') >/dev/null
  make -j"$(nproc)" >/dev/null
fi
sed -e 's/__attribute__((import_module("env"), import_name(n)))//; s/__attribute__((export_name(n)))//' "$R/rust/ffmpeg/c/glue.c" > ../glue_native.c
gcc -fsanitize=address -g -O1 -I. -I"$SRC" -o ../asan "$R/tests/regress/ffmpeg-asan/main.c" ../glue_native.c \
  libavformat/libavformat.a libavcodec/libavcodec.a libswresample/libswresample.a libavutil/libavutil.a -lm
cd - >/dev/null
for f in "$@"; do "$W/asan" "$f"; done
