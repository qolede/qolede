// 【追加 0.6951】SXF (P21・SFC) の文字を、インスタンス・フィーチャ (番号・型の名前・引数の並び) に切り分ける所 (処理全般の WASM 化 5 の
// 第 1 段)。0.6950 までは TypeScript (sxf-p21.ts の P21Ap202Parser.parseAp202Instances・P21Reader.parseInstances、sxf-sfc.ts の
// SfcReader.extractFeatures、p21-text.ts の p21ParamList・p21StatementEnd・sxfFeatureMatch、P21Reader.findMatchingParen) で、
// 中身をそのまま写した (分け方・引数の文字・番号は前と 1 つも違わない。試験 wasm-kernels-6951 で突き合わせる)。
//
// 受け渡し: JS が復号した文字 (JS の文字列) を TextEncoder で UTF-8 にして sxf_text の受け皿に置く。ここは UTF-8 のバイトを見るが、
// 返す位置は JS の文字列の UTF-16 の位置 (前から順に数え直す)。正規表現の \s・trim() の空白 (U+00A0・U+3000 なども) は UTF-8 の並びで見る。
// 1 回の sxf_cut_step で記録 (u32 の並び) を limit 語ほど作って止まり、JS はそれを読んで物にしてから次を呼ぶ。
// 書き換えの要る引数 (注釈を除いた・'' を ' にした・空白を詰めた) と、型の名前・長い番号の文字は STR (UTF-8) に書き、JS が 1 回で文字にする。
//
// 記録: 1 = インスタンス [1, 印, w1, w2, 名前の番号, 引数の数, (a, b) × 引数の数]。印の bit0 = 番号を JS が parseInt する (w1・w2 は STR の位置)、
//   bit1 = 番号は w1 (0 以上 2^30 未満の整数)、どちらでもなければ w1・w2 は番号の f64 の下と上。印の bit8 = P21 のフィーチャの形で注釈から拾った (でなければ素のインスタンス)。
//   引数の a の bit31 = STR の位置 (でなければ元の文字の位置)。
// 2 = 複合インスタンス (AP202 の #n=(A(..)B(..)) の形) [2, 印, w1, w2, = の後の ( の位置, 対の ) の位置]。中身は JS が読む (数が少ない)。
// 5 = 複合インスタンスを読んだもの (前の TS の P21Ap202Parser._ap202Complex と同じ中身。並びは complex() の説明)。読みきれないときだけ 2 にする。
// 3 = 新しい型の名前 [3, a, b] (STR の位置)。名前の番号は出た順に 0 から。4 = SFC の読めなかったフィーチャ記述 [4]。8 = 1 に値の始めを足したもの (mode 4・5)。
use std::vec::Vec;

static mut TEXT: Vec<u8> = Vec::new();
static mut OUT: Vec<u32> = Vec::new();
static mut STR: Vec<u8> = Vec::new();
static mut VALS: Vec<f64> = Vec::new();   // 【追加 0.9691】【変更 0.9692】記録 8 の引数の数 (mode 4・5、sxf/sfc.rs)
static mut ST: State = State { mode: 0, pos: 0, done: true, cb: 0, cu: 0, su: 0, nc: None, nh: None, names: Vec::new(), slots: Vec::new() };

struct State {
    mode: u32,     // 0 = P21 の AP202、1 = P21 のフィーチャの形、2 = SFC、3 = P21 の AP202 を部品に蓄える (sxf_ap202)、4 = SFC で引数の数も読む、5 = P21 のフィーチャの形で引数の数も読む (sxf_sfc、0.9691・0.9692)、6 = SFC・7 = P21 のフィーチャの形を部品に蓄えて図面にする (sxf_feat、0.10971)
    pos: usize,    // 次に読む位置 (バイト)
    done: bool,
    cb: usize,     // 元の文字の位置の数え直し: バイトの位置 cb は UTF-16 の cu
    cu: u32,
    su: u32,       // STR に書いた UTF-16 の単位の数 (1 回の step の中)
    nc: Option<usize>,   // フィーチャの形: 次の /* と # の位置 (JS の nextC・nextH)
    nh: Option<usize>,
    names: Vec<Vec<u8>>,   // 型の名前 (出た順)
    slots: Vec<u32>,       // 名前の表 (番号 + 1、0 = 空き)
}

#[inline]
pub(crate) fn t() -> &'static [u8] { unsafe { &*(&raw const TEXT) } }   // 静的な TEXT を返す
#[inline]
fn st() -> &'static mut State { unsafe { &mut *(&raw mut ST) } }   // 静的な ST を返す
#[inline]
fn out() -> &'static mut Vec<u32> { unsafe { &mut *(&raw mut OUT) } }   // 静的な OUT を返す
#[inline]
fn sbuf() -> &'static mut Vec<u8> { unsafe { &mut *(&raw mut STR) } }   // 静的な STR を返す
#[inline]
fn vals() -> &'static mut Vec<f64> { unsafe { &mut *(&raw mut VALS) } }   // 静的な VALS を返す

/// 型の名前の表 (sxf_ap202 が名前を見分けるのに使う)
pub(crate) fn names() -> &'static Vec<Vec<u8>> { &st().names }

/// 文字 (UTF-8) を置く受け皿。中身は JS が書く
#[unsafe(no_mangle)]
pub extern "C" fn sxf_text(len: usize) -> *mut u8 {
    unsafe {
        let v = &mut *(&raw mut TEXT);
        *v = Vec::with_capacity(len.max(1));
        v.set_len(len);
        v.as_mut_ptr()
    }
}
/// 受け皿を len バイトに広げる (前の中身は残す。TextEncoder.encodeInto が入りきらなかったとき)
#[unsafe(no_mangle)]
pub extern "C" fn sxf_text_grow(len: usize) -> *mut u8 {
    unsafe {
        let v = &mut *(&raw mut TEXT);
        if len > v.len() { v.reserve_exact(len - v.len()); v.set_len(len); }
        v.as_mut_ptr()
    }
}
/// 切り分けを始める。len は書いた UTF-8 のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn sxf_cut_begin(mode: u32, len: usize) {
    unsafe { (*(&raw mut TEXT)).truncate(len); }
    let s = st();
    let tx = t();
    s.mode = mode; s.pos = 0; s.done = false; s.cb = 0; s.cu = 0; s.su = 0;
    s.nc = find2(tx, 0, b'/', b'*');
    s.nh = find(tx, 0, b'#');
    s.names = Vec::new();
    s.slots = vec![0; 1024];
    *out() = Vec::new();
    *sbuf() = Vec::new();
    *vals() = Vec::new();
    if matches!(mode, 6 | 7) { crate::cad::sxf::feat::clear(); }   // 【追加 0.10971】
}
/// 記録を limit 語ほど作る。1 = 続きがある、0 = 終わり
#[unsafe(no_mangle)]
pub extern "C" fn sxf_cut_step(limit: usize) -> u32 {
    let o = out();
    o.clear();
    sbuf().clear();
    vals().clear();
    st().su = 0;
    if st().done { return 0; }
    let more = match st().mode { 0 | 3 => ap202(limit), 1 | 5 | 7 => feature_p21(limit), _ => sfc(limit) };
    if !more { st().done = true; }
    more as u32
}
#[unsafe(no_mangle)]
pub extern "C" fn sxf_out_ptr() -> *const u32 { out().as_ptr() }   // 出力の並びの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn sxf_out_len() -> usize { out().len() }   // 出力の並びの長さ
#[unsafe(no_mangle)]
pub extern "C" fn sxf_str_ptr() -> *const u8 { sbuf().as_ptr() }   // 文字の置き場の先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn sxf_str_len() -> usize { sbuf().len() }   // 文字の置き場の長さ
/// 【追加 0.9691】記録 8 の引数の数 (f64) の置き場
#[unsafe(no_mangle)]
pub extern "C" fn sxf_vals_ptr() -> *const f64 { vals().as_ptr() }
#[unsafe(no_mangle)]
pub extern "C" fn sxf_vals_len() -> usize { vals().len() }   // 値の並びの長さ
/// 受け皿を放す
#[unsafe(no_mangle)]
pub extern "C" fn sxf_cut_free() {
    unsafe {
        TEXT = Vec::new();
    }
    *out() = Vec::new();
    *sbuf() = Vec::new();
    *vals() = Vec::new();
    let s = st();
    s.names = Vec::new();
    s.slots = Vec::new();
    s.done = true;
}

// ---- 文字を探す小物 ----
#[inline]
pub(crate) fn find(s: &[u8], from: usize, c: u8) -> Option<usize> {   // 位置 from から後で最初の c (8 バイトずつ見る)
    if from >= s.len() { return None; }
    let n = s.len();
    let mut i = from;
    let pat = 0x0101010101010101u64 * c as u64;
    while i + 8 <= n {
        let x = u64::from_le_bytes(s[i..i + 8].try_into().unwrap()) ^ pat;
        let z = x.wrapping_sub(0x0101010101010101) & !x & 0x8080808080808080;
        if z != 0 { return Some(i + (z.trailing_zeros() / 8) as usize); }
        i += 8;
    }
    while i < n { if s[i] == c { return Some(i); } i += 1; }
    None
}
/// a b の 2 字の並びを探す (indexOf)
#[inline]
pub(crate) fn find2(s: &[u8], from: usize, a: u8, b: u8) -> Option<usize> {
    let mut i = from;
    loop {
        let p = find(s, i, a)?;
        if p + 1 < s.len() && s[p + 1] == b { return Some(p); }
        i = p + 1;
    }
}
pub(crate) fn find_str(s: &[u8], from: usize, pat: &[u8]) -> Option<usize> {   // 位置 from 以降で pat が最初に現れる位置
    let mut i = from;
    loop {
        let p = find(s, i, pat[0])?;
        if s.len() - p >= pat.len() && &s[p..p + pat.len()] == pat { return Some(p); }
        i = p + 1;
    }
}
#[inline]
pub(crate) fn starts(s: &[u8], at: usize, pat: &[u8]) -> bool { at <= s.len() && s.len() - at >= pat.len() && &s[at..at + pat.len()] == pat }   // 位置 at に並び pat があるか
/// 正規表現の \s・trim() の空白なら、その文字のバイト数 (でなければ 0)
#[inline]
pub(crate) fn space_len(s: &[u8], i: usize) -> usize {
    let b = s[i];
    if b < 0x80 { return (b == 32 || (9..=13).contains(&b)) as usize; }
    let n = s.len();
    match b {
        0xC2 => if i + 1 < n && s[i + 1] == 0xA0 { 2 } else { 0 },
        0xE1 | 0xE2 | 0xE3 | 0xEF if i + 2 < n => {
            let (c1, c2) = (s[i + 1], s[i + 2]);
            let ok = match b {
                0xE1 => c1 == 0x9A && c2 == 0x80,                                                     // U+1680
                0xE2 => (c1 == 0x80 && ((0x80..=0x8A).contains(&c2) || c2 == 0xA8 || c2 == 0xA9 || c2 == 0xAF))   // U+2000〜200A・2028・2029・202F
                    || (c1 == 0x81 && c2 == 0x9F),                                                    // U+205F
                0xE3 => c1 == 0x80 && c2 == 0x80,                                                     // U+3000
                _ => c1 == 0xBB && c2 == 0xBF,                                                        // U+FEFF
            };
            if ok { 3 } else { 0 }
        }
        _ => 0,
    }
}
/// e の手前の 1 字が空白なら、そのバイト数 (lo より前は見ない)
#[inline]
pub(crate) fn space_before(s: &[u8], lo: usize, e: usize) -> usize {
    let b = s[e - 1];
    if b < 0x80 { return (b == 32 || (9..=13).contains(&b)) as usize; }
    if e - lo >= 2 && s[e - 2] == 0xC2 && b == 0xA0 { return 2; }
    if e - lo >= 3 && space_len(s, e - 3) == 3 { return 3; }
    0
}
#[inline]
pub(crate) fn trim(s: &[u8], mut a: usize, mut b: usize) -> (usize, usize) {   // 範囲 a〜b の前後の空白を除いた範囲を返す
    while a < b { let k = space_len(s, a); if k == 0 { break; } a += k; }
    while b > a { let k = space_before(s, a, b); if k == 0 { break; } b -= k; }
    (a, b)
}
#[inline]
pub(crate) fn skip_space(s: &[u8], mut i: usize) -> usize {   // 位置 i から空白を読み飛ばした位置
    while i < s.len() { let k = space_len(s, i); if k == 0 { break; } i += k; }
    i
}
#[inline]
pub(crate) fn utf8_len(b: u8) -> usize { if b < 0x80 { 1 } else if b < 0xE0 { 2 } else if b < 0xF0 { 3 } else { 4 } }   // UTF-8 の先頭のバイトから 1 字の長さ
/// UTF-8 の並びの UTF-16 の単位の数
pub(crate) fn units(s: &[u8]) -> u32 {
    let mut u = 0u32;
    let mut i = 0;
    while i + 8 <= s.len() {
        let x = u64::from_le_bytes(s[i..i + 8].try_into().unwrap());
        if x & 0x8080808080808080 == 0 { u += 8; i += 8; continue; }
        for &b in &s[i..i + 8] { if b & 0xC0 != 0x80 { u += 1 + (b >= 0xF0) as u32; } }
        i += 8;
    }
    for &b in &s[i..] { if b & 0xC0 != 0x80 { u += 1 + (b >= 0xF0) as u32; } }
    u
}
/// 元の文字のバイトの位置 p を UTF-16 の位置に (前から順に数える。戻るときは頭から数え直す)
#[inline]
pub(crate) fn conv(p: usize) -> u32 {
    let s = st();
    if p < s.cb { s.cb = 0; s.cu = 0; }
    if p > s.cb { s.cu += units(&t()[s.cb..p]); s.cb = p; }
    s.cu
}
/// STR に書いて、その UTF-16 の位置 (始め, 終わり) を返す
pub(crate) fn put_str(b: &[u8]) -> (u32, u32) {
    let s = st();
    sbuf().extend_from_slice(b);
    let a = s.su;
    s.su += units(b);
    (a, s.su)
}
/// 型の名前の番号 (新しい名前なら記録 3 を出す)
pub(crate) fn name_id(nm: &[u8]) -> u32 {
    let s = st();
    let mut h: u32 = 0x811c9dc5;
    for &b in nm { h = (h ^ b as u32).wrapping_mul(0x01000193); }
    let mask = s.slots.len() - 1;
    let mut k = h as usize & mask;
    loop {
        let v = s.slots[k];
        if v == 0 { break; }
        if s.names[(v - 1) as usize] == nm { return v - 1; }
        k = (k + 1) & mask;
    }
    let id = s.names.len() as u32;
    s.names.push(nm.to_vec());
    s.slots[k] = id + 1;
    let (a, b) = put_str(nm);
    out().extend_from_slice(&[3, a, b]);
    if s.names.len() * 2 > s.slots.len() {   // 表を広げる
        let mut ns = vec![0u32; s.slots.len() * 2];
        let m = ns.len() - 1;
        for (i, n) in s.names.iter().enumerate() {
            let mut h: u32 = 0x811c9dc5;
            for &b in n { h = (h ^ b as u32).wrapping_mul(0x01000193); }
            let mut k = h as usize & m;
            while ns[k] != 0 { k = (k + 1) & m; }
            ns[k] = i as u32 + 1;
        }
        s.slots = ns;
    }
    id
}

/// インスタンスの番号: 数にできたか、JS が parseInt する文字か
pub(crate) enum Id { Num(f64), Text(u32, u32) }
/// parseInt(文字) (前後の空白は落としてある)。js_int は 0.10972 から常に Some (None の分岐は通らない)
fn parse_id(b: &[u8]) -> Id {
    match js_int(b) {
        Some(v) => Id::Num(v),
        None => { if st().mode == 3 { crate::cad::sxf::ap202::fail(); } let (a, e) = put_str(b); Id::Text(a, e) }
    }
}
fn push_id(flags: u32, id: &Id) {   // 番号 id を出力に足す (小さな整数は 1 語、それ以外は 64 ビットで)
    let o = out();
    match *id {
        // 0 以上 2^30 未満の整数 (ほとんどの番号) は印の bit1 を立てて u32 で渡す (JS で小さな整数のまま Map の鍵にする。-0 は除く)
        Id::Num(v) if (0.0..1073741824.0).contains(&v) && v.fract() == 0.0 && !(v == 0.0 && v.is_sign_negative()) => o.extend_from_slice(&[flags | 2, v as u32, 0]),
        Id::Num(v) => { let w = v.to_bits(); o.extend_from_slice(&[flags, w as u32, (w >> 32) as u32]); }
        Id::Text(a, b) => o.extend_from_slice(&[flags | 1, a, b]),
    }
}

/// 引数 1 つ: 切り分けた文字の中の区間か、書き換えた文字 (作業の受け皿の区間)
pub(crate) enum P { Slice(usize, usize), Owned(usize, usize) }

/// p21ParamList (p21-text.ts) と同じ: s[lo..hi] を括弧の深さ 0 の「,」で分ける (/* */ の注釈は飛ばす)。sxf は SXF の \'…\' の囲み
pub(crate) fn param_list(s: &[u8], lo: usize, hi: usize, sxf: bool, ps: &mut Vec<P>, own: &mut Vec<u8>) {
    let n = hi;
    let mut depth: i64 = 0;
    let mut cur: Vec<u8> = Vec::new();   // JS の current (空なら書き換え無し)
    let mut seg = lo;
    let mut ins = false;
    let mut sxs = false;
    let mut open_comment = false;   // 閉じない注釈の後は /* を探し直さない
    let mut i = lo;
    let push = |cur: &mut Vec<u8>, a: usize, b: usize, ps: &mut Vec<P>, own: &mut Vec<u8>| {
        if cur.is_empty() {
            let (x, y) = if a < b { trim(s, a, b) } else { (a, a) };
            ps.push(P::Slice(x, y));
        } else {
            if a < b { cur.extend_from_slice(&s[a..b]); }
            let (x, y) = trim(cur, 0, cur.len());
            let st = own.len();
            own.extend_from_slice(&cur[x..y]);
            ps.push(P::Owned(st, own.len()));
            cur.clear();
        }
    };
    while i < n {
        let c = s[i];
        // 普通の字は飛ばす
        if !ins {
            if c != b'/' && c != b'\\' && c != b'\'' && c != b'(' && c != b')' && c != b',' { i += 1; continue; }
        } else if c != b'\\' && c != b'\'' { i += 1; continue; }
        if c == b'/' && !ins && !open_comment && i + 1 < n && s[i + 1] == b'*' {
            // indexOf('*/', i + 2) は s (= lo..hi) の中で探す
            let mut e = None;
            let mut k = i + 2;
            while k + 1 < n { if s[k] == b'*' && s[k + 1] == b'/' { e = Some(k); break; } k += 1; }
            open_comment = e.is_none();
            if let Some(e) = e {
                if seg < i { cur.extend_from_slice(&s[seg..i]); }
                i = e + 1;
                seg = i + 1;
                i += 1;
                continue;
            }
        }
        if c == b'\\' && sxf && i + 1 < n && s[i + 1] == b'\'' {
            if ins && sxs {
                let mut j = i + 2;
                while j < n { let d = s[j]; if d != 32 && d != 9 && d != 13 && d != 10 { break; } j += 1; }
                if j < n && s[j] != b',' && s[j] != b')' { i += 2; continue; }
            }
            ins = !ins;
            sxs = ins;
            if seg < i { cur.extend_from_slice(&s[seg..i]); }
            cur.push(b'\'');
            i += 1;
            seg = i + 1;
            i += 1;
            continue;
        }
        if c == b'\'' {
            if sxs { i += 1; continue; }
            if i + 1 < n && s[i + 1] == b'\'' {
                if ins { if seg < i { cur.extend_from_slice(&s[seg..i]); } cur.push(b'\''); seg = i + 2; }
                i += 2;
                continue;
            }
            ins = !ins;
            i += 1;
            continue;
        }
        if ins { i += 1; continue; }
        if c == b'(' { depth += 1; }
        else if c == b')' { depth -= 1; if depth < 0 { break; } }
        else if c == b',' && depth == 0 {
            push(&mut cur, seg, i, ps, own);
            seg = i + 1;
        }
        i += 1;
    }
    // current += s.slice(seg, min(i, n)); trim して空でなければ足す
    let e = i.min(n);
    if cur.is_empty() {
        if seg < e { let (x, y) = trim(s, seg, e); if x < y { ps.push(P::Slice(x, y)); } }
    } else {
        if seg < e { cur.extend_from_slice(&s[seg..e]); }
        let (x, y) = trim(&cur, 0, cur.len());
        if x < y { let st = own.len(); own.extend_from_slice(&cur[x..y]); ps.push(P::Owned(st, own.len())); }
    }
}
/// 記録 1 を出す。src は引数の区間が元の文字 (TEXT) の中か (でなければ buf の中、STR に写す)
fn emit_inst(flags: u32, id: &Id, name: &[u8], ps: &[P], buf: &[u8], src: bool, own: &[u8]) {
    let nid = name_id(name);
    // 【追加 0.10971】mode 6 (SFC)・7 (P21 のフィーチャの形) は JS に渡さず sxf/feat.rs に蓄える (図面の組み立ても部品で)
    if matches!(st().mode, 6 | 7) { crate::cad::sxf::feat::store(flags, id, nid, ps, buf, own, sbuf()); return; }
    // 【追加 0.9692】mode 4 (SFC)・5 (P21 のフィーチャの形) は引数の数も読み、記録 8 = 記録 1 の後ろに値の始め (VALS の位置) を足したもの (sxf/sfc.rs)
    let with_vals = matches!(st().mode, 4 | 5);
    out().push(if with_vals { 8 } else { 1 });
    push_id(flags, id);
    let o = out();
    o.push(nid);
    o.push(ps.len() as u32);
    for p in ps {
        let (a, b) = match *p {
            P::Slice(x, y) => if src { (conv(x), conv(y)) } else { let (a, b) = put_str(&buf[x..y]); (a | 0x8000_0000, b) },
            P::Owned(x, y) => { let (a, b) = put_str(&own[x..y]); (a | 0x8000_0000, b) }
        };
        out().push(a);
        out().push(b);
    }
    if with_vals {
        out().push(vals().len() as u32);
        crate::cad::sxf::sfc::args_vals(ps, buf, own, vals());
    }
}

/// P21Reader.findMatchingParen と同じ (open から、文字の外の注釈を飛ばし、'' は 2 字で飛ばす)
pub(crate) fn matching_paren(s: &[u8], open: usize) -> Option<usize> {
    let n = s.len();
    let mut depth: i64 = 0;
    let mut ins = false;
    let mut open_comment = false;   // 【変更 0.14101】閉じない注釈が 1 つあれば、後の /* は探し直さない (2 乗にしない)
    let mut i = open;
    while i < n {
        let c = s[i];
        if c != b'/' && c != b'\'' && c != b'(' && c != b')' { i += 1; continue; }
        if !ins && !open_comment && c == b'/' && i + 1 < n && s[i + 1] == b'*' {
            match find2(s, i + 2, b'*', b'/') { Some(e) => { i = e + 2; continue; } None => open_comment = true }
        }
        if c == b'\'' && i + 1 < n && s[i + 1] == b'\'' { i += 2; continue; }
        if c == b'\'' { ins = !ins; }
        else if !ins {
            if c == b'(' { depth += 1; }
            else if c == b')' { depth -= 1; if depth == 0 { return Some(i); } }
        }
        i += 1;
    }
    None
}
/// p21StatementEnd と同じ: 引用符の外の最初の ; の位置 (無ければ長さ)
fn stmt_end(s: &[u8], from: usize) -> usize {
    let n = s.len();
    let mut i = from;
    while i < n {
        let c = s[i];
        if c == b';' { return i; }
        if c == b'\'' {
            match find(s, i + 1, b'\'') { None => return n, Some(q) => { i = q + 1; continue; } }
        }
        i += 1;
    }
    n
}
#[inline]
pub(crate) fn is_name_char(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' }   // 名前に使える字 (英数字と下線) か

/// sxfFeatureMatch と同じ: s[lo..hi] で、先頭から 16 個までの # の位置で /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/s を試す。
/// 合えば (数字の区間, 名前の区間, 引数の区間)
fn feature_match(s: &[u8], lo: usize, hi: usize) -> Option<((usize, usize), (usize, usize), (usize, usize))> {
    let sub = &s[..hi];
    let mut last_close: Option<Option<usize>> = None;   // 最後の ) (一度だけ探す)
    let mut at = find(sub, lo, b'#');
    let mut k = 0;
    while let Some(p) = at {
        if k >= 16 { break; }
        k += 1;
        let r = (|| {
            let mut i = skip_space(sub, p + 1);
            let ds = i;
            while i < hi && sub[i].is_ascii_digit() { i += 1; }
            if i == ds { return None; }
            let de = i;
            i = skip_space(sub, i);
            if i >= hi || sub[i] != b'=' { return None; }
            i = skip_space(sub, i + 1);
            let ns = i;
            while i < hi && is_name_char(sub[i]) { i += 1; }
            if i == ns { return None; }
            let ne = i;
            i = skip_space(sub, i);
            if i >= hi || sub[i] != b'(' { return None; }
            Some(((ds, de), (ns, ne), i))
        })();
        if let Some((d, nm, paren)) = r {
            let lc = *last_close.get_or_insert_with(|| sub[lo..hi].iter().rposition(|&c| c == b')').map(|q| q + lo));
            if let Some(q) = lc && q > paren { return Some((d, nm, (paren + 1, q))); }
        }
        at = find(sub, p + 1, b'#');
    }
    None
}
/// 数字だけの番号 (parseInt(m[1]))
fn digits_id(s: &[u8], a: usize, b: usize) -> Id {
    if b - a > 15 { let (x, y) = put_str(&s[a..b]); return Id::Text(x, y); }
    let mut v = 0f64;
    for &c in &s[a..b] { v = v * 10.0 + (c - b'0') as f64; }
    Id::Num(v)
}

// ---- P21 の AP202 の形 (前の TS の P21Ap202Parser.parseAp202Instances) ----
fn ap202(limit: usize) -> bool {   // P21 (AP202) の実体を続きから読む (limit まで溜めたら一度返す)
    let s = t();
    let n = s.len();
    let mut pos = st().pos;
    let mut ps: Vec<P> = Vec::new();
    let mut own: Vec<u8> = Vec::new();
    while pos < n {
        pos = skip_space(s, pos);
        if pos >= n || starts(s, pos, b"ENDSEC") { return false; }
        if starts(s, pos, b"/*") {
            match find2(s, pos + 2, b'*', b'/') { None => return false, Some(e) => { pos = e + 2; continue; } }
        }
        if s[pos] != b'#' { pos += utf8_len(s[pos]); continue; }
        let Some(eq) = find(s, pos, b'=') else { return false; };
        let (ia, ib) = trim(s, pos + 1, eq);
        let id = parse_id(&s[ia..ib]);
        let ae = skip_space(s, eq + 1);
        if ae < n && s[ae] == b'(' {
            let Some(cp) = matching_paren(s, ae) else { return false; };
            if !complex(s, &id, ae, cp) {
                if st().mode == 3 { crate::cad::sxf::ap202::fail(); }
                // 読みきれない形 (16 進や長い番号の参照など) は JS が読む
                let o = out();
                o.push(2);
                push_id(0, &id);
                let (a, b) = (conv(ae), conv(cp));
                out().extend_from_slice(&[a, b]);
            }
            match find(s, cp, b';') { None => return false, Some(x) => pos = x + 1 }
        } else {
            let semi = stmt_end(s, ae);
            let (la, lb) = trim(s, ae, semi);
            pos = semi + 1;
            let line = &s[la..lb];
            if let (Some(p0), Some(p1)) = (line.iter().position(|&c| c == b'('), line.iter().rposition(|&c| c == b')'))
                && p1 > p0 {
                    let (na, nb) = trim(s, la, la + p0);
                    ps.clear();
                    own.clear();
                    param_list(s, la + p0 + 1, la + p1, false, &mut ps, &mut own);
                    if st().mode == 3 { let nid = name_id(&s[na..nb]); crate::cad::sxf::ap202::store(&id, nid, &ps, &own); }
                    else { emit_inst(0, &id, &s[na..nb], &ps, s, true, &own); }
                }
        }
        if out().len() >= limit { st().pos = pos; return true; }
    }
    false
}

// ---- P21 のフィーチャの形 (前の TS の P21Reader.parseInstances) ----
fn feature_p21(limit: usize) -> bool {   // P21 のフィーチャの形の実体を続きから読む (limit まで溜めたら一度返す)
    let s = t();
    let n = s.len();
    let mut pos = st().pos;
    let mut ps: Vec<P> = Vec::new();
    let mut own: Vec<u8> = Vec::new();
    let mut line: Vec<u8> = Vec::new();
    while pos < n {
        let stt = st();
        if let Some(c) = stt.nc && c < pos { stt.nc = find2(s, pos, b'/', b'*'); }
        if let Some(h) = stt.nh && h < pos { stt.nh = find(s, pos, b'#'); }
        let (nc, nh) = (stt.nc, stt.nh);
        if nc.is_none() && nh.is_none() { return false; }
        let is_comment = match (nc, nh) { (Some(c), Some(h)) => c < h, (Some(_), None) => true, _ => false };
        if is_comment {
            let c = nc.unwrap();
            let close = find2(s, c + 2, b'*', b'/');
            let end = close.unwrap_or(n);
            if let Some((d, nm, pr)) = feature_match(s, c + 2, end) {
                let id = digits_id(s, d.0, d.1);
                let (pa, pb) = trim(s, pr.0, pr.1);
                ps.clear();
                own.clear();
                param_list(s, pa, pb, true, &mut ps, &mut own);
                emit_inst(0x100, &id, &s[nm.0..nm.1], &ps, s, true, &own);
            }
            pos = close.map_or(n, |x| x + 2);
        } else {
            let h = nh.unwrap();
            let i = stmt_end(s, h);
            if i >= n { return false; }
            // line = 文字[h..=i] の空白の続き (\s+) を 1 つの空白に
            line.clear();
            let mut same = true;
            let mut k = h;
            while k <= i {
                let sl = space_len(s, k);
                if sl == 0 { line.push(s[k]); k += 1; continue; }
                let st0 = k;
                while k <= i { let q = space_len(s, k); if q == 0 { break; } k += q; }
                if !(k - st0 == 1 && s[st0] == b' ') { same = false; }
                line.push(b' ');
            }
            if let Some((d, nm, pr)) = plain_match(&line) {
                let id = digits_id(&line, d.0, d.1);
                let (pa, pb) = trim(&line, pr.0, pr.1);
                ps.clear();
                own.clear();
                param_list(&line, pa, pb, false, &mut ps, &mut own);
                if same {
                    // 空白を詰めても変わらない行: 区間を元の文字の位置に直す
                    for p in ps.iter_mut() { if let P::Slice(x, y) = *p { *p = P::Slice(x + h, y + h); } }
                    let nmv = line[nm.0..nm.1].to_vec();
                    emit_inst(0, &id, &nmv, &ps, s, true, &own);
                } else {
                    let nmv = line[nm.0..nm.1].to_vec();
                    emit_inst(0, &id, &nmv, &ps, &line, false, &own);
                }
            }
            pos = i + 1;
        }
        if out().len() >= limit { st().pos = pos; return true; }
    }
    false
}
/// /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)\s*;/s を、空白を詰めた行で探す (どの位置からでも)
fn plain_match(l: &[u8]) -> Option<((usize, usize), (usize, usize), (usize, usize))> {
    let n = l.len();
    // 最後の「) 空白* ;」の ) の位置 (欲張りの .* が戻って合う所)
    let mut last: Option<usize> = None;
    {
        let mut k = n;
        while k > 0 {
            k -= 1;
            if l[k] == b')' {
                let j = skip_space(l, k + 1);
                if j < n && l[j] == b';' { last = Some(k); break; }
            }
        }
    }
    let mut at = find(l, 0, b'#');
    while let Some(p) = at {
        let r = (|| {
            let mut i = skip_space(l, p + 1);
            let ds = i;
            while i < n && l[i].is_ascii_digit() { i += 1; }
            if i == ds { return None; }
            let de = i;
            i = skip_space(l, i);
            if i >= n || l[i] != b'=' { return None; }
            i = skip_space(l, i + 1);
            let ns = i;
            while i < n && is_name_char(l[i]) { i += 1; }
            if i == ns { return None; }
            let ne = i;
            i = skip_space(l, i);
            if i >= n || l[i] != b'(' { return None; }
            Some(((ds, de), (ns, ne), i))
        })();
        if let Some((d, nm, paren)) = r
            && let Some(q) = last && q > paren { return Some((d, nm, (paren + 1, q))); }
        at = find(l, p + 1, b'#');
    }
    None
}

// ---- SFC (SfcReader.extractFeatures)。文字は 'DATA;' からを置く ----
fn sfc(limit: usize) -> bool {   // SFC のフィーチャを続きから読む (limit まで溜めたら一度返す)
    let s = t();
    let mut pos = st().pos;
    let mut ps: Vec<P> = Vec::new();
    let mut own: Vec<u8> = Vec::new();
    const SUFFIXES: [&[u8]; 3] = [b"SXF3.1*/", b"SXF3*/", b"SXF*/"];
    loop {
        let Some(cs) = find_str(s, pos, b"/*SXF") else { return false; };
        // 【変更 0.14481】本文は囲みの始め (/*SXF・/*SXF3・/*SXF3.1) のすぐ後から。SFC 編の書き方は改行を求めないので、
        //   1 行に書いたフィーチャも読む (0.14471 までは次の行からで、そのフィーチャと後ろの 1 個を落とした)
        let le = cs + 5 + if starts(s, cs + 5, b"3.1") { 3 } else if starts(s, cs + 5, b"3") { 1 } else { 0 };
        let mut ce: Option<usize> = None;
        let mut scan = le;
        while let Some(ci) = find2(s, scan, b'*', b'/') {
            let mut matched = None;
            for suf in SUFFIXES {
                if ci + 2 >= suf.len() {
                    let stp = ci + 2 - suf.len();
                    if stp >= le && starts(s, stp, suf) { matched = Some(stp); break; }
                }
            }
            if matched.is_some() { ce = matched; break; }
            scan = ci + 2;
        }
        let Some(ce) = ce else { return false; };
        let (ba, bb) = trim(s, le, ce);
        match feature_match(s, ba, bb) {
            Some((d, nm, pr)) => {
                let id = digits_id(s, d.0, d.1);
                let (pa, pb) = trim(s, pr.0, pr.1);
                ps.clear();
                own.clear();
                param_list(s, pa, pb, true, &mut ps, &mut own);
                emit_inst(0, &id, &s[nm.0..nm.1], &ps, s, true, &own);
            }
            None => out().push(4),
        }
        pos = match find2(s, ce, b'*', b'/') { Some(x) => x + 2, None => ce + 5 };
        if out().len() >= limit { st().pos = pos; return true; }
    }
}

// ---- 複合インスタンス #id=(A(…)B(…)) の中身 (前の TS の P21Ap202Parser._ap202Complex) ----
#[inline]
fn is_name_head(c: u8) -> bool { c.is_ascii_alphabetic() || c == b'_' }   // 名前の先頭に使える字か
/// parseInt(文字) と同じ (前の空白を飛ばし、符号、0x なら 16 進、ほかは 10 進)。数字が無ければ NaN。
/// 16 進の 14 桁以上は hex_round で丸める (常に Some)。10 進の 16 桁以上は桁の文字を f64 に直す (JS と同じく正しく丸める)
pub(crate) fn js_int(t: &[u8]) -> Option<f64> {
    let n = t.len();
    let mut i = skip_space(t, 0);
    let mut neg = false;
    if i < n && (t[i] == b'-' || t[i] == b'+') { neg = t[i] == b'-'; i += 1; }
    if i + 1 < n && t[i] == b'0' && (t[i + 1] | 0x20) == b'x' {
        i += 2;
        let s0 = i;
        let mut v = 0f64;
        while i < n && t[i].is_ascii_hexdigit() { v = v * 16.0 + (t[i] as char).to_digit(16).unwrap() as f64; i += 1; }
        if i == s0 { return Some(f64::NAN); }
        // 【変更 0.10972】13 桁を超える 16 進も JS (V8) と同じく、上の 53 ビットに丸め (偶数への丸め) 2 の累乗を掛ける。0.10971 までは JS に任せた (None)
        if i - s0 > 13 { v = hex_round(&t[s0..i]); }
        return Some(if neg { -v } else { v });
    }
    let s0 = i;
    let mut v = 0f64;
    while i < n && t[i].is_ascii_digit() { v = v * 10.0 + (t[i] - b'0') as f64; i += 1; }
    if i == s0 { return Some(f64::NAN); }
    if i - s0 > 15 { v = std::str::from_utf8(&t[s0..i]).unwrap().parse::<f64>().unwrap(); }
    Some(if neg { -v } else { v })
}
/// 【追加 0.10972】長い 16 進の数 (V8 の InternalStringToIntDouble と同じく、53 ビットに最も近い値。ちょうど半分なら偶数へ)
fn hex_round(d: &[u8]) -> f64 {
    let mut bits: Vec<bool> = Vec::with_capacity(d.len() * 4);
    for &c in d { let v = (c as char).to_digit(16).unwrap(); for k in (0..4).rev() { let b = (v >> k) & 1 == 1; if b || !bits.is_empty() { bits.push(b); } } }
    let n = bits.len();
    if n <= 53 { return bits.iter().fold(0f64, |a, &b| a * 2.0 + if b { 1.0 } else { 0.0 }); }
    let mut m: u64 = 0;
    for &b in &bits[..53] { m = m * 2 + b as u64; }
    let round = bits[53];
    let sticky = bits[54..].iter().any(|&b| b);
    if round && (sticky || m & 1 == 1) { m += 1; }
    let e = (n - 53) as i32;
    if e > 1100 { return f64::INFINITY; }
    m as f64 * 2f64.powi(e)
}
/// parseFloat (文字は [-+0-9.eE] だけ)。最も長い 10 進の数の頭を読む
pub(crate) fn js_float(t: &[u8]) -> f64 {
    let n = t.len();
    let mut i = 0;
    let neg = n > 0 && t[0] == b'-';
    if i < n && (t[i] == b'+' || t[i] == b'-') { i += 1; }
    let is = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let ie = i;
    let (mut fs, mut fe) = (i, i);
    if i < n && t[i] == b'.' { i += 1; fs = i; while i < n && t[i].is_ascii_digit() { i += 1; } fe = i; }
    if ie == is && fe == fs { return f64::NAN; }
    let mut num = String::with_capacity(i + 8);
    if neg { num.push('-'); }
    num.push_str(if ie > is { std::str::from_utf8(&t[is..ie]).unwrap() } else { "0" });
    num.push('.');
    num.push_str(if fe > fs { std::str::from_utf8(&t[fs..fe]).unwrap() } else { "0" });
    if i < n && (t[i] | 0x20) == b'e' {
        let mut j = i + 1;
        let es0 = j;
        if j < n && (t[j] == b'+' || t[j] == b'-') { j += 1; }
        let ds = j;
        while j < n && t[j].is_ascii_digit() { j += 1; }
        if j > ds { num.push('e'); num.push_str(std::str::from_utf8(&t[es0..j]).unwrap()); }
    }
    num.parse::<f64>().unwrap_or(f64::NAN)
}
/// p21RefList と同じ (常に Some。js_int が None を返さないため)
pub(crate) fn ref_list(s: &[u8]) -> Option<Vec<f64>> {
    let (a, b) = trim(s, 0, s.len());
    let mut t = &s[a..b];
    if t.first() == Some(&b'(') {
        // slice(1, -1): 最後の 1 字 (UTF-16 の 1 単位。4 バイト文字なら半分だが、数字でないので結果は同じ) を落とす
        let mut e = t.len();
        if e > 0 { e -= 1; while e > 0 && t[e] & 0xC0 == 0x80 { e -= 1; } }
        t = if e > 1 { &t[1..e] } else { &[] };
    }
    let mut r = Vec::new();
    for part in t.split(|&c| c == b',') {
        let (x, y) = trim(part, 0, part.len());
        let mut p = &part[x..y];
        if p.first() == Some(&b'#') { p = &p[1..]; }
        let v = js_int(p)?;
        if !v.is_nan() { r.push(v); }
    }
    Some(r)
}
/// 前の TS の P21Ap202Parser.parseRef と同じ (常に Some。js_int が None を返さないため)
pub(crate) fn parse_ref(s: &[u8]) -> Option<f64> {
    let (a, b) = trim(s, 0, s.len());
    let t = &s[a..b];
    if t == b"$" || t == b"*" { return Some(-1.0); }
    if t.first() == Some(&b'#') { return js_int(&t[1..]); }
    if t.first() == Some(&b'(') { let l = ref_list(t)?; return Some(if l.is_empty() { -1.0 } else { l[0] }); }
    let v = js_int(t)?;
    Some(if v.is_nan() || v == 0.0 { -1.0 } else { v })
}
fn p_bytes<'a>(p: &P, s: &'a [u8], own: &'a [u8]) -> &'a [u8] { match *p { P::Slice(x, y) => &s[x..y], P::Owned(x, y) => &own[x..y] } }   // 引数のバイト (元の文字の中か、作り直した文字の中)
/// (?:^|[^A-Za-z0-9_])NAME\s*\( の最初の一致の位置 (前の 1 字の位置か、頭なら lo) と ( の位置
fn find_word_paren(s: &[u8], lo: usize, name: &[u8]) -> Option<(usize, usize)> {
    let mut at = lo;
    while let Some(q) = find_str(s, at, name) {
        if q == lo || !is_name_char(s[q - 1]) {
            let j = skip_space(s, q + name.len());
            if j < s.len() && s[j] == b'(' { return Some((if q == lo { lo } else { q - 1 }, j)); }
        }
        at = q + 1;
    }
    None
}
/// NAME\s*\(\s* の後ろの位置 (最初に合う所)
fn find_name_paren(s: &[u8], from: usize, name: &[u8]) -> Vec<usize> {
    let mut v = Vec::new();
    let mut at = from;
    while let Some(q) = find_str(s, at, name) {
        let j = skip_space(s, q + name.len());
        if j < s.len() && s[j] == b'(' { v.push(skip_space(s, j + 1)); }
        at = q + 1;
    }
    v
}
#[inline]
fn is_num_char(c: u8) -> bool { c.is_ascii_digit() || c == b'-' || c == b'+' || c == b'.' || c == b'e' || c == b'E' }   // 数の字 (数字・符号・小数点・指数) か
fn num_run(s: &[u8], i: usize) -> Option<(usize, usize)> {   // 位置 i から数の字が続く範囲 (無ければ None)
    let mut j = i;
    while j < s.len() && is_num_char(s[j]) { j += 1; }
    if j > i { Some((i, j)) } else { None }
}
fn push_f64(v: f64) { let w = v.to_bits(); out().extend_from_slice(&[w as u32, (w >> 32) as u32]); }   // 64 ビット浮動小数を 2 語にして出力に足す

/// 複合インスタンスの中身を読んで記録 5 を出す。読みきれない (JS の parseInt に任せる番号がある) ときは何も出さず false。
/// 記録 5: [5, 印, w1, w2, 型の数, 名前の番号…, 吹き出しの参照の数, f64…, MAPPED_ITEM の有無, f64 × 2, TEXT_STYLE の参照 f64, 字間 f64, 斜体 f64,
///   端末記号の参照 f64, 繰り返しの有無, STR の (a, b) × 2, STYLED_ITEM の有無, 引数の数, (a, b)…]
fn complex(s: &[u8], id: &Id, ae: usize, cp: usize) -> bool {
    let (ba, bb) = trim(s, ae + 1, cp);
    let b = &s[..bb];   // 中身 (body) の終わりまで
    // 型の名前 (並べた順、重ねない) と DRAUGHTING_CALLOUT の参照
    let mut types: Vec<(usize, usize)> = Vec::new();
    let mut callouts: Vec<f64> = Vec::new();
    let mut scan = ba;
    while scan < bb {
        let mut ns = scan;
        while ns < bb && !is_name_head(b[ns]) { ns += 1; }
        if ns >= bb { break; }
        let mut ne = ns;
        while ne < bb && is_name_char(b[ne]) { ne += 1; }
        let ps = skip_space(b, ne);
        if ps < bb && b[ps] == b'(' {
            if !types.iter().any(|&(x, y)| b[x..y] == b[ns..ne]) { types.push((ns, ne)); }
            let pe = matching_paren(b, ps);
            if &b[ns..ne] == b"DRAUGHTING_CALLOUT"
                && let Some(pe) = pe { match ref_list(&b[ps + 1..pe]) { None => return false, Some(l) => callouts.extend(l) } }
            scan = match pe { Some(pe) => pe + 1, None => bb };
        } else {
            scan = ne;
        }
    }
    let mut ps: Vec<P> = Vec::new();
    let mut own: Vec<u8> = Vec::new();
    // MAPPED_ITEM(写像, 配置先)
    let mut mapped: Option<(f64, f64)> = None;
    if let Some(mi) = find_str(b, ba, b"MAPPED_ITEM")
        && let Some(ms) = find(b, mi, b'(')
            && let Some(me) = matching_paren(b, ms) {
                param_list(s, ms + 1, me, false, &mut ps, &mut own);
                if ps.len() >= 2 {
                    let Some(r0) = parse_ref(p_bytes(&ps[0], s, &own)) else { return false; };
                    let Some(r1) = parse_ref(p_bytes(&ps[1], s, &own)) else { return false; };
                    mapped = Some((r0, r1));
                }
            }
    // TEXT_STYLE(' ', #文字の体裁)
    let mut text_style = -1f64;
    if let Some((idx, _)) = find_word_paren(b, ba, b"TEXT_STYLE")
        && let Some(ts) = find(b, idx, b'(')
            && let Some(te) = matching_paren(b, ts) {
                ps.clear();
                own.clear();
                param_list(s, ts + 1, te, false, &mut ps, &mut own);
                if ps.len() >= 2 { match parse_ref(p_bytes(&ps[1], s, &own)) { None => return false, Some(v) => text_style = v } }
            }
    // TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(字間))・BOX_SLANT_ANGLE(弧度)
    let mut spacing = f64::NAN;
    for j in find_name_paren(b, ba, b"TEXT_STYLE_WITH_SPACING") {
        if starts(b, j, b"LENGTH_MEASURE") {
            let k = skip_space(b, j + 14);
            if k < bb && b[k] == b'('
                && let Some((x, y)) = num_run(b, skip_space(b, k + 1)) { spacing = js_float(&b[x..y]); break; }
        }
    }
    let mut slant = f64::NAN;
    for j in find_name_paren(b, ba, b"BOX_SLANT_ANGLE") {
        if let Some((x, y)) = num_run(b, j) { slant = js_float(&b[x..y]); break; }
    }
    // TERMINATOR_SYMBOL(#寸法線・引出線)
    let mut term = -1f64;
    {
        let mut at = ba;
        while let Some(q) = find_str(b, at, b"TERMINATOR_SYMBOL") {
            if q == ba || !is_name_char(b[q - 1]) {
                let j = skip_space(b, q + 17);
                if j < bb && b[j] == b'(' {
                    let k = skip_space(b, j + 1);
                    if k < bb && b[k] == b'#' {
                        let mut e = k + 1;
                        while e < bb && b[e].is_ascii_digit() { e += 1; }
                        if e > k + 1 {
                            // 【変更 0.10972】16 桁以上も parseInt(…, 10) と同じ値 (0.10971 までは JS に任せた)
                            term = js_int(&b[k + 1..e]).unwrap_or(f64::NAN);
                            break;
                        }
                    }
                }
            }
            at = q + 1;
        }
    }
    // 繰り返しのベクトル ONE_DIRECTION_REPEAT_FACTOR(#…) TWO_DIRECTION_REPEAT_FACTOR(#…)
    let rep = |name: &[u8]| -> Option<(usize, usize)> {
        for j in find_name_paren(b, ba, name) {
            if j < bb && b[j] == b'#' {
                let mut e = j + 1;
                while e < bb && b[e].is_ascii_digit() { e += 1; }
                if e > j + 1 { return Some((j, e)); }
            }
        }
        None
    };
    let r1 = rep(b"ONE_DIRECTION_REPEAT_FACTOR");
    let r2 = rep(b"TWO_DIRECTION_REPEAT_FACTOR");
    // STYLED_ITEM の引数
    let mut styled = false;
    ps.clear();
    own.clear();
    if let Some(si) = find_str(b, ba, b"STYLED_ITEM")
        && let Some(ss) = find(b, si, b'(')
            && let Some(se) = matching_paren(b, ss) { param_list(s, ss + 1, se, false, &mut ps, &mut own); styled = true; }
    // ここから書く (名前の記録 3 を先に出す)
    let tids: Vec<u32> = types.iter().map(|&(x, y)| name_id(&b[x..y])).collect();
    out().push(5);
    push_id(0, id);
    let o = out();
    o.push(tids.len() as u32);
    o.extend_from_slice(&tids);
    o.push(callouts.len() as u32);
    for &v in &callouts { push_f64(v); }
    match mapped { Some((x, y)) => { out().push(1); push_f64(x); push_f64(y); } None => { out().push(0); push_f64(0.0); push_f64(0.0); } }
    push_f64(text_style);
    push_f64(spacing);
    push_f64(slant);
    push_f64(term);
    if st().mode == 3 {
        // 【追加 0.10972】中身の印 (complexMeta) も部品に置く (図形を作る所 sxf_ap202::doc が使う)
        if !tids.is_empty() { crate::cad::sxf::ap202::meta(id, &tids, &callouts, mapped, text_style, spacing, slant, term); }
        // 蓄える: 繰り返しのベクトルと STYLED_ITEM はインスタンスとして部品に置き、JS には中身の印 (complexMeta) だけ渡す
        out().extend_from_slice(&[0, 0, 0, 0, 0, 0, 0]);
        if let (Some(a), Some(c)) = (r1, r2) {
            let mut o2: Vec<u8> = Vec::new();
            o2.extend_from_slice(b"' '");
            o2.extend_from_slice(&b[a.0..a.1]);
            o2.extend_from_slice(&b[c.0..c.1]);
            let l1 = a.1 - a.0;
            let rp = [P::Owned(0, 3), P::Owned(3, 3 + l1), P::Owned(3 + l1, o2.len())];
            crate::cad::sxf::ap202::store(id, name_id(b"TWO_DIRECTION_REPEAT_FACTOR"), &rp, &o2);
        }
        if styled { crate::cad::sxf::ap202::store(id, name_id(b"STYLED_ITEM"), &ps, &own); }
        return true;
    }
    match (r1, r2) {
        (Some(a), Some(c)) => { let (x0, x1) = put_str(&b[a.0..a.1]); let (y0, y1) = put_str(&b[c.0..c.1]); out().extend_from_slice(&[1, x0, x1, y0, y1]); }
        _ => out().extend_from_slice(&[0, 0, 0, 0, 0]),
    }
    out().push(styled as u32);
    out().push(ps.len() as u32);
    for p in &ps {
        let (a, c) = match *p {
            P::Slice(x, y) => (conv(x), conv(y)),
            P::Owned(x, y) => { let (a, c) = put_str(&own[x..y]); (a | 0x8000_0000, c) }
        };
        out().push(a);
        out().push(c);
    }
    true
}
