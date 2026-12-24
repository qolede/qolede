// 【追加 0.11946】旧方式の JPEG (圧縮 6) の TIFF の見出し作り (src/tiff/tiff-decoder.ts の ojpegHeader から。0.11945 までは TypeScript、
//   控えは tests/unit/ref/small-11946/tiff-decoder.ts)。
//   ojpeg_head で表 (量子化・ハフマン・再開の間隔) と SOF をまとめて見出しの控え (下の Head の並び) にし、JS が持つ。ojpeg_build はその控えと
//   ストリップ・タイルの中身から 1 枚の JPEG を作る
use crate::{bytes, set_result, OUT_F64};

/// 見出しの控え。バイトの並び: [再開あり, 成分の数の最大 h, v, 成分の数 nc, 先頭の成分の間引き hv, 成分の番号の数, 番号…, qIds・dcIds・acIds (4 つずつ), SOF の長さ (LE 4), SOF, 表の並び]
struct Head<'a> { nc: usize, hv: u8, comps: &'a [u8], q: &'a [u8], dc: &'a [u8], ac: &'a [u8], sof: &'a [u8], tables: &'a [u8] }
fn unpack(b: &[u8]) -> Option<Head<'_>> {   // head が作った見出しのバイト列を、成分・表の番号・SOF・表に分ける
    let n = *b.get(5)? as usize;
    let k = 6 + n;
    let ids = b.get(k..k + 12)?;
    let sl = u32::from_le_bytes(b.get(k + 12..k + 16)?.try_into().ok()?) as usize;
    Some(Head { nc: b[3] as usize, hv: b[4], comps: &b[6..k], q: &ids[..4], dc: &ids[4..8], ac: &ids[8..], sof: b.get(k + 16..k + 16 + sl)?, tables: &b[k + 16 + sl..] })
}
/// 表の位置の並びから、成分ごとの表の番号と、違う位置の並び (位置が同じ成分は同じ番号の表を使う)
fn table_ids(offs: &[f64], nc: usize) -> ([u8; 4], Vec<f64>) {
    let (mut ids, mut seen) = ([0u8; 4], Vec::new());
    for k in 0..nc {
        let o = if offs.is_empty() { 0.0 } else { offs[k.min(offs.len() - 1)] };
        let at = seen.iter().position(|&x| x == o).unwrap_or_else(|| { seen.push(o); seen.len() - 1 });
        if k < 4 { ids[k] = at.min(3) as u8; }
    }
    (ids, seen)
}

/// u は TIFF の全体。a は [JPEGInterchangeFormat (513), その長さ (514), 再開の間隔 (515), 色の種類, SamplesPerPixel, 間引き h, v,
///   519・520・521 の個数 (タグが無ければ -1) の 3 つ, その値…]。
/// 戻り値 0 = 見出しの控えを RESULT に、1 = 絵全体の JPEG を指している (OUT_F64 に [始まり, 終わり])、2 = 誤り (RESULT に文)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ojpeg_head(p: *const u8, n: usize, a: *const f64, an: usize) -> i32 { unsafe {
    let u = bytes(p, n);
    let a = std::slice::from_raw_parts(a, an);
    match head(u, a) {
        Ok(Ok(b)) => { set_result(b); 0 }
        Ok(Err((x, y))) => { OUT_F64 = vec![x as f64, y as f64]; 1 }
        Err(m) => { set_result(m.as_bytes().to_vec()); 2 }
    }
}}
type Whole = (usize, usize);   // 絵の全体が 1 つの JPEG のときの (始まり, 終わり)
fn head(u: &[u8], a: &[f64]) -> Result<Result<Vec<u8>, Whole>, &'static str> {   // 古い形式の JPEG のタグから見出しを作る。絵全体が 1 つの JPEG なら、その始まりと終わりを返す
    let n = u.len();
    let (off, len, ri, photo, spp, sub) = (a[0], a[1], a[2], a[3], a[4], [a[5], a[6]]);
    let mut at = 10;
    let mut tag = |c: f64| -> Option<&[f64]> { if c < 0.0 { return None; } let r = &a[at..at + c as usize]; at += c as usize; Some(r) };
    let (qt, dt, act) = (tag(a[7]), tag(a[8]), tag(a[9]));
    let mut tables: Vec<u8> = Vec::new();
    let (mut sof, mut dri): (Vec<u8>, bool) = (Vec::new(), false);
    let mut has_sof = false;
    if off > 0.0 && off + 2.0 < n as f64 && u[off as usize] == 0xFF && u[off as usize + 1] == 0xD8 {
        let start = off as usize;
        let end = if len > 0.0 { (off + len).min(n as f64) as usize } else { n };
        let mut i = start + 2;
        while i + 3 < end {
            if u[i] != 0xFF { i += 1; continue; }
            let m = u[i + 1];
            if m == 0xFF { i += 1; continue; }
            if m == 0xD9 { break; }
            if m == 0xDA { if has_sof { return Ok(Err((start, end))); } break; }   // 見出しの中に SOS がある = 絵全体の JPEG
            if (0xD0..=0xD7).contains(&m) || m == 0x01 { i += 2; continue; }
            let l = (u[i + 2] as usize) << 8 | u[i + 3] as usize;
            let seg = &u[i..end.min(i + 2 + l)];
            if (0xC0..=0xCF).contains(&m) && !matches!(m, 0xC4 | 0xC8 | 0xCC) { sof = seg.to_vec(); has_sof = true; }
            else if matches!(m, 0xDB | 0xC4 | 0xDD) { tables.extend_from_slice(seg); dri |= m == 0xDD; }
            i += 2 + l;
        }
    }
    let nc = (if photo == 6.0 || photo == 2.0 { 3.0 } else if photo == 5.0 { 4.0 } else { 1f64 }).min(spp) as usize;
    let (qi, qo) = table_ids(qt.unwrap_or(&[]), nc);
    let (di, dof) = table_ids(dt.unwrap_or(&[]), nc);
    let (ai, ao) = table_ids(act.unwrap_or(&[]), nc);
    if tables.is_empty() {
        if qt.is_none() || dt.is_none() || act.is_none() { return Err("旧方式の JPEG の表 (JPEGQTables・JPEGDCTables・JPEGACTables) がありません。"); }
        for (k, &o) in qo.iter().take(4).enumerate() {
            if o + 64.0 > n as f64 { return Err("旧方式の JPEG の量子化表がファイルの外を指しています。"); }
            tables.extend([0xFF, 0xDB, 0, 0x43, k as u8]);
            tables.extend_from_slice(&u[o as usize..o as usize + 64]);
        }
        for (cls, offs) in [(0u8, &dof), (1, &ao)] {
            for (h, &o) in offs.iter().take(4).enumerate() {
                let bad = "旧方式の JPEG のハフマン表がファイルの外を指しています。";
                if o + 16.0 > n as f64 { return Err(bad); }
                let o = o as usize;
                let c = 16 + u[o..o + 16].iter().map(|&x| x as usize).sum::<usize>();
                if o + c > n { return Err(bad); }
                let l = 3 + c;
                tables.extend([0xFF, 0xC4, (l >> 8) as u8, l as u8, cls << 4 | h as u8]);
                tables.extend_from_slice(&u[o..o + c]);
            }
        }
    }
    if !dri && ri > 0.0 { let r = ri as i64; tables.extend([0xFF, 0xDD, 0, 4, (r >> 8) as u8, r as u8]); }
    let real = has_sof && sof.len() >= 10;
    // SOF の成分 (番号, 間引き) と MCU の大きさ (成分の間引きの最大 × 8)
    let comps: Vec<(u8, u8)> = if real { sof[10..].as_chunks::<3>().0.iter().take(sof[9] as usize).map(|c| (c[0], c[1])).collect() } else { Vec::new() };
    let hv = if photo == 6.0 { ((sub[0] as i64) << 4 | sub[1] as i64) as u8 } else { 0x11 };
    let (mut hm, mut vm) = (1u8, 1u8);
    if real { for c in &comps { hm = hm.max(c.1 >> 4); vm = vm.max(c.1 & 15); } } else if photo == 6.0 { hm = sub[0] as i64 as u8; vm = sub[1] as i64 as u8; }
    let ids: Vec<u8> = if real { comps.iter().map(|c| c.0).collect() } else { (1..=nc as u8).collect() };
    let mut o = vec![(dri || ri > 0.0) as u8, hm, vm, nc as u8, hv, ids.len() as u8];
    o.extend(ids);
    o.extend(qi); o.extend(di); o.extend(ai);
    if !real { sof.clear(); }
    o.extend((sof.len() as u32).to_le_bytes());
    o.extend(sof);
    o.extend(tables);
    Ok(Ok(o))
}

/// 見出しの控え h と、ストリップ・タイル 1 つの中身 d から 1 枚の JPEG を作って RESULT に。w・ht は大きさ、rst は足す再開の間隔 (0 = 足さない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ojpeg_build(h: *const u8, hn: usize, d: *const u8, dn: usize, w: i32, ht: i32, rst: i32) { unsafe {
    let (Some(k), d) = (unpack(bytes(h, hn)), bytes(d, dn)) else { set_result(Vec::new()); return };
    let mut o: Vec<u8> = Vec::with_capacity(k.tables.len() + k.sof.len() + dn + 64);
    o.extend([0xFF, 0xD8]);
    o.extend_from_slice(k.tables);
    if rst != 0 { o.extend([0xFF, 0xDD, 0, 4, (rst >> 8) as u8, rst as u8]); }
    let size = [(ht >> 8) as u8, ht as u8, (w >> 8) as u8, w as u8];
    if !k.sof.is_empty() { let at = o.len(); o.extend_from_slice(k.sof); o[at + 5..at + 9].copy_from_slice(&size); } else {
        o.extend([0xFF, 0xC0, 0, (8 + 3 * k.nc) as u8, 8]);
        o.extend(size);
        o.push(k.nc as u8);
        for c in 0..k.nc { o.extend([k.comps[c], if c == 0 { k.hv } else { 0x11 }, k.q[c]]); }
    }
    if !(d.len() > 1 && d[0] == 0xFF && d[1] == 0xDA) {
        let ns = k.comps.len();
        let l = 6 + 2 * ns;
        o.extend([0xFF, 0xDA, (l >> 8) as u8, l as u8, ns as u8]);
        for (s, &c) in k.comps.iter().enumerate() { let id = |t: &[u8]| if s < k.nc { t.get(s).copied().unwrap_or(0) } else { 0 }; o.extend([c, id(k.dc) << 4 | id(k.ac)]); }
        o.extend([0, 63, 0]);
    }
    o.extend_from_slice(d);
    if !(d.len() > 1 && d[d.len() - 2] == 0xFF && d[d.len() - 1] == 0xD9) { o.extend([0xFF, 0xD9]); }
    set_result(o);
}}
/// ストリップ 1 つの MCU の数 (rows が MCU の高さの倍数でなければ 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ojpeg_mcus(h: *const u8, hn: usize, w: f64, rows: f64) -> f64 { unsafe {
    let b = bytes(h, hn);
    if b.len() < 3 { return 0.0; }
    let (hm, vm) = (8.0 * b[1] as f64, 8.0 * b[2] as f64);
    if rows % vm == 0.0 { (w / hm).ceil() * (rows / vm) } else { 0.0 }
}}
