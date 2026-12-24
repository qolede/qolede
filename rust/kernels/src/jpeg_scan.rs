// 【追加 0.11256】JPEG の区画の切り分けと、信憑性確認・改ざん検知値 (DCPMI) の拾い出し (src/app/delivery/photo-auth.ts の scanJpeg・dcpmiHashes)。
// 0.11255 までの TypeScript は tests/unit/ref/photo-auth-11256-ts.ts に凍結し、wasm-kernels-11256 が同じ結果かを比べる。
// 写真は大きいので、TypeScript は頭の一部だけ (prefix) を渡し、足りなければ (戻り値 2) 長くして呼び直す。ファイルの本当の長さ total で限りの判定をする。
use crate::{bytes, set_result, OUT_F64};

/// 頭から区画を辿る (scanJpeg)。p は頭の n バイト、total はファイルの長さ。
/// 戻り値 0 = JPEG として読めない、1 = 読めた、2 = 頭が足りない (もっと長く渡す)。
/// 読めたとき F64 = [SOS の位置 (無ければ -1), APPn の数, ごとに (印, 本体の始め, 本体の長さ)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpeg_scan(p: *const u8, n: usize, total: usize) -> i32 { unsafe {
    let d = bytes(p, n);
    if total < 4 { return 0; }
    // 範囲外 (頭に届かない) は None
    let at = |i: usize| -> Option<u8> { if i < d.len() { Some(d[i]) } else { None } };
    macro_rules! g { ($i:expr) => { match at($i) { Some(v) => v, None => return 2 } } }
    if g!(0) != 0xFF || g!(1) != 0xD8 { return 0; }
    let mut sos: f64 = -1.0;
    let mut segs: Vec<f64> = Vec::new();
    let mut cnt = 0.0;
    let mut off = 2usize;
    while off + 4 <= total {
        if g!(off) != 0xFF { break; }
        let m = g!(off + 1);
        if m == 0xFF { off += 1; continue; }
        if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) { off += 2; continue; }
        if m == 0xDA { sos = off as f64; break; }
        if m == 0xD9 { break; }
        let len = ((g!(off + 2) as usize) << 8) | g!(off + 3) as usize;
        if len < 2 || off + 2 + len > total { break; }
        if (0xE0..=0xEF).contains(&m) { segs.push(m as f64); segs.push((off + 4) as f64); segs.push((len - 2) as f64); cnt += 1.0; }
        off += 2 + len;
    }
    let mut out = vec![sos, cnt];
    out.extend(segs);
    OUT_F64 = out;
    1
}}

/// 区画の並びから最初に値の入った DCPMI の区画を探す (dcpmiHashes)。入力は 区画ごとに [印 1 バイト][長さ 4 バイト (小さい桁が先)][本体]。
/// F64 = [見つかったか, 区画の番号 (APPn の n、無ければ -1)]、RESULT = 画像の値 + NUL + 撮影日時の値 (無ければ空)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcpmi_hashes(p: *const u8, n: usize) { unsafe {
    let d = bytes(p, n);
    let hex = |c: u8| c.is_ascii_digit() || (b'A'..=b'F').contains(&c) || (b'a'..=b'f').contains(&c);
    let mut first: Option<(u8, Vec<String>)> = None;
    let mut at = 0usize;
    while at + 5 <= d.len() {
        let m = d[at];
        let len = u32::from_le_bytes([d[at + 1], d[at + 2], d[at + 3], d[at + 4]]) as usize;
        let seg = &d[at + 5..at + 5 + len];
        at += 5 + len;
        if seg.len() < 6 || &seg[..5] != b"DCPMI" || seg[5] != 0 { continue; }
        let mut out: Vec<String> = Vec::new();
        let mut run_at = 0usize;
        let mut run = 0usize;
        let mut i = 6;
        while i < seg.len() && out.len() < 2 {
            let c = seg[i];
            if hex(c) { if run == 0 { run_at = i; } run += 1; i += 1; continue; }
            if run == 64 { out.push(String::from_utf8_lossy(&seg[run_at..run_at + 64]).to_lowercase()); }
            run = 0;
            i += 1;
        }
        if run == 64 && out.len() < 2 { out.push(String::from_utf8_lossy(&seg[run_at..run_at + 64]).to_lowercase()); }
        if !out.is_empty() { first = Some((m, out)); break; }
        if first.is_none() { first = Some((m, out)); }
    }
    match first {
        Some((m, out)) => {
            OUT_F64 = vec![1.0, (m as i32 - 0xE0) as f64];
            let mut r = out.first().cloned().unwrap_or_default().into_bytes();
            r.push(0);
            r.extend(out.get(1).cloned().unwrap_or_default().into_bytes());
            set_result(r);
        }
        None => { OUT_F64 = vec![0.0, -1.0]; set_result(Vec::new()); }
    }
}}
