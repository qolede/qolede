//! 音声・映像

pub(crate) mod adpcm;   // 【追加 0.6343】ADPCM の音
pub(crate) mod demux;   // 【追加 0.9381】MPEG のプログラムストリーム・MPEG-TS を映像と音に分ける (DVD の .vob など)、AC-3・ADTS の区切り、DVD の LPCM
pub(crate) mod avi;   // 【追加 0.9381】AVI の見出し (hdrl) とチャンクの位置の並び (idx1・movi)
pub(crate) mod audio_tags;   // 【追加 0.9970】音声ファイルの方式と中の情報 (WAV・MP3・FLAC)
pub(crate) mod wav_peak;   // 【追加 0.11253】WAV の縮小画像の波形 (見出しの読み・列ごとの高低)
