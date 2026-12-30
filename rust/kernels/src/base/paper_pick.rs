// 【追加 0.11946】用紙と図枠の選び方 (0.11945 までは TypeScript。控えは tests/unit/ref/small-11946/dwg-helpers.ts・post-process.ts)。
//   ・paper_size_of    図形の広がりに近い A 判 (DWG の LAYOUT が無いとき。dwg-helpers.ts の finishDocument)
//   ・viewport_is_sheet  用紙全体をそのまま映すビューポートか (同じく isOverallPageViewport・用紙の中心が 0,0 の壊れたもの)
//   ・title_block      図枠のブロックを名前で選ぶ (post-process.ts の detectPaperLayout。DXF も使う)
// と、旧 Word・RTF の表の列そろえ (src/office-core/word/reader.ts の alignGrid)
use crate::cad::common::acis::js_max;
use crate::base::jsutil::js_sort_by;
use crate::office::common::office_diff::Rd;
use crate::delivery::spec_tables::{upper, w};
use crate::OUT_F64;

/// 広がり bw × bh に一番近い A 判 (用紙から長い辺 40・短い辺 20 mm の余白を引いた大きさと比べる)。OUT_F64 に [幅, 高さ] (横長なら横、縦長なら縦)
#[unsafe(no_mangle)]
pub extern "C" fn paper_size_of(bw: f64, bh: f64) {
    let (l, s) = (js_max(bw, bh), crate::cad::common::acis::js_min(bw, bh));
    let (mut best, mut p) = (f64::INFINITY, (420.0, 297.0));
    for q in [(1189.0, 841.0), (841.0, 594.0), (594.0, 420.0), (420.0, 297.0), (297.0, 210.0)] {
        let score = f64::abs(q.0 - 40.0 - l) + f64::abs(q.1 - 20.0 - s);
        if score < best { best = score; p = q; }
    }
    unsafe { OUT_F64 = if bw >= bh { vec![p.0, p.1] } else { vec![p.1, p.0] }; }
}
/// 用紙全体のビューポート (AutoCAD が用紙空間に自動で作り、用紙をそのまま映す) か。モデルの側の中心・高さが用紙の側とほぼ同じ (大きさの ratio 倍まで。ratio が 0.2 以上のときは、少なくとも 1 まで)。
/// m はモデルの側の中心 x, y・高さ、p は用紙の側の中心 x, y・幅・高さ。戻り値の印: 1 = 用紙全体、2 = 用紙の中心がちょうど 0,0 で高さが同じ (読めていない)
#[unsafe(no_mangle)]
pub extern "C" fn viewport_is_sheet(mx: f64, my: f64, mh: f64, px: f64, py: f64, pw: f64, ph: f64, ratio: f64) -> i32 {
    let t = js_max(pw, ph) * ratio;
    let t = if ratio < 0.2 { t } else { js_max(1.0, t) };
    let all = (mx - px).abs() < t && (my - py).abs() < t && (mh - ph).abs() < t;
    all as i32 | ((px == 0.0 && py == 0.0 && (ph - mh).abs() < 0.001) as i32) << 1
}
/// 図枠のブロックの番号 (無ければ -1)。形: [数, (名前, 図枠にしてよいか (使われていず、図形がある))…]。
/// 決まった名前 (A0WAKU〜A4WAKU・A0〜A4) を先に、無ければ TITLE・BORDER・FRAME・WAKU・図枠を含む名前 (* で始まるものは除く)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn title_block(pool: *const u16, pn: usize, shape: *const f64, sn: usize) -> i32 { unsafe {
    let mut r = Rd { shape: std::slice::from_raw_parts(shape, sn), pool: if pn == 0 { &[] } else { std::slice::from_raw_parts(pool, pn) }, i: 0, at: 0 };
    let v: Vec<(&[u16], bool)> = (0..r.cnt()).map(|_| (r.s(), r.num() != 0.0)).collect();
    for n in ["A0WAKU", "A1WAKU", "A2WAKU", "A3WAKU", "A4WAKU", "A0", "A1", "A2", "A3", "A4"] {
        let n = w(n);
        if let Some(i) = v.iter().position(|x| x.1 && x.0 == &n[..]) { return i as i32; }
    }
    let keys = ["TITLE", "BORDER", "FRAME", "WAKU", "図枠"].map(w);
    v.iter().position(|x| x.1 && x.0.first() != Some(&0x2A) && { let u = upper(x.0); keys.iter().any(|k| u.windows(k.len()).any(|q| q == &k[..])) }).map_or(-1, |i| i as i32)
}}

/// ひと続きの表の行の列の境目をそろえる。a は行ごとに [セルの数 (欄の無い行は -1), 左端, (幅)…]。
/// OUT_F64 に、そろえるときは行ごとに [分けた後のセルの数 (欄の無い行は -1), (元のセルの番号, 何番目の切れ端か (分けないセルは -1), 幅)…]。境目がばらばらな表 (200 を超える) は空
#[unsafe(no_mangle)]
pub unsafe extern "C" fn table_align(a: *const f64, n: usize) { unsafe {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(a, n) };
    let mut rows: Vec<Option<(f64, &[f64])>> = Vec::new();
    let mut i = 0;
    while i < n {
        if a[i] < 0.0 { rows.push(None); i += 1; continue; }
        let k = a[i] as usize;
        rows.push(Some((a[i + 1], &a[i + 2..i + 2 + k])));
        i += 2 + k;
    }
    let mut edges = Vec::new();
    for (left, ws) in rows.iter().flatten() { let mut x = *left; for w in *ws { x += w; edges.push(x); } }
    js_sort_by(&mut edges, |a, b| a - b);
    let mut grid: Vec<f64> = Vec::new();
    for x in edges { if grid.last().is_none_or(|g| x - g > 20.0) { grid.push(x); } }
    let mut o = Vec::new();
    if grid.len() <= 200 {
        for r in &rows {
            let Some((left, ws)) = r else { o.push(-1.0); continue };
            let at = o.len();
            o.push(0.0);
            let mut x = *left;
            for (i, w) in ws.iter().enumerate() {
                let x1 = x + w;
                let mut a = x;
                let mut k = 0.0;
                for &g in grid.iter().filter(|&&g| g > x + 20.0 && g < x1 - 20.0) { o.extend([i as f64, k, g - a]); a = g; k += 1.0; }
                o.extend(if k == 0.0 { [i as f64, -1.0, *w] } else { [i as f64, k, x1 - a] });
                x = x1;
            }
            o[at] = ((o.len() - at - 1) / 3) as f64;
        }
    }
    OUT_F64 = o;
}}
