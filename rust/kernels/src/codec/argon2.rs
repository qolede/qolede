// 【追加 0.7551】Argon2id (RFC 9106、版 0x13) の鍵の導出。
// 合言葉つきの OpenDocument (LibreOffice 24.2 からの丸ごとの暗号化、ODF 1.5 の案) の鍵を作る (src/office-core/odf-crypt.ts)。
// WebCrypto に Argon2 は無い。TypeScript の版 (tests/unit/ref/argon2-ts.ts) は 64 MB・3 回で約 7 秒かかったので、ここに書いた。
// 秘密の値 (K) と添え (X) も受け取る (RFC の試験値を確かめるため)。呼ぶ所は src/common/argon2.ts。
// 状態の値: 0 = できた (結果は result_ptr・result_len)、2 = 値が範囲の外か、メモリーが上限を超えた。
// 【変更 0.9952】計算は OSS の argon2 crate (RustCrypto、MIT / Apache-2.0。中の BLAKE2b も) に換えた。0.7551〜0.9951 の自前の計算は消した。
// crate の決まりで、塩が 8 バイトより短いとき・添えが 32 バイトより長いときも 2 を返す (前は計算した。RFC 9106 は塩を 16 バイト推奨、
// LibreOffice は 16 バイト・添えなし)。メモリーは自分で確保 (try_reserve) し、足りなければ 2 を返す (crate 任せだと止まる)。
use crate::{bytes, set_result};
use argon2::{Algorithm, Argon2, AssociatedData, Block, ParamsBuilder, Version};

/// 上限: 1 GB (LibreOffice の既定は 64 MB)
const MAX_MEMORY_KIB: u32 = 1 << 20;

/// Argon2id の本体。値が範囲の外なら None
fn argon2id_core(pw: &[u8], salt: &[u8], secret: &[u8], ad: &[u8], t: u32, m_kib: u32, lanes: u32, tag_len: u32) -> Option<Vec<u8>> {
    if !(1..=0xff_ffff).contains(&lanes) || t < 1 || tag_len < 4 || m_kib < 8 * lanes || m_kib > MAX_MEMORY_KIB { return None; }
    let params = ParamsBuilder::new().m_cost(m_kib).t_cost(t).p_cost(lanes).output_len(tag_len as usize)
        .data(AssociatedData::new(ad).ok()?).build().ok()?;
    let blocks = params.block_count();
    let a = if secret.is_empty() { Argon2::new(Algorithm::Argon2id, Version::V0x13, params) }
        else { Argon2::new_with_secret(secret, Algorithm::Argon2id, Version::V0x13, params).ok()? };
    let mut mem: Vec<Block> = Vec::new();
    if mem.try_reserve_exact(blocks).is_err() { return None; }
    mem.resize(blocks, Block::default());
    let mut out = vec![0u8; tag_len as usize];
    a.hash_password_into_with_memory(pw, salt, &mut out, &mut mem[..]).ok()?;
    Some(out)
}

/// Argon2id (版 0x13)。合言葉・塩・秘密・添えを受け皿から読み、tag_len バイトの鍵を結果に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn argon2id(pw: *const u8, pw_len: usize, salt: *const u8, salt_len: usize, secret: *const u8, secret_len: usize,
    ad: *const u8, ad_len: usize, t: u32, m_kib: u32, lanes: u32, tag_len: u32) -> u32 { unsafe {
    match argon2id_core(bytes(pw, pw_len), bytes(salt, salt_len), bytes(secret, secret_len), bytes(ad, ad_len), t, m_kib, lanes, tag_len) {
        Some(v) => { set_result(v); 0 }
        None => 2,
    }
}}
