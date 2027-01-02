// 【追加 0.1193】7z 書庫 (.7z) の目次と取り出し (zesven 3.2.0)。改良計画 format-research-1206 のお勧め 3。
// 接続は jxl と同じく C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/common/archive/sevenz.ts)。
//   alloc(n) で書庫の置き場を取り、JS が書き込んで open(n) を呼ぶ。書庫は close() まで持つ。
//   open は目次を JSON (out_ptr・out_len) で返す: [[名前, 大きさ, フォルダか, 暗号化か, 更新日時 (FILETIME を 1970 年からのミリ秒に直したもの。無ければ -1)], ...]
//   extract_all(each_limit, total_limit) は中身を順に取り出し、つないだバイト列を out_ptr・out_len に、
//   区切り (目次の番号, 位置, 長さ, 理由の番号) を u32 の並びで idx_ptr・idx_len に置く。理由: 0 = 取れた、1 = 壊れている・未対応、
//   2 = 1 件の上限を超えた、3 = 合計の上限を超えた。ソリッド書庫でも塊を 1 度だけ展開する (順に読む)。順に読めない作り (BCJ2) と
//   順に読んで失敗したものは、1 件ずつ取り出し直す (zesven::Archive)。BCJ2 の塊は 1 度だけ展開して切り分ける (【追加 0.5081】bcj2_folder)。
//   失敗したときは err_ptr・err_len に理由の英文が入る。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
use std::io::{Cursor, Read, Write};
use zesven::streaming::{SolidEntryLocator, StreamingArchive, StreamingConfig};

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

fn config() -> StreamingConfig {   // zesven の流し読みの設定
    let mut c = StreamingConfig::default();
    c.decoder_pool_capacity = None; // 1 本で順に読む (CPU の数を見ない)
    c.max_entries = 65535;
    c.max_compression_ratio = 100_000; // 圧縮率の上限は JS 側の大きさの上限で見る (図面・文書は 1000 倍を超えることがある)
    c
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

fn classify(e: &zesven::Error) -> i32 {   // zesven の誤りを「合言葉が要る (対応していない)」と「壊れている」に分ける (誤りの文で見分ける)
    let s = e.to_string().to_lowercase();
    // AES-256 + SHA-256 の方式番号 06F10701 (zesven は並びを逆に 0x107f106 と書く)
    if s.contains("password") || s.contains("encrypt") || s.contains("aes") || s.contains("6f10701") || s.contains("107f106") { UNSUPPORTED } else { BROKEN }
}

#[unsafe(no_mangle)]
pub extern "C" fn open(n: usize) -> i32 {   // 目次を読んで JSON にする。書庫は DATA の初めの n バイト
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
        let mt = e.modification_time.map_or(-1, |t| (t / 10_000) as i64 - 11_644_473_600_000);   // FILETIME (1601 年からの 100 ナノ秒) → 1970 年からのミリ秒
        s.push_str(&format!(",{},{},{},{}]", e.size, e.is_directory as u8, e.is_encrypted as u8, mt));
    }
    s.push(']');
    *out() = s.into_bytes();
    OK
}

/// 上限を数えながら Vec に書く (超えたら書くのを止めて誤りにする)
struct Capped<'a> { buf: &'a mut Vec<u8>, left: u64 }
impl Write for Capped<'_> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {   // 中身を溜める (上限を超えたら誤り)
        if b.len() as u64 > self.left { return Err(std::io::Error::other("qd-limit")); }
        if self.buf.try_reserve(b.len()).is_err() { return Err(std::io::Error::other("qd-limit")); }
        self.buf.extend_from_slice(b);
        self.left -= b.len() as u64;
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> { Ok(()) }   // することは無い
}


// 【追加 0.5081】BCJ2 の塊 (流れが 4 本) を 1 度だけ展開する (誤り・安定のレビュー 9 巡目 2 回目、94 回目の S1)。
// zesven 3.2.0 の Archive::extract_entry_to_vec_by_index は、BCJ2 の塊では 1 件ごとに 4 本の流れを頭から全部展開し直すので、
// 時間が件数 × 塊の大きさになった (小さな exe・dll 2,000 個 1.4 MB の書庫で 66 秒、その間ページが固まった)。
// ここでは 7-Zip の作る形 (BCJ2 の 4 本の入力が、詰めた流れそのものか、詰めた流れ 1 本を LZMA・LZMA2・無圧縮で戻したもの) だけを扱い、
// ほかの形・大きすぎる塊は None (今までどおり 1 件ずつ) にする。塊の CRC があれば確かめる。
fn bcj2_folder(d: &[u8], h: &zesven::format::parser::ArchiveHeader, fi: usize, cap: u64) -> Option<Result<Vec<u8>, String>> {
    let folders = &h.unpack_info.as_ref()?.folders;
    let f = folders.get(fi)?;
    if !f.uses_bcj2() { return None; }
    let pi = h.pack_info.as_ref()?;
    let base: usize = folders[..fi].iter().map(|x| x.packed_streams.len()).sum();
    let mut at = 32u64.checked_add(pi.pack_pos)?;
    for k in 0..base { at = at.checked_add(*pi.pack_sizes.get(k)?)?; }
    let mut packs: Vec<&[u8]> = Vec::new();
    for k in 0..f.packed_streams.len() {
        let len = *pi.pack_sizes.get(base + k)?;
        let end = at.checked_add(len)?;
        if end > d.len() as u64 { return Some(Err("pack stream out of range".into())); }
        packs.push(&d[at as usize..end as usize]);
        at = end;
    }
    let offs = f.coder_stream_offsets();
    let b = f.coders.iter().position(|c| c.method_id.as_slice() == zesven::codec::method::BCJ2)?;
    if f.coders[b].num_in_streams != 4 || f.coders[b].num_out_streams != 1 { return None; }
    let total = *f.unpack_sizes.get(offs[b].1)?;
    if total > cap { return None; }
    let mut ins: Vec<Vec<u8>> = Vec::new();
    for i in 0..4u64 {
        let in_idx = offs[b].0 as u64 + i;
        if let Some(p) = f.find_packed_stream_index(in_idx) { ins.push(packs.get(p)?.to_vec()); continue; }
        let out_idx = f.find_bind_pair_for_in_stream(in_idx)?.out_index as usize;
        let c = (0..f.coders.len()).find(|&c| offs[c].1 <= out_idx && out_idx < offs[c].1 + f.coders[c].num_out_streams as usize)?;
        let cd = &f.coders[c];
        if cd.num_in_streams != 1 || cd.num_out_streams != 1 { return None; }
        let src = *packs.get(f.find_packed_stream_index(offs[c].0 as u64)?)?;
        let size = *f.unpack_sizes.get(out_idx)?;
        if size > cap { return None; }
        let props = cd.properties.as_deref().unwrap_or(&[]);
        let mut v = Vec::new();
        let need = size.clamp(4096, u64::from(u32::MAX)) as u32;   // 辞書は出る大きさより大きくしない (見出しの値のまま確保すると 4 GB になる)
        let r = match cd.method_id.as_slice() {
            [0x00] => { v.extend_from_slice(src); Ok(v.len()) }
            [0x03, 0x01, 0x01] if props.len() >= 5 => {
                let dict = u32::from_le_bytes([props[1], props[2], props[3], props[4]]).min(need);
                match lzma_rust2::LzmaReader::new_with_props(src, size, props[0], dict, None) {
                    Ok(rd) => rd.take(size).read_to_end(&mut v), Err(e) => return Some(Err(e.to_string())),
                }
            }
            [0x21] if !props.is_empty() => {
                let p = props[0] as u32;
                if p > 40 { return Some(Err("bad LZMA2 dictionary".into())); }
                let dict = if p == 40 { u32::MAX } else { (2 | (p & 1)) << (p / 2 + 11) };
                lzma_rust2::Lzma2Reader::new(src, dict.min(need), None).take(size).read_to_end(&mut v)
            }
            _ => return None,
        };
        if let Err(e) = r { return Some(Err(e.to_string())); }
        if v.len() as u64 != size { return Some(Err("unexpected end of BCJ2 input stream".into())); }
        ins.push(v);
    }
    let range = ins.pop()?; let jump = ins.pop()?; let call = ins.pop()?; let main = ins.pop()?;
    let dec = match zesven::codec::Bcj2Decoder::new(Cursor::new(main), Cursor::new(call), Cursor::new(jump), Cursor::new(range)) {
        Ok(x) => x, Err(e) => return Some(Err(e.to_string())),
    };
    let mut v = Vec::new();
    if let Err(e) = dec.take(total).read_to_end(&mut v) { return Some(Err(e.to_string())); }
    if v.len() as u64 != total { return Some(Err("unexpected end of BCJ2 stream".into())); }
    // 塊の CRC は BCJ2 の出口 (塊の最後の出力) について書かれる
    if let Some(crc) = f.unpack_crc && crc32fast::hash(&v) != crc { return Some(Err("BCJ2 block CRC mismatch".into())); }
    Some(Ok(v))
}

/// 【追加 0.12323】Zstandard (方式 04F71101。7-Zip-zstd・NanaZip・PeaZip などが作る) の塊を 1 度だけ展開する。zesven の Zstandard は C の部品が要る
/// ので使わず、ZIP の Zstandard と同じ ruzstd で読む。後ろに続く実行ファイル向けの変換 (BCJ・ARM など) と Delta も戻す。ほかの方式を挟む塊は None
fn zstd_folder(d: &[u8], h: &zesven::format::parser::ArchiveHeader, fi: usize, cap: u64) -> Option<Result<Vec<u8>, String>> {
    use lzma_rust2::filter::{bcj::BcjReader, delta::DeltaReader};
    const ZSTD: &[u8] = &[0x04, 0xF7, 0x11, 0x01];
    let folders = &h.unpack_info.as_ref()?.folders;
    let f = folders.get(fi)?;
    if f.packed_streams.len() != 1 || !f.coders.iter().any(|c| c.method_id.as_slice() == ZSTD) { return None; }
    if f.coders.iter().any(|c| c.num_in_streams != 1 || c.num_out_streams != 1) { return None; }
    let total = f.unpack_sizes.iter().copied().max()?;
    if total > cap { return None; }
    let pi = h.pack_info.as_ref()?;
    let base: usize = folders[..fi].iter().map(|x| x.packed_streams.len()).sum();
    let mut at = 32u64.checked_add(pi.pack_pos)?;
    for k in 0..base { at = at.checked_add(*pi.pack_sizes.get(k)?)?; }
    let end = at.checked_add(*pi.pack_sizes.get(base)?)?;
    let Some(src) = d.get(at as usize..end as usize) else { return Some(Err("pack stream out of range".into())) };
    // 詰めた流れを受ける処理から、出口につながる処理へ順にたどる (入口・出口は 1 本ずつなので、処理の番号 = 流れの番号)
    let mut c = (0..f.coders.len()).find(|&c| f.find_packed_stream_index(c as u64).is_some())?;
    let mut v: Vec<u8> = Vec::new();
    for step in 0..f.coders.len() {
        let cd = &f.coders[c];
        let size = *f.unpack_sizes.get(c)?;
        let mut o = Vec::new();
        let p = cd.properties.as_deref().unwrap_or(&[]);
        let r = match cd.method_id.as_slice() {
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
        match f.bind_pairs.iter().find(|b| b.out_index == c as u64) { Some(b) => c = b.in_index as usize, None => break }
        if c >= f.coders.len() { return None; }
    }
    if let Some(crc) = f.unpack_crc && crc32fast::hash(&v) != crc { return Some(Err("block CRC mismatch".into())); }
    Some(Ok(v))
}

#[unsafe(no_mangle)]
pub extern "C" fn extract_all(each_limit: f64, total_limit: f64) -> i32 {   // 中身をすべて取り出す (頭の説明のとおり)。each_limit・total_limit は 1 件と合計のバイト数の上限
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
    // 【追加 0.5081】BCJ2 (0.12323 からは Zstandard も) の塊を 1 度だけ展開したもの (塊の番号, 中身。None は 1 件ずつに戻す)
    let mut bcj2: Option<(usize, Option<Vec<u8>>)> = None;
    for i in rest {
        let size = ra.entries()[i].size;
        let start = o.len();
        let loc = locator.get(i);
        let folder = loc.map(|l| l.folder_index);
        let why = if size as f64 > each_limit { 2 } else if (total + size) as f64 > total_limit { 3 } else if folder.is_some_and(|f| bad_folders.contains(&f)) { 1 } else if let Some(r) = loc.and_then(|l| {
            if bcj2.as_ref().map(|x| x.0) != Some(l.folder_index) {
                let h = ar.header();
                let v = match bcj2_folder(d, h, l.folder_index, total_limit as u64).or_else(|| zstd_folder(d, h, l.folder_index, total_limit as u64)) {
                    None => None,
                    Some(Ok(v)) => Some(v),
                    Some(Err(e)) => { let _ = fail(BROKEN, e); bad_folders.push(l.folder_index); Some(Vec::new()) }
                };
                bcj2 = Some((l.folder_index, v));
            }
            let v = bcj2.as_ref()?.1.as_ref()?;
            if bad_folders.contains(&l.folder_index) { return Some(1); }
            let (a, n) = (l.offset as usize, l.size as usize);
            let Some(part) = v.get(a..a.checked_add(n)?) else { let _ = fail(BROKEN, "entry outside BCJ2 block".into()); return Some(1) };
            if ra.entries()[i].crc32.is_some_and(|c| crc32fast::hash(part) != c) { let _ = fail(BROKEN, "CRC mismatch".into()); return Some(1); }
            if o.try_reserve(n).is_err() { return Some(2); }
            o.extend_from_slice(part);
            Some(0)
        }) { r } else {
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
