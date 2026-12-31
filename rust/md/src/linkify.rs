// 【追加 0.10001】文の中の http://・https://・mailto: をリンクにする所。0.9992 までの markdown-it 15.1.0 の linkify (fuzzyLink・fuzzyEmail は切り)
// と、それが使う linkify-it 6.1.2 (MIT) の http・mailto の見分け (正規表現) を手で写したもの。
//   ・markdown-it は "://" を見つけた所で http・https・ftp の URL を切り出す (inline の linkify)。その後、残った文から mailto: などを探す (core の linkify)。
//   ・URL の終わりは linkify-it の src_path のとおり (括弧の対・引用符・末尾の句読点を除くなど)。和文の句読点 (P) でも切れる。
use crate::uc_p::P;
use crate::url::{normalize_link, normalize_link_text, validate_link};

pub fn is_p(c: char) -> bool {   // 句読点か (Unicode の P)
    let c = c as u32;
    P.binary_search_by(|&(a, b)| if b < c { core::cmp::Ordering::Less } else if a > c { core::cmp::Ordering::Greater } else { core::cmp::Ordering::Equal }).is_ok()
}
fn is_z(c: char) -> bool { matches!(c, ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}') }   // 空白か (Unicode の Z)
fn is_cc(c: char) -> bool { (c as u32) < 0x20 || (0x7f..=0x9f).contains(&(c as u32)) }   // 制御文字か (Unicode の Cc)
fn zcc(c: char) -> bool { is_z(c) || is_cc(c) }   // 空白か制御文字か
fn zpcc(c: char) -> bool { is_z(c) || is_p(c) || is_cc(c) }   // 空白・句読点・制御文字か
fn sep(c: char) -> bool { matches!(c, '<' | '>' | '\u{ff5c}') }   // 文をリンクから分ける字か
fn pl(c: char) -> bool { !sep(c) && !zpcc(c) }   // ラベルに使える字か (pseudo letter)
fn line_term(c: char) -> bool { matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') }   // 改行の字か

/// 文字の並び (位置は字の番号)
struct T<'a> { c: &'a [char] }
impl<'a> T<'a> {
    fn at(&self, i: usize) -> Option<char> { self.c.get(i).copied() }   // i 番目の字 (外なら None)
    fn is(&self, i: usize, f: impl Fn(char) -> bool) -> bool { self.at(i).is_some_and(f) }   // i 番目の字が f に合うか (外なら偽)

    // ラベル (pseudo letter で始まり終わる。間は pseudo letter か -。63 字まで) を i から最も長く。終わりを返す
    fn label(&self, i: usize) -> Option<usize> {
        if !self.is(i, pl) { return None; }
        let mut j = i;
        while self.is(j, |c| pl(c) || c == '-') { j += 1; }
        if j - i > 63 || self.at(j - 1) == Some('-') { return None; }
        Some(j)
    }
    // host_terminator の先読み
    fn host_term(&self, t: usize) -> bool {
        match self.at(t) {
            None => true,
            Some(c) => {
                if !(sep(c) || zpcc(c)) { return false; }
                if c == '-' || c == '_' { return false; }
                if c == ':' && self.is(t + 1, |d| d.is_ascii_digit()) { return false; }
                if c == '.' {
                    match self.at(t + 1) { None => {} Some(d) => { if d == '-' || !zpcc(d) { return false; } } }
                }
                true
            }
        }
    }
    // (domain .){0,max} domain [port] host_terminator。ホストの終わり (ポートを含む) を返す
    fn host(&self, i: usize, max_dots: usize, port: bool) -> Option<usize> {
        // IPv6 ([...]) はおおまかに
        if self.at(i) == Some('[') {
            let mut j = i + 1;
            while self.is(j, |c| c.is_ascii_hexdigit() || c == ':' || c == '.' ) { j += 1; }
            if self.at(j) == Some(']') && j > i + 2 { return self.after_host(j + 1, port); }
            return None;
        }
        let mut ends = Vec::new();   // k 個の "label." の後の位置
        let mut p = i;
        ends.push(p);
        while ends.len() <= max_dots {
            match self.label(p) { Some(e) if self.at(e) == Some('.') => { p = e + 1; ends.push(p); } _ => break }
        }
        for &s in ends.iter().rev() {
            if let Some(e) = self.label(s) && let Some(r) = self.after_host(e, port) { return Some(r); }
        }
        None
    }
    fn after_host(&self, e: usize, port: bool) -> Option<usize> {   // ホスト名の後ろのポートと、続けてよい字かを見る
        let mut t = e;
        if port && self.at(e) == Some(':') && self.is(e + 1, |c| c.is_ascii_digit()) {
            let mut j = e + 1;
            while self.is(j, |c| c.is_ascii_digit()) { j += 1; }
            let d: String = self.c[e + 1..j].iter().collect();
            let ok = d.len() <= 4 || (d.len() == 5 && (matches!(d.as_bytes()[0], b'1'..=b'5') || (d.as_bytes()[0] == b'6' && d.as_str() <= "65535")));
            if ok { t = j; }
        }
        if self.host_term(t) { Some(t) } else { None }
    }
    // 括弧の対 (深さ 4 まで、1 段に 1000 字まで)
    fn pair(&self, i: usize, open: char, close: char, depth: u32) -> Option<usize> {
        if self.at(i) != Some(open) { return None; }
        let mut j = i + 1;
        let mut n = 0;
        loop {
            if n >= 1000 { break; }
            match self.at(j) {
                Some(c) if c != open && c != close && !zcc(c) && !line_term(c) => { j += 1; n += 1; }
                Some(c) if c == open && depth > 1 => match self.pair(j, open, close, depth - 1) { Some(e) => { j = e; n += 1; } None => break },
                _ => break,
            }
        }
        if self.at(j) == Some(close) { Some(j + 1) } else { None }
    }
    // src_path の 1 回分
    fn path_step(&self, j: usize) -> Option<usize> {
        let c = self.at(j)?;
        let not_zcc_end = |k: usize| self.at(k).is_some_and(|d| !zcc(d));
        match c {
            '[' => if let Some(e) = self.pair(j, '[', ']', 4) { return Some(e); },
            '(' => if let Some(e) = self.pair(j, '(', ')', 4) { return Some(e); },
            '{' => if let Some(e) = self.pair(j, '{', '}', 4) { return Some(e); },
            _ => {}
        }
        if c == '"' || c == '\'' {
            let mut k = j + 1;
            while k - j - 1 < 100 && self.is(k, |d| d != c && !zcc(d) && !line_term(d)) { k += 1; }
            if k > j + 1 && self.at(k) == Some(c) { return Some(k + 1); }
        }
        if c == '\'' && (self.is(j + 1, |d| pl(d) || d == '-') || (self.at(j + 1) == Some(':') && self.is(j + 2, |d| d.is_ascii_alphanumeric()))) { return Some(j + 1); }
        if c == '.' {
            let mut k = j;
            while self.at(k) == Some('.') { k += 1; }
            let n = k - j;
            if (2..=20).contains(&n) {
                let cls = |d: char| d.is_ascii_alphanumeric() || matches!(d, '%' | '/' | '&');
                if self.at(k) == Some(':') && self.is(k + 1, cls) { return Some(k + 2); }
                if self.is(k, cls) { return Some(k + 1); }
            }
            if self.at(j + 1).is_some_and(|d| !zcc(d) && d != '.' && d != ')') { return Some(j + 1); }
        }
        if c == '-' {
            let mut k = j;
            while self.at(k) == Some('-') && k - j < 20 { k += 1; }
            return Some(k);
        }
        if (c == ',' || c == ';') && not_zcc_end(j + 1) { return Some(j + 1); }
        if c == '!' {
            let mut k = j;
            while self.at(k) == Some('!') { k += 1; }
            if k - j <= 20 && self.at(k).is_some_and(|d| !zcc(d) && d != '!') { return Some(k); }
        }
        if c == '?' && self.at(j + 1).is_some_and(|d| !zcc(d) && d != '?') { return Some(j + 1); }
        if matches!(c, '\\' | '/' | ':' | '%' | '@' | '#' | '&' | '=' | '_' | '~' | '*') { return Some(j + 1); }
        if !zpcc(c) && !sep(c) && !line_term(c) { return Some(j + 1); }
        None
    }
    fn path(&self, i: usize) -> usize {   // パス・問い合わせの終わりまで進む
        if self.is(i, |c| matches!(c, '/' | '?' | '#')) {
            let mut j = i + 1;
            let mut n = 0;
            while n < 10000 { match self.path_step(j) { Some(e) => { j = e; n += 1; } None => break } }
            if n >= 1 { return j; }
        }
        if self.at(i) == Some('/') { return i + 1; }
        i
    }
    // http_validator (// の位置から)。合った長さ (字数)
    fn http(&self, i: usize) -> usize {
        if self.at(i) != Some('/') || self.at(i + 1) != Some('/') { return 0; }
        match self.host(i + 2, 10, true) { Some(e) => self.path(e) - i, None => 0 }
    }
    fn mail_name_char(c: char) -> bool { c.is_ascii_alphanumeric() || "-!#$%&'*+/=?^_`{|}~".contains(c) }   // メールの名前 (@ の前) に使える記号・英数字か
    // mailto_validator
    fn mailto(&self, i: usize) -> usize {
        if !self.is(i, Self::mail_name_char) { return 0; }
        let mut j = i + 1;
        let mut n = 0;
        while n < 63 {
            if self.is(j, Self::mail_name_char) { j += 1; n += 1; }
            else if self.at(j) == Some('.') && self.is(j + 1, Self::mail_name_char) { j += 1; n += 1; }
            else { break; }
        }
        if self.at(j) != Some('@') { return 0; }
        match self.host(j + 1, 4, false) { Some(e) => e - i, None => 0 }
    }
}

pub struct Link { pub start: usize, pub end: usize, pub href: String, pub text: String }   // start・end はバイトの位置

fn starts_ci(c: &[char], i: usize, p: &str) -> bool {   // i から p で始まるか (大文字小文字を分けない)
    let n = p.len();
    i + n <= c.len() && c[i..i + n].iter().zip(p.chars()).all(|(a, b)| a.to_ascii_lowercase() == b)
}
fn scheme_char(c: char) -> bool { c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.') }   // スキームの名前に使える字か

/// 文の 1 かたまり (改行で切ったもの) の中のリンクを探す
pub fn find(s: &str) -> Vec<Link> {
    let c: Vec<char> = s.chars().collect();
    if !s.contains(':') { return Vec::new(); }
    // 字の番号 → バイトの位置
    let mut off = Vec::with_capacity(c.len() + 1);
    let mut b = 0;
    for ch in &c { off.push(b); b += ch.len_utf8(); }
    off.push(b);
    // (1. の inline の linkify は comrak の中で inline_at が受け持つ)
    let mut spans: Vec<(usize, usize, String, String)> = Vec::new();
    // 2. core の linkify: 残った所から mailto: など (前の字が始め・約物・空白・<>｜ のとき)
    let mut out = Vec::new();
    let mut gap_from = 0;
    let mut gaps: Vec<(usize, usize)> = Vec::new();
    for sp in &spans { gaps.push((gap_from, sp.0)); gap_from = sp.1; }
    gaps.push((gap_from, c.len()));
    let mut core: Vec<(usize, usize, String, String)> = Vec::new();
    for (ga, gb) in gaps {
        let g = T { c: &c[ga..gb] };
        let gc = g.c;
        let mut i = 0;
        while i < gc.len() {
            // 前の字が "\\" のときは合わない (markdown-it では "\\" と次の字が別のトークンになり、続きの頭のリンクは数えない)
            let pre_ok = i == 0 || { let p = gc[i - 1]; p != '_' && p != '\\' && (sep(p) || zpcc(p)) };
            if !pre_ok { i += 1; continue; }
            let sch = ["http:", "https:", "ftp:", "//", "mailto:"].into_iter().find(|s| starts_ci(gc, i, s));
            let Some(sch) = sch else { i += 1; continue };
            let at = i + sch.len();
            let len = match sch {
                "mailto:" => g.mailto(at),
                "//" => if at >= 3 && (gc[at - 3] == ':' || gc[at - 3] == '/') { 0 } else { 0 /* 相対の // は検証に通らないので数えない */ },
                _ => g.http(at),
            };
            if len == 0 { i = at; continue; }
            let raw: String = gc[i..at + len].iter().collect();
            let full = normalize_link(&raw);
            if validate_link(&full) { core.push((ga + i, ga + at + len, full, normalize_link_text(&raw))); }
            i = at + len;
        }
    }
    spans.extend(core);
    spans.sort_by_key(|s| s.0);
    for (a, e, href, txt) in spans { out.push(Link { start: off[a], end: off[e], href, text: txt }); }
    out
}

/// linkify-it の test: 塊 (段落・見出し・セル) の元の文に、リンクにできる所が 1 つでもあるか。
/// markdown-it の core の linkify は、これが偽の塊を丸ごと飛ばす (文字参照・`code` などの印も含めた元の文で見る)
pub fn test(s: &str) -> bool {
    if !s.contains(':') { return false; }
    let c: Vec<char> = s.chars().collect();
    let g = T { c: &c };
    let mut i = 0;
    while i < c.len() {
        let pre_ok = i == 0 || { let p = c[i - 1]; p != '_' && (sep(p) || zpcc(p)) };
        if !pre_ok { i += 1; continue; }
        let sch = ["http:", "https:", "ftp:", "mailto:"].into_iter().find(|s| starts_ci(&c, i, s));
        let Some(sch) = sch else { i += 1; continue };
        let at = i + sch.len();
        let len = if sch == "mailto:" { g.mailto(at) } else { g.http(at) };
        if len > 0 { return true; }
        i = at;
    }
    false
}

/// markdown-it の inline の linkify: 元の文 input の i (":" の位置) で "://" の URL を切り出す。avail は直前の文字 (pending) の長さ。
/// (":" の前に戻る長さ, ":" からの長さ, 行き先, 見せる文字, 元の文字)。長さはバイト
pub fn inline_at(input: &str, i: usize, avail: usize) -> Option<(usize, usize, String, String, String)> {
    let b = input.as_bytes();
    if b.get(i + 1) != Some(&b'/') || b.get(i + 2) != Some(&b'/') { return None; }
    let min = i - avail.min(10).min(i);
    let mut ps = i;
    while ps > min && scheme_char(b[ps - 1] as char) { ps -= 1; }
    // markdown-it は "\" と次の 1 字をまとめて 1 つのトークンにする (エスケープできない字でも)。その字は pending に入らない
    let mut k = ps;
    while k > 0 && b[k - 1] == b'\\' { k -= 1; }
    if (ps - k) % 2 == 1 { ps += 1; }
    if ps >= i || !b[ps].is_ascii_alphabetic() { return None; }
    let proto = input[ps..i].to_ascii_lowercase();
    if proto != "http" && proto != "https" && proto != "ftp" { return None; }
    // URL は最初の空白・制御の字より先へは伸びないので、そこまでを写す (毎回 10000 字を写していた)
    let mut rest: Vec<char> = Vec::new();
    for c in input[i + 1..].chars().take(10000) { rest.push(c); if zcc(c) { break; } }
    let t = T { c: &rest };
    let mut len = t.http(0);
    if len == 0 { return None; }
    while len > 0 && rest[len - 1] == '*' { len -= 1; }
    let tail: String = rest[..len].iter().collect();
    let url = format!("{}:{}", &input[ps..i], tail);
    let full = normalize_link(&url);
    if !validate_link(&full) { return None; }
    Some((i - ps, 1 + tail.len(), full, normalize_link_text(&url), url))
}
