// 【追加 0.1594】CRC-32 (ZIP・gzip・PNG と同じ多項式 0xEDB88320)。JS の側は 1 MB ずつ渡して続きを計算する (部品のメモリーを大きくしないため)。
// 【変更 0.9952】計算は OSS の crc32fast (MIT / Apache-2.0。flate2 などが使う) に換えた。0.1594〜0.9951 の自前の slicing-by-8 は消した
// (その前の TypeScript は tests/unit/ref/crc32-ts.ts)。値は同じ。

/// crc (前の続き。初めは 0) に data を足した CRC-32
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crc32_update(crc: u32, data: *const u8, len: usize) -> u32 { unsafe {
    let mut h = crc32fast::Hasher::new_with_initial(crc);
    h.update(crate::bytes(data, len));
    h.finalize()
}}
