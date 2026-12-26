// 【追加 0.9371】一太郎の読み取りのうち、バイトをなめる所 (作者の方針「速さが同等なら Rust/WebAssembly にする」)。
// 文字・段落・表・SVG・画面の物を作るのはこれまでどおり TypeScript (src/office-core/jtd.ts・jtdx.ts)。
//   b64: バイト列を base64 の文字 (ASCII) にする。bmp が 1 なら前に BMP の頭 (BITMAPFILEHEADER、14 バイト) を付ける
//        (図の WMF の DIB・図形のテクスチャを data: URL にする所。jtd.ts の wmfSvg の dibUrl・jtd-figure.ts の base64)

use crate::{bytes, set_result};

const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// a と b を続けたものの base64 (btoa と同じ。= で詰める)
fn encode(a: &[u8], b: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    encode_into(&mut out, a, b);
    out
}
/// 【追加 0.9771】encode の結果を out の後ろに足す (EMF・WMF の SVG に画像を写さずに書くため)
pub(crate) fn encode_into(out: &mut Vec<u8>, a: &[u8], b: &[u8]) {
    let n = a.len() + b.len();
    out.reserve(n.div_ceil(3) * 4);
    let at = |i: usize| if i < a.len() { a[i] } else { b[i - a.len()] };
    let mut i = 0;
    // 頭 (a) にかかる所は 1 バイトずつ、後は b を 3 バイトずつ
    while i + 3 <= n && i < a.len() + 3 {
        let v = (at(i) as u32) << 16 | (at(i + 1) as u32) << 8 | at(i + 2) as u32;
        out.extend_from_slice(&[TABLE[(v >> 18) as usize & 63], TABLE[(v >> 12) as usize & 63], TABLE[(v >> 6) as usize & 63], TABLE[v as usize & 63]]);
        i += 3;
    }
    if i < n && i >= a.len() {
        let rest = &b[i - a.len()..];
        let whole = rest.len() / 3 * 3;
        for c in rest[..whole].as_chunks::<3>().0 {
            let v = (c[0] as u32) << 16 | (c[1] as u32) << 8 | c[2] as u32;
            out.extend_from_slice(&[TABLE[(v >> 18) as usize & 63], TABLE[(v >> 12) as usize & 63], TABLE[(v >> 6) as usize & 63], TABLE[v as usize & 63]]);
        }
        i += whole;
    }
    let left = n - i;
    if left == 1 {
        let v = (at(i) as u32) << 16;
        out.extend_from_slice(&[TABLE[(v >> 18) as usize & 63], TABLE[(v >> 12) as usize & 63], b'=', b'=']);
    } else if left == 2 {
        let v = (at(i) as u32) << 16 | (at(i + 1) as u32) << 8;
        out.extend_from_slice(&[TABLE[(v >> 18) as usize & 63], TABLE[(v >> 12) as usize & 63], TABLE[(v >> 6) as usize & 63], b'=']);
    }
}

/// data を base64 にして結果の置き場に置く。bmp が 0 でなければ、前に BMP の頭 ("BM"、全体の大きさ、0、中身の位置 = 14 + head) を付ける。
/// 返り値は結果のバイト数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn b64(data: *const u8, len: usize, bmp: u32, head: u32) -> usize { unsafe {
    let d = bytes(data, len);
    let mut h = [0u8; 14];
    let pre: &[u8] = if bmp != 0 {
        let total = (14 + len) as u32;
        h[0] = 0x42; h[1] = 0x4d;
        h[2..6].copy_from_slice(&total.to_le_bytes());
        h[10..14].copy_from_slice(&(14 + head).to_le_bytes());
        &h
    } else { &[] };
    let out = encode(pre, d);
    let n = out.len();
    set_result(out);
    n
}}

// ---- 本文のブロック格納庫 (SsmgV.01) と字の並び。jtdx.ts の substreamsIndexed・pieces・documentUnits・normalize を写した
//   (整数はビッグエンディアン。形が合わなければ 1 を返し、JS は null とみなす)

pub(crate) fn be32(b: &[u8], o: u64) -> Option<u64> {   // 位置 o の 32 ビット (ビッグエンディアン。足りなければ None)
    if o + 4 <= b.len() as u64 { let o = o as usize; Some(u32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as u64) } else { None }
}
fn le_push(out: &mut Vec<u8>, v: u32) { out.extend_from_slice(&v.to_le_bytes()); }   // 32 ビットをリトルエンディアンで足す

/// substreamsIndexed: (番号, 中身) の並び。形が合わなければ None
pub(crate) fn subs(b: &[u8]) -> Option<Vec<(u32, Vec<u8>)>> {
    if b.len() < 20 || &b[0..8] != b"SsmgV.01" { return None; }
    let sub_count = be32(b, 8)?;
    let block_size = be32(b, 12)?;
    let block_count = be32(b, 16)?;
    if block_size == 0 || sub_count == 0 || sub_count > 4096 { return None; }
    let dir = 20u128 + block_size as u128 * block_count as u128;
    if dir > b.len() as u128 { return None; }
    let blen = b.len() as u64;
    let limit = (blen * 8).max(1 << 20);
    let mut out = Vec::new();
    let mut total: u64 = 0;
    let mut o = dir as u64;
    for s in 0..sub_count {
        let len = be32(b, o + 8);
        let n = be32(b, o + 12);
        let (len, n) = match (len, n) { (Some(l), Some(n)) => (l, n), _ => return None };
        if o + 20 + n * 4 > blen { return None; }
        if len as u128 > n as u128 * block_size as u128 { return None; }
        total += len;
        if total > limit { return None; }
        let mut buf = vec![0u8; len as usize];
        let mut w: u64 = 0;
        let mut k = 0;
        while k < n && w < len {
            let id = be32(b, o + 20 + k * 4)?;
            if id >= block_count { return None; }
            let st = 20 + id * block_size;
            let lo = st.min(blen);
            let hi = (st + block_size).min(st + (len - w)).min(blen);
            let n2 = hi.saturating_sub(lo);
            buf[w as usize..(w + n2) as usize].copy_from_slice(&b[lo as usize..(lo + n2) as usize]);
            w += n2;
            k += 1;
        }
        if w < len { return None; }
        out.push((be32(b, o).map_or(s as u32, |v| v as u32), buf));
        o += 20 + n * 4;
    }
    Some(out)
}

/// pieces: 本文のピース (字の並び、書式の列)。字はビッグエンディアンの 2 バイト
pub(crate) fn pieces(b: &[u8]) -> Option<Vec<(Vec<u16>, Vec<u8>)>> {
    let list = subs(b)?;
    if list.is_empty() { return None; }
    let piece = |d: &[u8], n: u64| {
        let end = (n * 2).min((d.len() & !1) as u64) as usize;
        let units: Vec<u16> = d[..end].as_chunks::<2>().0.iter().map(|c| (c[0] as u16) << 8 | c[1] as u16).collect();
        (units, d[end..].to_vec())
    };
    let head = &list[0].1;
    if head.len() >= 12 && &head[0..8] == b"TextV.01" { return Some(vec![piece(&head[12..], be32(head, 8).unwrap_or(0))]); }
    if head.len() >= 12 && &head[0..8] == b"QLSTV.01" {
        let count = be32(head, 8).unwrap_or(0);
        let limit = (b.len() as u64 * 8).max(1 << 20);
        let mut total: u64 = 0;
        let mut out = Vec::new();
        let mut k = 0u64;
        while k < count {
            let n = be32(head, 12 + k * 8);
            let si = be32(head, 16 + k * 8);
            let (n, si) = match (n, si) { (Some(n), Some(si)) => (n, si), _ => break };
            if si as usize >= list.len() { break; }
            let d = &list[si as usize].1;
            total += (n * 2).min(d.len() as u64);
            if total > limit { return None; }
            out.push(piece(d, n));
            k += 1;
        }
        return Some(out);
    }
    None
}

/// 【jtdx_normalize】normalize: Jtd.parse にそのまま渡せる一続きの DocumentText。形が合わなければ 1 (JS は元のバイト列を使う)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtdx_normalize(data: *const u8, len: usize) -> u32 { unsafe {
    match normalize(bytes(data, len)) { Some(out) => { set_result(out); 0 } None => 1 }
}}
/// 【追加 0.10731】jtdx_normalize の本体 (jtd_read.rs も使う)。形が合わなければ None
pub(crate) fn normalize(b: &[u8]) -> Option<Vec<u8>> {
    let Some(ps) = pieces(b) else { return None; };
    let n: usize = ps.iter().map(|p| p.0.len()).sum();
    let style: &[u8] = if ps.len() == 1 { &ps[0].1 } else { &[] };
    let mut out = Vec::with_capacity(32 + n * 2 + style.len());
    let blocks = ((12 + n * 2 + style.len()) as u64).div_ceil(256) as u32;
    out.extend_from_slice(&[0x53, 0x73, 0x6d, 0x67, 0x56, 0x2e, 0x30, 0x31, 0, 0, 0, 1, 0, 0, 1, 0]);
    out.extend_from_slice(&blocks.to_be_bytes());
    out.extend_from_slice(b"TextV.01");
    out.extend_from_slice(&(n as u32).to_be_bytes());
    for (u, _) in &ps { for &x in u { out.extend_from_slice(&x.to_be_bytes()); } }
    out.extend_from_slice(style);
    Some(out)
}

/// 【変更 0.9861】styleSpans の中身 (jtdx.rs の段落の組み立ても使う)。(範囲の並び (始まり, 長さ, 書式の番号), 書式の表)
pub(crate) fn spans_of(b: &[u8], unit_count: u64, offset: u64) -> (Vec<(u64, u64, u32)>, Vec<Vec<(u32, u32)>>) {
    let mut states: Vec<Vec<(u32, u32)>> = vec![Vec::new()];
    let mut spans: Vec<(u64, u64, u32)> = Vec::new();
    let mut state = 0u32;
    let mut pos: u64 = 0;
    let push = |spans: &mut Vec<(u64, u64, u32)>, pos: &mut u64, state: u32, n: u64| {
        let n = n.min(unit_count.saturating_sub(*pos));
        if *pos >= unit_count || n == 0 { return; }
        if let Some(last) = spans.last_mut()
            && last.2 == state && last.0 + last.1 == offset + *pos { last.1 += n; *pos += n; return; }
        spans.push((offset + *pos, n, state));
        *pos += n;
    };
    let mut i = 0usize;
    'outer: while i < b.len() && pos < unit_count {
        let c = b[i];
        if c == 0x00 {
            let Some(n) = be32(b, i as u64 + 1) else { break; };
            push(&mut spans, &mut pos, state, n);
            i += 5;
        } else if c == 0xfe {
            i += 1;
            let mut next = states[state as usize].clone();
            while i + 1 < b.len() && b[i] != 0xff {
                let id = b[i] as u32;
                let l = b[i + 1] as usize;
                if i + 2 + l > b.len() { break 'outer; }
                let mut v: u32 = 0;
                for k in 0..l { v = (v << 8) | b[i + 2 + k] as u32; }
                if let Some(e) = next.iter_mut().find(|e| e.0 == id) { e.1 = v; } else { next.push((id, v)); }
                i += 2 + l;
            }
            if i >= b.len() || b[i] != 0xff || i + 1 >= b.len() || b[i + 1] != 0x00 { break; }
            i += 2;
            states.push(next);
            state = (states.len() - 1) as u32;
            push(&mut spans, &mut pos, state, 1);
        } else { break; }
    }
    if pos < unit_count { let rest = unit_count - pos; push(&mut spans, &mut pos, state, rest); }
    (spans, states)
}

/// 【変更 0.9861】tokenize の中身 (jtdx.rs の段落の組み立ても使う)。7 つ組の並び (下の jtdx_tokens の説明)
pub(crate) fn tokens_of(u: &[u16]) -> Vec<u32> {
    const REC: u16 = 0x1c; const TEXT_START: u16 = 0x1f; const INLINE_TEXT: u16 = 0x1d; const INLINE_END: u16 = 0x1e;
    let is_control = |w: u16| w < 0x20 || (0x7f..=0x9f).contains(&w);
    let is_text_control = |w: u16| w == 0x09;
    let at = |i: usize| -> u16 { if i < u.len() { u[i] } else { 0 } };   // JS の u[i] || 0 と同じ所にだけ使う
    let mut out: Vec<u32> = Vec::new();
    let mut put = |v: [u32; 7]| out.extend_from_slice(&v);
    let len = u.len();
    let mut i = 0usize;
    while i < len {
        let w = u[i];
        if w == REC && i + 2 < len {
            let cls = u[i + 1];
            let l = u[i + 2] as usize;
            if cls == 0x0001 && l >= 3 && i + l <= len && u[i + l - 1] == INLINE_TEXT {
                let ts = i + l;
                let mut k = ts;
                while k < len && u[k] != INLINE_END && u[k] != REC { k += 1; }
                let a = at(i + 4) as u32;
                let bv = at(i + 5) as u32;
                let start = i;
                if k < len && u[k] == INLINE_END {
                    let flen = at(k + 1) as usize;
                    i = if flen >= 2 && k + flen <= len && u[k + flen - 1] == TEXT_START { k + flen } else { k + 1 };
                } else { i = k; }
                put([1, start as u32, ts as u32, a, bv, k as u32, i as u32]);
                continue;
            }
            if l >= 7 && i + l <= len && u[i + l - 1] == TEXT_START && u[i + l - 2] == cls && u[i + l - 4] as usize == l {
                put([2, i as u32, (i + l) as u32, cls as u32, (i + 3) as u32, (i + l - 4) as u32, 0]);
                i += l;
                continue;
            }
            if cls != 0x0001 && l >= 7 && i + l <= len && u[i + l - 2] == cls && u[i + l - 4] as usize == l {
                if u[i + l - 1] == REC {
                    put([2, i as u32, (i + l - 1) as u32, cls as u32, (i + 3) as u32, (i + l - 4) as u32, 0]);
                    i += l - 1;
                } else { i += l; }
                continue;
            }
        }
        if is_control(w) && !is_text_control(w) {
            if w != TEXT_START { put([3, i as u32, w as u32, 0, 0, 0, 0]); }
            i += 1;
            continue;
        }
        let s = i;
        while i < len && (!is_control(u[i]) || is_text_control(u[i])) { i += 1; }
        put([0, s as u32, i as u32, 0, 0, 0, 0]);
    }
    out
}

// ---- 本文の流れ (または本文の断片) の字句。jtd.ts の parse (と paragraphPrefix・footer・runStart・readInline・charAt) を写した

const MISSING: u32 = 0x1_0000;   // JS の u[i] が undefined (範囲の外) の印。どの u16 の値とも等しくならない

struct Units<'a> { u: &'a [u16] }   // UTF-16 の並びを位置で読む読み手 (範囲の外は MISSING)
impl<'a> Units<'a> {
    fn g(&self, i: i64) -> u32 { if i >= 0 && (i as usize) < self.u.len() { self.u[i as usize] as u32 } else { MISSING } }   // 位置 i の字 (範囲外は MISSING)
    fn equal(&self, i: i64, a: &[u32]) -> bool { i >= 0 && a.iter().enumerate().all(|(k, &v)| self.g(i + k as i64) == v) }   // 位置 i から a と同じ字が並んでいるか
}
fn control(c: u32) -> bool { (c < 32 && c != 9 && c != 10 && c != 13) || (127..=159).contains(&c) }   // 制御文字か (タブ・改行を除く)
fn invalid(c: u32) -> bool { (0xd800..=0xdfff).contains(&c) || c == 0xffff }   // UTF-16 で使えない値か (サロゲートと U+FFFF)
fn rule(c: u32) -> bool { (0xfe00..=0xfe0f).contains(&c) }   // 異体字選択子 (U+FE00〜FE0F) か
fn visible(c: u32) -> bool { ((0x3000..=0x9fff).contains(&c) || (0xff01..=0xff5e).contains(&c) || (32..=126).contains(&c)) && !rule(c) }   // 目に見える字か (罫線の字は除く)
/// charAt: i 番目の字 (サロゲートの組なら 2 単位) を out に足し、単位の数を返す。使えない符号は U+FFFD
fn char_at(u: &Units, i: i64, out: &mut Vec<u16>) -> i64 {
    let c = u.g(i);
    let n = u.g(i + 1);
    if (0xd800..=0xdbff).contains(&c) && (0xdc00..=0xdfff).contains(&n) { out.push(c as u16); out.push(n as u16); return 2; }
    out.push(if invalid(c) || c == MISSING { 0xfffd } else { c as u16 });
    1
}
fn push_str(out: &mut Vec<u16>, s: &str) { out.extend(s.encode_utf16()); }   // 文字列を UTF-16 にして足す
fn circled(n: i64) -> String { if (1..=20).contains(&n) { char::from_u32(0x245f + n as u32).unwrap().to_string() } else { format!("({n})") } }   // 1〜20 の丸数字 (範囲外は (n))

struct Numbering { chapter: i64, section: i64, subsection: i64, list_style: Option<u32>, list_counter: i64, c1: i64, c2: i64 }   // 章・節・項と箇条書きの番号の数え手

fn paragraph_prefix(u: &Units, i: i64, st: &mut Numbering, scan: i64) -> String {   // 位置 i が段落の記録の終わりなら、その先頭に付く番号や記号の文字を返す (無ければ空)
    if i < 3 || u.g(i - 2) != 0 || u.g(i - 1) != 16 { return String::new(); }
    let total = u.g(i - 3) as i64;
    let start = i + 1 - total;
    if total < 4 || start < 0 || !u.equal(start, &[28, 16, total as u32]) { return String::new(); }
    let end = (i + 1).min(start + scan);
    let mut style: Option<u32> = None;
    let mut level: Option<u32> = None;
    let mut w = start;
    while w < end - 2 {
        if style.is_none() && u.g(w) == 0xa3 && u.g(w + 1) == 2 { style = Some(u.g(w + 2)); }
        if level.is_none() && u.g(w) == 0x50 && u.g(w + 1) == 2 { level = Some(u.g(w + 2)); }
        w += 1;
    }
    let Some(style) = style else { st.list_style = None; st.list_counter = 0; return String::new(); };
    if style == 1 && level.is_some() {
        st.list_style = None; st.list_counter = 0;
        match level { Some(1) => { st.chapter += 1; st.section = 0; st.subsection = 0; return format!("第{}章 ", st.chapter); }
            Some(2) => { st.section += 1; st.subsection = 0; return format!("{}.{} ", st.chapter, st.section); }
            Some(3) => { st.subsection += 1; return format!("{}.{}.{} ", st.chapter, st.section, st.subsection); }
            _ => {} }
    }
    if style == 8 {
        let lv = match level { Some(0) | None => 1, Some(v) => v };
        if lv == 1 { st.c1 += 1; st.c2 = 0; return circled(st.c1) + " "; }
        st.c2 += 1;
        return format!("{}-{} ", circled(st.c1), st.c2);
    }
    if style == 2 || style == 3 || style == 4 {
        let mut restart = false;
        let mut w = start;
        while w < end && !restart { restart = u.equal(w, &[0xa3, 2, style, 0x7fff]); w += 1; }
        st.list_counter = if st.list_style != Some(style) || restart { 1 } else { st.list_counter + 1 };
        st.list_style = Some(style);
        let n = st.list_counter;
        return if style == 2 { format!("({n}) ") } else if style == 3 { if n <= 26 { format!("({}) ", char::from_u32(96 + n as u32).unwrap()) } else { format!("({n}) ") } } else { format!("{n}. ") };
    }
    String::new()
}
fn footer(u: &Units, i: i64) -> bool {   // 位置 i が記録の終わりの区切り (0・16・32・48 の種別) か
    if i < 4 || u.g(i - 2) != 0 || ![0, 16, 32, 48].contains(&u.g(i - 1)) { return false; }
    let n = u.g(i - 3) as i64;
    n >= 4 && n <= i + 1 && u.equal(i + 1 - n, &[28, u.g(i - 1), n as u32])
}
fn run_start(u: &Units, i: i64, has: bool) -> bool {   // 位置 i が文字の並びの始まりか (区切りの直後などは除く)
    if !has || footer(u, i) || u.g(i - 1) == 29 || u.g(i - 1) == 30 || u.g(i - 4) == 30 { return true; }
    let a = (i - 12).max(0);
    if (a..i).any(|k| u.g(k) == 28) { return true; }
    i <= 16 && !(0..i).any(|k| u.g(k) == 28 || u.g(k) == 31)
}
/// readInline: (字, 次の位置, 閉じたか)
fn read_inline(u: &Units, i: i64, max: i64, out: &mut Vec<u16>) -> (i64, bool) {
    let mut j = i + 1;
    while j < max {
        let c = u.g(j);
        if c == 30 { return (j + 1, true); }
        if !control(c) { j += char_at(u, j, out); } else { j += 1; }
    }
    (j, false)
}

/// 【jtd_parse】本文の字句。結果: 字句の数 n、字の数 m、字句ごとに u32 の 4 つ組 (種類, a, b, c)、字 (u16 LE) × m。
/// 種類 0 = 文字 (a = 字の位置, b = 字の数)、1 = インライン (a = selector, b, c = 字)、2 = 読み飛ばし (同じ)、3 = 制御 (a = code)、
/// 4 = セル、5 = 画像の参照 (a = frameRef, b = byteStart)。scan は PARA_HEAD_SCAN
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_parse(data: *const u8, len: usize, scan: u32) -> u32 { unsafe {
    let (toks, text) = parse_tokens(bytes(data, len), scan);
    let mut out = Vec::with_capacity(8 + toks.len() * 16 + text.len() * 2);
    le_push(&mut out, toks.len() as u32);
    le_push(&mut out, text.len() as u32);
    for t in &toks { for v in t { le_push(&mut out, *v); } }
    for x in &text { out.extend_from_slice(&x.to_le_bytes()); }
    set_result(out);
    0
}}
/// 【変更 0.10611】jtd_parse の本体。字句 [種類, a, b, c] の並びと、字句の文字を続けたもの (UTF-16)。
/// 種類 0 文字 (a 文字の始まり・b 長さ)、1 インライン (a selector・b 始まり・c 長さ)、2 読み飛ばし (同じ)、3 制御 (a 符号)、4 セル、5 画像の参照 (a frameRef・b byteStart)。
/// jtd_blocks.rs (段落・枠の文字) も使う
pub(crate) fn parse_tokens(d: &[u8], scan: u32) -> (Vec<[u32; 4]>, Vec<u16>) {
    let all: Vec<u16> = d.as_chunks::<2>().0.iter().map(|c| (c[0] as u16) << 8 | c[1] as u16).collect();
    let header = d.len() >= 32 && &d[0..8] == b"SsmgV.01" && &d[20..28] == b"TextV.01";
    let length = if header { u32::from_be_bytes([d[28], d[29], d[30], d[31]]) as usize } else { all.len() };
    let ulen = if header { (16 + length as u64).min(all.len() as u64) as usize } else { all.len() };
    let u = Units { u: &all[..ulen] };
    let n = ulen as i64;
    let markerless = header && !u.u.iter().skip(16).any(|&c| c == 28 || c == 29 || c == 31);
    let scan = scan as i64;
    let mut toks: Vec<[u32; 4]> = Vec::new();
    let mut text: Vec<u16> = Vec::new();
    let mut run: Vec<u16> = Vec::new();
    let mut reading = header;
    let mut has = false;
    let mut rule_miss: i64 = 0;
    let mut num = Numbering { chapter: 0, section: 0, subsection: 0, list_style: None, list_counter: 0, c1: 0, c2: 0 };
    let flush = |toks: &mut Vec<[u32; 4]>, text: &mut Vec<u16>, run: &mut Vec<u16>| {
        if !run.is_empty() { toks.push([0, text.len() as u32, run.len() as u32, 0]); text.append(run); }
    };
    let mut i: i64 = if header { 16 } else { 0 };
    while i < n {
        let c = u.g(i);
        // 【変更 0.13213】行の中に置く絵の目印 (0107 0010。その前が ffff か 0) も読む。見本の 25 文書・69 個。0.12301 までは読まず、
        // 目印の数が枠の数と合わなくなって、その文書の絵がすべて末尾の一覧に出ていた
        let mark = u.equal(i, &[28, 0, 14, 0, 48, 65535, 0x507, 0x12]) || ((u.equal(i, &[28, 0, 14, 0, 48, 65535]) || u.equal(i, &[28, 0, 14, 0, 48, 0])) && u.equal(i + 6, &[0x107, 0x10]));
        if c == 28 && mark && u.equal(i + 9, &[0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31]) {
            flush(&mut toks, &mut text, &mut run);
            toks.push([5, u.g(i + 8), (i * 2) as u32, 0]);
        }
        if c == 31 {
            if run_start(&u, i, has) {
                flush(&mut toks, &mut text, &mut run);
                if footer(&u, i) && u.g(i - 1) == 0x30 {
                    let mut j = toks.len() as i64 - 1;
                    while j >= 0 && toks[j as usize][0] == 3 && toks[j as usize][1] == 28 { j -= 1; }
                    if j >= 0 && toks[j as usize][0] == 0 {
                        let t = &mut toks[j as usize];
                        if t[2] > 0 && text[(t[1] + t[2] - 1) as usize] == 10 { t[2] -= 1; }
                    }
                    toks.push([4, 0, 0, 0]);
                }
                let p = paragraph_prefix(&u, i, &mut num, scan);
                if !p.is_empty() { push_str(&mut run, &p); }
                reading = true; has = true;
            }
            i += 1;
            continue;
        }
        if c == 29 {
            flush(&mut toks, &mut text, &mut run);
            reading = false;
            let p1 = u.g(i - 1);
            let sel = if u.equal(i - 6, &[28, 1, 7, 0, 0]) && (p1 == 1 || p1 == 3 || p1 == 19) { Some(p1) } else { None };
            let skip = p1 == 28 || u.equal(i - 6, &[28, 1, 7, 0, 1]);
            if sel.is_some() || skip {
                let mut s: Vec<u16> = Vec::new();
                let (j, closed) = read_inline(&u, i, if sel.is_some() { n } else { n.min(i + 258) }, &mut s);
                if let Some(sv) = sel {
                    if !s.is_empty() { toks.push([1, sv, text.len() as u32, s.len() as u32]); text.extend_from_slice(&s); }
                    has = true; i = j; continue;
                }
                if closed && j - i <= 257 { toks.push([2, p1, text.len() as u32, s.len() as u32]); text.extend_from_slice(&s); i = j; continue; }
            }
            toks.push([3, c, 0, 0]);
            i += 1;
            continue;
        }
        if reading {
            if markerless && c == 11 { run.push(10); i += 1; continue; }
            if rule(c) {
                let mut k = (i + 1).max(rule_miss);
                let end = (i + 32768).min(n);
                while k + 2 <= end && !(visible(u.g(k)) && visible(u.g(k + 1))) { k += 1; }
                if k + 2 <= end { i = k; continue; }
                rule_miss = k;
            }
            if control(c) || c == 0xffff {
                flush(&mut toks, &mut text, &mut run);
                toks.push([3, c, 0, 0]);
                reading = c == 14 || c == 12 || c == 16;
            } else { i += char_at(&u, i, &mut run); has = true; continue; }
        }
        i += 1;
    }
    flush(&mut toks, &mut text, &mut run);
    (toks, text)
}

/// 【jtd_fragments】OLE 複合文書でない一太郎文書の本文の断片 (SsmgV.01 + TextV.01) の (始まり, 終わり) の並び (jtd.ts の fragments)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_fragments(data: *const u8, len: usize) -> u32 { unsafe {
    let mut out = Vec::new();
    for (p, end) in fragments(bytes(data, len)) { out.extend_from_slice(&(p as f64).to_le_bytes()); out.extend_from_slice(&(end as f64).to_le_bytes()); }
    set_result(out);
    0
}}
/// 【追加 0.10731】jtd_fragments の本体 (jtd_read.rs も使う)
pub(crate) fn fragments(d: &[u8]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut p = 0usize;
    while p + 32 <= d.len() {
        if d[p] == 0x53 && &d[p..p + 8] == b"SsmgV.01" && &d[p + 20..p + 28] == b"TextV.01" {
            let l = u32::from_be_bytes([d[p + 28], d[p + 29], d[p + 30], d[p + 31]]) as u64;
            let end = (d.len() as u64).min(p as u64 + 32 + l * 2) as usize;
            out.push((p, end));
            p = end;
        } else { p += 1; }
    }
    out
}
