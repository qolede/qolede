// 【追加 0.9711】同梱の部品を Brotli から広げる所 (brotli-decompressor 6.4.2)。作者の決定 (2026-12-19、
// 報告 wasm-encoding-9471/埋め込みの符号化の比較_9471.md): 同梱の部品の圧縮を gzip から Brotli に替え、HTML を約 10 MB 小さくする。
// Chrome・Edge の DecompressionStream は Brotli を広げられない (2026-12 時点) ので、ここで広げる。
// 接続は C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/common/brotli.ts)。
//   alloc(n) で入力の置き場を取り、JS が書き込んで decode(n, size, crc) を呼ぶ。size は広げた後の大きさ、crc は広げた後の CRC-32
//   (どちらも部品の頭に書いてある。Brotli は gzip と違って中身の照合値を持たないので、書き換わった部品を違う中身のまま返さないよう頭に足した)。
//   広げたものは out_ptr() から size バイト。部品 (インスタンス) は 1 回ごとに起こし、使ったら捨てる (メモリーは縮まないため)。
// panic は abort (trap) になる。JS はそのとき「壊れている」とする。
use brotli_decompressor::{brotli_decode, BrotliResult};

const OK: i32 = 0;
const BROKEN: i32 = 1;      // Brotli として正しくない・途中で切れている
const WRONG_SIZE: i32 = 2;  // 広げた大きさが頭に書いた大きさと違う (書いた大きさより長いときもここ)
const NO_MEMORY: i32 = 3;
const WRONG_CRC: i32 = 4;   // 広げた中身の CRC-32 が頭に書いた値と違う

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの入力の置き場を返す。0 は取れなかったとき
    let v = unsafe { &mut *core::ptr::addr_of_mut!(IN) };
    *v = Vec::new();
    if v.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn decode(n: usize, size: usize, crc: u32) -> i32 {   // 入力の先頭 n バイトを広げ、ちょうど size バイトで CRC-32 が crc なら OK
    let input = unsafe { &*core::ptr::addr_of!(IN) };
    let out = unsafe { &mut *core::ptr::addr_of_mut!(OUT) };
    *out = Vec::new();
    // 1 バイト多く取って広げる。書いた大きさより長く広がったら、それも誤りとして見分けられる
    if out.try_reserve_exact(size + 1).is_err() { return NO_MEMORY; }
    out.resize(size + 1, 0);
    let info = brotli_decode(&input[..n.min(input.len())], &mut out[..]);
    match info.result {
        BrotliResult::ResultSuccess if info.decoded_size == size => if crc32(&out[..size]) == crc { OK } else { WRONG_CRC },
        BrotliResult::ResultSuccess | BrotliResult::NeedsMoreOutput => WRONG_SIZE,
        _ => BROKEN,
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() } }   // 広げた結果の場所

// CRC-32 (gzip・ZIP と同じ多項式 0xEDB88320)。表は初めの呼び出しで作る
fn crc32(data: &[u8]) -> u32 {
    static mut TABLE: [u32; 256] = [0; 256];
    let t = unsafe { &mut *core::ptr::addr_of_mut!(TABLE) };
    if t[1] == 0 {
        for i in 0..256u32 {
            let mut c = i;
            for _ in 0..8 { c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 }; }
            t[i as usize] = c;
        }
    }
    let mut c = 0xFFFF_FFFFu32;
    for &b in data { c = t[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8); }
    c ^ 0xFFFF_FFFF
}
