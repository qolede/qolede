// 【追加 0.9461】PDF の簡易な確かめ (pdf-facts) の文字探し。作者の依頼「PDF の簡易確かめの文字探しに関係する処理を Rust/WebAssembly に移す」
// (2026-12-18)。0.9460 までは formats/pdf/pdf-facts-scan.ts が、ファイルを TextDecoder('latin1') で文字にし、名前の # 書きを戻し
// (unhashNames)、正規表現を 20 回ほど当てていた。ここではバイトのまま 1 回なめて同じ事実を拾う。
//
// 前の正規表現と同じ結果にするための決まり (前の TypeScript は tests/unit/ref/pdf-facts-scan-ts.ts に凍結):
//   ・latin1 の名前の TextDecoder は windows-1252。1 バイト = 1 字なので位置はバイトの位置と同じ。
//   ・\s は 0x09〜0x0D・0x20 と 0xA0 (U+00A0。0x80〜0x9F は windows-1252 で空白でない字になる)。\d は 0〜9。
//     \b の語の字は A〜Z・a〜z・0〜9・_ (JS の u 旗の無い式)。# 書きを戻した字 (U+0080〜U+00FF) もバイトの値で同じに扱える
//     (U+0085 は JS の \s でない。U+00A0 だけが空白)。
//   ・正規表現の繰り返し (\s*・\d+) の後ろはどれも繰り返しの字で始まらないので、後戻りは結果を変えない。決め打ちで読める。
//   ・数え上げ (/FontFile・/Type /Font) と動作の集まりは、同じ所から始まる一致が重ならないので、位置ごとに見ればよい。
//   ・フォントの記述子の番号は JS の Number (正しく丸めた f64) と同じに Rust の parse::<f64> で比べる。
//
// 受け渡し: JS がファイルのバイト (大きなファイルは先頭の半分 + 0x0A + 末尾の半分) を受け皿に置き、pdf_facts(data, len, check) を呼ぶ。
// 状態: 0 = できた (RESULT に 20 バイト)、3 = PDF でない (先頭 1024 バイトに %PDF- が無い。JS は null)。RESULT の並び:
//   [0] 版の上の字 (無ければ 0)  [1] 版の下の字  [2] PDF/A の part の字 (無ければ 0)  [3] conformance の字 (大文字。無ければ 0)
//   [4] 印: 1 暗号化・2 埋め込みファイル・4 オブジェクトストリーム・8 しおり・16 OpenAction・32 AA
//   [5] /S の動作 (ACTIONS の順に 1・2・4…128)  [6] 1 = /JS・名前の木の JavaScript、2 = /Subtype /RichMedia (/S で見つからなかったとき)
//   [7] 0  [8..12] /FontFile の数  [12..16] /Type /Font の数  [16..20] 埋め込まれていないフォントの数 (どれも u32、リトル エンディアン)
use std::vec::Vec;

#[inline]
fn is_ws(c: u8) -> bool { matches!(c, 0x09..=0x0D | 0x20 | 0xA0) }   // PDF の空白の文字か
#[inline]
fn is_word(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' }   // 英数字か _ か (正規表現の \w)
/// 名前に使えない字 (前の式の [\s/<>[\](){}%])
#[inline]
fn is_stop(c: u8) -> bool { is_ws(c) || matches!(c, b'/' | b'<' | b'>' | b'[' | b']' | b'(' | b')' | b'{' | b'}' | b'%') }
/// p の所が語の切れ目 (\b、前が語の字のとき): 終わりか、語の字でない
#[inline]
fn word_end(s: &[u8], p: usize) -> bool { p >= s.len() || !is_word(s[p]) }
#[inline]
fn at(s: &[u8], p: usize, w: &[u8]) -> bool { s.len() >= p + w.len() && &s[p..p + w.len()] == w }   // 位置 p に並び w があるか
/// \s* を読み飛ばした所
#[inline]
fn skip_ws(s: &[u8], mut p: usize) -> usize { while p < s.len() && is_ws(s[p]) { p += 1; } p }
/// \d+ を読み飛ばした所 (1 つも無ければ None)
#[inline]
fn digits(s: &[u8], p: usize) -> Option<usize> {
    let mut e = p;
    while e < s.len() && s[e].is_ascii_digit() { e += 1; }
    if e > p { Some(e) } else { None }
}
/// \s+ を読み飛ばした所 (1 つも無ければ None)
#[inline]
fn ws1(s: &[u8], p: usize) -> Option<usize> { let e = skip_ws(s, p); if e > p { Some(e) } else { None } }
/// 参照 \d+\s+\d+\s+R (b なら後ろに \b)
fn ref_at(s: &[u8], p: usize, b: bool) -> bool {
    let r = (|| { let p = digits(s, p)?; let p = ws1(s, p)?; let p = digits(s, p)?; ws1(s, p) })();
    match r { Some(p) => p < s.len() && s[p] == b'R' && (!b || word_end(s, p + 1)), None => false }
}
/// 辞書か参照 (?:<<|\d+\s+\d+\s+R\b)
#[inline]
fn dict_or_ref(s: &[u8], p: usize) -> bool { at(s, p, b"<<") || ref_at(s, p, true) }
/// s の from から w を探す
fn find(s: &[u8], w: &[u8], from: usize) -> Option<usize> {
    if w.is_empty() || s.len() < w.len() { return None; }
    let last = s.len() - w.len();
    let mut i = from;
    while i <= last {
        {
            let k = s[i..=last].iter().position(|&c| c == w[0])?; i += k; if &s[i..i + w.len()] == w { return Some(i); } i += 1; }
    }
    None
}
/// s の中で w が最後に出る所 (JS の lastIndexOf)
fn rfind(s: &[u8], w: &[u8]) -> Option<usize> {
    if s.len() < w.len() { return None; }
    (0..=s.len() - w.len()).rev().find(|&i| &s[i..i + w.len()] == w)
}
/// /Name\s*... の式を s のどこかで満たすか (key は / を含む。f は key の直後の位置で残りを見る)
fn any_key(s: &[u8], key: &[u8], f: impl Fn(&[u8], usize) -> bool) -> bool {
    let mut i = 0;
    while let Some(p) = find(s, key, i) { if f(s, p + key.len()) { return true; } i = p + 1; }
    false
}

/// 名前 (/ で始まる語) の中の # 書きを字に戻す (前の unhashNames と同じ。# が無ければ None)
fn unhash(s: &[u8]) -> Option<Vec<u8>> {
    let mut i = s.iter().position(|&c| c == b'#')?;
    let mut out: Vec<u8> = Vec::new();
    let (mut last, mut changed) = (0usize, false);
    let mut seen = 0usize;
    let hex = |c: u8| (c as char).to_digit(16);
    loop {
        // # の前に区切りの字が無く / まで戻れれば、その / から区切りの前までが 1 つの名前
        let mut j = i as isize - 1;
        let low = last.max(seen);   // 【変更 0.14101】前の # より手前はもう見た (区切りの無い長い並びで何度も戻らない)
        while j >= low as isize && !is_stop(s[j as usize]) { j -= 1; }
        let next_from;
        if j >= low as isize && s[j as usize] == b'/' {
            let j = j as usize;
            let mut e = i + 1;
            while e < s.len() && !is_stop(s[e]) { e += 1; }
            out.extend_from_slice(&s[last..j]);
            let mut k = j;
            while k < e {
                if s[k] == b'#' && k + 2 < e
                    && let (Some(a), Some(b)) = (hex(s[k + 1]), hex(s[k + 2])) { out.push((a * 16 + b) as u8); k += 3; continue; }
                out.push(s[k]);
                k += 1;
            }
            last = e;
            changed = true;
            next_from = e;
        } else {
            next_from = i + 1;
            seen = i;
        }
        match s.get(next_from..).and_then(|t| t.iter().position(|&c| c == b'#')) {
            Some(k) => i = next_from + k,
            None => break,
        }
    }
    if !changed { return None; }
    out.extend_from_slice(&s[last..]);
    Some(out)
}

/// PDF/A の pdfaid:<name> の値の字 (属性の形 name\s*=\s*["'](X)["'] と要素の形 <name>\s*(X)\s*<)。最初に一致したもの
fn pdfaid(s: &[u8], name: &[u8], ok: impl Fn(u8) -> bool) -> u8 {
    let mut i = 0;
    while let Some(p) = find(s, name, i) {
        let e = p + name.len();
        // 要素の形は < の所から始まるので、同じ所の属性の形より前
        if p > 0 && s[p - 1] == b'<' && at(s, e, b">") {
            let q = skip_ws(s, e + 1);
            if q < s.len() && ok(s[q]) {
                let r = skip_ws(s, q + 1);
                if at(s, r, b"<") { return s[q]; }
            }
        }
        let q = skip_ws(s, e);
        if at(s, q, b"=") {
            let q = skip_ws(s, q + 1);
            if q + 2 < s.len() && (s[q] == b'"' || s[q] == b'\'') && ok(s[q + 1]) && (s[q + 2] == b'"' || s[q + 2] == b'\'') { return s[q + 1]; }
        }
        i = p + 1;
    }
    0
}

const ACTIONS: [&[u8]; 8] = [b"Launch", b"GoToR", b"GoToE", b"URI", b"SubmitForm", b"ImportData", b"JavaScript", b"RichMedia"];
const FONT_OBJ_SPAN: usize = 16384;

struct FontObj { desc: bool, start: isize, num: f64, lo: usize, hi: usize }   // 書体の物 1 つ (記述の物か・始まり・物の番号・見る範囲)

/// /Subtype\s*/<name>\b
fn subtype_is(b: &[u8], names: &[&[u8]]) -> bool {
    any_key(b, b"/Subtype", |s, p| { let q = skip_ws(s, p); at(s, q, b"/") && names.iter().any(|n| at(s, q + 1, n) && word_end(s, q + 1 + n.len())) })
}
/// /FontFile[23]?\b
fn font_file_at(s: &[u8], p: usize) -> bool { word_end(s, p) || (p < s.len() && (s[p] == b'2' || s[p] == b'3') && word_end(s, p + 1)) }

/// /Type /Font(Descriptor)? の置き場所 at から、それを含むオブジェクトの中身の範囲と番号 (前の fontObjects)
fn font_obj(s: &[u8], at_: usize, desc: bool) -> FontObj {
    let w0 = at_.saturating_sub(FONT_OBJ_SPAN);
    let before = &s[w0..at_];
    let after = &s[at_..(at_ + FONT_OBJ_SPAN).min(s.len())];
    let ob = rfind(before, b" obj").map_or(-1, |x| x as isize);
    let st = ob.max(rfind(before, b"endobj").map_or(-1, |x| x as isize));
    let en = find(after, b"endobj", 0);
    let start = if st < 0 { -1 } else { (w0 as isize) + st };
    let mut num = -1.0;
    if ob >= 0 && ob == st {
        // /(\d+)\s+\d+$/ を ob の前の 24 字に当てる (最初の一致 = 終わりの「数字 空白 数字」の前の数字の並びの頭)
        let t = &before[(ob as usize).saturating_sub(24)..ob as usize];
        let mut k = t.len();
        while k > 0 && t[k - 1].is_ascii_digit() { k -= 1; }
        if k < t.len() {
            let mut m = k;
            while m > 0 && is_ws(t[m - 1]) { m -= 1; }
            if m < k {
                let mut d = m;
                while d > 0 && t[d - 1].is_ascii_digit() { d -= 1; }
                if d < m { num = parse_num(&t[d..m]); }
            }
        }
    }
    let lo = if start < 0 { w0 } else { start as usize };
    let hi = match en { Some(e) => at_ + e, None => at_ + after.len() };
    FontObj { desc, start, num, lo, hi }
}
/// 数字の並びを JS の Number と同じ値に
fn parse_num(d: &[u8]) -> f64 { std::str::from_utf8(d).ok().and_then(|t| t.parse::<f64>().ok()).unwrap_or(f64::NAN) }

/// 埋め込まれていないフォントの数 (前の countMissingFonts)
fn count_missing(s: &[u8], objs: &[FontObj]) -> u32 {
    let mut type3: Vec<u64> = Vec::new();
    for o in objs {
        let b = if o.lo <= o.hi { &s[o.lo..o.hi] } else { &s[0..0] };
        if o.desc || !subtype_is(b, &[b"Type3"]) { continue; }
        // /FontDescriptor\s+(\d+)\s+\d+\s+R\b の最初の一致
        let mut i = 0;
        while let Some(p) = find(b, b"/FontDescriptor", i) {
            let e = p + 15;
            if let Some(q) = ws1(b, e)
                && let Some(d) = digits(b, q)
                    && ref_at(b, q, true) { type3.push(parse_num(&b[q..d]).to_bits()); break; }
            i = p + 1;
        }
    }
    let (mut missing, mut last) = (0u32, -2isize);
    for o in objs {
        let b = if o.lo <= o.hi { &s[o.lo..o.hi] } else { &s[0..0] };
        if o.desc {
            if !any_key(b, b"/FontFile", font_file_at) && !(o.num >= 0.0 && type3.contains(&o.num.to_bits())) && !subtype_is(b, &[b"Type3"]) { missing += 1; }
            continue;
        }
        if subtype_is(b, &[b"Type0", b"Type3"]) || any_key(b, b"/FontDescriptor", word_end) { continue; }
        if o.start >= 0 && o.start == last { continue; }
        missing += 1;
        last = o.start;
    }
    missing
}

fn scan(raw: &[u8], check: bool) -> Option<Vec<u8>> {   // PDF の中身を調べて事実のバイト列を作る (check が真なら先頭に %PDF- があるか確かめる)
    if check && find(&raw[..raw.len().min(1024)], b"%PDF-", 0).is_none() { return None; }
    let un = unhash(raw);
    let s: &[u8] = un.as_deref().unwrap_or(raw);
    let mut out = vec![0u8; 20];
    // 版 /%PDF-(\d\.\d)/ (先頭 1024 字)
    let h = &s[..s.len().min(1024)];
    let mut i = 0;
    while let Some(p) = find(h, b"%PDF-", i) {
        if p + 8 <= h.len() && h[p + 5].is_ascii_digit() && h[p + 6] == b'.' && h[p + 7].is_ascii_digit() { out[0] = h[p + 5]; out[1] = h[p + 7]; break; }
        i = p + 1;
    }
    out[2] = pdfaid(s, b"pdfaid:part", |c| c.is_ascii_digit());
    out[3] = pdfaid(s, b"pdfaid:conformance", |c| c.is_ascii_alphabetic()).to_ascii_uppercase();
    let (mut flags, mut acts, mut js, mut rich) = (0u8, 0u8, false, false);
    let (mut font_files, mut fonts) = (0u32, 0u32);
    let mut objs: Vec<FontObj> = Vec::new();
    // / の所ごとに、続く名前で式を見分ける
    let mut i = 0;
    while let Some(k) = s.get(i..).and_then(|t| t.iter().position(|&c| c == b'/')) {
        let p = i + k + 1;   // 名前の頭
        i = p;
        let Some(&c0) = s.get(p) else { break; };
        match c0 {
            b'S' => {
                // /S\s*/(Launch|…|JavaScript)\b|(RichMedia)
                let q = skip_ws(s, p + 1);
                if at(s, q, b"/") {
                    for (n, a) in ACTIONS.iter().enumerate() {
                        if at(s, q + 1, a) && (n == 7 || word_end(s, q + 1 + a.len())) { acts |= 1 << n; break; }
                    }
                }
                // /Subtype\s*/RichMedia\b
                if at(s, p, b"Subtype") {
                    let q = skip_ws(s, p + 7);
                    if at(s, q, b"/RichMedia") && word_end(s, q + 10) { rich = true; }
                }
            }
            b'J' => {
                if at(s, p, b"JS") {
                    let q = skip_ws(s, p + 2);
                    if at(s, q, b"(") || at(s, q, b"<") || ref_at(s, q, true) { js = true; }
                }
                if at(s, p, b"JavaScript") && dict_or_ref(s, skip_ws(s, p + 10)) { js = true; }
            }
            b'O' => {
                if at(s, p, b"OpenAction") && dict_or_ref(s, skip_ws(s, p + 10)) { flags |= 16; }
                if at(s, p, b"Outlines") && dict_or_ref(s, skip_ws(s, p + 8)) { flags |= 8; }
            }
            b'A' => { if at(s, p, b"AA") && dict_or_ref(s, skip_ws(s, p + 2)) { flags |= 32; } }
            b'E' => {
                // /Encrypt\s+\d+\s+\d+\s+R|/Encrypt\s*<<
                if at(s, p, b"Encrypt") {
                    let e = p + 7;
                    if ws1(s, e).is_some_and(|q| ref_at(s, q, false)) || at(s, skip_ws(s, e), b"<<") { flags |= 1; }
                }
                // /EmbeddedFiles?\b
                if at(s, p, b"EmbeddedFile") {
                    let e = p + 12;
                    if word_end(s, e) || (s[e] == b's' && word_end(s, e + 1)) { flags |= 2; }
                }
            }
            b'F' => { if at(s, p, b"FontFile") && font_file_at(s, p + 8) { font_files += 1; } }
            b'T' => {
                if at(s, p, b"Type") {
                    let q = skip_ws(s, p + 4);
                    if at(s, q, b"/Font") {
                        let e = q + 5;
                        if word_end(s, e) { fonts += 1; objs.push(font_obj(s, p - 1, false)); }
                        else if at(s, e, b"Descriptor") && word_end(s, e + 10) { objs.push(font_obj(s, p - 1, true)); }
                    } else if at(s, q, b"/ObjStm") && word_end(s, q + 7) { flags |= 4; }
                }
            }
            _ => {}
        }
    }
    out[5] = acts;
    if acts & (1 << 6) == 0 && js { out[6] |= 1; }
    if acts & (1 << 7) == 0 && rich { out[6] |= 2; }
    out[4] = flags;
    out[8..12].copy_from_slice(&font_files.to_le_bytes());
    out[12..16].copy_from_slice(&fonts.to_le_bytes());
    out[16..20].copy_from_slice(&count_missing(s, &objs).to_le_bytes());
    Some(out)
}

/// PDF の事実を拾う (上の説明)。check が 0 でなければ先に %PDF- を確かめる (0 は試験の PdfFacts.scan)。状態 0 = できた、3 = PDF でない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pdf_facts(data: *const u8, len: usize, check: u32) -> u32 { unsafe {
    match scan(crate::bytes(data, len), check != 0) {
        Some(v) => { crate::set_result(v); 0 }
        None => 3,
    }
}}

// =================================================================================================
// 【追加 0.9462】1 ページ目の見た目の大きさ (前の pdf-facts.ts の PdfFacts.pageSizeOf。標準PDFを「全体」で開くとき、幅に合わせるか
// 高さに合わせるかを決める)。ページの木 (/Root → /Pages → /Kids の先頭) をたどり、/MediaBox・/CropBox・/Rotate を親から受け継ぐ。
// 木が無ければページが 1 つだけのときにそのページと親から。前の正規表現と同じ結果にする決まりは上と同じ
// (数は [+-]?(\d+(\.\d*)?|\.\d+)、JS の Number と同じに f64 に)。
// 受け渡し: JS が先頭 (2 MB) と末尾 (1 MB) を改行のバイトでつないで置き、pdf_page_size(data, len) を呼ぶ。
// 状態: 0 = 分かった (RESULT に幅・高さの f64 を 2 つ、リトル エンディアン)、1 = 分からない (JS は null)
// =================================================================================================
type Rect = [f64; 4];   // 四角の範囲

/// key の名前が続く字で終わるか ((?![a-zA-Z]))
#[inline]
fn not_alpha(s: &[u8], p: usize) -> bool { p >= s.len() || !s[p].is_ascii_alphabetic() }
/// PDF の数 [+-]?(?:\d+(?:\.\d*)?|\.\d+) の終わり
fn num_end(s: &[u8], p: usize) -> Option<usize> {
    let mut q = p;
    if q < s.len() && (s[q] == b'+' || s[q] == b'-') { q += 1; }
    if let Some(e) = digits(s, q) {
        let mut e = e;
        if e < s.len() && s[e] == b'.' { e += 1; while e < s.len() && s[e].is_ascii_digit() { e += 1; } }
        Some(e)
    } else if q < s.len() && s[q] == b'.' { digits(s, q + 1) } else { None }
}
/// \[\s*NUM\s+NUM\s+NUM\s+NUM\s*\] の 4 つの数の範囲
fn num4(s: &[u8], p: usize) -> Option<[(usize, usize); 4]> {
    if !at(s, p, b"[") { return None; }
    let mut q = skip_ws(s, p + 1);
    let mut out = [(0, 0); 4];
    for (i, o) in out.iter_mut().enumerate() {
        if i > 0 { q = ws1(s, q)?; }
        let e = num_end(s, q)?;
        *o = (q, e);
        q = e;
    }
    if at(s, skip_ws(s, q), b"]") { Some(out) } else { None }
}
/// 4 つの数を四角に (JS の Number。どれかが有限でなければ None)
fn rect_of_nums(s: &[u8], n: [(usize, usize); 4]) -> Option<Rect> {
    let mut v = [0f64; 4];
    for (i, &(a, b)) in n.iter().enumerate() { v[i] = parse_num(&s[a..b]); if !v[i].is_finite() { return None; } }
    Some([v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
}
/// 番号 n・世代 g のオブジェクトの中身 (前の objOf: 最後の「(?:^|[^0-9])n\s+g\s+obj\b」の所から endobj まで、無ければ 65536 字)
fn obj_of<'a>(s: &'a [u8], n: &[u8], g: &[u8]) -> Option<&'a [u8]> {
    let mut found: Option<usize> = None;
    let mut i = 0;
    while let Some(q) = find(s, b"obj", i) {
        i = q + 1;
        if !word_end(s, q + 3) { continue; }
        // 後ろから: 空白の並び・g・空白の並び・n・数字でない字か先頭
        let mut e = q;
        while e > 0 && is_ws(s[e - 1]) { e -= 1; }
        if e == q || e < g.len() || &s[e - g.len()..e] != g { continue; }
        let gs = e - g.len();
        if gs == 0 || !is_ws(s[gs - 1]) { continue; }
        let mut k = gs;
        while k > 0 && is_ws(s[k - 1]) { k -= 1; }
        if k < n.len() || &s[k - n.len()..k] != n { continue; }
        let ns = k - n.len();
        if ns > 0 && s[ns - 1].is_ascii_digit() { continue; }
        found = Some(if ns == 0 { 0 } else { ns - 1 });
    }
    let a = found?;
    let end = find(s, b"endobj", a).unwrap_or((a + 65536).min(s.len()));
    Some(&s[a..end.max(a)])
}
/// 辞書の中で key が指す参照の最初のもの (/key\s*(\[\s*)?(\d+)\s+(\d+)\s+R)
fn ref_of<'a>(t: &'a [u8], key: &[u8]) -> Option<(&'a [u8], &'a [u8])> {
    let mut i = 0;
    while let Some(p) = find(t, key, i) {
        i = p + 1;
        let mut q = skip_ws(t, p + key.len());
        if at(t, q, b"[") { q = skip_ws(t, q + 1); }
        if ref_at(t, q, false) {
            let d1 = digits(t, q).unwrap();
            let q2 = skip_ws(t, d1);
            let d2 = digits(t, q2).unwrap();
            return Some((&t[q..d1], &t[q2..d2]));
        }
    }
    None
}
/// 辞書 t の key (/MediaBox・/CropBox) の四角。直書きの配列か、配列だけを持つオブジェクトへの参照 (前の rectOf)
fn rect_key(s: &[u8], t: &[u8], key: &[u8]) -> Option<Rect> {
    let mut i = 0;
    while let Some(p) = find(t, key, i) {
        i = p + 1;
        let e = p + key.len();
        if !not_alpha(t, e) { continue; }
        let q = skip_ws(t, e);
        if let Some(n) = num4(t, q) { return rect_of_nums(t, n); }
        if ref_at(t, q, false) {
            let d1 = digits(t, q).unwrap();
            let q2 = skip_ws(t, d1);
            let d2 = digits(t, q2).unwrap();
            let o = obj_of(s, &t[q..d1], &t[q2..d2])?;
            // obj\s*NUM4 の最初の一致
            let mut j = 0;
            while let Some(r) = find(o, b"obj", j) {
                j = r + 1;
                if let Some(n) = num4(o, skip_ws(o, r + 3)) { return rect_of_nums(o, n); }
            }
            return None;
        }
    }
    None
}
fn size_of(media: Option<Rect>, crop: Option<Rect>) -> Option<(f64, f64)> {   // MediaBox と CropBox の重なりから、ページの幅と高さを求める
    let mut r = media;
    if let (Some(m), Some(c)) = (media, crop) {
        let x = [m[0].max(c[0]), m[1].max(c[1]), m[2].min(c[2]), m[3].min(c[3])];
        if x[2] > x[0] && x[3] > x[1] { r = Some(x); }
    }
    let r = r?;
    let (w, h) = (r[2] - r[0], r[3] - r[1]);
    if w > 0.0 && h > 0.0 && w.is_finite() && h.is_finite() { Some((w, h)) } else { None }
}
/// 子の /Kids の配列を除いた、自分の辞書の値 (前の own: /Kids\s*\[[^\]]*\] の最初の一致を除く)
fn own(o: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    let mut i = 0;
    while let Some(p) = find(o, b"/Kids", i) {
        i = p + 1;
        let q = skip_ws(o, p + 5);
        if !at(o, q, b"[") { continue; }
        return match o[q + 1..].iter().position(|&c| c == b']') {
            Some(k) => { let mut v = o[..p].to_vec(); v.extend_from_slice(&o[q + 2 + k..]); std::borrow::Cow::Owned(v) }
            None => std::borrow::Cow::Borrowed(o),   // ] が後ろに無ければ、後ろの /Kids にも無い
        };
    }
    std::borrow::Cow::Borrowed(o)
}
/// /Rotate\s+(-?\d+) の最初の一致を 0〜359 に (JS の % と同じ f64 の余り)
fn rot_of(t: &[u8]) -> Option<f64> {
    let mut i = 0;
    while let Some(p) = find(t, b"/Rotate", i) {
        i = p + 1;
        if let Some(q) = ws1(t, p + 7) {
            let d0 = if at(t, q, b"-") { q + 1 } else { q };
            if let Some(d) = digits(t, d0) {
                let v = parse_num(&t[q..d]);
                return Some(((v % 360.0) + 360.0) % 360.0);
            }
        }
    }
    None
}
/// /Type\s*/name(?![a-zA-Z]) があるか
fn is_type(t: &[u8], name: &[u8]) -> bool {
    any_key(t, b"/Type", |s, p| { let q = skip_ws(s, p); at(s, q, b"/") && at(s, q + 1, name) && not_alpha(s, q + 1 + name.len()) })
}
/// /Type\s*/name(?![a-zA-Z]) の所 (最初のもの)
fn type_at(t: &[u8], name: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while let Some(p) = find(t, b"/Type", i) {
        i = p + 1;
        let q = skip_ws(t, p + 5);
        if at(t, q, b"/") && at(t, q + 1, name) && not_alpha(t, q + 1 + name.len()) { return Some(p); }
    }
    None
}
fn shape(size: Option<(f64, f64)>, rot: Option<f64>) -> Option<(f64, f64)> {   // ページの向き (回転 90・270) に合わせて幅と高さを入れ替える
    let (w, h) = size?;
    if rot == Some(90.0) || rot == Some(270.0) { Some((h, w)) } else { Some((w, h)) }
}
/// JS の lastIndexOf(w, from) (from 以前に始まる最後の所)
fn rfind_from(s: &[u8], w: &[u8], from: usize) -> Option<usize> {
    if s.len() < w.len() { return None; }
    let hi = from.min(s.len() - w.len());
    (0..=hi).rev().find(|&i| &s[i..i + w.len()] == w)
}
/// name の所を含むオブジェクトの切れ端 (前の obj の lastIndexOf から endobj、無ければ 4096 字まで)
fn around(s: &[u8], at_: usize) -> &[u8] {
    let st = rfind_from(s, b"obj", at_).unwrap_or(at_);
    let en = find(s, b"endobj", at_).unwrap_or((at_ + 4096).min(s.len()));
    if st <= en { &s[st..en] } else { &s[0..0] }
}

fn page_size(s: &[u8]) -> Option<(f64, f64)> {   // 最初のページの大きさ (向きを当てた後の幅と高さ)
    // ページの木の根: 最後の /Root\s+(\d+)\s+(\d+)\s+R のオブジェクト、無ければ /Type /Catalog の所
    let mut root: Option<(&[u8], &[u8])> = None;
    let mut i = 0;
    while let Some(p) = find(s, b"/Root", i) {
        i = p + 1;
        if let Some(q) = ws1(s, p + 5)
            && ref_at(s, q, false) { let d1 = digits(s, q).unwrap(); let q2 = skip_ws(s, d1); root = Some((&s[q..d1], &s[q2..digits(s, q2).unwrap()])); }
    }
    let mut catalog = root.and_then(|(n, g)| obj_of(s, n, g));
    if catalog.is_none() && let Some(c) = type_at(s, b"Catalog", 0) { catalog = Some(around(s, c)); }
    let pages_ref = catalog.filter(|c| !c.is_empty()).and_then(|c| ref_of(c, b"/Pages"));
    if let Some(mut r) = pages_ref {
        let (mut media, mut crop, mut rot): (Option<Rect>, Option<Rect>, Option<f64>) = (None, None, None);
        for _ in 0..64 {
            let o = obj_of(s, r.0, r.1)?;
            let d = own(o);
            media = rect_key(s, &d, b"/MediaBox").or(media);
            crop = rect_key(s, &d, b"/CropBox").or(crop);
            if let Some(x) = rot_of(o) { rot = Some(x); }
            if is_type(o, b"Page") { return shape(size_of(media, crop), rot); }
            if !is_type(o, b"Pages") { return None; }
            r = ref_of(o, b"/Kids")?;
        }
        return None;
    }
    // 木が見つからないとき: ページが 1 つだけなら、そのページと親から
    let first = type_at(s, b"Page", 0)?;
    if type_at(s, b"Page", first + 1).is_some() { return None; }
    let mut obj: Option<&[u8]> = Some(around(s, first));
    let (mut media, mut crop, mut rot): (Option<Rect>, Option<Rect>, Option<f64>) = (None, None, None);
    for _ in 0..64 {
        let Some(o) = obj.filter(|o| !o.is_empty()) else { break; };
        let d = own(o);
        if media.is_none() { media = rect_key(s, &d, b"/MediaBox"); }
        if crop.is_none() { crop = rect_key(s, &d, b"/CropBox"); }
        if rot.is_none() { rot = rot_of(o); }
        if media.is_some() && crop.is_some() && rot.is_some() { break; }
        obj = ref_of(o, b"/Parent").and_then(|(n, g)| obj_of(s, n, g));
    }
    shape(size_of(media.or_else(|| rect_key(s, s, b"/MediaBox")), crop), rot)
}

/// 1 ページ目の見た目の大きさ (上の説明)。状態 0 = 分かった、1 = 分からない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pdf_page_size(data: *const u8, len: usize) -> u32 { unsafe {
    match page_size(crate::bytes(data, len)) {
        Some((w, h)) => { let mut v = w.to_le_bytes().to_vec(); v.extend_from_slice(&h.to_le_bytes()); crate::set_result(v); 0 }
        None => 1,
    }
}}
