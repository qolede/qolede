// 【追加 0.12651】LERC (Limited Error Raster Compression) の TIFF (圧縮 34887) の展開。
// Lerc2 の読み方は Esri の Lerc (Apache-2.0。ATTRIBUTION.md) の Lerc2・BitStuffer2・Huffman・fpl を、
// TIFF の中の並べ方 (マスク・複数のバンド) は libtiff の tif_lerc.c を写した。
// 返すのは画素ごとに欄を並べたリトルエンディアンの値。値の無い画素は、浮動小数点なら NaN、整数なら 0

type R<T> = Result<T, &'static str>;
const ERR: &str = "LERC 圧縮のデータが壊れています";

struct Cur<'a> { b: &'a [u8], at: usize }   // LERC のデータを前から読む位置
impl<'a> Cur<'a> {
    fn take(&mut self, n: usize) -> R<&'a [u8]> {   // n バイト読み進める (足りなければ誤り)
        let s = self.b.get(self.at..self.at.checked_add(n).ok_or(ERR)?).ok_or(ERR)?;
        self.at += n;
        Ok(s)
    }
    fn u8(&mut self) -> R<u8> { Ok(self.take(1)?[0]) }   // 1 バイトを読む
    fn uint(&mut self, n: usize) -> R<u32> { Ok(self.take(n)?.iter().rev().fold(0, |v, &b| v << 8 | b as u32)) }   // n バイトのリトルエンディアンの数を読む
    fn i32(&mut self) -> R<i32> { Ok(self.uint(4)? as i32) }   // 32 ビットの符号つきの数を読む
    fn f64(&mut self) -> R<f64> { let mut a = [0u8; 8]; a.copy_from_slice(self.take(8)?); Ok(f64::from_le_bytes(a)) }   // 8 バイトの浮動小数を読む
}

// データの型 (0 char, 1 byte, 2 short, 3 ushort, 4 int, 5 uint, 6 float, 7 double)
const SIZE: [usize; 8] = [1, 1, 2, 2, 4, 4, 4, 8];
fn get(b: &[u8], dt: usize) -> f64 {   // 型 dt の値 1 つを読む
    let mut a = [0u8; 8];
    a[..SIZE[dt]].copy_from_slice(&b[..SIZE[dt]]);
    let q = [a[0], a[1], a[2], a[3]];
    match dt {
        0 => a[0] as i8 as f64,
        1 => a[0] as f64,
        2 => i16::from_le_bytes([a[0], a[1]]) as f64,
        3 => u16::from_le_bytes([a[0], a[1]]) as f64,
        4 => i32::from_le_bytes(q) as f64,
        5 => u32::from_le_bytes(q) as f64,
        6 => f32::from_le_bytes(q) as f64,
        _ => f64::from_le_bytes(a),
    }
}
fn put(b: &mut [u8], dt: usize, v: f64) {   // 値 v を型 dt のリトルエンディアンで b の頭に書く
    match dt {
        0 => b[0] = v as i8 as u8,
        1 => b[0] = v as u8,
        2 => b[..2].copy_from_slice(&(v as i16).to_le_bytes()),
        3 => b[..2].copy_from_slice(&(v as u16).to_le_bytes()),
        4 => b[..4].copy_from_slice(&(v as i32).to_le_bytes()),
        5 => b[..4].copy_from_slice(&(v as u32).to_le_bytes()),
        6 => b[..4].copy_from_slice(&(v as f32).to_le_bytes()),
        _ => b[..8].copy_from_slice(&v.to_le_bytes()),
    }
}

/// BitStuffer2 の n 個の numbits ビットの数。版 3 からは下のビットから、前の版は 32 ビットの語の上から詰める
fn unstuff(c: &mut Cur, n: usize, bits: u32, ver: i32) -> R<Vec<u32>> {
    if bits == 0 || bits >= 32 { return Err(ERR); }
    let used = (n as u64 * bits as u64).div_ceil(8) as usize;
    let s = c.take(used)?;
    let mut out = Vec::with_capacity(n);
    let mask = (1u64 << bits) - 1;
    if ver >= 3 {
        let (mut acc, mut have, mut it) = (0u64, 0u32, s.iter());
        for _ in 0..n {
            while have < bits { acc |= (*it.next().unwrap_or(&0) as u64) << have; have += 8; }
            out.push((acc & mask) as u32);
            acc >>= bits; have -= bits;
        }
    } else {
        let mut words: Vec<u32> = s.chunks(4).map(|w| { let mut a = [0u8; 4]; a[..w.len()].copy_from_slice(w); u32::from_le_bytes(a) }).collect();
        if !used.is_multiple_of(4) && let Some(l) = words.last_mut() { *l <<= 8 * (4 - used % 4) as u32; }
        for i in 0..n {
            let at = i as u64 * bits as u64;
            let (w, sh) = ((at / 32) as usize, (at % 32) as u32);
            let pair = (*words.get(w).unwrap_or(&0) as u64) << 32 | *words.get(w + 1).unwrap_or(&0) as u64;
            out.push(((pair >> (64 - sh - bits)) & mask) as u32);
        }
    }
    Ok(out)
}

/// BitStuffer2::Decode。max 個までの数の並び (表を引く形もある)
fn stuffed(c: &mut Cur, max: usize, ver: i32) -> R<Vec<u32>> {
    let h = c.u8()?;
    let nb = match h >> 6 { 0 => 4, k => 3 - k as usize };
    let lut = h & 32 != 0;
    let bits = (h & 31) as u32;
    if nb == 0 { return Err(ERR); }
    let n = c.uint(nb)? as usize;
    if n > max { return Err(ERR); }
    if !lut {
        return if bits == 0 { Ok(vec![0; n]) } else { unstuff(c, n, bits, ver) };
    }
    let nlut = (c.u8()? as usize).checked_sub(1).ok_or(ERR)?;
    let mut table = vec![0u32];
    table.extend(unstuff(c, nlut, bits, ver)?);
    let ib = usize::BITS - nlut.leading_zeros();
    let idx = unstuff(c, n, ib, ver)?;
    idx.into_iter().map(|i| table.get(i as usize).copied().ok_or(ERR)).collect()
}

/// ハフマン符号。ビットは 32 ビットの語 (リトルエンディアン) の上の桁から
struct Huff { lut: Vec<(u8, u16)>, tree: Vec<[i32; 3]>, lut_bits: u32 }
const LUT_MAX: u32 = 12;
fn bit32(s: &[u8], at: u64) -> u32 {   // ビット位置 at の 1 ビットを読む (外は 0)
    let w = (at / 32) as usize * 4;
    let Some(q) = s.get(w..w + 4) else { return 0 };
    (u32::from_le_bytes([q[0], q[1], q[2], q[3]]) >> (31 - (at % 32))) & 1
}
impl Huff {
    fn read(c: &mut Cur, ver: i32) -> R<Huff> {   // ハフマン符号の表を読み、短い符号は引き表、長い符号は木にする
        let (hv, size, i0, i1) = (c.i32()?, c.i32()?, c.i32()?, c.i32()?);
        if hv < 2 || i0 < 0 || i0 >= i1 || !(0..=1 << 15).contains(&size) || i1 - i0 > size || i0 >= size { return Err(ERR); }
        let n = (i1 - i0) as usize;
        let lens = stuffed(c, n, ver)?;
        if lens.len() != n { return Err(ERR); }
        let s = &c.b[c.at..];
        let mut codes = Vec::new();
        let (mut at, mut maxlen) = (0u64, 0u32);
        for (j, &len) in lens.iter().enumerate() {
            let len = len & 0xffff;
            if len == 0 { continue; }
            if len > 32 { return Err(ERR); }
            let mut code = 0u64;
            for _ in 0..len { code = code << 1 | bit32(s, at) as u64; at += 1; }
            let k = i0 as usize + j;
            let k = if k < size as usize { k } else { k - size as usize };
            codes.push((k as u16, len, code as u32));
            maxlen = maxlen.max(len);
        }
        c.take(at.div_ceil(32) as usize * 4)?;
        let lut_bits = maxlen.min(LUT_MAX);
        let mut lut = vec![(0u8, 0u16); 1 << lut_bits];
        let mut tree = vec![[0i32, 0, -1]];
        for &(k, len, code) in &codes {
            if len <= lut_bits {
                let from = (code as usize) << (lut_bits - len);
                for e in lut.iter_mut().skip(from).take(1 << (lut_bits - len)) { *e = (len as u8, k); }
            } else {
                let mut node = 0usize;
                for i in (0..len).rev() {
                    let b = (code >> i & 1) as usize;
                    if tree[node][b] == 0 { tree.push([0, 0, -1]); tree[node][b] = tree.len() as i32 - 1; }
                    node = tree[node][b] as usize;
                }
                tree[node][2] = k as i32;
            }
        }
        Ok(Huff { lut, tree, lut_bits })
    }
    /// at のビット位置から 1 つの値を読む
    fn one(&self, s: &[u8], at: &mut u64) -> R<u32> {
        if *at / 8 >= s.len() as u64 { return Err(ERR); }
        let mut key = 0usize;
        for i in 0..self.lut_bits { key = key << 1 | bit32(s, *at + i as u64) as usize; }
        let (len, v) = self.lut[key];
        if len > 0 { *at += len as u64; return Ok(v as u32); }
        let mut node = 0usize;
        for _ in 0..32 {
            let next = self.tree[node][bit32(s, *at) as usize];
            *at += 1;
            if next == 0 { break; }
            node = next as usize;
            if self.tree[node][2] >= 0 { return Ok(self.tree[node][2] as u32); }
        }
        Err(ERR)
    }
}

fn fletcher32(b: &[u8]) -> u32 {   // Lerc2 の中身を確かめる値 (Fletcher-32)
    let (mut s1, mut s2) = (0xffffu32, 0xffffu32);
    let even = b.len() & !1;
    for block in b[..even].chunks(718) {
        for w in block.as_chunks::<2>().0 { s1 += (w[0] as u32) << 8; s1 += w[1] as u32; s2 += s1; }
        s1 = (s1 & 0xffff) + (s1 >> 16);
        s2 = (s2 & 0xffff) + (s2 >> 16);
    }
    if b.len() & 1 != 0 { s1 += (b[even] as u32) << 8; s2 += s1; }
    s1 = (s1 & 0xffff) + (s1 >> 16);
    s2 = (s2 & 0xffff) + (s2 >> 16);
    s2 << 16 | s1
}

struct Blob { dt: usize, depth: usize, data: Vec<u8>, mask: Vec<bool> }

/// Lerc2 の 1 つの塊を読む。mask は前の塊のマスク (続くバンドがマスクを省くとき使う)
fn blob(c: &mut Cur, width: usize, height: usize, max_depth: usize, prev: Option<&[bool]>) -> R<Blob> {
    let start = c.at;
    if c.take(6)? != b"Lerc2 " { return Err(ERR); }
    let ver = c.i32()?;
    if !(2..=6).contains(&ver) { return Err("この版の LERC には対応していません"); }
    let sum = if ver >= 3 { c.uint(4)? } else { 0 };
    let sum_from = c.at;
    let (rows, cols) = (c.i32()?, c.i32()?);
    let depth = if ver >= 4 { c.i32()? } else { 1 };
    let valid = c.i32()?;
    let mb = c.i32()?;
    let blob_size = c.i32()?;
    let dt = c.i32()?;
    let _more = if ver >= 6 { c.i32()? } else { 0 };
    if ver >= 6 { c.take(4)?; }
    let max_z = c.f64()?;
    let z_min = c.f64()?;
    let z_max = c.f64()?;
    if ver >= 6 { c.take(16)?; }
    let n = width * height;
    if rows as usize != height || cols as usize != width || depth < 1 || depth as usize > max_depth || valid < 0 || valid as usize > n
        || !(1..=32).contains(&mb) || !(0..=7).contains(&dt) || blob_size <= 0 || (blob_size as usize) < c.at - start { return Err(ERR); }
    let (depth, valid, mb, dt) = (depth as usize, valid as usize, mb as usize, dt as usize);
    let end = start + blob_size as usize;
    if end > c.b.len() { return Err(ERR); }
    if ver >= 3 && fletcher32(&c.b[sum_from..end]) != sum { return Err(ERR); }
    // この塊の外は読まない
    let mut c2 = Cur { b: &c.b[..end], at: c.at };
    c.at = end;
    let c = &mut c2;

    // --- マスク (1 ビット/画素を連長圧縮) ---
    let nmask = c.i32()?;
    if nmask < 0 || ((valid == 0 || valid == n) && nmask != 0) { return Err(ERR); }
    let mask: Vec<bool> = if valid == 0 { vec![false; n] } else if valid == n { vec![true; n] } else if nmask > 0 {
        let mut m = Cur { b: c.take(nmask as usize)?, at: 0 };
        let need = n.div_ceil(8);
        let mut bits = Vec::with_capacity(need);
        loop {
            let k = m.uint(2)? as u16 as i16;
            if k == -32768 { break; }
            let len = k.unsigned_abs() as usize;
            if bits.len() + len > need { return Err(ERR); }
            if k > 0 { bits.extend_from_slice(m.take(len)?); } else { let v = m.u8()?; bits.resize(bits.len() + len, v); }
        }
        bits.resize(need, 0);
        (0..n).map(|i| bits[i >> 3] & (128 >> (i & 7)) != 0).collect()
    } else { prev.ok_or(ERR)?.to_vec() };

    let size = SIZE[dt];
    let px = depth * size;
    let mut data = vec![0u8; n * px];
    let done = |data: Vec<u8>, mask: Vec<bool>| Ok(Blob { dt, depth, data, mask });
    if valid == 0 { return done(data, mask); }
    let fill = |data: &mut [u8], vals: &[f64]| {
        for (i, p) in data.chunks_exact_mut(px).enumerate() {
            if mask[i] { for (d, o) in p.chunks_exact_mut(size).enumerate() { put(o, dt, vals[d]); } }
        }
    };
    if z_min == z_max { fill(&mut data, &vec![z_min; depth]); return done(data, mask); }
    let mut maxes = vec![z_max; depth];
    if ver >= 4 {
        let lo: Vec<f64> = c.take(px)?.chunks_exact(size).map(|b| get(b, dt)).collect();
        let hi: Vec<f64> = c.take(px)?.chunks_exact(size).map(|b| get(b, dt)).collect();
        if lo == hi { fill(&mut data, &lo); return done(data, mask); }
        if depth > 1 { maxes = hi; }
    }

    // --- 値 ---
    if c.u8()? != 0 {
        // 有効な画素の値をそのまま並べたもの
        for (i, p) in data.chunks_exact_mut(px).enumerate() {
            if mask[i] { p.copy_from_slice(c.take(px)?); }
        }
        return done(data, mask);
    }
    let huff_int = dt <= 1 && max_z == 0.5;
    let huff_flt = ver >= 6 && dt >= 6 && max_z == 0.0;
    if huff_int || huff_flt {
        let mode = c.u8()?;
        if mode > 3 || (mode > 2 && ver < 6) || (mode > 1 && ver < 4) { return Err(ERR); }
        if mode != 0 {
            if huff_int && (mode == 1 || (ver >= 4 && mode == 2)) {
                huffman_image(c, ver, &mut data, &mask, width, depth, dt, mode == 1)?;
                return done(data, mask);
            }
            if huff_flt && mode == 3 {
                float_lossless(c, &mut data, width, height, depth, dt == 7)?;
                return done(data, mask);
            }
            return Err(ERR);
        }
    }
    // --- 小さなタイルごと ---
    let mut i0 = 0;
    while i0 < height {
        let i1 = height.min(i0 + mb);
        let mut j0 = 0;
        while j0 < width {
            let j1 = width.min(j0 + mb);
            for d in 0..depth {
                let flag = c.u8()?;
                let diff = ver >= 5 && flag & 4 != 0;
                let pattern = if ver >= 5 { 14 } else { 15 };
                if (flag >> 2) as usize & pattern != (j0 >> 3) & pattern || (diff && d == 0) { return Err(ERR); }
                let code = flag >> 6;
                let kind = flag & 3;
                // タイルの中の有効な画素の、この欄の位置
                let at = || (i0..i1).flat_map(move |i| (j0..j1).map(move |j| i * width + j));
                let off = |k: usize| k * px + d * size;
                if kind == 2 {
                    for k in at() { if mask[k] { let v = if diff { get(&data[off(k) - size..], dt) } else { 0.0 }; put(&mut data[off(k)..], dt, v); } }
                } else if kind == 0 {
                    if diff { return Err(ERR); }
                    for k in at() { if mask[k] { let s = c.take(size)?; data[off(k)..off(k) + size].copy_from_slice(s); } }
                } else {
                    let used = used_type(if diff && dt < 6 { 4 } else { dt }, code as i32)?;
                    let offset = get(c.take(SIZE[used])?, used);
                    let z_top = maxes[d];
                    if kind == 3 {
                        for k in at() { if mask[k] {
                            let v = if diff { (offset + get(&data[off(k) - size..], dt)).min(z_top) } else { offset };
                            put(&mut data[off(k)..], dt, v);
                        } }
                    } else {
                        let max = (i1 - i0) * (j1 - j0);
                        let q = stuffed(c, max, ver)?;
                        let scale = 2.0 * max_z;
                        let mut it = q.iter();
                        for k in at() { if mask[k] {
                            let mut z = offset + *it.next().ok_or(ERR)? as f64 * scale;
                            if diff { z += get(&data[off(k) - size..], dt); }
                            put(&mut data[off(k)..], dt, z.min(z_top));
                        } }
                    }
                }
            }
            j0 += mb;
        }
        i0 += mb;
    }
    done(data, mask)
}

/// タイルの最初の値の型 (小さい型に詰めてある)
fn used_type(dt: usize, tc: i32) -> R<usize> {
    let t = dt as i32;
    let u = match dt { 2 | 4 => t - tc, 3 | 5 => t - 2 * tc, 6 => match tc { 0 => t, 1 => 2, _ => 1 }, 7 => if tc == 0 { t } else { t - 2 * tc + 1 }, _ => t };
    if (0..8).contains(&u) { Ok(u as usize) } else { Err(ERR) }
}

/// 8 ビットの画像全体のハフマン符号。delta は左 (無ければ上) との差
fn huffman_image(c: &mut Cur, ver: i32, data: &mut [u8], mask: &[bool], width: usize, depth: usize, dt: usize, delta: bool) -> R<()> {
    let h = Huff::read(c, ver)?;
    let s = &c.b[c.at..];
    let mut at = 0u64;
    let bias = if dt == 0 { 128u8 } else { 0 };
    let n = mask.len();
    if delta {
        for d in 0..depth {
            let mut prev = 0u8;
            for k in 0..n {
                if !mask[k] { continue; }
                let v = (h.one(s, &mut at)? as u8).wrapping_sub(bias);
                let (x, y) = (k % width, k / width);
                let base = if x > 0 && mask[k - 1] { prev } else if y > 0 && mask[k - width] { data[(k - width) * depth + d] } else { prev };
                let v = v.wrapping_add(base);
                data[k * depth + d] = v;
                prev = v;
            }
        }
    } else {
        for k in 0..n {
            if mask[k] { for d in 0..depth { data[k * depth + d] = (h.one(s, &mut at)? as u8).wrapping_sub(bias); } }
        }
    }
    Ok(())
}

/// fpl (浮動小数点の可逆圧縮) のバイトの並び 1 本
fn fpl_bytes(src: &[u8], size: usize) -> R<Vec<u8>> {
    let mut c = Cur { b: src, at: 0 };
    match c.u8()? {
        1 => {
            let v = c.u8()?;
            if c.uint(4)? as usize != size { return Err(ERR); }
            Ok(vec![v; size])
        }
        2 => Ok(c.take(size)?.to_vec()),
        3 => {
            let mut out = Vec::with_capacity(size);
            while c.at < src.len() {
                let b = c.u8()? as usize;
                if b <= 127 { out.extend_from_slice(c.take(b + 1)?); } else { let v = c.u8()?; out.resize(out.len() + b - 126, v); }
                if out.len() > size { return Err(ERR); }
            }
            if out.len() == size { Ok(out) } else { Err(ERR) }
        }
        0 => {
            let h = Huff::read(&mut c, 5)?;
            let s = &src[c.at..];
            let mut at = 0u64;
            (0..size).map(|_| h.one(s, &mut at).map(|v| v as u8)).collect()
        }
        _ => Err(ERR),
    }
}

/// 浮動小数点の可逆圧縮: バイトの位ごとに分けて差分とハフマン符号にしたものを戻す
fn float_lossless(c: &mut Cur, data: &mut [u8], width: usize, height: usize, depth: usize, double: bool) -> R<()> {
    // 欄が 2 つ以上なら、欄の方向を行の中の並びとして扱う
    let (w, h) = if depth == 1 { (width, height) } else { (depth, width * height) };
    let n = w * h;
    let unit = if double { 8 } else { 4 };
    let pred = c.u8()?;
    if pred > 2 { return Err(ERR); }
    let mut seen = [false; 8];
    for _ in 0..unit {
        let idx = c.u8()? as usize;
        let level = c.u8()? as usize;
        if idx >= unit || seen[idx] || level > 5 { return Err(ERR); }
        seen[idx] = true;
        let len = c.uint(4)? as usize;
        let mut plane = fpl_bytes(c.take(len)?, n)?;
        for l in (1..=level).rev() { for i in l..n { plane[i] = plane[i].wrapping_add(plane[i - 1]); } }
        for (i, &b) in plane.iter().enumerate() { data[i * unit + idx] = b; }
    }
    // 値の単位の差分を戻す。仮数と指数は別々に足す
    let mut v: Vec<u64> = data.chunks_exact(unit).map(|b| { let mut a = [0u8; 8]; a[..unit].copy_from_slice(b); u64::from_le_bytes(a) }).collect();
    let mant = if double { 52 } else { 23 };
    let total = unit as u32 * 8;
    let add = |a: u64, b: u64| -> u64 {
        let m = (1u64 << mant) - 1;
        let hi = (a >> mant).wrapping_add(b >> mant) & ((1u64 << (total - mant)) - 1);
        a.wrapping_add(b) & m | hi << mant
    };
    let across = |v: &mut [u64], from: usize| for row in v.chunks_mut(w) { for i in from..row.len() { row[i] = add(row[i], row[i - 1]); } };
    if pred == 2 {
        for i in w..n { v[i] = add(v[i], v[i - w]); }
    }
    if pred != 0 { across(&mut v, 1); }
    for (o, x) in data.chunks_exact_mut(unit).zip(&v) {
        let x = *x;
        if double { o.copy_from_slice(&x.to_le_bytes()); }
        else {
            let x = x as u32;
            // 上の位にまとめた指数と符号を元の並びに
            let y = x & 0x007f_ffff | (x >> 24) << 23 | (x >> 23 & 1) << 31;
            o.copy_from_slice(&y.to_le_bytes());
        }
    }
    Ok(())
}

/// TIFF の 1 ブロック (ストリップ・タイル)。wrap は 2 つ目の圧縮 (0 なし・1 Deflate・2 ZSTD)、cpp は画素の欄の数
pub(crate) fn block(raw: &[u8], wrap: u32, width: usize, height: usize, cpp: usize, bps: u32, sfmt: u32) -> R<Vec<u8>> {
    let size = (bps / 8) as usize;
    let dt = match (bps, sfmt) { (8, 2) => 0, (8, 1) => 1, (16, 2) => 2, (16, 1) => 3, (32, 2) => 4, (32, 1) => 5, (32, 3) => 6, (64, 3) => 7, _ => return Err("この LERC の TIFF のビット深度には対応していません") };
    let n = width.checked_mul(height).filter(|&n| n > 0).ok_or(ERR)?;
    let unwrapped;
    // 展開した塊は、値・マスク・見出しの分を見ても画素の 2 倍を大きく超えない
    let cap = n.saturating_mul(cpp * size * 2).saturating_add(1 << 20);
    let src: &[u8] = match wrap {
        1 => { unwrapped = crate::codec::inflate::zlib_stream(raw, cap).ok_or(ERR)?; &unwrapped }
        2 => { unwrapped = crate::image::tiff_codec::zstd(raw, cap)?; &unwrapped }
        _ => raw,
    };
    let fill_nan = sfmt == 3;
    let mut out = vec![0u8; n * cpp * size];
    let mut c = Cur { b: src, at: 0 };
    let mut ch = 0;
    let mut prev: Option<Vec<bool>> = None;
    while ch < cpp && src[c.at..].starts_with(b"Lerc2 ") {
        let b = blob(&mut c, width, height, cpp - ch, prev.as_deref())?;
        if b.dt != dt { return Err(ERR); }
        let px = b.depth * size;
        // 8 ビットの画像の最後の欄がアルファのとき、libtiff はアルファをマスクにして欄を 1 つ減らす
        let alpha = dt == 1 && cpp > 1 && ch == 0 && b.depth == cpp - 1;
        for i in 0..n {
            let at = (i * cpp + ch) * size;
            if b.mask[i] {
                out[at..at + px].copy_from_slice(&b.data[i * px..(i + 1) * px]);
                if alpha { out[at + px] = 255; }
            } else if fill_nan {
                for o in out[at..at + px].chunks_exact_mut(size) { put(o, dt, f64::NAN); }
            }
        }
        ch += if alpha { cpp } else { b.depth };
        prev = Some(b.mask);
    }
    if ch != cpp { return Err(ERR); }
    Ok(out)
}
