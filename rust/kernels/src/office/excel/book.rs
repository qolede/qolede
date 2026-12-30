// 【追加 0.9827】Excel 97-2003 (BIFF8) と 5.0/95 (BIFF5) のブックの全体部 (シートより前のレコード) を読む。
// 0.9826 までは src/office-core/excel/reader.ts の readXls の中の TypeScript (tests/unit/ref/xls-book-ts.ts に凍結) で、読み方は同じ:
// 頭の BOF と版、日付の 1904 年式 (DATEMODE)、選ばれたシート (WINDOW1)、BIFF5 の文字のコードページ (CODEPAGE)、書体 (FONT)、
// 表示形式 (FORMAT)、セルの書式 (XF。BIFF5 の 16 バイトは BIFF8 の並びに写してから)、色の表 (PALETTE)、シートの一覧 (BOUNDSHEET8)、
// 共有文字列 (SST。CONTINUE をまたぐ文字は、次の塊の頭の印で 1 バイトか 2 バイトかを読み直す)。
// 1 つのレコードが壊れていても (短い・途中で切れた) 、そのレコードを飛ばして残りを読む (SST は読めた所までの文字を残す)。
//
// 文字は RESULT に並べる: BIFF8 は UTF-16 (TextDecoder と同じく対にならないサロゲートは U+FFFD)、BIFF5 はコードページのバイトのまま
// (JS が TextDecoder で読む)。文字は 4 つの数 (種類 0 = UTF-16・1 = コードページのバイト、位置、バイト数、コードページ) で指す。
// 出力 (OUT_F64): [結果, 1904 年式, 選ばれたシート, 最後のコードページ, 書体の数, 表示形式の数, 書式の数, 色の数, シートの数, 共有文字列の数]、続けて
//   書体 (文字 4, 大きさ, 太字, 斜体, 取り消し線, 下線 0/1 一重/2 二重, 上付き 1・下付き 2, 色の番号)、表示形式 (番号, 文字 4)、
//   書式 (書体, 表示形式, 横, 縦, 折り返し, 字下げ, 回転, 縮小, 左・右・上・下の線の種類と色の番号 8, 塗りの模様, 前景, 背景)、
//   色 (番号, 赤, 緑, 青)、シート (位置, 文字 4, 状態 0 表示・1 隠す・2 とても隠す, 種類 = BOUNDSHEET8 の 6 バイト目 (無ければ -1))、
//   共有文字列 (文字 4, 書式の区切りの数 n, 区切り n × 2)。
// 結果: 0 = 読めた、1 = 頭が BOF でない、2 = 版が違う (版は 1904 年式の欄に)、3 = 暗号化 (FILEPASS) が残っている。
use crate::{bytes, set_result};
use crate::office::word::text::push_utf16;

struct Eof;   // 記録の終わりを超えて読んだ印
type R<T> = Result<T, Eof>;   // 読みの結果 (だめなら誤り Eof)

/// CONTINUE をまたいで読む (0.9826 までの SegReader と同じ)
struct Seg<'a> { segs: Vec<&'a [u8]>, si: usize, p: usize }
impl<'a> Seg<'a> {
    fn new(segs: Vec<&'a [u8]>) -> Self { Seg { segs, si: 0, p: 0 } }   // レコードの断片の並び (続きレコード) から読み手を作る
    fn next(&mut self) -> Option<&'a [u8]> {   // いまの断片の残り (終わっていれば次の断片) を返す
        while self.si < self.segs.len() && self.p >= self.segs[self.si].len() { self.si += 1; self.p = 0; }
        self.segs.get(self.si).copied()
    }
    fn u8(&mut self) -> R<u32> { let s = self.next().ok_or(Eof)?; let v = s[self.p]; self.p += 1; Ok(v as u32) }   // 1 バイト読む (終わりなら Eof)
    fn u16(&mut self) -> R<u32> { Ok(self.u8()? | (self.u8()? << 8)) }   // 16 ビットを読む
    fn u32(&mut self) -> R<u32> { Ok(self.u16()? | (self.u16()? << 16)) }   // 32 ビットを読む
    fn skip(&mut self, mut n: u64) {   // n バイト読み飛ばす
        while n > 0 {
            let Some(s) = self.next() else { return };
            let k = n.min((s.len() - self.p) as u64);
            self.p += k as usize;
            n -= k;
        }
    }
    /// cch 文字 (high = 1 なら 1 文字 2 バイト) を UTF-16 で out に足す
    fn chars(&mut self, mut cch: u64, mut high: u8, out: &mut Vec<u16>) {
        while cch > 0 {
            let mut s = self.segs.get(self.si).copied();
            if let Some(x) = s
                && self.p >= x.len() {
                    self.si += 1;
                    self.p = 0;
                    s = self.segs.get(self.si).copied();
                    let Some(y) = s else { break };
                    high = y.get(self.p).map_or(0, |b| b & 1);   // 空の塊の頭は undefined & 1 = 0
                    self.p += 1;
                }
            let Some(s) = s else { break };
            let left = s.len() as i64 - self.p as i64;
            let avail = if high != 0 { left >> 1 } else { left };
            let n = (cch as i64).min(avail);
            if n <= 0 { self.p = s.len(); continue; }
            let n = n as usize;
            if high != 0 { push_utf16(out, &s[self.p..self.p + n * 2]); self.p += n * 2; } else { out.extend(s[self.p..self.p + n].iter().map(|&b| b as u16)); self.p += n; }
            cch -= n as u64;
        }
    }
}

struct Out { nums: Vec<f64>, blob: Vec<u8> }   // 出力 (数の並びと、文字などのバイト列)
impl Out {
    fn utf16(&mut self, s: &[u16]) -> [f64; 4] {   // UTF-16 の文字を置き場に入れて [0, 位置, バイト長, 0] を返す
        let off = self.blob.len();
        for c in s { self.blob.extend_from_slice(&c.to_le_bytes()); }
        [0.0, off as f64, (s.len() * 2) as f64, 0.0]
    }
    fn raw(&mut self, b: &[u8], cp: u32) -> [f64; 4] {   // 符号表 cp のバイト列を置き場に入れて [1, 位置, 長さ, cp] を返す
        let off = self.blob.len();
        self.blob.extend_from_slice(b);
        [1.0, off as f64, b.len() as f64, cp as f64]
    }
}

/// XLUnicodeString (長さ 2 バイト) / ShortXLUnicodeString (長さ 1 バイト)
fn biff_string(d: &[u8], off: usize, short: bool, conts: &[&[u8]]) -> R<Vec<u16>> {
    let mut segs = vec![if off <= d.len() { &d[off..] } else { &d[d.len()..] }];
    segs.extend_from_slice(conts);
    let mut r = Seg::new(segs);
    let cch = if short { r.u8()? } else { r.u16()? };
    let flags = r.u8()?;
    if flags & 8 != 0 { r.u16()?; }
    if flags & 4 != 0 { r.u32()?; }
    let mut s = Vec::new();
    r.chars(cch as u64, (flags & 1) as u8, &mut s);
    Ok(s)
}
/// BIFF5 の文字 (長さ 1 か 2 バイトの後にコードページの文字)
fn biff5_bytes(d: &[u8], off: usize, short: bool) -> &[u8] {
    let at = |i: usize| d.get(i).map(|&b| b as usize);
    let n = if short { at(off) } else { Some(at(off).unwrap_or(0) | (at(off + 1).unwrap_or(0) << 8)) };
    let p = off + if short { 1 } else { 2 };
    let Some(n) = n else { return &d[d.len()..] };   // 長さが無い = 空 (subarray(p, NaN))
    let s = p.min(d.len());
    let e = d.len().min(p + n);
    if e <= s { &d[s..s] } else { &d[s..e] }
}
/// BIFF5 の XF (16 バイト) を BIFF8 の XF (20 バイト) の並びに写す (0.9826 までの biff5Xf と同じ)
fn biff5_xf(d: &[u8]) -> [u8; 20] {
    let mut src = [0u8; 16];
    let n = d.len().min(16);
    src[..n].copy_from_slice(&d[..n]);
    let mut x = [0u8; 20];
    x[0..6].copy_from_slice(&src[0..6]);
    x[6] = src[6] & 0x7F;
    x[7] = match src[7] & 3 { 1 => 255, 2 => 90, 3 => 180, _ => 0 };
    let a = u32::from_le_bytes(src[8..12].try_into().unwrap());
    let b = u32::from_le_bytes(src[12..16].try_into().unwrap());
    let (fore, back, fls) = (a & 0x7F, (a >> 7) & 0x7F, (a >> 16) & 0x3F);
    let (bs, bc) = ((a >> 22) & 7, (a >> 25) & 0x7F);
    let (ts, ls, rs, tc, lc, rc) = (b & 7, (b >> 3) & 7, (b >> 6) & 7, (b >> 9) & 0x7F, (b >> 16) & 0x7F, (b >> 23) & 0x7F);
    x[10..14].copy_from_slice(&(ls | (rs << 4) | (ts << 8) | (bs << 12) | (lc << 16) | (rc << 23)).to_le_bytes());
    x[14..18].copy_from_slice(&(tc | (bc << 7) | (fls << 26)).to_le_bytes());
    x[18..20].copy_from_slice(&((fore | (back << 7)) as u16).to_le_bytes());
    x
}

fn u16_at(d: &[u8], o: usize) -> R<u32> { if o + 2 > d.len() { Err(Eof) } else { Ok(d[o] as u32 | (d[o + 1] as u32) << 8) } }   // 位置 o の 16 ビット (足りなければ Eof)
fn u32_at(d: &[u8], o: usize) -> R<u32> { if o + 4 > d.len() { Err(Eof) } else { Ok(u32::from_le_bytes(d[o..o + 4].try_into().unwrap())) } }   // 位置 o の 32 ビット (足りなければ Eof)

// ---- 【追加 0.12951】本当の色 (XFExt 0x087D) とテーマ (Theme 0x0896。[MS-XLS] 2.4.355・2.4.326) ----

/// テーマの ZIP の中の theme1.xml を取り出す
fn theme_xml(z: &[u8]) -> Option<Vec<u8>> {
    let end = z.windows(4).rposition(|w| w == b"PK\x05\x06")?;
    let (n, mut p) = (u16_at(z, end + 10).ok()?, u32_at(z, end + 16).ok()? as usize);
    for _ in 0..n {
        if z.get(p..p + 4)? != b"PK\x01\x02" { return None; }
        let (method, size, name_len) = (u16_at(z, p + 10).ok()?, u32_at(z, p + 20).ok()? as usize, u16_at(z, p + 28).ok()? as usize);
        let at = u32_at(z, p + 42).ok()? as usize;
        if z.get(p + 46..p + 46 + name_len)?.ends_with(b"theme1.xml") {
            let from = at + 30 + u16_at(z, at + 26).ok()? as usize + u16_at(z, at + 28).ok()? as usize;
            let data = z.get(from..from.checked_add(size)?)?;
            return match method { 0 => Some(data.to_vec()), 8 => crate::codec::inflate::run(data, 0, &[], 4 << 20).ok().map(|v| v.0), _ => None };
        }
        p += 46 + name_len + u16_at(z, p + 30).ok()? as usize + u16_at(z, p + 32).ok()? as usize;
    }
    None
}
/// テーマの色の番号 (0 = lt1、1 = dk1、2 = lt2、3 = dk2、4〜9 = accent1〜6、10・11 = リンク) の順の RGB。
/// テーマの部品が無いブックは、Excel 2007 の標準のテーマ
fn theme_colors(z: &[u8]) -> [u32; 12] {
    let mut c = [0xFFFFFF, 0x000000, 0xEEECE1, 0x1F497D, 0x4F81BD, 0xC0504D, 0x9BBB59, 0x8064A2, 0x4BACC6, 0xF79646, 0x0000FF, 0x800080];
    let Some(x) = theme_xml(z) else { return c };
    let text: Vec<u16> = String::from_utf8_lossy(&x).encode_utf16().collect();
    let doc = crate::base::xml::parse(&text);
    if crate::office::ooxml::package::root_ok(&doc).is_none() { return c; }
    let th = crate::office::ooxml::package::theme_of(Some(&doc));
    for (i, key) in ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].iter().enumerate() {
        if let Some(e) = th.colors.iter().find(|e| String::from_utf16_lossy(&e.0) == *key)
            && let Some(v) = hex_num(&e.1) { c[i] = v; }
    }
    c
}
fn hex_num(s: &[u16]) -> Option<u32> { u32::from_str_radix(String::from_utf16_lossy(s).trim_start_matches('#'), 16).ok() }   // "#RRGGBB" を数に
/// XFExt の 1 件の色を [書式の番号, 場所, 色] に (色は RGB、パレットの番号は -(番号+1))
fn ext_color(e: &[f64; 5], theme: &[u32; 12]) -> Option<[f64; 3]> {
    let [ixfe, place, kind, tint, value] = *e;
    let v = value as u32;
    let color = match kind as u32 {
        1 => -(v as f64) - 1.0,
        2 | 3 => {
            let rgb = if kind == 2.0 { (v & 255) << 16 | (v & 0xFF00) | (v >> 16 & 255) } else { *theme.get(v as usize)? };
            let hex: Vec<u16> = format!("#{rgb:06X}").encode_utf16().collect();
            hex_num(&crate::office::ooxml::package::apply_tint(&hex, tint / 32767.0))? as f64
        }
        _ => return None,
    };
    Some([ixfe, place, color])
}

/// ブックの全体部を読む (b5 = 1 なら Excel 5.0 / 95)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xls_book(ptr: *const u8, len: usize, b5: u32) -> i32 { unsafe {
    let u = bytes(ptr, len);
    let b5 = b5 != 0;
    let mut o = Out { nums: Vec::new(), blob: Vec::new() };
    let (mut fonts, mut fmts, mut xfs, mut pal, mut bounds, mut sst) = (Vec::<f64>::new(), Vec::<f64>::new(), Vec::<f64>::new(), Vec::<f64>::new(), Vec::<f64>::new(), Vec::<f64>::new());
    let (mut nf, mut nm, mut nx, mut np, mut nb, mut ns) = (0, 0, 0, 0, 0, 0);
    let (mut date1904, mut active, mut cp) = (0.0, 0.0, 1252u32);
    let (mut ext, mut theme): (Vec<[f64; 5]>, Vec<u8>) = (Vec::new(), Vec::new());   // 【追加 0.12951】
    let mut status = 0.0;
    let mut first = true;
    let mut p = 0usize;
    let w = |q: usize| (u[q] as u32) | ((u[q + 1] as u32) << 8);
    while p + 4 <= len {
        let typ = w(p);
        let rl = w(p + 2) as usize;
        let d = &u[(p + 4).min(len)..len.min(p + 4 + rl)];
        let mut q = p + 4 + rl;
        let mut conts: Vec<&[u8]> = Vec::new();
        while q + 4 <= len && w(q) == 0x003C {
            let l2 = w(q + 2) as usize;
            conts.push(&u[(q + 4).min(len)..len.min(q + 4 + l2)]);
            q += 4 + l2;
        }
        p = q;
        if first {
            first = false;
            if typ != 0x0809 { status = 1.0; break; }
            if d.len() >= 2 && w_at(d, 0) != 0x0600 && !b5 { status = 2.0; date1904 = w_at(d, 0) as f64; break; }
            continue;
        }
        let str_of = |o: &mut Out, off: usize, short: bool, conts: &[&[u8]], cp: u32| -> R<[f64; 4]> {
            if b5 { Ok(o.raw(biff5_bytes(d, off, short), cp)) } else { let s = biff_string(d, off, short, conts)?; Ok(o.utf16(&s)) }
        };
        let r: R<()> = (|| {
            match typ {
                0x002F => { status = 3.0; }
                0x0022 => { date1904 = if u16_at(d, 0)? == 1 { 1.0 } else { 0.0 }; }
                0x003D => { active = u16_at(d, 10)? as f64; }
                0x0042 => { if b5 { cp = u16_at(d, 0)?; } }
                0x0031 => {
                    let name = str_of(&mut o, 14, true, &[], cp)?;
                    let (bls, grbit, sss) = (u16_at(d, 6)?, u16_at(d, 2)?, u16_at(d, 8)?);
                    let uls = d.get(10).copied().unwrap_or(0);
                    fonts.extend_from_slice(&name);
                    fonts.extend_from_slice(&[u16_at(d, 0)? as f64 / 20.0, (bls >= 700) as u8 as f64, (grbit & 2 != 0) as u8 as f64, (grbit & 8 != 0) as u8 as f64,
                        if uls == 0 { 0.0 } else if uls == 2 || uls == 0x22 { 2.0 } else { 1.0 }, if sss == 1 { 1.0 } else if sss == 2 { 2.0 } else { 0.0 }, u16_at(d, 4)? as f64]);
                    nf += 1;
                }
                0x041E => {
                    let id = u16_at(d, 0)?;
                    let s = if b5 { str_of(&mut o, 2, true, &[], cp)? } else { str_of(&mut o, 2, false, &conts, cp)? };
                    fmts.push(id as f64);
                    fmts.extend_from_slice(&s);
                    nm += 1;
                }
                0x00E0 => {
                    let x = if b5 { biff5_xf(d) } else { let mut x = [0u8; 20]; let n = d.len().min(20); x[..n].copy_from_slice(&d[..n]); x };
                    let g = |i: usize| x[i] as u32 | (x[i + 1] as u32) << 8;
                    let w10 = u32::from_le_bytes(x[10..14].try_into().unwrap());
                    let w14 = u32::from_le_bytes(x[14..18].try_into().unwrap());
                    let w18 = g(18);
                    let (b6, b8) = (x[6] as u32, x[8] as u32);
                    xfs.extend_from_slice(&[g(0) as f64, g(2) as f64, (b6 & 7) as f64, ((b6 >> 4) & 7) as f64, ((b6 & 8) != 0) as u8 as f64, (b8 & 15) as f64, x[7] as f64, ((b8 & 16) != 0) as u8 as f64,
                        (w10 & 15) as f64, ((w10 >> 16) & 0x7F) as f64, ((w10 >> 4) & 15) as f64, ((w10 >> 23) & 0x7F) as f64,
                        ((w10 >> 8) & 15) as f64, (w14 & 0x7F) as f64, ((w10 >> 12) & 15) as f64, ((w14 >> 7) & 0x7F) as f64,
                        ((w14 >> 26) & 0x3F) as f64, (w18 & 0x7F) as f64, ((w18 >> 7) & 0x7F) as f64,
                        // 斜めの罫線: 向き (1 左上から右下、2 左下から右上、3 両方)・線の種類・色の番号
                        (w10 >> 30) as f64, ((w14 >> 21) & 15) as f64, ((w14 >> 14) & 0x7F) as f64]);
                    nx += 1;
                }
                0x0092 => {
                    let n = u16_at(d, 0)? as usize;
                    let mut i = 0;
                    while i < n && 2 + i * 4 + 3 <= d.len() {
                        pal.extend_from_slice(&[(8 + i) as f64, d[2 + i * 4] as f64, d[3 + i * 4] as f64, d[4 + i * 4] as f64]);
                        np += 1;
                        i += 1;
                    }
                }
                0x0085 => {
                    let st = d.get(4).copied().unwrap_or(0) & 3;
                    let dt = d.get(5).map_or(-1.0, |&b| b as f64);
                    let pos = u32_at(d, 0)?;
                    let name = str_of(&mut o, 6, true, &[], cp)?;
                    bounds.push(pos as f64);
                    bounds.extend_from_slice(&name);
                    bounds.extend_from_slice(&[st.min(2) as f64, dt]);
                    nb += 1;
                }
                0x00FC => {
                    let mut segs = vec![d];
                    segs.extend_from_slice(&conts);
                    let mut r = Seg::new(segs);
                    r.u32()?;
                    let uniq = r.u32()?;
                    let mut i = 0u32;
                    while i < uniq {
                        let cch = r.u16()?;
                        let flags = r.u8()?;
                        let nrun = if flags & 8 != 0 { r.u16()? } else { 0 };
                        let ext = if flags & 4 != 0 { r.u32()? } else { 0 };
                        let mut s = Vec::new();
                        r.chars(cch as u64, (flags & 1) as u8, &mut s);
                        let mut fr = Vec::with_capacity(nrun as usize * 2);
                        for _ in 0..nrun { fr.push(r.u16()? as f64); fr.push(r.u16()? as f64); }
                        if ext != 0 { r.skip(ext as u64); }
                        let t = o.utf16(&s);
                        sst.extend_from_slice(&t);
                        sst.push(nrun as f64);
                        sst.extend_from_slice(&fr);
                        ns += 1;
                        i += 1;
                    }
                }
                0x087D if !b5 => {
                    let (ixfe, n) = (u16_at(d, 14)?, u16_at(d, 18)?);
                    let mut at = 20usize;
                    for _ in 0..n {
                        let (place, cb) = (u16_at(d, at)?, u16_at(d, at + 2)? as usize);
                        if cb < 4 { break; }
                        if matches!(place, 4 | 5 | 7..=11 | 13) && cb >= 12 && ext.len() < 100_000 {
                            ext.push([ixfe as f64, place as f64, u16_at(d, at + 4)? as f64, u16_at(d, at + 6)? as u16 as i16 as f64, u32_at(d, at + 8)? as f64]);
                        }
                        at += cb;
                    }
                }
                // テーマ: 見出し 12 バイト、版 4 バイトの後が ZIP。長いものは ContinueFrt12 (0x087F。見出し 12 バイト) に続く
                0x0896 if !b5 => theme = d.get(16..).unwrap_or_default().to_vec(),
                0x087F if !theme.is_empty() && theme.len() < 4 << 20 => theme.extend_from_slice(d.get(12..).unwrap_or_default()),
                _ => {}
            }
            Ok(())
        })();
        let _ = r;   // 壊れたレコードは飛ばす (読めた所までは残す)
        if status != 0.0 || typ == 0x000A { break; }
    }
    let colors = if ext.is_empty() { [0; 12] } else { theme_colors(&theme) };
    let ext: Vec<f64> = ext.iter().filter_map(|e| ext_color(e, &colors)).flatten().collect();
    let n = &mut o.nums;
    n.extend_from_slice(&[status, date1904, active, cp as f64, nf as f64, nm as f64, nx as f64, np as f64, nb as f64, ns as f64, (ext.len() / 3) as f64]);
    for v in [&fonts, &fmts, &xfs, &pal, &bounds, &sst, &ext] { n.extend_from_slice(v); }
    *(&raw mut crate::OUT_F64) = std::mem::take(&mut o.nums);
    set_result(o.blob);
    0
}}
fn w_at(d: &[u8], o: usize) -> u32 { d[o] as u32 | (d[o + 1] as u32) << 8 }   // 位置 o の 16 ビット (範囲は呼ぶ側が確かめる)
