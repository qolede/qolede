// 【追加 0.12361】JBIG・JBIG2 の入口。復号は jbig1.rs (T.82) と jbig2.rs (T.88)。
//   ・block: TIFF のストリップ・タイル 1 つ (圧縮 34661・9 = JBIG、34715 = JBIG2) を、無圧縮の TIFF と同じ並びのバイトにする
//   ・jbig_tiff: 単体のファイル (.jbg・.jb2 など) を、圧縮したまま TIFF に包む。ページ送り・縮小画像・印刷は TIFF の道をそのまま使う
use crate::{bytes, image::jbig1, image::jbig2, set_result};

type Res<T> = Result<T, &'static str>;
const MAX_PLANES: usize = 16;   // 灰色の JBIG の面 (1 画素のビット) の数の上限
const MAX_PAGES: usize = 4096;   // 包むページの数の上限 (TIFF の IFD をたどる数 TIFF_IFD_PAGES と同じ)

pub(crate) fn is_jbig(comp: u32) -> bool { matches!(comp, 9 | 34661 | 34715) }   // JBIG か JBIG2 の圧縮番号か

/// ビットの順がデータの中と逆のものがある (libtiff は FillOrder 1 の JBIG を逆順に書く。逆順にしないソフトもある) ので、
/// FillOrder によらず、見出しが読める方の順を使う。ok は見出しの良さ (0 = 読めない)
fn best_order<'a>(d: &'a [u8], rev: &'a mut Vec<u8>, ok: impl Fn(&[u8]) -> u32) -> Res<&'a [u8]> {
    let plain = ok(d);
    if plain > 1 { return Ok(d); }
    *rev = d.iter().map(|b| b.reverse_bits()).collect();
    if ok(rev) > plain { Ok(rev) } else if plain > 0 { Ok(d) } else { Err("JBIG の見出しが読めません") }
}

/// TIFF-FX の拡張の草案 (E1.6.5.1) の JBIG2 のストリップの頭 (版 1 バイト・共有の辞書の数と番号・長さ) を外した中身。その形でなければ None
fn fx_strip(d: &[u8]) -> Option<&[u8]> {
    if d.first() != Some(&0) || d.len() < 8 { return None; }
    for le in [false, true] {
        let n = if le { u16::from_le_bytes([d[1], d[2]]) } else { u16::from_be_bytes([d[1], d[2]]) } as usize;
        let p = 3 + n * 4;
        let Some(&[a, b, c, e]) = d.get(p..p + 4) else { continue };
        let len = if le { u32::from_le_bytes([a, b, c, e]) } else { u32::from_be_bytes([a, b, c, e]) } as usize;
        if len > 0 && len <= d.len() - p - 4 && jbig2_ok(&d[p + 4..p + 4 + len]) > 0 { return Some(&d[p + 4..p + 4 + len]); }
    }
    None
}
fn jbig2_ok(d: &[u8]) -> u32 { if d.starts_with(&jbig2::FILE_ID) { return 2; } if jbig2::pages(&jbig2::segments(d)).is_empty() { 0 } else { 2 } }   // JBIG2 として読めるなら 2、読めなければ 0

/// 幅 bw × 高さ bh・1 画素 bits ビットのブロックを解き、行をバイトに詰めた並びにする
pub(crate) fn block(comp: u32, raw: &[u8], bw: usize, bh: usize, bits: usize) -> Res<Vec<u8>> {
    let mut rev = Vec::new();
    let row = (bw * bits).div_ceil(8);
    let mut out = vec![0u8; row * bh];
    // TIFF のブロックの中の JBIG・JBIG2 は、ブロックの大きさから大きく外れた数を書いた壊れた入力で長く止まらないように、解く画素の数を抑える
    let limit = (bw as u64).saturating_mul(bh as u64).saturating_mul(bits.max(1) as u64 * 16).max(1 << 26);
    if comp == 34715 {
        if bits != 1 { return Err("白黒でない JBIG2 圧縮の TIFF には対応していません"); }
        let d = best_order(raw, &mut rev, |d| if fx_strip(d).is_some() { 2 } else { jbig2_ok(d) })?;
        let d = if jbig2_ok(d) > 0 { d } else { fx_strip(d).unwrap_or(d) };
        let segs = jbig2::segments(d);
        let page = *jbig2::pages(&segs).first().ok_or("JBIG2 のページがありません")?;
        let b = jbig2::decode_page(d, &segs, page, limit.min(jbig2::BUDGET as u64) as i64)?;
        copy_rows(&b.d, b.bpl, b.w, &mut out, row, bw);
        return Ok(out);
    }
    let d = best_order(raw, &mut rev, |d| jbig1::bih(d).map_or(0, |h| if h.xd as usize == bw { 2 } else { 1 }))?;
    let (xd, yd, planes) = jbig1::size(d)?;
    if (xd as u64).saturating_mul(yd as u64).saturating_mul(planes as u64) > limit { return Err("JBIG の画像が TIFF のブロックより大きすぎます"); }
    let img = jbig1::decode(d)?;
    if img.planes.len() != bits { return Err("JBIG の面の数が TIFF のビット数と合いません"); }
    let bpl = img.w.div_ceil(8);
    if bits == 1 { copy_rows(&img.planes[0], bpl, img.w, &mut out, row, bw); return Ok(out); }
    for y in 0..img.h.min(bh) {   // 面を 1 画素の値に合わせる。隣り合う面は交番 2 進符号 (JBIG-KIT の既定で、ほかのソフトも同じ)
        for x in 0..img.w.min(bw) {
            let mut last = 0;
            for (k, p) in img.planes.iter().enumerate() {
                last ^= p[y * bpl + (x >> 3)] >> (7 - (x & 7)) & 1;
                let at = x * bits + k;
                out[y * row + (at >> 3)] |= last << (7 - (at & 7));
            }
        }
    }
    Ok(out)
}
fn copy_rows(src: &[u8], sb: usize, sw: usize, out: &mut [u8], db: usize, dw: usize) {   // 白黒の行を写す (幅が違えば短い方まで。はみ出すビットは消す)
    let n = sb.min(db);
    if n == 0 { return; }
    for (o, s) in out.chunks_exact_mut(db).zip(src.chunks_exact(sb)) {
        o[..n].copy_from_slice(&s[..n]);
        let w = sw.min(dw);
        if w < n * 8 { o[w >> 3] &= !(0xFF >> (w & 7)); }
    }
}

struct Page { comp: u32, bits: u32, photo: u32, w: u32, h: u32, res: (u32, u32), data: Vec<u8> }   // TIFF の 1 ページにする分 (圧縮の番号、深さ、白黒の向き、大きさ、解像度、符号のデータ)
fn pages_of(d: &[u8]) -> Res<Vec<Page>> {   // JBIG2 のファイルはページごとに、JBIG1 は全体を 1 ページにして並べる
    if d.starts_with(&jbig2::FILE_ID) {
        let segs = jbig2::segments(d);
        let v: Vec<Page> = jbig2::pages(&segs).into_iter().take(MAX_PAGES).filter_map(|p| {
            let (data, w, h, rx, ry) = jbig2::page_stream(d, &segs, p)?;
            if w == 0 || h == 0 { None } else { Some(Page { comp: 34715, bits: 1, photo: 0, w, h, res: (rx, ry), data }) }
        }).collect();
        return if v.is_empty() { Err("JBIG2 のページがありません") } else { Ok(v) };
    }
    let (w, h, planes) = jbig1::size(d)?;
    if planes > MAX_PLANES { return Err("面の数が多い JBIG には対応していません"); }
    Ok(vec![Page { comp: 34661, bits: planes as u32, photo: (planes > 1) as u32, w, h, res: (0, 0), data: d.to_vec() }])   // 白黒は 1 = 黒、灰色は大きい値が明るい
}
fn wrap(pages: &[Page]) -> Vec<u8> {   // 1 ページ 1 ストリップの TIFF (リトルエンディアン) に並べる
    let mut o: Vec<u8> = b"II*\0\0\0\0\0".to_vec();
    let mut link = 4;   // 次の IFD の位置を書く所
    for p in pages {
        let at = o.len() as u32;
        o.extend_from_slice(&p.data);
        if o.len() & 1 != 0 { o.push(0); }
        let rat = o.len() as u32;
        let has_res = p.res.0 > 0 && p.res.1 > 0;
        if has_res { for r in [p.res.0, p.res.1] { o.extend_from_slice(&r.to_le_bytes()); o.extend_from_slice(&100u32.to_le_bytes()); } }   // 1 m あたり → 1 cm あたり
        let ifd = o.len() as u32;
        o[link..link + 4].copy_from_slice(&ifd.to_le_bytes());
        let mut tags = vec![(256u16, 4u16, p.w), (257, 4, p.h), (258, 3, p.bits), (259, 3, p.comp), (262, 3, p.photo), (273, 4, at), (277, 3, 1), (278, 4, p.h), (279, 4, p.data.len() as u32)];
        if has_res { tags.extend([(282, 5, rat), (283, 5, rat + 8), (296, 3, 3)]); }
        o.extend_from_slice(&(tags.len() as u16).to_le_bytes());
        for (t, k, v) in tags { o.extend_from_slice(&t.to_le_bytes()); o.extend_from_slice(&k.to_le_bytes()); o.extend_from_slice(&1u32.to_le_bytes()); o.extend_from_slice(&v.to_le_bytes()); }
        link = o.len();
        o.extend_from_slice(&[0; 4]);
    }
    o
}

/// 中身の形: 0 = 違う、1 = JBIG (見出しに印が無いので、値の決まりに合うかだけを見る)、2 = JBIG2
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jbig_kind(p: *const u8, n: usize) -> i32 { unsafe {
    let d = bytes(p, n);
    if d.starts_with(&jbig2::FILE_ID) { 2 } else { jbig1::bih(d).is_some() as i32 }
}}
/// 単体の JBIG・JBIG2 のファイルを TIFF に包む。0 = できた (結果は TIFF)、1 = 読めない (結果は理由の文)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jbig_tiff(p: *const u8, n: usize) -> u32 { unsafe {
    match pages_of(bytes(p, n)) { Ok(v) => { set_result(wrap(&v)); 0 } Err(e) => { set_result(e.as_bytes().to_vec()); 1 } }
}}
