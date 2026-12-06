// 【追加 0.1193】7z 書庫 (.7z) の目次と取り出し (zesven 3.2.0)。改良計画 format-research-1206 のお勧め 3。
// 接続は jxl と同じく C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/common/sevenz.ts)。
//   alloc(n) で書庫の置き場を取り、JS が書き込んで open(ptr, n) を呼ぶ。書庫は close() まで持つ。
//   open は目次を JSON (out_ptr・out_len) で返す: [[名前, 大きさ, フォルダか, 暗号化か, 更新日時 (FILETIME の 1e4 で割ったミリ秒 or -1)], ...]
//   extract_all(each_limit, total_limit) は中身を順に取り出し、つないだバイト列を out_ptr・out_len に、
//   区切り (目次の番号, 位置, 長さ, 理由の番号) を u32 の並びで idx_ptr・idx_len に置く。理由: 0 = 取れた、1 = 壊れている・未対応、
//   2 = 1 件の上限を超えた、3 = 合計の上限を超えた。ソリッド書庫でも塊を 1 度だけ展開する (順に読む)。順に読めない作り (BCJ2) と
//   順に読んで失敗したものは、1 件ずつ取り出し直す (zesven::Archive)。
//   失敗したときは err_ptr・err_len に理由の英文が入る。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
use std::io::{Cursor, Write};
use zesven::streaming::{SolidEntryLocator, StreamingArchive, StreamingConfig};

const OK: i32 = 0;
const BROKEN: i32 = 1;
const UNSUPPORTED: i32 = 2; // 暗号化した目次 (合言葉が要る) など

static mut DATA: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut IDX: Vec<u32> = Vec::new();
static mut ERR: Vec<u8> = Vec::new();

fn data() -> &'static Vec<u8> { unsafe { &*core::ptr::addr_of!(DATA) } }
fn out() -> &'static mut Vec<u8> { unsafe { &mut *core::ptr::addr_of_mut!(OUT) } }
fn idx() -> &'static mut Vec<u32> { unsafe { &mut *core::ptr::addr_of_mut!(IDX) } }

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let d = unsafe { &mut *core::ptr::addr_of_mut!(DATA) };
    *d = Vec::new();
    if d.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    d.resize(n, 0);
    d.as_mut_ptr()
}

fn fail(code: i32, msg: String) -> i32 {
    let e = unsafe { &mut *core::ptr::addr_of_mut!(ERR) };
    *e = msg.into_bytes();
    e.truncate(300);
    code
}

fn config() -> StreamingConfig {
    let mut c = StreamingConfig::default();
    c.decoder_pool_capacity = None; // 1 本で順に読む (CPU の数を見ない)
    c.max_entries = 65535;
    c.max_compression_ratio = 100_000; // 圧縮率の上限は JS 側の大きさの上限で見る (図面・文書は 1000 倍を超えることがある)
    c
}

fn esc(s: &str, o: &mut String) {
    o.push('"');
    for ch in s.chars() {
        match ch {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
}

fn classify(e: &zesven::Error) -> i32 {
    let s = e.to_string().to_lowercase();
    // AES-256 + SHA-256 の方式番号 06F10701 (zesven は並びを逆に 0x107f106 と書く)
    if s.contains("password") || s.contains("encrypt") || s.contains("aes") || s.contains("6f10701") || s.contains("107f106") { UNSUPPORTED } else { BROKEN }
}

#[no_mangle]
pub extern "C" fn open(n: usize) -> i32 {
    let d = data();
    let n = n.min(d.len());
    let ar = match StreamingArchive::open_with_config(Cursor::new(&d[..n]), config()) {
        Ok(a) => a,
        Err(e) => return fail(classify(&e), e.to_string()),
    };
    let mut s = String::from("[");
    for (i, e) in ar.entries_list().iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('[');
        esc(e.path.as_str(), &mut s);
        let mt = e.modification_time.map(|t| (t / 10_000) as i64 - 11_644_473_600_000).unwrap_or(-1);
        s.push_str(&format!(",{},{},{},{}]", e.size, e.is_directory as u8, e.is_encrypted as u8, mt));
    }
    s.push(']');
    *out() = s.into_bytes();
    OK
}

/// 上限を数えながら Vec に書く (超えたら書くのを止めて誤りにする)
struct Capped<'a> { buf: &'a mut Vec<u8>, left: u64 }
impl Write for Capped<'_> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        if b.len() as u64 > self.left { return Err(std::io::Error::other("qd-limit")); }
        if self.buf.try_reserve(b.len()).is_err() { return Err(std::io::Error::other("qd-limit")); }
        self.buf.extend_from_slice(b);
        self.left -= b.len() as u64;
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
}

#[no_mangle]
pub extern "C" fn extract_all(each_limit: f64, total_limit: f64) -> i32 {
    let d = data();
    let mut ar = match StreamingArchive::open_with_config(Cursor::new(&d[..]), config()) {
        Ok(a) => a,
        Err(e) => return fail(classify(&e), e.to_string()),
    };
    let names: Vec<String> = ar.entries_list().iter().map(|e| e.path.as_str().to_string()).collect();
    let o = out();
    *o = Vec::new();
    let ix = idx();
    *ix = Vec::new();
    let mut total = 0u64;
    let mut done = vec![false; names.len()];
    let mut k = 0usize;
    // 1. 前から順に読む (ソリッドの塊を 1 度だけ展開する)。BCJ2 (流れが 4 本) などはここで断られる
    if let Ok(mut it) = ar.entries() {
    while let Some(r) = it.next() {
        let ent = match r { Ok(x) => x, Err(e) => { let _ = fail(BROKEN, e.to_string()); break; } };
        if ent.is_directory() { continue; }
        let name = ent.name().to_string();
        let size = ent.entry().size;
        // 目次の番号 (同じ名前が並ぶときは前から順に)
        let pos = (k..names.len()).find(|&j| names[j] == name).or_else(|| names.iter().position(|x| *x == name)).unwrap_or(usize::MAX);
        if pos != usize::MAX { k = pos + 1; }
        let start = o.len();
        let why = if size as f64 > each_limit { 2 } else if (total + size) as f64 > total_limit { 3 } else {
            let left = (each_limit as u64).min((total_limit as u64).saturating_sub(total));
            let mut w = Capped { buf: o, left };
            match it.extract_current_to(&mut w) {
                Ok(_) => 0,
                Err(e) => { let s = e.to_string(); if s.contains("qd-limit") { 2 } else { let _ = fail(BROKEN, s); 1 } }
            }
        };
        if why != 0 { o.truncate(start); }
        if why == 1 { continue; } // 2. でもう 1 度
        if pos != usize::MAX { done[pos] = true; }
        total += (o.len() - start) as u64;
        ix.extend_from_slice(&[pos as u32, start as u32, (o.len() - start) as u32, why]);
    }
    }
    // 2. 1. で取れなかったものは 1 件ずつ取り出す (ソリッドの塊は毎回頭から展開するので遅いが、BCJ2 も読める)
    let rest: Vec<usize> = ar.entries_list().iter().enumerate().filter(|(i, e)| !e.is_directory && !done[*i]).map(|(i, _)| i).collect();
    if rest.is_empty() { return OK; }
    // 【追加 0.1261】塊 (folder) ごとに、2. で展開が壊れていたら同じ塊の残りは展開し直さず「壊れている」にする (0.1261 のレビューの R3)。
    // 2. は 1 件ごとに塊を頭から展開するので、固め書庫の途中が 1 バイト壊れているだけで、後ろのファイルの数だけ頭から展開し直し、
    // 時間が件数の 2 乗になった (6 MB・2,000 件で 0.5 秒 → 70 秒)。残りは 1. でも同じ塊で失敗したものなので、展開し直しても壊れている
    let locator = SolidEntryLocator::from_header(ar.header());
    let mut bad_folders: Vec<usize> = Vec::new();
    let mut ra = match zesven::Archive::open(Cursor::new(&d[..])) { Ok(a) => a, Err(e) => return fail(classify(&e), e.to_string()) };
    for i in rest {
        let size = ra.entries()[i].size;
        let start = o.len();
        let folder = locator.get(i).map(|l| l.folder_index);
        let why = if size as f64 > each_limit { 2 } else if (total + size) as f64 > total_limit { 3 } else if folder.is_some_and(|f| bad_folders.contains(&f)) { 1 } else {
            match ra.extract_entry_to_vec_by_index(i) {
                Ok(v) => { if o.try_reserve(v.len()).is_err() { 2 } else { o.extend_from_slice(&v); 0 } }
                Err(e) => { let _ = fail(BROKEN, e.to_string()); if let Some(f) = folder { bad_folders.push(f); } 1 }
            }
        };
        total += (o.len() - start) as u64;
        ix.extend_from_slice(&[i as u32, start as u32, (o.len() - start) as u32, why]);
    }
    OK
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { out().as_ptr() }
#[no_mangle]
pub extern "C" fn out_len() -> usize { out().len() }
#[no_mangle]
pub extern "C" fn idx_ptr() -> *const u32 { idx().as_ptr() }
#[no_mangle]
pub extern "C" fn idx_len() -> usize { idx().len() }
#[no_mangle]
pub extern "C" fn err_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(ERR)).as_ptr() } }
#[no_mangle]
pub extern "C" fn err_len() -> usize { unsafe { (*core::ptr::addr_of!(ERR)).len() } }
/// 書庫と結果を手放す
#[no_mangle]
pub extern "C" fn close() {
    unsafe {
        *core::ptr::addr_of_mut!(DATA) = Vec::new();
        *core::ptr::addr_of_mut!(OUT) = Vec::new();
        *core::ptr::addr_of_mut!(IDX) = Vec::new();
    }
}
