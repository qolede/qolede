// 【追加 0.9822】Excel 97-2003 (.xls、BIFF8) と 5.0/95 (BIFF5) のシート 1 枚のレコードをなめて、セルの値を並べる所
// (src/office-core/excel/reader.ts の readXlsSheet の、数・空・共有文字列の番号・真偽・エラー・数式の値のセルを読む所を写した。
// 0.9821 までの TypeScript は tests/unit/ref/xls-ts.ts)。
// 【変更 0.9833】文字を作るレコード (LABEL・RSTRING・STRING・NOTE・OBJ・TXO・HLINK) と、行・列の幅・既定の大きさ・結合・枠の固定の
// レコードもここで読む (0.9832 までは位置だけ返して JS が読んでいた。0.9821 までの TypeScript は tests/unit/ref/xls-ts.ts)。
// レコードの切り方 (CONTINUE を後ろに付ける)・入れ子のグラフの BOF … EOF を飛ばす所・頭が BOF でなければ何も読まない所は TypeScript と同じ。
// 短くて読めないレコードは、TypeScript が例外で読み飛ばしていたのと同じに飛ばす。
// 結果は f64 の置き場 (f64_ptr・f64_len) に 6 つずつ: 種類と値 5 つ。種類は
//   0 = 数 (行, 列, 書式, 値)、1 = 空 (行, 列, 書式)、2 = 共有文字列 (行, 列, 書式, 番号)、3 = 真偽 (行, 列, 書式, 0 か 1)、
//   4 = エラー (行, 列, 書式, 番号)、5 = 文字列を返す数式 (行, 列, 書式。値は後の 7)、6 = 値の分からない数式 (行, 列, 書式)、
//   7 = 文字のセル (行, 列, 書式, 文字)、
//   10 = 行 (行 (1 から), 高さ (pt), 隠す 1/0, 書式 (無ければ -1))、11 = 列 (始め, 終わり (1 から), 幅 (文字数), 隠す, 書式)、
//   12 = 既定の列の幅 (DEFCOLWIDTH)、13 = 標準の列の幅 (STANDARDWIDTH、文字数)、14 = 既定の行の高さ (pt), 既定で高さ 0 か、
//   15 = 結合 (行の始め, 終わり, 列の始め, 終わり。1 から)、16 = 枠の表示 (目盛線, 0 の表示, 固定)、17 = 枠の位置 (列, 行)、
//   18 = リンク (行の始め, 終わり, 列の始め, 終わり, 文字。1 から)、19 = メモ (行, 列 (1 から), 作者 (無ければ -1), 本文)、
//   20 = 直前のメモの本文の続き (BIFF5。文字)。メモは最後にまとめて。
// 文字は RESULT の中の位置 (4 バイトの長さ + 中身)。中身は BIFF8 は UTF-16 (TextDecoder と同じく対にならないサロゲートは U+FFFD)、
// BIFF5 はコードページのバイト (JS が読む)。

use crate::{bytes, set_result};
use crate::office::word::text::push_utf16;

/// CONTINUE をまたいで読む (office/excel/book.rs の Seg と同じ。office-core/excel/reader.ts の SegReader)
struct Seg<'a> { segs: Vec<&'a [u8]>, si: usize, p: usize }
impl<'a> Seg<'a> {
    fn next(&mut self) -> Option<&'a [u8]> {   // いまの続き (セグメント) の次の読める位置へ進み、そのバイト列を返す (無ければ None)
        while self.si < self.segs.len() && self.p >= self.segs[self.si].len() { self.si += 1; self.p = 0; }
        self.segs.get(self.si).copied()
    }
    fn u8(&mut self) -> Option<u32> { let s = self.next()?; let v = s[self.p]; self.p += 1; Some(v as u32) }   // 1 バイト読む
    fn u16(&mut self) -> Option<u32> { Some(self.u8()? | (self.u8()? << 8)) }   // 2 バイト (リトルエンディアン) 読む
    fn u32(&mut self) -> Option<u32> { Some(self.u16()? | (self.u16()? << 16)) }   // 4 バイト (リトルエンディアン) 読む
    fn chars(&mut self, mut cch: u64, mut high: u8, out: &mut Vec<u16>) {   // 文字を cch 個読んで out に足す (high は 1 文字 2 バイトか 1 バイトかの印、続きをまたぐ)
        while cch > 0 {
            let mut s = self.segs.get(self.si).copied();
            if let Some(x) = s
                && self.p >= x.len() {
                    self.si += 1;
                    self.p = 0;
                    s = self.segs.get(self.si).copied();
                    let Some(y) = s else { break };
                    high = y.get(self.p).map_or(0, |b| b & 1);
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
/// XLUnicodeString (長さ 2 バイト) / ShortXLUnicodeString (長さ 1 バイト)。読めなければ None (TypeScript では FormatError)
fn biff_string(d: &[u8], off: usize, short: bool, conts: &[&[u8]]) -> Option<Vec<u16>> {
    let mut segs = vec![if off <= d.len() { &d[off..] } else { &d[d.len()..] }];
    segs.extend_from_slice(conts);
    let mut r = Seg { segs, si: 0, p: 0 };
    let cch = if short { r.u8()? } else { r.u16()? };
    let flags = r.u8()?;
    if flags & 8 != 0 { r.u16()?; }
    if flags & 4 != 0 { r.u32()?; }
    let mut s = Vec::new();
    r.chars(cch as u64, (flags & 1) as u8, &mut s);
    Some(s)
}
/// BIFF5 の文字 (長さ 1 か 2 バイトの後にコードページの文字。office-core/excel/reader.ts の biff5Reader と同じく、外は空・0)
fn biff5_bytes(d: &[u8], off: usize, short: bool) -> &[u8] {
    let at = |i: usize| d.get(i).map(|&b| b as usize);
    let n = if short { at(off) } else { Some(at(off).unwrap_or(0) | (at(off + 1).unwrap_or(0) << 8)) };
    let p = off + if short { 1 } else { 2 };
    let Some(n) = n else { return &d[d.len()..] };
    let s = p.min(d.len());
    let e = d.len().min(p + n);
    if e <= s { &d[s..s] } else { &d[s..e] }
}
/// 文字を置き場に入れて位置を返す (4 バイトの長さ + 中身)
fn put_bytes(blob: &mut Vec<u8>, b: &[u8]) -> f64 { let off = blob.len(); blob.extend_from_slice(&(b.len() as u32).to_le_bytes()); blob.extend_from_slice(b); off as f64 }
fn put_u16(blob: &mut Vec<u8>, s: &[u16]) -> f64 {   // UTF-16 の文字列を長さ付きで blob に足し、その先頭の位置を返す
    let off = blob.len();
    blob.extend_from_slice(&((s.len() * 2) as u32).to_le_bytes());
    for c in s { blob.extend_from_slice(&c.to_le_bytes()); }
    off as f64
}
/// TXO の本文: 続きごとに頭の 1 バイトが文字の幅 (0 は 1 バイト、1 は UTF-16)。改行 CR LF・CR は LF に
fn txo_text(cch: usize, conts: &[&[u8]]) -> Vec<u16> {
    let mut out: Vec<u16> = Vec::new();
    for seg in conts {
        if out.len() >= cch || seg.is_empty() { break; }
        let wide = seg[0] & 1 != 0;
        let n = (cch - out.len()).min((seg.len() - 1) / if wide { 2 } else { 1 });
        let b = &seg[1..1 + n * if wide { 2 } else { 1 }];
        if wide { push_utf16(&mut out, b); } else { out.extend(b.iter().map(|&x| x as u16)); }
    }
    let mut r = Vec::with_capacity(out.len());
    let mut i = 0;
    while i < out.len() {
        if out[i] == 13 { r.push(10); if i + 1 < out.len() && out[i + 1] == 10 { i += 1; } } else { r.push(out[i]); }
        i += 1;
    }
    r
}
/// HLINK: URL の付いたリンクの URL (office-core/excel/reader.ts の readBiffLink の読む所。読めなければ None、URL が無ければ Some(None))
fn hlink_url(d: &[u8]) -> Option<Option<Vec<u16>>> {
    let u32at = |o: u64| -> Option<u64> { if o + 4 > d.len() as u64 { None } else { let o = o as usize; Some(u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as u64) } };
    let mut p: u64 = 8 + 16 + 4;
    let flags = u32at(p)?;
    p += 4;
    if flags & 0x10 != 0 { let n = u32at(p)?; p += 4 + n * 2; }   // 表示名
    if flags & 0x80 != 0 { let n = u32at(p)?; p += 4 + n * 2; }   // フレーム名
    if flags & 1 == 0 { return Some(None); }
    let sub = |a: u64, e: u64| { let l = d.len() as u64; let (a, e) = (a.min(l) as usize, e.min(l) as usize); if e > a { &d[a..e] } else { &d[a..a] } };
    let mut u = Vec::new();
    if flags & 0x100 != 0 {
        let n = u32at(p)?;
        push_utf16(&mut u, sub(p + 4, p + 4 + n * 2));
    } else {
        // URL モニカ (E0C9EA79-F9BA-CE11-8C82-00AA004BA90B)
        let at = |i: u64| if i < d.len() as u64 { Some(d[i as usize]) } else { None };
        if at(p) == Some(0xE0) && at(p + 1) == Some(0xC9) && at(p + 2) == Some(0xEA) && at(p + 3) == Some(0x79) {
            let n = u32at(p + 16)?;
            push_utf16(&mut u, sub(p + 20, p + 20 + n));
        } else { return Some(None); }
    }
    Some(Some(u))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn xls_sheet(data: *const u8, len: usize, start: usize, b5: u32) -> u32 { unsafe {   // シート 1 枚の記録を start から読んで結果を作る
    let u = bytes(data, len);
    let b5 = b5 != 0;
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    let mut blob: Vec<u8> = Vec::new();
    let u16at = |p: usize| (u[p] as u32) | ((u[p + 1] as u32) << 8);
    let mut p = start;
    let (mut first, mut depth) = (true, 0u32);
    let mut pending: Option<(f64, f64, f64)> = None;   // 文字列を返す数式 (直後の STRING に値がある)
    let mut note_obj: i64 = -1;
    let mut note_text: std::collections::HashMap<u32, Vec<u16>> = std::collections::HashMap::new();
    // メモ: (行, 列, 作者, 本文)。同じセルは始めの位置のまま中身を差し替える (JS の Map と同じ)。BIFF5 の続きは最後のメモに足す
    // (BIFF5 の続きは別々に返す: JS がそれぞれをコードページで読んで足すのと同じにするため)
    let mut note_total = 0usize;
    let mut notes: Vec<(f64, f64, Option<Vec<u8>>, Vec<Vec<u8>>)> = Vec::new();
    let mut note_at: std::collections::HashMap<(u32, u32), usize> = std::collections::HashMap::new();   // 注の (行, 列) → 並びの場所 (0.14101: 注の多いシートで並びを毎回探さない)
    let mut last_note: Option<usize> = None;
    while p + 4 <= len {
        let typ = u16at(p);
        let rl = u16at(p + 2) as usize;
        let ds = p + 4;
        let de = len.min(ds + rl);
        let mut q = ds + rl;
        let mut conts: Vec<&[u8]> = Vec::new();
        while q + 4 <= len && u16at(q) == 0x003C {
            let l2 = u16at(q + 2) as usize;
            conts.push(&u[(q + 4).min(len)..len.min(q + 4 + l2)]);
            q += 4 + l2;
        }
        p = q;
        let d = &u[ds.min(len)..de.max(ds.min(len))];
        let n = d.len();
        if first { first = false; if typ != 0x0809 { break; } continue; }
        if typ == 0x0809 { depth += 1; continue; }
        if typ == 0x000A { if depth > 0 { depth -= 1; continue; } break; }
        if depth > 0 { continue; }
        let w = |o: usize| ((d[o] as u32) | ((d[o + 1] as u32) << 8)) as f64;
        let dw = |o: usize| u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]);
        let f8 = |o: usize| { let mut x = [0u8; 8]; x.copy_from_slice(&d[o..o + 8]); f64::from_le_bytes(x) };
        let mut ev = |k: f64, a: f64, b: f64, c: f64, e: f64, f: f64| { out.extend_from_slice(&[k, a, b, c, e, f]); };
        // 文字 (BIFF8 は UTF-16、BIFF5 はコードページのバイト)。BIFF8 で読めなければ None
        let text = |blob: &mut Vec<u8>, off: usize| -> Option<f64> {
            if b5 { Some(put_bytes(blob, biff5_bytes(d, off, false))) } else { biff_string(d, off, false, &conts).map(|s| put_u16(blob, &s)) }
        };
        match typ {
            0x00FD => if n >= 10 { ev(2.0, w(0), w(2), w(4), dw(6) as f64, 0.0) },        // LABELSST
            0x0203 => if n >= 14 { ev(0.0, w(0), w(2), w(4), f8(6), 0.0) },               // NUMBER
            0x027E => if n >= 10 { ev(0.0, w(0), w(2), w(4), rk(dw(6)), 0.0) },           // RK
            0x00BD => if n >= 4 {                                                         // MULRK
                let (r, c0) = (w(0), w(2));
                let m = if n >= 6 { (n - 6) / 6 } else { 0 };
                for i in 0..m { ev(0.0, r, c0 + i as f64, w(4 + i * 6), rk(dw(4 + i * 6 + 2)), 0.0); }
            },
            0x0201 => if n >= 6 { ev(1.0, w(0), w(2), w(4), 0.0, 0.0) },                  // BLANK
            0x00BE => if n >= 4 {                                                         // MULBLANK
                let (r, c0) = (w(0), w(2));
                let m = if n >= 6 { (n - 6) / 2 } else { 0 };
                for i in 0..m { ev(1.0, r, c0 + i as f64, w(4 + i * 2), 0.0, 0.0); }
            },
            0x0205 => if n >= 6 {                                                         // BOOLERR (足りないバイトは JS の undefined と同じに 0)
                let v = if n > 6 { d[6] } else { 0 };
                let e = if n > 7 { d[7] } else { 0 };
                if e != 0 { ev(4.0, w(0), w(2), w(4), v as f64, 0.0) } else { ev(3.0, w(0), w(2), w(4), if v != 0 { 1.0 } else { 0.0 }, 0.0) }
            },
            0x0006 | 0x0406 => if n >= 14 {                                               // FORMULA (計算済みの値だけ)
                let (r, c, s) = (w(0), w(2), w(4));
                if w(12) == 65535.0 {
                    match d[6] {
                        0 => { pending = Some((r, c, s)); ev(5.0, r, c, s, 0.0, 0.0) }
                        1 => ev(3.0, r, c, s, if d[8] != 0 { 1.0 } else { 0.0 }, 0.0),
                        2 => ev(4.0, r, c, s, d[8] as f64, 0.0),
                        _ => ev(6.0, r, c, s, 0.0, 0.0),
                    }
                } else { ev(0.0, r, c, s, f8(6), 0.0) }
            },
            0x0208 => if n >= 16 {                                                        // ROW
                let flags = dw(12);
                ev(10.0, w(0) + 1.0, (w(6) as u32 & 0x7FFF) as f64 / 20.0, (flags & 0x20 != 0) as u8 as f64,
                    if flags & 0x80 != 0 { ((flags >> 16) & 0xFFF) as f64 } else { -1.0 }, 0.0);
            },
            0x007D => if n >= 10 { ev(11.0, w(0) + 1.0, w(2) + 1.0, w(4) / 256.0, (w(8) as u32 & 1) as f64, w(6)) },   // COLINFO
            0x0055 => if n >= 2 { ev(12.0, w(0), 0.0, 0.0, 0.0, 0.0) },                    // DEFCOLWIDTH
            0x0099 => if n >= 2 { ev(13.0, w(0) / 256.0, 0.0, 0.0, 0.0, 0.0) },            // STANDARDWIDTH
            0x0225 => if n >= 4 { ev(14.0, w(2) / 20.0, (w(0) as u32 & 2 != 0) as u8 as f64, 0.0, 0.0, 0.0) },   // DEFAULTROWHEIGHT (2 のビット fDyZero: 既定の行は高さ 0)
            0x00E5 => if n >= 2 {                                                         // MERGEDCELLS
                let m = w(0) as usize;
                let mut i = 0;
                while i < m && 2 + i * 8 + 8 <= n { let o = 2 + i * 8; ev(15.0, w(o) + 1.0, w(o + 2) + 1.0, w(o + 4) + 1.0, w(o + 6) + 1.0, 0.0); i += 1; }
            },
            0x023E => if n >= 2 { let g = w(0) as u32; ev(16.0, (g & 2 != 0) as u8 as f64, (g & 16 != 0) as u8 as f64, (g & 8 != 0) as u8 as f64, 0.0, 0.0) },   // WINDOW2
            0x0041 => if n >= 4 { ev(17.0, w(0), w(2), 0.0, 0.0, 0.0) },                   // PANE
            0x0204 | 0x00D6 => if n >= 6 {                                                // LABEL / RSTRING
                if let Some(t) = text(&mut blob, 6) { ev(7.0, w(0), w(2), w(4), t, 0.0); }
            },
            0x0207 => if let Some((r, c, s)) = pending {                                  // STRING (読めなければ待ったまま)
                if let Some(t) = text(&mut blob, 0) { ev(7.0, r, c, s, t, 0.0); pending = None; }
            },
            0x01B8 => if n >= 32 {                                                        // HLINK
                if let Some(Some(url)) = hlink_url(d) { let t = put_u16(&mut blob, &url); ev(18.0, w(0) + 1.0, w(2) + 1.0, w(4) + 1.0, w(6) + 1.0, t); }
            },
            // セルのメモ。BIFF8 は OBJ (ftCmo の種類 0x19) の後の TXO の続き (CONTINUE) に本文、NOTE がセルと作者と OBJ の番号を持つ。
            // BIFF5 は NOTE が本文を持つ (2048 字ごとに行 0xFFFF の NOTE に続く)
            0x005D => {                                                                   // OBJ
                if b5 { let o = put_bytes(&mut blob, d); ev(21.0, o, 0.0, 0.0, 0.0, 0.0); }   // BIFF5 の図形 (中身は JS が読む)
                note_obj = if !b5 && n >= 8 && w(0) == 0x15 as f64 && w(4) == 0x19 as f64 { w(6) as i64 } else { -1 };
            },
            0x01B6 => {                                                                   // TXO
                if !b5 && note_obj >= 0 && n >= 12 { note_text.insert(note_obj as u32, txo_text(w(10) as usize, &conts)); }
                note_obj = -1;
            },
            0x001C => if n >= 4 {                                                         // NOTE
                let (r, c) = (w(0), w(2));
                if b5 {
                    let t = biff5_bytes(d, 4, false).to_vec();
                    if r == 65535.0 { if let Some(i) = last_note { notes[i].3.push(t); } }
                    else {
                        let key = (r + 1.0, c + 1.0);
                        let i = match note_at.get(&(key.0 as u32, key.1 as u32)) { Some(&i) => { notes[i] = (key.0, key.1, None, vec![t]); i } None => { note_at.insert((key.0 as u32, key.1 as u32), notes.len()); notes.push((key.0, key.1, None, vec![t])); notes.len() - 1 } };
                        last_note = Some(i);
                    }
                } else if n >= 8 {
                    let id = w(6) as u32;
                    let author = if n > 10 { match biff_string(d, 8, false, &[]) { Some(a) => Some(a), None => continue } } else { Some(Vec::new()) };
                    note_total = note_total.saturating_add(note_text.get(&id).map_or(0, |v| v.len() * 2));
                    let tb: Vec<u8> = note_text.get(&id).filter(|_| note_total <= 64 << 20 /* 【追加】同じ本文を指す注の写しは合わせて 64 MiB まで */).map_or_default(|v| v.iter().flat_map(|c| c.to_le_bytes()).collect());
                    let ab: Vec<u8> = author.unwrap_or_default().iter().flat_map(|c| c.to_le_bytes()).collect();
                    let key = (r + 1.0, c + 1.0);
                    match note_at.get(&(key.0 as u32, key.1 as u32)) { Some(&i) => notes[i] = (key.0, key.1, Some(ab), vec![tb]), None => { note_at.insert((key.0 as u32, key.1 as u32), notes.len()); notes.push((key.0, key.1, Some(ab), vec![tb])) } }
                }
            },
            _ => {}
        }
    }
    for (r, c, a, t) in &notes {
        let ar = match a { Some(a) => put_bytes(&mut blob, a), None => -1.0 };
        let tr = put_bytes(&mut blob, &t[0]);
        out.extend_from_slice(&[19.0, *r, *c, ar, tr, 0.0]);
        for part in &t[1..] { let pr = put_bytes(&mut blob, part); out.extend_from_slice(&[20.0, pr, 0.0, 0.0, 0.0, 0.0]); }
    }
    set_result(blob);
    out.len() as u32
}}

// RK の値 (詰めた数)。2 のビットで整数か浮動小数点か、1 のビットで 100 で割るか (office-core/excel/reader.ts の decodeRk と同じ)
fn rk(v: u32) -> f64 {
    let x = if v & 2 != 0 { ((v as i32) >> 2) as f64 } else { f64::from_bits(((v & 0xFFFF_FFFC) as u64) << 32) };
    if v & 1 != 0 { x / 100.0 } else { x }
}
