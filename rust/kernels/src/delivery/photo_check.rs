// 【追加 0.11946】写真の確かめ (src/common/photo-check.ts から。何を見るかはその頭の説明に。0.11945 までは TypeScript と DOMParser、
//   控えは tests/unit/ref/small-11946/photo-check.ts)。
//   ・photo_plan      PHOTO.XML と INDEX_C・INDEX_D から、確かめる写真の並びを作る
//   ・jpeg_facts      JPEG の頭から、Exif の撮影日・画素数・小黒板の記入内容を読む
//   ・photo_findings  読んだ写真の中身と管理項目から指摘を作る
//   ・board_diffs     小黒板と管理ファイルの項目の食い違い (src/common/delivery/chalkboard.ts から。写真の属性の欄でも使う)
// 写真のバイト列を読む順番・大きさの上限・SHA-256 は JS (app/delivery/spec-check-view)
use crate::delivery::chalkboard::{board_from_apps, Board};
use crate::base::jsnum::js_round;
use crate::base::jsutil::js_num_str;
use crate::office::common::office_diff::Rd;
use crate::geo::soil::eq;
use crate::delivery::spec_tables::{nfkc, trim, upper, w, S};
use crate::delivery::spec_xml::{bare, unpack};
use crate::base::xml::{js_ws, json_str, parse, Child, Doc};
use crate::{bytes, set_result};
use std::collections::{HashMap, HashSet, VecDeque};

const DIVISIONS: [&str; 9] = ["着手前及び完成写真", "施工状況写真", "安全管理写真", "使用材料写真", "品質管理写真", "出来形管理写真", "災害写真", "事故写真", "その他"];
/// 小黒板と比べる項目 (chalkboard.ts の BOARD_COMPARE と同じ順)
const COMPARE: [&str; 7] = ["写真-大分類", "写真区分", "工種", "種別", "細別", "撮影箇所", "写真タイトル"];
const PIXELS_LOW: f64 = 950_000.0;
const PIXELS_HIGH: f64 = 3_200_000.0;

unsafe fn u16s<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // 呼び手が渡した UTF-16 の並び (0 個なら空)
fn cut(p: &[u16]) -> usize { p.iter().rposition(|&c| c == 0x2F).map_or(0, |i| i + 1) }   // 最後の / の次の位置 (無ければ 0)
fn dir_of(p: &[u16]) -> &[u16] { &p[..cut(p)] }   // パスのフォルダーの部分 (終わりの / つき)
fn base_of(p: &[u16]) -> &[u16] { &p[cut(p)..] }   // パスのファイル名の部分
fn cat(parts: &[&[u16]]) -> S { parts.concat() }   // 文字の並びをつなぐ

// ---- 写真の並び ---------------------------------------------------------------------------------------
fn first_kids(d: &Doc, e: usize) -> impl DoubleEndedIterator<Item = usize> + '_ { d.els[e].kids.iter().filter_map(|c| match c { Child::E(k) => Some(*k), _ => None }) }   // 直下の子の要素
/// e から幅の順 (近い段から) にたどって、子の要素の無い要素の名前ごとに最初のものの文字を集める
fn leaves(d: &Doc, e: usize) -> HashMap<&[u16], S> {
    let mut out: HashMap<&[u16], S> = HashMap::new();
    let mut q = VecDeque::from([e]);
    while let Some(e) = q.pop_front() {
        let n = q.len();
        q.extend(first_kids(d, e));
        if q.len() == n { out.entry(&d.els[e].local[..]).or_insert_with(|| trim(&d.text(e)).to_vec()); }
    }
    out
}
fn root(text: &[u16]) -> Option<Doc> { let d = parse(&bare(text)); if d.broken || d.root.is_none() { None } else { Some(d) } }   // XML を読む (壊れているか、根の要素が無ければ None)

/// f は成果品の全ファイルの格納パス、x は管理ファイルの [格納パス, 中身]… (どちらも長さを前に付けて並べた UTF-16、spec_xml.rs の unpack)。
/// RESULT に写真の並びの JSON (SpecPhoto)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn photo_plan(fp: *const u16, fl: usize, xp: *const u16, xl: usize) { unsafe {
    let mut by: HashMap<S, &[u16]> = HashMap::new();
    for p in unpack(u16s(fp, fl)).into_iter().flatten() { by.insert(upper(p), p); }
    let xs = unpack(u16s(xp, xl));
    let xs: Vec<(&[u16], &[u16])> = xs.as_chunks::<2>().0.iter().map(|c| (c[0].unwrap_or(&[]), c[1].unwrap_or(&[]))).collect();
    let mut index: HashMap<S, (S, S, bool)> = HashMap::new();   // 根 (大文字) → 工期の始まり・終わり・工事か
    for (p, t) in &xs {
        let b = upper(base_of(p));
        let c = eq(&b, "INDEX_C.XML");
        if !c && !eq(&b, "INDEX_D.XML") { continue; }
        let Some(d) = root(t) else { continue };
        let l = leaves(&d, d.root.unwrap());
        let get = |k: &str| l.get(&w(k)[..]).cloned().unwrap_or_default();
        index.insert(upper(dir_of(p)), (get(if c { "工期開始日" } else { "履行期間-着手" }), get(if c { "工期終了日" } else { "履行期間-完了" }), c));
    }
    let (pic, slash) = (w("PIC/"), 0x2Fu16);
    let names = ["写真ファイル名", "撮影年月日", "写真区分"].map(w);
    let terms = COMPARE.map(w);
    let mut o = String::from("[");
    for (p, t) in &xs {
        if !eq(&upper(base_of(p)), "PHOTO.XML") { continue; }
        let dir = dir_of(p);   // …/PHOTO/
        let Some(term) = index.get(&upper(dir_of(&dir[..dir.len().saturating_sub(1)]))) else { continue };   // 根の管理ファイルの無い PHOTO.XML は見ない
        let Some(d) = root(t) else { continue };   // 書き方の誤りは簡易整合確認の本体が言う
        let mut st = vec![d.root.unwrap()];
        while let Some(e) = st.pop() {
            if !eq(&d.els[e].local, "写真情報") { st.extend(first_kids(&d, e).rev()); continue; }
            let l = leaves(&d, e);
            let get = |k: &S| l.get(&k[..]).map_or(&[][..], |v| &v[..]);
            let name = get(&names[0]);
            if name.is_empty() { continue; }
            let rel: S = name.iter().map(|&c| if c == 0x5C { slash } else { c }).collect();
            let full = if rel.contains(&slash) { cat(&[dir, &rel]) } else { cat(&[dir, &pic, &rel]) };
            let path = by.get(&upper(&full)).filter(|p| !p.is_empty()).or_else(|| by.get(&upper(&cat(&[dir, &pic, base_of(&rel)]))));
            if o.len() > 1 { o.push(','); }
            let mut f = |k: &str, v: &[u16]| { o.push_str(k); json_str(&mut o, v); };
            f("{\"xml\":", p);
            f(",\"name\":", name);
            match path { Some(p) => f(",\"path\":", p), None => o.push_str(",\"path\":null") }
            let mut f = |k: &str, v: &[u16]| { o.push_str(k); json_str(&mut o, v); };
            f(",\"date\":", get(&names[1]));
            f(",\"division\":", get(&names[2]));
            f(",\"start\":", &term.0);
            f(",\"end\":", &term.1);
            o.push_str(if term.2 { ",\"construction\":true,\"terms\":{" } else { ",\"construction\":false,\"terms\":{" });
            for (i, k) in terms.iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, k); o.push(':'); json_str(&mut o, get(k)); }
            o.push_str("}}");
        }
    }
    o.push(']');
    set_result(o.into_bytes());
}}

// ---- JPEG の頭 ----------------------------------------------------------------------------------------
/// RESULT に {"exifDate":…,"w":…,"h":…,"more":true,"terms":[[名前, 値]…]} (無いものは付けない)。JPEG でなければ null。
/// more: 頭だけでは SOF (画素数) まで届かなかった (呼ぶ側はもっと長く読んで呼び直す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpeg_facts(p: *const u8, n: usize) { unsafe {
    let b = bytes(p, n);
    if n < 4 || b[0] != 0xFF || b[1] != 0xD8 { set_result(b"null".to_vec()); return; }
    let mut date: Option<Vec<u8>> = None;
    let mut apps: Vec<(u8, &[u8])> = Vec::new();   // 小黒板の記入内容 (XMP と、XML の区画) の材料。区画は SOF より前にある
    let (mut off, mut size, mut more) = (2, None, true);
    while off + 4 <= n {
        let m = b[off + 1];
        if b[off] != 0xFF { more = false; break; }
        if m == 0xFF { off += 1; continue; }
        if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) { off += 2; continue; }
        let len = (b[off + 2] as usize) << 8 | b[off + 3] as usize;
        if m == 0xDA || m == 0xD9 || len < 2 { more = false; break; }
        if off + 2 + len > n { break; }
        let seg = &b[off + 4..off + 2 + len];
        // SOF0〜SOF15 (DHT C4・JPG C8・DAC CC を除く): 精度 1・高さ 2・幅 2
        if (0xC0..=0xCF).contains(&m) && !matches!(m, 0xC4 | 0xC8 | 0xCC) && seg.len() >= 5 {
            size = Some(((seg[1] as u32) << 8 | seg[2] as u32, (seg[3] as u32) << 8 | seg[4] as u32));
            more = false;
            break;
        }
        if m == 0xE1 && date.is_none() { date = crate::image::exif::date_of(seg); }
        if (0xE0..=0xEF).contains(&m) { apps.push((m, seg)); }
        off += 2 + len;
    }
    let mut o = match &date { Some(d) => format!("{{\"exifDate\":\"{}\"", String::from_utf8_lossy(d)), None => String::from("{\"exifDate\":null") };
    if let Some((h, w)) = size { o.push_str(&format!(",\"h\":{h},\"w\":{w}")); }
    if more { o.push_str(",\"more\":true"); } else if let Some(Board { terms, .. }) = board_from_apps(&apps) {
        o.push_str(",\"terms\":[");
        for (i, (k, v)) in terms.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(&mut o, k); o.push(','); json_str(&mut o, v); o.push(']'); }
        o.push(']');
    }
    o.push('}');
    set_result(o.into_bytes());
}}

// ---- 小黒板との食い違い --------------------------------------------------------------------------------
/// 両方に値があって、全角・半角と空白の違いを除いても違うもの: (項目の番号, 黒板, 管理ファイル)
fn diffs<'a>(board: &[&'a [u16]], xml: &[&'a [u16]]) -> Vec<(usize, &'a [u16], &'a [u16])> {
    let norm = |s: &[u16]| -> S { nfkc(s).into_iter().filter(|&c| !js_ws(c)).collect() };
    (0..COMPARE.len()).filter_map(|i| { let (a, b) = (trim(board[i]), trim(xml[i])); if !a.is_empty() && !b.is_empty() && norm(a) != norm(b) { Some((i, a, b)) } else { None } }).collect()
}
/// 形 (office_diff.rs の Rd): 黒板の 7 項目・管理ファイルの 7 項目 (COMPARE の順)。RESULT に [[項目の番号, 黒板, 管理ファイル]…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn board_diffs(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = Rd { shape: std::slice::from_raw_parts(shape, sn), pool: u16s(pool, pn), i: 0, at: 0 };
    let a: Vec<&[u16]> = (0..14).map(|_| r.s()).collect();
    let mut o = String::from("[");
    for (i, x, y) in diffs(&a[..7], &a[7..]) { if o.len() > 1 { o.push(','); } o.push_str(&format!("[{i},")); json_str(&mut o, x); o.push(','); json_str(&mut o, y); o.push(']'); }
    o.push(']');
    set_result(o.into_bytes());
}}

// ---- 指摘 ---------------------------------------------------------------------------------------------
struct Photo<'a> { xml: &'a [u16], name: &'a [u16], path: Option<&'a [u16]>, date: &'a [u16], div: &'a [u16], start: &'a [u16], end: &'a [u16], cons: bool,   // 写真 1 枚の、管理ファイルの記録と写真のファイルの値
    exif: Option<&'a [u16]>, exif_read: bool, w: f64, h: f64, hash: Option<&'a [u16]>, board: Option<Vec<&'a [u16]>>, terms: Vec<&'a [u16]> }
/// CCYY-MM-DD の形か
fn ymd(s: &[u16]) -> bool { s.len() == 10 && s.iter().enumerate().all(|(i, &c)| if i == 4 || i == 7 { c == 0x2D } else { (0x30..=0x39).contains(&c) }) }

/// 形 (Rd): 写真の数、写真ごとに xml・name・path (null)・date・division・start・end・工事か・exifDate の印 (0 読んでいない・1 無い・2 あり)・exifDate・
///   w・h・hash (null)・terms の有無 (あれば 7 項目)・board の有無 (あれば 7 項目)。RESULT に指摘の JSON ({path, level, msg, fix?}…)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn photo_findings(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = Rd { shape: std::slice::from_raw_parts(shape, sn), pool: u16s(pool, pn), i: 0, at: 0 };
    let n = r.cnt();
    let ps: Vec<Photo> = (0..n).map(|_| {
        let (xml, name, path, date, div, start, end, cons) = (r.s(), r.s(), r.opt(), r.s(), r.s(), r.s(), r.s(), r.num() != 0.0);
        let (ex, exif, w, h, hash) = (r.num(), r.s(), r.num(), r.num(), r.opt());
        let terms = if r.num() != 0.0 { (0..7).map(|_| r.s()).collect() } else { Vec::new() };
        let board = if r.num() != 0.0 { Some((0..7).map(|_| r.s()).collect()) } else { None };
        Photo { xml, name, path: path.filter(|p| !p.is_empty()), date, div, start, end, cons, exif: if ex == 2.0 { Some(exif) } else { None }, exif_read: ex != 0.0, w, h, hash: hash.filter(|p| !p.is_empty()), board, terms }
    }).collect();
    let mut o = String::from("[");
    let mut out = |path: &[u16], level: &str, msg: &str, fix: Option<&str>| {
        if o.len() > 1 { o.push(','); }
        o.push_str("{\"path\":");
        json_str(&mut o, path);
        o.push_str(",\"level\":\"");
        o.push_str(level);
        o.push_str("\",\"msg\":");
        json_str(&mut o, &w(msg));
        if let Some(f) = fix { o.push_str(",\"fix\":"); json_str(&mut o, &w(f)); }
        o.push('}');
    };
    let t = |s: &[u16]| String::from_utf16_lossy(s);
    let mut groups: Vec<(S, Vec<usize>, Vec<usize>)> = Vec::new();   // 写真の管理ファイルと同じ所の PIC フォルダごとの、Exif の無い写真・画素数の外れた写真
    let mut gi: HashMap<S, usize> = HashMap::new();
    let mut bad: Vec<(&[u16], Vec<(&[u16], usize)>)> = Vec::new();   // PHOTO.XML → 区分 → 枚数
    let divs = DIVISIONS.map(w);
    for (i, p) in ps.iter().enumerate() {
        if p.cons && !p.div.is_empty() && !divs.iter().any(|d| d == p.div) {
            let k = bad.iter().position(|b| b.0 == p.xml).unwrap_or_else(|| { bad.push((p.xml, Vec::new())); bad.len() - 1 });
            match bad[k].1.iter_mut().find(|d| d.0 == p.div) { Some(d) => d.1 += 1, None => bad[k].1.push((p.div, 1)) }
        }
        let Some(path) = p.path else { continue };
        if ymd(p.date) {
            let d = t(p.date);
            if let Some(e) = p.exif.filter(|e| !e.is_empty() && *e != p.date) {
                out(path, "warn", &format!("PHOTO.XML の撮影年月日と、写真の撮影日時 (Exif) の日が違います (撮影年月日 {d}・Exif {})", t(e)), Some("撮影した日を確かめ、PHOTO.XML の撮影年月日を直してください (写真そのものは編集しないでください)"));
            }
            if ymd(p.start) && ymd(p.end) {
                let what = if p.cons { "工期" } else { "履行期間" };
                if p.date < p.start && p.div != &divs[0][..] {
                    out(path, "warn", &format!("撮影年月日が{what}の始まりより前です ({d}。{what}の始まり {})", t(p.start)), Some("撮影年月日と、写真区分 (着手前の写真なら「着手前及び完成写真」) を確かめてください"));
                } else if p.date > p.end {
                    out(path, "warn", &format!("撮影年月日が{what}の終わりより後です ({d}。{what}の終わり {})", t(p.end)), Some(&format!("撮影年月日と{what}を確かめてください")));
                }
            }
        }
        // 小黒板の記入内容と PHOTO.XML の項目 (両方に値があって違うもの)
        if let (Some(b), false) = (&p.board, p.terms.is_empty()) {
            for (k, x, y) in diffs(b, &p.terms) {
                out(path, "warn", &format!("小黒板の記入内容と PHOTO.XML の <{}> が違います (小黒板「{}」・PHOTO.XML「{}」)", COMPARE[k], t(x), t(y)),
                    Some("写真の小黒板と管理項目のどちらが正しいか確かめ、PHOTO.XML を直してください (写真そのものは編集しないでください)"));
            }
        }
        let no_exif = p.exif_read && p.exif.is_none();
        let px = p.w * p.h;
        let off = p.w != 0.0 && p.h != 0.0 && (px < PIXELS_LOW || px > PIXELS_HIGH);
        if no_exif || off {
            let dir = cat(&[dir_of(p.xml), &w("PIC/")]);
            let g = *gi.entry(dir.clone()).or_insert_with(|| { groups.push((dir, Vec::new(), Vec::new())); groups.len() - 1 });
            if no_exif { groups[g].1.push(i); }
            if off { groups[g].2.push(i); }
        }
    }
    let eg = |l: &[usize], f: &dyn Fn(&Photo) -> String| l.iter().take(3).map(|&i| f(&ps[i])).collect::<Vec<_>>().join("・") + if l.len() > 3 { " ほか" } else { "" };
    let base = |p: &Photo| t(base_of(p.path.unwrap_or(p.name)));
    for (dir, a, b) in &groups {
        if !a.is_empty() { out(dir, "info", &format!("Exif の撮影日時が無い写真が {} 枚あります ({})。撮影年月日を写真と照らし合わせられません", a.len(), eg(a, &base)), None); }
        if !b.is_empty() {
            let f = |p: &Photo| format!("{} {}×{} = {}万画素", base(p), js_num_str(p.w), js_num_str(p.h), js_num_str(js_round(p.w * p.h / 10000.0)));
            out(dir, "warn", &format!("画素数が目安 (100万〜300万画素程度) を外れる写真が {} 枚あります ({})", b.len(), eg(b, &f)),
                Some("小黒板の文字が読める大きさで、100万〜300万画素程度で撮ってください (協議で決めたのなら、そのままでかまいません)"));
        }
    }
    for (xml, m) in &bad { for (d, n) in m {
        out(xml, "warn", &format!("<写真区分> が写真管理基準の区分にありません (「{}」 {n} 枚)", t(d)), Some(&format!("写真区分は {} のどれかにしてください", DIVISIONS.join("・"))));
    } }
    // 中身の同じ写真
    let mut same: Vec<Vec<usize>> = Vec::new();
    let (mut hi, mut seen): (HashMap<&[u16], usize>, HashSet<&[u16]>) = (HashMap::new(), HashSet::new());
    for (i, p) in ps.iter().enumerate() {
        let (Some(path), Some(h)) = (p.path, p.hash) else { continue };
        if !seen.insert(path) { continue; }
        let k = *hi.entry(h).or_insert_with(|| { same.push(Vec::new()); same.len() - 1 });
        same[k].push(i);
    }
    for l in same.iter().filter(|l| l.len() > 1) {
        for &i in l {
            let others: Vec<usize> = l.iter().take(5).copied().filter(|&q| q != i).collect();   // 例に出すのは 3 枚と「ほか」だけなので、先頭の 5 枚から選ぶ
            out(ps[i].path.unwrap(), "warn", &format!("中身が同じ写真があります ({})", eg(&others, &base)), Some("同じ写真を 2 回納めていないか確かめてください"));
        }
    }
    o.push(']');
    set_result(o.into_bytes());
}}
