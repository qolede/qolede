// 【追加 0.6941】DynaCAD の図面 (.dcz) の読み取りのうち、バイトと行をなめる所を全部ここに移した (処理全般の WASM 化 2)。
// src/cad-engine/dcz/reader.ts・dcz-paper.ts・cad-engine/dcz/thumb.ts (0.1342〜0.6940。tests/unit/ref/dcz-ts.ts などに凍結) をそのまま写した。
// 図形 (CadLine など) を作る所・文字 (Shift_JIS) を読む所・部品とまとまりの振り分けは JS に残す (物を作る所)。
//
// 本体は 2 GB 近くになるので、JS と WebAssembly に 2 つ持たないよう、図面 1 つごとに起こした部品 (openKernels) のメモリーに
// ファイルの写し (FILE) と戻した本体 (BODY)・レイヤの区分 (SEC) を置いたまま、壊れの直し・表の読み取り・画像探しをここで行い、
// 最後に JS が本体を写さずに読む (呼ぶのはそれまで。メモリーが広がると JS の見る所が外れるため)。
// 本体の受け皿は戻す前に行の数を数えて (または書いてある大きさで) ちょうどの大きさを取る (倍々に広げて写し直さない)。
use crate::{bytes, set_result, CONSUMED};

pub(crate) const ROW: usize = 32;

static mut FILE: Vec<u8> = Vec::new();
static mut BODY: Vec<u8> = Vec::new();
static mut SEC: Vec<i32> = Vec::new();
/// 【追加 0.10941】dcz_tables の結果 (dcz_layout が部品・まとまり・部分図・画像の名前を決めるのに使う)
static mut TAB: Vec<u32> = Vec::new();
static mut UNPACK: (usize, usize, usize) = (0, 0, 0);   // 戻している途中: 読む位置・戻した行・行の上限

#[allow(static_mut_refs)]
fn file() -> &'static [u8] { unsafe { &FILE } }   // 読み込んだファイルの写し (FILE)
#[allow(static_mut_refs)]
fn body() -> &'static mut Vec<u8> { unsafe { &mut BODY } }   // 読んでいる本体のバイト
/// 【追加 0.10941】戻した本体と dcz_tables の結果 (dcz_layout.rs)
#[allow(static_mut_refs)]
pub(crate) fn body_and_tables() -> (&'static [u8], &'static [u32]) { unsafe { (&BODY, &TAB) } }
/// 【追加 0.10942】行ごとのレイヤの番号 (dcz_tables の後)
#[allow(static_mut_refs)]
pub(crate) fn sec() -> &'static [i32] { unsafe { &SEC } }

fn put_u32s(v: &[u32]) { let mut o = Vec::with_capacity(v.len() * 4); for x in v { o.extend_from_slice(&x.to_le_bytes()); } set_result(o); }   // 32 ビット整数の並びをリトルエンディアンの結果にする
#[inline] fn rd32(s: &[u8], k: usize) -> u32 { u32::from_le_bytes([s[k], s[k + 1], s[k + 2], s[k + 3]]) }
#[inline] fn f64at(s: &[u8], k: usize) -> f64 { f64::from_le_bytes(s[k..k + 8].try_into().unwrap()) }
/// 範囲の外は JS の undefined (どの値とも等しくない) と同じに、比べて合わないことにする
#[inline] fn at(s: &[u8], k: i64) -> i32 { if k >= 0 && (k as usize) < s.len() { s[k as usize] as i32 } else { -1 } }

// ---- ファイルの写し ----
/// 図面のファイルの受け皿 (len バイト) を取り、その位置を返す (JS が書き込む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_file(len: usize) -> *mut u8 { unsafe {
    // JS が全部を書くので 0 で埋めない (WebAssembly のメモリーは広げた所が 0 なので、読まれても値は決まっている)
    let mut v: Vec<u8> = Vec::with_capacity(len);
    v.set_len(len);
    FILE = v;
    (*(&raw mut FILE)).as_mut_ptr()
}}
/// ファイルの写しを放す (本体の表を読む前に、その場所を使えるように)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_file_free() { unsafe { FILE = Vec::new(); }}

// ---- 本体の始まりの候補 (DczReader.candidates) ----
/// from から後ろの最初の 0xFF の位置 (8 バイトずつ見る。JS の indexOf と同じ)
fn find_ff(s: &[u8], from: usize) -> Option<usize> {
    let n = s.len();
    let mut i = from;
    while i + 8 <= n {
        let x = !u64::from_le_bytes(s[i..i + 8].try_into().unwrap());   // 0xFF のバイトが 0 になる
        let z = x.wrapping_sub(0x0101010101010101) & !x & 0x8080808080808080;
        if z != 0 { return Some(i + (z.trailing_zeros() / 8) as usize); }
        i += 8;
    }
    while i < n { if s[i] == 0xff { return Some(i); } i += 1; }
    None
}
fn candidates(u8s: &[u8]) -> Vec<u32> {   // 0xFF が 32 個以上続いたあとに本体の目印が来る位置を、本体の始まりの候補として集める (16 個まで)
    let n = u8s.len();
    let mut out = Vec::new();
    let find = |from: usize| find_ff(u8s, from);
    let mut i = find(0);
    while let Some(ii) = i {
        if ii + 8 > n { break; }
        let mut j = ii;
        while j < n && u8s[j] == 0xff { j += 1; }
        if j + 8 > n { break; }
        if j - ii >= 32 && u8s[j..j + 8] == [0, 0, 0, 0, 3, 0, 0, 0] {
            out.push((j - 4) as u32);
            if out.len() >= 16 { break; }
        }
        i = find(j + 1);
    }
    out
}
/// 候補の位置 (u32 の並び) を結果に置く。data・len が 0 ならファイルの写し
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_candidates(data: *const u8, len: usize) -> u32 { unsafe {
    let s = if data.is_null() { file() } else { bytes(data, len) };
    let c = candidates(s);
    put_u32s(&c);
    c.len() as u32
}}

// ---- 0 の省略と行ごとの XOR を戻す ----
/// pos から rows 組まで読み進めた位置と組の数 (戻さずに数えるだけ)。ファイルの終わりを越える組は残りのバイトだけ読む (dcz_rows と同じ)
fn walk(s: &[u8], mut pos: usize, rows: usize) -> (usize, usize) {
    let len = s.len();
    let mut k = 0;
    while k < rows && pos + 4 <= len {
        let c = rd32(s, pos).count_ones() as usize;
        pos += 4;
        pos = if pos + 32 <= len { pos + c } else { (pos + c).min(len) };
        k += 1;
    }
    (pos, k)
}
/// walk と同じに読み進め、戻した行を out に足す。prev は 1 つ前の行
fn unpack_into(s: &[u8], mut pos: usize, rows: usize, prev: &mut [u8; ROW], out: &mut Vec<u8>) -> usize {
    let len = s.len();
    let mut k = 0;
    while k < rows && pos + 4 <= len {
        let mut m = rd32(s, pos);
        pos += 4;
        // 戻した行 = 前の行 XOR (印のビットの立った所だけファイルのバイト、ほかは 0)。前の行に直に XOR する
        if pos + 32 <= len {
            let src = &s[pos..pos + 32];
            let mut j = 0;
            while m != 0 { prev[m.trailing_zeros() as usize] ^= src[j]; j += 1; m &= m - 1; }
            pos += j;
        } else {
            while m != 0 { let b = m.trailing_zeros() as usize; if pos < len { prev[b] ^= s[pos]; pos += 1; } m &= m - 1; }
        }
        out.extend_from_slice(prev);
        k += 1;
    }
    pos
}
/// ファイルの写しの pos から、行の数 max_rows まで読み進めた位置 (CONSUMED) と行の数 (戻り値)。lim はファイルの何バイト目までを見るか
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_walk(pos: usize, max_rows: usize, lim: usize) -> u32 { unsafe {
    let f = file();
    let s = &f[..lim.min(f.len())];
    let (p, k) = walk(s, pos.min(s.len()), max_rows);
    CONSUMED = p;
    k as u32
}}
/// 本体を戻し始める: 受け皿を cap_rows 行ちょうど取る (足りなければ JS が数え直して呼び直す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_unpack_begin(pos: usize, cap_rows: usize, max_rows: usize) -> *const u8 { unsafe {
    BODY = Vec::new();
    SEC = Vec::new();
    BODY = Vec::with_capacity(cap_rows.min(max_rows).max(1) * ROW);
    UNPACK = (pos, 0, max_rows);
    PREV = [0u8; ROW];
    body().as_ptr()
}}
static mut PREV: [u8; ROW] = [0u8; ROW];
/// 本体を step 行まで戻し進める (進み具合を JS が知らせられるよう区切って呼ぶ)。戻り値 1 = まだ続く、0 = 終わり。CONSUMED = 読んだ位置
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn dcz_unpack_step(step: usize) -> u32 { unsafe {
    let f = file();
    let (pos, rows, max) = UNPACK;
    let b = body();
    // 受け皿 (書いてある大きさか数えた行の数) の分まで。数えた行はファイルにある行の全部なので、受け皿で止まるのは読み終わりと同じ
    let want = step.min(max - rows).min(b.capacity() / ROW - rows);
    let p = unpack_into(f, pos, want, &mut PREV, b);
    let got = b.len() / ROW - rows;
    UNPACK = (p, rows + got, max);
    CONSUMED = p;
    if got == 0 || rows + got >= max || b.len() == b.capacity() { 0 } else { 1 }
}}
#[unsafe(no_mangle)]
pub extern "C" fn dcz_body_ptr() -> *const u8 { body().as_ptr() }   // 戻した本体の位置
#[unsafe(no_mangle)]
pub extern "C" fn dcz_body_len() -> usize { body().len() }   // 戻した本体のバイト数
/// 本体の受け皿を len バイト取る (試験から dczRepair だけを呼ぶとき。JS が書き込む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_body_set(len: usize) -> *mut u8 { unsafe { BODY = vec![0u8; len]; body().as_mut_ptr() }}

/// 本体の始まりの候補 c の、頭の 4000 行の座標のまともな見出しの数 (DczReader.parse の候補選び)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_cand_score(c: usize, sane: f64) -> u32 {
    let f = file();
    let lim = f.len().min(c + 4000 * ROW);
    let mut out = Vec::with_capacity(4000 * ROW);
    let mut prev = [0u8; ROW];
    unpack_into(&f[..lim], c.min(lim), 4000, &mut prev, &mut out);
    score(&out, out.len() / ROW, sane)
}
fn score(d: &[u8], rows: usize, sane: f64) -> u32 {   // 行の並びがどれだけ正しい形か点をつける (最大 4000 行)
    let mut s = 0;
    for r in 0..rows.min(4000) {
        let o = r * ROW;
        if d[o + 3] & 0x80 == 0 || d[o + 5] != 0 || d[o + 6] != 0 || d[o + 7] != 0 { continue; }
        let (x, y) = (f64at(d, o + 16), f64at(d, o + 24));
        if x.abs() < sane && y.abs() < sane { s += 1; }
    }
    s
}
/// 【DczReader.score】戻した行の並びの、座標のまともな見出しの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_score(data: *const u8, len: usize, rows: usize, sane: f64) -> u32 { unsafe { let d = bytes(data, len); score(d, rows.min(len / ROW), sane) }}

fn settings_at(u8s: &[u8], at: i64) -> bool {   // 位置 at から設定の目印 (8 バイト) が始まるか
    const KEY: [u8; 8] = [0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8];
    if at < 0 || at as usize + 8 > u8s.len() { return false; }
    u8s[at as usize..at as usize + 8] == KEY
}
/// 【DczReader.declaredSize】戻した後の大きさ。back = 版ごとに決まった位置 (0 = 分からない版: 152・154・162 を試し、読み終えた所の後ろの「画面設定」で確かめる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_declared(data: *const u8, len: usize, cand: usize, back: usize, declared_max: u32, expanded: f64) -> u32 { unsafe {
    let s = if data.is_null() { file() } else { bytes(data, len) };
    let ss = cand as i64 + 4;
    let read = |bk: i64| -> u32 {
        if ss - bk < 0 || (ss - bk + 4) as usize > s.len() { return 0; }
        let l = rd32(s, (ss - bk) as usize);
        let ok = l as usize >= ROW && (l as usize).is_multiple_of(ROW) && l <= declared_max && ((l as i64 / ROW as i64 - 1) * 4) <= s.len() as i64 - ss - ROW as i64;
        if ok { l } else { 0 }
    };
    if back > 0 { return read(back as i64); }
    for bk in [152i64, 154, 162] {
        let l = read(bk);
        if l == 0 { continue; }
        let max_rows = ((l as f64).min(expanded) / ROW as f64).floor().max(0.0) as usize;
        let (end, _) = walk(s, cand, max_rows);
        if settings_at(s, end as i64 + 10) { return l; }
    }
    0
}}

// ---- 図面の頭の表 (色・ペン・線種) の位置 ----
/// kind 0 = 色の表 (palette)、1 = ペンの色 16 色 (pens)、2 = 線種の最初の名前「破線」(lineTypes)。見つからなければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_find(data: *const u8, len: usize, kind: u32, end: f64) -> i32 { unsafe {
    let s = if data.is_null() { file() } else { bytes(data, len) };
    let n = s.len() as i64;
    let end = if end.is_nan() { 0 } else { end.max(-1.0).min(1e15) as i64 };
    let eq = |i: i64, key: &[i32]| key.iter().enumerate().all(|(k, &v)| at(s, i + k as i64) == v);
    match kind {
        0 => {
            let lim = end.min(n) - (4 + 1024 + 20);
            let mut i = 0x400i64;
            while i <= lim {
                if eq(i, &[0x77, 0xbb, 0xbb, 0]) && eq(i + 4 + 1024, &[0x66, 0xbb, 0xcc, 0, 0xff, 0x55, 0x88, 0]) { return i as i32; }
                i += 1;
            }
            -1
        }
        1 => {
            const KEY: [i32; 16] = [0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff];
            let mut i = 0x400i64;
            while i + 64 <= end { if eq(i, &KEY) { return i as i32; } i += 1; }
            -1
        }
        _ => {
            let mut i = 0x400i64 + 0x58;
            while i + 4 <= end { if eq(i, &[0x94, 0x6a, 0x90, 0xfc]) { return i as i32; } i += 1; }
            -1
        }
    }
}}

// ---- 本体の後ろの画像 (DczReader.images・oleImages) ----
fn is_wmf(s: &[u8], k: usize) -> bool { s[k] == 1 && s[k + 1] == 0 && s[k + 2] == 9 && s[k + 3] == 0 && s[k + 4] == 0 && s[k + 5] == 3 }   // 位置 k が WMF の見出し (種類 1・長さ 9・版 0x300) か
fn alnum(c: u8) -> bool { c.is_ascii_digit() || c.is_ascii_uppercase() || c.is_ascii_lowercase() || c == 0x5f }   // 英数字か下線か
fn is_ole_class_name(s: &[u8], end: i64) -> bool {   // end の手前が OLE のクラス名 (英数字と下線の 64 字まで) の形か
    for len in 1..=64i64 {
        let st = end - len;
        if st < 6 { return false; }
        if !alnum_at(s, st + len - 1) { return false; }
        if at(s, st - 2) | (at(s, st - 1) << 8) == len as i32 && at(s, st - 6) == 0xff && at(s, st - 5) == 0xff {
            for i in st..end { if !alnum_at(s, i) { return false; } }
            return true;
        }
    }
    false
}
fn alnum_at(s: &[u8], i: i64) -> bool { let c = at(s, i); c >= 0 && alnum(c as u8) }   // 位置 i が英数字か (範囲の外は偽)
/// 【追加 0.12891】st から始まる TIFF (II 2A 00) の長さ (IFD の値と画素の置き場の終わり)。TIFF の形でなければ None
fn tiff_len(s: &[u8], st: usize) -> Option<usize> {
    let t = &s[st..];
    let n = t.len();
    let u16at = |o: usize| -> Option<u64> { Some(u16::from_le_bytes(t.get(o..o + 2)?.try_into().ok()?) as u64) };
    let u32at = |o: usize| -> Option<u64> { Some(u32::from_le_bytes(t.get(o..o + 4)?.try_into().ok()?) as u64) };
    let size = [0u64, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
    let mut ifd = u32at(4)? as usize;
    let mut end = 8u64;
    let mut pages = 0;
    while ifd >= 8 && pages < 64 {
        let cnt = u16at(ifd)? as usize;
        if cnt == 0 || cnt > 512 { return None; }
        end = end.max((ifd + 2 + cnt * 12 + 4) as u64);
        let (mut off, mut len): (Vec<u64>, Vec<u64>) = (Vec::new(), Vec::new());
        for k in 0..cnt {
            let e = ifd + 2 + k * 12;
            let (tag, ty, c) = (u16at(e)?, u16at(e + 2)? as usize, u32at(e + 4)?);
            let w = *size.get(ty)?;
            let bytes = w.checked_mul(c)?;
            if bytes > n as u64 { return None; }
            let at = if bytes > 4 { let p = u32at(e + 8)?; end = end.max(p + bytes); p as usize } else { e + 8 };
            if matches!(tag, 273 | 279 | 324 | 325) {
                let v = (0..c as usize).map(|i| if ty == 3 { u16at(at + i * 2) } else { u32at(at + i * 4) }).collect::<Option<Vec<u64>>>()?;
                if tag == 273 || tag == 324 { off = v; } else { len = v; }
            }
        }
        for (o, l) in off.iter().zip(&len) { end = end.max(o + l); }
        ifd = u32at(ifd + 2 + cnt * 12)? as usize;
        pages += 1;
    }
    if pages == 0 || end > n as u64 { None } else { Some(end as usize) }
}
/// 【追加 0.13051】st から始まる JPEG の終わり (EOI の次)。区分の印と長さを順にたどる (Exif の中の小さい JPEG の FF D9 は区分ごと飛ぶ)。
/// 形がたどれなければ None
fn jpeg_end(s: &[u8], st: usize) -> Option<usize> {
    let n = s.len();
    let mut p = st + 2;
    loop {
        if p + 2 > n || s[p] != 0xff { return None; }
        let m = s[p + 1];
        match m {
            0xff => p += 1,   // 詰め物
            0xd9 => return Some(p + 2),
            0x01 | 0xd0..=0xd7 => p += 2,
            0x00 | 0xd8 => return None,
            _ => {
                if p + 4 > n { return None; }
                let l = u16::from_be_bytes([s[p + 2], s[p + 3]]) as usize;
                if l < 2 || p + 2 + l > n { return None; }
                p += 2 + l;
                if m == 0xda {   // 走査の中身: 次の印 (FF 00 と RST は中身) まで
                    while p + 1 < n && !(s[p] == 0xff && !matches!(s[p + 1], 0x00 | 0xff | 0xd0..=0xd7)) { p += 1; }
                }
            }
        }
    }
}
/// 【追加 0.13051】st の JPEG に MPF (複数画像の形式) の索引があるとき、索引の画像の終わりのうち最も後ろ。カメラの写真は本画像の後ろに控えの画像が続き、
/// 一式で 1 枚と数える。索引は APP2 "MPF\0" の中の TIFF の形で、タグ 0xB002 の 1 件 16 バイト (属性・大きさ・位置・従属 2 つ)。位置は II/MM の頭から、0 は本画像
fn mpf_end(s: &[u8], st: usize) -> Option<usize> {
    let n = s.len();
    let mut p = st + 2;
    let h = loop {
        if p + 4 > n || s[p] != 0xff { return None; }
        let m = s[p + 1];
        if m == 0xff { p += 1; continue; }
        if m == 0xda || m == 0xd9 { return None; }
        if m == 0x01 || (0xd0..=0xd7).contains(&m) { p += 2; continue; }
        let l = u16::from_be_bytes([s[p + 2], s[p + 3]]) as usize;
        if l < 2 || p + 2 + l > n { return None; }
        if m == 0xe2 && l >= 14 && s[p + 4..p + 8] == *b"MPF\0" { break p + 8; }
        p += 2 + l;
    };
    let le = match &s[h..h + 2] { b"II" => true, b"MM" => false, _ => return None };
    let u16at = |o: usize| s.get(o..o.checked_add(2)?).map(|b| if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) });
    let u32at = |o: usize| s.get(o..o.checked_add(4)?).map(|b| { let a = [b[0], b[1], b[2], b[3]]; (if le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) }) as usize });
    let ifd = h.checked_add(u32at(h + 4)?)?;
    for i in 0..u16at(ifd)? as usize {
        let e = ifd.checked_add(2 + i * 12)?;
        if u16at(e)? != 0xb002 { continue; }
        let (count, at) = (u32at(e + 4)?, h.checked_add(u32at(e + 8)?)?);
        let mut end = None;
        for k in 0..(count / 16).min(256) {
            let q = at.checked_add(k * 16)?;
            let (size, off) = (u32at(q + 4)?, u32at(q + 8)?);
            let a = if off == 0 { st } else { h.checked_add(off)? };
            let Some(b) = a.checked_add(size) else { continue };
            if b <= n && s.get(a..a + 2) == Some(&[0xff, 0xd8][..]) { end = end.max(Some(b)); }
        }
        return end;
    }
    None
}
/// 位置 k が Windows の BMP (BM、ファイル長、0 が 4 バイト、画素の始まり、40 バイトの見出し) なら、ファイル長
fn bmp_len(s: &[u8], k: usize) -> Option<usize> {
    if k + 54 > s.len() || s[k] != b'B' || s[k + 1] != b'M' || rd32(s, k + 6) != 0 || rd32(s, k + 14) != 40 { return None; }
    let (size, off) = (rd32(s, k + 2) as usize, rd32(s, k + 10) as usize);
    (size >= 54 && size <= s.len() - k && off >= 54 && off < size).then_some(size)
}
/// 【DczReader.images】本体の後ろの JPEG・WMF・TIFF・BMP。結果は 1 件 5 つの u32 (種類 0 = JPEG・1 = WMF・2 = TIFF・3 = BMP、始まり、長さ、幅、高さ)、位置の順に max 件まで
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_images(data: *const u8, len: usize, from: f64, max: usize) -> u32 { unsafe {
    let s = if data.is_null() { file() } else { bytes(data, len) };
    let n = s.len();
    let from = if from > 0.0 { from as usize } else { 0 };
    let mut found: Vec<[u64; 6]> = Vec::new();   // 位置、種類、始まり、長さ、幅、高さ
    let mut i = from;
    while found.len() < max {
        let mut st = None;
        let mut tif = None;
        let mut bmp = None;
        let mut k = i;
        while k + 3 <= n {
            if s[k] == 0xff && s[k + 1] == 0xd8 && s[k + 2] == 0xff { st = Some(k); break; }
            // 【追加 0.12891】TIFF は JPEG・WMF と同じ番号の列に入る (JPEG の中の Exif は、JPEG を先に飛ばすので数えない)
            if k + 8 <= n && s[k..k + 4] == [0x49, 0x49, 0x2a, 0] && let Some(l) = tiff_len(s, k) { st = Some(k); tif = Some(l); break; }
            if let Some(l) = bmp_len(s, k) { st = Some(k); bmp = Some(l); break; }
            k += 1;
        }
        let Some(st) = st else { break };
        if let Some(l) = bmp { found.push([st as u64, 3, st as u64, l as u64, 0, 0]); i = st + l; continue; }
        if let Some(l) = tif { found.push([st as u64, 2, st as u64, l as u64, 0, 0]); i = st + l; continue; }
        // 【変更 0.13051】画像が間を空けずに続く図面があるので、区分をたどって終わりを決める。たどれないときだけ、今までの見分け (FF D9 の後に 0 が続く所)
        let walked = jpeg_end(s, st);
        let mut e = walked.unwrap_or(n);
        let mut k = if walked.is_some() { n } else { st + 3 };
        while k + 2 <= n {
            if s[k] == 0xff && s[k + 1] == 0xd9 {
                let mut z = k + 2;
                while z < n && z < k + 6 && s[z] == 0 { z += 1; }
                if z == n || z == k + 6 { e = k + 2; break; }
            }
            k += 1;
        }
        if let Some(m) = mpf_end(s, st) { e = e.max(m); }
        found.push([st as u64, 0, st as u64, (e - st) as u64, 0, 0]);
        i = e;
    }
    let mut k = from + 20;
    while k + 18 <= n && found.len() < max {
        if is_wmf(s, k) && rd32(s, k - 20) == 0 && rd32(s, k - 16) == 8 {
            let (w, h, size) = (rd32(s, k - 12), rd32(s, k - 8), rd32(s, k + 6) as u64 * 2);
            if w > 0 && h > 0 && size >= 18 && k as u64 + size <= n as u64 {
                found.push([k as u64, 1, k as u64, size, w as u64, h as u64]);
                k += size as usize;
                continue;
            }
        }
        k += 1;
    }
    found.sort_by_key(|f| f[0]);
    found.truncate(max);
    let mut o = Vec::new();
    for f in &found { for &v in &f[1..] { o.push(v as u32); } }
    put_u32s(&o);
    found.len() as u32
}}
/// 貼り付けた物を複合ファイルとして開き、流れ "\x02OlePres000" の見た目の WMF を読む (36 バイト目が長さ、40 バイト目から中身)。
/// 流れはファイルの中で飛び飛びに置かれることがある。返り値は (WMF、幅、高さ、アイコンで貼った物か)。開けないときは None
fn ole_presentation(obj: &[u8]) -> Option<(Vec<u8>, u32, u32, bool)> {
    use std::io::Read;
    let mut f = cfb::CompoundFile::open(std::io::Cursor::new(obj)).ok()?;
    let mut v = Vec::new();
    f.open_stream("/\u{2}OlePres000").ok()?.take(obj.len() as u64).read_to_end(&mut v).ok()?;
    if v.len() < 58 || !is_wmf(&v, 40) { return None; }
    let (w, h, size) = (rd32(&v, 28), rd32(&v, 32), rd32(&v, 36) as usize);
    if w == 0 || h == 0 || size < 18 || size > v.len() - 40 { return None; }
    let icon = f.is_stream("/\u{1}Ole10Native");
    v.truncate(40 + size);
    v.drain(..40);
    Some((v, w, h, icon))
}
/// 【DczReader.oleImages】貼り付けた OLE の物の見た目の WMF。結果は u32 の件数、1 件 6 つの u32 (番号、WMF の並びの中の始まり、長さ、幅、高さ、
/// アイコンか) を件数分、続けて WMF の並び。番号の順
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_ole_images(data: *const u8, len: usize, from: f64, max: usize) -> u32 { unsafe {
    let s = if data.is_null() { file() } else { bytes(data, len) };
    let n = s.len();
    let from = if from > 0.0 { from as usize } else { 0 };
    let mut heads: Vec<usize> = Vec::new();
    let mut k = from + 24;
    while k + 8 <= n && heads.len() < max * 4 {
        if s[k] == 0xd0 && s[k + 1] == 0xcf && s[k + 2] == 0x11 && s[k + 3] == 0xe0 && s[k - 22] == 0 && s[k - 21] == 1
            && ((s[k - 24] == 1 && s[k - 23] == 0x80) || is_ole_class_name(s, k as i64 - 22)) { heads.push(k); }
        k += 1;
    }
    let mut o: Vec<u32> = Vec::new();
    let mut blob: Vec<u8> = Vec::new();
    let mut cnt = 0;
    for (j, &hd) in heads.iter().enumerate() {
        let until = if j + 1 < heads.len() { heads[j + 1] } else { n };
        if cnt >= max { break; }
        let add = |wmf: &[u8], w: u32, h: u32, icon: bool, o: &mut Vec<u32>, blob: &mut Vec<u8>| {
            o.extend_from_slice(&[j as u32 + 1, blob.len() as u32, wmf.len() as u32, w, h, icon as u32]);
            blob.extend_from_slice(wmf);
        };
        if let Some((wmf, w, h, icon)) = ole_presentation(&s[hd..until]) { add(&wmf, w, h, icon, &mut o, &mut blob); cnt += 1; continue; }
        // 複合ファイルとして読めないときは、並んだバイトから探す
        let mut k = hd + 20;
        // 見た目の図は、直前に決まった頭 (0xFF 4 つ、2、0、幅、高さ、図の長さ) を持つ。物の中身にも WMF の形の並びが入ることがあるので、
        // 頭のそろった物を選び、無いときだけ 2 と 0 が合う最初の物にする
        let mut pick: Option<[u32; 4]> = None;
        while k + 18 <= until {
            if is_wmf(s, k) && rd32(s, k - 20) == 2 && rd32(s, k - 16) == 0 {
                let (w, h, size) = (rd32(s, k - 12), rd32(s, k - 8), rd32(s, k + 6) as u64 * 2);
                if w > 0 && h > 0 && size >= 18 && k as u64 + size <= n as u64 {
                    let full = k >= hd + 24 && rd32(s, k - 24) == u32::MAX && rd32(s, k - 4) as u64 == size;
                    if full || pick.is_none() { pick = Some([k as u32, size as u32, w, h]); }
                    if full { break; }
                }
            }
            k += 1;
        }
        if let Some([at, size, w, h]) = pick { add(&s[at as usize..(at + size) as usize], w, h, false, &mut o, &mut blob); cnt += 1; }
    }
    let mut out = Vec::with_capacity(4 + o.len() * 4 + blob.len());
    for x in std::iter::once(&(cnt as u32)).chain(&o) { out.extend_from_slice(&x.to_le_bytes()); }
    out.extend_from_slice(&blob);
    set_result(out);
    cnt as u32
}}

// ---- 壊れた所の後ろを読み直す (dczRepair) ----
const REPAIR_ZERO: [usize; 15] = [1, 2, 6, 7, 3, 5, 9, 10, 11, 13, 14, 15, 4, 8, 12];
const REPAIR_STRICT: [usize; 4] = [1, 2, 6, 7];
const REPAIR_MAX: usize = 8;
const REPAIR_TAIL: i64 = 256;
fn type_ok(t: u8) -> bool { t == 0x10 || (0x80..=0xa5).contains(&t) }   // 行の種類の値として正しいか
fn type_fits(t: i32, n: i64) -> bool {   // 種類 t の行の数 n が決まった個数に合うか
    let a: &[i64] = match t {
        0x81 => &[2, 3], 0x85 => &[6, 7], 0x8b => &[7, 9], 0x8a => &[4], 0x10 => &[7], 0x95 => &[5], 0x88 => &[6], 0x8c => &[5], 0x96 => &[6], 0x97 => &[6],
        0x8d => &[8], 0x86 => &[5], 0x94 => &[7, 8], 0x82 | 0x83 | 0x8e | 0x90 | 0x98 | 0x93 | 0x91 => &[0], _ => return false,
    };
    if a[0] == 0 { n >= 4 } else { a.contains(&n) }
}
struct Split { k: i64, after: f64, before: f64, n: i64 }
fn split(on: &[u8], w: Option<&[u8]>, from: i64, nn: i64) -> Option<Split> {   // 後ろから見て、形が正しく続く範囲の境 (Split) を探す
    let (mut best, mut best_s, mut s) = (-1i64, 0i64, 0i64);
    let mut r = nn - 1;
    while r >= from {
        if w.is_none_or(|w| w[r as usize] != 0) {
            s += if on[r as usize] != 0 { 1 } else { -1 };
            if s > best_s { best_s = s; best = r; }
        }
        r -= 1;
    }
    if best < 0 { return None; }
    let (mut a, mut an, mut b, mut bn) = (0i64, 0i64, 0i64, 0i64);
    for r in from.max(0)..nn {
        if w.is_some_and(|w| w[r as usize] == 0) { continue; }
        if r < best { bn += 1; b += on[r as usize] as i64; } else { an += 1; a += on[r as usize] as i64; }
    }
    Some(Split { k: best, after: if an > 0 { a as f64 / an as f64 } else { 0.0 }, before: if bn > 0 { b as f64 / bn as f64 } else { 0.0 }, n: an })
}
fn zero_shifts(d: &[u8], nn: i64, cols: &[usize], from: i64) -> [Option<(i64, u8)>; ROW] {   // 列ごとの 0 のずれ (位置と値) を調べる
    let mut out: [Option<(i64, u8)>; ROW] = [None; ROW];
    let q = nn - ((nn - from) >> 4);
    let half = from + ((nn - from) >> 1);
    let mut z = [0u32; ROW];
    for r in q.max(0)..nn { let o = r as usize * ROW; for &c in cols { if d[o + c] == 0 { z[c] += 1; } } }
    let live: Vec<usize> = cols.iter().copied().filter(|&c| !((z[c] as i64) * 2 > nn - q)).collect();
    if live.is_empty() { return out; }
    let mut cnt = vec![0u32; ROW * 256];
    for r in half.max(0)..nn { let o = r as usize * ROW; for &c in &live { cnt[c * 256 + d[o + c] as usize] += 1; } }
    let mut pick = Vec::new();
    for &c in &live {
        let (mut v, mut n) = (0usize, 0u32);
        for x in 1..256 { if cnt[c * 256 + x] > n { n = cnt[c * 256 + x]; v = x; } }
        if v == 0 || n <= cnt[c * 256] || n < 16 { continue; }
        pick.push((c, v as u8));
    }
    let mut on = vec![0u8; nn as usize];
    let mut w = vec![0u8; nn as usize];
    for (c, v) in pick {
        on.fill(0); w.fill(0);
        for r in from.max(0)..nn { let x = d[r as usize * ROW + c]; if x == v || x == 0 { w[r as usize] = 1; on[r as usize] = (x == v) as u8; } }
        let Some(sp) = split(&on, Some(&w), from, nn) else { continue };
        if sp.n < 16 || sp.after < 0.8 || sp.before > 0.2 { continue; }
        out[c] = Some((sp.k, v));
    }
    out
}
fn type_shift(d: &[u8], nn: i64, from: i64) -> i64 {   // 種類の列のずれを調べる (見つからなければ -1)
    let (mut h, mut bad) = (0i64, 0i64);
    for r in (nn - ((nn - from) >> 2)).max(0)..nn { let o = r as usize * ROW; if d[o + 3] & 0x80 != 0 { h += 1; if !type_ok(d[o]) { bad += 1; } } }
    if h < 16 || (bad as f64) < h as f64 * 0.7 { return -1; }
    let mut on = vec![0u8; nn as usize];
    let mut w = vec![0u8; nn as usize];
    for r in from.max(0)..nn {
        let o = r as usize * ROW;
        if d[o + 3] & 0x80 == 0 { continue; }
        w[r as usize] = 1;
        on[r as usize] = if type_ok(d[o]) { 0 } else { 1 };
    }
    match split(&on, Some(&w), from, nn) { Some(sp) if sp.n >= 16 && sp.after >= 0.8 && sp.before < 0.2 => sp.k, _ => -1 }
}
#[inline] fn sane(x: f64, lim: f64) -> bool { x == 0.0 || (x.is_finite() && x.abs() < lim && x.abs() > 1e-6) }
fn coord_shift(d: &[u8], nn: i64, base: usize, from: i64, lim: f64) -> i64 {   // 座標の列のずれを調べる (見つからなければ -1)
    let insane = |r: i64| -> u8 { if sane(f64at(d, r as usize * ROW + base), lim) { 0 } else { 1 } };
    let mut bad = 0i64;
    let q0 = nn - ((nn - from) >> 2);
    for r in q0.max(0)..nn { bad += insane(r) as i64; }
    if nn - q0 < 32 || (bad as f64) < (nn - q0) as f64 * 0.6 { return -1; }
    let mut on = vec![0u8; nn as usize];
    for r in from.max(0)..nn { on[r as usize] = insane(r); }
    match split(&on, None, from, nn) { Some(sp) if sp.n >= 32 && sp.after >= 0.7 && sp.after - sp.before >= 0.45 => sp.k, _ => -1 }
}
fn hist_all(d: &[u8], a: i64, b: i64) -> Vec<f64> {   // 行 a〜b の列ごとのバイトの出方の割合を数える
    let mut cnt = vec![0u32; ROW * 256];
    let mut r = a.max(0);
    while r < b { let o = r as usize * ROW; for c in 0..ROW { cnt[c * 256 + d[o + c] as usize] += 1; } r += 1; }
    let n = (b - a).max(1) as f64;
    cnt.iter().map(|&x| x as f64 / n).collect()
}
fn quality(d: &[u8], nn: i64, k: i64, dd: Option<&[u8; ROW]>, lim: f64) -> (f64, f64) {   // 位置 k 以降の行の質 (覆う割合・正しい行の割合) を測る
    let b = |r: i64, c: usize| -> u8 { d[r as usize * ROW + c] ^ dd.map_or(0, |x| x[c]) };
    let dbl = |r: i64, base: usize| -> f64 { let mut t = [0u8; 8]; for i in 0..8 { t[i] = b(r, base + i); } f64::from_le_bytes(t) };
    let end = nn.min(k + 65536);
    let (mut cov, mut rows, mut good) = (0i64, 0i64, 0i64);
    let mut r = k;
    while r < end {
        let n = (b(r, 4) as i32 | (b(r, 5) as i32) << 8 | (b(r, 6) as i32) << 16 | (b(r, 7) as i32) << 24) as i64;
        if b(r, 3) & 0x80 != 0 && n > 0 && n < 4096 && r + n <= nn && type_fits(b(r, 0) as i32, n) {
            cov += n;
            let mut q = r + 1;
            while q < r + n && q < end { rows += 1; if sane(dbl(q, 16), lim) && sane(dbl(q, 24), lim) { good += 1; } q += 1; }
            r += n;
        } else { r += 1; }
    }
    (cov as f64 / (end - k).max(1) as f64, if rows > 0 { good as f64 / rows as f64 } else { 0.0 })
}
fn repair(d: &mut [u8], lim: f64) -> Vec<u32> {   // 壊れた行を直して (直した数・捨てた数・直した行) を返す
    let nn = (d.len() / ROW) as i64;
    let (mut fixes, mut dropped, mut fixed_rows) = (0u32, 0u32, Vec::<u32>::new());
    if nn < 64 { return vec![0, 0]; }
    let mut from = 0i64;
    for it in 0..REPAIR_MAX {
        let mut k = -1i64;
        let zs = zero_shifts(d, nn, &REPAIR_ZERO, from);
        for &c in &REPAIR_ZERO { if let Some((fk, _)) = zs[c] && (k < 0 || fk < k) { k = fk; } }
        let kt = type_shift(d, nn, from);
        if kt >= 0 && (k < 0 || kt < k) { k = kt; }
        for base in [16usize, 24] { let kc = coord_shift(d, nn, base, from, lim); if kc >= 0 && (k < 0 || kc < k) { k = kc; } }
        if k < 0 || nn - k < REPAIR_TAIL.min(nn >> 2) { break; }
        let mut dd = [0u8; ROW];
        let (b1, b0) = ((k - 32).max(0), from);
        let a0 = nn.min(k + 320);
        let hb_all = if b1 - b0 >= 64 { Some(hist_all(d, b0, b1)) } else { None };
        let ha_all = hist_all(d, if a0 < nn - 16 { a0 } else { k }, nn);
        for c in 0..ROW {
            if let Some((zk, zv)) = zs[c] && (zk - k).abs() < 400 { dd[c] = zv; continue; }
            let hb = hb_all.as_ref().map(|h| &h[c * 256..c * 256 + 256]);
            let ha = &ha_all[c * 256..c * 256 + 256];
            let ov = |dl: usize| -> f64 { let mut s = 0.0; for x in 0..256 { let p = match hb { Some(h) => h[x], None => if x == 0 { 1.0 } else { 0.0 } }; s += p.min(ha[x ^ dl]); } s };
            let (mut best, mut best_ov) = (0usize, ov(0));
            for dl in 1..256 { let o = ov(dl); if o > best_ov { best_ov = o; best = dl; } }
            if best != 0 && best_ov >= ov(0) + 0.1 { dd[c] = best as u8; }
        }
        let lo = if a0 < nn - 16 { a0 } else { k };
        let hi = nn.min(lo + 8192);
        let u = |d: &[u8], dd: &[u8; ROW], r: i64, c: usize| d[r as usize * ROW + c] ^ dd[c];
        let is_h = |d: &[u8], dd: &[u8; ROW], r: i64| u(d, dd, r, 3) & 0x80 != 0;
        let heads_of = |d: &[u8], dd: &[u8; ROW]| -> Vec<i64> { (lo.max(0)..hi).filter(|&r| is_h(d, dd, r) && u(d, dd, r, 5) == 0 && u(d, dd, r, 6) == 0 && u(d, dd, r, 7) == 0).collect() };
        if dd[4] != 0 || zs[4].is_some() || it == 0 {
            let heads = heads_of(d, &dd);
            let chain = |dl: u8| -> i64 { let mut n = 0; for &r in &heads { let q = r + (d[r as usize * ROW + 4] ^ dl) as i64; if q > r && q < nn && is_h(d, &dd, q) { n += 1; } } n };
            let (mut best, mut best_n) = (dd[4], chain(dd[4]));
            for dl in 0..=255u8 { let n = chain(dl); if n as f64 > best_n as f64 + heads.len() as f64 * 0.05 { best_n = n; best = dl; } }
            dd[4] = best;
        }
        {
            let heads = heads_of(d, &dd);
            let fit = |dl: u8| -> i64 { heads.iter().filter(|&&r| type_fits((d[r as usize * ROW] ^ dl) as i32, u(d, &dd, r, 4) as i64)).count() as i64 };
            let (mut best, mut best_n) = (dd[0], fit(dd[0]));
            for dl in 0..=255u8 { let n = fit(dl); if n as f64 > best_n as f64 + heads.len() as f64 * 0.02 { best_n = n; best = dl; } }
            dd[0] = best;
        }
        for base in [16usize, 24] {
            let mut vals: Vec<f64> = Vec::new();
            for r in from.max(b1 - 8192).max(0)..b1 { let x = f64at(d, r as usize * ROW + base); if x != 0.0 && x.is_finite() && x.abs() < lim && x.abs() > 1e-6 { vals.push(x); } }
            vals.sort_by(|p, q| p.partial_cmp(q).unwrap());
            let ln = vals.len();
            let vlo = if ln >= 32 { vals[(ln as f64 * 0.02).floor() as usize] } else { f64::NEG_INFINITY };
            let vhi = if ln >= 32 { vals[(ln as f64 * 0.98).floor() as usize] } else { f64::INFINITY };
            let pad = if vlo.is_finite() { (vhi - vlo) * 0.5 + 1.0 } else { 0.0 };
            let sc = |d22: u8, d23: u8| -> i64 {
                let (mut n, mut in_r) = (0i64, 0i64);
                for r in lo.max(0)..hi {
                    let o = r as usize * ROW + base;
                    let mut t = [0u8; 8];
                    for i in 0..6 { t[i] = d[o + i] ^ dd[base + i]; }
                    t[6] = d[o + 6] ^ d22; t[7] = d[o + 7] ^ d23;
                    let x = f64::from_le_bytes(t);
                    if sane(x, lim) { n += 1; if x == 0.0 || (x >= vlo - pad && x <= vhi + pad) { in_r += 1; } }
                }
                n + in_r
            };
            let (mut b22, mut b23) = (dd[base + 6], dd[base + 7]);
            let mut best_n = sc(b22, b23);
            for x23 in [0u8, 0x40, 0x80, 0xc0, 0x3f, 0x7f, 0xbf, 0xff, 0x01, 0x81] {
                for x22 in [0u8, 0x10, 0x20, 0x30, 0x40, 0x80, 0xf0, 0x08] {
                    let n = sc(dd[base + 6] ^ x22, dd[base + 7] ^ x23);
                    if n > best_n { best_n = n; b22 = dd[base + 6] ^ x22; b23 = dd[base + 7] ^ x23; }
                }
            }
            dd[base + 6] = b22; dd[base + 7] = b23;
        }
        if dd.iter().all(|&x| x == 0) { break; }
        let q0 = quality(d, nn, k, None, lim);
        let q1 = quality(d, nn, k, Some(&dd), lim);
        let only_zero = dd.iter().enumerate().all(|(c, &x)| x == 0 || (c != 8 && c != 12 && zs[c].is_some_and(|(zk, _)| (zk - k).abs() < 400)));
        let better = q1.0 >= 0.5 && (q1.0 >= q0.0 + 0.15 || (q1.0 >= q0.0 - 0.02 && q1.1 >= q0.1 + 0.3));
        let same = only_zero && k - from >= 256 && q1.0 >= q0.0 - 0.02 && q1.1 >= q0.1 - 0.02;
        if !better && !same { from = k + REPAIR_TAIL.min(nn >> 2); continue; }
        for r in k..nn { let o = r as usize * ROW; for c in 0..ROW { d[o + c] ^= dd[c]; } }
        for r in from.max(k - 64).max(0)..nn.min(k + 320) {
            let o = r as usize * ROW;
            let bad = REPAIR_STRICT.iter().filter(|&&c| d[o + c] != 0).count();
            if bad >= 2 { d[o..o + ROW].fill(0); dropped += 1; }
        }
        fixes += 1;
        fixed_rows.push(k as u32);
        from = k + 1;
    }
    let mut out = vec![fixes, dropped];
    out.extend(fixed_rows);
    out
}
/// 【dczRepair】戻した本体の壊れた所の後ろを読み直す (その場で書き換える)。結果は u32 の並び (直した数、0 にした行の数、直した行 …)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_repair(sane_coord: f64) -> u32 {
    let b = body();
    let r = repair(b, sane_coord);
    let fixes = r[0];
    put_u32s(&r);
    fixes
}

// ---- 本体の表 (レイヤの区分・まとまり・部品の表の候補・記録の並び) ----
struct Rows<'a> { d: &'a [u8], n: usize }   // 本体の行 (ROW バイトずつ) を行と位置で読む読み手
impl Rows<'_> {
    // 行 r は呼ぶ側が r < n を確かめている (debug では確かめる)
    #[inline] fn u(&self, r: usize, o: usize) -> u32 { debug_assert!(r < self.n); unsafe { self.d.as_ptr().add(r * ROW + o).cast::<u32>().read_unaligned().to_le() } }
    #[inline] fn b(&self, r: usize, o: usize) -> u8 { debug_assert!(r < self.n); unsafe { *self.d.get_unchecked(r * ROW + o) } }
    #[inline] fn x(&self, r: usize) -> f64 { f64at(self.d, r * ROW + 16) }
    #[inline] fn y(&self, r: usize) -> f64 { f64at(self.d, r * ROW + 24) }
    fn is_head(&self, r: usize, rec_rows: u32) -> bool { let n = self.u(r, 4); self.b(r, 3) & 0x80 != 0 && n > 0 && n < rec_rows && r + n as usize <= self.n }
    /// runTable: 「種類、始まり、行数」の n − 1 行の始まりが 0 から隙間なく並び、行数の合計が tot か (starts に始まりを入れる)
    fn run_table(&self, q: usize, n: usize, tot: u32, kinds: u32, starts: Option<&mut Vec<u32>>) -> bool {
        let mut sum = 0u64;
        let mut st = starts;
        if let Some(s) = st.as_deref_mut() { s.clear(); }
        for k in 1..n {
            if self.u(q + k, 4) as u64 != sum || self.u(q + k, 0) & !kinds != 0 { return false; }
            if let Some(s) = st.as_deref_mut() { s.push(sum as u32); }
            sum += self.u(q + k, 8) as u64;
        }
        sum == tot as u64
    }
    /// layerColumn: 4 つ目の数が 1〜layers の互いに違う数か
    fn layer_column(&self, q: usize, n: usize, layers: u32, seen: &mut Vec<bool>) -> bool {
        let mut used = Vec::new();
        let mut ok = true;
        for k in 1..n {
            let ly = self.u(q + k, 12);
            if self.u(q + k, 0) != 0 || ly < 1 || ly > layers || seen[ly as usize] { ok = false; break; }
            seen[ly as usize] = true;
            used.push(ly as usize);
        }
        for i in used { seen[i] = false; }
        ok
    }
}
/// 表を読む。結果は u32 の並び:
///   [レイヤの区分で分かった行の数, まとまりの表の行 (無ければ 0xffffffff), 中身の頭, 合計, 始まりの数, 部品の表の候補の数, 記録の数, 後ろの索引から先の行の数,
///    始まり …, 部品の表の候補の行 …, 記録 (種類 | 印 << 8 (1 = 部品の中身、2 = 表示しない), 見出しの行, 行の数) …]
/// レイヤの区分 (行ごとのレイヤの番号) は SEC に置く (dcz_sec_ptr)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn dcz_tables(layers: u32, rec_rows: u32) -> u32 { unsafe {
    let d = &BODY[..];
    let n = d.len() / ROW;
    let rs = Rows { d, n };
    let mut seen = vec![false; layers as usize + 2];
    // レイヤの区分の表 (readLayerSections)
    // 【追加 0.1362】レイヤの区分の表。図形はレイヤの順に並び、その前に「u32 0、行数 n、図形の行の合計」の行と
    //   n − 1 行の「0、始まり、行数、レイヤの番号 (1 から)」が置かれる (始まりは表の次の行から数え、前の行の始まり + 行数)。
    //   0.1361 までは図形の 12 バイト目をレイヤとしていたが、見本 22 個で表のレイヤと 1 つも合わない (レイヤではない)。
    //   表に無い行の図形は「レイヤ無し」にする
    let mut sec = vec![0i32; n];
    let mut sec_rows = 0u64;
    let mut q = 0usize;
    while q + 1 < n {
        let (m, tot) = (rs.u(q, 4), rs.u(q, 8));
        if rs.u(q, 0) != 0 || m < 2 || m > layers + 1 || tot < 1 || q as u64 + m as u64 + tot as u64 > n as u64 || rs.b(q, 3) & 0x80 != 0
            || !rs.run_table(q, m as usize, tot, 0, None) || !rs.layer_column(q, m as usize, layers, &mut seen) { q += 1; continue; }
        for k in 1..m as usize {
            let from = (q as u64 + m as u64 + rs.u(q + k, 4) as u64).min(n as u64) as usize;
            let to = (from as u64 + rs.u(q + k, 8) as u64).min(n as u64) as usize;
            let v = rs.u(q + k, 12) as i32;
            if from < to { sec[from..to].fill(v); }
        }
        sec_rows += tot as u64;
        q += m as usize + tot as usize;
    }
    // まとまりの表 (findGroupTable)
    // 【追加 0.1677】まとまり (グループ) の表: 「u32 0、件数 + 1、中身の行の合計」の行の後に、件数だけ「種類 (0・0x200・4)、始まり、行数」の行
    //   (始まりは前の行の始まり + 行数、合計は 3 つ目の数)。その後に中身が並ぶ。まとまりの中身は、その場には描かない。
    //   見える記録の参照 (0x20・0x21・0x90 寸法・0x94 ハッチングの 2 行目) から辿れるものだけ描く。0x90 の 2 行目の 4 バイト目は
    //   寸法を分解した線・点の印・文字のまとまりの番号。0.1676 までは、0x200 の種類で始まる表を「後ろの索引」としてそこで読み終えて
    //   いたので、版 9・16 の寸法 (p9-10 など) と、版 21 の 001 の大部分を描いていなかった。また、表示しない寸法 (区分 0x88) や
    //   雛形に残った使われないまとまりまで描くと二重になる (04-A-1。0.1343 でそこで読み終えた理由)。
    //   レイヤの区分の表 (6.1.1) も同じ形だが、4 つ目の数がレイヤの番号なので見分けられる (layerColumn)。いちばん件数の多い表を使う
    let mut grp: Option<(usize, usize, u32)> = None;
    let mut starts: Vec<u32> = Vec::new();
    let mut tmp: Vec<u32> = Vec::new();
    let mut q = 0usize;
    while q + 3 < n {
        let (m, tot) = (rs.u(q, 4), rs.u(q, 8));
        if !(rs.u(q, 0) != 0 || m < 3 || tot < 1 || rs.b(q, 3) & 0x80 != 0 || q as u64 + m as u64 + tot as u64 > n as u64 || rs.u(q + 1, 4) != 0
            || (grp.is_some() && (m - 1) as usize <= starts.len()))
            && rs.run_table(q, m as usize, tot, 0x206, Some(&mut tmp)) && !rs.layer_column(q, m as usize, layers, &mut seen) {
            grp = Some((q, q + m as usize, tot));
            std::mem::swap(&mut starts, &mut tmp);
        }
        q += 1;
    }
    // 部品の表の候補 (readPartTable の数の条件。縮尺の文字は JS が見る)
    let mut parts: Vec<u32> = Vec::new();
    for r in 6..n {
        if rs.u(r, 0) != 0 || rs.u(r, 4) != 0 || rs.b(r, 8) == 0 { continue; }
        if (1..=5).all(|k| rs.u(r - k, 0) == 0) { parts.push(r as u32); }
    }
    // 記録の並び (listRecords)
    // 【追加 0.1343】図面の後ろの索引: u32 0 の行の後に「00 02 00 00、始まり、行数」の行が 3 つ以上続く。
    // そこから先は図面に描かれない別の塊 (縮小画像にも出ない) なので読まない
    let is_index = |q: usize| q + 3 < n && rs.u(q, 0) == 0 && rs.u(q, 4) > 0 && (1..=3).all(|k| rs.u(q + k, 0) == 0x200);
    let mut recs: Vec<u32> = Vec::new();
    let mut extra = 0u32;
    let mut r = 0usize;
    while r < n && !(rs.is_head(r, rec_rows) && (0x80..=0xa5).contains(&rs.b(r, 0))) { r += 1; }
    while r < n {
        if rs.is_head(r, rec_rows) {
            let mut cnt = rs.u(r, 4);
            let e = r + cnt as usize - 1;
            if rs.b(r, 2) == 1 && cnt > 1 && rs.b(e, 0) == rs.b(r, 0) && rs.b(e, 1) & 0x7f == 0 && rs.b(e, 2) == 0 && rs.b(e, 3) == 0 && rs.x(e) == 0.0 && rs.y(e) == 0.0 { cnt -= 1; }
            let flags = (rs.b(r, 2) & 0x20 != 0) as u32 | (((rs.b(r, 3) & 0x40) == 0) as u32) << 1;
            recs.extend_from_slice(&[rs.b(r, 0) as u32 | flags << 8, r as u32, cnt]);
            r += rs.u(r, 4) as usize;
        } else if is_index(r) && !grp.is_some_and(|(gq, gb, _)| r >= gq && r < gb) { extra = (n - r) as u32; break; }
        else { r += 1; }
    }
    let (gq, gb, gt) = grp.map_or((u32::MAX, 0, 0), |(a, b, c)| (a as u32, b as u32, c));
    let mut out = vec![sec_rows.min(u32::MAX as u64) as u32, gq, gb, gt, starts.len() as u32, parts.len() as u32, (recs.len() / 3) as u32, extra];
    out.extend(starts);
    out.extend(parts);
    out.extend(recs);
    SEC = sec;
    put_u32s(&out);
    TAB = out;
    0
}}
/// 【追加 0.12891】レイヤの区分の表が指す一番大きいレイヤの番号 (dcz_tables の後。無ければ 0)
pub(crate) fn sec_max() -> usize { unsafe { (*(&raw const SEC)).iter().copied().max().unwrap_or(0).max(0) as usize } }
#[unsafe(no_mangle)]
pub extern "C" fn dcz_sec_ptr() -> *const i32 { unsafe { (*(&raw const SEC)).as_ptr() } }   // 行ごとのレイヤの番号 (dcz_tables の後)

// ---- 縮小画像 (dcz-thumb) ----
/// 【findDib】先頭近くの 8 ビットの DIB (頭の 256 KB から探す)。結果は 7 つの u32 (位置、幅、高さ (i32)、色の数、画素の位置、1 行のバイト数、終わり)。見つからなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_dib(data: *const u8, len: usize, total: f64) -> u32 { unsafe {
    let s = bytes(data, len);   // ファイルの頭 (256 KB まで)。total はファイル全体の長さ (画素が収まるかを見る)
    let lim = s.len().min(1 << 18);
    let mut i = 16;
    while i + 40 <= lim {
        if s[i] == 40 && s[i + 1] == 0 && s[i + 2] == 0 && s[i + 3] == 0 {
            let w = rd32(s, i + 4) as i32;
            let h0 = rd32(s, i + 8) as i32;
            let u16at = |k: usize| u16::from_le_bytes([s[k], s[k + 1]]);
            if u16at(i + 12) == 1 && u16at(i + 14) == 8 && rd32(s, i + 16) == 0 {
                let h = (h0 as i64).abs();
                if (1..=2048).contains(&w) && (1..=2048).contains(&h) {
                    let used = rd32(s, i + 32);
                    let ncol = if used > 0 && used <= 256 { used as usize } else { 256 };
                    let pix = i + 40 + ncol * 4;
                    let stride = (w as usize + 3) & !3;
                    if (pix as u64 + stride as u64 * h as u64) as f64 <= total {
                        put_u32s(&[i as u32, w as u32, h0 as u32, ncol as u32, pix as u32, stride as u32, (pix + stride * h as usize) as u32]);
                        return 1;
                    }
                }
            }
        }
        i += 1;
    }
    set_result(Vec::new());
    0
}}
/// 【dczThumbnail】見つけた DIB を RGBA にする (結果 = 幅 × 高さ × 4)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_thumb(data: *const u8, len: usize, at: usize, w: usize, h0: i32, ncol: usize, pix: usize, stride: usize) -> u32 { unsafe {
    let s = bytes(data, len);
    let pal = at + 40;
    let h = (h0 as i64).unsigned_abs() as usize;
    let mut o = vec![0u8; w * h * 4];
    for y in 0..h {
        let src = pix + (if h0 > 0 { h - 1 - y } else { y }) * stride;
        for x in 0..w {
            let c = (s[src + x] as usize).min(ncol - 1);
            let p = pal + c * 4;
            let q = (y * w + x) * 4;
            o[q] = s[p + 2]; o[q + 1] = s[p + 1]; o[q + 2] = s[p]; o[q + 3] = 255;
        }
    }
    set_result(o);
    0
}}

// ---- 縮小画像との見比べ (dcz-paper) ----
#[inline] fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }   // JS の Math.max (NaN があれば NaN)
#[inline] fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) } }
fn mask(rgba: &[u8], n: usize) -> Vec<u8> {   // 下地 (いちばん多い色) と違う画素を 1 にした並び (RGB の差の合計が 40 を超えるもの)
    // いちばん多い色 (同じ数なら先に出た色。JS の Map の順)
    let mut idx: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
    let mut cnt: Vec<(u32, u32)> = Vec::new();
    for i in 0..n {
        let c = (rgba[i * 4] as u32) << 16 | (rgba[i * 4 + 1] as u32) << 8 | rgba[i * 4 + 2] as u32;
        match idx.get(&c) { Some(&k) => cnt[k].1 += 1, None => { idx.insert(c, cnt.len()); cnt.push((c, 1)); } }
    }
    let (mut bg, mut most) = (0u32, -1i64);
    for &(c, k) in &cnt { if k as i64 > most { most = k as i64; bg = c; } }
    let (br, bgg, bb) = ((bg >> 16) as i32, ((bg >> 8) & 255) as i32, (bg & 255) as i32);
    (0..n).map(|i| ((rgba[i * 4] as i32 - br).abs() + (rgba[i * 4 + 1] as i32 - bgg).abs() + (rgba[i * 4 + 2] as i32 - bb).abs() > 40) as u8).collect()
}
fn dilate(m: &[u8], w: usize, h: usize) -> Vec<u8> {   // 白黒画像の黒を 1 画素ふくらませる
    let mut o = vec![0u8; m.len()];
    for y in 0..h { for x in 0..w {
        if m[y * w + x] == 0 { continue; }
        for dy in -1i64..=1 { for dx in -1i64..=1 {
            let (xx, yy) = (x as i64 + dx, y as i64 + dy);
            if xx >= 0 && (xx as usize) < w && yy >= 0 && (yy as usize) < h { o[yy as usize * w + xx as usize] = 1; }
        } }
    } }
    o
}
fn rasterize(segs: &[f64], w: usize, h: usize, win: [f64; 4]) -> Vec<u8> {   // 線分の並びを窓 win に合わせて w×h の白黒画像にする
    let mut out = vec![0u8; w * h];
    let (ww, wh) = (win[2] - win[0], win[3] - win[1]);
    if !(ww > 0.0 && wh > 0.0) { return out; }
    let (wf, hf) = (w as f64, h as f64);
    let s = jmin(wf / ww, hf / wh);
    let x0 = (win[0] + win[2]) / 2.0 - wf / 2.0 / s;
    let y0 = (win[1] + win[3]) / 2.0 - hf / 2.0 / s;
    for g in segs.as_chunks::<4>().0 {
        let (ax, ay, bx, by) = (g[0], g[1], g[2], g[3]);
        let (xa, ya, xb, yb) = ((ax - x0) * s, hf - (ay - y0) * s, (bx - x0) * s, hf - (by - y0) * s);
        if jmax(xa, xb) < 0.0 || jmin(xa, xb) > wf || jmax(ya, yb) < 0.0 || jmin(ya, yb) > hf { continue; }
        if !(xa.abs() < 1e5 && xb.abs() < 1e5 && ya.abs() < 1e5 && yb.abs() < 1e5) { continue; }
        let n = jmax(1.0, jmax((xb - xa).abs(), (yb - ya).abs()).ceil());
        let mut k = 0.0;
        while k <= n {
            let x = (xa + (xb - xa) * k / n).floor();
            let y = (ya + (yb - ya) * k / n).floor();
            if x >= 0.0 && x < wf && y >= 0.0 && y < hf { out[y as usize * w + x as usize] = 1; }
            k += 1.0;
        }
    }
    out
}
fn fscore(m: &[u8], md: &[u8], r: &[u8], w: usize, h: usize) -> f64 {   // 白黒画像 m と基準 r の近さを適合率と再現率の F 値で測る (md・rd は太らせたもの)
    let rd = dilate(r, w, h);
    let (mut rn, mut r_in, mut mn, mut m_in) = (0u64, 0u64, 0u64, 0u64);
    for i in 0..m.len() {
        if r[i] != 0 { rn += 1; if md[i] != 0 { r_in += 1; } }
        if m[i] != 0 { mn += 1; if rd[i] != 0 { m_in += 1; } }
    }
    let p = r_in as f64 / (rn.max(1)) as f64;
    let q = m_in as f64 / (mn.max(1)) as f64;
    if p + q > 0.0 { 2.0 * p * q / (p + q) } else { 0.0 }
}
/// 【thumbMask】縮小画像の線の画素 (結果 = w × h)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn thumb_mask(rgba: *const u8, n: usize) -> u32 { unsafe { let s = bytes(rgba, n * 4); set_result(mask(s, n)); 0 }}
/// 【dilate】3×3 に太らせる (結果 = w × h)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn thumb_dilate(m: *const u8, w: usize, h: usize) -> u32 { unsafe { let s = bytes(m, w * h); set_result(dilate(s, w, h)); 0 }}
/// 【rasterize】線分 (f64 × 4 × ns) を範囲 win (f64 × 4: minX, minY, maxX, maxY) で w × h に描く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn thumb_rasterize(segs: *const f64, ns: usize, w: usize, h: usize, win: *const f64) -> u32 { unsafe {
    let sg = if ns == 0 { &[][..] } else { std::slice::from_raw_parts(segs, ns * 4) };
    let wn = std::slice::from_raw_parts(win, 4);
    set_result(rasterize(sg, w, h, [wn[0], wn[1], wn[2], wn[3]]));
    0
}}
/// 【dczPaperScore】縮小画像 (rgba) と線分の重なりの F 値を 3 つの範囲 (f64 × 12) で。結果 = f64 × 3
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_paper_score(rgba: *const u8, w: usize, h: usize, segs: *const f64, ns: usize, wins: *const f64) -> u32 { unsafe {
    let px = bytes(rgba, w * h * 4);
    let sg = if ns == 0 { &[][..] } else { std::slice::from_raw_parts(segs, ns * 4) };
    let wn = std::slice::from_raw_parts(wins, 12);
    let m = mask(px, w * h);
    let md = dilate(&m, w, h);
    let mut o = Vec::with_capacity(24);
    for k in 0..3 {
        let f = fscore(&m, &md, &rasterize(sg, w, h, [wn[k * 4], wn[k * 4 + 1], wn[k * 4 + 2], wn[k * 4 + 3]]), w, h);
        o.extend_from_slice(&f.to_le_bytes());
    }
    set_result(o);
    0
}}
/// 【DczReader.isOleClassName】end の直前が MFC の CArchive の新しい型の印か (1 = そう)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_is_ole_class(data: *const u8, len: usize, end: f64) -> u32 { unsafe { is_ole_class_name(bytes(data, len), end as i64) as u32 }}
