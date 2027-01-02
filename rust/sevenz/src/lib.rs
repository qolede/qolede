// 【追加 0.1193】7z 書庫 (.7z) の目次と取り出し。【変更】zesven 3.2.0 から sevenz-rust2 0.30.0 に替えた (zesven の順に読む道はファイルの
// CRC を確かめず、中身の壊れた書庫が「取れた」として化けて出た)。
// 接続は jxl と同じく C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/common/archive/sevenz.ts)。
//   alloc(n) で書庫の置き場を取り、JS が書き込んで open(n) を呼ぶ。書庫は close() まで持つ。
//   open は目次を JSON (out_ptr・out_len) で返す: [[名前, 大きさ, フォルダか, 暗号化か, 更新日時 (FILETIME を 1970 年からのミリ秒に直したもの。無ければ -1)], ...]
//   extract_all(each_limit, total_limit) は中身を順に取り出し、つないだバイト列を out_ptr・out_len に、
//   区切り (目次の番号, 位置, 長さ, 理由の番号) を u32 の並びで idx_ptr・idx_len に置く。理由: 0 = 取れた、1 = 壊れている・未対応、
//   2 = 1 件の上限を超えた、3 = 合計の上限を超えた。塊 (ソリッド・BCJ2 も) は 1 度だけ展開する。塊の途中で壊れていたら、
//   同じ塊の残りは「壊れている」にする。失敗したときは err_ptr・err_len に理由の英文が入る。
//   辞書の大きさは、見出しの値が大きくても出る大きさまでにする (sevenz-rust2 の used_dict_size。zesven のときは BCJ2 の道だけ自前で抑えていた)。
//   辞書・作業域は MEM_KB までで、超える書庫は「壊れている」になる。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
use std::cell::Cell;
use std::io::{Cursor, Read};
use sevenz_rust2::{Archive, ArchiveEntry, BlockDecoder, Error, Password};

const OK: i32 = 0;
const BROKEN: i32 = 1;
const UNSUPPORTED: i32 = 2; // 暗号化した目次 (合言葉が要る) など

mod zipm;   // 【追加 0.12102】ZIP の Deflate 以外の方式の展開

static mut DATA: Vec<u8> = Vec::new();   // 書庫 (JS が alloc の置き場に書いたもの)、結果のバイト列、区切りの並び、失敗の理由 (英文)
static mut OUT: Vec<u8> = Vec::new();
static mut IDX: Vec<u32> = Vec::new();
static mut ERR: Vec<u8> = Vec::new();

fn data() -> &'static Vec<u8> { unsafe { &*(&raw const DATA) } }   // 置き場を読む・書くための近道 (呼ぶのは 1 つずつなので static で足りる)
fn out() -> &'static mut Vec<u8> { unsafe { &mut *(&raw mut OUT) } }   // 結果の入れ物
fn idx() -> &'static mut Vec<u32> { unsafe { &mut *(&raw mut IDX) } }   // 結果の位置の表

#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの置き場を返す (前の書庫は放す)。0 は取れなかったとき
    let d = unsafe { &mut *(&raw mut DATA) };
    *d = Vec::new();
    if d.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    d.resize(n, 0);
    d.as_mut_ptr()
}

fn fail(code: i32, msg: String) -> i32 {   // 失敗の理由を ERR に置き (300 バイトまで)、状態の値を返す
    let e = unsafe { &mut *(&raw mut ERR) };
    *e = msg.into_bytes();
    e.truncate(300);
    code
}

fn esc(s: &str, o: &mut String) {   // JSON の文字列に書く (" と \ と制御文字だけを逃がす)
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

const MEM_KB: usize = 1 << 20;   // 目次と、展開器の辞書・作業域の上限 (KiB で 1 GiB)
const MAX_ENTRIES: usize = 65535;

fn classify(e: &Error) -> i32 {   // 誤りを「合言葉が要る (対応していない)」と「壊れている」に分ける。AES は組み込まないので「知らない方式」の名前で来る
    match e {
        Error::PasswordRequired | Error::MaybeBadPassword(_) => UNSUPPORTED,
        Error::UnsupportedCompressionMethod(name) if name.contains("AES") => UNSUPPORTED,
        _ => BROKEN,
    }
}

fn read_archive(d: &[u8]) -> Result<Archive, (i32, String)> {   // 目次を読む (失敗は状態の値と理由)
    let ar = Archive::read_with_memory_limit(&mut Cursor::new(d), &Password::empty(), MEM_KB).map_err(|e| (classify(&e), e.to_string()))?;
    if ar.files.len() > MAX_ENTRIES { return Err((BROKEN, "too many entries".into())); }
    Ok(ar)
}

#[unsafe(no_mangle)]
pub extern "C" fn open(n: usize) -> i32 {   // 目次を読んで JSON にする。書庫は DATA の初めの n バイト
    let d = data();
    let n = n.min(d.len());
    let ar = match read_archive(&d[..n]) { Ok(a) => a, Err((code, why)) => return fail(code, why) };
    let mut s = String::from("[");
    for (i, e) in ar.files.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('[');
        esc(e.name(), &mut s);
        let mt = if e.has_last_modified_date { (u64::from(e.last_modified_date) / 10_000) as i64 - 11_644_473_600_000 } else { -1 };   // FILETIME (1601 年からの 100 ナノ秒) → 1970 年からのミリ秒
        s.push_str(&format!(",{},{},{},{}]", e.size, e.is_directory as u8, ar.is_file_encrypted(i) as u8, mt));
    }
    s.push(']');
    *out() = s.into_bytes();
    OK
}

/// 【追加 0.12323】Zstandard (方式 04F71101。7-Zip-zstd・NanaZip・PeaZip などが作る) の塊を 1 度だけ展開する。sevenz-rust2 の Zstandard は C の部品が要る
/// ので使わず、ZIP の Zstandard と同じ ruzstd で読む。後ろに続く実行ファイル向けの変換 (BCJ・ARM など) と Delta も戻す。ほかの方式を挟む塊は None
fn zstd_folder(d: &[u8], h: &Archive, fi: usize, cap: u64) -> Option<Result<Vec<u8>, String>> {
    use lzma_rust2::filter::{bcj::BcjReader, delta::DeltaReader};
    const ZSTD: &[u8] = &[0x04, 0xF7, 0x11, 0x01];
    let f = h.blocks.get(fi)?;
    if f.packed_streams().len() != 1 || !f.coders.iter().any(|c| c.encoder_method_id() == ZSTD) { return None; }
    if f.coders.iter().any(|c| c.num_in_streams() != 1 || c.num_out_streams() != 1) { return None; }
    let total = f.get_unpack_size();
    if total > cap { return None; }
    let base = *h.stream_map.block_first_pack_stream_index().get(fi)?;
    let at = 32u64.checked_add(h.pack_pos())?.checked_add(*h.stream_map.pack_stream_offsets().get(base)?)?;
    let end = at.checked_add(*h.pack_sizes().get(base)?)?;
    let Some(src) = d.get(at as usize..end as usize) else { return Some(Err("pack stream out of range".into())) };
    // 詰めた流れを受ける処理から、出口につながる処理へ順にたどる (入口・出口は 1 本ずつなので、処理の番号 = 流れの番号)
    let mut c = f.packed_streams()[0] as usize;
    let mut v: Vec<u8> = Vec::new();
    for step in 0..f.coders.len() {
        let cd = f.coders.get(c)?;
        let size = f.get_unpack_size_at_index(c);
        let mut o = Vec::new();
        let p = cd.properties();
        let r = match cd.encoder_method_id() {
            ZSTD if step == 0 => zipm::zstd(src, size as usize, &mut o).map(|_| 0),
            _ if step == 0 => return None,
            [0x03, 0x03, 0x01, 0x03] | [0x04] => BcjReader::new_x86(&v[..], 0).read_to_end(&mut o),
            [0x03, 0x03, 0x02, 0x05] | [0x05] => BcjReader::new_ppc(&v[..], 0).read_to_end(&mut o),
            [0x03, 0x03, 0x04, 0x01] | [0x06] => BcjReader::new_ia64(&v[..], 0).read_to_end(&mut o),
            [0x03, 0x03, 0x05, 0x01] | [0x07] => BcjReader::new_arm(&v[..], 0).read_to_end(&mut o),
            [0x03, 0x03, 0x07, 0x01] | [0x08] => BcjReader::new_arm_thumb(&v[..], 0).read_to_end(&mut o),
            [0x03, 0x03, 0x08, 0x05] | [0x09] => BcjReader::new_sparc(&v[..], 0).read_to_end(&mut o),
            [0x0A] if p.is_empty() => BcjReader::new_arm64(&v[..], 0).read_to_end(&mut o),
            [0x0B] if p.is_empty() => BcjReader::new_riscv(&v[..], 0).read_to_end(&mut o),
            [0x03] => DeltaReader::new(&v[..], p.first().map_or(1, |&b| b as usize + 1)).read_to_end(&mut o),
            _ => return None,
        };
        if let Err(e) = r { return Some(Err(e.to_string())); }
        if o.len() as u64 != size { return Some(Err("unexpected end of Zstandard block".into())); }
        v = o;
        match f.bind_pairs().find(|b| b.1 == c as u64) { Some(b) => c = b.0 as usize, None => break }
        if c >= f.coders.len() { return None; }
    }
    if f.has_crc && u64::from(crc32fast::hash(&v)) != f.crc { return Some(Err("block CRC mismatch".into())); }
    Some(Ok(v))
}

#[unsafe(no_mangle)]
pub extern "C" fn extract_all(each_limit: f64, total_limit: f64) -> i32 {   // 中身をすべて取り出す (頭の説明のとおり)。each_limit・total_limit は 1 件と合計のバイト数の上限
    let d = data();
    let ar = match read_archive(d) { Ok(a) => a, Err((code, why)) => return fail(code, why) };
    let o = out();
    *o = Vec::new();
    let ix = idx();
    *ix = Vec::new();
    let mut total = 0u64;
    let password = Password::empty();
    let mut src = Cursor::new(&d[..]);
    let mut done = vec![false; ar.files.len()];
    for b in 0..ar.blocks.len() {
        let first = ar.stream_map.block_first_file_index[b];
        let next = Cell::new(first);   // 次に渡る目次の番号
        // 1 件を受け取る。中身は終わりまで読む (read_to_end)。CRC はそこで確かめられるので、長さを区切って読まない
        let mut each = |ent: &ArchiveEntry, r: &mut dyn Read| -> Result<bool, Error> {
            let pos = next.get();
            next.set(pos + 1);
            if ent.is_directory() { return Ok(true); }
            let size = ent.size();
            let start = o.len();
            let why = if size as f64 > each_limit { 2 } else if (total + size) as f64 > total_limit { 3 }
                else if o.try_reserve(size as usize).is_err() { 2 }
                else { match r.read_to_end(o) { Ok(_) => 0, Err(e) => { let _ = fail(BROKEN, e.to_string()); 1 } } };
            if why != 0 { o.truncate(start); }
            done[pos] = true;
            total += (o.len() - start) as u64;
            ix.extend_from_slice(&[pos as u32, start as u32, (o.len() - start) as u32, why]);
            // 壊れていたら、この塊の残りは読まない。上限で飛ばした件が塊の最後なら、残りを展開しても使わないので打ち切る
            Ok(why == 0 || (why != 1 && ar.stream_map.file_block_index.get(pos + 1) == Some(&Some(b))))
        };
        match zstd_folder(d, &ar, b, total_limit as u64) {
            Some(Ok(v)) => {
                let mut at = 0usize;
                for (j, f) in ar.files.iter().enumerate().skip(first) {
                    if ar.stream_map.file_block_index[j] != Some(b) { continue; }
                    let Some(part) = v.get(at..at.saturating_add(f.size as usize)) else { break };
                    at += part.len();
                    next.set(j);
                    // 塊を自分で展開したので、1 件の CRC もここで確かめる
                    let mut bad = Broken;
                    let mut good = part;
                    let r: &mut dyn Read = if f.has_crc && u64::from(crc32fast::hash(part)) != f.crc { &mut bad } else { &mut good };
                    let _ = each(f, r);
                }
            }
            Some(Err(e)) => { let _ = fail(BROKEN, e); }
            None => {
                let dec = BlockDecoder::new_with_memory_limit(1, MEM_KB, b, &ar, &password, &mut src);
                if let Err(e) = dec.for_each_entries(&mut each) { let _ = fail(classify(&e), e.to_string()); }
            }
        }
    }
    // 塊で渡らなかったもの: 中身の無いファイルは取れた (0 バイト)、塊のあるものは取れなかった
    for (j, e) in ar.files.iter().enumerate() {
        if e.is_directory || done[j] { continue; }
        let why = if ar.stream_map.file_block_index[j].is_none() { 0 } else { 1 };
        ix.extend_from_slice(&[j as u32, o.len() as u32, 0, why]);
    }
    OK
}

/// CRC が合わなかった 1 件の読み口 (読むと誤り)
struct Broken;
impl Read for Broken {
    fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> { Err(std::io::Error::other("CRC mismatch")) }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { out().as_ptr() }   // 結果のバイト列の位置
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { out().len() }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn idx_ptr() -> *const u32 { idx().as_ptr() }   // 区切り (u32 × 4 ずつ) の位置
#[unsafe(no_mangle)]
pub extern "C" fn idx_len() -> usize { idx().len() }   // 区切りの u32 の数
#[unsafe(no_mangle)]
pub extern "C" fn err_ptr() -> *const u8 { unsafe { (*(&raw const ERR)).as_ptr() } }   // 失敗の理由の位置
#[unsafe(no_mangle)]
pub extern "C" fn err_len() -> usize { unsafe { (*(&raw const ERR)).len() } }   // 失敗の理由のバイト数
/// 書庫と結果を手放す
#[unsafe(no_mangle)]
pub extern "C" fn close() {
    unsafe {
        DATA = Vec::new();
        OUT = Vec::new();
        IDX = Vec::new();
    }
}
