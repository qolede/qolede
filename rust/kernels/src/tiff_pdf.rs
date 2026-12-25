// 【追加 0.9964】TIFF を圧縮したままのデータで 1 ページの PDF に包む所 (作者の依頼「残りの小さな処理を Rust/WASM に移す」の 3、2026-12-19)。
// 0.9963 までは TypeScript (src/tiff/tiff-pdf.ts の plan・maskPlan・iccOf・packBitsForPdf・orientMatrix・wrapTiffPage の PDF の組み立てと、
// tiff-decoder.ts の jpegWithTables・jpegFrame・jpegSize のうち包む所が使う分) で行っていた。決め方 (包むか・区切り・色空間・
// フィルター・マスク・ICC・向き) と書き出すバイトは前と同じ。数を文字にする所は JS の String(数) と同じ (dbf.rs の js_num)。
//   tiff_pdf       : ページの諸元とタグ (JS が f64 の並びにする) とファイルから PDF を作る
//   tiff_pdf_icc   : 埋め込みの ICC の使える範囲 (試験と tiff-pdf.ts の iccOf)
//   tiff_pdf_packbits・tiff_pdf_orient : 試験のための入口
// ページの一覧 (IFD の読み)・縮小版とマスクのページを選ぶ所は今までどおり tiff-decoder.ts。
// 前の TypeScript は tests/unit/ref/tiff-pdf-ts.ts に凍結し、tests/unit/wasm-kernels-9964.test.ts が同じ PDF かを比べる。
use crate::dbf::js_num;
use std::vec::Vec;

const ICC_TAG: u32 = 34675;

/// タグ → 値の並び (JS の TiffTags のうち、数だけのもの)
struct Tags(Vec<(u32, Vec<f64>)>);
impl Tags {
    fn get(&self, t: u32) -> Option<&Vec<f64>> { self.0.iter().find(|x| x.0 == t).map(|x| &x.1) }   // 番号 t のタグの値
    /// JS の first(tags, tag, dflt): 値があれば最初の 1 つ
    fn first(&self, t: u32, d: f64) -> f64 { match self.get(t) { Some(v) if !v.is_empty() => v[0], _ => d } }
    fn len(&self, t: u32) -> usize { self.get(t).map_or(0, |v| v.len()) }   // タグ t の値の個数
}
/// f64 の並びからタグを読む ([数, (タグ, 個数, 値…)…])。返すのは (タグ, 次の位置)
fn read_tags(d: &[f64], mut p: usize) -> (Tags, usize) {
    let mut out = Vec::new();
    let n = d.get(p).copied().unwrap_or(0.0) as usize;
    p += 1;
    for _ in 0..n {
        if p + 2 > d.len() { break; }
        let tag = d[p] as u32;
        let c = d[p + 1] as usize;
        let end = (p + 2 + c).min(d.len());
        out.push((tag, d[p + 2..end].to_vec()));
        p = end;
    }
    (Tags(out), p)
}

/// JS の ToInt32 (ビット演算の前の変換)
fn to_i32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc();
    let m = t.rem_euclid(4294967296.0);
    (m as u64 as u32) as i32
}
/// JS の Uint8Array に入れるときの変換 (ToUint8)
fn to_u8(v: f64) -> u8 { to_i32(v) as u8 }
/// JS の subarray の位置 (ToIntegerOrInfinity をして 0〜len に収める。負は後ろから)
fn sub_index(v: f64, len: usize) -> usize {
    let t = if v.is_nan() { 0.0 } else { v.trunc() };
    let l = len as f64;
    let r = if t < 0.0 { (l + t).max(0.0) } else { t.min(l) };
    r as usize
}
fn sub(u8: &[u8], a: f64, b: f64) -> &[u8] {   // u8 の a 以上 b 未満の範囲 (添字は JS の slice と同じに丸める)
    let s = sub_index(a, u8.len());
    let e = sub_index(b, u8.len());
    if e > s { &u8[s..e] } else { &[] }
}
/// JS の Math.min(a, b) (どちらかが NaN なら NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else if b < a { b } else if a == 0.0 && (a.is_sign_negative() || b.is_sign_negative()) { -0.0 } else { a } }
/// JS の Math.max(a, b)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else if b > a { b } else if a == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) { 0.0 } else { a } }
/// JS の new Uint8Array(n) の長さ (ToIndex: NaN は 0、小数は切り捨て)。負や 2^53 以上は None (RangeError)
fn to_index(n: f64) -> Option<usize> {
    if n.is_nan() { return Some(0); }
    let t = n.trunc();
    if !(0.0..=9007199254740991.0).contains(&t) { return None; }
    Some(t as usize)
}

// ---- JPEG の頭 -------------------------------------------------------------------------------------
/// JPEG のフレーム (SOF) の精度・成分の数・可逆か・幅・高さ。見つからなければ None (tiff-decoder の jpegFrame・jpegSize と同じたどり方)
fn jpeg_sof(u8: &[u8]) -> Option<(u8, u8, bool, f64, f64)> {
    let mut i = 2usize;
    while i + 9 < u8.len() {
        if u8[i] != 0xFF { i += 1; continue; }
        let m = u8[i + 1];
        if m == 0xFF { i += 1; continue; }
        if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
            let h = ((u8[i + 5] as u32) << 8 | u8[i + 6] as u32) as f64;
            let w = ((u8[i + 7] as u32) << 8 | u8[i + 8] as u32) as f64;
            return Some((u8[i + 4], u8[i + 9], m == 0xC3 || m == 0xC7 || m == 0xCB || m == 0xCF, w, h));
        }
        if m == 0xDA || m == 0xD9 { return None; }
        if m == 0xD8 || (0xD0..=0xD7).contains(&m) || m == 0x01 { i += 2; continue; }
        i += 2 + ((u8[i + 2] as usize) << 8 | u8[i + 3] as usize);
    }
    None
}
/// JPEGTables を略式の JPEG の前に置く (tiff-decoder の jpegWithTables)
fn jpeg_with_tables(t: &[f64], strip: &[u8]) -> Vec<u8> {
    if !(t.len() > 4 && strip.len() > 2 && strip[0] == 0xFF && strip[1] == 0xD8) { return strip.to_vec(); }
    let mut n = t.len();
    if t[n - 2] == 255.0 && t[n - 1] == 217.0 { n -= 2; }
    let mut out = Vec::with_capacity(n + strip.len() - 2);
    for &v in &t[..n] { out.push(to_u8(v)); }
    out.extend_from_slice(&strip[2..]);
    out
}

// ---- 小さな部品 ------------------------------------------------------------------------------------
/// PackBits の 0x80 (TIFF では何もしない印、PDF の RunLengthDecode では終わりの印) を抜く。無ければ None (そのまま使う)
fn packbits_for_pdf(d: &[u8]) -> Option<Vec<u8>> {
    let mut p = 0usize;
    let mut has = false;
    while p < d.len() {
        let n = d[p] as usize;
        if n == 128 { has = true; break; }
        p += if n < 128 { n + 2 } else { 2 };
    }
    if !has { return None; }
    let mut out = Vec::with_capacity(d.len());
    p = 0;
    while p < d.len() {
        let n = d[p] as usize;
        if n == 128 { p += 1; continue; }
        let len = (if n < 128 { n + 2 } else { 2 }).min(d.len() - p);
        out.extend_from_slice(&d[p..p + len]);
        p += len;
    }
    Some(out)
}
/// 向き (Orientation 1〜8) の変換行列
fn orient_matrix(o: f64, w: f64, h: f64) -> Option<[f64; 6]> {
    Some(match o {
        x if x == 2.0 => [-1.0, 0.0, 0.0, 1.0, w, 0.0],
        x if x == 3.0 => [-1.0, 0.0, 0.0, -1.0, w, h],
        x if x == 4.0 => [1.0, 0.0, 0.0, -1.0, 0.0, h],
        x if x == 5.0 => [0.0, -1.0, -1.0, 0.0, h, w],
        x if x == 6.0 => [0.0, -1.0, 1.0, 0.0, 0.0, w],
        x if x == 7.0 => [0.0, 1.0, 1.0, 0.0, 0.0, 0.0],
        x if x == 8.0 => [0.0, 1.0, -1.0, 0.0, h, 0.0],
        _ => return None,
    })
}
/// 埋め込みの ICC。使えなければ None (tiff-pdf.ts の iccOf)
fn icc_of<'a>(u8: &'a [u8], tags: &Tags, spp: f64, max: f64) -> Option<&'a [u8]> {
    let loc = tags.get(ICC_TAG)?;
    let space: &[u8; 4] = if spp == 3.0 { b"RGB " } else if spp == 4.0 { b"CMYK" } else { return None };
    if loc.len() < 2 { return None; }
    let (at, n) = (loc[0], loc[1]);
    if !(at >= 0.0 && n >= 132.0 && n <= max && at + n <= u8.len() as f64) { return None; }
    let icc = sub(u8, at, at + n);
    let at4 = |o: usize| -> [u8; 4] { let g = |k: usize| icc.get(o + k).copied().unwrap_or(0); [g(0), g(1), g(2), g(3)] };
    let size = u32::from_be_bytes(at4(0)) as f64;
    if &at4(36) != b"acsp" || &at4(16) != space || size > n || size < 132.0 { return None; }
    Some(&icc[..(size as usize).min(icc.len())])
}

// ---- 包めるかを決める --------------------------------------------------------------------------------
struct Plan {   // TIFF のページを PDF に包む方針 (圧縮・色・帯か升かとその位置)
    comp: f64, photometric: f64, bps: f64, spp: f64, predictor: f64,
    color_space: String, decode: &'static str, tiled: bool, bw: f64, bh: f64, across: f64, down: f64,
    offsets: Vec<f64>, counts: Vec<f64>,
}
struct Lim { ccitt_px: f64, color_px: f64, pixels: f64, decode_bytes: f64, blocks: f64 }   // 画素と展開後の大きさ・区画の数の上限

fn plan(tags: &Tags, w: f64, h: f64, le: bool, file_len: f64, lim: &Lim) -> Option<Plan> {   // タグを調べて PDF に埋め込む方針を決める (埋め込めない形なら None)
    let comp = tags.first(259, 1.0);
    if ![1.0, 2.0, 3.0, 4.0, 5.0, 7.0, 8.0, 32946.0, 32773.0].contains(&comp) { return None; }
    let ccitt = comp == 2.0 || comp == 3.0 || comp == 4.0;
    if !(w > 0.0 && h > 0.0) || w * h > jmax(lim.pixels, if ccitt { lim.ccitt_px } else { lim.color_px }) { return None; }
    let photometric = tags.first(262, if ccitt { 0.0 } else { 1.0 });
    let spp = tags.first(277, 1.0);
    let bps_arr: Vec<f64> = match tags.get(258) { Some(v) if !v.is_empty() => v.clone(), _ => vec![1.0] };
    let bps = bps_arr[0];
    if bps_arr.iter().any(|&b| b != bps) || ![1.0, 2.0, 4.0, 8.0, 16.0].contains(&bps) { return None; }
    if tags.first(284, 1.0) == 2.0 && spp > 1.0 { return None; }
    if tags.len(338) > 0 { return None; }
    if tags.first(266, 1.0) == 2.0 { return None; }
    let predictor = tags.first(317, 1.0);
    if predictor != 1.0 && !(predictor == 2.0 && (comp == 5.0 || comp == 8.0 || comp == 32946.0) && bps >= 8.0) { return None; }
    if bps == 16.0 && le && comp != 1.0 { return None; }
    let sfmt = tags.first(339, 1.0);
    if sfmt != 1.0 && sfmt != 4.0 { return None; }
    if tags.get(340).is_some() && tags.get(341).is_some() && bps >= 8.0 { return None; }
    if photometric == 2.0 && comp != 7.0
        && let Some(rbw) = tags.get(532)
            && rbw.len() >= 6 {
                let top = 2f64.powf(bps) - 1.0;
                if rbw[0] != 0.0 || rbw[2] != 0.0 || rbw[4] != 0.0 || rbw[1] != top || rbw[3] != top || rbw[5] != top { return None; }
            }
    if photometric == 5.0 && (tags.len(336) > 0 || tags.first(334, 4.0) != 4.0) { return None; }
    let mut decode = "";
    let color_space: String;
    if ccitt {
        if spp != 1.0 || bps != 1.0 || (photometric != 0.0 && photometric != 1.0) { return None; }
        if comp == 3.0 && to_i32(tags.first(292, 0.0)) & 2 != 0 { return None; }
        if comp == 4.0 && to_i32(tags.first(293, 0.0)) & 2 != 0 { return None; }
        color_space = "/DeviceGray".into();
    } else if comp == 7.0 {
        if bps != 8.0 { return None; }
        if spp == 1.0 && photometric == 1.0 { color_space = "/DeviceGray".into(); }
        else if spp == 3.0 && (photometric == 2.0 || photometric == 6.0) { color_space = "/DeviceRGB".into(); }
        else if spp == 4.0 && photometric == 5.0 && tags.first(332, 1.0) == 1.0 { color_space = "/DeviceCMYK".into(); }
        else { return None; }
    } else if photometric == 0.0 || photometric == 1.0 {
        if spp != 1.0 { return None; }
        color_space = "/DeviceGray".into();
        if photometric == 0.0 { decode = " /Decode [1 0]"; }
    } else if photometric == 2.0 {
        if spp != 3.0 { return None; }
        color_space = "/DeviceRGB".into();
    } else if photometric == 5.0 {
        if spp != 4.0 || tags.first(332, 1.0) != 1.0 { return None; }
        color_space = "/DeviceCMYK".into();
    } else if photometric == 3.0 {
        let pal = tags.get(320);
        let pal = match pal { Some(p) if spp == 1.0 && bps <= 8.0 && !p.is_empty() && p.len() % 3 == 0 => p, _ => return None };
        let n = pal.len() / 3;
        let mut hex = String::with_capacity(n * 6);
        for i in 0..n { for c in 0..3 { let v = (to_i32(pal[c * n + i]) >> 8) & 255; hex.push_str(&format!("{v:02x}")); } }
        color_space = format!("[/Indexed /DeviceRGB {} <{}>]", n - 1, hex);
    } else { return None; }
    let tw = tags.first(322, 0.0);
    let th = tags.first(323, 0.0);
    let tiled = tw > 0.0 && th > 0.0;
    let (bw, bh, across, down, offsets, counts);
    let pick = |a: u32, b: u32| -> Vec<f64> { tags.get(a).or_else(|| tags.get(b)).cloned().unwrap_or_default() };
    if tiled {
        bw = tw; bh = th; across = (w / tw).ceil(); down = (h / th).ceil();
        offsets = pick(324, 273); counts = pick(325, 279);
    } else {
        let mut rps = tags.first(278, h);
        if !(rps > 0.0) || rps > h { rps = h; }
        bw = w; bh = rps; across = 1.0; down = (h / rps).ceil();
        offsets = tags.get(273).cloned().unwrap_or_default(); counts = tags.get(279).cloned().unwrap_or_default();
    }
    let blocks = across * down;
    if blocks > lim.blocks || (offsets.len() as f64) < blocks || (counts.len() as f64) < blocks { return None; }
    let row = (bw * spp * bps / 8.0).ceil();
    if row * bh > lim.decode_bytes { return None; }
    if blocks * row * bh > lim.decode_bytes { return None; }
    for i in 0..blocks as usize {
        if !(offsets[i] >= 0.0 && counts[i] > 0.0 && offsets[i] + counts[i] <= file_len) { return None; }
    }
    Some(Plan { comp, photometric, bps, spp, predictor, color_space, decode, tiled, bw, bh, across, down, offsets, counts })
}

struct MaskPlan { comp: f64, bps: f64, offsets: Vec<f64>, counts: Vec<f64> }
fn mask_plan(t: &Tags, mh: f64, pl: &Plan, file_len: f64) -> Option<MaskPlan> {   // マスク画像を PDF に埋め込む方針を決める
    let comp = t.first(259, 1.0);
    let bps = t.first(258, 1.0);
    if ![1.0, 5.0, 8.0, 32946.0, 32773.0].contains(&comp) || (bps != 1.0 && bps != 8.0) || t.first(277, 1.0) != 1.0 { return None; }
    if t.first(317, 1.0) != 1.0 || t.first(266, 1.0) != 1.0 || t.first(284, 1.0) != 1.0 { return None; }
    let tw = t.first(322, 0.0);
    let th = t.first(323, 0.0);
    if pl.tiled {
        if tw != pl.bw || th != pl.bh { return None; }
    } else {
        let r = t.first(278, mh);
        let r = if r == 0.0 || r.is_nan() { mh } else { r };
        if tw > 0.0 || jmin(r, mh) != pl.bh { return None; }
    }
    let pick = |a: u32, b: u32| -> Vec<f64> { if pl.tiled { t.get(a).or_else(|| t.get(b)).cloned().unwrap_or_default() } else { t.get(b).cloned().unwrap_or_default() } };
    let offsets = pick(324, 273);
    let counts = pick(325, 279);
    let blocks = pl.across * pl.down;
    if (offsets.len() as f64) < blocks || (counts.len() as f64) < blocks { return None; }
    for i in 0..blocks as usize { if !(offsets[i] >= 0.0 && counts[i] > 0.0 && offsets[i] + counts[i] <= file_len) { return None; } }
    Some(MaskPlan { comp, bps, offsets, counts })
}

// ---- PDF を書く ------------------------------------------------------------------------------------
struct Pdf { out: Vec<u8>, xref: Vec<usize> }   // 書いている PDF (中身と、物の位置)
impl Pdf {
    fn push(&mut self, b: &[u8]) { self.out.extend_from_slice(b); }   // バイト列 b を出力へ足す
    fn obj(&mut self, n: usize, body: &[&[u8]]) {   // PDF のオブジェクト n を書き (位置を xref に控える)
        if self.xref.len() <= n { self.xref.resize(n + 1, 0); }
        self.xref[n] = self.out.len();
        self.push(format!("{n} 0 obj\n").as_bytes());
        for b in body { self.push(b); }
        self.push(b"\nendobj\n");
    }
}

enum Wrap { Null, Ok, Range(f64) }   // 包んだ結果 (Null 包めない・Ok できた・Range 範囲の外)

/// d (f64 の並び): [幅, 高さ, リトルエンディアンか, CCITT の画素の上限, カラーの画素の上限, TIFF_PIXELS, TIFF_DECODE_BYTES, TIFF_PDF_BLOCKS,
/// TIFF_ICC_BYTES, 向きを付けるか (1) + 形だけを調べて PDF は書かないか (2。【追加 0.15353】), マスクがあるか, マスクの高さ, ページのタグ…, (マスクがあれば) マスクのタグ…]
fn wrap(u8: &[u8], d: &[f64], meta: &mut Vec<f64>) -> Wrap {
    if d.len() < 12 { return Wrap::Null; }
    let (w, h, le) = (d[0], d[1], d[2] != 0.0);
    let lim = Lim { ccitt_px: d[3], color_px: d[4], pixels: d[5], decode_bytes: d[6], blocks: d[7] };
    let icc_max = d[8];
    let orient = d[9] as i32 & 1 != 0;
    let plan_only = d[9] as i32 & 2 != 0;
    let (tags, p) = read_tags(d, 12);
    let mask_tags = if d[10] != 0.0 { Some(read_tags(d, p).0) } else { None };
    let file_len = u8.len() as f64;
    let pl = match plan(&tags, w, h, le, file_len, &lim) { Some(p) => p, None => return Wrap::Null };
    let ccitt = pl.comp == 2.0 || pl.comp == 3.0 || pl.comp == 4.0;
    let t4 = to_i32(tags.first(292, 0.0));
    let t6 = to_i32(tags.first(293, 0.0));
    let blocks = (pl.across * pl.down) as usize;
    let first_img = 5usize;
    let icc = if !ccitt && (pl.color_space == "/DeviceRGB" || pl.color_space == "/DeviceCMYK") { icc_of(u8, &tags, pl.spp, icc_max) } else { None };
    let icc_obj = first_img + blocks;
    let color_space = if icc.is_some() { format!("[/ICCBased {icc_obj} 0 R]") } else { pl.color_space.clone() };
    let o_val = tags.first(274, 1.0);
    let o = if orient { orient_matrix(o_val, w, h) } else { None };
    let swap = o.is_some() && o_val >= 5.0;
    let (out_w, out_h) = if swap { (h, w) } else { (w, h) };
    // JPEG はブロックごとに表を前に置いた JPEG にし、絵の大きさは JPEG のフレーム (SOF) の値を使う
    let mut jpegs: Vec<(Vec<u8>, f64, f64)> = Vec::new();
    if pl.comp == 7.0 {
        let tables = match tags.get(347) { Some(t) if !t.is_empty() => Some(t), _ => None };
        for i in 0..blocks {
            let s = sub(u8, pl.offsets[i], pl.offsets[i] + pl.counts[i]);
            let data = match tables { Some(t) => jpeg_with_tables(t, s), None => s.to_vec() };
            match jpeg_sof(&data) {
                Some((prec, comps, lossless, jw, jh)) if prec == 8 && !lossless && comps as f64 == pl.spp && jw > 0.0 && jh > 0.0 && jw <= pl.bw && jh <= pl.bh => jpegs.push((data, jw, jh)),
                _ => return Wrap::Null,
            }
        }
    }
    let block_rows = |i: usize| -> f64 { if pl.tiled { pl.bh } else { jmin(pl.bh, h - ((i as f64 / pl.across) as i64 as f64) * pl.bh) } };
    let mut mk = match &mask_tags { Some(t) => mask_plan(t, d[11], &pl, file_len), None => None };
    if mk.is_some() && !jpegs.is_empty() && jpegs.iter().enumerate().any(|(i, j)| j.1 != pl.bw || j.2 != block_rows(i)) { mk = None; }
    let mask_obj = first_img + blocks + if icc.is_some() { 1 } else { 0 };
    let mut content = String::new();
    let mut names = String::new();
    if let Some(m) = o { content.push_str(&format!("q {} cm\n", m.iter().map(|&v| js_num(v)).collect::<Vec<_>>().join(" "))); }
    let b = |x: bool| if x { 1.0 } else { 0.0 };
    *meta = vec![out_w, out_h, b(icc.is_some()), pl.comp, pl.photometric, pl.bps, pl.spp, b(ccitt), b(pl.tiled), blocks as f64, pl.bw, pl.bh, b(swap), b(mk.is_some())];
    if plan_only { crate::set_result(Vec::new()); return Wrap::Ok; }
    let y_of = |i: usize| ((i as f64 / pl.across) as i64 as f64) * pl.bh;   // (i / across) | 0 (blocks は 65536 以下)
    for i in 0..blocks {
        let x0 = (i as f64 % pl.across) * pl.bw;
        let y0 = y_of(i);
        let bh = if !jpegs.is_empty() { jpegs[i].2 } else if pl.tiled { pl.bh } else { jmin(pl.bh, h - y0) };
        let bw = if !jpegs.is_empty() { jpegs[i].1 } else { pl.bw };
        content.push_str(&format!("q {} 0 0 {} {} {} cm /I{} Do Q\n", js_num(bw), js_num(bh), js_num(x0), js_num(h - y0 - bh), i));
        names.push_str(&format!("/I{} {} 0 R ", i, first_img + i));
    }
    if o.is_some() { content.push_str("Q\n"); }

    // 【変更 0.15353】受け皿を初めから中身の大きさで取る。0.15352 までは足りなくなるたびに倍に取り直して写したので、189 MB の TIFF で
    //   約 0.1 秒余分にかかり、メモリーも最大で約 2 倍使った
    let body: usize = if jpegs.is_empty() { (0..blocks).map(|i| sub(u8, pl.offsets[i], pl.offsets[i] + pl.counts[i]).len()).sum() } else { jpegs.iter().map(|j| j.0.len()).sum() };
    let mut pdf = Pdf { out: Vec::with_capacity(body.min(u8.len().saturating_mul(2)) + 4096 + blocks * 400), xref: Vec::new() };
    pdf.push("%PDF-1.7\n%\u{E2}\u{E3}\u{CF}\u{D3}\n".as_bytes());   // JS の TextEncoder と同じ UTF-8
    pdf.obj(1, &[b"<< /Type /Catalog /Pages 2 0 R >>"]);
    pdf.obj(2, &[b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>"]);
    pdf.obj(3, &[format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /XObject << {}>> >> /Contents 4 0 R >>", js_num(out_w), js_num(out_h), names).as_bytes()]);
    pdf.obj(4, &[format!("<< /Length {} >>\nstream\n", content.len()).as_bytes(), content.as_bytes(), b"\nendstream"]);
    for i in 0..blocks {
        let y0 = y_of(i);
        let bh = if !jpegs.is_empty() { jpegs[i].2 } else if pl.tiled { pl.bh } else { jmin(pl.bh, h - y0) };
        let raw: &[u8] = if !jpegs.is_empty() { &jpegs[i].0 } else { sub(u8, pl.offsets[i], pl.offsets[i] + pl.counts[i]) };
        if pl.comp == 5.0 && raw.len() > 1 && raw[0] == 0 && raw[1] & 1 != 0 { return Wrap::Null; }   // 古い形の LZW (ビットの順が逆)
        let mut owned: Option<Vec<u8>> = None;
        let mut filter = "";
        let mut parms = String::new();
        let row_bytes = (pl.bw * pl.spp * pl.bps / 8.0).ceil();
        if ccitt {
            let (mut k, mut align, mut eol) = (-1, false, false);
            if pl.comp == 2.0 { k = 0; align = true; }
            else if pl.comp == 3.0 { k = if t4 & 1 != 0 { 4 } else { 0 }; eol = true; align = t4 & 4 != 0; }
            else if t6 & 4 != 0 { align = true; }
            filter = "/CCITTFaxDecode";
            parms = format!("<< /K {} /Columns {} /Rows {} /BlackIs1 {} /EncodedByteAlign {} /EndOfLine {} /EndOfBlock false >>", k, js_num(pl.bw), js_num(bh), pl.photometric != 0.0, align, eol);
        } else if pl.comp == 5.0 || pl.comp == 8.0 || pl.comp == 32946.0 {
            filter = if pl.comp == 5.0 { "/LZWDecode" } else { "/FlateDecode" };
            if pl.predictor == 2.0 { parms = format!("<< /Predictor 2 /Colors {} /BitsPerComponent {} /Columns {} >>", js_num(pl.spp), js_num(pl.bps), js_num(pl.bw)); }
        } else if pl.comp == 32773.0 {
            filter = "/RunLengthDecode";
            owned = packbits_for_pdf(raw);
        } else if pl.comp == 7.0 {
            filter = "/DCTDecode";
            if pl.photometric == 2.0 { parms = "<< /ColorTransform 0 >>".into(); }
        } else if pl.comp == 1.0 {
            let need = row_bytes * bh;
            if (raw.len() as f64) < need || (pl.bps == 16.0 && le) {
                let n = match to_index(need) { Some(n) => n, None => return Wrap::Range(need) };
                let mut copy = vec![0u8; n];
                let m = raw.len().min(n);
                copy[..m].copy_from_slice(&raw[..m]);
                if pl.bps == 16.0 && le {
                    // JS は j + 1 < need (小数のこともある) まで入れ替える。受け皿の外 (j + 1 = n) は undefined を入れて 0 になる
                    let mut j = 0usize;
                    while ((j + 1) as f64) < need { if j + 1 < n { copy.swap(j, j + 1); } else if j < n { copy[j] = 0; } j += 2; }
                }
                owned = Some(copy);
            }
        }
        let data: &[u8] = owned.as_deref().unwrap_or(raw);
        let width = if !jpegs.is_empty() { jpegs[i].1 } else { pl.bw };
        let head = format!("<< /Type /XObject /Subtype /Image /Width {} /Height {}{} /ColorSpace {} /BitsPerComponent {}{}{}{} /Length {} >>\nstream\n",
            js_num(width), js_num(bh), if mk.is_some() { format!(" /SMask {} 0 R", mask_obj + i) } else { String::new() }, color_space, js_num(pl.bps), pl.decode,
            if filter.is_empty() { String::new() } else { format!(" /Filter {filter}") }, if parms.is_empty() { String::new() } else { format!(" /DecodeParms {parms}") }, data.len());
        pdf.obj(first_img + i, &[head.as_bytes(), data, b"\nendstream"]);
    }
    if let Some(icc) = icc {
        pdf.obj(icc_obj, &[format!("<< /N {} /Alternate {} /Length {} >>\nstream\n", js_num(pl.spp), pl.color_space, icc.len()).as_bytes(), icc, b"\nendstream"]);
    }
    if let Some(mk) = &mk {
        for i in 0..blocks {
            let bh = block_rows(i);
            let raw = sub(u8, mk.offsets[i], mk.offsets[i] + mk.counts[i]);
            let mut owned: Option<Vec<u8>> = None;
            let mut filter = "";
            if mk.comp == 5.0 { if raw.len() > 1 && raw[0] == 0 && raw[1] & 1 != 0 { return Wrap::Null; } filter = "/LZWDecode"; }
            else if mk.comp == 8.0 || mk.comp == 32946.0 { filter = "/FlateDecode"; }
            else if mk.comp == 32773.0 { filter = "/RunLengthDecode"; owned = packbits_for_pdf(raw); }
            else {
                let need = (pl.bw * mk.bps / 8.0).ceil() * bh;
                if (raw.len() as f64) < need {
                    let n = match to_index(need) { Some(n) => n, None => return Wrap::Range(need) };
                    let mut c = vec![0u8; n];
                    c[..raw.len()].copy_from_slice(raw);
                    owned = Some(c);
                }
            }
            let data: &[u8] = owned.as_deref().unwrap_or(raw);
            let head = format!("<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceGray /BitsPerComponent {}{} /Length {} >>\nstream\n",
                js_num(pl.bw), js_num(bh), js_num(mk.bps), if filter.is_empty() { String::new() } else { format!(" /Filter {filter}") }, data.len());
            pdf.obj(mask_obj + i, &[head.as_bytes(), data, b"\nendstream"]);
        }
    }
    let size = first_img + blocks + if icc.is_some() { 1 } else { 0 } + if mk.is_some() { blocks } else { 0 };
    let xref_at = pdf.out.len();
    let mut tbl = format!("xref\n0 {size}\n0000000000 65535 f \n");
    for n in 1..size { tbl.push_str(&format!("{:010} 00000 n \n", pdf.xref[n])); }
    pdf.push(tbl.as_bytes());
    pdf.push(format!("trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n").as_bytes());
    crate::set_result(pdf.out);
    Wrap::Ok
}

/// TIFF の 1 ページを PDF に包む。0 = 包めない (null)、1 = できた (結果の置き場に PDF、f64 の置き場に
/// [幅, 高さ, ICC, 圧縮, Photometric, ビット, サンプル, CCITT か, タイルか, ブロックの数, ブロックの幅, 高さ, 縦横を入れ替えたか, マスク])、
/// 2 = 長さに使えない数で受け皿を作ろうとした (f64 の置き場に [その数]。JS が new Uint8Array(数) で同じ例外を出す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pdf(file: *const u8, len: usize, desc: *const f64, n: usize) -> i32 { unsafe {
    let u8 = crate::bytes(file, len);
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(desc, n) };
    let mut meta = Vec::new();
    match wrap(u8, d, &mut meta) {
        Wrap::Null => 0,
        Wrap::Ok => { crate::OUT_F64 = meta; 1 }
        Wrap::Range(v) => { crate::OUT_F64 = vec![v]; 2 }
    }
}}

/// 埋め込みの ICC の位置と長さ (使えなければ -1)。d は [サンプルの数, TIFF_ICC_BYTES, タグ…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pdf_icc(file: *const u8, len: usize, desc: *const f64, n: usize) -> f64 { unsafe {
    let u8 = crate::bytes(file, len);
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(desc, n) };
    if d.len() < 2 { return -1.0; }
    let (tags, _) = read_tags(d, 2);
    match icc_of(u8, &tags, d[0], d[1]) {
        Some(icc) => { crate::OUT_F64 = vec![icc.len() as f64]; (icc.as_ptr() as usize - u8.as_ptr() as usize) as f64 }
        None => -1.0,
    }
}}

/// 試験のため: PackBits の 0x80 を抜く (結果の置き場。無ければ 0 を返して置かない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pdf_packbits(data: *const u8, len: usize) -> i32 { unsafe {
    match packbits_for_pdf(crate::bytes(data, len)) { Some(v) => { crate::set_result(v); 1 } None => 0 }
}}

/// 試験のため: 向きの変換行列 (f64 の置き場に 6 つ。無ければ 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pdf_orient(o: f64, w: f64, h: f64) -> i32 { unsafe {
    match orient_matrix(o, w, h) { Some(m) => { crate::OUT_F64 = m.to_vec(); 1 } None => 0 }
}}

// ---- BMP ------------------------------------------------------------------------------------------
// 【追加 0.9964】展開した RGBA を無圧縮の BMP (1・8・24 ビット) にする所 (0.9963 までは src/tiff/bmp.ts の rgbaToBmp)。
// 頭 (BITMAPFILEHEADER・BITMAPINFOHEADER・色の表) と、行の並べ替え (RGBA → BGR・灰色・白黒の 1 ビット)。行は JS が下から上へ置く
// (大きな絵でも部品の受け皿を大きくしないよう、行の帯ごとに呼ぶ)。RGBA が短いときの足りない画素は 0 (前の JS の undefined と同じ)。

/// BMP の頭。結果の置き場に頭と色の表 (画素の始まりまで)、f64 の置き場に [画素の始まり, 1 行のバイト数, 全体のバイト数]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_bmp_head(w: u32, h: u32, bits: u32) -> i32 { unsafe {
    let row = (w as u64 * bits as u64).div_ceil(32) * 4;
    let colors: u32 = if bits <= 8 { 1 << bits } else { 0 };
    let off = 14 + 40 + colors as u64 * 4;
    let size = off + row * h as u64;
    let mut b = vec![0u8; off as usize];
    b[0] = 0x42; b[1] = 0x4D;
    b[2..6].copy_from_slice(&(size as u32).to_le_bytes());
    b[10..14].copy_from_slice(&(off as u32).to_le_bytes());
    b[14..18].copy_from_slice(&40u32.to_le_bytes());
    b[18..22].copy_from_slice(&(w as i32).to_le_bytes());
    b[22..26].copy_from_slice(&(h as i32).to_le_bytes());
    b[26..28].copy_from_slice(&1u16.to_le_bytes());
    b[28..30].copy_from_slice(&(bits as u16).to_le_bytes());
    b[34..38].copy_from_slice(&((row * h as u64) as u32).to_le_bytes());
    b[38..42].copy_from_slice(&2835i32.to_le_bytes());
    b[42..46].copy_from_slice(&2835i32.to_le_bytes());
    b[46..50].copy_from_slice(&colors.to_le_bytes());
    if bits == 1 { b[54..62].copy_from_slice(&[0, 0, 0, 0, 255, 255, 255, 0]); }
    else if bits == 8 { for i in 0..256 { let p = 54 + i * 4; b[p] = i as u8; b[p + 1] = i as u8; b[p + 2] = i as u8; } }
    crate::set_result(b);
    crate::OUT_F64 = vec![off as f64, row as f64, size as f64];
    0
}}

/// RGBA の rows 行 (幅 w) を BMP の行にする。結果の置き場に 1 行ずつ上から (行の長さは tiff_bmp_head の 1 行のバイト数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_bmp_rows(data: *const u8, len: usize, w: u32, rows: u32, bits: u32) -> i32 { unsafe {
    let rgba = crate::bytes(data, len);
    let w = w as usize;
    let row = (w * bits as usize).div_ceil(32) * 4;
    let mut out = vec![0u8; row * rows as usize];
    let px = |i: usize| -> u8 { rgba.get(i).copied().unwrap_or(0) };
    for y in 0..rows as usize {
        let d = y * row;
        let s = y * w * 4;
        let o = &mut out[d..d + row];
        if bits == 24 {
            for x in 0..w { let i = s + x * 4; o[x * 3] = px(i + 2); o[x * 3 + 1] = px(i + 1); o[x * 3 + 2] = px(i); }
        } else if bits == 8 {
            for x in 0..w { o[x] = px(s + x * 4); }
        } else {
            for x in 0..w { if px(s + x * 4) & 128 != 0 { o[x >> 3] |= 128 >> (x & 7); } }
        }
    }
    crate::set_result(out);
    0
}}
