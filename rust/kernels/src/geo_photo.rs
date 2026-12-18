// 【追加 0.9311】写真地図の重ね (src/app/formats/geo/geo-overlay.ts) の、画像を地図に置く変換の元を読む所。
//   ・GeoTIFF の先頭のページの座標のタグ (幅・高さ・ModelPixelScale・ModelTiepoint・ModelTransformation・GeoKey の表) を読む (geo_tiff_tags)
//   ・タグから画素 → 座標のアフィン・EPSG 番号・経緯度か・点で数えるか・名前を決める (geo_tiff_info)
//   ・ワールドファイル (6 行) をアフィンにする (geo_world_file)
// 0.9310 までの TypeScript (tests/unit/ref/geo-overlay-ts.ts に凍結) をそのまま写し、壊れたファイルでも値・null・例外を同じにした。
// GeoTIFF はファイル全体を読まない。JS がファイルの切れ端 (位置・長さ・中身) を並べて渡し、足りない切れ端があれば
// その位置と長さを返す (JS が読んで足して呼び直す。読む切れ端と順は前の TypeScript と同じ)。
// 平面直角座標から緯度経度への変換 (plane-coords.ts) は三角関数の値が JS とずれうるので移さない。画像の縮小・描画も移さない
// (TIFF は PDFium か TIFF の部品、ほかはブラウザーの画像の復号と canvas)。
use crate::{bytes, set_result};
use std::vec::Vec;

// ---- JS の Number(文字) (ワールドファイルの数の欄と GeoKey の文字の値) ----

/// JS の空白 (String.prototype.trim・正規表現の \s と同じ集まり)
fn is_js_ws(c: char) -> bool {
    matches!(c as u32, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
/// 0x・0o・0b の数字 (2 の累乗の基数)。JS と同じく最も近い値に丸める (ちょうど中間なら偶数へ)
fn pow2_radix(d: &[u8], bits: u32) -> f64 {
    let mut v: Vec<u8> = Vec::with_capacity(d.len());
    for &c in d {
        let x = match c { b'0'..=b'9' => c - b'0', b'a'..=b'z' => c - b'a' + 10, b'A'..=b'Z' => c - b'A' + 10, _ => 255 };
        if (x as u32) >= (1u32 << bits) { return f64::NAN; }
        v.push(x);
    }
    // 先頭の 0 を飛ばしてビットの列にする
    let mut bitv: Vec<u8> = Vec::new();
    for x in v { for k in (0..bits).rev() { let b = (x >> k) & 1; if !(bitv.is_empty() && b == 0) { bitv.push(b); } } }
    if bitv.is_empty() { return 0.0; }
    let n = bitv.len();
    if n <= 64 {
        let mut u: u64 = 0;
        for b in &bitv { u = (u << 1) | *b as u64; }
        return u as f64;   // 54 ビット以上は最も近い値・偶数への丸め (JS と同じ)
    }
    let mut u: u64 = 0;
    for b in &bitv[..64] { u = (u << 1) | *b as u64; }
    if bitv[64..].iter().any(|&b| b != 0) { u |= 1; }   // 捨てる側に 1 があれば最下位に立てる (丸めの位置より 10 ビット下なので丸めが正しくなる)
    let e = (n - 64) as i32;
    if e > 1100 { return f64::INFINITY; }
    (u as f64) * 2f64.powi(e)
}
/// 空白を含まない文字の Number()。ASCII の外の文字を含めば NaN
fn js_number_token(t: &[u8]) -> f64 {
    if t.is_empty() { return 0.0; }
    if !t.is_ascii() { return f64::NAN; }
    if t.len() >= 2 && t[0] == b'0' {
        let bits = match t[1] { b'x' | b'X' => 4, b'o' | b'O' => 3, b'b' | b'B' => 1, _ => 0 };
        if bits > 0 { return if t.len() == 2 { f64::NAN } else { pow2_radix(&t[2..], bits) }; }
    }
    let n = t.len();
    let mut i = 0;
    let neg = t[0] == b'-';
    if t[0] == b'+' || t[0] == b'-' { i = 1; }
    if &t[i..] == b"Infinity" { return if neg { f64::NEG_INFINITY } else { f64::INFINITY }; }
    let ds = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let mut digits = i > ds;
    if i < n && t[i] == b'.' { i += 1; let f = i; while i < n && t[i].is_ascii_digit() { i += 1; } digits |= i > f; }
    if !digits { return f64::NAN; }
    if i < n && (t[i] == b'e' || t[i] == b'E') {
        let mut j = i + 1;
        if j < n && (t[j] == b'+' || t[j] == b'-') { j += 1; }
        let d = j;
        while j < n && t[j].is_ascii_digit() { j += 1; }
        if j == d { return f64::NAN; }
        i = j;
    }
    if i != n { return f64::NAN; }
    // 形は確かめたので、Rust の正しく丸める読みに渡す (JS と同じ値)
    std::str::from_utf8(t).ok().and_then(|s| s.parse::<f64>().ok()).unwrap_or(f64::NAN)
}
/// Number(文字) (前後の JS の空白を除く。空なら 0)
fn js_number_str(s: &str) -> f64 {
    let t = s.trim_matches(is_js_ws);
    js_number_token(t.as_bytes())
}

// ---- 結果の書き出し ----
fn put_f64(o: &mut Vec<u8>, v: f64) { o.extend_from_slice(&v.to_le_bytes()); }
fn put_u32(o: &mut Vec<u8>, v: u32) { o.extend_from_slice(&v.to_le_bytes()); }

// ---- ワールドファイル ----

/// WorldFile.parse。text は UTF-8。読めれば 0 を返し、結果は a・b・c・d・e・f の f64 × 6。読めなければ 1 (null)
#[no_mangle]
pub unsafe extern "C" fn geo_world_file(p: *const u8, n: usize) -> u32 {
    let s = match std::str::from_utf8(bytes(p, n)) { Ok(s) => s, Err(_) => return 3 };
    // replace(/^\uFEFF/, '').trim().split(/\s+/).slice(0, 6)。trim の後なので、空でなければ欄はどれも空でない
    let s = s.strip_prefix('\u{feff}').unwrap_or(s).trim_matches(is_js_ws);
    let mut v: Vec<f64> = Vec::new();
    if s.is_empty() { v.push(0.0); }   // ''.split(/\s+/) は [''] (1 つなので 6 つに足りない)
    else {
        for tok in s.split(is_js_ws).filter(|x| !x.is_empty()).take(6) {
            // s.replace(/[dD]/, 'e') (最初の 1 つだけ)
            let mut b = tok.as_bytes().to_vec();
            if let Some(k) = b.iter().position(|&c| c == b'd' || c == b'D') { b[k] = b'e'; }
            v.push(js_number_token(&b));
        }
    }
    if v.len() < 6 || !v.iter().all(|x| x.is_finite()) { return 1; }
    let (a0, d0, b0, e0, c0, f0) = (v[0], v[1], v[2], v[3], v[4], v[5]);
    if a0 * e0 - b0 * d0 == 0.0 { return 1; }
    let mut o = Vec::with_capacity(48);
    for x in [a0, b0, c0 - (a0 + b0) / 2.0, d0, e0, f0 - (d0 + e0) / 2.0] { put_f64(&mut o, x); }
    set_result(o);
    0
}

// ---- GeoTIFF のタグ ----

/// タグの値 (数の並びか、0 を除いた Latin-1 の文字)
enum Val { Nums(Vec<f64>), Str(Vec<u8>) }

/// JS の渡したファイルの切れ端 (位置・長さ → 中身)
struct Chunks<'a> { list: Vec<(f64, f64, &'a [u8])>, next: std::cell::Cell<usize> }
enum Get<'a> { Have(&'a [u8]), Need(f64, f64), Bad }
impl<'a> Chunks<'a> {
    fn parse(b: &'a [u8]) -> Option<Chunks<'a>> {
        let mut list = Vec::new();
        let mut i = 0;
        while i < b.len() {
            if b.len() - i < 20 { return None; }
            let off = f64::from_le_bytes(b[i..i + 8].try_into().ok()?);
            let len = f64::from_le_bytes(b[i + 8..i + 16].try_into().ok()?);
            let n = u32::from_le_bytes(b[i + 16..i + 20].try_into().ok()?) as usize;
            i += 20;
            if b.len() - i < n { return None; }
            list.push((off, len, &b[i..i + n]));
            i += n;
        }
        Some(Chunks { list, next: std::cell::Cell::new(0) })
    }
    /// blob.slice(off, off + len) の中身。前の TypeScript は読むたびにファイルから読んだので、切れ端は読む順に 1 つずつ使う
    /// (同じ位置をもう一度読むときも、新しい切れ端を頼む)。まだ読んでいなければ、読んでほしい位置と長さ。順が食い違えば渡し方の誤り
    fn get(&self, off: f64, len: f64) -> Get<'a> {
        let i = self.next.get();
        self.next.set(i + 1);
        match self.list.get(i) {
            Some(&(o, l, d)) if o.to_bits() == off.to_bits() && l.to_bits() == len.to_bits() => Get::Have(d),
            Some(_) => Get::Bad,
            None => Get::Need(off, len),
        }
    }
}
/// 読みの途中の終わり方
enum Stop { Need(f64, f64), Throw, Null, Bad }

fn u16at(d: &[u8], o: usize, le: bool) -> Result<u16, Stop> {
    let x: [u8; 2] = d.get(o..o + 2).ok_or(Stop::Throw)?.try_into().unwrap();
    Ok(if le { u16::from_le_bytes(x) } else { u16::from_be_bytes(x) })
}
fn u32at(d: &[u8], o: usize, le: bool) -> Result<u32, Stop> {
    let x: [u8; 4] = d.get(o..o + 4).ok_or(Stop::Throw)?.try_into().unwrap();
    Ok(if le { u32::from_le_bytes(x) } else { u32::from_be_bytes(x) })
}
fn u64at(d: &[u8], o: usize, le: bool) -> Result<u64, Stop> {
    let x: [u8; 8] = d.get(o..o + 8).ok_or(Stop::Throw)?.try_into().unwrap();
    Ok(if le { u64::from_le_bytes(x) } else { u64::from_be_bytes(x) })
}

/// 型ごとの 1 つの値のバイト数 (知らない型は 0)
fn type_size(t: u16) -> usize {
    match t { 1 | 2 | 6 | 7 => 1, 3 | 8 => 2, 4 | 9 | 11 => 4, 5 | 10 | 12 | 16 | 17 | 18 => 8, _ => 0 }
}
/// GeoTiff.tags と同じ読み (先頭の IFD から、幅・高さと座標のタグだけ)
fn read_tags(ch: &Chunks, size: f64) -> Result<Vec<(u16, Val)>, Stop> {
    let get = |off: f64, len: f64| -> Result<&[u8], Stop> { match ch.get(off, len) { Get::Have(d) => Ok(d), Get::Need(o, l) => Err(Stop::Need(o, l)), Get::Bad => Err(Stop::Bad) } };
    let h = get(0.0, 16.0)?;
    if h.len() < 8 { return Err(Stop::Null); }
    let le = h[0] == 0x49 && h[1] == 0x49;
    if !le && !(h[0] == 0x4d && h[1] == 0x4d) { return Err(Stop::Null); }
    let magic = u16at(h, 2, le)?;
    let big = magic == 43;
    if magic != 42 && !big { return Err(Stop::Null); }
    let ifd_off = if big { u64at(h, 8, le)? as f64 } else { u32at(h, 4, le)? as f64 };
    if !(ifd_off > 0.0 && ifd_off < size) { return Err(Stop::Null); }
    let cnt = get(ifd_off, 8.0)?;
    let n = if big { u64at(cnt, 0, le)? as f64 } else { u16at(cnt, 0, le)? as f64 };
    if !(n > 0.0 && n < 4096.0) { return Err(Stop::Null); }
    let n = n as usize;
    let (ent_size, head) = if big { (20usize, 8.0) } else { (12usize, 2.0) };
    let ents = get(ifd_off + head, (n * ent_size) as f64)?;
    let mut tags: Vec<(u16, Val)> = Vec::new();
    let mut i = 0;
    while i < n && (i + 1) * ent_size <= ents.len() {
        let p = i * ent_size;
        i += 1;
        let tag = u16at(ents, p, le)?;
        if !matches!(tag, 256 | 257 | 33550 | 33922 | 34264 | 34735 | 34736 | 34737) { continue; }
        let ty = u16at(ents, p + 2, le)?;
        let count = if big { u64at(ents, p + 4, le)? as f64 } else { u32at(ents, p + 4, le)? as f64 };
        let sz = type_size(ty);
        if sz == 0 || count <= 0.0 || count > 65536.0 { continue; }
        let count = count as usize;
        let nbytes = sz * count;
        let inline = nbytes <= if big { 8 } else { 4 };
        let dv: &[u8] = if inline {
            let s = p + if big { 12 } else { 8 };
            &ents[s..s + nbytes]
        } else {
            let at = if big { u64at(ents, p + 12, le)? as f64 } else { u32at(ents, p + 8, le)? as f64 };
            get(at, nbytes as f64)?
        };
        if dv.len() < nbytes { continue; }
        let val = if ty == 2 {
            Val::Str(dv[..count].iter().copied().filter(|&c| c != 0).collect())
        } else {
            let mut out = Vec::with_capacity(count);
            for k in 0..count {
                let o = k * sz;
                out.push(match ty {
                    3 => u16at(dv, o, le)? as f64,
                    4 => u32at(dv, o, le)? as f64,
                    8 => u16at(dv, o, le)? as i16 as f64,
                    9 => u32at(dv, o, le)? as i32 as f64,
                    11 => { let b = u32at(dv, o, le)?; f32::from_bits(b) as f64 }
                    12 => f64::from_bits(u64at(dv, o, le)?),
                    16 => u64at(dv, o, le)? as f64,
                    5 => { let a = u32at(dv, o, le)? as f64; let b = u32at(dv, o + 4, le)? as f64; a / if b != 0.0 { b } else { 1.0 } }
                    _ => dv[o] as f64,   // 1・6・7 と、前の TypeScript が 1 バイトだけ読んでいた 10・17・18
                });
            }
            Val::Nums(out)
        };
        // tags[tag] = 値 (同じ番号は後のもので置き換える)
        match tags.iter_mut().find(|(t, _)| *t == tag) { Some(e) => e.1 = val, None => tags.push((tag, val)) }
    }
    Ok(tags)
}
/// タグを JS に返す形: 番号 u16・種類 u8 (0 数・1 文字)・数 u32・値 (f64 か Latin-1 のバイト)
fn write_tags(o: &mut Vec<u8>, tags: &[(u16, Val)]) {
    put_u32(o, tags.len() as u32);
    for (t, v) in tags {
        o.extend_from_slice(&t.to_le_bytes());
        match v {
            Val::Nums(x) => { o.push(0); put_u32(o, x.len() as u32); for &f in x { put_f64(o, f); } }
            Val::Str(s) => { o.push(1); put_u32(o, s.len() as u32); o.extend_from_slice(s); }
        }
    }
}
fn read_tag_list(b: &[u8]) -> Option<Vec<(u16, Val)>> {
    let mut i = 0;
    let rd = |i: &mut usize, n: usize| -> Option<&[u8]> { let s = b.get(*i..*i + n)?; *i += n; Some(s) };
    let cnt = u32::from_le_bytes(rd(&mut i, 4)?.try_into().ok()?) as usize;
    let mut out = Vec::new();
    for _ in 0..cnt {
        let t = u16::from_le_bytes(rd(&mut i, 2)?.try_into().ok()?);
        let k = rd(&mut i, 1)?[0];
        let n = u32::from_le_bytes(rd(&mut i, 4)?.try_into().ok()?) as usize;
        let v = if k == 0 {
            let mut x = Vec::with_capacity(n);
            for _ in 0..n { x.push(f64::from_le_bytes(rd(&mut i, 8)?.try_into().ok()?)); }
            Val::Nums(x)
        } else { Val::Str(rd(&mut i, n)?.to_vec()) };
        match out.iter_mut().find(|(tt, _): &&mut (u16, Val)| *tt == t) { Some(e) => e.1 = v, None => out.push((t, v)) }
    }
    if i != b.len() { return None; }
    Some(out)
}

/// GeoTiff.tags。chunks = 切れ端の並び (位置 f64・長さ f64・バイト数 u32・中身)、size = ファイルの大きさ。
/// 0 = 読めた (結果はタグの並び)、1 = 切れ端が足りない (結果は位置 f64・長さ f64)、2 = null、3 = 前の TypeScript では
/// DataView の範囲の外を読んで例外 (RangeError) になる所、4 = 渡し方の誤り
#[no_mangle]
pub unsafe extern "C" fn geo_tiff_tags(p: *const u8, n: usize, size: f64) -> u32 {
    let ch = match Chunks::parse(bytes(p, n)) { Some(c) => c, None => return 4 };
    match read_tags(&ch, size) {
        Ok(t) => { let mut o = Vec::new(); write_tags(&mut o, &t); set_result(o); 0 }
        Err(Stop::Need(off, len)) => { let mut o = Vec::with_capacity(16); put_f64(&mut o, off); put_f64(&mut o, len); set_result(o); 1 }
        Err(Stop::Null) => 2,
        Err(Stop::Throw) => 3,
        Err(Stop::Bad) => 4,
    }
}

// ---- タグから位置と座標系 (GeoTiff.fromTags) ----

/// GeoKey の値 (前の TypeScript の Map の値: 数・文字・undefined)
#[derive(Clone)]
enum Key { Num(f64), Str(Vec<u8>), Undef }

/// JS の String.prototype.slice(start, end) の位置 (UTF-16 の単位。ここの文字は Latin-1 なのでバイトと同じ)
fn js_slice_pos(x: f64, len: usize) -> usize {
    let l = len as f64;
    let r = if x.is_nan() { 0.0 } else { x.trunc() };   // ToIntegerOrInfinity (-0 は 0)
    let v = if r < 0.0 { (l + r).max(0.0) } else { r.min(l) };
    v as usize
}
/// Latin-1 のバイトを UTF-8 の文字に
fn latin1_utf8(o: &mut Vec<u8>, s: &[u8]) { for &c in s { let mut b = [0u8; 2]; o.extend_from_slice((c as char).encode_utf8(&mut b).as_bytes()); } }

/// GeoTiff.fromTags。入力はタグの並び (geo_tiff_tags の結果と同じ形)。
/// 0 = 決まった (結果: a・b・c・d・e・f・epsg の f64 × 7、経緯度 u8、点で数える u8、名前の UTF-8 のバイト数 u32 と中身)、1 = null、4 = 渡し方の誤り
#[no_mangle]
pub unsafe extern "C" fn geo_tiff_info(p: *const u8, n: usize) -> u32 {
    let tags = match read_tag_list(bytes(p, n)) { Some(t) => t, None => return 4 };
    let find = |t: u16| tags.iter().find(|(x, _)| *x == t).map(|(_, v)| v);
    let num = |t: u16| match find(t) { Some(Val::Nums(v)) => Some(v), _ => None };
    let mut keys: Vec<(f64, Key)> = Vec::new();   // Map (番号の数 → 値)。番号は SameValueZero で比べる
    let set = |keys: &mut Vec<(f64, Key)>, id: f64, v: Key| {
        let same = |a: f64, b: f64| a == b || (a.is_nan() && b.is_nan());
        match keys.iter_mut().find(|(k, _)| same(*k, id)) { Some(e) => e.1 = v, None => keys.push((id, v)) }
    };
    let dir = num(34735);
    let dbl = num(34736);
    let asc: &[u8] = match find(34737) { Some(Val::Str(s)) => s, _ => b"" };
    if let Some(dir) = dir {
        if dir.len() >= 4 {
            let mut i = 0usize;
            while (i as f64) < dir[3] && 4 + i * 4 + 3 < dir.len() {
                let (id, loc, cnt, val) = (dir[4 + i * 4], dir[5 + i * 4], dir[6 + i * 4], dir[7 + i * 4]);
                if loc == 0.0 { set(&mut keys, id, Key::Num(val)); }
                else if loc == 34736.0 && dbl.is_some() {
                    let d = dbl.unwrap();
                    // dbl[val]: 0 以上の整数で範囲の中だけ (-0 は 0)。ほかは undefined
                    let v = if val.is_finite() && val >= 0.0 && val.trunc() == val && (val as usize) < d.len() { Key::Num(d[val as usize]) } else { Key::Undef };
                    set(&mut keys, id, v);
                } else if loc == 34737.0 {
                    let a = js_slice_pos(val, asc.len());
                    let b = js_slice_pos(val + cnt, asc.len());
                    let mut s = if b > a { asc[a..b].to_vec() } else { Vec::new() };
                    if s.last() == Some(&b'|') { s.pop(); }   // replace(/\|$/, '')
                    set(&mut keys, id, Key::Str(s));
                }
                i += 1;
            }
        }
    }
    let get = |id: f64| keys.iter().find(|(k, _)| *k == id).map(|(_, v)| v.clone()).unwrap_or(Key::Undef);
    let is_num = |k: &Key, x: f64| matches!(k, Key::Num(v) if *v == x);
    // Number(値) || 0
    let to_num = |k: Key| -> f64 {
        let v = match k { Key::Num(v) => v, Key::Undef => f64::NAN, Key::Str(s) => { let mut u = Vec::new(); latin1_utf8(&mut u, &s); js_number_str(std::str::from_utf8(&u).unwrap()) } };
        if v.is_nan() || v == 0.0 { 0.0 } else { v }
    };
    let pixel_is_point = is_num(&get(1025.0), 2.0);
    let sh = if pixel_is_point { 0.5 } else { 0.0 };
    let mut aff: Option<[f64; 6]> = None;
    let mt = num(34264);
    let scale = num(33550);
    let tie = num(33922);
    if let Some(mt) = mt.filter(|m| m.len() >= 8) {
        aff = Some([mt[0], mt[1], mt[3] - (mt[0] + mt[1]) * sh, mt[4], mt[5], mt[7] - (mt[4] + mt[5]) * sh]);
    } else if let (Some(sc), Some(ti)) = (scale.filter(|s| s.len() >= 2), tie.filter(|t| t.len() >= 6)) {
        let (i, j, x, y) = (ti[0], ti[1], ti[3], ti[4]);
        aff = Some([sc[0], 0.0, x - (i + sh) * sc[0], 0.0, -sc[1], y + (j + sh) * sc[1]]);
    }
    let a = match aff { Some(a) => a, None => return 1 };
    if !a.iter().all(|x| x.is_finite()) || a[0] * a[4] - a[1] * a[3] == 0.0 { return 1; }
    let model = get(1024.0);
    let pcs = to_num(get(3072.0));
    let gcs = to_num(get(2048.0));
    let geographic = is_num(&model, 2.0) || (pcs == 0.0 && gcs != 0.0);
    // 名前: 1026・3073・2049 の空でない文字を「 ・ 」でつなぐ
    let mut cit: Vec<u8> = Vec::new();
    for id in [1026.0, 3073.0, 2049.0] {
        if let Key::Str(s) = get(id) {
            if s.is_empty() { continue; }
            if !cit.is_empty() { cit.extend_from_slice(" ・ ".as_bytes()); }
            latin1_utf8(&mut cit, &s);
        }
    }
    let mut o = Vec::new();
    for x in a { put_f64(&mut o, x); }
    put_f64(&mut o, if geographic { gcs } else { pcs });
    o.push(geographic as u8);
    o.push(pixel_is_point as u8);
    put_u32(&mut o, cit.len() as u32);
    o.extend_from_slice(&cit);
    set_result(o);
    0
}
