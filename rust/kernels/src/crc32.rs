// 【追加 0.1594】CRC-32 (ZIP・gzip・PNG と同じ多項式 0xEDB88320)。src/common/crc32.ts (0.1514〜0.1593) の 1 バイトずつの表引きを、
// 8 バイトずつ引く表 (slicing-by-8) にした。値は同じ。JS の側は 1 MB ずつ渡して続きを計算する (部品のメモリーを大きくしないため)。
static mut TABLES: [[u32; 256]; 8] = [[0; 256]; 8];   // 8 つの表。TABLES[0] はふつうの 1 バイトの表、TABLES[k] は TABLES[k-1] の値をさらに 1 バイト進めたもの。初めて使うときに作る
static mut READY: bool = false;

#[allow(static_mut_refs)]
fn tables() -> &'static [[u32; 256]; 8] {   // 表を返す (初めて呼んだときに作る)
    unsafe {
        if !READY {
            for n in 0..256u32 { let mut c = n; for _ in 0..8 { c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 }; } TABLES[0][n as usize] = c; }
            for n in 0..256 { for k in 1..8 { let p = TABLES[k - 1][n]; TABLES[k][n] = TABLES[0][(p & 0xff) as usize] ^ (p >> 8); } }
            READY = true;
        }
        &TABLES
    }
}

/// crc (前の続き。初めは 0) に data を足した CRC-32
#[no_mangle]
pub unsafe extern "C" fn crc32_update(crc: u32, data: *const u8, len: usize) -> u32 {
    let t = tables();
    let d = crate::bytes(data, len);
    let mut c = !crc;
    let mut ch = d.chunks_exact(8);
    for b in &mut ch {   // 8 バイトずつ: 前の 4 バイトは今の値と重ね、8 つの表を 1 回ずつ引いて 8 バイト分を一度に進める
        let lo = c ^ u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let hi = u32::from_le_bytes([b[4], b[5], b[6], b[7]]);
        c = t[7][(lo & 0xff) as usize] ^ t[6][((lo >> 8) & 0xff) as usize] ^ t[5][((lo >> 16) & 0xff) as usize] ^ t[4][(lo >> 24) as usize]
          ^ t[3][(hi & 0xff) as usize] ^ t[2][((hi >> 8) & 0xff) as usize] ^ t[1][((hi >> 16) & 0xff) as usize] ^ t[0][(hi >> 24) as usize];
    }
    for &x in ch.remainder() { c = t[0][((c ^ x as u32) & 0xff) as usize] ^ (c >> 8); }   // 8 バイトに満たない残りは 1 バイトずつ
    !c
}
