//! 【追加 0.10992】電子小黒板の記入内容を写真の XMP と作成ソフト独自の記録から読む所 (src/common/chalkboard.ts の boardFromXmp・boardVendorRows・
//! boardFromJpegApps・boardFromJpeg から移した。0.10991 の TypeScript は tests/unit/ref/chalk-10992/chalkboard.ts)。
//!
//! 前の TS の正規表現と同じ所で切るよう、文字は UTF-16 のまま扱う (\s・trim は JS の空白、\w・\b は ASCII)。結果は Board の JSON か null。
//! 直し: 要素名・欄の種類が constructor・__proto__ など Object の持ち物の名前でも、ほかの名前と同じに扱う (前は名前の表の引きが関数を返した)。

use crate::xml::{js_ws, json_str, trim};

fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
fn is_w(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }   // 英数字か下線か
fn name_ch(c: u16) -> bool { is_w(c) || c == 0x2E || c == 0x2D }   // 名前に使える字 (英数字・下線・. ・-) か
fn at(s: &[u16], i: usize, w: &[u16]) -> bool { i + w.len() <= s.len() && s[i..i + w.len()] == *w }   // s の位置 i が w と一致するか
fn find(s: &[u16], from: usize, w: &[u16]) -> Option<usize> {   // 位置 from 以降で w が最初に現れる位置
    if w.is_empty() { return Some(from.min(s.len())); }
    let mut i = from;
    while i + w.len() <= s.len() { if s[i..i + w.len()] == *w { return Some(i); } i += 1; }
    None
}
/// 位置 i の前後が \b (ASCII の語の字と、それ以外の境)
fn bnd(s: &[u16], i: usize) -> bool {
    let a = i > 0 && is_w(s[i - 1]);
    let b = i < s.len() && is_w(s[i]);
    a != b
}
fn lower(c: u16) -> u16 { if (0x41..=0x5A).contains(&c) { c + 32 } else { c } }   // ASCII の大文字を小文字にする
fn at_ci(s: &[u16], i: usize, w: &str) -> bool { let w = u(w); i + w.len() <= s.len() && (0..w.len()).all(|k| lower(s[i + k]) == lower(w[k])) }   // s の位置 i が w と (大文字小文字を区別せず) 一致するか

/// fulltext.ts の decodeXmlEntities (&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+); を大小の字を問わず)
pub(crate) fn decode_ents(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == 0x26 {
            let j = i + 1;
            let mut rep: Option<(usize, Vec<u16>)> = None;
            for (w, c) in [("lt;", '<'), ("gt;", '>'), ("amp;", '&'), ("quot;", '"'), ("apos;", '\'')] {
                if at_ci(s, j, w) { rep = Some((j + w.len(), vec![c as u16])); break; }
            }
            if rep.is_none() && j < s.len() && s[j] == 0x23 {
                // #\d+; か #x[0-9a-f]+;
                let dig = |c: u16| (0x30..=0x39).contains(&c);
                let hex = |c: u16| dig(c) || (0x61..=0x66).contains(&lower(c));
                let mut k = j + 1;
                while k < s.len() && dig(s[k]) { k += 1; }
                let mut v: Option<(usize, f64)> = None;
                if k > j + 1 && k < s.len() && s[k] == 0x3B {
                    let mut n = 0f64; for &c in &s[j + 1..k] { n = n * 10.0 + (c - 0x30) as f64; }
                    v = Some((k + 1, n));
                } else if j + 1 < s.len() && lower(s[j + 1]) == 0x78 {
                    let mut k = j + 2;
                    while k < s.len() && hex(s[k]) { k += 1; }
                    if k > j + 2 && k < s.len() && s[k] == 0x3B {
                        let mut n = 0f64;
                        for &c in &s[j + 2..k] { let d = if dig(c) { c - 0x30 } else { lower(c) - 0x61 + 10 }; n = n * 16.0 + d as f64; }
                        v = Some((k + 1, n));
                    }
                }
                if let Some((end, n)) = v {
                    if n.is_finite() && n > 0.0 && n <= 0x10FFFF as f64 {
                        let n = n as u32;
                        let mut t = Vec::new();
                        if n >= 0x10000 { let m = n - 0x10000; t.push(0xD800 + (m >> 10) as u16); t.push(0xDC00 + (m & 0x3FF) as u16); } else { t.push(n as u16); }
                        rep = Some((end, t));
                    } else { rep = Some((end, s[i..end].to_vec())); }
                }
            }
            if let Some((end, t)) = rep { o.extend(t); i = end; continue; }
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// JS の .replace(/\s+/g, ' ').trim()
fn squash(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if js_ws(s[i]) { while i < s.len() && js_ws(s[i]) { i += 1; } o.push(0x20); } else { o.push(s[i]); i += 1; }
    }
    trim(&o).to_vec()
}
/// textOf: タグを空白に、文字参照を戻し、空白を 1 つに詰めて両端を落とす
fn text_of(inner: &[u16]) -> Vec<u16> {
    let mut t = Vec::with_capacity(inner.len());
    let mut i = 0;
    while i < inner.len() {
        if inner[i] == 0x3C {
            if let Some(g) = inner[i + 1..].iter().position(|&c| c == 0x3E) { t.push(0x20); i = i + 1 + g + 1; continue; }
        }
        t.push(inner[i]);
        i += 1;
    }
    squash(&decode_ents(&t))
}
/// /xmlns:([\w.-]+)\s*=\s*["']([^"']*)["']/g の最初の、URI が条件に合う接頭辞
fn prefix_of(x: &[u16], ok: impl Fn(&[u16]) -> bool) -> Option<Vec<u16>> {
    let key = u("xmlns:");
    let mut i = 0;
    while let Some(p) = find(x, i, &key) {
        let n0 = p + key.len();
        let mut k = n0;
        while k < x.len() && name_ch(x[k]) { k += 1; }
        let m = (|| {
            if k == n0 { return None; }
            let mut j = k;
            while j < x.len() && js_ws(x[j]) { j += 1; }
            if j >= x.len() || x[j] != 0x3D { return None; }
            j += 1;
            while j < x.len() && js_ws(x[j]) { j += 1; }
            if j >= x.len() || (x[j] != 0x22 && x[j] != 0x27) { return None; }
            let v0 = j + 1;
            let mut e = v0;
            while e < x.len() && x[e] != 0x22 && x[e] != 0x27 { e += 1; }
            if e >= x.len() { return None; }
            Some((v0, e))
        })();
        match m {
            Some((v0, e)) => { if ok(&x[v0..e]) { return Some(x[n0..k].to_vec()); } i = e + 1; }
            None => { i = p + 1; }
        }
    }
    None
}
/// ^https?://dcpadv\.org/schema/[\d.]+/<last>/?$ (大小の字を問わず)
fn dcp_uri(v: &[u16], last: &str) -> bool {
    let mut i = if at_ci(v, 0, "https://") { 8 } else if at_ci(v, 0, "http://") { 7 } else { return false };
    if !at_ci(v, i, "dcpadv.org/schema/") { return false; }
    i += 18;
    let s = i;
    while i < v.len() && ((0x30..=0x39).contains(&v[i]) || v[i] == 0x2E) { i += 1; }
    if i == s || i >= v.len() || v[i] != 0x2F { return false; }
    i += 1;
    if !at_ci(v, i, last) { return false; }
    i += last.len();
    i == v.len() || (i + 1 == v.len() && v[i] == 0x2F)
}

/// RDF_LI (/<rdf:li\b(?:[^>]*[^/>])?(?:\/>|>([\s\S]*?)<\/rdf:li>)/g) の項目: 中身 (空の要素は None)
fn rdf_lis(s: &[u16]) -> Vec<Option<(usize, usize)>> {
    let open = u("<rdf:li"); let close = u("</rdf:li>");
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(p) = find(s, i, &open) {
        let a = p + open.len();
        let m: Option<(usize, Option<(usize, usize)>)> = (|| {
            if !bnd(s, a) { return None; }
            let g = a + s[a..].iter().position(|&c| c == 0x3E)?;
            if g > a && s[g - 1] == 0x2F {
                // 「/>」で閉じる: 属性の最後の字が / でないこと (属性が無ければよい)
                if g - 1 == a || s[g - 2] != 0x2F { return Some((g + 1, None)); }
                return None;
            }
            let e = find(s, g + 1, &close)?;
            Some((e + close.len(), Some((g + 1, e))))
        })();
        match m { Some((end, inner)) => { out.push(inner); i = end; } None => { i = p + 1; } }
    }
    out
}
fn rdf_li_any(s: &[u16]) -> bool { let o = u("<rdf:li"); let mut i = 0; while let Some(p) = find(s, i, &o) { if bnd(s, p + o.len()) { return true; } i = p + 1; } false }   // <rdf:li があるか (後ろが名前の続きでないもの)

const LABELS: [(&str, &str); 15] = [
    ("ConstructionName", "工事名"), ("Contructor", "受注者"), ("Constructor", "受注者"), ("Contractor", "受注者"),
    ("LargeClassification", "写真-大分類"), ("PhotoClassification", "写真区分"), ("ConstructionType", "工種"),
    ("MiddleClassification", "種別"), ("SmallClassification", "細別"), ("Title", "写真タイトル"), ("ClassificationRemarks", "工種区分予備"),
    ("ShootingSpot", "撮影箇所"), ("IsRepresentative", "代表写真"), ("IsFrequencyOfSubmission", "提出頻度写真"), ("ContractorRemarks", "受注者説明文"),
];
fn eqs(a: &[u16], b: &str) -> bool { let b = u(b); a == &b[..] }   // UTF-16 の列が文字列と等しいか

struct Measure { cls: Vec<u16>, name: Vec<u16>, design: Vec<u16>, measured: Vec<u16>, unit: Vec<u16> }   // 小黒板の計測値 1 つ (分類・名前・設計値・実測値・単位)
pub(crate) struct Board { items: Vec<(Vec<u16>, Vec<u16>)>, pub terms: Vec<(Vec<u16>, Vec<u16>)>, measures: Vec<Measure>, vendor: Vec<(Vec<u16>, Vec<u16>)>, vendor_name: Vec<u16> }
fn empty_board() -> Board { Board { items: Vec::new(), terms: Vec::new(), measures: Vec::new(), vendor: Vec::new(), vendor_name: Vec::new() } }   // 空の黒板 (Board) を作る

/// <P:tag\b[^>]*>([\s\S]*?)</P:tag> を全部 (開きの位置, 中身の始め, 中身の終わり, 終わり)
fn blocks(s: &[u16], p: &[u16], tag: &str) -> Vec<(usize, usize, usize, usize)> {
    let mut open = u("<"); open.extend_from_slice(p); open.push(0x3A); open.extend(u(tag));
    let mut close = u("</"); close.extend_from_slice(p); close.push(0x3A); close.extend(u(tag)); close.push(0x3E);
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(q) = find(s, i, &open) {
        let a = q + open.len();
        let m = (|| {
            if !bnd(s, a) { return None; }
            let g = a + s[a..].iter().position(|&c| c == 0x3E)?;
            let e = find(s, g + 1, &close)?;
            Some((g + 1, e, e + close.len()))
        })();
        match m { Some((b0, b1, end)) => { out.push((q, b0, b1, end)); i = end; } None => { i = q + 1; } }
    }
    out
}

/// boardFromXmp
pub(crate) fn board_from_xmp(x: &[u16]) -> Option<Board> {
    let p = prefix_of(x, |v| dcp_uri(v, "photoinfo"))?;
    let mp = prefix_of(x, |v| dcp_uri(v, "measurement"));
    let ip = prefix_of(x, |v| dcp_uri(v, "measurementitem"));
    let mut b = empty_board();
    let mut rest: Vec<u16> = x.to_vec();
    for (q, b0, b1, end) in blocks(x, &p, "Measurements") {
        // rest = rest.replace(m[0], '') (最初に出てくる所を消す)
        let m0 = &x[q..end];
        if let Some(k) = find(&rest, 0, m0) { rest.drain(k..k + m0.len()); }
        let (Some(mp), Some(ip)) = (&mp, &ip) else { continue };
        let body = &x[b0..b1];
        // 測定の区分で分ける (split の [前, 区分 1, 後 1, …])
        let mut copen = u("<"); copen.extend_from_slice(mp); copen.extend(u(":Classification>"));
        let mut cclose = u("</"); cclose.extend_from_slice(mp); cclose.extend(u(":Classification>"));
        let mut cuts: Vec<(usize, usize, usize, usize)> = Vec::new();   // (開き, 値の始め, 値の終わり, 終わり)
        let mut i = 0;
        while let Some(o) = find(body, i, &copen) {
            let v0 = o + copen.len();
            let mut e = v0;
            while e < body.len() && body[e] != 0x3C { e += 1; }
            if at(body, e, &cclose) { cuts.push((o, v0, e, e + cclose.len())); i = e + cclose.len(); } else { i = o + 1; }
        }
        let mut parts: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
        if cuts.is_empty() { parts.push((Vec::new(), body.to_vec())); } else {
            for (n, c) in cuts.iter().enumerate() {
                let next = if n + 1 < cuts.len() { cuts[n + 1].0 } else { body.len() };
                let mut t: Vec<u16> = if n == 0 { body[..c.0].to_vec() } else { Vec::new() };
                t.extend_from_slice(&body[c.3..next]);
                parts.push((trim(&decode_ents(&body[c.1..c.2])).to_vec(), t));
            }
        }
        for (cls, bd) in parts {
            for li in rdf_lis(&bd) {
                let inner: &[u16] = match li { Some((a, e)) => &bd[a..e], None => &[] };
                let f = |n: &str| -> Vec<u16> {
                    let mut o = u("<"); o.extend_from_slice(ip); o.push(0x3A); o.extend(u(n)); o.push(0x3E);
                    let mut c = u("</"); c.extend_from_slice(ip); c.push(0x3A); c.extend(u(n)); c.push(0x3E);
                    match find(inner, 0, &o) { Some(a) => match find(inner, a + o.len(), &c) { Some(e) => text_of(&inner[a + o.len()..e]), None => Vec::new() }, None => Vec::new() }
                };
                let it = Measure { cls: cls.clone(), name: f("Name"), design: f("DesignedValue"), measured: f("MeasuredValue"), unit: f("UnitName") };
                if !it.name.is_empty() || !it.design.is_empty() || !it.measured.is_empty() { b.measures.push(it); }
            }
        }
    }
    // 黒板の項目: <P:([\w.-]+)\b[^>]*?(?:/>|>([\s\S]*?)</P:\1>)
    let mut open = u("<"); open.extend_from_slice(&p); open.push(0x3A);
    let s = &rest[..];
    let mut i = 0;
    while let Some(q) = find(s, i, &open) {
        let n0 = q + open.len();
        let mut nmax = n0;
        while nmax < s.len() && name_ch(s[nmax]) { nmax += 1; }
        let mut hit: Option<(usize, usize, Option<(usize, usize)>)> = None;   // (名前の終わり, 終わり, 中身)
        let mut ne = nmax;
        while ne > n0 {
            if bnd(s, ne) {
                if let Some(gr) = s[ne..].iter().position(|&c| c == 0x3E) {
                    let g = ne + gr;
                    if g > ne && s[g - 1] == 0x2F { hit = Some((ne, g + 1, None)); break; }
                    let mut c = u("</"); c.extend_from_slice(&p); c.push(0x3A); c.extend_from_slice(&s[n0..ne]); c.push(0x3E);
                    if let Some(e) = find(s, g + 1, &c) { hit = Some((ne, e + c.len(), Some((g + 1, e)))); break; }
                }
            }
            ne -= 1;
        }
        let Some((ne, end, inner)) = hit else { i = q + 1; continue };
        let name = &s[n0..ne];
        let inner: &[u16] = match inner { Some((a, e)) => &s[a..e], None => &[] };
        let label: Vec<u16> = LABELS.iter().find(|(k, _)| eqs(name, k)).map(|(_, v)| u(v)).unwrap_or_else(|| name.to_vec());
        let mut v: Vec<u16> = if rdf_li_any(inner) {
            let mut o: Vec<u16> = Vec::new();
            for li in rdf_lis(inner) {
                let t = match li { Some((a, e)) => text_of(&inner[a..e]), None => Vec::new() };
                if t.is_empty() { continue; }
                if !o.is_empty() { o.extend(u("・")); }
                o.extend(t);
            }
            o
        } else { text_of(inner) };
        if eqs(name, "IsRepresentative") || eqs(name, "IsFrequencyOfSubmission") {
            if v.len() == 4 && at_ci(&v, 0, "true") { v = u("はい"); } else if v.len() == 5 && at_ci(&v, 0, "false") { v = u("いいえ"); }
        }
        if !b.terms.iter().any(|(k, _)| *k == label) { b.terms.push((label.clone(), v.clone())); }
        if !v.is_empty() { b.items.push((label, v)); }
        i = end;
    }
    Some(b)
}

/// boardVendorRows: 蔵衛門の APP7 の XML の黒板の欄
pub(crate) fn vendor_rows(x: &[u16]) -> Option<Vec<(Vec<u16>, Vec<u16>)>> {
    let k = u("<KuraemonConnectPhotoInfo");
    let mut ok = false;
    let mut i = 0;
    while let Some(p) = find(x, i, &k) { if bnd(x, p + k.len()) { ok = true; break; } i = p + 1; }
    if !ok { return None; }
    let fo = u("<fields>");
    let a = find(x, 0, &fo)? + fo.len();
    let e = find(x, a, &u("</fields>"))?;
    let f = &x[a..e];
    let mut rows = Vec::new();
    let mut i = 0;
    while i + 3 <= f.len() {
        // <_\s([^>]*?)\/?>
        if f[i] == 0x3C && f[i + 1] == 0x5F && js_ws(f[i + 2]) {
            let s0 = i + 3;
            if let Some(gr) = f[s0..].iter().position(|&c| c == 0x3E) {
                let g = s0 + gr;
                let ce = if g > s0 && f[g - 1] == 0x2F { g - 1 } else { g };
                let body = &f[s0..ce];
                let at = |n: &str| -> Vec<u16> {
                    let mut key = u(n); key.extend(u("=\""));
                    let mut j = 0;
                    while let Some(p) = find(body, j, &key) {
                        if bnd(body, p) || (p == 0 && !body.is_empty() && is_w(body[0])) {
                            let v0 = p + key.len();
                            if let Some(q) = body[v0..].iter().position(|&c| c == 0x22) { return trim(&decode_ents(&body[v0..v0 + q])).to_vec(); }
                        }
                        j = p + 1;
                    }
                    Vec::new()
                };
                let v = at("value");
                if !v.is_empty() {
                    let mut name = at("fieldtitle");
                    if name.is_empty() {
                        let t = at("type");
                        name = [("koujiName", "工事名"), ("albumName", "工事種目"), ("date", "日付"), ("company", "施工者"), ("comment", "備考")].iter().find(|(k, _)| eqs(&t, k)).map(|(_, v)| u(v)).unwrap_or_default();
                    }
                    if name.is_empty() { name = at("fieldname"); }
                    if name.is_empty() { name = u("欄"); }
                    rows.push((name, v));
                }
                i = g + 1;
                continue;
            }
        }
        i += 1;
    }
    Some(rows)
}

/// TextDecoder('utf-8').decode (先頭の BOM を落とし、壊れた並びは U+FFFD) の UTF-16
fn utf8_16(b: &[u8]) -> Vec<u16> {
    let b = if b.starts_with(&[0xEF, 0xBB, 0xBF]) { &b[3..] } else { b };
    String::from_utf8_lossy(b).encode_utf16().collect()
}
const XMP_HEAD: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
/// boardFromJpegApps (区画の並び: マーカー, 中身)
pub(crate) fn board_from_apps(apps: &[(u8, &[u8])]) -> Option<Board> {
    let mut board: Option<Board> = None;
    let mut vendor: Option<Vec<(Vec<u16>, Vec<u16>)>> = None;
    for &(m, seg) in apps {
        if board.is_none() && m == 0xE1 && seg.len() > XMP_HEAD.len() && seg.starts_with(XMP_HEAD) {
            board = board_from_xmp(&utf8_16(&seg[XMP_HEAD.len()..]));
        } else if vendor.is_none() && m != 0xE1 && seg.len() > 20 && seg[0] == 0x3C {
            vendor = vendor_rows(&utf8_16(seg));
        }
    }
    if board.is_none() && vendor.is_none() { return None; }
    let mut b = board.unwrap_or_else(empty_board);
    if let Some(rows) = vendor { if !rows.is_empty() { b.vendor = rows; b.vendor_name = u("蔵衛門"); } }
    if b.items.is_empty() && b.measures.is_empty() && b.vendor.is_empty() { None } else { Some(b) }
}
fn put_board(b: Option<Board>) {   // 黒板 (無ければ null) を JSON にして結果に出す
    let mut o = String::new();
    match b {
        None => o.push_str("null"),
        Some(b) => {
            let pairs = |o: &mut String, v: &[(Vec<u16>, Vec<u16>)]| { o.push('['); for (i, (a, c)) in v.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(o, a); o.push(','); json_str(o, c); o.push(']'); } o.push(']'); };
            o.push_str("{\"items\":"); pairs(&mut o, &b.items);
            o.push_str(",\"terms\":[");   // 鍵と値の組の並び (JS が Object.fromEntries にする)
            for (i, (a, c)) in b.terms.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(&mut o, a); o.push(','); json_str(&mut o, c); o.push(']'); }
            o.push_str("],\"measures\":[");
            for (i, m) in b.measures.iter().enumerate() {
                if i > 0 { o.push(','); }
                o.push_str("{\"cls\":"); json_str(&mut o, &m.cls); o.push_str(",\"name\":"); json_str(&mut o, &m.name);
                o.push_str(",\"design\":"); json_str(&mut o, &m.design); o.push_str(",\"measured\":"); json_str(&mut o, &m.measured);
                o.push_str(",\"unit\":"); json_str(&mut o, &m.unit); o.push('}');
            }
            o.push_str("],\"vendor\":"); pairs(&mut o, &b.vendor);
            o.push_str(",\"vendorName\":"); json_str(&mut o, &b.vendor_name); o.push('}');
        }
    }
    crate::set_result(o.into_bytes());
}
fn sl16<'a>(t: *const u16, n: usize) -> &'a [u16] { if n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(t, n) } } }   // JS から渡された (位置, 個数) を UTF-16 の列として見る
fn sl8<'a>(p: *const u8, n: usize) -> &'a [u8] { if n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(p, n) } } }   // JS から渡された (位置, 個数) をバイト列として見る

/// mode 0: JPEG の頭 (boardFromJpeg)、1: 区画の並び ([マーカー 1 バイト, 長さ 4 バイト (LE), 中身]…、boardFromJpegApps)。takeResult = Board の JSON か null
#[no_mangle]
pub unsafe extern "C" fn chalk_board(p: *const u8, n: usize, mode: u32) {
    let b = sl8(p, n);
    let mut apps: Vec<(u8, &[u8])> = Vec::new();
    if mode == 1 {
        let mut i = 0;
        while i + 5 <= b.len() {
            let len = u32::from_le_bytes([b[i + 1], b[i + 2], b[i + 3], b[i + 4]]) as usize;
            if i + 5 + len > b.len() { break; }
            apps.push((b[i], &b[i + 5..i + 5 + len]));
            i += 5 + len;
        }
    } else {
        if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 { return put_board(None); }
        let mut off = 2usize;
        while off + 4 <= b.len() && b[off] == 0xFF {
            let m = b[off + 1];
            if m == 0xFF { off += 1; continue; }
            if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) { off += 2; continue; }
            if m == 0xDA || m == 0xD9 { break; }
            let len = ((b[off + 2] as usize) << 8) | b[off + 3] as usize;
            if len < 2 || off + 2 + len > b.len() { break; }
            if (0xE0..=0xEF).contains(&m) { apps.push((m, &b[off + 4..off + 2 + len])); }
            off += 2 + len;
        }
    }
    put_board(board_from_apps(&apps));
}
/// boardFromXmp (t は UTF-16)。takeResult = Board の JSON か null
#[no_mangle]
pub unsafe extern "C" fn chalk_xmp(t: *const u16, n: usize) { put_board(board_from_xmp(sl16(t, n))); }
/// boardVendorRows (t は UTF-16)。takeResult = [[名前, 値]…] か null
#[no_mangle]
pub unsafe extern "C" fn chalk_vendor(t: *const u16, n: usize) {
    let mut o = String::new();
    match vendor_rows(sl16(t, n)) {
        None => o.push_str("null"),
        Some(r) => { o.push('['); for (i, (a, c)) in r.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(&mut o, a); o.push(','); json_str(&mut o, c); o.push(']'); } o.push(']'); }
    }
    crate::set_result(o.into_bytes());
}
