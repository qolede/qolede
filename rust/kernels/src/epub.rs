// 【追加 0.9031】EPUB の XML の読み (処理全般の WASM 化。作者の依頼「EPUB の処理を Rust/WebAssembly に安全に移す」2026-12-18)。
// 0.9030 までは formats/ebook/epub-read.ts がすべて DOMParser で読んでいた。ここでは DOM を作らずに読む:
//   epub_tree: 目録 (OPF)・container.xml・encryption.xml・目次 (NCX・nav.xhtml)・表紙を探す最初の章を、要素の木 (JSON) にする。
//              JS (epub-read の XmlTree) がこれを Element に似た小さな物にし、前と同じ読み方 (elementsNamed・attrNs など) で値を引く。
//   epub_text: 本文で探す用の章の文字 (EpubBook.texts)。body の中の文字を、rt・rp・script・style を除き、p・br・div・li の
//              終わりに改行を足してつなぐ (DOM の textContent と同じ並び)。空白の詰めと trim は JS が前と同じ正規表現で行う。
//
// 安全のため、整形式の XML のうち確かに DOMParser (application/xml・application/xhtml+xml) と同じに読めるものだけを読む。
// 少しでも外れるもの (壊れた XML、5 つ以外の名前の実体参照 &nbsp; など、DOCTYPE の内部サブセット、ASCII 以外の要素・属性の名前、
// 宣言の無い接頭辞、BOM、XML で使えない文字) は「読まない」(状態 3) を返し、JS は前の DOMParser の道で読む
// (壊れた XML の誤りの文・HTML として読み直す所も前のまま)。
//
// 受け渡し: JS が復号した文字 (decodeXmlBytes の結果の JS 文字列) を TextEncoder で UTF-8 にして受け皿に置く。
// 結果は RESULT (epub_tree は JSON、epub_text は UTF-8 の文字)。状態: 0 = できた、2 = 本文 (body) が無い (epub_text)、3 = 読まない。
use std::vec::Vec;

const NS_XML: &[u8] = b"http://www.w3.org/XML/1998/namespace";
const NS_XMLNS: &[u8] = b"http://www.w3.org/2000/xmlns/";
/// URI に書ける字だけか (RFC 3986。% は 16 進 2 字、# は 1 つまで)
fn uri_chars(v: &[u8]) -> bool {
    // 「//」で始まる権限の所の「:」の後ろは、ポートの数字だけ
    if let Some(i) = v.windows(2).position(|w| w == b"//") {
        let a = v[i + 2..].split(|&c| matches!(c, b'/' | b'?' | b'#')).next().unwrap_or(&[]);
        let host = a.rsplit(|&c| c == b'@').next().unwrap_or(&[]);
        let mut parts = host.split(|&c| c == b':').skip(1);
        if parts.next().is_some_and(|p| p.is_empty() || !p.iter().all(u8::is_ascii_digit)) || parts.next().is_some() { return false; }
    }
    v.iter().filter(|&&c| c == b'#').count() <= 1
        && v.iter().enumerate().all(|(i, &c)| match c {
            b'%' => v.get(i + 1..i + 3).is_some_and(|h| h.iter().all(u8::is_ascii_hexdigit)),
            _ => c.is_ascii_alphanumeric() || b"-._~:/?#@!$&'()*+,;=".contains(&c),
        })
}

/// 読みの結果を受け取る側
pub(crate) trait Sink {
    /// 要素の始まり。qname は書かれたままの名前、ns は名前空間 (無ければ None)、attrs は (名前, 名前空間, 値)
    fn start(&mut self, qname: &[u8], ns: Option<&[u8]>, attrs: &[(Vec<u8>, Option<Vec<u8>>, Vec<u8>)]);
    fn end(&mut self, qname: &[u8]);   // 要素の終わり
    fn text(&mut self, t: &[u8]);   // 文字
}

pub(crate) struct Bail;   // XML を読めずにやめる印
pub(crate) type R<T> = Result<T, Bail>;   // 読みの結果 (だめなら誤り Bail)

struct Parser<'a> {   // XML を先頭から読み、Sink に要素と文字を渡す読み手
    s: &'a [u8],
    p: usize,
    sink: &'a mut dyn Sink,
    scopes: Vec<(Vec<u8>, Vec<u8>)>,   // 接頭辞 (既定は空) → 名前空間 の宣言の積み重ね
    marks: Vec<usize>,                 // 要素ごとの scopes の長さ
    open: Vec<Vec<u8>>,                // 開いている要素の名前
    tbuf: Vec<u8>,                     // 文字の溜め (参照を戻したもの)
}

#[inline]
fn is_ws(c: u8) -> bool { c == b' ' || c == b'\t' || c == b'\n' || c == b'\r' }   // XML の空白 (スペース・タブ・改行) か
#[inline]
fn name_start(c: u8) -> bool { c.is_ascii_alphabetic() || c == b'_' || c == b':' }   // XML の名前の最初の字として使えるか
#[inline]
fn name_char(c: u8) -> bool { name_start(c) || c.is_ascii_digit() || c == b'.' || c == b'-' }   // XML の名前の字として使えるか

/// XML 1.0 の Char か
#[inline]
fn xml_char(c: u32) -> bool {
    c == 0x9 || c == 0xA || c == 0xD || (0x20..=0xD7FF).contains(&c) || (0xE000..=0xFFFD).contains(&c) || (0x10000..=0x10FFFF).contains(&c)
}

fn push_char(out: &mut Vec<u8>, c: u32) {   // コードポイント c を UTF-8 にして足す (不正なら U+FFFD)
    let mut b = [0u8; 4];
    let s = char::from_u32(c).unwrap_or('\u{FFFD}').encode_utf8(&mut b);
    out.extend_from_slice(s.as_bytes());
}

/// 入力の文字の検査と改行の正規化 (\r\n・\r → \n)。使えない文字・BOM があれば読まない
fn normalize(src: &[u8]) -> R<Vec<u8>> {
    if src.starts_with(&[0xEF, 0xBB, 0xBF]) { return Err(Bail); }
    let mut out = Vec::with_capacity(src.len());
    let mut i = 0;
    while i < src.len() {
        let c = src[i];
        if c == b'\r' {
            out.push(b'\n');
            i += if i + 1 < src.len() && src[i + 1] == b'\n' { 2 } else { 1 };
            continue;
        }
        if c < 0x20 && c != b'\t' && c != b'\n' { return Err(Bail); }
        // U+FFFE・U+FFFF (EF BF BE・EF BF BF) は XML の文字でない
        if c == 0xEF && i + 2 < src.len() && src[i + 1] == 0xBF && (src[i + 2] == 0xBE || src[i + 2] == 0xBF) { return Err(Bail); }
        out.push(c);
        i += 1;
    }
    Ok(out)
}

impl<'a> Parser<'a> {
    fn peek(&self) -> u8 { if self.p < self.s.len() { self.s[self.p] } else { 0 } }   // いまの位置のバイト (終わりなら 0)
    fn starts(&self, t: &[u8]) -> bool { self.s[self.p..].starts_with(t) }   // いまの位置が t で始まるか
    fn skip_ws(&mut self) -> bool { let a = self.p; while self.p < self.s.len() && is_ws(self.s[self.p]) { self.p += 1; } self.p > a }   // 空白を読み飛ばす (進んだか)
    fn find(&self, t: &[u8]) -> R<usize> {   // いまの位置以降で t の位置を探す (無ければエラー)
        let s = &self.s[self.p..];
        if s.len() < t.len() { return Err(Bail); }
        for i in 0..=s.len() - t.len() { if &s[i..i + t.len()] == t { return Ok(self.p + i); } }
        Err(Bail)
    }
    /// 名前 (ASCII だけ。コロンは間に 1 つまで)
    fn name(&mut self) -> R<Vec<u8>> {
        let a = self.p;
        if !name_start(self.peek()) { return Err(Bail); }
        while self.p < self.s.len() && name_char(self.s[self.p]) { self.p += 1; }
        if self.p < self.s.len() && self.s[self.p] >= 0x80 { return Err(Bail); }   // ASCII 以外の名前は読まない
        let n = self.s[a..self.p].to_vec();
        let colons = n.iter().filter(|&&c| c == b':').count();
        if colons > 1 || (colons == 1 && (n[0] == b':' || n[n.len() - 1] == b':')) { return Err(Bail); }
        Ok(n)
    }
    /// & の後の参照を戻して out に足す。5 つの名前と数の参照だけ
    fn reference(&mut self, out: &mut Vec<u8>) -> R<()> {
        self.p += 1;
        let e = self.s[self.p..].iter().position(|&c| c == b';').ok_or(Bail)? + self.p;
        let r = &self.s[self.p..e];
        if e - self.p > 12 { return Err(Bail); }
        match r {
            b"lt" => out.push(b'<'),
            b"gt" => out.push(b'>'),
            b"amp" => out.push(b'&'),
            b"apos" => out.push(b'\''),
            b"quot" => out.push(b'"'),
            _ => {
                if r.len() < 2 || r[0] != b'#' { return Err(Bail); }
                let (digits, radix) = if r[1] == b'x' { (&r[2..], 16) } else { (&r[1..], 10) };
                if digits.is_empty() || digits.len() > 8 { return Err(Bail); }
                let mut v: u32 = 0;
                for &d in digits {
                    let x = (d as char).to_digit(radix).ok_or(Bail)?;
                    v = v.checked_mul(radix).and_then(|v| v.checked_add(x)).ok_or(Bail)?;
                }
                if !xml_char(v) { return Err(Bail); }
                push_char(out, v);
            }
        }
        self.p = e + 1;
        Ok(())
    }
    fn comment(&mut self) -> R<()> {   // コメント <!-- … --> を読み飛ばす
        self.p += 4;
        let e = self.find(b"--")?;
        if !self.s[e..].starts_with(b"-->") { return Err(Bail); }   // 中の -- は誤り
        self.p = e + 3;
        Ok(())
    }
    fn pi(&mut self) -> R<()> {   // 処理命令 <? … ?> を読み飛ばす
        self.p += 2;
        let n = self.name()?;
        if n.eq_ignore_ascii_case(b"xml") || n.contains(&b':') { return Err(Bail); }
        let e = self.find(b"?>")?;
        if e > self.p && !is_ws(self.s[self.p]) { return Err(Bail); }
        self.p = e + 2;
        Ok(())
    }
    /// 要素の外 (前と後ろ): 空白・注釈・処理命令・(前だけ) DOCTYPE
    fn misc(&mut self, before: bool) -> R<()> {
        let mut doctype = false;
        loop {
            self.skip_ws();
            if self.p >= self.s.len() { return Ok(()); }
            if self.starts(b"<!--") { self.comment()?; }
            else if self.starts(b"<?") { self.pi()?; }
            else if before && !doctype && self.starts(b"<!DOCTYPE") {
                // <!DOCTYPE 名前 (SYSTEM "…" | PUBLIC "…" "…")? > の形だけ (内部サブセット [...] のあるものは読まない)
                self.p += 9;
                if !self.skip_ws() { return Err(Bail); }
                self.name()?;
                let ws = self.skip_ws();
                if ws && self.starts(b"SYSTEM") { self.p += 6; self.literal(false)?; }
                else if ws && self.starts(b"PUBLIC") { self.p += 6; self.literal(true)?; self.literal(false)?; }
                self.skip_ws();
                if self.peek() != b'>' { return Err(Bail); }
                self.p += 1;
                doctype = true;
            }
            else if before && self.peek() == b'<' { return Ok(()); }
            else { return Err(Bail); }
        }
    }
    /// DOCTYPE の引用 (前に空白が要る)。pubid は公開識別子の文字だけ
    fn literal(&mut self, pubid: bool) -> R<()> {
        if !self.skip_ws() { return Err(Bail); }
        let q = self.peek();
        if q != b'"' && q != b'\'' { return Err(Bail); }
        self.p += 1;
        loop {
            let c = self.peek();
            if self.p >= self.s.len() { return Err(Bail); }
            self.p += 1;
            if c == q { return Ok(()); }
            // 【変更 0.9761】& と % も読まない (Chrome の DOMParser は「http://www&lt;.w3.org/…」のような識別子を壊れていると読む)
            if c == b'<' || c == b'>' || c == b'&' || c == b'%' || c >= 0x80 { return Err(Bail); }
            if pubid && !(c.is_ascii_alphanumeric() || b" \n-'()+,./:=?;!*#@$_%".contains(&c)) { return Err(Bail); }
        }
    }
    /// XML 宣言 (<?xml version="1.0" encoding="…" standalone="…"?>) を決まりどおりに読む
    fn xml_decl(&mut self) -> R<()> {
        self.p += 5;
        for (i, key) in [&b"version"[..], &b"encoding"[..], &b"standalone"[..]].iter().enumerate() {
            let save = self.p;
            let ws = self.skip_ws();
            if !(ws && self.starts(key)) { self.p = save; if i == 0 { return Err(Bail); } continue; }
            self.p += key.len();
            self.skip_ws();
            if self.peek() != b'=' { return Err(Bail); }
            self.p += 1;
            self.skip_ws();
            let q = self.peek();
            if q != b'"' && q != b'\'' { return Err(Bail); }
            self.p += 1;
            let a = self.p;
            while self.p < self.s.len() && self.s[self.p] != q { self.p += 1; }
            if self.p >= self.s.len() { return Err(Bail); }
            let v = &self.s[a..self.p];
            self.p += 1;
            let ok = match i {
                0 => v == b"1.0",
                1 => !v.is_empty() && v[0].is_ascii_alphabetic() && v.iter().all(|&c| c.is_ascii_alphanumeric() || c == b'.' || c == b'_' || c == b'-'),
                _ => v == b"yes" || v == b"no",
            };
            if !ok { return Err(Bail); }
        }
        self.skip_ws();
        if !self.starts(b"?>") { return Err(Bail); }
        self.p += 2;
        Ok(())
    }
    fn lookup(&self, prefix: &[u8]) -> Option<&[u8]> {   // 接頭辞 prefix の名前空間 URI を内側の宣言から探す (空は None)
        for (p, u) in self.scopes.iter().rev() { if p.as_slice() == prefix { return if u.is_empty() { None } else { Some(u) }; } }
        None
    }
    fn flush(&mut self) {   // 溜めた文字を sink へ渡す
        if !self.tbuf.is_empty() { let t = std::mem::take(&mut self.tbuf); self.sink.text(&t); self.tbuf = t; self.tbuf.clear(); }
    }
    fn element(&mut self) -> R<()> {   // 根の要素を終わりまで読み、始まり・文字・終わりを受け手に渡す
        // 根の要素から終わりまで (入れ子は積み重ねで読む)
        loop {
            if self.p >= self.s.len() { return Err(Bail); }
            let c = self.s[self.p];
            if c == b'<' {
                if self.starts(b"<!--") { self.comment()?; continue; }
                if self.starts(b"<![CDATA[") {
                    if self.open.is_empty() { return Err(Bail); }
                    self.p += 9;
                    let e = self.find(b"]]>")?;
                    let t = &self.s[self.p..e];
                    self.tbuf.extend_from_slice(t);
                    self.p = e + 3;
                    continue;
                }
                if self.starts(b"<?") { if self.open.is_empty() { return Err(Bail); } self.pi()?; continue; }
                if self.starts(b"<!") { return Err(Bail); }
                if self.starts(b"</") {
                    self.flush();
                    self.p += 2;
                    let n = self.name()?;
                    self.skip_ws();
                    if self.peek() != b'>' { return Err(Bail); }
                    self.p += 1;
                    let top = self.open.pop().ok_or(Bail)?;
                    if top != n { return Err(Bail); }
                    self.sink.end(&n);
                    let m = self.marks.pop().ok_or(Bail)?;
                    self.scopes.truncate(m);
                    if self.open.is_empty() { return Ok(()); }
                    continue;
                }
                self.flush();
                self.start_tag()?;
                if self.open.is_empty() { return Ok(()); }
                continue;
            }
            if self.open.is_empty() { return Err(Bail); }
            if c == b'&' { let mut t = std::mem::take(&mut self.tbuf); let r = self.reference(&mut t); self.tbuf = t; r?; continue; }
            if c == b']' && self.starts(b"]]>") { return Err(Bail); }
            // 文字の続きを一気に
            let a = self.p;
            while self.p < self.s.len() { let d = self.s[self.p]; if d == b'<' || d == b'&' || (d == b']' && self.starts(b"]]>")) { break; } self.p += 1; }
            let t = &self.s[a..self.p];
            self.tbuf.extend_from_slice(t);
        }
    }
    fn start_tag(&mut self) -> R<()> {   // 開始タグを読む (属性と名前空間を解いて sink に渡す)
        self.p += 1;
        let qn = self.name()?;
        let mut raw: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
        let empty;
        loop {
            let had = self.skip_ws();
            let c = self.peek();
            if c == b'>' { self.p += 1; empty = false; break; }
            if c == b'/' { if !self.starts(b"/>") { return Err(Bail); } self.p += 2; empty = true; break; }
            if !had { return Err(Bail); }
            let an = self.name()?;
            self.skip_ws();
            if self.peek() != b'=' { return Err(Bail); }
            self.p += 1;
            self.skip_ws();
            let q = self.peek();
            if q != b'"' && q != b'\'' { return Err(Bail); }
            self.p += 1;
            let mut v = Vec::new();
            loop {
                if self.p >= self.s.len() { return Err(Bail); }
                let d = self.s[self.p];
                if d == q { self.p += 1; break; }
                if d == b'<' { return Err(Bail); }
                if d == b'&' { self.reference(&mut v)?; continue; }
                v.push(if d == b'\t' || d == b'\n' { b' ' } else { d });
                self.p += 1;
            }
            if raw.iter().any(|(n, _)| *n == an) { return Err(Bail); }
            raw.push((an, v));
        }
        // 名前空間の宣言
        self.marks.push(self.scopes.len());
        for (n, v) in raw.iter() {
            // Chrome の DOMParser (libxml2) は、URI の形でない名前空間を壊れていると読む。迷うものは読まずに前の道に任せる
            if (n.as_slice() == b"xmlns" || n.starts_with(b"xmlns:")) && !uri_chars(v) { return Err(Bail); }
            if n.as_slice() == b"xmlns" {
                if v.as_slice() == NS_XML || v.as_slice() == NS_XMLNS { return Err(Bail); }
                self.scopes.push((Vec::new(), v.clone()));
            } else if let Some(p) = n.strip_prefix(b"xmlns:") {
                if v.is_empty() || p == b"xml" || p == b"xmlns" || v.as_slice() == NS_XML || v.as_slice() == NS_XMLNS { return Err(Bail); }
                self.scopes.push((p.to_vec(), v.clone()));
            }
        }
        let ens: Option<Vec<u8>> = match qn.iter().position(|&c| c == b':') {
            Some(i) => {
                let p = &qn[..i];
                // 【変更 0.9761】要素の接頭辞 xml も読まない (Chrome の DOMParser は <xml:a/> を壊れていると読む)
                if p == b"xmlns" || p == b"xml" { return Err(Bail); }
                Some(self.lookup(p).ok_or(Bail)?.to_vec())
            }
            None => self.lookup(b"").map(|u| u.to_vec()),
        };
        let mut attrs: Vec<(Vec<u8>, Option<Vec<u8>>, Vec<u8>)> = Vec::with_capacity(raw.len());
        for (n, v) in raw.into_iter() {
            let ns = if n.as_slice() == b"xmlns" || n.starts_with(b"xmlns:") { Some(NS_XMLNS.to_vec()) }
            else if let Some(i) = n.iter().position(|&c| c == b':') {
                let p = &n[..i];
                if p == b"xml" { Some(NS_XML.to_vec()) } else { Some(self.lookup(p).ok_or(Bail)?.to_vec()) }
            } else { None };
            // 名前空間と名前が同じ属性が 2 つあるのは誤り
            if ns.is_some() {
                let local = &n[n.iter().position(|&c| c == b':').map_or(0, |i| i + 1)..];
                if attrs.iter().any(|(m, mns, _)| mns == &ns && &m[m.iter().position(|&c| c == b':').map_or(0, |i| i + 1)..] == local) { return Err(Bail); }
            }
            attrs.push((n, ns, v));
        }
        // Chrome の DOM は名前空間の宣言 (xmlns・xmlns:*) を先に並べる (libxml2 が宣言を分けて渡すため)。同じ順にする
        // 【変更 0.9761】名前空間の宣言は名前のバイトの順 (xmlns が先、xmlns:* は接頭辞の順) にして先に並べる。ほかの属性は書いた順のまま。
        // Chrome の DOMParser と同じ。0.9753 までは宣言を書いた順のままにしていて、xmlns:enc xmlns:a などで並びが違った
        attrs.sort_by(|(a, _, _), (b, _, _)| {
            let na = a.as_slice() == b"xmlns" || a.starts_with(b"xmlns:");
            let nb = b.as_slice() == b"xmlns" || b.starts_with(b"xmlns:");
            match (na, nb) { (true, true) => a.cmp(b), (true, false) => core::cmp::Ordering::Less, (false, true) => core::cmp::Ordering::Greater, _ => core::cmp::Ordering::Equal }
        });
        self.sink.start(&qn, ens.as_deref(), &attrs);
        if empty {
            self.sink.end(&qn);
            let m = self.marks.pop().ok_or(Bail)?;
            self.scopes.truncate(m);
        } else {
            self.open.push(qn);
        }
        Ok(())
    }
}

/// 整形式の XML を読み、sink に渡す。読まないものは Err
pub(crate) fn parse(src: &[u8], sink: &mut dyn Sink) -> R<()> {
    let s = normalize(src)?;
    let mut ps = Parser { s: &s, p: 0, sink, scopes: Vec::new(), marks: Vec::new(), open: Vec::new(), tbuf: Vec::new() };
    if ps.starts(b"<?xml") && ps.s.len() > 5 && is_ws(ps.s[5]) { ps.xml_decl()?; }
    ps.misc(true)?;
    if ps.peek() != b'<' { return Err(Bail); }
    ps.element()?;
    ps.misc(false)?;
    if ps.p < ps.s.len() { return Err(Bail); }
    Ok(())
}

// ---- epub_tree: 要素の木を JSON に ----
// 要素 = [名前, 名前空間 (無ければ null), [属性の名前, 名前空間, 値, ...], 子 ...]。子は要素か文字 (つながった文字は 1 つ)。
// 注釈・処理命令は入れない (textContent・children に出ないため)。CDATA は文字に入れる。
struct Json { out: Vec<u8>, first: Vec<bool>, pending: Vec<u8> }
fn jstr(out: &mut Vec<u8>, s: &[u8]) {   // バイト列を JSON の引用符つきの文字列にして足す
    out.push(b'"');
    for &c in s {
        match c {
            b'"' => out.extend_from_slice(b"\\\""),
            b'\\' => out.extend_from_slice(b"\\\\"),
            0..=0x1F => { out.extend_from_slice(b"\\u00"); out.push(b"0123456789abcdef"[(c >> 4) as usize]); out.push(b"0123456789abcdef"[(c & 15) as usize]); }
            _ => out.push(c),
        }
    }
    out.push(b'"');
}
impl Json {
    fn sep(&mut self) { if let Some(f) = self.first.last_mut() { if *f { *f = false; } else { self.out.push(b','); } } }   // JSON の配列の 2 つ目以降なら , を足す
    fn emit_text(&mut self) {   // 溜めた文字があれば JSON の文字列として足す
        if self.pending.is_empty() { return; }
        self.sep();
        let t = std::mem::take(&mut self.pending);
        jstr(&mut self.out, &t);
    }
}
impl Sink for Json {
    fn start(&mut self, qname: &[u8], ns: Option<&[u8]>, attrs: &[(Vec<u8>, Option<Vec<u8>>, Vec<u8>)]) {   // 要素の開始を JSON の配列 [名前, 名前空間, [属性の名前・名前空間・値の繰り返し], 子…] として足す
        self.emit_text();
        self.sep();
        self.out.push(b'[');
        jstr(&mut self.out, qname);
        self.out.push(b',');
        match ns { Some(u) => jstr(&mut self.out, u), None => self.out.extend_from_slice(b"null") }
        self.out.extend_from_slice(b",[");
        for (i, (n, ns, v)) in attrs.iter().enumerate() {
            if i > 0 { self.out.push(b','); }
            jstr(&mut self.out, n);
            self.out.push(b',');
            match ns { Some(u) => jstr(&mut self.out, u), None => self.out.extend_from_slice(b"null") }
            self.out.push(b',');
            jstr(&mut self.out, v);
        }
        self.out.push(b']');
        self.first.push(false);   // 名前・名前空間・属性の後に子が続く
    }
    fn end(&mut self, _q: &[u8]) { self.emit_text(); self.first.pop(); self.out.push(b']'); }   // 要素の終わり (溜めた文字を出して配列を閉じる)
    fn text(&mut self, t: &[u8]) { self.pending.extend_from_slice(t); }   // 文字を溜める
}

// ---- epub_text: 本文で探す用の文字 ----
fn local(q: &[u8]) -> &[u8] { match q.iter().position(|&c| c == b':') { Some(i) => &q[i + 1..], None => q } }   // 名前から接頭辞を除く
struct Text { out: Vec<u8>, depth: usize, in_body: usize, done: bool, skip: usize, found: bool }   // 本文で探す用の文字を集める受け手 (body の中だけ。skip は読み飛ばす要素の深さ)
impl Sink for Text {
    fn start(&mut self, qname: &[u8], _ns: Option<&[u8]>, _a: &[(Vec<u8>, Option<Vec<u8>>, Vec<u8>)]) {   // 要素の開始 (body の中に入る。rt・rp・script・style は読み飛ばす)
        self.depth += 1;
        if self.done { return; }
        let l = local(qname);
        if self.in_body == 0 {
            if l == b"body" { self.in_body = self.depth; self.found = true; }
            return;
        }
        if self.skip == 0 && matches!(l, b"rt" | b"rp" | b"script" | b"style") { self.skip = self.depth; }
    }
    fn end(&mut self, qname: &[u8]) {   // 要素の終わり (段落・改行・div・li の終わりで改行を足し、body を出たら終える)
        if !self.done && self.in_body != 0 {
            if self.skip == self.depth { self.skip = 0; }
            else if self.skip == 0 && self.depth > self.in_body && matches!(local(qname), b"p" | b"br" | b"div" | b"li") { self.out.push(b'\n'); }
            if self.depth == self.in_body { self.done = true; }
        }
        self.depth -= 1;
    }
    fn text(&mut self, t: &[u8]) {   // body の中の文字を出力に足す (読み飛ばし中は除く)
        if !self.done && self.in_body != 0 && self.skip == 0 { self.out.extend_from_slice(t); }
    }
}

/// 文字 (UTF-8) を要素の木の JSON にする。0 = できた (RESULT に JSON)、3 = 読まない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn epub_tree(data: *const u8, len: usize) -> u32 { unsafe {
    let src = crate::bytes(data, len);
    let mut j = Json { out: Vec::with_capacity(len + len / 4 + 16), first: vec![true], pending: Vec::new() };
    match parse(src, &mut j) {
        Ok(()) => { crate::set_result(j.out); 0 }
        Err(_) => { crate::set_result(Vec::new()); 3 }
    }
}}

/// 章の文字 (UTF-8) から本文で探す用の文字を取り出す。0 = できた (RESULT に UTF-8)、2 = body が無い、3 = 読まない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn epub_text(data: *const u8, len: usize) -> u32 { unsafe {
    let src = crate::bytes(data, len);
    let mut t = Text { out: Vec::with_capacity(len / 2 + 16), depth: 0, in_body: 0, done: false, skip: 0, found: false };
    match parse(src, &mut t) {
        Ok(()) => { let f = t.found; crate::set_result(t.out); if f { 0 } else { 2 } }
        Err(_) => { crate::set_result(Vec::new()); 3 }
    }
}}
