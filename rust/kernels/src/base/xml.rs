//! 【追加 0.9839】XML を読む (Office の XML の形式を Rust で読むための土台。ブラウザーの DOMParser の代わり)。
//!
//! 文字は JS の文字列と同じ UTF-16 の単位で持つ (読んだ文字をそのまま JS に返せるように)。名前空間は宣言 (xmlns) をたどって解く。
//! 文字参照 (&#..;)・決まった実体 (&lt; など) を展開し、改行 (CR LF・CR) は LF に、属性の値の中の改行・タブは空白にする (XML 1.0)。
//! 文書型宣言 (DOCTYPE) は読み飛ばす (中の実体の宣言は使わない)。
//! 壊れた所 (閉じない・名前の違う終わりのタグ・知らない実体・属性の重なり・根の後ろの要素など) に来たら、そこまでに読めた木を使い、
//! broken を立てる (ブラウザーも読めた所までの木に parsererror を足して返す。読めた所の範囲はブラウザーと少し違うことがある)。

pub(crate) const XMLNS_NS: &str = "http://www.w3.org/2000/xmlns/";
pub(crate) const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";

pub(crate) struct Attr { pub qname: Vec<u16>, pub local: Vec<u16>, pub ns: Option<usize>, pub value: Vec<u16> }
pub(crate) enum Child { E(usize), T(Vec<u16>), C(Vec<u16>) }   // 要素・文字・CDATA
/// span は元の文字の中の位置 (< から終わりのタグの > の後ろまで。閉じないまま終わった要素は終わりが usize::MAX)、parent は親の要素
pub(crate) struct Elem { pub qname: Vec<u16>, pub local: Vec<u16>, pub ns: Option<usize>, pub attrs: Vec<Attr>, pub kids: Vec<Child>, pub parent: Option<usize>, pub span: (usize, usize) }
pub(crate) struct Doc { pub els: Vec<Elem>, pub root: Option<usize>, pub broken: bool, pub nss: Vec<Vec<u16>> }   // 読んだ XML の木 (要素の並び・根・壊れていたか・名前空間の表)

pub(crate) fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
pub(crate) fn eq(a: &[u16], b: &str) -> bool { a.len() == b.len() && a.iter().zip(b.bytes()).all(|(&x, y)| x == y as u16) }   // UTF-16 の列 a が文字列 b と等しいか
fn ws(c: u16) -> bool { matches!(c, 0x20 | 0x09 | 0x0A | 0x0D) }   // XML の空白か
/// XML 1.0 (第 5 版) の NameStartChar (コロンは除く。サロゲートは 10000〜EFFFF の字として通す)
fn name_start(c: u16) -> bool {
    matches!(c, 0x41..=0x5A | 0x61..=0x7A | 0x5F | 0xC0..=0xD6 | 0xD8..=0xF6 | 0xF8..=0x2FF | 0x370..=0x37D | 0x37F..=0x1FFF | 0x200C..=0x200D
        | 0x2070..=0x218F | 0x2C00..=0x2FEF | 0x3001..=0xD7FF | 0xD800..=0xDFFF | 0xF900..=0xFDCF | 0xFDF0..=0xFFFD)
}
fn name_char(c: u16) -> bool { name_start(c) || matches!(c, 0x2D | 0x2E | 0x30..=0x39 | 0xB7 | 0x300..=0x36F | 0x203F..=0x2040) }   // XML の名前の字として使えるか
fn name_stop(c: u16) -> bool { ws(c) || matches!(c, 0x2F | 0x3E | 0x3D | 0x3C | 0x22 | 0x27 | 0x26) }   // / > = < " ' &

struct Ps<'a> { s: &'a [u16], p: usize }   // XML の文字を先頭から読む読み手
struct Bad;   // 形が正しくない印
impl Ps<'_> {
    fn at(&self, k: usize) -> Option<u16> { self.s.get(self.p + k).copied() }   // いまの位置から k 字先の字
    fn starts(&self, t: &str) -> bool { t.encode_utf16().enumerate().all(|(k, c)| self.at(k) == Some(c)) }   // いまの位置が t で始まるか
    fn skip_ws(&mut self) { while self.at(0).is_some_and(ws) { self.p += 1; } }   // 空白を読み飛ばす
    fn find(&mut self, t: &str) -> Result<usize, Bad> {   // いまの位置以降で t を探して位置を返す (無ければエラー)
        let t: Vec<u16> = t.encode_utf16().collect();
        let mut q = self.p;
        while q + t.len() <= self.s.len() { if self.s[q..q + t.len()] == t[..] { return Ok(q); } q += 1; }
        Err(Bad)
    }
    /// 名前 (接頭辞:局所名)。それぞれが XML の名前 (NCName) でなければ壊れている
    fn name(&mut self) -> Result<Vec<u16>, Bad> {
        let a = self.p;
        while self.at(0).is_some_and(|c| !name_stop(c)) { self.p += 1; }
        let n = &self.s[a..self.p];
        let mut parts = n.split(|&c| c == 0x3A);
        let ok = |x: &[u16]| !x.is_empty() && name_start(x[0]) && x[1..].iter().all(|&c| name_char(c));
        match (parts.next(), parts.next(), parts.next()) {
            (Some(x), None, _) if ok(x) => {}
            (Some(x), Some(y), None) if ok(x) && !y.is_empty() && y.iter().all(|&c| name_char(c)) => {}   // ブラウザーはコロンの後ろの 1 字目に数字なども通す
            _ => return Err(Bad),
        }
        Ok(n.to_vec())
    }
    /// 実体・文字参照を 1 つ (& の後ろから) 読んで out に足す
    fn entity(&mut self, out: &mut Vec<u16>) -> Result<(), Bad> {
        self.p += 1;
        let a = self.p;
        while self.at(0).is_some_and(|c| c != 0x3B && !ws(c) && c != 0x3C && c != 0x26) { self.p += 1; }
        if self.at(0) != Some(0x3B) { return Err(Bad); }
        let n = &self.s[a..self.p];
        self.p += 1;
        let ch: u32 = if eq(n, "lt") { 0x3C } else if eq(n, "gt") { 0x3E } else if eq(n, "amp") { 0x26 } else if eq(n, "quot") { 0x22 } else if eq(n, "apos") { 0x27 }
            else if n.first() == Some(&0x23) {
                let (digits, radix) = if n.get(1) == Some(&0x78) { (&n[2..], 16) } else { (&n[1..], 10) };
                if digits.is_empty() || digits.len() > 8 { return Err(Bad); }
                let t = String::from_utf16(digits).map_err(|_| Bad)?;
                let v = u32::from_str_radix(&t, radix).map_err(|_| Bad)?;
                // XML の文字 (Char) でなければ壊れている
                let ok = v == 9 || v == 0xA || v == 0xD || (0x20..=0xD7FF).contains(&v) || (0xE000..=0xFFFD).contains(&v) || (0x10000..=0x10FFFF).contains(&v);
                if !ok { return Err(Bad); }
                v
            } else { return Err(Bad) };
        let mut b = [0u16; 2];
        out.extend_from_slice(char::from_u32(ch).ok_or(Bad)?.encode_utf16(&mut b));
        Ok(())
    }
}

/// UTF-16 の XML を読む
pub(crate) fn parse(s: &[u16]) -> Doc {
    let mut d = Doc { els: Vec::new(), root: None, broken: false, nss: Vec::new() };
    // XML の文字でないもの (制御文字・U+FFFE・U+FFFF) の所で読むのをやめる (ブラウザーもそこで止まる)。
    // 対にならないサロゲートは U+FFFD にする (ブラウザーと同じ)
    let mut cut = s.len();
    let mut lone = false;
    let mut k = 0;
    while k < s.len() {
        let c = s[k];
        if (c < 0x20 && c != 9 && c != 10 && c != 13) || c == 0xFFFE || c == 0xFFFF { cut = k; break; }
        if (0xD800..0xDC00).contains(&c) && s.get(k + 1).is_some_and(|x| (0xDC00..0xE000).contains(x)) { k += 2; continue; }
        if (0xD800..0xE000).contains(&c) { lone = true; }
        k += 1;
    }
    let truncated = cut < s.len();
    let owned: Vec<u16>;
    let s = if lone {
        owned = s[..cut].iter().enumerate().map(|(k, &c)| {
            let hi = (0xD800..0xDC00).contains(&c) && s.get(k + 1).is_some_and(|x| (0xDC00..0xE000).contains(x));
            let lo = (0xDC00..0xE000).contains(&c) && k > 0 && (0xD800..0xDC00).contains(&s[k - 1]);
            if (0xD800..0xE000).contains(&c) && !hi && !lo { 0xFFFD } else { c }
        }).collect();
        &owned[..]
    } else { &s[..cut] };
    let mut ps = Ps { s, p: 0 };
    if ps.at(0) == Some(0xFEFF) { ps.p += 1; }
    if ps.starts("<?xml") && ps.at(5).is_some_and(|c| ws(c) || c == 0x3F) && xml_decl(&mut ps).is_err() { d.broken = true; return d; }
    if run(&mut ps, &mut d).is_err() || truncated { d.broken = true; }
    d
}

/// 先頭の XML 宣言 (<?xml version="1.x" encoding="…" standalone="yes|no"?>) を確かめて読み飛ばす
fn xml_decl(ps: &mut Ps) -> Result<(), Bad> {
    ps.p += 5;
    let mut seen = 0;   // 0 = version を待つ、1 = encoding か standalone、2 = standalone の後
    loop {
        let had = ps.at(0).is_some_and(ws);
        ps.skip_ws();
        if ps.starts("?>") { if seen == 0 { return Err(Bad); } ps.p += 2; return Ok(()); }
        if !had { return Err(Bad); }
        let n = ps.name()?;
        let which = if seen == 0 && eq(&n, "version") { 0 } else if seen == 1 && eq(&n, "encoding") { 1 } else if seen >= 1 && eq(&n, "standalone") { 2 } else { return Err(Bad) };
        ps.skip_ws();
        if ps.at(0) != Some(0x3D) { return Err(Bad); }
        ps.p += 1;
        ps.skip_ws();
        let Some(q) = ps.at(0).filter(|&q| q == 0x22 || q == 0x27) else { return Err(Bad) };
        ps.p += 1;
        let a = ps.p;
        while ps.at(0).is_some_and(|c| c != q) { ps.p += 1; }
        if ps.at(0).is_none() { return Err(Bad); }
        let v = &ps.s[a..ps.p];
        ps.p += 1;
        let ok = match which {
            0 => v.len() > 2 && eq(&v[..2], "1.") && v[2..].iter().all(|c| (0x30..=0x39).contains(c)),
            1 => !v.contains(&0x3C) && !v.contains(&0x26),   // ブラウザーは文字で受けるので符号の名前は見ない (< と & だけは誤り)
            _ => eq(v, "yes") || eq(v, "no"),
        };
        if !ok { return Err(Bad); }
        seen = if which == 2 { 3 } else { which + 1 };
        if seen == 3 { ps.skip_ws(); if !ps.starts("?>") { return Err(Bad); } ps.p += 2; return Ok(()); }
    }
}

fn ns_id(d: &mut Doc, v: &[u16]) -> usize {   // 名前空間 URI v の番号を返す (無ければ表に足す)
    if let Some(k) = d.nss.iter().position(|x| x == v) { return k; }
    d.nss.push(v.to_vec());
    d.nss.len() - 1
}

fn run(ps: &mut Ps, d: &mut Doc) -> Result<(), Bad> {   // XML を終わりまで読んで木にする
    // 開いている要素と、その所で効いている名前空間 (接頭辞, 番号。番号 None は宣言を外したもの)
    let mut open: Vec<usize> = Vec::new();
    let mut scope: Vec<(Vec<u16>, Option<usize>, usize)> = Vec::new();   // (接頭辞 (空 = 既定), 名前空間, 開いた深さ)
    let xml_ns = ns_id(d, &u(XML_NS));
    let xmlns_ns = ns_id(d, &u(XMLNS_NS));
    let mut text: Vec<u16> = Vec::new();
    let flush = |d: &mut Doc, open: &[usize], text: &mut Vec<u16>| {
        if text.is_empty() { return; }
        if let Some(&e) = open.last() { d.els[e].kids.push(Child::T(std::mem::take(text))); } else { text.clear(); }
    };
    let lookup = |scope: &[(Vec<u16>, Option<usize>, usize)], pre: &[u16]| -> Result<Option<usize>, ()> {
        if eq(pre, "xml") { return Ok(Some(xml_ns)); }
        if eq(pre, "xmlns") { return Ok(Some(xmlns_ns)); }
        match scope.iter().rev().find(|x| x.0 == pre) { Some(x) => Ok(x.1), None => if pre.is_empty() { Ok(None) } else { Err(()) } }
    };
    loop {
        let Some(c) = ps.at(0) else { break };
        if c != 0x3C {
            if open.is_empty() {
                if !ws(c) { return Err(Bad); }   // 根の外の文字
                ps.p += 1;
                continue;
            }
            if c == 0x26 { ps.entity(&mut text)?; continue; }
            if c == 0x5D && ps.starts("]]>") { return Err(Bad); }
            if c == 0x0D { text.push(0x0A); ps.p += 1; if ps.at(0) == Some(0x0A) { ps.p += 1; } continue; }
            text.push(c);
            ps.p += 1;
            continue;
        }
        if ps.starts("<!--") {
            // 中に -- があってはいけない (--> で閉じるときだけ)
            let e = { ps.p += 4; ps.find("--")? };
            if ps.s.get(e + 2) != Some(&0x3E) { return Err(Bad); }
            flush(d, &open, &mut text);   // ブラウザーは前の文字をここで節にする (後ろで壊れていても残る)
            ps.p = e + 3;
            continue;
        }
        if ps.starts("<![CDATA[") {
            if open.is_empty() { return Err(Bad); }
            ps.p += 9;
            let e = ps.find("]]>")?;
            flush(d, &open, &mut text);
            let mut t = Vec::with_capacity(e - ps.p);
            let mut q = ps.p;
            while q < e { if ps.s[q] == 0x0D { t.push(0x0A); if q + 1 < e && ps.s[q + 1] == 0x0A { q += 1; } } else { t.push(ps.s[q]); } q += 1; }
            let last = *open.last().unwrap();
            d.els[last].kids.push(Child::C(t));
            ps.p = e + 3;
            continue;
        }
        if ps.starts("<!DOCTYPE") {
            if d.root.is_some() || !open.is_empty() { return Err(Bad); }
            ps.p += 9;
            let mut depth = 0;
            loop {
                let Some(c) = ps.at(0) else { return Err(Bad) };
                ps.p += 1;
                match c {
                    0x22 | 0x27 => { while ps.at(0).is_some_and(|x| x != c) { ps.p += 1; } if ps.at(0).is_none() { return Err(Bad); } ps.p += 1; }
                    0x5B => depth += 1,
                    0x5D => depth -= 1,
                    0x3E if depth <= 0 => break,
                    _ => {}
                }
            }
            continue;
        }
        if ps.starts("<?") {
            ps.p += 2;
            let a = ps.p;
            while ps.at(0).is_some_and(|c| !name_stop(c) && c != 0x3F) { ps.p += 1; }
            let n = &ps.s[a..ps.p];
            if n.is_empty() || !ps.at(0).is_some_and(|c| ws(c) || c == 0x3F) { return Err(Bad); }   // 名前の無いもの・xml (大文字小文字を問わず。先頭の宣言は先に読んだ) は壊れている
            if n.len() == 3 && n.iter().zip(b"xml").all(|(&c, &x)| c | 0x20 == x as u16) { return Err(Bad); }
            let e = ps.find("?>")?;
            flush(d, &open, &mut text);
            ps.p = e + 2;
            continue;
        }
        if ps.starts("</") {
            ps.p += 2;
            let n = ps.name()?;
            ps.skip_ws();
            if ps.at(0) != Some(0x3E) { return Err(Bad); }
            ps.p += 1;
            let Some(&e) = open.last() else { return Err(Bad) };
            if d.els[e].qname != n { return Err(Bad); }
            flush(d, &open, &mut text);
            d.els[e].span.1 = ps.p;
            open.pop();
            let depth = open.len() + 1;
            while scope.last().is_some_and(|x| x.2 >= depth) { scope.pop(); }
            continue;
        }
        // 始めのタグ
        if open.is_empty() && d.root.is_some() { return Err(Bad); }   // 根の後ろの要素
        let start = ps.p;
        ps.p += 1;
        let qname = ps.name()?;
        let mut raw: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
        let empty;
        loop {
            let had_ws = ps.at(0).is_some_and(ws);
            ps.skip_ws();
            match ps.at(0) {
                Some(0x3E) => { ps.p += 1; empty = false; break; }
                Some(0x2F) if ps.at(1) == Some(0x3E) => { ps.p += 2; empty = true; break; }
                Some(_) if had_ws => {
                    let an = ps.name()?;
                    ps.skip_ws();
                    if ps.at(0) != Some(0x3D) { return Err(Bad); }
                    ps.p += 1;
                    ps.skip_ws();
                    let Some(q) = ps.at(0).filter(|&q| q == 0x22 || q == 0x27) else { return Err(Bad) };
                    ps.p += 1;
                    let mut v = Vec::new();
                    loop {
                        match ps.at(0) {
                            None => return Err(Bad),
                            Some(0x3C) if ps.at(1) != Some(0x2F) => return Err(Bad),   // ブラウザーは </ だけは通す
                            Some(x) if x == q => { ps.p += 1; break; }
                            Some(0x26) => ps.entity(&mut v)?,
                            Some(0x0D) => { v.push(0x20); ps.p += 1; if ps.at(0) == Some(0x0A) { ps.p += 1; } }
                            Some(0x0A) | Some(0x09) => { v.push(0x20); ps.p += 1; }
                            Some(x) => { v.push(x); ps.p += 1; }
                        }
                    }
                    if raw.iter().any(|a| a.0 == an) { return Err(Bad); }
                    raw.push((an, v));
                }
                _ => return Err(Bad),
            }
        }
        flush(d, &open, &mut text);
        let depth = open.len() + 1;
        // 名前空間の宣言
        let mut bad_ns = false;
        for (an, v) in &raw {
            if eq(an, "xmlns") {
                // 【変更 0.9912】既定の名前空間に xml・xmlns の名前空間は付けられない (Chromium は止まる)
                if eq(v, XML_NS) || eq(v, XMLNS_NS) { bad_ns = true; continue; }
                let id = if v.is_empty() { None } else { Some(ns_id(d, v)) }; scope.push((Vec::new(), id, depth));
            }
            else if an.len() > 6 && eq(&an[..6], "xmlns:") {
                if v.is_empty() { bad_ns = true; continue; }
                // 【変更 0.9912】xmlns:xmlns は宣言できず、xmlns:xml は xml の名前空間のときだけ (Chromium と同じ)
                if eq(&an[6..], "xmlns") || (eq(&an[6..], "xml") && !eq(v, XML_NS)) { bad_ns = true; continue; }
                let id = ns_id(d, v);
                scope.push((an[6..].to_vec(), Some(id), depth));
            }
        }
        let split = |q: &[u16]| -> (Vec<u16>, Vec<u16>) { match q.iter().position(|&c| c == 0x3A) { Some(k) => (q[..k].to_vec(), q[k + 1..].to_vec()), None => (Vec::new(), q.to_vec()) } };
        let (pre, local) = split(&qname);
        let ns = match lookup(&scope, &pre) { Ok(x) => x, Err(()) => { bad_ns = true; None } };
        let mut attrs = Vec::with_capacity(raw.len());
        for (an, v) in raw {
            let (ap, al) = split(&an);
            let ans = if eq(&an, "xmlns") { Some(xmlns_ns) } else if ap.is_empty() { None } else { match lookup(&scope, &ap) { Ok(x) => x, Err(()) => { bad_ns = true; None } } };
            attrs.push(Attr { qname: an, local: if ap.is_empty() || ans.is_some() { al } else { al }, ns: ans, value: v });
        }
        // 名前空間の付いた属性は、接頭辞が違っても名前空間と局所名が同じなら重なり
        for (k, a) in attrs.iter().enumerate() { if a.ns.is_some() && attrs[..k].iter().any(|b| b.ns == a.ns && b.local == a.local) { return Err(Bad); } }
        if bad_ns { return Err(Bad); }   // 宣言の無い接頭辞・空の xmlns:p (ブラウザーはこの要素を入れずに止まる)
        d.els.push(Elem { qname, local, ns, attrs, kids: Vec::new(), parent: open.last().copied(), span: (start, if empty { ps.p } else { usize::MAX }) });
        let id = d.els.len() - 1;
        match open.last() { Some(&p) => d.els[p].kids.push(Child::E(id)), None => d.root = Some(id) }
        if empty { while scope.last().is_some_and(|x| x.2 >= depth) { scope.pop(); } } else { open.push(id); }
    }
    if !open.is_empty() || d.root.is_none() { return Err(Bad); }
    Ok(())
}

// ---- 木をたどる (DOM の localName・getAttribute・textContent に当たるもの) ----
impl Doc {
    /// 子の要素 (name を渡せばその局所名のものだけ)
    pub(crate) fn kids(&self, e: Option<usize>, name: Option<&str>) -> Vec<usize> {
        let Some(e) = e else { return Vec::new() };
        self.els[e].kids.iter().filter_map(|c| match c { Child::E(k) if name.is_none_or(|n| eq(&self.els[*k].local, n)) => Some(*k), _ => None }).collect()
    }
    pub(crate) fn kid(&self, e: Option<usize>, name: &str) -> Option<usize> {   // 要素 e の子のうち名前 name の最初のもの
        let e = e?;
        self.els[e].kids.iter().find_map(|c| match c { Child::E(k) if eq(&self.els[*k].local, name) => Some(*k), _ => None })
    }
    pub(crate) fn first_el(&self, e: usize) -> Option<usize> { self.els[e].kids.iter().find_map(|c| match c { Child::E(k) => Some(*k), _ => None }) }   // 最初の子の要素
    /// getAttribute (名前は接頭辞ごと)
    pub(crate) fn attr(&self, e: usize, qname: &[u16]) -> Option<&[u16]> { self.els[e].attrs.iter().find(|a| a.qname == qname).map(|a| &a.value[..]) }
    /// getAttributeNS
    pub(crate) fn attr_ns(&self, e: usize, ns: &[u16], local: &[u16]) -> Option<&[u16]> {
        self.els[e].attrs.iter().find(|a| a.ns.is_some_and(|n| self.nss[n] == ns) && a.local == local).map(|a| &a.value[..])
    }
    /// textContent (子孫の文字と CDATA を順に)
    pub(crate) fn text(&self, e: usize) -> Vec<u16> {
        let mut out = Vec::new();
        let mut st: Vec<(usize, usize)> = vec![(e, 0)];
        while let Some((x, k)) = st.pop() {
            let Some(c) = self.els[x].kids.get(k) else { continue };
            st.push((x, k + 1));
            match c { Child::E(y) => st.push((*y, 0)), Child::T(t) | Child::C(t) => out.extend_from_slice(t) }
        }
        out
    }
}

// ---- JSON ----
pub(crate) fn json_str(s: &mut String, t: &[u16]) {   // 文字を JSON の文字列で足す (引用符・制御文字・対になっていないサロゲートを逃がす)
    use std::fmt::Write;
    s.push('"');
    for &c in t {
        match c {
            0x22 => s.push_str("\\\""), 0x5C => s.push_str("\\\\"),
            0..=0x1F | 0xD800..=0xDFFF => { let _ = write!(s, "\\u{c:04x}"); }
            _ => s.push(char::from_u32(c as u32).unwrap_or('\u{FFFD}')),
        }
    }
    s.push('"');
}
// 【変更 0.9839】数は jsutil.rs の json_num_push (1 か所)
pub(crate) use crate::base::jsutil::json_num_push as json_num;

/// JS の String.prototype.trim の空白
pub(crate) fn js_ws(c: u16) -> bool { crate::base::jsutil::js_ws(char::from_u32(c as u32).unwrap_or('\0')) }   // 【変更 0.9839】jsutil.rs の js_ws (1 か所)
pub(crate) fn trim(s: &[u16]) -> &[u16] {   // 前後の空白を除く
    let (mut a, mut b) = (0, s.len());
    while a < b && js_ws(s[a]) { a += 1; }
    while b > a && js_ws(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// JS の Number(文字列) (前後の空白を外し、空なら 0、10 進・0x・0o・0b・Infinity。読めなければ NaN)
/// 【変更 0.9839】字句の読みは jsnum.rs の js_number (1 か所。0x・0o・0b の大きな数の丸めも JS と同じ)
pub(crate) fn js_number(s: &[u16]) -> f64 {
    let t = trim(s);
    if t.iter().any(|&c| c >= 0x80) { return f64::NAN; }
    let b: Vec<u8> = t.iter().map(|&c| c as u8).collect();
    crate::base::jsnum::js_number(&b)
}

/// 【追加 0.10945】文書型宣言の SYSTEM の名前 (DOM の doctype.systemId)。根の要素の前の宣言・コメント・処理命令を飛ばして <!DOCTYPE を探し、
/// SYSTEM "…" か PUBLIC "…" "…" の後ろの字を返す (無ければ None)。壊れていない文書に使う (parse の後)
pub(crate) fn doctype_system(s: &[u16]) -> Option<Vec<u16>> {
    let mut ps = Ps { s, p: 0 };
    if ps.at(0) == Some(0xFEFF) { ps.p += 1; }
    loop {
        ps.skip_ws();
        if ps.starts("<?") { ps.p = ps.find("?>").ok()? + 2; continue; }
        if ps.starts("<!--") { ps.p += 4; ps.p = ps.find("-->").ok()? + 3; continue; }
        if !ps.starts("<!DOCTYPE") { return None; }
        ps.p += 9;
        ps.skip_ws();
        while ps.at(0).is_some_and(|c| !ws(c) && c != 0x5B && c != 0x3E) { ps.p += 1; }   // 名前
        ps.skip_ws();
        let lit = |ps: &mut Ps| -> Option<Vec<u16>> {
            ps.skip_ws();
            let q = ps.at(0).filter(|&c| c == 0x22 || c == 0x27)?;
            ps.p += 1;
            let a = ps.p;
            while ps.at(0).is_some_and(|c| c != q) { ps.p += 1; }
            ps.at(0)?;
            let v = ps.s[a..ps.p].to_vec();
            ps.p += 1;
            Some(v)
        };
        if ps.starts("SYSTEM") { ps.p += 6; return lit(&mut ps); }
        if ps.starts("PUBLIC") { ps.p += 6; lit(&mut ps)?; return lit(&mut ps); }
        return None;
    }
}
