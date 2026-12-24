// 【追加 0.6341】DWG の区画のページの展開 (R2004〜R2018 の LZ77、R2007 の並べ替え (RS) と LZ77)。TypeScript の
// cad-engine/dwg-bits.ts の DwgDecompressor.decompress と dwg-2007.ts の decodeRs・decompressR2007 (0.6340 まで) をそのまま写した
// (TS の版は tests/unit/ref/dwg-pages-ts.ts に凍結)。壊れたデータでの止まり方も同じ。大きさの記録の確かめは呼ぶ側 (TS) が先に行う。
// TS の配列の外を読むと undefined になり、ビット演算では 0、足し算では NaN になる (R2007 の写す元の位置)。その振る舞いも写した。
use crate::{bytes, set_result, CONSUMED};

struct Rd<'a> { s: &'a [u8], i: usize }   // 圧縮したバイト列を先頭から読む読み手
impl<'a> Rd<'a> {
    #[inline]
    fn next(&mut self) -> Result<u8, ()> { if self.i >= self.s.len() { return Err(()); } let b = self.s[self.i]; self.i += 1; Ok(b) }   // 次の 1 バイト (終わりなら Err)
    /// 字そのままの長さ。次のバイトが命令 (0x0F より大きい) なら読まずに 0
    #[inline]
    fn lit_len(&mut self) -> Result<usize, ()> {
        if self.i >= self.s.len() { return Err(()); }
        let mut op = self.s[self.i];
        if op > 0x0F { return Ok(0); }
        self.i += 1;
        let mut run = 0usize;
        if op == 0 { run += 0x0F; loop { op = self.next()?; if op != 0 { break; } run += 0xFF; } }
        Ok(run + op as usize + 3)
    }
    #[inline]
    fn zeros_run(&mut self) -> Result<(usize, usize), ()> { let mut run = 0usize; loop { let op = self.next()?; if op != 0 { return Ok((run, op as usize)); } run += 0xFF; } }   // 0 の続きを数え (0 は 1 つ 255)、(その和, 0 でない最初のバイト) を返す
}

/// R2004 以降の LZ77。warn に写す元が先頭より前を指した回数を数える (TS は 1 回ごとに ParseWarn.skip)。Err = 途中で終わっている
pub(crate) fn lz77(comp: &[u8], dec: usize, warn: &mut usize) -> Result<Vec<u8>, ()> {
    let mut out = vec![0u8; dec];
    let mut r = Rd { s: comp, i: 0 };
    let (mut o, cap) = (0usize, dec);
    let init = r.lit_len()?;
    let mut i = 0;
    while i < init && o < cap { out[o] = r.next()?; o += 1; i += 1; }
    while r.i < comp.len() {
        let op1 = r.next()?;
        if op1 == 0x11 || op1 < 0x10 { break; }
        let (cb, off, mut lit);
        if op1 == 0x10 || op1 == 0x20 {
            let (run, op) = r.zeros_run()?;
            cb = run + op + if op1 == 0x10 { 9 } else { 0x21 };
            let b1 = r.next()? as usize; let b2 = r.next()? as usize;
            off = ((b1 >> 2) | (b2 << 6)) + if op1 == 0x10 { 0x3FFF } else { 0 };
            lit = b1 & 3;
        } else if op1 <= 0x1F {
            cb = (op1 as usize & 0x0F) + 2;
            let b1 = r.next()? as usize; let b2 = r.next()? as usize;
            off = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
            lit = b1 & 3;
        } else if op1 <= 0x3F {
            cb = op1 as usize - 0x1E;
            let b1 = r.next()? as usize; let b2 = r.next()? as usize;
            off = (b1 >> 2) | (b2 << 6);
            lit = b1 & 3;
        } else {
            cb = ((op1 as usize & 0xF0) >> 4) - 1;
            let op2 = r.next()? as usize;
            off = (op2 << 2) | ((op1 as usize & 0x0C) >> 2);
            lit = op1 as usize & 3;
        }
        if lit == 0 { lit = r.lit_len()?; }
        // 写す元 (重なってよい)。出力の先頭より前は 0
        let mut from = o as isize - off as isize - 1;
        if from < 0 && cb > 0 { *warn += 1; }
        let mut k = 0;
        while k < cb && o < cap { out[o] = if from >= 0 { out[from as usize] } else { 0 }; o += 1; from += 1; k += 1; }
        let mut k = 0;
        while k < lit && o < cap { out[o] = r.next()?; o += 1; k += 1; }
        if o >= cap { break; }
    }
    Ok(out)
}

/// 状態: 0 = できた、1 = 途中で終わっている。どちらも consumed() は写す元が先頭より前を指した回数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_lz77(data: *const u8, len: usize, dec: usize) -> u32 { unsafe {
    let mut warn = 0usize;
    let r = lz77(bytes(data, len), dec, &mut warn);
    CONSUMED = warn;
    match r { Ok(v) => { set_result(v); 0 } Err(()) => 1 }
}}

/// R2007 の RS の並べ替え: dst[i * size + j] = src[i + j * blocks] (誤りの訂正はしない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_rs(data: *const u8, len: usize, blocks: usize, size: usize) -> u32 { unsafe {
    set_result(rs_decode(bytes(data, len), blocks, size));
    0
}}
/// 【変更 0.11411】RS の並べ替えの中身 (dwg_r2007.rs も使う)
pub(crate) fn rs_decode(s: &[u8], blocks: usize, size: usize) -> Vec<u8> {
    let len = s.len();
    let mut d = vec![0u8; blocks * size];
    for i in 0..blocks {
        let row = &mut d[i * size..(i + 1) * size];
        let mut b = i;
        for v in row.iter_mut() { if b >= len { break; } *v = s[b]; b += blocks; }
    }
    d
}

const COPY_MAP: [&[u8]; 33] = [
    &[], &[0], &[1, 0], &[2, 1, 0], &[0, 1, 2, 3], &[4, 0, 1, 2, 3], &[5, 1, 2, 3, 4, 0], &[6, 5, 1, 2, 3, 4, 0], &[0, 1, 2, 3, 4, 5, 6, 7],
    &[8, 0, 1, 2, 3, 4, 5, 6, 7], &[9, 1, 2, 3, 4, 5, 6, 7, 8, 0], &[10, 9, 1, 2, 3, 4, 5, 6, 7, 8, 0], &[8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
    &[12, 8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7], &[13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0], &[14, 13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    &[8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[9, 10, 11, 12, 13, 14, 15, 16, 8, 0, 1, 2, 3, 4, 5, 6, 7],
    &[17, 9, 10, 11, 12, 13, 14, 15, 16, 1, 2, 3, 4, 5, 6, 7, 8, 0], &[18, 17, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[22, 21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[26, 25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7], &[28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[29, 28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    &[30, 26, 27, 28, 29, 18, 19, 20, 21, 22, 23, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17, 2, 3, 4, 5, 6, 7, 8, 9, 1, 0],
    &[],
];

/// R2007 の LZ77 (LibreDWG の decompress_r2007 を写した TS の版のとおり)。範囲の外の読みは None (TS の undefined)
pub(crate) fn r2007(src: &[u8], dst_size: usize) -> Vec<u8> {
    let n = src.len();
    let mut dst = vec![0u8; dst_size];
    if n < 2 || dst_size == 0 { return dst; }
    let at = |i: usize| -> Option<u32> { if i < n { Some(src[i] as u32) } else { None } };
    let bit = |v: Option<u32>| v.unwrap_or(0);   // undefined をビット演算に使うと 0
    let (mut si, mut di) = (0usize, 0usize);
    let mut op: u32 = src[si] as u32; si += 1;
    let mut len: usize = 0;
    if op & 0xF0 == 0x20 {
        si += 2;
        len = (bit(at(si)) & 7) as usize; si += 1;
        if len == 0 { return dst; }
    }
    while si < n {
        if len == 0 {
            // readLit
            let mut l = op as usize + 8;
            if l == 0x17 && si < n {
                let mut v = src[si] as usize; si += 1;
                l += v;
                if v == 0xFF {
                    loop {
                        if si + 1 >= n { break; }
                        v = src[si] as usize | ((src[si + 1] as usize) << 8); si += 2;
                        l += v;
                        if v != 0xFFFF { break; }
                    }
                }
            }
            len = l;
        }
        if di + len > dst_size || si + len > n { len = (dst_size - di).min(n - si); }
        if len == 0 { break; }
        while len >= 32 {
            dst[di..di + 8].copy_from_slice(&src[si + 24..si + 32]);
            dst[di + 8..di + 16].copy_from_slice(&src[si + 16..si + 24]);
            dst[di + 16..di + 24].copy_from_slice(&src[si + 8..si + 16]);
            dst[di + 24..di + 32].copy_from_slice(&src[si..si + 8]);
            si += 32; di += 32; len -= 32;
        }
        if len > 0 {
            let m = COPY_MAP[len];
            for k in 0..len { dst[di + k] = src[si + m[k] as usize]; }
            si += len; di += len; len = 0;
        }
        if si >= n { break; }
        op = src[si] as u32; si += 1;
        // 写す元までの距離 (None = TS の NaN) と長さ
        let mut off: Option<usize> = Some(0);
        let mut ilen: usize = 0;
        let read_instr = |op: &mut u32, si: &mut usize, off: &mut Option<usize>, ilen: &mut usize| {
            match *op >> 4 {
                0 => {
                    *ilen = (*op as usize & 0xF) + 0x13;
                    let o0 = at(*si); *si += 1;
                    *op = bit(at(*si)); *si += 1;
                    *ilen += ((*op >> 3) & 0x10) as usize;
                    *off = o0.map(|v| v as usize + (((*op & 0x78) << 5) as usize) + 1);
                }
                1 => {
                    *ilen = (*op as usize & 0xF) + 3;
                    let o0 = at(*si); *si += 1;
                    *op = bit(at(*si)); *si += 1;
                    *off = o0.map(|v| v as usize + (((*op & 0xF8) << 5) as usize) + 1);
                }
                2 => {
                    let mut o = (bit(at(*si)) | (bit(at(*si + 1)) << 8)) as usize; *si += 2;
                    *ilen = (*op & 7) as usize;
                    if *op & 8 == 0 {
                        *op = bit(at(*si)); *si += 1;
                        *ilen += (*op & 0xF8) as usize;
                    } else {
                        o += 1;
                        *ilen += (bit(at(*si)) << 3) as usize; *si += 1;
                        *op = bit(at(*si)); *si += 1;
                        *ilen += (((*op & 0xF8) << 8) + 0x100) as usize;
                    }
                    *off = Some(o);
                }
                _ => {
                    *ilen = (*op >> 4) as usize;
                    let mut o = (*op & 0xF) as usize;
                    *op = bit(at(*si)); *si += 1;
                    o += (((*op & 0xF8) << 1) + 1) as usize;
                    *off = Some(o);
                }
            }
        };
        read_instr(&mut op, &mut si, &mut off, &mut ilen);
        loop {
            if di + ilen > dst_size { ilen = dst_size - di; }
            if ilen == 0 { break; }
            match off {
                Some(o) => {
                    if o > di { break; }
                    let r = di - o;
                    for k in 0..ilen { dst[di + k] = dst[r + k]; }
                }
                None => { for k in 0..ilen { dst[di + k] = 0; } }   // TS では dst[NaN] = undefined を書き 0 になる
            }
            di += ilen;
            len = (op & 7) as usize;
            if len != 0 || si >= n { break; }
            op = src[si] as u32; si += 1;
            if op >> 4 == 0 { break; }
            if op >> 4 == 0xF { op &= 0xF; }
            read_instr(&mut op, &mut si, &mut off, &mut ilen);
        }
    }
    dst
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007(data: *const u8, len: usize, dst_size: usize) -> u32 { unsafe {   // R2007 の圧縮を解き、結果に入れる
    set_result(r2007(bytes(data, len), dst_size));
    0
}}

/// 【追加 0.6991】DWG の AcDb:Handles (オブジェクトの表。ハンドルと位置の差分を 7 ビットずつの可変長で積み上げた塊の列) を読む
/// (src/cad-engine/dwg-helpers.ts の DwgHelpers.parseHandlesSection。0.6990 までの TypeScript は同じファイルの parseHandlesSectionTs に残した)。
/// 打ち切りの条件・位置の計算 (JS の数と同じ f64、データの外は 0) は同じ。結果は f64 の置き場 (f64_ptr・f64_len) に 1 件 3 つ: ハンドルの下 48 ビット、その上 (1 つの塊は 2^85 未満なので f64 で正確)、位置。
/// 同じハンドルが 2 度出ればそのまま 2 件 (JS の Map が後の値で上書きする)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_handles(data: *const u8, len: usize) -> u32 { unsafe {
    let d = bytes(data, len);
    let at = |p: usize| -> u32 { if p < len { d[p] as u32 } else { 0 } };   // データの外は JS の undefined と同じに 0
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    out.reserve(len * 3 / 2 + 3);   // 1 件は少なくとも 2 バイト
    let mut pos = 0usize;
    while pos < len {
        if pos + 2 > len { break; }
        let sec = u16::from_be_bytes([d[pos], d[pos + 1]]) as usize;
        pos += 2;
        if sec == 2 { break; }
        let end = (pos - 2 + sec).min(len);
        let mut last_h: u128 = 0;
        let mut last_loc: f64 = 0.0;
        while pos < end {
            let (mut r, mut mul, mut nb, mut bad) = (0u128, 1u128, 0, false);
            loop {
                let b = at(pos); pos += 1;
                nb += 1;
                if nb > 10 || pos > end + 1 { bad = true; break; }
                r += ((b & 0x7F) as u128) * mul;
                mul *= 128;
                if b & 0x80 == 0 { break; }
            }
            if bad { break; }
            last_h = last_h.wrapping_add(r);
            let (mut rl, mut ml) = (0f64, 1f64);
            let mut b;
            loop {
                b = at(pos); pos += 1;
                rl += ((b & 0x7F) as f64) * ml;
                ml *= 128.0;
                if b & 0x80 == 0 { break; }
            }
            if b & 0x40 != 0 { rl = -(rl - ml / 2.0); }
            last_loc += rl;
            if !(last_loc >= 0.0 && last_loc <= 9007199254740991.0) { break; }
            out.extend_from_slice(&[(last_h & 0xFFFF_FFFF_FFFF) as f64, (last_h >> 48) as f64, last_loc]);
        }
        pos = end + 2;
    }
    0
}}
