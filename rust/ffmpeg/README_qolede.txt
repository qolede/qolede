Qolédé の FFmpeg の部品 (rust/ffmpeg → src/vendor/ffmpeg/ffmpeg.wasm.br.b64.txt)。【追加 0.10771】

・FFmpeg 9.1 (https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz) の libavformat・libavcodec・libavutil・libswresample のうち、
  次の configure の選びで組むのに要る .c・.h だけを c/ffmpeg に写した (書き換えていない)。configure・make が作ったもの
  (config.h・config_components.h・libavutil/avconfig.h・libavutil/ffversion.h・*_list.c) も写し、config.h の
  FFMPEG_CONFIGURATION は置き場の絶対パスを消して configure-args.txt の引数にした。
    configure の引数: configure-args.txt (--cc は wasi-sdk 30 の clang に --target=wasm32-wasip1 --sysroot=… を付けたもの)
    入れたもの: 分け方 (demuxer) mpegts・mov・matroska・ogg・wav・mp3・flac・aac、まとめ方 (muxer) mp4、
      区切りの読み (parser) h264・hevc・aac・ac3・mpegaudio、音の復号 (decoder) ac3・eac3・aac・pcm_bluray、
      bsf aac_adtstoasc、libswresample。符号化 (encoder) は 1 つも入れていない (音の符号化はブラウザーの AudioEncoder)。
      GPL・version3・nonfree の部分は使っていない (configure の表示は「LGPL version 2.1 or later」)。
・c/glue.c は JS との受け渡し (Qolédé のもの、GPL-3.0)。c/sources.txt は組む .c の一覧。
・組み立て: npm run wasm -- --only ffmpeg (tools/wasm-build.mjs の buildC。wasi-sdk の置き場は QD_WASI_SDK)。
  make と同じ -Oz・-DHAVE_AV_CONFIG_H などで 1 本ずつ組み、-mexec-model=reactor でつなぐ。
・FFmpeg の版や選びを変えるとき: FFmpeg を展開し、別のフォルダーで configure-args.txt の引数で configure・make してから
  node tools/ffmpeg-vendor.mjs <FFmpeg のソース> <組み立てた所> で c/ffmpeg と c/sources.txt を写し直す。
・LGPL の部品なので、利用者は作り直した部品に差し替えてよい (HTML の中の ffmpeg.wasm の pack を差し替える)。
