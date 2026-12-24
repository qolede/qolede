// 【追加 0.10001】リンクの行き先の整え方。0.9992 までの markdown-it 15.1.0 の normalizeLink・normalizeLinkText・validateLink (qolede の規則) と、
// それが使う mdurl 2.1.0 の parse・format・encode・decode、punycode 2 の toASCII・toUnicode を写したもの (どれも MIT)。
// JS の文字列は UTF-16 なので、数える所 (切り詰め・%XX の読み) は JS と同じ結果になるようにした。

// ---- mdurl.encode (exclude ";/?:@&=+$,-_.!~*'()#"、keepEscaped) ----
fn encode(s: &str) -> String {   // URL に使えない字を %XX にする (既にある %XX は残す)
    const KEEP: &[u8] = b";/?:@&=+$,-_.!~*'()#";
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            out.push_str(&s[i..i + 3]);
            i += 3;
            continue;
        }
        if c < 0x80 {
            if c.is_ascii_alphanumeric() || KEEP.contains(&c) { out.push(c as char); } else { push_hex(&mut out, c); }
            i += 1;
        } else {
            // UTF-8 のバイトをそのまま %XX にする (encodeURIComponent と同じ。孤立したサロゲートは JS から UTF-8 にした時点で U+FFFD)
            let n = utf8_len(c);
            for k in 0..n { push_hex(&mut out, b[i + k]); }
            i += n;
        }
    }
    out
}
fn utf8_len(c: u8) -> usize { if c >= 0xF0 { 4 } else if c >= 0xE0 { 3 } else { 2 } }   // 先頭のバイトから、UTF-8 の字のバイト数を求める
fn push_hex(out: &mut String, c: u8) {   // 1 バイトを %XX で足す
    const H: &[u8; 16] = b"0123456789ABCDEF";
    out.push('%');
    out.push(H[(c >> 4) as usize] as char);
    out.push(H[(c & 15) as usize] as char);
}

// ---- mdurl.decode (exclude ";/?:@&=+$,#%") ----
fn decode(s: &str) -> String {   // %XX を文字に戻す (区切りの字の %XX は残す)
    const EXCL: &[u8] = b";/?:@&=+$,#%";
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let hex = |k: usize| -> Option<u8> {
        if k + 2 < b.len() + 0 && b[k] == b'%' && b[k + 1].is_ascii_hexdigit() && b[k + 2].is_ascii_hexdigit() {
            Some(u8::from_str_radix(&s[k + 1..k + 3], 16).unwrap())
        } else { None }
    };
    while i < b.len() {
        if hex(i).is_none() {
            let n = if b[i] < 0x80 { 1 } else { utf8_len(b[i]) };
            out.push_str(&s[i..i + n]);
            i += n;
            continue;
        }
        // (%XX)+ の並び 1 つを読む
        let mut seq = Vec::new();
        let mut k = i;
        while let Some(v) = hex(k) { seq.push(v); k += 3; }
        let mut j = 0;
        while j < seq.len() {
            let b1 = seq[j] as u32;
            if b1 < 0x80 {
                if EXCL.contains(&(b1 as u8)) { push_hex(&mut out, b1 as u8); } else { out.push(b1 as u8 as char); }
                j += 1;
                continue;
            }
            if b1 & 0xE0 == 0xC0 && j + 1 < seq.len() {
                let b2 = seq[j + 1] as u32;
                if b2 & 0xC0 == 0x80 {
                    let ch = ((b1 << 6) & 0x7C0) | (b2 & 0x3F);
                    if ch < 0x80 { out.push_str("\u{fffd}\u{fffd}"); } else { out.push(char::from_u32(ch).unwrap()); }
                    j += 2;
                    continue;
                }
            }
            if b1 & 0xF0 == 0xE0 && j + 2 < seq.len() {
                let (b2, b3) = (seq[j + 1] as u32, seq[j + 2] as u32);
                if b2 & 0xC0 == 0x80 && b3 & 0xC0 == 0x80 {
                    let ch = ((b1 << 12) & 0xF000) | ((b2 << 6) & 0xFC0) | (b3 & 0x3F);
                    if ch < 0x800 || (0xD800..=0xDFFF).contains(&ch) { out.push_str("\u{fffd}\u{fffd}\u{fffd}"); } else { out.push(char::from_u32(ch).unwrap()); }
                    j += 3;
                    continue;
                }
            }
            if b1 & 0xF8 == 0xF0 && j + 3 < seq.len() {
                let (b2, b3, b4) = (seq[j + 1] as u32, seq[j + 2] as u32, seq[j + 3] as u32);
                if b2 & 0xC0 == 0x80 && b3 & 0xC0 == 0x80 && b4 & 0xC0 == 0x80 {
                    let ch = ((b1 << 18) & 0x1C0000) | ((b2 << 12) & 0x3F000) | ((b3 << 6) & 0xFC0) | (b4 & 0x3F);
                    if !(0x10000..=0x10FFFF).contains(&ch) { out.push_str("\u{fffd}\u{fffd}\u{fffd}\u{fffd}"); } else { out.push(char::from_u32(ch).unwrap()); }
                    j += 4;
                    continue;
                }
            }
            out.push('\u{fffd}');
            j += 1;
        }
        i = k;
    }
    out
}

// ---- mdurl.parse (slashesDenoteHost = true) と format ----
#[derive(Default)]
struct Url { protocol: Option<String>, slashes: bool, auth: Option<String>, port: Option<String>, hostname: Option<String>, hash: Option<String>, search: Option<String>, pathname: Option<String> }   // URL を部分に分けたもの (無い部分は None)

fn js_trim(s: &str) -> &str {   // JS の trim と同じく前後の空白を除く
    // String.prototype.trim (空白と改行。Unicode の空白も)
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
const SLASHED: [&str; 5] = ["http:", "https:", "ftp:", "gopher:", "file:"];

fn parse(url: &str) -> Url {   // URL を部分に分ける (mdurl の parse と同じ)
    let mut u = Url::default();
    let mut rest: String = js_trim(url).to_string();
    // protocolPattern /^([a-z0-9.+-]+:)/i
    let pl = rest.bytes().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'+' | b'-')).count();
    let mut lower_proto = String::new();
    let mut proto: Option<String> = None;
    if pl > 0 && rest.as_bytes().get(pl) == Some(&b':') {
        let p = rest[..=pl].to_string();
        lower_proto = p.to_ascii_lowercase();
        rest = rest[pl + 1..].to_string();
        proto = Some(p);
    }
    u.protocol = proto.clone();
    let hostless = proto.as_deref() == Some("javascript:");   // hostlessProtocol は小文字の "javascript:" だけ
    // slashesDenoteHost は真なので、いつも // を見る
    let slashes = rest.starts_with("//");
    if slashes && !(proto.is_some() && hostless) {
        rest = rest[2..].to_string();
        u.slashes = true;
    }
    let slashed_proto = proto.as_deref().map(|p| SLASHED.contains(&p)).unwrap_or(false);
    if !hostless && (slashes || (proto.is_some() && !slashed_proto)) {
        let mut host_end: Option<usize> = None;
        for c in ['/', '?', '#'] { if let Some(h) = rest.find(c) { if host_end.map_or(true, |e| h < e) { host_end = Some(h); } } }
        let at = match host_end { None => rest.rfind('@'), Some(e) => rest[..(e + 1).min(rest.len())].rfind('@') };
        if let Some(a) = at {
            u.auth = Some(rest[..a].to_string());
            rest = rest[a + 1..].to_string();
        }
        const NON_HOST: [char; 19] = ['%', '/', '?', ';', '#', '\'', '{', '}', '|', '\\', '^', '`', '<', '>', '"', ' ', '\r', '\n', '\t'];
        let mut he = rest.len();
        for c in NON_HOST { if let Some(h) = rest.find(c) { if h < he { he = h; } } }
        if he > 0 && rest.as_bytes()[he - 1] == b':' { he -= 1; }
        let host = rest[..he].to_string();
        rest = rest[he..].to_string();
        // parseHost
        let mut h: &str = &host;
        let pd = h.bytes().rev().take_while(|c| c.is_ascii_digit()).count();
        if h.len() > pd && h.as_bytes()[h.len() - pd - 1] == b':' {
            if pd > 0 { u.port = Some(h[h.len() - pd..].to_string()); }
            h = &h[..h.len() - pd - 1];
        }
        let mut hostname = h.to_string();
        let ipv6 = hostname.starts_with('[') && hostname.ends_with(']') && !hostname.is_empty();
        if !ipv6 {
            let parts: Vec<&str> = hostname.split('.').collect();
            let ok = |p: &str| p.encode_utf16().count() <= 63 && p.chars().all(|c| (c as u32) > 127 || c.is_ascii_alphanumeric() || c == '+' || c == '_' || c == '-');
            for i in 0..parts.len() {
                let part = parts[i];
                if part.is_empty() || ok(part) { continue; }
                // hostnamePartPattern に合わない (127 より大きい字は x として見る): そこで切り、残りは道筋に回す
                let mut valid: Vec<String> = parts[..i].iter().map(|s| s.to_string()).collect();
                let mut not_host: Vec<String> = parts[i + 1..].iter().map(|s| s.to_string()).collect();
                // hostnamePartStart /^([+a-z0-9A-Z_-]{0,63})(.*)$/ ('.' は改行に合わないので、改行を含むと合わない)
                if !part.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
                    let n = part.bytes().take(63).take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'_' | b'-')).count();
                    valid.push(part[..n].to_string());
                    not_host.insert(0, part[n..].to_string());
                }
                if !not_host.is_empty() { rest = not_host.join(".") + &rest; }
                hostname = valid.join(".");
                break;
            }
        }
        if hostname.encode_utf16().count() > 255 { hostname = String::new(); }
        if ipv6 { hostname = hostname[1..hostname.len() - 1].to_string(); }
        u.hostname = Some(hostname);
    }
    if let Some(hp) = rest.find('#') {
        u.hash = Some(rest[hp..].to_string());
        rest.truncate(hp);
    }
    if let Some(q) = rest.find('?') {
        u.search = Some(rest[q..].to_string());
        rest.truncate(q);
    }
    if !rest.is_empty() { u.pathname = Some(rest); }
    if SLASHED.contains(&lower_proto.as_str()) && u.hostname.as_deref().map_or(false, |h| !h.is_empty()) && u.pathname.is_none() {
        u.pathname = Some(String::new());
    }
    u
}

fn format(u: &Url) -> String {   // 部分をつないで URL に戻す
    let mut r = String::new();
    if let Some(p) = &u.protocol { r.push_str(p); }
    if u.slashes { r.push_str("//"); }
    if let Some(a) = &u.auth { if !a.is_empty() { r.push_str(a); r.push('@'); } }
    if let Some(h) = &u.hostname {
        if h.contains(':') { r.push('['); r.push_str(h); r.push(']'); } else { r.push_str(h); }
    }
    if let Some(p) = &u.port { if !p.is_empty() { r.push(':'); r.push_str(p); } }
    for x in [&u.pathname, &u.search, &u.hash] { if let Some(v) = x { r.push_str(v); } }
    r
}

fn recode(u: &Url) -> bool {   // ホスト名を Punycode と行き来させる URL か
    u.hostname.as_deref().map_or(false, |h| !h.is_empty())
        && match u.protocol.as_deref() { None => true, Some(p) => matches!(p, "http:" | "https:" | "mailto:") }
}

/// markdown-it の normalizeLink (15.1.0 は部分ごとに %XX にしてから組み立てる。scheme とポートはそのまま)
pub fn normalize_link(url: &str) -> String {
    let mut u = parse(url);
    if recode(&u) {
        if let Some(h) = u.hostname.take() { u.hostname = Some(to_ascii(&h)); }
    }
    for x in [&mut u.auth, &mut u.hostname, &mut u.pathname, &mut u.search, &mut u.hash] {
        if let Some(v) = x.as_mut() { if !v.is_empty() { *v = encode(v); } }
    }
    format(&u)
}

/// markdown-it の normalizeLinkText
pub fn normalize_link_text(url: &str) -> String {
    let mut u = parse(url);
    if recode(&u) {
        if let Some(h) = u.hostname.take() { u.hostname = Some(to_unicode(&h).unwrap_or(h)); }
    }
    decode(&format(&u))
}

/// qolede の validateLink (http・https・mailto・data:image/・成果品の中の相対リンク)
pub fn validate_link(url: &str) -> bool {
    let t = js_trim(url);
    ok_url(t) || starts_ci(t, "data:image/") || rel(t)
}
fn starts_ci(s: &str, p: &str) -> bool { s.len() >= p.len() && s.as_bytes()[..p.len()].eq_ignore_ascii_case(p.as_bytes()) }   // 大小の字を問わず p で始まるか
/// MdRender.OK_URL /^(https?:|mailto:)/i
pub fn ok_url(s: &str) -> bool { starts_ci(s, "http:") || starts_ci(s, "https:") || starts_ci(s, "mailto:") }
/// MdRender.REL /^(?![a-z][a-z0-9+.-]*:)(?!\/\/)(?!#)[^\s<>"']+$/i
pub fn rel(s: &str) -> bool {
    if s.is_empty() || s.starts_with("//") || s.starts_with('#') { return false; }
    let b = s.as_bytes();
    if b[0].is_ascii_alphabetic() {
        let n = 1 + b[1..].iter().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'.' | b'-')).count();
        if b.get(n) == Some(&b':') { return false; }
    }
    !s.chars().any(|c| js_space(c) || matches!(c, '<' | '>' | '"' | '\''))
}
/// JS の正規表現の \s
pub fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

// ---- punycode 2 (toASCII・toUnicode) ----
const BASE: u32 = 36; const TMIN: u32 = 1; const TMAX: u32 = 26; const SKEW: u32 = 38; const DAMP: u32 = 700; const IBIAS: u32 = 72; const IN: u32 = 128;
fn adapt(mut delta: u32, num: u32, first: bool) -> u32 {   // Punycode の偏りの調整 (RFC 3492)
    delta = if first { delta / DAMP } else { delta >> 1 };
    delta += delta / num;
    let mut k = 0;
    while delta > ((BASE - TMIN) * TMAX) >> 1 { delta /= BASE - TMIN; k += BASE; }
    k + (BASE - TMIN + 1) * delta / (delta + SKEW)
}
fn digit(d: u32) -> char { (if d < 26 { b'a' + d as u8 } else { b'0' + (d - 26) as u8 }) as char }   // Punycode の数字の字
fn pencode(input: &[u32]) -> Option<String> {   // Punycode にする
    let mut out = String::new();
    for &c in input { if c < 0x80 { out.push(char::from_u32(c)?); } }
    let basic = out.chars().count() as u32;
    let mut h = basic;
    if basic > 0 { out.push('-'); }
    let (mut n, mut delta, mut bias) = (IN, 0u32, IBIAS);
    let len = input.len() as u32;
    while h < len {
        let m = *input.iter().filter(|&&c| c >= n).min()?;
        delta = delta.checked_add((m - n).checked_mul(h + 1)?)?;
        n = m;
        for &c in input {
            if c < n { delta = delta.checked_add(1)?; }
            if c == n {
                let mut q = delta;
                let mut k = BASE;
                loop {
                    let t = if k <= bias { TMIN } else if k >= bias + TMAX { TMAX } else { k - bias };
                    if q < t { break; }
                    out.push(digit(t + (q - t) % (BASE - t)));
                    q = (q - t) / (BASE - t);
                    k += BASE;
                }
                out.push(digit(q));
                bias = adapt(delta, h + 1, h == basic);
                delta = 0;
                h += 1;
            }
        }
        delta += 1;
        n += 1;
    }
    Some(out)
}
fn pdecode(input: &str) -> Option<String> {   // Punycode を戻す
    let cp: Vec<u32> = input.chars().map(|c| c as u32).collect();
    let basic = cp.iter().rposition(|&c| c == '-' as u32).unwrap_or(0);
    let mut out: Vec<u32> = Vec::new();
    for &c in &cp[..basic] { if c >= 0x80 { return None; } out.push(c); }
    let (mut i, mut n, mut bias) = (0u32, IN, IBIAS);
    let mut idx = if basic > 0 { basic + 1 } else { 0 };
    while idx < cp.len() {
        let old = i;
        let mut w = 1u32;
        let mut k = BASE;
        loop {
            if idx >= cp.len() { return None; }
            let c = cp[idx]; idx += 1;
            let d = if (0x30..0x3A).contains(&c) { 26 + (c - 0x30) } else if (0x41..0x5B).contains(&c) { c - 0x41 } else if (0x61..0x7B).contains(&c) { c - 0x61 } else { BASE };
            if d >= BASE { return None; }
            i = i.checked_add(d.checked_mul(w)?)?;
            let t = if k <= bias { TMIN } else if k >= bias + TMAX { TMAX } else { k - bias };
            if d < t { break; }
            w = w.checked_mul(BASE - t)?;
            k += BASE;
        }
        let o = out.len() as u32 + 1;
        bias = adapt(i - old, o, old == 0);
        n = n.checked_add(i / o)?;
        i %= o;
        out.insert(i as usize, n);
        i += 1;
    }
    // JS は String.fromCodePoint で組み立てるので、範囲の外は投げる
    out.iter().map(|&c| char::from_u32(c)).collect::<Option<String>>()
}
fn map_domain(d: &str, f: &dyn Fn(&str) -> Option<String>) -> Option<String> {   // ドメインの部分ごとに f を当てる (@ の前はそのまま)
    let (pre, dom) = match d.find('@') { Some(a) => (&d[..=a], &d[a + 1..]), None => ("", d) };
    let dom: String = dom.chars().map(|c| if matches!(c, '\u{3002}' | '\u{ff0e}' | '\u{ff61}') { '.' } else { c }).collect();
    let mut parts = Vec::new();
    for l in dom.split('.') { parts.push(f(l)?); }
    Some(pre.to_string() + &parts.join("."))
}
fn to_ascii(h: &str) -> String {   // 日本語などのドメインを xn-- の形に
    map_domain(h, &|l: &str| if l.chars().any(|c| (c as u32) >= 0x80) {
        let cps: Vec<u32> = l.encode_utf16().collect::<Vec<u16>>().iter().map(|&u| u as u32).collect();
        // ucs2decode: サロゲートの対は 1 つの数にする
        let mut v = Vec::new();
        let mut i = 0;
        while i < cps.len() {
            let c = cps[i];
            if (0xD800..0xDC00).contains(&c) && i + 1 < cps.len() && (0xDC00..0xE000).contains(&cps[i + 1]) { v.push(((c & 0x3FF) << 10) + (cps[i + 1] & 0x3FF) + 0x10000); i += 2; } else { v.push(c); i += 1; }
        }
        pencode(&v).map(|s| "xn--".to_string() + &s)
    } else { Some(l.to_string()) }).unwrap_or_else(|| h.to_string())
}
fn to_unicode(h: &str) -> Option<String> {   // xn-- のドメインを元の字に
    map_domain(h, &|l: &str| if l.starts_with("xn--") { pdecode(&l[4..].to_ascii_lowercase()) } else { Some(l.to_string()) })
}
