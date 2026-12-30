// 【追加 0.11461】DWG の R2004 形式 (R2004・R2010 以降) の区画の表から、名前を指定した区画をページから組み立てる読み
//   (区画の表・暗号の印・ページの表で位置を引く・2 度目のページを飛ばす・LZ77 の展開と大きさの確かめ・図形の区画の壊れたページを 0 で埋める・
//   大きさの上限・ページを始まりの位置に置く)。0.11411 までの src/cad-engine/dwg/helpers.ts の readR2004DataSections を写した
//   (写しは tests/unit/ref/dwg-r2004-secs-ts.ts)。TS は知らせを出して区画を受け取るだけ。
use crate::cad::dwg::maps::{assemble_len, sec_map};
use crate::cad::dwg::r2007::sub;

/// 誤り (TS が投げる): 1 区画の表のページの数が正しくない (FormatError)、2 表が 4 バイトに足りない (RangeError)、3 暗号化 (UserError)、
/// 4 ページが見つからない、5 展開後の大きさの記録が正しくない、6 圧縮データが途中で終わっている、7 区画が大きすぎる (いずれも FormatError)
const E_PAGE: i32 = 4;
const E_DEC_SIZE: i32 = 5;
const E_DEC_CUT: i32 = 6;
const E_BIG: i32 = 7;

/// DwgDecompressor.decompress (大きさの確かめ・LZ77)。写す元が先頭より前を指した回数を warns に足す
fn decompress(c: &[u8], dec: f64, max: f64, warns: &mut usize) -> Result<Vec<u8>, i32> {
    if !(dec >= 0.0) || dec > max || dec > c.len() as f64 * 1024.0 + 65536.0 { return Err(E_DEC_SIZE); }
    crate::cad::dwg::pages::lz77(c, dec as usize, warns).map_err(|_| E_DEC_CUT)
}

/// p = ファイル、mp = 区画の表 (展開済み)、pg = (ページの番号, 位置) × npg (ページの表。同じ番号は後ろが勝つ)、
/// want = 欲しい区画の名前 (UTF-16、名前ごとに NUL で終える)、max = DWG_SECTION_BYTES。
/// OUT_F64 = 起きた順の記録 (種類, a, b) の並び: 0 = 区画ができた (want の何番目, 長さ。中身は RESULT に続けて置く)、
/// 1 = 写す元が先頭より前を指した (回数)、2 = 図形の区画の壊れたページを 0 で埋めた (始まりの位置, 誤り 5 か 6)。返すのは 0 か誤り
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2004_secs(p: *const u8, n: usize, mp: *const u8, mn: usize, pg: *const f64, npg: usize, want: *const u16, nw: usize, max: f64) -> i32 { unsafe {
    let f = crate::bytes(p, n);
    let m = crate::bytes(mp, mn);
    let pages = if npg == 0 { &[][..] } else { std::slice::from_raw_parts(pg, npg * 2) };
    let want = if nw == 0 { &[][..] } else { std::slice::from_raw_parts(want, nw) };
    let mut names: Vec<&[u16]> = want.split(|&c| c == 0).collect();
    names.pop();   // 名前ごとに NUL で終える (最後の NUL の後ろの空は名前でない)
    const OBJECTS: &[u8] = b"AcDb:AcDbObjects";
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let mut res: Vec<u8> = Vec::new();
    let (st, secs) = sec_map(m);
    let r = (|| {
        if st == 2 { return Err(2); }
        for s in &secs {
            let Some(w) = names.iter().position(|x| *x == &s.name[..]) else { continue };
            if s.enc == 1.0 { return Err(3); }
            let objects = s.name.len() == OBJECTS.len() && s.name.iter().zip(OBJECTS).all(|(a, b)| *a == *b as u16);
            let mut bufs: Vec<(Vec<u8>, f64)> = Vec::new();
            let mut used: Vec<f64> = Vec::new();
            let mut total = 0.0f64;
            for q in &s.pages {
                let (id, d_size, start) = (q[0], q[1], q[2]);
                let Some(addr) = pages.as_chunks::<2>().0.iter().rev().find(|e| e[0] == id).map(|e| e[1]) else { return Err(E_PAGE) };
                if used.contains(&id) { continue; }
                used.push(id);
                let (a, b) = sub(f.len(), addr + 32.0, Some(addr + 32.0 + d_size.max(0.0)));
                let c = &f[a..b];
                let d = if s.comp == 2.0 {
                    let mut warns = 0usize;
                    let r = decompress(c, s.max_dec, max, &mut warns);
                    if warns > 0 { o.extend_from_slice(&[1.0, warns as f64, 0.0]); }
                    match r {
                        Ok(v) => v,
                        Err(e) => {
                            if !objects || !(s.max_dec > 0.0 && s.max_dec <= 1048576.0) { return Err(e); }
                            o.extend_from_slice(&[2.0, start, e as f64]);
                            vec![0u8; s.max_dec as usize]
                        }
                    }
                } else { c.to_vec() };
                total += d.len() as f64;
                if total > max { return Err(E_BIG); }
                bufs.push((d, start));
            }
            // 前の TS の DwgHelpers.assemblePages
            let a: Vec<f64> = bufs.iter().flat_map(|(d, st)| [*st, d.len() as f64]).collect();
            let len = assemble_len(&a, s.size, max);
            let before = res.len();
            if len < 0.0 { for (d, _) in &bufs { res.extend_from_slice(d); } } else {
                res.resize(before + len as usize, 0);
                let out = &mut res[before..];
                for (d, st) in &bufs {
                    if *st < len { let (s0, t0) = sub(d.len(), 0.0, Some(len - st)); out[*st as usize..*st as usize + (t0 - s0)].copy_from_slice(&d[s0..t0]); }
                }
            }
            o.extend_from_slice(&[0.0, w as f64, (res.len() - before) as f64]);
        }
        if st == 1 { return Err(1); }
        Ok(())
    })();
    crate::set_result(res);
    match r { Ok(()) => 0, Err(e) => e }
}}
