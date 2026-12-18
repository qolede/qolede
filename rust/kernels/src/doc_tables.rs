// 【追加 0.9830】Word 97-2003 と Word 6.0 / 95 の表の流れの中の表: 書体の名前 (SttbfFfn。Word 6.0 / 95 は WordDocument の中の FFN)、
// スタイル (STSH)、箇条書き・段落番号 (PlfLst と後ろに並ぶ LVL、PlfLfo)。0.9829 までは doc.ts の readDoc の中の TypeScript
// (tests/unit/ref/doc-ts.ts に凍結) で、読み方は同じ。文字はコードページで読む前のバイト (Word 6.0 / 95) か 16 ビットの単位
// (Word 97。対にならないサロゲートもそのまま) で RESULT に並べ、JS が文字にする。
use crate::{bytes, set_result};

struct Oob;
type R<T> = Result<T, Oob>;
fn u16_at(b: &[u8], o: f64) -> R<f64> {
    if !(o >= 0.0) || o + 2.0 > b.len() as f64 { return Err(Oob); }
    let o = o as usize;
    Ok(u16::from_le_bytes([b[o], b[o + 1]]) as f64)
}
fn i32_at(b: &[u8], o: f64) -> R<f64> {
    if !(o >= 0.0) || o + 4.0 > b.len() as f64 { return Err(Oob); }
    let o = o as usize;
    Ok(i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64)
}
fn u32_at(b: &[u8], o: f64) -> R<f64> {
    if !(o >= 0.0) || o + 4.0 > b.len() as f64 { return Err(Oob); }
    let o = o as usize;
    Ok(u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64)
}
/// JS の tbl[o] (外は undefined = None)
fn byte(b: &[u8], o: f64) -> Option<f64> { if o >= 0.0 && o < b.len() as f64 { Some(b[o as usize] as f64) } else { None } }

/// 【追加 0.9830】Word 6.0 / 95 の書体の表 (全体の大きさ 2 バイトの後に、長さ 1 バイト・文字セット (4 バイト目)・名前 (6 バイト目から NUL まで))。
/// 出力: OUT_F64 = [書体の数, (文字セット, 名前の位置, 長さ) …]、名前のバイトは RESULT。戻り値: 0、-1 = 表の頭がファイルの外
#[no_mangle]
pub unsafe extern "C" fn doc_ffn6(ptr: *const u8, len: usize, fc: f64, lcb: f64) -> i32 {
    let wd = bytes(ptr, len);
    let Ok(total) = u16_at(wd, fc) else { return -1 };
    let end = (len as f64).min(fc + lcb.min(if total != 0.0 { total } else { lcb }));
    let mut out = vec![0.0];
    let mut blob: Vec<u8> = Vec::new();
    let mut q = fc + 2.0;
    while q + 6.0 < end {
        let qi = q as usize;
        let l = wd[qi] as f64 + 1.0;
        let lim = end.min(q + l);
        let mut z = q + 6.0;
        while z < lim && wd[z as usize] != 0 { z += 1.0; }
        out.extend_from_slice(&[wd[qi + 4] as f64, blob.len() as f64, z - (q + 6.0)]);
        blob.extend_from_slice(&wd[qi + 6..z as usize]);
        out[0] += 1.0;
        q += l;
    }
    *std::ptr::addr_of_mut!(crate::OUT_F64) = out;
    set_result(blob);
    0
}

/// 書式の指定の並び (Word 97) の中の書体の番号 (欧文 0x4A4F・その他 0x4A51) を、名前のある書体で後のものが勝つように選ぶ
/// (doc_sprm.rs の読み方と同じ。並びの終わりは表の長さで抑える)
fn lvl_font(b: &[u8], s: f64, e: f64, named: &[bool]) -> f64 {
    let end = (e.max(0.0) as usize).min(b.len());
    let mut p = s.max(0.0) as usize;
    let mut font = -1.0;
    while p + 2 <= end {
        let sprm = u16::from_le_bytes([b[p], b[p + 1]]);
        p += 2;
        let len: i64 = match sprm >> 13 {
            0 | 1 => 1, 2 | 4 | 5 => 2, 3 => 4, 7 => 3,
            _ => {
                if sprm == 0xD608 || sprm == 0xD606 { if p + 2 > end { break; } let l = u16::from_le_bytes([b[p], b[p + 1]]) as i64 - 1; p += 2; l }
                else { if p >= end { break; } let l = b[p] as i64; p += 1; l }
            }
        };
        if len < 0 || p + len as usize > end { break; }
        if sprm == 0x4A4F || sprm == 0x4A51 {
            let i = u16::from_le_bytes([b[p], b[p + 1]]) as usize;
            if named.get(i).copied().unwrap_or(false) { font = i as f64; }
        }
        p += len as usize;
    }
    font
}

/// 書体 (Word 97 だけ)・スタイル・箇条書きの表を読む (mode: 1 = Word 6.0 / 95、2 = 日本語などの Word 95、16 = スタイルの書式の指定も指図に)。位置と長さは FIB の値 (箇条書きの表を読まないときは pl_fc を NaN)。
/// 出力: OUT_F64 = [書体の数, 既定の書体 3 つ, スタイルの数, 箇条書きの数, LFO の数, 箇条書きの表が途中で読めなかったか]、続けて
///   書体 (名前の位置, 長さ)、スタイル (あるか, sti, stk, base, 名前の位置, 長さ, 段落の書式の始め・終わり, 文字の書式の始め・終わり (無ければ NaN))、
///   箇条書き (lsid, 段の数, 段 × (始めの番号, 番号の書式, 後ろの文字, 番号の文字の位置, 長さ, 書体の番号 (無ければ -1), 段落の書式の始め・終わり))、
///   LFO の lsid。位置と長さは RESULT のバイト。戻り値: 0、-1 = 表の外を読もうとした (TypeScript では DataView の RangeError)
#[no_mangle]
pub unsafe extern "C" fn doc_tables(ptr: *const u8, len: usize, mode: u32, ff_fc: f64, ff_lcb: f64, st_fc: f64, st_lcb: f64,
    pl_fc: f64, pl_lcb: f64, pf_fc: f64, pf_lcb: f64) -> i32 {
    let t = bytes(ptr, len);
    let w6 = mode & 1 != 0;
    let mut blob: Vec<u8> = Vec::new();
    let r = (|| -> R<Vec<f64>> {
        let mut head = vec![0.0; 9];
        let mut fonts: Vec<f64> = Vec::new();
        let mut named: Vec<bool> = Vec::new();
        // ---- 書体の名前 (Word 97) ----
        if !w6 && ff_lcb > 4.0 {
            let mut q = ff_fc;
            let cnt = u16_at(t, q)?;
            q += 4.0;
            let mut i = 0.0;
            while i < cnt && q < ff_fc + ff_lcb {
                let off = blob.len();
                let Some(l) = byte(t, q) else { fonts.extend_from_slice(&[off as f64, 0.0]); named.push(false); break; };
                let l = l + 1.0;
                let mut k = q + 40.0;
                while k + 1.0 < q + l {
                    let c = u16_at(t, k)?;
                    if c == 0.0 { break; }
                    blob.extend_from_slice(&(c as u16).to_le_bytes());
                    k += 2.0;
                }
                fonts.extend_from_slice(&[off as f64, (blob.len() - off) as f64]);
                named.push(blob.len() > off);
                q += l;
                i += 1.0;
            }
        }
        head[0] = (fonts.len() / 2) as f64;
        // ---- スタイル ----
        let mut styles: Vec<f64> = Vec::new();
        let mut style_rng: Vec<(f64, f64)> = Vec::new();   // 【追加 0.9831】書式の指定を指図にする所
        let mut def = [0.0; 3];
        let mut nst = 0.0;
        if st_lcb > 4.0 {
            let cb_stshi = u16_at(t, st_fc)?;
            let cstd = u16_at(t, st_fc + 2.0)?;
            let cb_base = u16_at(t, st_fc + 4.0)?;
            if w6 && cb_stshi >= 14.0 { let f = u16_at(t, st_fc + 14.0)?; def = [f, f, f]; }
            else if cb_stshi >= 18.0 { def = [u16_at(t, st_fc + 14.0)?, u16_at(t, st_fc + 16.0)?, u16_at(t, st_fc + 18.0)?]; }
            let mut q = st_fc + 2.0 + cb_stshi;
            let mut i = 0.0;
            while i < cstd && q + 2.0 <= st_fc + st_lcb {
                let cb = u16_at(t, q)?;
                let s0 = q + 2.0;
                q = s0 + cb;
                i += 1.0;
                nst += 1.0;
                const NULL: [f64; 10] = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, f64::NAN, f64::NAN, f64::NAN, f64::NAN];
                if cb == 0.0 { styles.extend_from_slice(&NULL); continue; }
                let mark = blob.len();
                let one = (|| -> R<[f64; 10]> {
                    let (w0, w1, w2) = (u16_at(t, s0)? as u32, u16_at(t, s0 + 2.0)? as u32, u16_at(t, s0 + 4.0)? as u32);
                    let (sti, stk, base, cupx) = (w0 & 0x0FFF, w1 & 0x000F, w1 >> 4, w2 & 0x000F);
                    let mut r = s0 + cb_base;
                    let off = blob.len();
                    if w6 {
                        // 名前は長さ 1 バイト + コードページの文字 + NUL。後ろの UPX は偶数の位置から
                        match byte(t, r) {
                            Some(cch) => {
                                let a = ((r + 1.0) as usize).min(len);
                                let e = ((r + 1.0 + cch) as usize).min(len).max(a);
                                blob.extend_from_slice(&t[a..e]);
                                r += 1.0 + cch + 1.0;
                                if (r - s0) as i64 & 1 != 0 { r += 1.0; }
                            }
                            None => r = f64::NAN,   // 外: 名前は空、UPX は無い
                        }
                    } else {
                        let cch = u16_at(t, r)?;
                        let mut k = 0.0;
                        while k < cch { blob.extend_from_slice(&(u16_at(t, r + 2.0 + k * 2.0)? as u16).to_le_bytes()); k += 1.0; }
                        r += 2.0 + cch * 2.0 + 2.0;
                    }
                    let nlen = (blob.len() - off) as f64;
                    let mut upx: Vec<(f64, f64)> = Vec::new();
                    let mut k = 0;
                    while k < cupx && r + 2.0 <= q {
                        let cbu = u16_at(t, r)?;
                        upx.push((r + 2.0, r + 2.0 + cbu));
                        r += 2.0 + cbu + (cbu as u32 & 1) as f64;
                        k += 1;
                    }
                    let (mut pap, mut chp) = ((f64::NAN, f64::NAN), (f64::NAN, f64::NAN));
                    if stk == 1 { if let Some(u) = upx.first() { pap = (u.0 + 2.0, u.1); } if let Some(u) = upx.get(1) { chp = *u; } }
                    else if stk == 2 { if let Some(u) = upx.first() { chp = *u; } }
                    Ok([1.0, sti as f64, stk as f64, base as f64, off as f64, nlen, pap.0, pap.1, chp.0, chp.1])
                })();
                match one {
                    Ok(v) => {
                        if !v[6].is_nan() { style_rng.push((v[6], v[7])); }
                        if !v[8].is_nan() { style_rng.push((v[8], v[9])); }
                        styles.extend_from_slice(&v);
                    }
                    Err(_) => { blob.truncate(mark); styles.extend_from_slice(&NULL); }
                }
            }
        }
        head[1] = def[0]; head[2] = def[1]; head[3] = def[2];
        head[4] = nst;
        // ---- 箇条書き・段落番号 (Word 97) ----
        let mut lists: Vec<f64> = Vec::new();
        let mut lfo: Vec<f64> = Vec::new();
        let (mut nl, mut err) = (0.0, false);
        if !w6 && !pl_fc.is_nan() {
            let end = len as f64;   // 段の書式 (LVL) は PlfLst の範囲の外、すぐ後ろに並ぶ
            let r = (|| -> R<()> {
                if pl_lcb >= 2.0 && pl_fc + pl_lcb <= end {
                    let c_lst = u16_at(t, pl_fc)?;
                    let mut q = pl_fc + 2.0 + c_lst * 28.0;
                    let mut i = 0.0;
                    while i < c_lst && q < end && pl_fc + 2.0 + i * 28.0 + 28.0 <= end {
                        let o = pl_fc + 2.0 + i * 28.0;
                        let lsid = i32_at(t, o)?;
                        let simple = t[(o + 26.0) as usize] & 1 != 0;
                        let mut lv: Vec<f64> = Vec::new();
                        let mut k = 0;
                        while k < (if simple { 1 } else { 9 }) && q + 28.0 <= end {
                            let qi = q as usize;
                            let start = i32_at(t, q)?;
                            let (nfc, follow) = (t[qi + 4] as f64, t[qi + 15] as f64);
                            let (cb_chpx, cb_papx) = (t[qi + 24] as f64, t[qi + 25] as f64);
                            let cs = q + 28.0 + cb_papx;
                            let ce = cs + cb_chpx;
                            let font = lvl_font(t, cs, ce, &named);
                            let cch = u16_at(t, ce)?;
                            let off = blob.len();
                            let mut c = 0.0;
                            while c < cch && ce + 2.0 + c * 2.0 + 2.0 <= end { blob.extend_from_slice(&(u16_at(t, ce + 2.0 + c * 2.0)? as u16).to_le_bytes()); c += 1.0; }
                            lv.extend_from_slice(&[start, nfc, follow, off as f64, (blob.len() - off) as f64, font,
                                if cb_papx != 0.0 { q + 28.0 } else { f64::NAN }, if cb_papx != 0.0 { q + 28.0 + cb_papx } else { f64::NAN }]);
                            q = ce + 2.0 + cch * 2.0;
                            k += 1;
                        }
                        lists.extend_from_slice(&[lsid, (lv.len() / 8) as f64]);
                        lists.extend_from_slice(&lv);
                        nl += 1.0;
                        i += 1.0;
                    }
                }
                if pf_lcb >= 4.0 && pf_fc + pf_lcb <= end {
                    let n = u32_at(t, pf_fc)?.min(((pf_lcb - 4.0) / 16.0).floor());
                    let mut i = 0.0;
                    while i < n { lfo.push(i32_at(t, pf_fc + 4.0 + i * 16.0)?); i += 1.0; }
                }
                Ok(())
            })();
            if r.is_err() { err = true; }
        }
        head[5] = nl;
        head[6] = lfo.len() as f64;
        head[7] = err as u8 as f64;
        head.truncate(8);
        let mut out = head;
        out.extend_from_slice(&fonts);
        out.extend_from_slice(&styles);
        out.extend_from_slice(&lists);
        out.extend_from_slice(&lfo);
        // 【追加 0.9831】mode に 16 があれば、スタイルの書式の指定 (段落・文字の順) を指図にしたもの ([数, 指図 × 4 …] を順に)
        if mode & 16 != 0 {
            let sm = mode & 3;
            for (a, b) in style_rng {
                let l = len as f64;
                let lo = a.clamp(0.0, l).floor() as usize;
                let hi = (b.clamp(0.0, l).floor() as usize).max(lo);
                crate::doc_sprm::ops_into(t, lo, hi, sm, 0.0, &mut out);
            }
        }
        Ok(out)
    })();
    match r {
        Ok(out) => { *std::ptr::addr_of_mut!(crate::OUT_F64) = out; set_result(blob); 0 }
        Err(_) => -1,
    }
}
