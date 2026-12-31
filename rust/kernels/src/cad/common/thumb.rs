// 【追加 0.9961】DWG・DXF に保存したアプリが入れた縮小画像の取り出しと、一覧に置く RGBA にする所 (作者の依頼「残りの小さな処理を
// Rust/WASM に移す」の 1、2026-12-19)。0.9731 までは TypeScript (src/cad-engine/common/thumb.ts) で読んでいた。読み方 (壊れた・細工した
// 図面での振る舞いも) はそのまま写した:
//   cad_dwg_addr : DWG の先頭 17 バイトから画像の置き場の位置 (R13 = AC1012 以降。先頭 0x0D の 4 バイト)
//   cad_dwg_pick : 置き場の並び (16 バイトの印・数・9 バイトずつ「種類・開始・大きさ」) から使う画像 (PNG を先に、次に BMP)
//   cad_png_ok   : PNG で、頭 (IHDR) の幅・高さが 1〜4096 のものか
//   cad_dxf_tail : DXF の最後の方から THUMBNAILIMAGE の節の中身 (文字の DXF は 16 進、2 進の DXF はそのままのバイト)
//   cad_dib      : DIB (ファイルの頭なし) を上から下の RGBA に (1・4・8・24・32 ビットの無圧縮と 32 ビットの BI_BITFIELDS)
//   cad_for_list : 一覧の白い地に合わせる (地が暗いときは地を白に、白に近い線を黒に。1 色だけなら使わない)
// JS (cad-engine/common/thumb.ts) に残したのは、ファイルから範囲を読む所 (Blob の slice) と PNG を画素にする所 (ブラウザ) だけ。
// 縮小画像の読み方を直すときはこのファイルだけを直せばよい。前の TypeScript は tests/unit/ref/cad-thumb-ts.ts に凍結し、
// tests/unit/wasm-kernels-9961.test.ts が手で組み立てた図面とそれを壊したもので同じ結果かを比べる。
use std::vec::Vec;

const SENTINEL: [u8; 16] = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];
/// 画像 1 つの大きさの上限 (見本の最大は 8 ビットの 852×448 で約 0.4 MB)
const THUMB_MAX_BYTES: usize = 8 << 20;
/// 画像の幅・高さの上限 (DIB と PNG)
const THUMB_MAX_SIDE: i64 = 4096;

fn u32le(b: &[u8], p: usize) -> u32 { u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビット整数 (リトルエンディアン)
fn u32be(b: &[u8], p: usize) -> u32 { u32::from_be_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビット整数 (ビッグエンディアン)

/// DWG の先頭 (17 バイト以上) から、画像の置き場の位置。R13 より前・DWG でなければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dwg_addr(data: *const u8, len: usize) -> f64 { unsafe {
    let h = crate::bytes(data, len);
    if h.len() < 17 { return -1.0; }
    // /^AC10\d\d$/ で、'AC1012' 以上 (文字の比べ)
    if &h[0..4] != b"AC10" || !h[4].is_ascii_digit() || !h[5].is_ascii_digit() || (h[4], h[5]) < (b'1', b'2') { return -1.0; }
    let a = u32le(h, 13);
    if a >= 17 { a as f64 } else { -1.0 }
}}

/// 置き場の並び (dir) から、使う画像。種類 (2 = BMP、6 = PNG) を返し、開始と大きさを f64 の置き場に。無ければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dwg_pick(data: *const u8, len: usize, file_size: f64) -> u32 { unsafe {
    let d = crate::bytes(data, len);
    if d.len() < 21 || SENTINEL.iter().enumerate().any(|(i, &b)| d[i] != b) { return 0; }
    let n = d[20] as usize;
    let mut best: Option<(u8, u32, u32)> = None;
    let mut i = 0;
    while i < n && 21 + 9 * i + 9 <= d.len() {
        let p = 21 + 9 * i;
        let code = d[p];
        let start = u32le(d, p + 1);
        let size = u32le(d, p + 5);
        i += 1;
        if (code != 2 && code != 6) || size < 8 || size as usize > THUMB_MAX_BYTES || start as f64 + size as f64 > file_size { continue; }
        if best.is_none() || (code == 6 && best.unwrap().0 != 6) { best = Some((code, start, size)); }
    }
    match best {
        None => 0,
        Some((code, start, size)) => {
            crate::OUT_F64 = vec![start as f64, size as f64];
            code as u32
        }
    }
}}

fn is_png(b: &[u8]) -> bool {   // PNG の頭 (署名と IHDR) として正しいか
    if b.len() <= 24 || b[0] != 0x89 || b[1] != 0x50 || b[2] != 0x4E || b[3] != 0x47 { return false; }
    if &b[12..16] != b"IHDR" { return false; }
    let w = u32be(b, 16) as i64;
    let h = u32be(b, 20) as i64;
    (1..=THUMB_MAX_SIDE).contains(&w) && (1..=THUMB_MAX_SIDE).contains(&h)
}

/// PNG で、幅・高さが 1〜4096 のものなら 1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_png_ok(data: *const u8, len: usize) -> u32 { unsafe { is_png(crate::bytes(data, len)) as u32 }}

/// JS の String.prototype.trim が外す文字 (TextDecoder('latin1') = windows-1252 で 1 バイトが 1 文字になるもののうち)
fn ws(c: u8) -> bool { matches!(c, 0x09..=0x0D | 0x20 | 0xA0) }
fn trim(mut s: &[u8]) -> &[u8] {   // 前後の空白を外す
    while let [f, r @ ..] = s { if ws(*f) { s = r } else { break } }
    while let [r @ .., l] = s { if ws(*l) { s = r } else { break } }
    s
}
fn hexv(c: u8) -> u8 { match c { b'0'..=b'9' => c - b'0', b'a'..=b'f' => c - b'a' + 10, _ => c - b'A' + 10 } }   // 16 進の 1 文字の値

fn dxf_tail(tail: &[u8], binary: bool) -> Option<Vec<u8>> {   // DXF の末尾から THUMBNAILIMAGE の画像データ (16 進または 2 進) を取り出す
    const KEY: &[u8] = b"THUMBNAILIMAGE";
    if tail.len() < KEY.len() { return None; }
    let mut at: Option<usize> = None;
    let mut i = tail.len() - KEY.len();
    loop {   // 後ろから探す (節は終わりの方にある)
        if &tail[i..i + KEY.len()] == KEY
            && let Some(&after) = tail.get(i + KEY.len())
                && if binary { after == 0 } else { after == 0x0D || after == 0x0A } { at = Some(i + KEY.len()); break; }
        if i == 0 { break; }
        i -= 1;
    }
    let at = at?;
    
    let out: Vec<u8> = if binary {
        let mut o = Vec::new();
        let mut p = at + 1;
        while p + 2 <= tail.len() {
            let code = u16::from_le_bytes([tail[p], tail[p + 1]]);
            p += 2;
            if code == 0 { break; }   // ENDSEC
            if code == 90 { p += 4; continue; }
            if code != 310 || p >= tail.len() { return None; }
            let n = tail[p] as usize;
            p += 1;
            if p + n > tail.len() { return None; }
            o.extend_from_slice(&tail[p..p + n]);
            p += n;
            if o.len() > THUMB_MAX_BYTES { return None; }
        }
        o
    } else {
        // 群コードと値の行が交互に並ぶ (行の区切りは \r?\n)。310 の値 (16 進) をつなぐ。0 (ENDSEC) で終わり
        let rest = &tail[at..];
        let mut lines: Vec<&[u8]> = Vec::new();
        let mut s = 0;
        for (k, &c) in rest.iter().enumerate() {
            if c == b'\n' {
                let e = if k > s && rest[k - 1] == b'\r' { k - 1 } else { k };
                lines.push(&rest[s..e]);
                s = k + 1;
            }
        }
        lines.push(&rest[s..]);
        let mut hex: Vec<u8> = Vec::new();
        let mut i = 1;
        while i + 1 < lines.len() {
            let code = trim(lines[i]);
            let v = trim(lines[i + 1]);
            i += 2;
            if code == b"0" { break; }
            if code == b"310" {
                hex.extend_from_slice(v);
                if hex.len() > 2 * THUMB_MAX_BYTES { return None; }
            }
        }
        if hex.is_empty() || !hex.len().is_multiple_of(2) || hex.iter().any(|c| !c.is_ascii_hexdigit()) { return None; }
        hex.chunks(2).map(|c| hexv(c[0]) << 4 | hexv(c[1])).collect()
    };
    if out.len() < 40 { return None; }
    Some(out)
}

/// DXF の最後の方 (tail) から THUMBNAILIMAGE の節の中身。中身は result に置く。0 = 無い、1 = DIB、2 = PNG
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dxf_tail(data: *const u8, len: usize, binary: u32) -> u32 { unsafe {
    let Some(mut out) = dxf_tail(crate::bytes(data, len), binary != 0) else { return 0 };
    if is_png(&out) { crate::set_result(out); return 2; }
    if out[0] == 0x89 && out[1] == 0x50 { return 0; }   // 大きすぎる・頭の壊れた PNG (DIB として読まない)
    if out[0] == 0x42 && out[1] == 0x4D { out.drain(0..14); }   // BMP の頭 (BM) があれば外す
    crate::set_result(out);
    1
}}

#[derive(Clone, Copy)]
struct Mask { m: u32, s: u32, max: u64 }
fn mask(m: u32) -> Mask {   // 色のビットマスク m から、右へずらす量・最大値を求める
    if m == 0 { return Mask { m: 0, s: 0, max: 0 }; }
    let s = m.trailing_zeros();
    let n = 32 - (m >> s).leading_zeros();
    Mask { m, s, max: (1u64 << n) - 1 }
}
/// Math.round(v * 255 / max) (v・max は整数。割り算は f64 で正しく丸まり、.5 ちょうどにならない限り整数の計算と同じ)
fn ch(v: u32, k: Mask) -> u8 {
    if k.max == 0 { return 0; }
    let x = ((v & k.m) >> k.s) as u64;
    let r = (2 * x * 255 + k.max) / (2 * k.max);
    r.min(255) as u8
}

/// DIB を RGBA に。RGBA は result、幅・高さは f64 の置き場。1 = できた、0 = 読めない、-1 = 前の TypeScript が RangeError で止まった所
/// (BI_BITFIELDS の色の印が中身の外にある)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dib(data: *const u8, len: usize) -> i32 { unsafe {
    let b = crate::bytes(data, len);
    if b.len() < 40 { return 0; }
    let hs = u32le(b, 0) as usize;
    if !(40..=256).contains(&hs) || hs > b.len() { return 0; }
    let w = u32le(b, 4) as i32 as i64;
    let h0 = u32le(b, 8) as i32 as i64;
    let bpp = u16::from_le_bytes([b[14], b[15]]) as u32;
    let comp = u32le(b, 16);
    let h = h0.abs();
    if !(1..=THUMB_MAX_SIDE).contains(&w) || !(1..=THUMB_MAX_SIDE).contains(&h) || (comp != 0 && !(comp == 3 && bpp == 32)) { return 0; }
    if ![1, 4, 8, 24, 32].contains(&bpp) { return 0; }
    let (w, h) = (w as usize, h as usize);
    let used = u32le(b, 32) as u64;
    let n_col: usize = if bpp <= 8 { if used > 0 && used <= 1 << bpp { used as usize } else { 1 << bpp } } else if used <= 256 { used as usize } else { 0 };
    let bf = comp == 3;
    let pal = hs + if bf && hs == 40 { 12 } else { 0 };
    let pix = pal + n_col * 4;
    let stride = ((w * bpp as usize + 31) >> 5) * 4;
    if pix + stride * h > b.len() { return 0; }
    let (mr, mg, mb) = if bf {
        if b.len() < 52 { return -1; }
        (mask(u32le(b, 40)), mask(u32le(b, 44)), mask(u32le(b, 48)))
    } else { (mask(0), mask(0), mask(0)) };
    let bgra = !bf || (mr.m == 0xFF0000 && mg.m == 0xFF00 && mb.m == 0xFF);
    let mut rgba = vec![0u8; w * h * 4];
    for y in 0..h {
        let row = pix + (if h0 > 0 { h - 1 - y } else { y }) * stride;
        for x in 0..w {
            let o = (y * w + x) * 4;
            if bpp <= 8 {
                let bit = x * bpp as usize;
                let v = ((b[row + (bit >> 3)] >> (8 - bpp as usize - (bit & 7))) as u32 & ((1 << bpp) - 1)) as usize;
                let c = pal + v.min(n_col - 1) * 4;
                rgba[o] = b[c + 2]; rgba[o + 1] = b[c + 1]; rgba[o + 2] = b[c];
            } else if bgra {
                let p = row + x * (bpp as usize >> 3);
                rgba[o] = b[p + 2]; rgba[o + 1] = b[p + 1]; rgba[o + 2] = b[p];
            } else {
                let v = u32le(b, row + x * 4);
                rgba[o] = ch(v, mr); rgba[o + 1] = ch(v, mg); rgba[o + 2] = ch(v, mb);
            }
            rgba[o + 3] = 255;
        }
    }
    crate::OUT_F64 = vec![w as f64, h as f64];
    crate::set_result(rgba);
    1
}}

/// 地の色 (いちばん多い色。同じ数なら先に出た色) と、その色だけか。色の数えは開番地の表 (JS の Map と同じ順で選ぶ)
fn background(d: &[u8], n: usize) -> (u32, bool) {
    let mut cap = 4096usize;
    let mut keys: Vec<u32> = vec![u32::MAX; cap];
    let mut slot: Vec<u32> = vec![0; cap];
    let mut colors: Vec<(u32, u32)> = Vec::new();   // 出た順の (色, 数)
    for i in 0..n {
        let c = (d[i * 4] as u32) << 16 | (d[i * 4 + 1] as u32) << 8 | d[i * 4 + 2] as u32;
        let mut h = (c.wrapping_mul(0x9E37_79B1) >> 7) as usize & (cap - 1);
        loop {
            if keys[h] == c { colors[slot[h] as usize].1 += 1; break; }
            if keys[h] == u32::MAX {
                keys[h] = c; slot[h] = colors.len() as u32; colors.push((c, 1));
                if colors.len() * 2 > cap {   // 広げて入れ直す
                    cap *= 2;
                    keys = vec![u32::MAX; cap];
                    slot = vec![0; cap];
                    for (k, &(cc, _)) in colors.iter().enumerate() {
                        let mut g = (cc.wrapping_mul(0x9E37_79B1) >> 7) as usize & (cap - 1);
                        while keys[g] != u32::MAX { g = (g + 1) & (cap - 1); }
                        keys[g] = cc; slot[g] = k as u32;
                    }
                }
                break;
            }
            h = (h + 1) & (cap - 1);
        }
    }
    let mut bg = 0u32;
    let mut most: i64 = -1;
    for &(c, k) in &colors { if k as i64 > most { most = k as i64; bg = c; } }
    (bg, colors.len() <= 1)
}

/// 一覧の白い地に合わせる (RGBA をその場で書き換える)。地が暗いときは地を白に、白に近い線 (色 7 など) を黒・濃い灰色に
/// (色の付いた線はそのまま)。1 = 使う、0 = 1 色だけ (何も描かれていない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_for_list(data: *mut u8, n: usize) -> u32 { unsafe {
    if n == 0 { return 0; }
    let d = std::slice::from_raw_parts_mut(data, n * 4);
    let (bg, only) = background(d, n);
    if only { return 0; }
    let (br, bgg, bb) = ((bg >> 16) as i32, ((bg >> 8) & 255) as i32, (bg & 255) as i32);
    if 0.299 * br as f64 + 0.587 * bgg as f64 + 0.114 * bb as f64 >= 128.0 { return 1; }
    for i in 0..n {
        let o = i * 4;
        let (r, g, b) = (d[o] as i32, d[o + 1] as i32, d[o + 2] as i32);
        if (r - br).abs() + (g - bgg).abs() + (b - bb).abs() <= 24 { d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; continue; }
        let mx = r.max(g).max(b);
        let mn = r.min(g).min(b);
        if mn >= 160 && mx - mn <= 40 { let v = (255 - mx) as u8; d[o] = v; d[o + 1] = v; d[o + 2] = v; }
    }
    1
}}
