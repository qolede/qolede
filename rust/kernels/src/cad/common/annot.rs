//! 【追加 0.10855】DXF と DWG で分け合う注記の読み (src/cad-engine/common/annot.ts と対になる所)。
//!   今は MTEXT の段組みの読み (annot.ts の mtextColumnsOf の前半)。入力は群コードと値のバイト列の組の並び、出力は f64 の並び。
//!   DWG の読みも Rust に移したら、同じ関数を使う (DWG のビット読みのスレッドとの約束)。

use crate::cad::dxf::doc::{parse_float, parse_int_auto, trim};

struct Cols { ty: f64, count: f64, width: f64, gutter: f64, auto: bool, reversed: Option<bool>, heights: Vec<f64>, def_h: f64, seen: bool }   // 読みながらためる段組みの設定
impl Cols {
    fn put(&mut self, code: i32, v: f64) {   // 群コード 1 つの値を段組みの設定に入れる (有限の数だけ)
        if !v.is_finite() { return; }
        match code {
            75 => { self.ty = v; self.seen = true; }
            76 => self.count = v,
            78 => self.reversed = Some(v != 0.0),
            79 => self.auto = v != 0.0,
            48 => self.width = v,
            49 => self.gutter = v,
            50 => self.heights.push(v),
            46 => self.def_h = v,
            _ => {}
        }
    }
}
/// MTEXT の段組み (R2007 以降の 75・76・78・79・48・49・50 の並び、R2018 からの 101 の埋め込みの物の 71〜74・44・45・46・41、
///   R2000 の拡張データ ACAD_MTEXT_COLUMN_INFO_BEGIN・ACAD_MTEXT_DEFINED_HEIGHT_BEGIN の「1070 番号・値」) と図形の高さ 46、
///   続きの段の MTEXT (ACAD_MTEXT_COLUMNS_BEGIN の 1005) を読む。out に
///   [段組みがあるか, 種類, 数, 幅, 間, 逆向きを書いたか, 逆向きか, 高さ自動か, 図形の高さ (NaN = 無し), 高さの数, 高さ…, 1005 の数, 1005 の位置…] を足す。
///   def_h0 は DWG の図形が持つ決めた高さ (DXF は NaN)
pub(crate) fn mtext_cols(codes: &[(i32, &[u8])], def_h0: f64, out: &mut Vec<f64>) {   // 群コードの並びから MTEXT の段組みを読む (答えの並びは上の説明)
    let mut c = Cols { ty: 0.0, count: 0.0, width: 0.0, gutter: 0.0, auto: false, reversed: None, heights: Vec::new(), def_h: def_h0, seen: false };
    let n = codes.len();
    let (mut after75, mut h_count) = (false, false);
    let mut i = 0;
    while i < n {
        let (code, val) = codes[i];
        if code == 101 {
            // R2018 からの埋め込みの物 (101 Embedded Object): 71 種類・72 段の数・44 段の幅・45 間・73 高さ自動・74 逆向き・41 段の高さ・46 段ごとの高さ
            if c.seen { break; }
            let mut k = i + 1;
            while k < n && codes[k].0 != 1001 {
                let v = parse_float(codes[k].1);
                if v.is_finite() {
                    match codes[k].0 {
                        71 => { c.ty = v; c.seen = true; }
                        72 => c.count = v,
                        44 => c.width = v,
                        45 => c.gutter = v,
                        73 => c.auto = v != 0.0,
                        74 => c.reversed = Some(v != 0.0),
                        46 => c.heights.push(v),
                        41 if v > 0.0 && !(c.def_h > 0.0) => c.def_h = v,
                        _ => {}
                    }
                }
                k += 1;
            }
            break;
        }
        if code == 1000 && { let t = trim(val); t == b"ACAD_MTEXT_COLUMN_INFO_BEGIN" || t == b"ACAD_MTEXT_DEFINED_HEIGHT_BEGIN" } {
            let mut k = i + 1;
            while k + 1 < n && codes[k].0 != 1000 && codes[k].0 != 1001 {
                if codes[k].0 != 1070 { break; }
                let num = parse_int_auto(trim(codes[k].1));
                if num == 50.0 && codes[k + 1].0 == 1070 {   // 段の高さの数 (後ろに 1040 の高さが続く)
                    k += 2;
                    while k < n && codes[k].0 == 1040 { c.put(50, parse_float(codes[k].1)); k += 1; }
                    k -= 2;
                } else if num.is_finite() && num == (num as i32) as f64 {
                    c.put(num as i32, parse_float(codes[k + 1].1));
                }
                k += 2;
            }
            i += 1;
            continue;
        }
        if code == 46 { c.def_h = parse_float(val); }
        if code == 75 { after75 = true; }
        // 50 は最初が段の高さの数、その後ろが高さ
        if after75 && code == 50 && !h_count { h_count = true; i += 1; continue; }
        if after75 && matches!(code, 75 | 76 | 78 | 79 | 48 | 49 | 50) { c.put(code, parse_float(val)); }
        i += 1;
    }
    let b = |x: bool| if x { 1.0 } else { 0.0 };
    out.extend_from_slice(&[b(c.seen), c.ty, c.count, c.width, c.gutter, b(c.reversed.is_some()), b(c.reversed == Some(true)), b(c.auto), c.def_h, c.heights.len() as f64]);
    out.extend_from_slice(&c.heights);
    // 続きの段の MTEXT (ACAD_MTEXT_COLUMNS_BEGIN の後の 1005)
    let at = out.len();
    out.push(0.0);
    for i in 0..n {
        if codes[i].0 != 1000 || trim(codes[i].1) != b"ACAD_MTEXT_COLUMNS_BEGIN" { continue; }
        let mut k = i + 1;
        while k < n && codes[k].0 != 1000 && codes[k].0 != 1001 { if codes[k].0 == 1005 { out.push(k as f64); } k += 1; }
    }
    out[at] = (out.len() - at - 1) as f64;
}

/// 【追加 0.11142】DWG の拡張データから段組みを読む入口 (annot.ts の mtextColumnsOf)。入力は組ごとに
///   [群コード i32, 値のバイト数 u32, 値の UTF-8] の並び (cnt 組)。出力は mtext_cols と同じ並びを OUT_F64 に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_mtext_cols(ptr: *const u8, n: usize, cnt: usize, def_h0: f64) { unsafe {
    let b = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let mut pairs: Vec<(i32, &[u8])> = Vec::with_capacity(cnt);
    let mut p = 0usize;
    for _ in 0..cnt {
        if p + 8 > b.len() { break; }
        let code = i32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]);
        let len = u32::from_le_bytes([b[p + 4], b[p + 5], b[p + 6], b[p + 7]]) as usize;
        p += 8;
        let e = (p + len).min(b.len());
        pairs.push((code, &b[p..e]));
        p = e;
    }
    let mut out = Vec::new();
    mtext_cols(&pairs, def_h0, &mut out);
    crate::OUT_F64 = out;
}}
