// 【追加 0.10755】Macintosh の PICT (QuickDraw の絵、版 1・版 2) を SVG にする。.ppt の図 (BLIP の PICT) に使う。
// 仕様: Inside Macintosh: Imaging With QuickDraw の付録 A (Picture Opcodes) の命令と長さの表。
// 描くもの: 線・四角・角丸・楕円・円弧・多角形・領域 (枠・塗り・消し・模様)、文字 (Mac Roman)、画素の絵 (BitsRect・PackBitsRect・
// DirectBitsRect と Rgn 付き。1/2/4/8 ビットの色表・16・32 ビット) は PNG にして埋め込む。切り抜き (Clip) は clipPath。
// QuickTime の圧縮した絵 (0x8200) は中の JPEG を取り出せるときだけ描く。読めない命令は長さで読み飛ばす。長さの分からない命令に
// 当たったら、そこまでに描いたものを返す (途中で切れた絵も同じ)。
use std::fmt::Write as _;

const MAX_PIXELS: usize = 16 << 20;
const MAX_OUT: usize = 64 << 20;
const MAX_OPS: usize = 200_000;

struct R<'a> { b: &'a [u8], p: usize }   // PICT のバイト列の読み手
impl<'a> R<'a> {
    fn need(&self, n: usize) -> Option<()> { if self.p.checked_add(n)? <= self.b.len() { Some(()) } else { None } }   // あと n バイトあるか
    fn skip(&mut self, n: usize) -> Option<()> { self.need(n)?; self.p += n; Some(()) }   // n バイト飛ばす
    fn u8(&mut self) -> Option<u8> { self.need(1)?; self.p += 1; Some(self.b[self.p - 1]) }   // 1 バイトの数
    fn i8(&mut self) -> Option<i32> { self.u8().map(|v| v as i8 as i32) }   // 1 バイトの符号つきの数
    fn u16(&mut self) -> Option<u32> { self.need(2)?; self.p += 2; Some(u16::from_be_bytes([self.b[self.p - 2], self.b[self.p - 1]]) as u32) }   // 2 バイトの数
    fn i16(&mut self) -> Option<i32> { self.u16().map(|v| v as u16 as i16 as i32) }   // 2 バイトの符号つきの数
    fn u32(&mut self) -> Option<u32> { self.need(4)?; let v = u32::from_be_bytes(self.b[self.p..self.p + 4].try_into().ok()?); self.p += 4; Some(v) }   // 4 バイトの数
    fn bytes(&mut self, n: usize) -> Option<&'a [u8]> { self.need(n)?; self.p += n; Some(&self.b[self.p - n..self.p]) }   // n バイトを取り出す
    fn pt(&mut self) -> Option<(i32, i32)> { let y = self.i16()?; let x = self.i16()?; Some((x, y)) }   // 点を読む (縦・横の順に入っているのを横・縦に)
    /// 四角 (top, left, bottom, right) → (x, y, w, h)
    fn rect(&mut self) -> Option<[i32; 4]> { let t = self.i16()?; let l = self.i16()?; let b = self.i16()?; let r = self.i16()?; Some([l, t, r - l, b - t]) }
    fn rgb(&mut self) -> Option<u32> { let r = self.u16()? >> 8; let g = self.u16()? >> 8; let b = self.u16()? >> 8; Some((r << 16) | (g << 8) | b) }   // 16 ビットずつの色を 8 ビットずつに
}

fn hex(c: u32) -> String { format!("#{:06x}", c & 0xFF_FFFF) }   // 色を #rrggbb に

/// 古い 8 色 (FgColor・BkColor の値)
fn old_color(v: u32) -> u32 {
    match v { 30 => 0xFFFFFF, 33 => 0, 69 => 0xFFFF00, 137 => 0xFF00FF, 205 => 0xFF0000, 273 => 0x00FFFF, 341 => 0x00FF00, 409 => 0x0000FF, _ => 0 }
}

/// Mac Roman の 0x80〜0xFF
const MAC_ROMAN: [u16; 128] = [
    0xC4, 0xC5, 0xC7, 0xC9, 0xD1, 0xD6, 0xDC, 0xE1, 0xE0, 0xE2, 0xE4, 0xE3, 0xE5, 0xE7, 0xE9, 0xE8,
    0xEA, 0xEB, 0xED, 0xEC, 0xEE, 0xEF, 0xF1, 0xF3, 0xF2, 0xF4, 0xF6, 0xF5, 0xFA, 0xF9, 0xFB, 0xFC,
    0x2020, 0xB0, 0xA2, 0xA3, 0xA7, 0x2022, 0xB6, 0xDF, 0xAE, 0xA9, 0x2122, 0xB4, 0xA8, 0x2260, 0xC6, 0xD8,
    0x221E, 0xB1, 0x2264, 0x2265, 0xA5, 0xB5, 0x2202, 0x2211, 0x220F, 0x3C0, 0x222B, 0xAA, 0xBA, 0x3A9, 0xE6, 0xF8,
    0xBF, 0xA1, 0xAC, 0x221A, 0x192, 0x2248, 0x2206, 0xAB, 0xBB, 0x2026, 0xA0, 0xC0, 0xC3, 0xD5, 0x152, 0x153,
    0x2013, 0x2014, 0x201C, 0x201D, 0x2018, 0x2019, 0xF7, 0x25CA, 0xFF, 0x178, 0x2044, 0x20AC, 0x2039, 0x203A, 0xFB01, 0xFB02,
    0x2021, 0xB7, 0x201A, 0x201E, 0x2030, 0xC2, 0xCA, 0xC1, 0xCB, 0xC8, 0xCD, 0xCE, 0xCF, 0xCC, 0xD3, 0xD4,
    0xF8FF, 0xD2, 0xDA, 0xDB, 0xD9, 0x131, 0x2C6, 0x2DC, 0xAF, 0x2D8, 0x2D9, 0x2DA, 0xB8, 0x2DD, 0x2DB, 0x2C7,
];
fn mac_roman(b: &[u8]) -> String {   // Mac の欧文の文字コードを文字に
    b.iter().map(|&c| if c < 0x80 { c as char } else { char::from_u32(MAC_ROMAN[(c - 0x80) as usize] as u32).unwrap_or('?') }).collect()
}
fn esc(o: &mut String, s: &str) {   // XML の特別な字を置き換えて足す
    for c in s.chars() {
        match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"),
            c if (c as u32) < 0x20 => {}, c => o.push(c) }
    }
}
fn f(v: f64) -> String {   // 数を小数 2 桁までの文字に
    let r = (v * 100.0).round() / 100.0;
    if r == r.trunc() { format!("{}", r as i64) } else { format!("{r}") }
}

// ---- PNG ----------------------------------------------------------------------------------------------------------------
fn chunk(o: &mut Vec<u8>, t: &[u8; 4], d: &[u8]) {   // PNG の塊 (長さ・種類・中身・CRC) を足す
    o.extend_from_slice(&(d.len() as u32).to_be_bytes());
    let s = o.len();
    o.extend_from_slice(t);
    o.extend_from_slice(d);
    let c = zlib_rs::crc32::crc32(0, &o[s..]);
    o.extend_from_slice(&c.to_be_bytes());
}
/// RGBA から PNG (色 6、フィルター 0、縮めない)
pub fn png(w: usize, h: usize, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut raw = Vec::with_capacity(h * (w * 4 + 1));
    for y in 0..h { raw.push(0); raw.extend_from_slice(rgba.get(y * w * 4..(y + 1) * w * 4)?); }
    // 縮めずに入れる (Deflate の格納ブロック)。圧縮の部品を入れると wasm が約 100 KB 増えるため。PICT の画素の絵は少ない
    let mut z = Vec::with_capacity(raw.len() + raw.len() / 65535 * 5 + 16);
    z.extend_from_slice(&[0x78, 0x01]);
    let mut blocks = raw.chunks(65535).peekable();
    if blocks.peek().is_none() { z.extend_from_slice(&[1, 0, 0, 0xFF, 0xFF]); }
    while let Some(b) = blocks.next() {
        z.push(blocks.peek().is_none() as u8);
        let n = b.len() as u16;
        z.extend_from_slice(&n.to_le_bytes());
        z.extend_from_slice(&(!n).to_le_bytes());
        z.extend_from_slice(b);
    }
    z.extend_from_slice(&zlib_rs::adler32::adler32(1, &raw).to_be_bytes());
    let c = &z[..];
    let mut o = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ih = Vec::with_capacity(13);
    ih.extend_from_slice(&(w as u32).to_be_bytes());
    ih.extend_from_slice(&(h as u32).to_be_bytes());
    ih.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut o, b"IHDR", &ih);
    chunk(&mut o, b"IDAT", c);
    chunk(&mut o, b"IEND", &[]);
    Some(o)
}
fn b64(o: &mut String, b: &[u8]) {   // base64 にして足す
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        o.push(T[(n >> 18) as usize & 63] as char);
        o.push(T[(n >> 12) as usize & 63] as char);
        o.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        o.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
}

/// PackBits の展開 (size 1 = バイト、2 = 16 ビットの語ごと)。want バイトになるまで
fn unpack_bits(src: &[u8], want: usize, size: usize) -> Vec<u8> {
    let mut o = Vec::with_capacity(want);
    let mut i = 0;
    while i < src.len() && o.len() < want {
        let n = src[i] as i8 as i32;
        i += 1;
        if n >= 0 {
            let k = (n as usize + 1) * size;
            let e = (i + k).min(src.len());
            o.extend_from_slice(&src[i..e]);
            i = e;
        } else if n != -128 {
            let k = (1 - n) as usize;
            let Some(v) = src.get(i..i + size) else { break };
            for _ in 0..k { o.extend_from_slice(v); }
            i += size;
        }
    }
    o.resize(want, 0);
    o
}

struct Pm { row: usize, bounds: [i32; 4], depth: u32, pack: u32, cmp: u32, pal: Vec<u32>, pixmap: bool }   // 画像の頭 (1 行のバイト数・範囲・深さ・詰め方・色の表・PixMap か)

struct St {   // PICT を描く状態 (色・ペン・位置・書体・模様・切り抜き・書いた SVG)
    fg: u32, bg: u32, pen: (i32, i32), mode: u32, oval: (i32, i32), loc: (i32, i32), tloc: (i32, i32),
    origin: (i32, i32), font: String, size: u32, face: u32,
    pen_pat: Option<[u8; 8]>, fill_pat: Option<[u8; 8]>, bk_pat: Option<[u8; 8]>, fill_col: Option<u32>,
    clip: Option<usize>, last: [[i32; 4]; 4], arc: (i32, i32), poly: Vec<(i32, i32)>, rgn: String,
    defs: String, body: String, ids: usize,
    /// 線の細さの下限 (72 dpi の 1 点。高い解像度で書いた絵の 1 の線が消えないように)
    minw: f64,
}

impl St {
    fn pattern(&mut self, p: [u8; 8]) -> String {   // 8 × 8 の模様を塗りの指定にする (全部同じなら色だけ)
        if p.iter().all(|&v| v == 0xFF) { return hex(self.fg); }
        if p.iter().all(|&v| v == 0) { return hex(self.bg); }
        self.ids += 1;
        let id = self.ids;
        let _ = write!(self.defs, "<pattern id=\"pp{}\" patternUnits=\"userSpaceOnUse\" width=\"8\" height=\"8\"><rect width=\"8\" height=\"8\" fill=\"{}\"/><path fill=\"{}\" d=\"", id, hex(self.bg), hex(self.fg));
        for (y, row) in p.iter().enumerate() {
            for x in 0..8 { if row & (0x80 >> x) != 0 { let _ = write!(self.defs, "M{x} {y}h1v1h-1z"); } }
        }
        self.defs.push_str("\"/></pattern>");
        format!("url(#pp{id})")
    }
    /// 塗り方 (verb 0 枠、1 塗り (ペンの模様)、2 消し (背景の模様)、3 反転、4 塗り (塗りの模様)) の属性
    fn attrs(&mut self, verb: u32, closed: bool) -> String {
        match verb {
            0 => {
                if self.pen.0 <= 0 || self.pen.1 <= 0 { return "fill=\"none\"".into(); }
                let s = match self.pen_pat { Some(p) => self.pattern(p), None => hex(self.fg) };
                let _ = closed;
                format!("fill=\"none\" stroke=\"{}\" stroke-width=\"{}\"", s, f(((self.pen.0 + self.pen.1) as f64 / 2.0).max(self.minw)))
            }
            1 => { let s = match self.pen_pat { Some(p) => self.pattern(p), None => hex(self.fg) }; format!("fill=\"{s}\"") }
            2 => { let s = match self.bk_pat { Some(p) => self.pattern(p), None => hex(self.bg) }; format!("fill=\"{s}\"") }
            3 => "fill=\"#000\" style=\"mix-blend-mode:difference\"".into(),
            _ => { let s = match (self.fill_col, self.fill_pat) { (Some(c), _) => hex(c), (None, Some(p)) => self.pattern(p), _ => hex(self.fg) }; format!("fill=\"{s}\"") }
        }
    }
    fn draw(&mut self, s: &str) {   // 切り抜きと原点を付けて SVG に足す
        let c = self.clip.map_or_default(|i| format!(" clip-path=\"url(#pc{i})\""));
        if self.origin != (0, 0) { let _ = write!(self.body, "<g{} transform=\"translate({} {})\">{}</g>", c, -self.origin.0, -self.origin.1, s); }
        else if c.is_empty() { self.body.push_str(s); }
        else { let _ = write!(self.body, "<g{c}>{s}</g>"); }
    }
}

/// QuickDraw の領域 (大きさ・外の四角・行ごとの反転の点) を四角の並び (SVG) に
fn region(r: &mut R) -> Option<String> {
    let begin = r.p;
    let size = r.u16()? as usize;
    if size < 10 { return None; }
    r.need(size - 2)?;
    let end = begin + size;
    let bb = r.rect()?;
    let mut o = String::new();
    if size == 10 { let _ = write!(o, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>", bb[0], bb[1], bb[2].max(0), bb[3].max(0)); return Some(o); }
    let mut on: Vec<i32> = Vec::new();
    let mut py = bb[1];
    while r.p + 2 <= end {
        let y = r.i16()?;
        if y == 0x7FFF { break; }
        if y > py && on.len() >= 2 {
            let mut e = on.clone();
            e.sort();
            for k in e.chunks(2) { if k.len() == 2 { let _ = write!(o, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>", k[0], py, k[1] - k[0], y - py); } }
        }
        while r.p + 2 <= end {
            let x = r.i16()?;
            if x == 0x7FFF { break; }
            if let Some(i) = on.iter().position(|&v| v == x) { on.remove(i); } else { on.push(x); }
        }
        py = y;
        if o.len() > MAX_OUT { return None; }
    }
    r.p = end;
    Some(o)
}

/// PixMap・BitMap の頭 (direct なら baseAddr 4 バイトから)
fn pixmap(r: &mut R, direct: bool, fg: u32, bg: u32) -> Option<Pm> {
    if direct { r.skip(4)?; }
    let rw = r.u16()?;
    let bounds = r.rect()?;
    let pixmap = rw & 0x8000 != 0;
    let mut pm = Pm { row: (rw & 0x3FFF) as usize, bounds, depth: 1, pack: 0, cmp: 1, pal: vec![bg, fg], pixmap };
    if pixmap || direct {
        r.skip(2)?;              // pmVersion
        pm.pack = r.u16()?;
        r.skip(12)?;             // packSize, hRes, vRes
        r.skip(2)?;              // pixelType
        pm.depth = r.u16()?;
        pm.cmp = r.u16()?;
        r.skip(2)?;              // cmpSize
        r.skip(12)?;             // planeBytes, pmTable, pmReserved
        if !matches!(pm.depth, 1 | 2 | 4 | 8 | 16 | 32) { return None; }
    }
    if pixmap && !direct {
        r.skip(4)?;              // ctSeed
        let flags = r.u16()?;
        let n = r.u16()? as usize + 1;
        if n > 256 { return None; }
        pm.pal = vec![0; 256];
        for i in 0..n {
            let k = r.u16()? as usize;
            let c = r.rgb()?;
            let at = if flags & 0x8000 != 0 { i } else { k & 0xFF };
            pm.pal[at] = c;
        }
    }
    let (w, h) = (pm.bounds[2], pm.bounds[3]);
    if w <= 0 || h <= 0 || pm.row == 0 || (w as usize).saturating_mul(h as usize) > MAX_PIXELS { return None; }
    if pm.row * 8 < w as usize * pm.depth as usize { return None; }
    Some(pm)
}

/// 画素を RGBA に (bg_clear なら背景色の画素を透明に)
fn pixels(r: &mut R, pm: &Pm, packed: bool, bg_clear: Option<u32>) -> Option<Vec<u8>> {
    let (w, h) = (pm.bounds[2] as usize, pm.bounds[3] as usize);
    let mut pack = pm.pack;
    if pm.depth < 16 || pack == 0 { pack = if pm.depth == 16 { 3 } else { 4 }; }
    if pm.row < 8 || !packed { pack = 1; }
    if pm.depth == 32 && pack == 3 { pack = 4; }
    let mut rgba = vec![0u8; w * h * 4];
    // pack 2 (詰め物を省いた 3 バイト) は 32 ビットだけ。面の数は使う 4 面まで (壊れた値で 1 行に大きな場所を取らない)
    let expect = match pack { 2 if pm.depth == 32 => pm.row / 4 * 3, 4 if pm.depth == 32 => pm.row / 4 * pm.cmp.clamp(3, 4) as usize, _ => pm.row };
    for y in 0..h {
        // 途中で切れた絵は、そこまでの行を描く (残りは透明)
        let row: Vec<u8> = if pack == 1 || pack == 2 {
            match r.bytes(expect) { Some(v) => v.to_vec(), None => { r.p = r.b.len(); break; } }
        } else {
            let n = if pm.row > 250 { r.u16() } else { r.u8().map(|v| v as u32) };
            let Some(src) = n.and_then(|n| r.bytes(n as usize)) else { r.p = r.b.len(); break };
            unpack_bits(src, expect, if pack == 3 { 2 } else { 1 })
        };
        for x in 0..w {
            let q = (y * w + x) * 4;
            let c = match pm.depth {
                32 => {
                    if pack == 4 {
                        let span = expect / pm.cmp.clamp(3, 4) as usize;
                        let off = if pm.cmp >= 4 { span } else { 0 };
                        (row[off + x] as u32) << 16 | (row[off + span + x] as u32) << 8 | row[off + 2 * span + x] as u32
                    } else if pack == 2 {
                        (row[x * 3] as u32) << 16 | (row[x * 3 + 1] as u32) << 8 | row[x * 3 + 2] as u32
                    } else {
                        (row[x * 4 + 1] as u32) << 16 | (row[x * 4 + 2] as u32) << 8 | row[x * 4 + 3] as u32
                    }
                }
                16 => {
                    let v = (row[x * 2] as u32) << 8 | row[x * 2 + 1] as u32;
                    let s = |b: u32| ((b & 31) * 255 + 15) / 31;
                    s(v >> 10) << 16 | s(v >> 5) << 8 | s(v)
                }
                d => {
                    let bit = x * d as usize;
                    let v = (row[bit >> 3] >> (8 - d as usize - (bit & 7))) as usize & ((1 << d) - 1);
                    if pm.pixmap { pm.pal.get(v).copied().unwrap_or(0) } else if v == 1 { pm.pal[1] } else { pm.pal[0] }
                }
            };
            rgba[q] = (c >> 16) as u8;
            rgba[q + 1] = (c >> 8) as u8;
            rgba[q + 2] = c as u8;
            rgba[q + 3] = if bg_clear == Some(c) { 0 } else { 255 };
        }
    }
    Some(rgba)
}

fn bits_op(r: &mut R, st: &mut St, op: u32) -> Option<()> {   // 画像を置く命令を読んで描く
    let pm = pixmap(r, op == 0x9A || op == 0x9B, st.fg, st.bg)?;
    let src = r.rect()?;
    let dst = r.rect()?;
    let mode = r.u16()?;
    let mask = if op & 1 != 0 { Some(region(r)?) } else { None };
    // 転送の仕方: srcOr (1) の白黒・transparent (36) は背景色を抜く
    let clear = if (mode == 1 && pm.depth == 1 && !pm.pixmap) || mode == 36 { Some(if pm.pixmap { st.bg } else { pm.pal[0] }) } else { None };
    let rgba = pixels(r, &pm, op >= 0x98, clear)?;
    if src[2] <= 0 || src[3] <= 0 || dst[2] <= 0 || dst[3] <= 0 { return Some(()); }
    let png = png(pm.bounds[2] as usize, pm.bounds[3] as usize, &rgba)?;
    let mut s = String::new();
    if let Some(m) = &mask { st.ids += 1; let _ = write!(st.defs, "<clipPath id=\"pk{}\">{}</clipPath>", st.ids, m); let _ = write!(s, "<g clip-path=\"url(#pk{})\">", st.ids); }
    let _ = write!(s, "<svg x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\" preserveAspectRatio=\"none\"><image x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" image-rendering=\"pixelated\" href=\"data:image/png;base64,",
        dst[0], dst[1], dst[2], dst[3], src[0], src[1], src[2], src[3], pm.bounds[0], pm.bounds[1], pm.bounds[2], pm.bounds[3]);
    b64(&mut s, &png);
    s.push_str("\"/></svg>");
    if mask.is_some() { s.push_str("</g>"); }
    st.draw(&s);
    Some(())
}

/// 塗りの画素の模様 (0x12〜0x14)。種類 1 (画素の模様) は色の平均、2 (ディザー) は RGB で塗る
fn pix_pat(r: &mut R, st: &mut St, op: u32) -> Option<()> {
    let ty = r.u16()?;
    let pat: [u8; 8] = r.bytes(8)?.try_into().ok()?;
    let col = match ty {
        1 => {
            let pm = pixmap(r, false, st.fg, st.bg)?;
            let px = pixels(r, &pm, true, None)?;
            let n = (px.len() / 4).max(1) as u64;
            let (mut a, mut b, mut c) = (0u64, 0u64, 0u64);
            for q in px.chunks(4) { a += q[0] as u64; b += q[1] as u64; c += q[2] as u64; }
            Some(((a / n) as u32) << 16 | ((b / n) as u32) << 8 | (c / n) as u32)
        }
        2 => Some(r.rgb()?),
        _ => None,
    };
    match op {
        0x12 => { st.bk_pat = Some(pat); if let Some(c) = col { st.bg = c; st.bk_pat = None; } }
        0x13 => { st.pen_pat = Some(pat); if let Some(c) = col { st.fg = c; st.pen_pat = None; } }
        _ => { st.fill_pat = Some(pat); st.fill_col = col; }
    }
    Some(())
}

fn shape(r: &mut R, st: &mut St, op: u32) -> Option<()> {   // 四角・角丸・楕円・円弧の命令を読んで描く
    let g = ((op >> 4) - 3) as usize;     // 0 四角、1 角丸、2 楕円、3 円弧
    let verb = op & 7;
    let same = op & 8 != 0;
    let b = if same { st.last[g] } else { let b = r.rect()?; st.last[g] = b; b };
    if g == 3 { if same { st.arc = (r.i16()?, r.i16()?); } else { st.arc = (r.i16()?, r.i16()?); } }
    if verb > 4 { return Some(()); }
    let a = st.attrs(verb, true);
    // 枠は QuickDraw ではペンが内側に入るので半分だけ内へ寄せる
    let ins = if verb == 0 { (st.pen.0 as f64 / 2.0, st.pen.1 as f64 / 2.0) } else { (0.0, 0.0) };
    let (x, y, w, h) = (b[0] as f64 + ins.0, b[1] as f64 + ins.1, (b[2] as f64 - 2.0 * ins.0).max(0.0), (b[3] as f64 - 2.0 * ins.1).max(0.0));
    let s = match g {
        0 => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" {}/>", f(x), f(y), f(w), f(h), a),
        1 => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" ry=\"{}\" {}/>", f(x), f(y), f(w), f(h), f(st.oval.0 as f64 / 2.0), f(st.oval.1 as f64 / 2.0), a),
        2 => format!("<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" {}/>", f(x + w / 2.0), f(y + h / 2.0), f(w / 2.0), f(h / 2.0), a),
        _ => {
            let (st0, sw) = st.arc;
            if sw == 0 || w <= 0.0 || h <= 0.0 { return Some(()); }
            let (cx, cy, rx, ry) = (x + w / 2.0, y + h / 2.0, w / 2.0, h / 2.0);
            if sw.abs() >= 360 { format!("<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" {}/>", f(cx), f(cy), f(rx), f(ry), a) } else {
                // QuickDraw の角度は 12 時から時計回り
                let p = |deg: i32| { let t = (deg as f64 - 90.0).to_radians(); (cx + rx * t.cos(), cy + ry * t.sin()) };
                let (p1, p2) = (p(st0), p(st0 + sw));
                let arc = format!("A{} {} 0 {} {} {} {}", f(rx), f(ry), (sw.abs() > 180) as u8, (sw > 0) as u8, f(p2.0), f(p2.1));
                if verb == 0 { format!("<path d=\"M{} {} {}\" {}/>", f(p1.0), f(p1.1), arc, a) }
                else { format!("<path d=\"M{} {}L{} {} {}Z\" {}/>", f(cx), f(cy), f(p1.0), f(p1.1), arc, a) }
            }
        }
    };
    st.draw(&s);
    Some(())
}

fn line(st: &mut St, a: (i32, i32), b: (i32, i32)) {   // 線を引く
    if st.pen.0 <= 0 || st.pen.1 <= 0 { return; }
    // ペンは点の右下に垂れる
    let (dx, dy) = (st.pen.0 as f64 / 2.0, st.pen.1 as f64 / 2.0);
    let col = match st.pen_pat { Some(p) => st.pattern(p), None => hex(st.fg) };
    let s = format!("<path d=\"M{} {}L{} {}\" stroke=\"{}\" stroke-width=\"{}\" stroke-linecap=\"square\" fill=\"none\"/>",
        f(a.0 as f64 + dx), f(a.1 as f64 + dy), f(b.0 as f64 + dx), f(b.1 as f64 + dy), col, f((dx + dy).max(st.minw)));
    st.draw(&s);
}

fn text(st: &mut St, t: &[u8]) {   // 文字を描く
    let s = mac_roman(t);
    let size = if st.size == 0 { 12 } else { st.size };
    let mut o = format!("<text x=\"{}\" y=\"{}\" fill=\"{}\" font-size=\"{}\" font-family=\"", st.tloc.0, st.tloc.1, hex(st.fg), size);
    esc(&mut o, &st.font);
    o.push_str(", sans-serif\" xml:space=\"preserve\"");
    if st.face & 1 != 0 { o.push_str(" font-weight=\"bold\""); }
    if st.face & 2 != 0 { o.push_str(" font-style=\"italic\""); }
    if st.face & 4 != 0 { o.push_str(" text-decoration=\"underline\""); }
    o.push('>');
    esc(&mut o, &s);
    o.push_str("</text>");
    st.draw(&o);
}

fn font_name(id: u32) -> &'static str {   // 書体の番号を名前に
    match id { 0 => "Chicago", 1 | 3 => "Geneva", 2 => "New York", 4 => "Monaco", 20 => "Times", 21 => "Helvetica", 22 => "Courier", 23 => "Symbol", _ => "Helvetica" }
}

/// QuickTime の圧縮した絵 (0x8200) の中の JPEG を取り出す
fn quicktime(st: &mut St, d: &[u8], frame: [i32; 4]) {
    let Some(i) = d.windows(3).position(|w| w == [0xFF, 0xD8, 0xFF]) else { return };
    // 置き場の四角は matrix (36 バイト) の後の matteSize… と複雑なので、絵の枠いっぱいに置く
    let mut s = format!("<image x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" href=\"data:image/jpeg;base64,", frame[0], frame[1], frame[2], frame[3]);
    b64(&mut s, &d[i..]);
    s.push_str("\"/>");
    st.draw(&s);
}

/// PICT (先頭に 512 バイトのファイルの頭があってもよい) を SVG に。絵の頭が読めなければ None
pub fn to_svg(b: &[u8]) -> Option<String> {
    let ver_at = |at: usize| -> Option<bool> {
        let v = b.get(at + 10..at + 14)?;
        if v == [0x00, 0x11, 0x02, 0xFF] { Some(true) } else if v[0] == 0x11 && v[1] == 0x01 { Some(false) } else { None }
    };
    let (start, v2) = match ver_at(0) { Some(v) => (0, v), None => (512, ver_at(512)?) };
    let mut r = R { b, p: start + 2 };
    let frame = r.rect()?;
    if frame[2] <= 0 || frame[3] <= 0 || frame[2] > 100_000 || frame[3] > 100_000 { return None; }
    r.skip(if v2 { 4 } else { 2 })?;
    let mut st = St {
        fg: 0, bg: 0xFFFFFF, pen: (1, 1), mode: 8, oval: (0, 0), loc: (0, 0), tloc: (0, 0), origin: (0, 0), font: "Helvetica".into(), size: 12, face: 0,
        pen_pat: None, fill_pat: None, bk_pat: None, fill_col: None, clip: None, last: [[0; 4]; 4], arc: (0, 0), poly: vec![], rgn: String::new(),
        defs: String::new(), body: String::new(), ids: 0, minw: 1.0,
    };
    let mut ops = 0;
    let mut view = frame;
    let _ = (|| -> Option<()> {
        loop {
            ops += 1;
            if ops > MAX_OPS || st.body.len() + st.defs.len() > MAX_OUT { return None; }
            if v2 && (r.p - start) % 2 == 1 { r.skip(1)?; }
            let op = if v2 { r.u16()? } else { r.u8()? as u32 };
            match op {
                0xFF => return Some(()),
                0x00 | 0x17..=0x19 | 0x1C | 0x1E => {}
                0x01 => { let g = region(&mut r)?; st.ids += 1; let _ = write!(st.defs, "<clipPath id=\"pc{}\">{}</clipPath>", st.ids, g); st.clip = Some(st.ids); }
                0x02 | 0x09 | 0x0A => {
                    let p: [u8; 8] = r.bytes(8)?.try_into().ok()?;
                    match op { 0x02 => st.bk_pat = Some(p), 0x09 => st.pen_pat = Some(p), _ => { st.fill_pat = Some(p); st.fill_col = None; } }
                    if p.iter().all(|&v| v == 0xFF) { match op { 0x09 => st.pen_pat = None, 0x0A => st.fill_pat = None, _ => {} } }
                }
                0x03 => { st.font = font_name(r.u16()?).into(); }
                0x04 => { st.face = r.u8()? as u32; }
                0x05 | 0x15 | 0x16 => { r.skip(2)?; }
                0x06 => { r.skip(4)?; }
                0x07 => { let (x, y) = r.pt()?; st.pen = (x, y); }
                0x08 => { st.mode = r.u16()?; }
                0x0B => { st.oval = r.pt()?; }
                0x0C => { let dh = r.i16()?; let dv = r.i16()?; st.origin.0 += dh; st.origin.1 += dv; }
                0x0D => { st.size = r.u16()?; }
                0x0E => { st.fg = old_color(r.u32()?); }
                0x0F => { st.bg = old_color(r.u32()?); }
                0x10 => { r.skip(8)?; }
                0x11 => { r.skip(1)?; }
                0x12..=0x14 => { pix_pat(&mut r, &mut st, op)?; }
                0x1A => { st.fg = r.rgb()?; st.pen_pat = None; }
                0x1B => { st.bg = r.rgb()?; }
                0x1D | 0x1F => { r.skip(6)?; }
                0x20 => { let a = r.pt()?; let b = r.pt()?; st.loc = b; line(&mut st, a, b); }
                0x21 => { let a = st.loc; let b = r.pt()?; st.loc = b; line(&mut st, a, b); }
                0x22 => { let a = r.pt()?; let dx = r.i8()?; let dy = r.i8()?; let b = (a.0 + dx, a.1 + dy); st.loc = b; line(&mut st, a, b); }
                0x23 => { let a = st.loc; let dx = r.i8()?; let dy = r.i8()?; let b = (a.0 + dx, a.1 + dy); st.loc = b; line(&mut st, a, b); }
                0x28..=0x2B => {
                    if op == 0x28 { st.tloc = r.pt()?; }
                    if op == 0x29 || op == 0x2B { st.tloc.0 += r.u8()? as i32; }
                    if op == 0x2A || op == 0x2B { st.tloc.1 += r.u8()? as i32; }
                    let n = r.u8()? as usize;
                    let t = r.bytes(n)?;
                    text(&mut st, t);
                }
                0x2C => {
                    let n = r.u16()? as usize;
                    let d = r.bytes(n)?;
                    if d.len() >= 3 { let k = (d[2] as usize).min(d.len() - 3); st.font = mac_roman(&d[3..3 + k]); }
                }
                0x24..=0x27 | 0x2D..=0x2F | 0x92..=0x97 | 0x9C..=0x9F | 0xA2..=0xAF => { let n = r.u16()? as usize; r.skip(n)?; }
                0x30..=0x6F => { shape(&mut r, &mut st, op)?; }
                0x70..=0x7F => {
                    if op & 8 == 0 {
                        let begin = r.p;
                        let n = r.u16()? as usize;
                        if n < 10 { return None; }
                        r.rect()?;
                        st.poly.clear();
                        while r.p + 4 <= begin + n { let p = r.pt()?; st.poly.push(p); }
                        r.p = begin + n;
                    }
                    let verb = op & 7;
                    if verb <= 4 && st.poly.len() > 1 {
                        let closed = st.poly.first() == st.poly.last();
                        let a = st.attrs(verb, closed);
                        let (dx, dy) = if verb == 0 { (st.pen.0 as f64 / 2.0, st.pen.1 as f64 / 2.0) } else { (0.0, 0.0) };
                        let mut d = String::new();
                        for (i, p) in st.poly.iter().enumerate() { let _ = write!(d, "{}{} {}", if i == 0 { "M" } else { "L" }, f(p.0 as f64 + dx), f(p.1 as f64 + dy)); }
                        if verb != 0 || closed { d.push('Z'); }
                        let s = format!("<path d=\"{d}\" {a} stroke-linejoin=\"miter\"/>");
                        st.draw(&s);
                    }
                }
                0x80..=0x8F => {
                    if op & 8 == 0 { st.rgn = region(&mut r)?; }
                    let verb = op & 7;
                    if verb <= 4 && verb != 0 { let a = st.attrs(verb, true); let s = format!("<g {}>{}</g>", a, st.rgn); st.draw(&s); }
                }
                0x90 | 0x91 | 0x98 | 0x99 | 0x9A | 0x9B => { bits_op(&mut r, &mut st, op)?; }
                0xA0 => { r.skip(2)?; }
                0xA1 => { r.skip(2)?; let n = r.u16()? as usize; r.skip(n)?; }
                0xB0..=0xCF => {}
                0xD0..=0xFE => { let n = r.u32()? as usize; r.skip(n)?; }
                0x0C00 => {
                    // 版 2 の拡張した頭 (-2): 命令の座標は元の解像度の四角 (srcRect) で書かれる
                    let v = r.u16()?;
                    r.skip(10)?;
                    let sr = r.rect()?;
                    r.skip(4)?;
                    if v == 0xFFFE && sr[2] > 0 && sr[3] > 0 { view = sr; st.minw = (sr[2] as f64 / frame[2] as f64).max(1.0); }
                }
                0x8200 => { let n = r.u32()? as usize; let d = r.bytes(n)?; quicktime(&mut st, d, view); }
                0x0100..=0x7FFF => { r.skip(((op >> 8) * 2) as usize)?; }
                0x8000..=0x80FF => {}
                0x8100..=0xFFFF => { let n = r.u32()? as usize; r.skip(n)?; }
                _ => return None,
            }
        }
    })();
    if st.body.is_empty() { return None; }
    let mut o = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\">", frame[2], frame[3], view[0], view[1], view[2], view[3]);
    if !st.defs.is_empty() { o.push_str("<defs>"); o.push_str(&st.defs); o.push_str("</defs>"); }
    o.push_str(&st.body);
    o.push_str("</svg>");
    Some(o)
}

