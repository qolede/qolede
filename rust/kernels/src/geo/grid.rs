// 【追加 0.9701】グリッドデータ (formats/geo/grid-read.ts・grid-view.ts) の数の読みと段彩・3D の網 (作者の依頼 2026-12-18
// 「グリッドデータ (JPGIS・.asc・XYZ) の数の読みと段彩・網の関係の処理を Rust/WebAssembly に移す」)。
// 0.9692 までの TypeScript (tests/unit/ref/grid-read-ts.ts・grid-view-ts.ts に凍結) と 1 ビットも違わない値を返す。
//   ・ESRI ASCII グリッドと JPGIS (gml:tupleList など) の見出しと値 (grid_parse)。JS がファイルの全体を UTF-8 にして受け皿 (grid_in) に置く。
//     値は JS の Number と同じ読み方 (js_number_full: 前後の空白 (全角の空白なども)・Infinity・0x・0o・0b も)。
//   ・X・Y・Z の文字 (grid_xyz_*): バイトのまま行に分けて読み (TS の xyzFast・xyzOfLine と同じ)、点を溜め、升の幅を決め
//     (grid_xyz_steps)、格子にする (grid_xyz_fill)。ファイルの頭が格子に並んだ X Y Z か (grid_xyz_sniff) も。
// 【変更 0.9701】作者の方針 (2026-12-18「直すときに TS と Rust の両方を触らなくて済むように」) で、TS の予備の読み方は持たない。
//   ・段彩の画像 (grid_shade) と 3D の網 (grid_mesh)。
// 1 つのファイルの読みは 1 つの部品 (openKernels) で行う (状態はこの部品の中だけ)。
use crate::points::textpts::number_at;

const NODATA_JPGIS: f64 = -9999.0;
const XYZ_NODATA: f32 = -9999.0;

// ---- 共通の置き場 ----
static mut Z: Vec<f32> = Vec::new();        // 格子の値 (row 0 が北)。値なしは NaN
static mut INP: Vec<u8> = Vec::new();       // JS が文字の切れ端を置く受け皿
static mut OUT: [f64; 32] = [0.0; 32];      // 数の結果 (grid_out で読む)
static mut K: usize = 0;                    // 読んだ値の数

fn z() -> &'static mut Vec<f32> { unsafe { &mut *(&raw mut Z) } }   // 格子の高さの置き場 (Z) を返す
fn inp() -> &'static mut Vec<u8> { unsafe { &mut *(&raw mut INP) } }   // 読み込み中の入力の置き場 (INP) を返す
fn out() -> &'static mut [f64; 32] { unsafe { &mut *(&raw mut OUT) } }   // JS へ返す数の置き場 (OUT、32 個) を返す

/// n 升の格子を値なし (NaN) で用意する
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_z_new(n: usize) -> *mut f32 { unsafe { *z() = vec![f32::NAN; n]; K = 0; z().as_mut_ptr() }}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_z_ptr() -> *mut f32 { z().as_mut_ptr() }   // 高さの置き場の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_z_len() -> usize { z().len() }   // 高さの置き場の個数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_z_free() { *z() = Vec::new(); *inp() = Vec::new(); }   // 高さと入力の置き場を放す
/// len バイトの受け皿 (JS が切れ端を書く)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_in(len: usize) -> *mut u8 { let v = inp(); if v.len() < len { v.resize(len, 0); } v.as_mut_ptr() }
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_out(i: usize) -> f64 { out()[i.min(31)] }   // JS へ返す数の i 番目 (31 を超えたら最後)

/// 値の範囲と数 (TS の stats と同じ。32 ビットに収まらず無限大になった値は値なしにする)。OUT[0..3] = zmin, zmax, valid
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_stats() {
    let (mut lo, mut hi, mut n) = (f64::INFINITY, f64::NEG_INFINITY, 0usize);
    for v in z().iter_mut() {
        if v.is_infinite() { *v = f32::NAN; continue; }
        if !v.is_nan() { n += 1; let d = *v as f64; if d < lo { lo = d; } if d > hi { hi = d; } }
    }
    let o = out();
    if n > 0 { o[0] = lo; o[1] = hi; o[2] = n as f64; } else { o[0] = f64::NAN; o[1] = f64::NAN; o[2] = 0.0; }
}

/// UTF-8 の i バイト目の字と次の位置 (壊れたバイトは U+FFFD として 1 バイト進む。TextDecoder の置き換えと同じく空白でも数字でもない)
fn next_char(b: &[u8], i: usize) -> (u32, usize) {
    let c = b[i];
    if c < 0x80 { return (c as u32, i + 1); }
    let (n, init) = if c & 0xE0 == 0xC0 { (1, (c & 0x1F) as u32) } else if c & 0xF0 == 0xE0 { (2, (c & 0x0F) as u32) } else if c & 0xF8 == 0xF0 { (3, (c & 0x07) as u32) } else { return (0xFFFD, i + 1) };
    if i + n >= b.len() { return (0xFFFD, i + 1); }
    let mut v = init;
    for k in 1..=n { let d = b[i + k]; if d & 0xC0 != 0x80 { return (0xFFFD, i + 1); } v = (v << 6) | (d & 0x3F) as u32; }
    let ok = match n { 1 => v >= 0x80, 2 => v >= 0x800 && !(0xD800..=0xDFFF).contains(&v), _ => (0x10000..=0x10FFFF).contains(&v) };   // 長すぎる書き方・サロゲートは壊れたバイト
    if !ok { return (0xFFFD, i + 1); }
    (v, i + n + 1)
}
/// JS の空白 (String.prototype.trim・正規表現の \s と同じ字)
fn is_js_ws(c: u32) -> bool {
    matches!(c, 9..=13 | 32 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}
/// 前後の JS の空白を除いた範囲
fn js_trim(t: &[u8]) -> &[u8] {
    let mut a = 0;
    while a < t.len() { let (c, n) = next_char(t, a); if !is_js_ws(c) { break; } a = n; }
    let mut z = t.len();
    while z > a {
        let mut st = z - 1;   // 最後の字の始まり
        while st > a && t[st] & 0xC0 == 0x80 && z - st < 4 { st -= 1; }
        let (c, n) = next_char(t, st);
        if n != z || !is_js_ws(c) { break; }
        z = st;
    }
    &t[a..z]
}
/// 0x・0o・0b の数 (digits は印の後)。JS と同じく、最も近い double に丸める (ちょうど半分は偶数へ)
fn radix_num(d: &[u8], bits: u32) -> f64 {
    if d.is_empty() { return f64::NAN; }
    let (mut m, mut taken, mut extra, mut sticky) = (0u64, 0u32, 0i32, false);
    for &c in d {
        let v = match c { b'0'..=b'9' => (c - b'0') as u32, b'a'..=b'f' => (c - b'a' + 10) as u32, b'A'..=b'F' => (c - b'A' + 10) as u32, _ => 99 };
        if v >= (1 << bits) { return f64::NAN; }
        for k in (0..bits).rev() {
            let bit = (v >> k) & 1;
            if taken == 0 && bit == 0 { continue; }   // 頭の 0
            if taken < 64 { m = (m << 1) | bit as u64; taken += 1; } else { extra += 1; if bit != 0 { sticky = true; } }
        }
    }
    if taken == 0 { return 0.0; }
    let len = 64 - m.leading_zeros() as i32;
    let mut e = extra;
    let mant = if len > 53 {
        let sh = (len - 53) as u32;
        let rest = m & ((1u64 << sh) - 1);
        let half = 1u64 << (sh - 1);
        let mut q = m >> sh;
        if rest > half || (rest == half && (sticky || q & 1 == 1)) { q += 1; }
        e += sh as i32;
        q
    } else { if sticky { /* 53 ビットより短いのに後ろがあることはない */ } m };
    let mut v = mant as f64;
    while e > 0 { let k = e.min(1000); v *= 2f64.powi(k); e -= k; }
    v
}
/// JS の Number(字) と同じ値 (StringToNumber)
fn js_number_full(t: &[u8]) -> f64 {
    if !t.is_empty() && t.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'+' | b'e' | b'E')) { return number_at(t, 0, t.len()); }   // よくある形 (空白も印も無い)
    let s = js_trim(t);
    if s.is_empty() { return 0.0; }
    if s.iter().any(|&c| c >= 0x80) { return f64::NAN; }   // 数の字はすべて ASCII
    match s { b"Infinity" | b"+Infinity" => return f64::INFINITY, b"-Infinity" => return f64::NEG_INFINITY, _ => {} }
    if s.len() >= 2 && s[0] == b'0' {
        match s[1] { b'x' | b'X' => return radix_num(&s[2..], 4), b'o' | b'O' => return radix_num(&s[2..], 3), b'b' | b'B' => return radix_num(&s[2..], 1), _ => {} }
    }
    if !s.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'+' | b'e' | b'E')) { return f64::NAN; }
    number_at(s, 0, s.len())   // 10 進の形 (形が違えば NaN)
}

// -------------------------------------------------------------------------------------------------
// ESRI ASCII グリッドの値: 区切りは 32 以下の字とカンマ。値なしの印 nod (32 ビットに丸めた値) と同じか、有限でない値は NaN
// -------------------------------------------------------------------------------------------------
/// s を読み、格子に続けて入れる (格子が埋まったら止める)
fn asc_feed(s: &[u8], nod: f32) {
    let zz = z();
    let (len, n) = (s.len(), zz.len());
    let mut p = 0usize;
    unsafe {
        while p < len && K < n {
            while p < len && (s[p] <= 32 || s[p] == 44) { p += 1; }
            if p >= len { break; }
            let mut q = p;
            while q < len && s[q] > 32 && s[q] != 44 { q += 1; }
            let v = js_number_full(&s[p..q]);
            zz[K] = if v.is_finite() && (v as f32) != nod { v as f32 } else { f32::NAN };
            K += 1;
            p = q;
        }
    }
}

// -------------------------------------------------------------------------------------------------
// JPGIS (GML) の値の並び: 組 (「種別,値」か値だけ) を区切り (ts の字か 32 以下の字) で分け、並べ方の何番目かから格子の位置に入れる
// -------------------------------------------------------------------------------------------------
struct Tup { start_k: f64, n_cell: f64, n1: f64, n2: f64, inner_x: bool, s1p: bool, s2p: bool, nx: f64, cs: Vec<u8>, ts: Vec<u32>, extra: usize, labels: Vec<(Vec<u8>, usize, bool)> }   // labels: 種別の字・数・値なしの種別か
static mut TUP: Option<Tup> = None;
fn tup() -> &'static mut Tup { unsafe { (*(&raw mut TUP)).as_mut().unwrap() } }   // 読み込んだ格子の組 (Tup) を返す

/// 並べ方などを決める。cs・ts は UTF-8 の字。数は TS と同じく f64 で計算する
#[allow(clippy::too_many_arguments)]
fn tuples_begin(start_k: f64, n1: f64, n2: f64, inner_x: bool, s1p: bool, s2p: bool, nx: f64, cs: &[u8], tb: &[u8]) {
    let mut ts = Vec::new();
    let mut i = 0;
    while i < tb.len() { let (c, n) = next_char(tb, i); ts.push(c); i = n; }
    unsafe {
        TUP = Some(Tup { start_k, n_cell: z().len() as f64, n1, n2, inner_x, s1p, s2p, nx, cs: cs.to_vec(), ts, extra: 0, labels: Vec::new() });
        K = 0;
    }
}
fn find(h: &[u8], n: &[u8]) -> Option<usize> {   // h の中で n が最初に現れる位置
    if n.len() == 1 { return h.iter().position(|&c| c == n[0]); }
    if n.len() > h.len() { return None; }
    (0..=h.len() - n.len()).find(|&i| &h[i..i + n.len()] == n)
}
fn rfind(h: &[u8], n: &[u8]) -> Option<usize> {   // h の中で n が最後に現れる位置
    if n.len() == 1 { return h.iter().rposition(|&c| c == n[0]); }
    if n.len() > h.len() { return None; }
    (0..=h.len() - n.len()).rev().find(|&i| &h[i..i + n.len()] == n)
}
/// /データなし|nodata|missing/i (JS の i は ASCII の字だけを大小同じに見る)
fn nodata_label(l: &[u8]) -> bool {
    const JA: &[u8] = "データなし".as_bytes();
    if find(l, JA).is_some() { return true; }
    let low: Vec<u8> = l.iter().map(|c| c.to_ascii_lowercase()).collect();
    find(&low, b"nodata").is_some() || find(&low, b"missing").is_some()
}
/// 組を読む
unsafe fn tuples_feed(s: &[u8]) { unsafe {
    let len = s.len();
    let t = tup();
    let zz = z();
    let cs = t.cs.clone();
    let mut sep = [false; 128];   // 区切りの字の表 (ASCII)。ASCII 以外の区切りの字は wide で見る
    for c in 0..=32 { sep[c] = true; }
    let mut wide: Vec<u32> = Vec::new();
    for &c in &t.ts { if c < 128 { sep[c as usize] = true; } else { wide.push(c); } }
    // i バイト目が区切りの字なら、その字の終わり
    let sep_at = |i: usize| -> Option<usize> {
        let c = s[i];
        if c < 128 { return if sep[c as usize] { Some(i + 1) } else { None }; }
        if wide.is_empty() { return None; }
        let (u, n) = next_char(s, i);
        if wide.contains(&u) { Some(n) } else { None }
    };
    let mut last = usize::MAX;   // 前の組の種別 (同じ種別が続くことが多い)
    let mut p = 0usize;
    while p < len {
        while p < len { match sep_at(p) { Some(n) => p = n, None => break } }
        if p >= len { break; }
        let mut q = p;
        // 【修正 0.9702】字ごとに進める (0.9701 はバイトごとで、ts に U+FFFD があると多バイトの字の途中のバイトを区切りと見た)
        while q < len && sep_at(q).is_none() { q = if s[q] < 0x80 { q + 1 } else { next_char(s, q).1 }; }
        let tu = &s[p..q];
        p = q;
        let c = rfind(tu, &cs);
        let label: &[u8] = match c { Some(_) => &tu[..find(tu, &cs).unwrap()], None => &[] };   // 種別は最初の cs の前、値は最後の cs の後 (TS と同じ)
        let vs = match c { Some(c) => &tu[c + cs.len()..], None => tu };
        let mut v = js_number_full(vs);
        // 種別を数える (値なしの種別かは、初めて出たときに 1 度だけ見る)
        let nodata = if label.is_empty() { false } else {
            let at = if last < t.labels.len() && t.labels[last].0 == label { Some(last) } else { t.labels.iter().position(|e| e.0 == label) };
            match at {
                Some(i) => { last = i; let e = &mut t.labels[i]; e.1 += 1; e.2 }
                None => { let nd = nodata_label(label); t.labels.push((label.to_vec(), 1, nd)); last = t.labels.len() - 1; nd }
            }
        };
        if !v.is_finite() || v <= NODATA_JPGIS || nodata { v = f64::NAN; }
        // put (TS と同じ式を f64 で。整数でない・範囲の外の位置には書かない = Float32Array と同じ)
        let kk = t.start_k + K as f64;
        K += 1;
        if kk >= t.n_cell { t.extra += 1; continue; }
        let q1 = kk % t.n1;
        let q2 = (kk - q1) / t.n1;
        let a1 = if t.s1p { q1 } else { t.n1 - 1.0 - q1 };
        let a2 = if t.s2p { q2 } else { t.n2 - 1.0 - q2 };
        let (i, j) = if t.inner_x { (a1, a2) } else { (a2, a1) };
        let at = j * t.nx + i;
        if at >= 0.0 && at < t.n_cell && at == at.floor() { zz[at as usize] = v as f32; }
    }
}}
/// 種別の字は grid_label_ptr・grid_label_len、数は grid_label_count (種別の数は grid_parse の OUT)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_label_ptr(i: usize) -> *const u8 { tup().labels[i].0.as_ptr() }
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_label_len(i: usize) -> usize { tup().labels[i].0.len() }   // 種別 i の字の長さ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_label_count(i: usize) -> f64 { tup().labels[i].1 as f64 }   // 種別 i の数

// -------------------------------------------------------------------------------------------------
// 【追加 0.9702】ファイル全体の読み (JPGIS の XML の形・ESRI ASCII の見出し・向きのそろえ)。JS は文字 (UTF-8) を受け皿に置き grid_parse を呼ぶ。
// 0.9701 までの TS (grid-read.ts の inner・attrOf・nums・plain と正規表現) と同じ決まりで読む: \s は JS の空白、\w は ASCII の字・数字・_、
// 窓の長さ (4000 字など) は UTF-16 の数で数える。0.9692 の TS は tests/unit/ref/grid-read-ts.ts (0.9701 の TS もこの部分は同じ)
// -------------------------------------------------------------------------------------------------
static mut STRS: Vec<Vec<u8>> = Vec::new();   // 結果の字 (JPGIS: 0 srsName・1 並べ方・2 種類・3 メッシュ番号。ASCII グリッド: 見出しの名前)
static mut HEADV: Vec<f64> = Vec::new();      // ASCII グリッドの見出しの値
fn strs() -> &'static mut Vec<Vec<u8>> { unsafe { &mut *(&raw mut STRS) } }   // JS へ渡す文字の置き場 (STRS) を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_str_ptr(i: usize) -> *const u8 { strs()[i].as_ptr() }   // 文字 i の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_str_len(i: usize) -> usize { strs()[i].len() }   // 文字 i の長さ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_head_val(i: usize) -> f64 { unsafe { (&*(&raw const HEADV))[i] }}   // 見出しの値 i

fn is_wdm(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' || c == b'.' || c == b'-' }   // [\w.-]
/// i バイト目が JS の空白なら、その字の終わり
fn ws_at(s: &[u8], i: usize) -> Option<usize> {
    if i >= s.len() { return None; }
    let c = s[i];
    if c < 0x80 { return if matches!(c, 9..=13 | 32) { Some(i + 1) } else { None }; }
    let (u, n) = next_char(s, i);
    if is_js_ws(u) { Some(n) } else { None }
}
fn skip_ws(s: &[u8], mut i: usize) -> usize { while let Some(n) = ws_at(s, i) { i = n; } i }   // 位置 i から空白を読み飛ばした位置
fn find_from(s: &[u8], c: u8, from: usize) -> Option<usize> { if from >= s.len() { None } else { s[from..].iter().position(|&b| b == c).map(|p| p + from) } }   // 位置 from から後で最初の c
/// (?:[\w.-]+:)?(名前1|名前2…) を i から読み、続き (follow) も合うか。合えば (何番目の名前か, follow の結果)。
/// 接頭辞の形 ([\w.-]+:) があるときは接頭辞つき、無いときは接頭辞なしだけを見る (名前が [\w] の字だけなので、両方が合うことはない)
fn tag_at<T>(s: &[u8], i: usize, names: &[&[u8]], follow: &dyn Fn(usize) -> Option<T>) -> Option<(usize, T)> {
    let mut j = i;
    while j < s.len() && is_wdm(s[j]) { j += 1; }
    let st = if j > i && j < s.len() && s[j] == b':' { j + 1 } else { i };
    for (k, n) in names.iter().enumerate() {
        if s.len() >= st + n.len() && &s[st..st + n.len()] == *n && let Some(r) = follow(st + n.len()) { return Some((k, r)); }
    }
    None
}
/// < から始まる最初の印 (from から): (< の位置, 何番目の名前か, follow の結果)
fn find_tag<T>(s: &[u8], from: usize, names: &[&[u8]], follow: &dyn Fn(usize) -> Option<T>) -> Option<(usize, usize, T)> {
    let mut i = from;
    while let Some(lt) = find_from(s, b'<', i) {
        if let Some((k, r)) = tag_at(s, lt + 1, names, follow) { return Some((lt, k, r)); }
        i = lt + 1;
    }
    None
}
/// [\s>] の 1 字の後
fn ws_or_gt(s: &[u8], e: usize) -> Option<usize> { if e < s.len() && s[e] == b'>' { Some(e + 1) } else { ws_at(s, e) } }
#[derive(Clone, Copy)]
struct In { a0: usize, a1: usize, b0: usize, b1: usize, end: usize }   // 属性の字・中身・終わり
/// TS の inner: <(?:[\w.-]+:)?NAME(\s[^>]*)?> の最初 (from から) と、その後の最初の </(?:[\w.-]+:)?NAME\s*>
fn inner(s: &[u8], name: &[u8], from: usize) -> Option<In> {
    let open = |e: usize| -> Option<(usize, usize)> {
        if ws_at(s, e).is_some() { let gt = find_from(s, b'>', e)?; return Some((e, gt)); }
        if e < s.len() && s[e] == b'>' { return Some((e, e)); }
        None
    };
    let (_, _, (at0, gt)) = find_tag(s, from, &[name], &open)?;
    let at1 = gt;
    if s[gt - 1] == b'/' { return Some(In { a0: at0, a1: at1, b0: gt + 1, b1: gt + 1, end: gt + 1 }); }   // <名前 … /> (中身なし)
    let close = |e: usize| -> Option<usize> { let k = skip_ws(s, e); if k < s.len() && s[k] == b'>' { Some(k + 1) } else { None } };
    let mut i = gt + 1;
    while let Some(lt) = find_from(s, b'<', i) {
        if lt + 1 < s.len() && s[lt + 1] == b'/' && let Some((_, end)) = tag_at(s, lt + 2, &[name], &close) { return Some(In { a0: at0, a1: at1, b0: gt + 1, b1: lt, end }); }
        i = lt + 1;
    }
    None
}
/// TS の attrOf: (?:^|\s)(?:[\w.-]+:)?NAME\s*=\s*["']([^"']*)["'] の最初の値 (無ければ空)
fn attr_of<'a>(s: &'a [u8], name: &[u8]) -> &'a [u8] {
    let rest = |i: usize| -> Option<(usize, usize)> {
        tag_at(s, i, &[name], &|e: usize| {
            let k = skip_ws(s, e);
            if k >= s.len() || s[k] != b'=' { return None; }
            let k = skip_ws(s, k + 1);
            if k >= s.len() || (s[k] != b'"' && s[k] != b'\'') { return None; }
            let q = s[k + 1..].iter().position(|&c| c == b'"' || c == b'\'')? + k + 1;
            Some((k + 1, q))
        }).map(|(_, r)| r)
    };
    if let Some((a, b)) = rest(0) { return &s[a..b]; }
    let mut i = 0;
    while i < s.len() {
        match ws_at(s, i) {
            Some(n) => { if let Some((a, b)) = rest(n) { return &s[a..b]; } i = n; }
            None => i = next_char(s, i).1,
        }
    }
    &[]
}
/// TS の nums(plain(s)): 印 (<…>) を除き、空白・カンマで分けた数
fn nums_plain(s: &[u8]) -> Vec<f64> {
    let mut t: Vec<u8> = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'<' { if let Some(g) = find_from(s, b'>', i) { i = g + 1; continue; } t.extend_from_slice(&s[i..]); break; }
        t.push(s[i]);
        i += 1;
    }
    let mut v = Vec::new();
    let mut p = 0;
    while p < t.len() {
        let q0 = p;
        let mut q = p;
        loop {
            if q >= t.len() { break; }
            if t[q] == b',' || ws_at(&t, q).is_some() { break; }
            q = next_char(&t, q).1;
        }
        if q > q0 { v.push(js_number_full(&t[q0..q])); }
        if q >= t.len() { break; }
        p = if t[q] == b',' { q + 1 } else { ws_at(&t, q).unwrap() };
    }
    v
}
/// from から UTF-16 で units 字ほど先のバイトの位置 (字の途中にはしない)
fn u16_end(s: &[u8], from: usize, units: usize) -> usize {
    let (mut i, mut u) = (from, 0usize);
    while i < s.len() {
        let (_, n) = next_char(s, i);
        let w = if n - i == 4 { 2 } else { 1 };
        if u + w > units { break; }
        u += w;
        i = n;
    }
    i
}
fn u16_len(s: &[u8]) -> usize { let (mut i, mut u) = (0, 0); while i < s.len() { let (_, n) = next_char(s, i); u += if n - i == 4 { 2 } else { 1 }; i = n; } u }   // UTF-8 のバイト列を UTF-16 にしたときの長さ
fn safe_int(v: f64) -> bool { v.is_finite() && v.floor() == v && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か
/// <(?:P:)?NAME>([^<]{1,max})</(?:P:)?NAME> の中身 (前後の空白を除く)
fn simple_el(s: &[u8], name: &[u8], max: usize) -> Option<Vec<u8>> {
    let gt = |e: usize| if e < s.len() && s[e] == b'>' { Some(e + 1) } else { None };
    let mut i = 0;
    while let Some((lt, _, c0)) = find_tag(s, i, &[name], &gt) {
        if let Some(c1) = find_from(s, b'<', c0) {
            let n = u16_len(&s[c0..c1]);
            if n >= 1 && n <= max && c1 + 1 < s.len() && s[c1 + 1] == b'/' && tag_at(s, c1 + 2, &[name], &gt).is_some() { return Some(js_trim(&s[c0..c1]).to_vec()); }
        }
        i = lt + 1;
    }
    None
}
/// /srsName\s*=\s*["']([^"']+)["']/ の最初の値
fn srs_any(s: &[u8]) -> Vec<u8> {
    let mut i = 0;
    while let Some(p) = find(&s[i..], b"srsName").map(|p| p + i) {
        let k = skip_ws(s, p + 7);
        if k < s.len() && s[k] == b'=' {
            let k = skip_ws(s, k + 1);
            if k < s.len() && (s[k] == b'"' || s[k] == b'\'')
                && let Some(q) = s[k + 1..].iter().position(|&c| c == b'"' || c == b'\'') && q > 0 { return s[k + 1..k + 1 + q].to_vec(); }
        }
        i = p + 1;
    }
    Vec::new()
}
/// 行を南北・列を東西で入れ替えて row 0 を北・col 0 を西に (TS の normalize)。aff = [a, b, c, d, e, f]
fn normalize(nx: usize, ny: usize, aff: &mut [f64; 6]) {
    if aff[1] != 0.0 || aff[3] != 0.0 { return; }
    let zz = z();
    if aff[4] > 0.0 {
        for v in 0..ny / 2 { let (a, b) = (v * nx, (ny - 1 - v) * nx); for u in 0..nx { zz.swap(a + u, b + u); } }
        aff[5] += aff[4] * ny as f64;
        aff[4] = -aff[4];
    }
    if aff[0] < 0.0 {
        for v in 0..ny { zz[v * nx..v * nx + nx].reverse(); }
        aff[2] += aff[0] * nx as f64;
        aff[0] = -aff[0];
    }
}
fn set_stats() -> [f64; 3] { unsafe { grid_stats(); } let o = out(); [o[0], o[1], o[2]] }   // 値の範囲と数 [最小, 最大, 有効な数] を計算して返す

/// JPGIS (GML) の格子。戻り値 0 = 読めた、ほかは TS の FormatError の種類 (grid-read.ts の JPGIS_ERR)。
/// OUT: 0 nx・1 ny・2 RectifiedGrid か・3 覆いの数・4 始まりの番号 startK・5,6 startPoint・7 列ごと (y が内側) か・8,9 原点の 1・2 番目の数・
/// 10..16 aff (a b c d e f)・16 値の数・17 余り・18 zmin・19 zmax・20 値のある升・21 種類があるか・22 メッシュ番号があるか・23 種別の数
unsafe fn jpgis(s: &[u8], max_cells: f64) -> i32 { unsafe {
    let o = out();
    *strs() = vec![Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    let Some((ga, gk, _)) = find_tag(s, 0, &[b"Grid", b"RectifiedGrid"], &|e| ws_or_gt(s, e)) else { return 1 };
    let rectified = gk == 1;
    let mut covers = 0;
    let mut i = 0;
    while let Some((lt, k, end)) = find_tag(s, i, &[b"GridCoverage", b"RectifiedGridCoverage", b"coverage"], &|e| ws_or_gt(s, e)) {
        if k != 2 || { let w = &s[lt..u16_end(s, lt, 4000)]; find(w, b"gridDomain").is_some() || find(w, b"rangeSet").is_some() } { covers += 1; }
        i = end;
    }
    let Some(lim) = inner(s, b"GridEnvelope", ga) else { return 2 };
    let lb = &s[lim.b0..lim.b1];
    let part = |b: &[u8], n: &[u8]| -> Vec<f64> { match inner(b, n, 0) { Some(t) => nums_plain(&b[t.b0..t.b1]), None => Vec::new() } };
    let (lo, hi) = (part(lb, b"low"), part(lb, b"high"));
    if lo.len() < 2 || hi.len() < 2 || lo.iter().chain(hi.iter()).any(|v| !v.is_finite()) { return 3; }
    let (nx, ny) = (hi[0] - lo[0] + 1.0, hi[1] - lo[1] + 1.0);
    o[0] = nx; o[1] = ny;
    if !(nx >= 1.0 && ny >= 1.0) || !safe_int(nx) || !safe_int(ny) || nx * ny > max_cells { return 4; }
    let mut order: Vec<u8> = b"+x+y".to_vec();
    let mut start = [0.0f64, 0.0];
    if let Some(f) = inner(s, b"GridFunction", ga).or_else(|| inner(s, b"GridFunction", 0)) {
        let fb = &s[f.b0..f.b1];
        if let Some(sr) = inner(fb, b"sequenceRule", 0) {
            let a = &fb[sr.a0..sr.a1];
            let mut v = attr_of(a, b"order");
            if v.is_empty() { v = attr_of(a, b"axisOrder"); }
            if !v.is_empty() {
                order.clear();
                let mut j = 0;
                while j < v.len() { let (c, n) = next_char(v, j); if !is_js_ws(c) { order.extend_from_slice(&v[j..n]); } j = n; }
            }
        }
        if let Some(sp) = inner(fb, b"startPoint", 0) { let v = nums_plain(&fb[sp.b0..sp.b1]); if v.len() >= 2 && v.iter().all(|x| x.is_finite()) { start = [v[0] - lo[0], v[1] - lo[1]]; } }
    }
    strs()[1] = order.clone();
    let ok = order.len() == 4 && matches!(order[0], b'+' | b'-') && matches!(order[2], b'+' | b'-') && matches!(order[1] | 32, b'x' | b'y') && matches!(order[3] | 32, b'x' | b'y') && (order[1] | 32) != (order[3] | 32);
    if !ok { return 5; }
    let mut srs: Vec<u8>;
    let p0: Vec<f64>;
    let mut p1: Vec<f64> = Vec::new();
    let mut vecs: Vec<Vec<f64>> = Vec::new();
    if rectified {
        let Some(rg) = inner(s, b"RectifiedGrid", ga) else { return 6 };
        srs = attr_of(&s[rg.a0..rg.a1], b"srsName").to_vec();
        let rb = &s[rg.b0..rg.b1];
        let Some(og) = inner(rb, b"origin", 0) else { return 7 };
        let ob = &rb[og.b0..og.b1];
        if srs.is_empty() && let Some(pt) = inner(ob, b"Point", 0) { srs = attr_of(&ob[pt.a0..pt.a1], b"srsName").to_vec(); }
        p0 = nums_plain(ob);
        let mut at = 0;
        while let Some(v) = inner(rb, b"offsetVector", at) {
            vecs.push(nums_plain(&rb[v.b0..v.b1]));
            if srs.is_empty() { srs = attr_of(&rb[v.a0..v.a1], b"srsName").to_vec(); }
            at = v.end;
        }
        if p0.len() < 2 || vecs.len() < 2 || vecs.iter().any(|v| v.len() < 2) || p0.iter().chain(vecs.iter().flatten()).any(|v| !v.is_finite()) { return 8; }
    } else {
        let Some(env) = inner(s, b"Envelope", 0) else { return 9 };
        srs = attr_of(&s[env.a0..env.a1], b"srsName").to_vec();
        let eb = &s[env.b0..env.b1];
        p0 = part(eb, b"lowerCorner");
        p1 = part(eb, b"upperCorner");
        if p0.len() < 2 || p1.len() < 2 || p0.iter().chain(p1.iter()).any(|v| !v.is_finite()) { return 10; }
    }
    if srs.is_empty() { srs = srs_any(&s[..u16_end(s, ga, 4000)]); }
    strs()[0] = srs;
    o[8] = p0[0]; o[9] = p0[1];
    let inner_x = (order[1] | 32) == b'x';
    let (s1p, s2p) = (order[0] == b'+', order[2] == b'+');
    let (n1, n2) = if inner_x { (nx, ny) } else { (ny, nx) };
    let mut aff: [f64; 6];
    if rectified {
        let (oo, v1, v2) = ([p0[1], p0[0]], [vecs[0][1], vecs[0][0]], [vecs[1][1], vecs[1][0]]);
        aff = [v1[0], v2[0], oo[0] - (v1[0] + v2[0]) / 2.0, v1[1], v2[1], oo[1] - (v1[1] + v2[1]) / 2.0];
    } else {
        let (w, so, e, n) = (p0[1], p0[0], p1[1], p1[0]);
        let (dx, dy) = ((e - w) / nx, (n - so) / ny);
        if !(dx > 0.0 && dy > 0.0) { return 11; }
        aff = [dx, 0.0, w, 0.0, dy, so];
    }
    let Some(blk) = inner(s, b"tupleList", 0).or_else(|| inner(s, b"doubleOrNilReasonTupleList", 0)).or_else(|| inner(s, b"QuantityList", 0)) else { return 12 };
    let ba = &s[blk.a0..blk.a1];
    let cs = attr_of(ba, b"cs");
    let cs: &[u8] = if cs.is_empty() { b"," } else { cs };
    let ts = attr_of(ba, b"ts");
    let start_k = if inner_x { start[1] * n1 + start[0] } else { start[0] * n1 + start[1] };
    *z() = vec![f32::NAN; (nx * ny) as usize];
    tuples_begin(start_k, n1, n2, inner_x, s1p, s2p, nx, cs, ts);
    tuples_feed(&s[blk.b0..blk.b1]);
    let t = tup();
    if K == 0 { return 13; }
    let st = set_stats();
    normalize(nx as usize, ny as usize, &mut aff);
    let o = out();
    o[0] = nx; o[1] = ny; o[2] = rectified as i32 as f64; o[3] = covers as f64; o[4] = start_k; o[5] = start[0]; o[6] = start[1]; o[7] = (!inner_x) as i32 as f64;
    o[10..16].copy_from_slice(&aff);
    o[16] = K as f64; o[17] = t.extra as f64; o[18] = st[0]; o[19] = st[1]; o[20] = st[2];
    let head = &s[..ga];
    let ty = simple_el(head, b"type", 80);
    let me = simple_el(head, b"mesh", 20);
    o[21] = ty.is_some() as i32 as f64; o[22] = me.is_some() as i32 as f64; o[23] = t.labels.len() as f64;
    strs()[2] = ty.unwrap_or_default(); strs()[3] = me.unwrap_or_default();
    0
}}

/// ESRI ASCII グリッドの見出しの 1 行 (前後の空白を除いたもの): /^([A-Za-z_]+)\s+([-+0-9.eE]+|[-+]?(?:nan|inf(?:inity)?))$/i
fn asc_head_line(l: &[u8]) -> Option<(&[u8], f64)> {
    let mut k = 0;
    while k < l.len() && (l[k].is_ascii_alphabetic() || l[k] == b'_') { k += 1; }
    if k == 0 { return None; }
    ws_at(l, k)?;
    let t = &l[skip_ws(l, k)..];
    if t.is_empty() { return None; }
    if t.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'-' | b'+' | b'.' | b'e' | b'E')) { return Some((&l[..k], js_number_full(t))); }
    let (neg, b) = match t[0] { b'-' => (true, &t[1..]), b'+' => (false, &t[1..]), _ => (false, t) };
    let low: Vec<u8> = b.iter().map(|c| c.to_ascii_lowercase()).collect();
    match &low[..] {
        b"nan" => Some((&l[..k], f64::NAN)),
        b"inf" | b"infinity" => Some((&l[..k], if neg { f64::NEG_INFINITY } else { f64::INFINITY })),
        _ => None,
    }
}
/// ESRI ASCII グリッド。戻り値 0 = 読めた、1 = 見出しを読めない、2 = 格子の大きさ (OUT 0・1)、3 = 左下の座標を読めない。
/// OUT: 0 nx・1 ny・2 dx・3 dy・4 x0・5 y0・6 値の数・7 zmin・8 zmax・9 値のある升・10 見出しの数 (名前は grid_str_ptr・grid_str_len、値は grid_head_val)
unsafe fn asc(s: &[u8], max_cells: f64) -> i32 { unsafe {
    let (mut keys, mut vals): (Vec<Vec<u8>>, Vec<f64>) = (Vec::new(), Vec::new());
    let mut p = 0;
    loop {
        let e = find_from(s, b'\n', p);
        let Some((k, v)) = asc_head_line(js_trim(&s[p..e.unwrap_or(s.len())])) else { break };
        let k = k.to_ascii_lowercase();
        if k != b"__proto__" {   // JS の物に __proto__ は入らない
            match keys.iter().position(|x| *x == k) { Some(i) => vals[i] = v, None => { keys.push(k); vals.push(v); } }
        }
        p = match e { Some(e) => e + 1, None => s.len() };
    }
    let get = |n: &[u8]| keys.iter().position(|x| x == n).map(|i| vals[i]);
    let nan = f64::NAN;
    let (nx, ny, cs) = (get(b"ncols").unwrap_or(nan), get(b"nrows").unwrap_or(nan), get(b"cellsize").unwrap_or(nan));
    let or_cs = |v: Option<f64>| match v { Some(v) if v != 0.0 && !v.is_nan() => v, _ => cs };   // head.dx || cs
    let (dx, dy) = (or_cs(get(b"dx")), or_cs(get(b"dy")));
    let o = out();
    o[0] = nx; o[1] = ny; o[10] = keys.len() as f64;
    HEADV = vals.clone();
    *strs() = keys.clone();
    if !(nx > 0.0 && ny > 0.0 && dx > 0.0 && dy > 0.0) { return 1; }
    if !(nx >= 1.0 && ny >= 1.0) || !safe_int(nx) || !safe_int(ny) || nx * ny > max_cells { return 2; }
    let center = get(b"xllcenter").is_some();
    let x0 = if center { get(b"xllcenter").unwrap() - dx / 2.0 } else { get(b"xllcorner").unwrap_or(nan) };
    let y0 = if center { get(b"yllcenter").unwrap_or(nan) - dy / 2.0 } else { get(b"yllcorner").unwrap_or(nan) };
    if !x0.is_finite() || !y0.is_finite() { return 3; }
    let nod = get(b"nodata_value").unwrap_or(-9999.0) as f32;
    *z() = vec![f32::NAN; (nx * ny) as usize];
    K = 0;
    asc_feed(&s[p..], nod);
    let st = set_stats();
    let o = out();
    o[0] = nx; o[1] = ny; o[2] = dx; o[3] = dy; o[4] = x0; o[5] = y0; o[6] = K as f64; o[7] = st[0]; o[8] = st[1]; o[9] = st[2]; o[10] = keys.len() as f64;
    0
}}
/// 受け皿の len バイト (UTF-8) を読む。kind 0 = JPGIS、1 = ESRI ASCII グリッド。頭の BOM を boms 個まで除く (TextDecoder と TS の parse の分)。
/// max_cells は升の数の上限 (limits.ts の GRID_CELLS)。値は grid_z_ptr (row 0 が北)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_parse(len: usize, kind: i32, boms: i32, max_cells: f64) -> i32 { unsafe {
    let mut s: &[u8] = &inp()[..len];
    for _ in 0..boms { if s.starts_with(&[0xEF, 0xBB, 0xBF]) { s = &s[3..]; } }
    if kind == 0 { jpgis(s, max_cells) } else { asc(s, max_cells) }
}}
/// 受け皿の len バイトが正しい UTF-8 か (正しくなければ JS は TextDecoder で文字にしてから置き直す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_utf8(len: usize) -> i32 { std::str::from_utf8(&inp()[..len]).is_ok() as i32 }

// -------------------------------------------------------------------------------------------------
// X・Y・Z の文字
// -------------------------------------------------------------------------------------------------
struct Xyz { buf: Vec<u8>, pos: usize, xs: Vec<f64>, ys: Vec<f64>, zs: Vec<f32>, lines: f64, skipped: f64, idcol: i32, limit: usize, first: bool, kept: usize }   // X・Y・Z の文字を読む作業の状態 (残りのバイト・点・行の数・先頭の列が番号か・点の上限)
static mut XYZ: Option<Xyz> = None;
fn xyz() -> &'static mut Xyz { unsafe { (*(&raw mut XYZ)).as_mut().unwrap() } }   // 読み込み中の XYZ の状態 (Xyz) を返す

#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_begin(limit: usize) { unsafe {   // XYZ の読み取りを始める (limit は読む点数の上限)
    XYZ = Some(Xyz { buf: Vec::new(), pos: 0, xs: Vec::new(), ys: Vec::new(), zs: Vec::new(), lines: 0.0, skipped: 0.0, idcol: -1, limit, first: true, kept: 0 });
}}
/// 受け皿の len バイトを溜めた文字の後ろに足す。skip_bom: 最初の塊の頭の BOM (EF BB BF) を除くか (TextDecoder と同じ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_feed(len: usize, skip_bom: i32) {
    let x = xyz();
    if x.pos > 0 { x.buf.drain(..x.pos); x.pos = 0; }
    let mut s = &inp()[..len];
    if x.first && len > 0 {
        if skip_bom != 0 && s.len() >= 3 && s[..3] == [0xEF, 0xBB, 0xBF] { s = &s[3..]; }
        x.first = false;
    }
    x.buf.extend_from_slice(s);
}
#[inline]
fn is_sep(c: u8) -> bool { c == 32 || c == 44 || c == 9 || c == 13 || c == 59 }   // 区切りの字 (空白・カンマ・タブ・CR・;) か
#[inline]
fn is_numch(c: u8) -> bool { c.is_ascii_digit() || c == 46 || c == 45 || c == 43 || c == 101 || c == 69 }   // 数に使う字か (数字と . - + e E)
/// numTokAt・isNumTok と同じ ([+-]? (数字+ [. 数字*] | . 数字+) [eE [+-]? 数字+])
fn num_tok(s: &[u8]) -> bool {
    let (b, mut i) = (s.len(), 0usize);
    if i < b && (s[i] == 43 || s[i] == 45) { i += 1; }
    let (mut d1, mut d2) = (0, 0);
    while i < b && s[i].is_ascii_digit() { i += 1; d1 += 1; }
    if i < b && s[i] == 46 { i += 1; while i < b && s[i].is_ascii_digit() { i += 1; d2 += 1; } }
    if d1 == 0 && d2 == 0 { return false; }
    if i < b && (s[i] == 101 || s[i] == 69) {
        i += 1;
        if i < b && (s[i] == 43 || s[i] == 45) { i += 1; }
        let mut d3 = 0;
        while i < b && s[i].is_ascii_digit() { i += 1; d3 += 1; }
        if d3 == 0 { return false; }
    }
    i == b
}
/// t.split(/[\s,;]+/) (t は前後の空白を除いた字。頭・後ろがカンマ・セミコロンなら空の欄ができる)
fn split_ws(t: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let (mut i, mut a) = (0usize, 0usize);
    while i < t.len() {
        let (c, n) = next_char(t, i);
        if is_js_ws(c) || c == 44 || c == 59 {
            out.push(&t[a..i]);
            let mut j = n;
            while j < t.len() { let (c2, n2) = next_char(t, j); if !(is_js_ws(c2) || c2 == 44 || c2 == 59) { break; } j = n2; }
            i = j; a = j;
        } else { i = n; }
    }
    out.push(&t[a..]);
    out
}
/// TS の xyzOfLine: 行から [x, y, z]。idcol: 先頭の列を飛ばすか (None は数で決める)
fn xyz_of_line(l: &[u8], idcol: Option<bool>) -> Option<[f64; 3]> {
    let t = js_trim(l);
    if t.is_empty() || t[0] == b'#' { return None; }
    let tok = split_ws(t);
    let mut n: Vec<f64> = Vec::new();
    let mut lead = 0;
    for s in &tok { if num_tok(s) { n.push(number_at(s, 0, s.len())); } else if n.is_empty() { lead += 1; } else { break; } }
    if n.len() < 3 { return None; }
    let skip = match idcol { Some(b) => b, None => n.len() == 4 && lead == 0 && tok[0].iter().all(|c| c.is_ascii_digit()) && tok[1..4].iter().any(|s| s.contains(&b'.')) };
    Some(if skip && n.len() >= 4 { [n[1], n[2], n[3]] } else { [n[0], n[1], n[2]] })
}
/// TS の xyzFast: 1 = 読めた (out)、0 = 点にならない、-1 = ほかの字がある (xyz_of_line に任せる)
fn xyz_fast(l: &[u8], skip: bool, out: &mut [f64; 3]) -> i32 {
    let n = l.len();
    let (mut cnt, mut i) = (0usize, 0usize);
    let mut v = [0f64; 4];
    while i < n && cnt < 4 {
        while i < n && is_sep(l[i]) { i += 1; }
        if i >= n { break; }
        let a = i;
        while i < n && !is_sep(l[i]) { if !is_numch(l[i]) { return -1; } i += 1; }
        if num_tok(&l[a..i]) { v[cnt] = number_at(l, a, i); cnt += 1; } else if cnt > 0 { break; }
    }
    if cnt < 3 {
        if l[i..].iter().any(|&c| !(is_numch(c) || is_sep(c))) { return -1; }
        return 0;
    }
    *out = if skip && cnt >= 4 { [v[1], v[2], v[3]] } else { [v[0], v[1], v[2]] };
    1
}
/// TS の XyzGrid の line: 1 行を読んで点を足す。最初の行で、先頭が通し番号の列かを決める
fn xyz_line(x: &mut Xyz, l: &[u8]) {
    x.lines += 1.0;
    if x.idcol < 0 {
        // 先頭が小数点の無い整数で、残り 3 つのどれかに小数点があれば、先頭は通し番号の列
        let tr = js_trim(l);
        let t: Vec<&[u8]> = split_ws(tr).into_iter().filter(|s| num_tok(s)).collect();
        if t.len() >= 4 { x.idcol = (t.len() == 4 && t[0].iter().all(|c| c.is_ascii_digit()) && t[1..].iter().any(|s| s.contains(&b'.'))) as i32; }
        else if t.len() == 3 { x.idcol = 0; }
    }
    let skip = x.idcol == 1;
    let mut o = [0f64; 3];
    let p = match xyz_fast(l, skip, &mut o) { 1 => Some(o), 0 => None, _ => xyz_of_line(l, Some(skip)) };
    match p {
        None => { if !js_trim(l).is_empty() { x.skipped += 1.0; } }
        Some(p) => {
            if x.xs.len() >= x.limit { x.skipped += 1.0; return; }
            x.xs.push(p[0]); x.ys.push(p[1]); x.zs.push(p[2] as f32);
        }
    }
}
/// 溜めた文字の行を読む。last: 最後の塊 (改行の無い最後の行も読む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_scan(last: i32) {
    let x = xyz();
    let buf = std::mem::take(&mut x.buf);
    let mut pos = x.pos;
    loop {
        let rest = &buf[pos..];
        match rest.iter().position(|&c| c == 10) {
            Some(e) => { xyz_line(x, &buf[pos..pos + e]); pos += e + 1; }
            None => { if last != 0 && !rest.is_empty() { xyz_line(x, rest); pos = buf.len(); } break; }
        }
    }
    x.buf = buf;
    x.pos = pos;
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_idcol() -> i32 { xyz().idcol }   // XYZ の文字の先頭の列が点の番号か (1 = そう・0 = 違う・-1 = まだ決まっていない)
/// 【追加 0.9702】JPGIS の格子か: /<(?:[\w.-]+:)?(?:GridCoverage|RectifiedGridCoverage|gridDomain|RectifiedGrid)[\s>]/
fn sniff_jpgis(s: &[u8]) -> bool { find_tag(s, 0, &[b"GridCoverage", b"RectifiedGridCoverage", b"gridDomain", b"RectifiedGrid"], &|e| ws_or_gt(s, e)).is_some() }
/// 【追加 0.9702】ESRI ASCII グリッドの見出しか: 頭の 2048 字 (UTF-16) を小文字にして、行の頭 (m フラグの ^) から
/// /^\s*ncols\s+\d+/・/^\s*nrows\s+\d+/・/^\s*(xllcorner|xllcenter)\s/ がどれもあるか
fn sniff_asc(s: &[u8]) -> bool {
    let h: Vec<u8> = s[..u16_end(s, 0, 2048)].iter().map(|c| c.to_ascii_lowercase()).collect();
    let mut starts = vec![0usize];
    let mut i = 0;
    while i < h.len() { let (c, n) = next_char(&h, i); if matches!(c, 10 | 13 | 0x2028 | 0x2029) { starts.push(n); } i = n; }
    let num = |q: usize, w: &[u8]| -> bool { if !h[q..].starts_with(w) { return false; } let e = q + w.len(); let k = skip_ws(&h, e); k > e && k < h.len() && h[k].is_ascii_digit() };
    let ll = |q: usize| -> bool { [&b"xllcorner"[..], &b"xllcenter"[..]].iter().any(|w| h[q..].starts_with(w) && ws_at(&h, q + w.len()).is_some()) };
    let has = |f: &dyn Fn(usize) -> bool| starts.iter().any(|&l| f(skip_ws(&h, l)));
    has(&|q| num(q, b"ncols")) && has(&|q| num(q, b"nrows")) && has(&ll)
}
/// ファイルの頭 (受け皿の len バイト) を見る。mode 2・3 は上の 2 つ。mode 0: X・Y・Z の並びが等間隔の格子に乗っているか (TS の looksGridXyz)。
/// mode 1: 頭の点が X・Y の両方の向きに並んでいるか (xyzTwoAxes)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_sniff(len: usize, mode: i32) -> i32 {
    let s = &inp()[..len];
    if mode == 2 { return sniff_jpgis(s) as i32; }
    if mode == 3 { return sniff_asc(s) as i32; }
    let mut lines: Vec<&[u8]> = s.split(|&c| c == 10).collect();   // split(/\r?\n/) と同じ (行の後ろの CR は xyz_of_line が空白として除く)
    if mode == 1 {
        lines.truncate(300);
        let (mut xs, mut ys): (Vec<u64>, Vec<u64>) = (Vec::new(), Vec::new());
        let key = |v: f64| if v == 0.0 { 0u64 } else { v.to_bits() };   // Set と同じく -0 と 0 は同じ
        for l in lines {
            if let Some(p) = xyz_of_line(l, None) {
                let (a, b) = (key(p[0]), key(p[1]));
                if !xs.contains(&a) { xs.push(a); }
                if !ys.contains(&b) { ys.push(b); }
            }
            if xs.len() > 1 && ys.len() > 1 { return 1; }
        }
        return 0;
    }
    lines.truncate(301);
    lines.pop();   // 途中で切れた最後の行
    let pts: Vec<[f64; 3]> = lines.iter().filter_map(|l| xyz_of_line(l, None)).collect();
    if pts.len() < 8 { return 0; }
    let (mut same, mut n) = (0usize, 0usize);
    let mut steps: Vec<(bool, u64, usize)> = Vec::new();   // (y の向きか, 丸めた幅, 数)
    for i in 1..pts.len() {
        let (dx, dy) = (pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        n += 1;
        let (ax, ay) = (dx.abs() < 1e-9, dy.abs() < 1e-9);
        if ax == ay { continue; }
        let d = if ax { dy.abs() } else { dx.abs() };
        let k = (ax, if !d.is_nan() && d.is_finite() { prec6(d).to_bits() } else { d.to_bits() });
        match steps.iter_mut().find(|e| e.0 == k.0 && e.1 == k.1) { Some(e) => e.2 += 1, None => steps.push((k.0, k.1, 1)) }
        same += 1;
    }
    let top = steps.iter().map(|e| e.2).max().unwrap_or(0);
    (n > 0 && same as f64 >= n as f64 * 0.8 && top as f64 >= same as f64 * 0.8) as i32
}
/// 0 = 点の数、1 = 行の数、2 = 飛ばした行の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_count(i: i32) -> f64 { let x = xyz(); match i { 0 => x.xs.len().max(x.kept) as f64, 1 => x.lines, _ => x.skipped } }

// ---- Number(d.toPrecision(6)) を正確に (小さな多倍長の整数で比べる。浮動小数の書き出しは部品を 27 KB 大きくするので使わない) ----
struct Big(Vec<u32>);   // 下の桁から
impl Big {
    fn from(v: u64) -> Big { Big(vec![v as u32, (v >> 32) as u32]) }   // 64 ビット整数から大きな整数を作る
    fn mul_small(&mut self, m: u32) { let mut c: u64 = 0; for x in self.0.iter_mut() { let t = *x as u64 * m as u64 + c; *x = t as u32; c = t >> 32; } if c > 0 { self.0.push(c as u32); } }   // 32 ビットの数 m をかける
    fn shl(&mut self, n: u32) {   // n ビット左へずらす
        let (w, b) = ((n / 32) as usize, n % 32);
        if b > 0 { let mut c = 0u32; for x in self.0.iter_mut() { let t = (*x << b) | c; c = *x >> (32 - b); *x = t; } if c > 0 { self.0.push(c); } }
        if w > 0 { self.0.splice(0..0, std::iter::repeat_n(0, w)); }
    }
    fn mul_pow10(&mut self, e: u32) { for _ in 0..e / 9 { self.mul_small(1_000_000_000); } let mut r = 1u32; for _ in 0..e % 9 { r *= 10; } self.mul_small(r); }   // 10 の e 乗をかける
    fn cmp(&self, o: &Big) -> std::cmp::Ordering {   // 大きさを比べる
        let len = |v: &Vec<u32>| { let mut n = v.len(); while n > 0 && v[n - 1] == 0 { n -= 1; } n };
        let (a, b) = (len(&self.0), len(&o.0));
        if a != b { return a.cmp(&b); }
        for i in (0..a).rev() { if self.0[i] != o.0[i] { return self.0[i].cmp(&o.0[i]); } }
        std::cmp::Ordering::Equal
    }
}
/// m × 2^q と a × 10^e を比べる
fn cmp_dec(m: u64, q: i32, a: u64, e: i32) -> std::cmp::Ordering {
    let (mut l, mut r) = (Big::from(m), Big::from(a));
    if q >= 0 { l.shl(q as u32); } else { r.shl((-q) as u32); }
    if e >= 0 { r.mul_pow10(e as u32); } else { l.mul_pow10((-e) as u32); }
    l.cmp(&r)
}
/// Number(d.toPrecision(6)) (d > 0 の有限の数)。JS の toPrecision は正確な 10 進の値で丸め、ちょうど半分なら大きい方
fn prec6(d: f64) -> f64 {
    use std::cmp::Ordering::*;
    let bits = d.to_bits();
    let (ex, fr) = (((bits >> 52) & 0x7ff) as i32, bits & ((1u64 << 52) - 1));
    let (m, q) = if ex == 0 { (fr, -1074) } else { (fr | (1u64 << 52), ex - 1075) };   // d = m × 2^q
    // 10^5 × 10^e ≦ d < 10^6 × 10^e になる e
    let mut e = d.log10().floor() as i32 - 5;
    while cmp_dec(m, q, 100_000, e) == Less { e -= 1; }
    while cmp_dec(m, q, 1_000_000, e) != Less { e += 1; }
    // n = d ÷ 10^e の切り捨て (6 桁)
    let mut n = ((d / 10f64.powi(e)).floor() as u64).clamp(100_000, 999_999);
    while cmp_dec(m, q, n, e) == Less { n -= 1; }
    while n < 999_999 && cmp_dec(m, q, n + 1, e) != Less { n += 1; }
    // 2d と (2n + 1) × 10^e を比べ、半分以上なら上げる
    if cmp_dec(m, q + 1, 2 * n + 1, e) != Less { n += 1; if n == 1_000_000 { n = 100_000; e += 1; } }
    let s = n.to_string() + "e" + &e.to_string();
    s.parse::<f64>().unwrap()
}
/// 値を並べ、隣との差のいちばん多いもの (0 を除く) を升の幅にする (TS の finish の step)。[lo, hi, d]
fn step(a: &[f64]) -> [f64; 3] {
    let mut u = a.to_vec();
    u.sort_unstable_by(|x, y| x.total_cmp(y));   // Float64Array の sort と同じ順 (-0 は +0 より前。NaN は来ない)
    let n = u.len();
    let mut cnt: std::collections::HashMap<u64, usize> = std::collections::HashMap::new();
    let mut memo: std::collections::HashMap<u64, u64> = std::collections::HashMap::new();   // 差 → 丸めた差 (同じ差が多いので 1 度だけ丸める)
    for i in 1..n {
        let d = u[i] - u[i - 1];
        // 【変更 0.14101】無限大は丸めない (1e999 のような座標で止まらなくなった)
        if d > 1e-9 { let r = *memo.entry(d.to_bits()).or_insert_with(|| if d.is_finite() { prec6(d).to_bits() } else { d.to_bits() }); *cnt.entry(r).or_insert(0) += 1; }
    }
    let (mut best, mut bc) = (0f64, 0usize);
    for (&k, &c) in &cnt { let d = f64::from_bits(k); if c > bc || (c == bc && d < best) { best = d; bc = c; } }
    [u[0], u[n - 1], best]
}
/// 升の幅を決める。OUT[0..6] = X の lo・hi・d、Y の lo・hi・d (swap なら X と Y を入れ替えた後)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_steps(swap: i32) {
    let x = xyz();
    let (xa, ya) = if swap != 0 { (&x.ys, &x.xs) } else { (&x.xs, &x.ys) };
    let sx = step(xa);
    let sy = step(ya);
    out()[..6].copy_from_slice(&[sx[0], sx[1], sx[2], sy[0], sy[1], sy[2]]);
}
/// Math.round
fn js_round(v: f64) -> f64 { let f = v.floor(); if v - f >= 0.5 { f + 1.0 } else { f } }
/// 格子にする。OUT[0..3] = 乗らない点・同じ升の点・値なしの印の点。値は grid_z_ptr
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_xyz_fill(nx: usize, ny: usize, swap: i32, sxlo: f64, sxd: f64, syhi: f64, syd: f64) -> *mut f32 {
    let x = xyz();
    *z() = vec![f32::NAN; nx * ny];
    let zz = z();
    let (xa, ya) = if swap != 0 { (&x.ys, &x.xs) } else { (&x.xs, &x.ys) };
    let (mut off, mut dup, mut nod) = (0usize, 0usize, 0usize);
    for k in 0..xa.len() {
        let fi = (xa[k] - sxlo) / sxd;
        let fj = (syhi - ya[k]) / syd;
        let (i, j) = (js_round(fi), js_round(fj));
        if (fi - i).abs() > 0.05 || (fj - j).abs() > 0.05 { off += 1; continue; }
        let at = j * nx as f64 + i;
        if !(at >= 0.0 && at < zz.len() as f64 && at == at.floor()) { dup += 1; continue; }   // 届かない位置 (TS は書けずに、同じ升と数えた)
        let at = at as usize;
        if !zz[at].is_nan() { dup += 1; }
        let v = x.zs[k];
        if v == XYZ_NODATA || v < -1e38 { nod += 1; zz[at] = f32::NAN; continue; }
        zz[at] = v;
    }
    out()[..3].copy_from_slice(&[off as f64, dup as f64, nod as f64]);
    x.kept = x.xs.len();   // 点の数は覚えておき、点は放す
    x.xs = Vec::new(); x.ys = Vec::new(); x.zs = Vec::new(); x.buf = Vec::new();
    zz.as_mut_ptr()
}

// -------------------------------------------------------------------------------------------------
// 段彩 (TS の gridShade) と 3D の網 (gridMesh)。z は JS が置いた nx × ny の f32
// -------------------------------------------------------------------------------------------------
const STOPS: [[f64; 4]; 6] = [[0.00, 46.0, 120.0, 70.0], [0.20, 110.0, 170.0, 85.0], [0.40, 200.0, 210.0, 120.0], [0.60, 225.0, 190.0, 110.0], [0.80, 170.0, 120.0, 80.0], [1.00, 245.0, 242.0, 238.0]];
fn ramp(mut t: f64) -> [f64; 3] {   // 0〜1 の値 t を色の段 (STOPS) の間の色 (R,G,B) にする
    if !(t > 0.0) { t = 0.0; } else if t > 1.0 { t = 1.0; }
    for i in 1..STOPS.len() {
        let b = STOPS[i];
        if t <= b[0] {
            let a = STOPS[i - 1];
            let k = (t - a[0]) / (b[0] - a[0]);
            return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
        }
    }
    let l = STOPS[STOPS.len() - 1];
    [l[1], l[2], l[3]]
}
/// 色の帯の t (0〜1) の色。OUT[0..3] = 赤・緑・青 (丸める前。凡例の帯に使う)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_ramp(t: f64) { let c = ramp(t); out()[..3].copy_from_slice(&c); }
/// Uint8ClampedArray に入れるときの丸め (ToUint8Clamp: ちょうど半分は偶数へ)
fn clamp8(x: f64) -> u8 {
    if !(x > 0.0) { return 0; }
    if x >= 255.0 { return 255; }
    let f = x.floor();
    let fi = f as u8;   // 0〜254
    if f + 0.5 < x { fi + 1 } else if x < f + 0.5 { fi } else { fi + (fi & 1) }
}
/// Math.max(0, k) (k が NaN なら NaN)
fn js_max0(k: f64) -> f64 { if k.is_nan() { k } else if k > 0.0 { k } else { 0.0 } }

static mut RGBA: Vec<u8> = Vec::new();   // 段彩の画像の置き場 (同じ格子を描き直すとき器を使い回す)
/// 段彩の画像 (RGBA、w × h) の先頭の位置を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_shade(zp: *const f32, nx: usize, ny: usize, lo: f64, hi: f64, shade: i32, contour: f64, s: usize, mx: f64, my: f64) -> *const u8 { unsafe {
    let zz = std::slice::from_raw_parts(zp, nx * ny);
    let w = nx.div_ceil(s);
    let h = ny.div_ceil(s);
    let rgba = &mut *(&raw mut RGBA);
    rgba.clear();
    rgba.resize(w * h * 4, 0);
    // 間引いた格子 (s 個に 1 つ) の行を 3 本 (上・今・下) と、等高線の段 (値 ÷ 間隔の切り捨て) を今と下の 2 本だけ持って進む
    // (TS は 1 画素ごとに 5〜7 か所を引き、段を 3 回割っていた。値は同じ)
    let cols: Vec<usize> = (0..w).map(|u| (nx - 1).min(u * s)).collect();
    let row_of = |v: usize, out: &mut Vec<f64>| { let base = (ny - 1).min(v * s) * nx; for (o, &c) in out.iter_mut().zip(cols.iter()) { *o = zz[base + c] as f64; } };
    let band_of = |vals: &Vec<f64>, out: &mut Vec<f64>| { for (o, &c) in out.iter_mut().zip(vals.iter()) { *o = (c / contour).floor(); } };
    let (mut up, mut cur, mut dn) = (vec![0f64; w], vec![0f64; w], vec![0f64; w]);
    let (mut bc, mut bd) = (vec![0f64; w], vec![0f64; w]);
    let ct = contour > 0.0;
    row_of(0, &mut cur);
    row_of((h - 1).min(1), &mut dn);
    up.copy_from_slice(&cur);
    if ct { band_of(&cur, &mut bc); band_of(&dn, &mut bd); }
    let span0 = hi - lo;
    let span = if span0 == 0.0 || span0.is_nan() { 1.0 } else { span0 };
    let ex = 2.0 * mx * s as f64;
    let ey = 2.0 * my * s as f64;
    let r2 = std::f64::consts::FRAC_1_SQRT_2;
    let (lx, ly, lz) = (-r2 * r2, r2 * r2, r2);
    for v in 0..h {
        let last_row = v + 1 >= h;
        for u in 0..w {
            let c = cur[u];
            let p = (v * w + u) * 4;
            if c.is_nan() { continue; }
            let [mut r, mut gg, mut b] = ramp((c - lo) / span);
            if shade != 0 {
                let mut zl = cur[u.saturating_sub(1)];
                let mut zr = cur[(w - 1).min(u + 1)];
                let mut zu = up[u];
                let mut zd = dn[u];
                if zl.is_nan() { zl = c; } if zr.is_nan() { zr = c; } if zu.is_nan() { zu = c; } if zd.is_nan() { zd = c; }
                let nxv = -(zr - zl) / ex;
                let nyv = (zd - zu) / ey;
                let k = (nxv * lx + nyv * ly + lz) / (nxv * nxv + nyv * nyv + 1.0).sqrt();
                let f = 0.45 + 0.65 * js_max0(k);
                r *= f; gg *= f; b *= f;
            }
            if ct {
                let band = bc[u];
                let right = u + 1 < w && !(cur[u + 1]).is_nan() && bc[u + 1] != band;
                let down = !last_row && !dn[u].is_nan() && bd[u] != band;
                if right || down { r *= 0.45; gg *= 0.4; b *= 0.35; }
            }
            rgba[p] = clamp8(r); rgba[p + 1] = clamp8(gg); rgba[p + 2] = clamp8(b); rgba[p + 3] = 255;
        }
        if !last_row {
            // 次の行へ: 上 ← 今、今 ← 下、下 ← 新しく読む (最後の行の下は同じ行)
            std::mem::swap(&mut up, &mut cur);
            std::mem::swap(&mut cur, &mut dn);
            row_of((h - 1).min(v + 2), &mut dn);
            if ct { std::mem::swap(&mut bc, &mut bd); band_of(&dn, &mut bd); }
        }
    }
    rgba.as_ptr()
}}

static mut MPOS: Vec<f32> = Vec::new();
static mut MIDX: Vec<u32> = Vec::new();
/// 3D の網。頂点 (東 m, 北へ m, 高さ - zb) は grid_mesh_pos、三角形は grid_mesh_idx (数は戻り値 × 3)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_mesh(zp: *const f32, nx: usize, ny: usize, s: usize, mx: f64, my: f64, zb: f64) -> usize { unsafe {
    let zz = std::slice::from_raw_parts(zp, nx * ny);
    let w = nx.div_ceil(s);
    let h = ny.div_ceil(s);
    let val = |u: usize, v: usize| -> f64 { zz[(ny - 1).min(v * s) * nx + (nx - 1).min(u * s)] as f64 };
    let pos = &mut *(&raw mut MPOS);   // 器は使い回す
    pos.clear();
    pos.resize(w * h * 3, 0.0);
    for v in 0..h { for u in 0..w {
        let p = (v * w + u) * 3;
        let c = val(u, v);
        pos[p] = (((u * s) as f64 + 0.5) * mx) as f32;
        pos[p + 1] = (((v * s) as f64 + 0.5) * my) as f32;
        pos[p + 2] = if !c.is_nan() { (c - zb) as f32 } else { 0.0 };
    } }
    let ok = |u: usize, v: usize| { let c = val(u, v); !c.is_nan() };
    let idx = &mut *(&raw mut MIDX);
    idx.clear();
    idx.reserve(w.saturating_sub(1) * h.saturating_sub(1) * 6);
    for v in 0..h.saturating_sub(1) { for u in 0..w.saturating_sub(1) {
        let a = (v * w + u) as u32;
        let (b, c) = (a + 1, a + w as u32);
        let d = c + 1;
        let (oa, ob, oc, od) = (ok(u, v), ok(u + 1, v), ok(u, v + 1), ok(u + 1, v + 1));
        if oa && ob && oc { idx.extend_from_slice(&[a, b, c]); }
        if ob && od && oc { idx.extend_from_slice(&[b, d, c]); }
    } }
    idx.len() / 3
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_mesh_pos() -> *const f32 { unsafe { (*(&raw const MPOS)).as_ptr() }}   // 面の頂点の位置の先頭
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_mesh_idx() -> *const u32 { unsafe { (*(&raw const MIDX)).as_ptr() }}   // 面の頂点の番号の先頭
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_mesh_free() { unsafe { MPOS = Vec::new(); MIDX = Vec::new(); }}   // 面の置き場を空にする
