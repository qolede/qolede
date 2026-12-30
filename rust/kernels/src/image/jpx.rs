// 【追加 0.10717】JPEG 2000 (src/app/formats/image/jpx.ts・jpx-reduce.ts) の読みと組み立て。0.10716 までの TypeScript は tests/unit/ref/jpx-ts.ts。
//   jpx_parse: 先頭の印・jp2 の箱 (jp2h の colr・pclr、jp2c)・SIZ・主見出しの COD を読む (Jpx.parse)
//   jpx_pdf: 画像 1 枚だけの PDF の、中身の前と後ろのバイト (Jpx.wrapPdf。中身は写さず JS がつなぐ)
//   jpx_rgba: OpenJPEG が復号した成分の並びを RGBA に (jpxToRgba。Uint8ClampedArray と同じ丸め)
// 範囲の外の読みは JS の Uint8Array と同じく undefined (ビット演算では 0) として扱う。
use std::vec::Vec;
use crate::{set_result, OUT_F64};

fn at(b: &[u8], o: f64) -> u32 { if o >= 0.0 && (o as usize) < b.len() && o.fract() == 0.0 { b[o as usize] as u32 } else { 0 } }   // 位置 o の 1 バイト (範囲外・小数は 0)
fn u32be(b: &[u8], o: f64) -> f64 { ((at(b, o) << 24) | (at(b, o + 1.0) << 16) | (at(b, o + 2.0) << 8) | at(b, o + 3.0)) as f64 }   // 位置 o の 32 ビット整数 (ビッグエンディアン)
fn u16be(b: &[u8], o: f64) -> f64 { ((at(b, o) << 8) | at(b, o + 1.0)) as f64 }   // 位置 o の 16 ビット整数 (ビッグエンディアン)
fn sig(b: &[u8], s: &[u8]) -> bool { b.len() >= s.len() && b[..s.len()] == *s }   // b が s で始まるか
const SIG_JP2: [u8; 12] = [0x00, 0x00, 0x00, 0x0C, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
const SIG_J2K: [u8; 4] = [0xFF, 0x4F, 0xFF, 0x51];
fn typ(b: &[u8], o: f64, t: &[u8; 4]) -> bool { (0..4).all(|i| at(b, o + 4.0 + i as f64) == t[i] as u32) }   // 位置 o の箱の種類が t か

fn parse(u: &[u8]) -> Option<[f64; 11]> {   // JPEG 2000 の箱とコードストリームの見出し (SIZ など) を読む (読めなければ None)
    let n = u.len() as f64;
    let j2k = if sig(u, &SIG_JP2) { false } else if sig(u, &SIG_J2K) { true } else { return None };
    let (mut atp, mut palette, mut enumcs) = (-1.0f64, false, 0.0f64);
    if j2k { atp = 0.0; } else {
        let mut p = 0.0f64;
        while p + 8.0 <= n {
            let mut len = u32be(u, p);
            let mut head = 8.0;
            if len == 1.0 { if p + 16.0 > n || u32be(u, p + 8.0) != 0.0 { break; } len = u32be(u, p + 12.0); head = 16.0; }
            else if len == 0.0 { len = n - p; }
            if len < head { break; }
            if typ(u, p, b"jp2c") { atp = p + head; break; }
            if typ(u, p, b"jp2h") {
                let mut q = p + head;
                while q + 8.0 <= n.min(p + len) {
                    let l2 = u32be(u, q);
                    if typ(u, q, b"pclr") { palette = true; }
                    if typ(u, q, b"colr") && enumcs == 0.0 && q + 15.0 <= n && at(u, q + 8.0) == 1 { enumcs = u32be(u, q + 11.0); }
                    if l2 < 8.0 { break; }
                    q += l2;
                }
            }
            p += len;
        }
        let ok = atp >= 0.0 && atp <= n && sig(&u[atp as usize..], &SIG_J2K);
        if !ok {
            atp = -1.0;
            for i in 0..u.len().saturating_sub(3) { if u[i..i + 4] == SIG_J2K { atp = i as f64; break; } }
        }
    }
    if atp < 0.0 || atp + 41.0 > n { return None; }
    let s = atp + 4.0;
    let width = u32be(u, s + 4.0) - u32be(u, s + 12.0);
    let height = u32be(u, s + 8.0) - u32be(u, s + 16.0);
    let comps = u16be(u, s + 36.0);
    let bits = ((at(u, s + 38.0) & 0x7F) + 1) as f64;
    if !(width > 0.0 && height > 0.0 && comps > 0.0) { return None; }
    let (mut signed, mut sub) = (false, false);
    let mut c = 0.0;
    while c < comps && s + 40.0 + 3.0 * c < n {
        if at(u, s + 38.0 + 3.0 * c) & 0x80 != 0 { signed = true; }
        if at(u, s + 39.0 + 3.0 * c) != 1 || at(u, s + 40.0 + 3.0 * c) != 1 { sub = true; }
        c += 1.0;
    }
    let mut levels = 0.0;
    let mut p = atp + 4.0 + u16be(u, atp + 4.0);
    while p + 4.0 <= n {
        if at(u, p) != 0xFF { break; }
        let m = at(u, p + 1.0);
        if m == 0x90 || m == 0x93 || m == 0xD9 { break; }
        let len = u16be(u, p + 2.0);
        if m == 0x52 && p + 9.0 < n { levels = at(u, p + 9.0) as f64; break; }
        if len < 2.0 { break; }
        p += 2.0 + len;
    }
    let b = |x: bool| if x { 1.0 } else { 0.0 };
    Some([b(j2k), width, height, comps, bits, atp, levels, b(signed), b(sub), b(palette), enumcs])
}
/// Jpx.parse。JPEG 2000 なら 1 を返し、OUT_F64 = [j2k か, 幅, 高さ, 成分の数, ビット, コードストリームの位置, 段数, 符号付き, 間引き, 色の表, EnumCS]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpx_parse(p: *const u8, n: usize) -> i32 { unsafe {
    let u: &[u8] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    match parse(u) { Some(v) => { OUT_F64 = v.to_vec(); 1 } None => { OUT_F64 = Vec::new(); 0 } }
}}

/// Jpx.wrapPdf の中身 (長さ len) の前と後ろ。結果に [前][後ろ] を置き、前の長さを返す
#[unsafe(no_mangle)]
pub extern "C" fn jpx_pdf(w: f64, h: f64, len: f64) -> u32 {
    let (ws, hs, ls) = (crate::base::jsutil::js_num_str(w), crate::base::jsutil::js_num_str(h), crate::base::jsutil::js_num_str(len));
    let content = format!("q {ws} 0 0 {hs} 0 0 cm /Im0 Do Q");
    let mut out: Vec<u8> = b"%PDF-1.5\n".to_vec();
    let mut xref: Vec<usize> = Vec::new();
    let objs = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {ws} {hs}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>"),
        format!("<< /Length {} >>\nstream\n{}\nendstream", content.len(), content),
    ];
    for (i, o) in objs.iter().enumerate() {
        xref.push(out.len());
        out.extend(format!("{} 0 obj\n{}\nendobj\n", i + 1, o).bytes());
    }
    xref.push(out.len());
    out.extend(format!("5 0 obj\n<< /Type /XObject /Subtype /Image /Width {ws} /Height {hs} /SMaskInData 1 /Filter /JPXDecode /Length {ls} >>\nstream\n").bytes());
    let head = out.len();
    // 中身の後ろ (位置は中身の長さだけ進める)
    let mut tail: Vec<u8> = b"\nendstream\nendobj\n".to_vec();
    let xref_at = head as f64 + len + tail.len() as f64;
    let mut x = String::from("xref\n0 6\n0000000000 65535 f \n");
    for v in &xref { x += &format!("{v:0>10} 00000 n \n"); }
    tail.extend(x.bytes());
    tail.extend(format!("trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n", crate::base::jsutil::js_num_str(xref_at)).bytes());
    out.extend(tail);
    set_result(out);
    head as u32
}

/// Uint8ClampedArray に入れるときの丸め (ToUint8Clamp)
fn clamp8(x: f64) -> u8 {
    if x.is_nan() || x <= 0.0 { return 0; }
    if x >= 255.0 { return 255; }
    let f = x.floor();
    if f + 0.5 < x { (f + 1.0) as u8 } else if x < f + 0.5 { f as u8 } else if f % 2.0 == 0.0 { f as u8 } else { (f + 1.0) as u8 }
}
/// jpxToRgba。d (len バイト) は成分を並べた画素 (8 ビット以下は 1 バイト、上は 2 バイトのリトルエンディアン)。
/// 結果に RGBA を置き 1 を返す。2 バイトの読みが範囲を超えれば 0 (JS の DataView の RangeError)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpx_rgba(dp: *const u8, len: usize, w: f64, h: f64, comps: f64, bits: f64, signed: u32, enumcs: f64) -> i32 { unsafe {
    let d: &[u8] = if len == 0 { &[] } else { std::slice::from_raw_parts(dp, len) };
    let n = (w * h) as usize;
    let comps = comps as usize;
    let wide = bits > 8.0;
    let signed = signed != 0;
    let max = 2f64.powf(bits) - 1.0;
    let half = if signed { 2f64.powf(bits - 1.0) } else { 0.0 };
    let k = 255.0 / max;
    let bad = std::cell::Cell::new(false);
    let get = |j: usize| -> f64 {
        let v: f64 = if wide {
            if 2 * j + 2 > d.len() { bad.set(true); return f64::NAN; }
            let x = u16::from_le_bytes([d[2 * j], d[2 * j + 1]]);
            if signed { x as i16 as f64 } else { x as f64 }
        } else if j < d.len() { if signed { d[j] as i8 as f64 } else { d[j] as f64 } } else if signed { 0.0 } else { f64::NAN };
        (v + half) * k
    };
    let mut out = vec![0u8; n * 4];
    let mut j = 0usize;
    for i in 0..n {
        let (mut r, mut g, mut b, mut a): (f64, f64, f64, f64);
        a = 255.0;
        if comps <= 2 { r = get(j); g = r; b = r; if comps == 2 { a = get(j + 1); } }
        else {
            r = get(j); g = get(j + 1); b = get(j + 2);
            if comps == 4 {
                if enumcs == 12.0 { let kk = 255.0 - get(j + 3); r = (255.0 - r) * kk / 255.0; g = (255.0 - g) * kk / 255.0; b = (255.0 - b) * kk / 255.0; }
                else { a = get(j + 3); }
            }
            if enumcs == 18.0 {
                let (y, cb, cr) = (r, g - 128.0, b - 128.0);
                r = y + 1.402 * cr; g = y - 0.344136 * cb - 0.714136 * cr; b = y + 1.772 * cb;
            }
        }
        if bad.get() { return 0; }
        if a < 255.0 { let t = a / 255.0; r = r * t + 255.0 * (1.0 - t); g = g * t + 255.0 * (1.0 - t); b = b * t + 255.0 * (1.0 - t); }
        out[4 * i] = clamp8(r); out[4 * i + 1] = clamp8(g); out[4 * i + 2] = clamp8(b); out[4 * i + 3] = 255;
        j += comps;
    }
    set_result(out);
    1
}}
