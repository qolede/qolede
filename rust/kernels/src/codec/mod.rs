//! 圧縮の展開・チェックサム・暗号

pub(crate) mod inflate;   // 【変更 0.9951】Deflate・Deflate64 の展開は zlib-rs と deflate64 (0.1591〜0.9943 の自前の inflate_raw・inflate64・zip_inflate は消した)
pub(crate) mod lzh;   // LZH の展開
pub(crate) mod zip_crypto;   // 暗号化した ZIP の復号
pub(crate) mod crc32;   // CRC-32
pub(crate) mod sha256;   // 【追加 0.1631】0.1630 までは別の部品 rust/sha256
pub(crate) mod argon2;   // 【追加 0.7551】Argon2id (合言葉つきの OpenDocument の鍵)
pub(crate) mod office_crypt;   // 【追加 0.9821】Office の暗号 (MD5・SHA-1・RC4・XOR 難読化・Blowfish CFB)
