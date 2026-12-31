// 【追加 0.12371】DVI の表示に使う字体。
//   ・同梱の AMS の Type 1 字体 62 書体 (tools/tex-fonts.mjs がまとめた部品)。読むのは字の番号と名前の表 (Encoding)・字の幅 (hsbw)・FontBBox だけ
//   ・字体の名前 (cmr10・ecrm1000・rm-lmr10・ptmr8t など) から、使う書体と字の並びを決める
//   ・日本語の字体 (min10・jis・upjisr-h など) の字の幅と、約物の寄せの量
use crate::base14::BASE14;
use std::collections::HashMap;

// ───── 同梱の Type 1 字体 ─────
pub struct Face {
    pub name: String,
    pub clear: Vec<u8>,
    pub bin: Vec<u8>,                       // 暗号を掛け直した部分 (元の pfb と同じバイト)
    pub ps_name: String,
    pub bbox: String,
    pub enc: Vec<Option<String>>,           // 字の番号 → 字の名前
    pub code: HashMap<String, u8>,
    pub width: Vec<f64>,                    // 字の番号 → 幅 (1/1000)
}

fn crypt(b: &mut [u8], mut r: u16, encode: bool) {   // Type 1 の暗号 (eexec・charstring) を解く・掛ける
    for x in b.iter_mut() {
        let c = *x;
        *x = c ^ (r >> 8) as u8;
        r = (if encode { *x } else { c } as u16).wrapping_add(r).wrapping_mul(52845).wrapping_add(22719);
    }
}

// 字の描き方 (charstring) の始めにある幅 (hsbw・sbw)
fn string_width(cs: &[u8]) -> Option<f64> {
    let (mut st, mut i): (Vec<f64>, usize) = (Vec::new(), 4);
    while i < cs.len() {
        let b = cs[i] as i32;
        i += 1;
        match b {
            32..=246 => st.push((b - 139) as f64),
            247..=250 => { st.push(((b - 247) * 256 + *cs.get(i)? as i32 + 108) as f64); i += 1; }
            251..=254 => { st.push((-(b - 251) * 256 - *cs.get(i)? as i32 - 108) as f64); i += 1; }
            255 => { st.push(i32::from_be_bytes(cs.get(i..i + 4)?.try_into().ok()?) as f64); i += 4; }
            13 => return st.get(1).copied(),
            12 => {
                let c = *cs.get(i)?;
                i += 1;
                match c {
                    12 => { let (d, n) = (st.pop()?, st.pop()?); st.push(n / d); }
                    7 => return st.get(2).copied(),
                    _ => return None,
                }
            }
            _ => return None,
        }
    }
    None
}

impl Face {
    fn new(name: &str, clear: &[u8], plain: &[u8]) -> Option<Face> {   // Type 1 の字体の平文の頭と解いた中身から、字の名前・番号・幅を読む
        let text = String::from_utf8_lossy(clear);
        let mut enc: Vec<Option<String>> = vec![None; 256];
        let mut code = HashMap::new();
        for l in text.lines() {
            let mut w = l.split_whitespace();
            if w.next() != Some("dup") { continue; }
            let (Some(n), Some(g)) = (w.next().and_then(|n| n.parse::<usize>().ok()), w.next().and_then(|g| g.strip_prefix('/'))) else { continue };
            if n < 256 && w.next() == Some("put") { enc[n] = Some(g.to_string()); code.entry(g.to_string()).or_insert(n as u8); }
        }
        let after = |k: &str| text.find(k).map(|i| &text[i + k.len()..]);
        let ps_name = after("/FontName /")?.split_whitespace().next()?.to_string();
        let bbox = after("/FontBBox")?;
        let bbox = bbox[bbox.find(['{', '['])? + 1..bbox.find(['}', ']'])?].trim().to_string();
        // charstring を 1 つずつ。長さは「 数 RD 」か「 数 -| 」
        let mut bin = plain.to_vec();
        let mut widths: HashMap<String, f64> = HashMap::new();
        let mut i = 0;
        while i + 4 <= bin.len() {
            let m = &bin[i..i + 4];
            if m != b" RD " && m != b" -| " { i += 1; continue; }
            let mut s = i;
            while s > 0 && bin[s - 1].is_ascii_digit() { s -= 1; }
            let Some(n) = std::str::from_utf8(&bin[s..i]).ok().and_then(|t| t.parse::<usize>().ok()) else { i += 1; continue };
            let at = i + 4;
            let end = at.checked_add(n).filter(|&e| e <= bin.len())?;
            // 字の名前は、長さの前の「/名前 」(手続き (Subrs) は「dup 番号 」)
            let mut k = s;
            while k > 0 && bin[k - 1] == b' ' { k -= 1; }
            let e = k;
            while k > 0 && !b" /\n\r".contains(&bin[k - 1]) { k -= 1; }
            if k > 0 && bin[k - 1] == b'/' && let Some(w) = string_width(&bin[at..end]) {
                widths.insert(String::from_utf8_lossy(&bin[k..e]).into_owned(), w);
            }
            crypt(&mut bin[at..end], 4330, true);
            i = end;
        }
        crypt(&mut bin, 55665, true);
        let width = enc.iter().map(|g| g.as_ref().and_then(|g| widths.get(g)).copied().unwrap_or(0.0)).collect();
        Some(Face { name: name.to_string(), clear: clear.to_vec(), bin, ps_name, bbox, enc, code, width })
    }
}

// 字体の部品 (QDTF)。使う書体だけ読む
pub struct Pack { data: Vec<u8>, dir: Vec<(String, usize, usize, usize)> }
impl Pack {
    pub fn new(data: Vec<u8>) -> Option<Pack> {   // 束の目次を読む (形が違えば None)
        if data.get(..4)? != b"QDTF" { return None; }
        let n = u16::from_le_bytes(data.get(4..6)?.try_into().ok()?);
        let (mut p, mut dir) = (6, Vec::new());
        for _ in 0..n {
            let l = *data.get(p)? as usize;
            let name = String::from_utf8_lossy(data.get(p + 1..p + 1 + l)?).into_owned();
            p += 1 + l;
            let u = |at: usize| Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize);
            let (a, b) = (u(p)?, u(p + 4)?);
            p += 8;
            data.get(p..p.checked_add(a)?.checked_add(b)?)?;
            dir.push((name, p, a, b));
            p += a + b;
        }
        Some(Pack { data, dir })
    }
    pub fn face(&self, name: &str) -> Option<Face> {   // 名前の書体を同梱の束から取り出す
        let (n, p, a, b) = self.dir.iter().find(|d| d.0 == name)?;
        Face::new(n, &self.data[*p..p + a], &self.data[p + a..p + a + b])
    }
}

// ───── 欧文の字体の名前 → 書体 ─────
// 同梱の書体の、系列ごとの大きさ
const SIZES: [(&str, &[u16]); 20] = [
    ("cmr", &[5, 6, 7, 8, 9, 10, 12, 17]), ("cmmi", &[5, 6, 7, 8, 9, 10, 12]), ("cmsy", &[5, 6, 7, 8, 9, 10]), ("cmex", &[10]),
    ("cmbx", &[5, 6, 7, 8, 9, 10, 12]), ("cmti", &[7, 8, 9, 10, 12]), ("cmtt", &[8, 9, 10, 12]), ("cmsl", &[8, 9, 10, 12]),
    ("cmss", &[8, 9, 10, 12, 17]), ("cmssbx", &[10]), ("cmcsc", &[10]), ("cmbsy", &[10]), ("cmmib", &[10]), ("msam", &[7, 10]), ("msbm", &[7, 10]),
    ("lasy", &[10]), ("eufm", &[10]), ("cmbxti", &[10]), ("line", &[10]), ("linew", &[10]),
];
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Enc { Own, Ot1, T1, Ts1 }   // 字の並び: 書体のまま・OT1・T1 (EC)・TS1 (記号)
#[derive(Clone, PartialEq, Debug)]
pub struct Latin {
    pub face: Option<(String, u16)>,    // 同梱の書体の系列と大きさ (1/100 pt)
    pub base: Option<usize>,            // 標準の書体 (BASE_FONTS の番号)
    pub enc: Enc,
    pub slant: bool,
    pub exact: bool,                    // 名前のとおりの書体 (代わりではない)
}
pub const BASE_FONTS: [&str; 12] = ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic", "Helvetica", "Helvetica-Bold",
    "Helvetica-Oblique", "Helvetica-BoldOblique", "Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"];

fn split_size(n: &str) -> (&str, Option<u16>) {   // 末尾の数を大きさ (1/100 pt) に
    let at = n.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let d = &n[at..];
    let v = d.parse::<u16>().ok();
    (&n[..at], if d.len() >= 3 { v } else { v.map(|v| v * 100) })
}
// 近い大きさの書体の名前
pub fn face_name(family: &str, size: u16) -> String {
    match family { "lcircle" => return "lcircle1".into(), "lcirclew" => return "lcirclew".into(), _ => {} }
    let s = SIZES.iter().find(|s| s.0 == family).map(|s| s.1).unwrap_or(&[10]);
    let best = s.iter().min_by_key(|&&v| (v * 100).abs_diff(size)).copied().unwrap_or(10);
    format!("{family}{best}")
}
// 前後の大きさの書体 (EC 字体の中間の大きさの幅を比で求めるため)
pub fn face_pair(family: &str, size: u16) -> Option<(String, String, f64)> {
    let s = SIZES.iter().find(|s| s.0 == family)?.1;
    let hi = *s.iter().find(|&&v| v * 100 > size)?;
    let lo = *s.iter().rev().find(|&&v| v * 100 < size)?;
    if s.contains(&(size / 100)) && size.is_multiple_of(100) { return None; }
    let t = if size == 1095 { 0.27 } else { (size - lo * 100) as f64 / ((hi - lo) * 100) as f64 };
    Some((format!("{family}{lo}"), format!("{family}{hi}"), t))
}

pub fn latin(name: &str) -> Latin {   // 欧文の字体の名前から、使う同梱の書体 (無ければ標準の書体) と符号の並びを決める
    let n = name.to_ascii_lowercase();
    let own = |f: &str, z: Option<u16>, enc, slant, exact| Latin { face: Some((f.to_string(), z.unwrap_or(1000))), base: None, enc, slant, exact };
    if n.starts_with("lcircle") { return own(if n.starts_with("lcirclew") { "lcirclew" } else { "lcircle" }, None, Enc::Own, false, true); }
    let (stem, z) = split_size(&n);
    if SIZES.iter().any(|s| s.0 == stem) { return own(stem, z, Enc::Own, false, true); }
    // Computer Modern の仲間で同梱していないもの
    let near: &[(&str, &str, bool)] = &[("cmb", "cmbx", false), ("cmbxsl", "cmbx", true), ("cmssi", "cmss", true), ("cmssq", "cmss", false), ("cmssqi", "cmss", true),
        ("cmssdc", "cmssbx", false), ("cmsltt", "cmtt", true), ("cmitt", "cmtt", true), ("cmtex", "cmtt", false), ("cmtcsc", "cmtt", false), ("cmvtt", "cmtt", false),
        ("cmu", "cmti", false), ("cmff", "cmr", false), ("cmfi", "cmti", false), ("cmfib", "cmr", false), ("cmdunh", "cmr", false), ("cmbcsc", "cmcsc", false),
        ("eufb", "eufm", false), ("euex", "cmex", false), ("lasyb", "lasy", false), ("eusm", "cmsy", false), ("eusb", "cmbsy", false), ("rsfs", "cmsy", false),
        ("eurm", "cmmi", false), ("eurb", "cmmib", false)];
    if let Some(m) = near.iter().find(|m| m.0 == stem) { return own(m.1, z, Enc::Own, m.2, false); }
    // EC (T1)・TC (TS1) 字体
    let ec: &[(&str, &str, bool)] = &[("rm", "cmr", false), ("bx", "cmbx", false), ("bl", "cmbx", true), ("rb", "cmbx", false), ("bi", "cmbxti", false), ("ti", "cmti", false),
        ("sl", "cmsl", false), ("tt", "cmtt", false), ("st", "cmtt", true), ("it", "cmtt", true), ("tc", "cmtt", false), ("ss", "cmss", false), ("si", "cmss", true),
        ("sx", "cmssbx", false), ("so", "cmssbx", true), ("cc", "cmcsc", false), ("sc", "cmcsc", true), ("xc", "cmcsc", false), ("oc", "cmcsc", true), ("ui", "cmti", false),
        ("ci", "cmti", false), ("dh", "cmr", false), ("vt", "cmtt", false), ("vi", "cmtt", true), ("lt", "cmss", false), ("li", "cmss", true)];
    if n.len() == 8 && z.is_some() && (n.starts_with("ec") || n.starts_with("tc") || n.starts_with("sf")) && let Some(m) = ec.iter().find(|m| n.get(2..4) == Some(m.0)) {
        return own(m.1, z, if n.starts_with("tc") { Enc::Ts1 } else { Enc::T1 }, m.2, true);
    }
    // Latin Modern
    let lm: &[(&str, &str, bool)] = &[("lmr", "cmr", false), ("lmbx", "cmbx", false), ("lmb", "cmbx", false), ("lmbo", "cmbx", true), ("lmri", "cmti", false), ("lmro", "cmsl", false),
        ("lmu", "cmti", false), ("lmbxi", "cmbxti", false), ("lmbxo", "cmbx", true), ("lmtt", "cmtt", false), ("lmtti", "cmtt", true), ("lmtto", "cmtt", true), ("lmtk", "cmtt", false),
        ("lmtl", "cmtt", false), ("lmtlc", "cmtt", false), ("lmtcsc", "cmtt", false), ("lmcsc", "cmcsc", false), ("lmcsco", "cmcsc", true), ("lmss", "cmss", false), ("lmsso", "cmss", true),
        ("lmssbx", "cmssbx", false), ("lmssbo", "cmssbx", true), ("lmssdc", "cmssbx", false), ("lmssdo", "cmssbx", true), ("lmssq", "cmss", false), ("lmssqo", "cmss", true),
        ("lmvtt", "cmtt", false), ("lmvtl", "cmtt", false), ("lmdunh", "cmr", false), ("lmmi", "cmmi", false), ("lmmib", "cmmib", false), ("lmsy", "cmsy", false), ("lmbsy", "cmbsy", false), ("lmex", "cmex", false)];
    let (pre, rest) = n.rsplit_once('-').unwrap_or(("", &n));
    let (lstem, lz) = split_size(rest);
    if let Some(m) = lm.iter().find(|m| m.0 == lstem) {
        let enc = match pre { "ec" | "cs" | "qx" | "texnansi" | "t5" | "l7x" => Enc::T1, "ts1" => Enc::Ts1, _ => Enc::Own };
        return own(m.1, lz, enc, m.2, true);
    }
    // mathptmx の数式
    if let Some(r) = n.strip_prefix("zptmcm7") {
        return match r.chars().next() {
            Some('m') => own("cmmi", None, Enc::Own, false, false),
            Some('y') => own("cmsy", None, Enc::Own, false, false),
            Some('v') => own("cmex", None, Enc::Own, false, false),
            _ => Latin { face: Some(("cmr".into(), 1000)), base: Some(0), enc: Enc::Ot1, slant: false, exact: true },
        };
    }
    // 標準の書体 (Fontname の名付け: 供給元 1 字 + 書体 2 字 + 太さ・傾き + 並び)
    let b = n.as_bytes();
    let tail = ["7t", "8t", "8c", "8r", "8a", "8y", "8n"].iter().find_map(|t| n.find(t).filter(|&i| i >= 4).map(|i| (*t, i)));
    if let Some((t, at)) = tail && b.is_ascii() {
        let style = &n[3..at];
        let bold = style.contains(['b', 'd', 'h', 'x', 's', 'c']) as usize;
        let ital = style.contains(['i', 'o']) as usize;
        let (fam, exact) = match &n[1..3] { "tm" => (0, true), "hv" => (4, true), "cr" => (8, true), "ag" | "un" | "op" | "fr" => (4, false), _ => (0, false) };
        let cm = ["cmr", "cmr", "cmti", "cmbxti", "cmss", "cmssbx", "cmss", "cmssbx", "cmtt", "cmtt", "cmtt", "cmtt"][fam + bold + 2 * ital];
        let enc = match t { "7t" => Enc::Ot1, "8c" => Enc::Ts1, _ => Enc::T1 };
        return Latin { face: Some((cm.into(), 1000)), base: Some(fam + bold + 2 * ital), enc, slant: false, exact };
    }
    own("cmr", z, Enc::Own, false, false)
}

// T1 (EC) の並び。CM の字の名前で書く
const T1_LOW: [&str; 32] = ["grave", "acute", "circumflex", "tilde", "dieresis", "hungarumlaut", "ring", "caron", "breve", "macron", "dotaccent", "cedilla", "ogonek",
    "quotesinglbase", "guilsinglleft", "guilsinglright", "quotedblleft", "quotedblright", "quotedblbase", "guillemotleft", "guillemotright", "endash", "emdash", "",
    "perthousandzero", "dotlessi", "dotlessj", "ff", "fi", "fl", "ffi", "ffl"];
const T1_HIGH: [&str; 128] = ["Abreve", "Aogonek", "Cacute", "Ccaron", "Dcaron", "Ecaron", "Eogonek", "Gbreve", "Lacute", "Lcaron", "Lslash", "Nacute", "Ncaron", "Eng", "Ohungarumlaut", "Racute",
    "Rcaron", "Sacute", "Scaron", "Scedilla", "Tcaron", "Tcommaaccent", "Uhungarumlaut", "Uring", "Ydieresis", "Zacute", "Zcaron", "Zdotaccent", "IJ", "Idotaccent", "dcroat", "section",
    "abreve", "aogonek", "cacute", "ccaron", "dcaron", "ecaron", "eogonek", "gbreve", "lacute", "lcaron", "lslash", "nacute", "ncaron", "eng", "ohungarumlaut", "racute",
    "rcaron", "sacute", "scaron", "scedilla", "tcaron", "tcommaaccent", "uhungarumlaut", "uring", "ydieresis", "zacute", "zcaron", "zdotaccent", "ij", "exclamdown", "questiondown", "sterling",
    "Agrave", "Aacute", "Acircumflex", "Atilde", "Adieresis", "Aring", "AE", "Ccedilla", "Egrave", "Eacute", "Ecircumflex", "Edieresis", "Igrave", "Iacute", "Icircumflex", "Idieresis",
    "Eth", "Ntilde", "Ograve", "Oacute", "Ocircumflex", "Otilde", "Odieresis", "OE", "Oslash", "Ugrave", "Uacute", "Ucircumflex", "Udieresis", "Yacute", "Thorn", "SS",
    "agrave", "aacute", "acircumflex", "atilde", "adieresis", "aring", "ae", "ccedilla", "egrave", "eacute", "ecircumflex", "edieresis", "igrave", "iacute", "icircumflex", "idieresis",
    "eth", "ntilde", "ograve", "oacute", "ocircumflex", "otilde", "odieresis", "oe", "oslash", "ugrave", "uacute", "ucircumflex", "udieresis", "yacute", "thorn", "germandbls"];
const ASCII: [&str; 95] = ["visiblespace", "exclam", "quotedbl", "numbersign", "dollar", "percent", "ampersand", "quoteright", "parenleft", "parenright", "asterisk", "plus", "comma", "hyphen", "period",
    "slash", "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "colon", "semicolon", "less", "equal", "greater", "question", "at",
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
    "bracketleft", "backslash", "bracketright", "asciicircum", "underscore", "quoteleft",
    "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z", "braceleft", "bar", "braceright", "asciitilde"];
pub fn t1_name(c: u8) -> &'static str {   // T1 の符号の番号の字の名前
    match c { 0..=31 => T1_LOW[c as usize], 127 => "hyphen", 128.. => T1_HIGH[c as usize - 128], _ => ASCII[c as usize - 32] }
}
pub fn ts1_name(c: u8) -> &'static str {   // TS1 の符号の番号の字の名前 (扱わない番号は空)
    match c {
        0..=12 => T1_LOW[c as usize], 36 => "dollar", 39 => "quotesingle", 42 => "asterisk", 44 => "comma", 45 => "hyphen", 46 => "period", 47 => "fraction", 48..=57 => ASCII[c as usize - 32],
        61 => "minus", 77 => "mho", 79 => "circlecopyrt", 91 => "bracketleft", 93 => "bracketright", 132 => "dagger", 133 => "daggerdbl", 134 => "bardbl", 135 => "perthousand", 136 => "bullet",
        24 => "arrowleft", 25 => "arrowright", 94 => "arrowup", 95 => "arrowdown", 126 => "similar", 60 => "angbracketleft", 62 => "angbracketright",
        140 => "florin", 151 => "trademark", 162 => "cent", 163 => "sterling", 164 => "currency", 165 => "yen", 166 => "brokenbar", 167 => "section", 168 => "dieresis", 169 => "copyright",
        170 => "ordfeminine", 172 => "logicalnot", 174 => "registered", 175 => "macron", 176 => "degree", 177 => "plusminus", 178 => "twosuperior", 179 => "threesuperior", 180 => "acute",
        181 => "mu", 182 => "paragraph", 183 => "periodcentered", 185 => "onesuperior", 186 => "ordmasculine", 188 => "onequarter", 189 => "onehalf", 190 => "threequarters", 191 => "Euro",
        214 => "multiply", 246 => "divide", _ => "",
    }
}
// 記号の字体 (cmsy10) から借りる字
pub fn symbol_code(g: &str) -> Option<u8> {
    Some(match g { "arrowleft" => 32, "arrowright" => 33, "arrowup" => 34, "arrowdown" => 35, "minus" => 0, "periodcentered" => 1, "multiply" => 2, "divide" => 4, "plusminus" => 6,
        "circlecopyrt" => 13, "bullet" => 15, "similar" => 24, "angbracketleft" => 104, "angbracketright" => 105, "bardbl" => 107, "dagger" => 121, "daggerdbl" => 122, "section" => 120,
        "paragraph" => 123, "backslash" => 110, "bar" => 106, "braceleft" => 102, "braceright" => 103, "asteriskmath" => 3, _ => return None })
}
// 字に付く記号 (é = e + acute)。元の字と記号の名前に分ける
pub fn compose(g: &str) -> Option<(&str, &'static str)> {
    const A: [&str; 13] = ["grave", "acute", "circumflex", "tilde", "dieresis", "hungarumlaut", "ring", "caron", "breve", "macron", "dotaccent", "cedilla", "ogonek"];
    let a = A.iter().find(|a| g.len() == a.len() + 1 && g.ends_with(**a))?;
    let b = &g[..1];
    Some((match b { "i" => "dotlessi", "j" => "dotlessj", _ => b }, a))
}
// 標準の書体の字の番号 (PDF の Differences で BASE14 の並びを 1 から振る) と幅
pub fn base_glyph(font: usize, g: &str) -> Option<(u8, f64)> {
    let g = match g { "visiblespace" => return None, "bardbl" | "circlecopyrt" => return None, g => g };
    let i = BASE14.binary_search_by(|b| b.0.cmp(g)).ok()?;
    let w = if font >= 8 { 600 } else { BASE14[i].1[[0, 1, 2, 3, 4, 5, 4, 5][font]] };
    Some((i as u8 + 1, w as f64))
}

// ───── 日本語の字体 ─────
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Metric { Min, Jis, Tate, Up, Full }   // 字の幅の流儀: min10・jis・tmin10・upTeX と otf・すべて全角
#[derive(Clone, PartialEq, Debug)]
pub struct Kanji { pub gothic: bool, pub vertical: bool, pub unicode: bool, pub metric: Metric, pub em: f64 }

pub fn kanji(name: &str) -> Option<Kanji> {   // 和文の字体の名前から、明朝かゴシック・横か縦・幅の決まりを決める (和文でなければ None)
    let n = name.to_ascii_lowercase();
    let v = n.ends_with("-v") || n.ends_with("mlv") || n.ends_with("bmv") || n.starts_with("tmin") || n.starts_with("tgoth") || n.starts_with("utmin") || n.starts_with("utgoth");
    let g = n.contains("goth") || n.contains("gbm") || n.contains("jisg") || n.contains("mgr") || n.contains("jgr") || n.contains("jgb") || n.contains("jge") || n.contains("hgr") || n.contains("pgr");
    let stem = n.trim_end_matches(|c: char| c.is_ascii_digit());
    let mk = |unicode, metric, em| Some(Kanji { gothic: g, vertical: v, unicode, metric, em });
    const Q: f64 = 0.962216;
    match stem {
        "min" | "goth" | "nmin" | "ngoth" => return mk(false, Metric::Min, Q),
        "tmin" | "tgoth" => return mk(false, Metric::Tate, Q),
        "utmin" | "utgoth" => return mk(true, Metric::Tate, Q),
        "rml" | "rmlv" | "gbm" | "gbmv" => return mk(false, Metric::Full, 1.0),
        "umin" | "ugoth" => return mk(true, Metric::Min, Q),
        _ => {}
    }
    if n.starts_with("uprml") || n.starts_with("upgbm") || n.starts_with("uprub") || n.starts_with("upatch") { return mk(true, Metric::Full, 1.0); }
    if n.starts_with("upjis") || n.starts_with("upjpn") { return mk(true, Metric::Up, 1.0); }
    if n.starts_with("ujis") { return mk(true, Metric::Jis, Q); }
    if n.starts_with("jis") { return mk(false, Metric::Jis, Q); }
    if n.starts_with("otf-u") || n.starts_with("utf") { return mk(true, Metric::Full, 1.0); }
    if n.starts_with("otf-c") || n.starts_with("cid") { return None; }   // 字の番号 (CID) は Kanji では扱わない (cid_font)
    let otf = ["min", "goth"].iter().any(|k| n.contains(k)) && (n.ends_with("-h") || n.ends_with("-v"));
    if otf {
        let up = n.starts_with("up");
        let m = if ["nml", "exp", "ruby", "nmt", "nmk", "nms"].iter().any(|k| n.contains(k)) { Metric::Up } else { Metric::Full };
        return mk(up, m, 1.0);
    }
    None
}
// 名前では分からない日本語の字体 (2 バイトの字を使っている)
pub fn kanji_unknown(unicode: bool, vertical: bool) -> Kanji { Kanji { gothic: false, vertical, unicode, metric: if unicode { Metric::Up } else { Metric::Jis }, em: if unicode { 1.0 } else { 0.962216 } } }
// otf パッケージの \CID の字体: ゴシックか・縦書きか
pub fn cid_font(name: &str) -> Option<(bool, bool)> {
    let n = name.to_ascii_lowercase();
    if !(n.starts_with("otf-cj") || n.starts_with("cidj")) { return None; }
    let g = n.strip_prefix("otf-cj").or_else(|| n.strip_prefix("cidj")).is_some_and(|r| r.starts_with('g') || r.starts_with("mg"));
    Some((g, n.ends_with("-v")))
}

// 字の幅 (字の大きさに対する比) と、字の形を前にずらす量。c は JIS の番号か Unicode
pub fn kanji_metric(k: &Kanji, c: u32) -> (f64, f64) {
    // 約物の種類 (JIS の番号で調べる): 始めのかっこ・終わりのかっこ (句読点を含む)・小さな仮名
    let j = if k.unicode { uni_mark(c) } else { c };
    let open = matches!(j, 0x2146 | 0x2148 | 0x214A | 0x214C | 0x214E | 0x2150 | 0x2152 | 0x2154 | 0x2156 | 0x2158 | 0x215A);
    let close = matches!(j, 0x2147 | 0x2149 | 0x214B | 0x214D | 0x214F | 0x2151 | 0x2153 | 0x2155 | 0x2157 | 0x2159 | 0x215B | 0x2122 | 0x2123 | 0x2124 | 0x2125);
    let small = matches!(j, 0x2421 | 0x2423 | 0x2425 | 0x2427 | 0x2429 | 0x2443 | 0x2463 | 0x2465 | 0x2467 | 0x246E | 0x2521 | 0x2523 | 0x2525 | 0x2527 | 0x2529 | 0x2543 | 0x2563 | 0x2565 | 0x2567 | 0x256E | 0x2575 | 0x2576);
    match k.metric {
        Metric::Full => (k.em, 0.0),
        Metric::Jis | Metric::Up => {
            let h = k.em / 2.0;
            if open { (h, h) } else if close { (h, 0.0) } else if matches!(j, 0x2126..=0x2128) { (h, h / 2.0) }
            else if k.unicode && (0xFF61..=0xFF9F).contains(&c) { (h, 0.0) }
            else if k.unicode && matches!(c, 0xAB | 0x3018 | 0x3016 | 0x301A | 0x301D | 0xFF5F) { (h, h) }
            else if k.unicode && matches!(c, 0xBB | 0x3019 | 0x3017 | 0x301B | 0x301E | 0x301F | 0xFF60) { (h, 0.0) }
            else { (k.em, 0.0) }
        }
        Metric::Tate => {
            let h = k.em / 2.0;
            if open { (h, h) } else if close { (h, 0.0) } else if matches!(j, 0x2126 | 0x213E | 0x2142 | 0x2143) { (h, h / 2.0) }
            else if small || matches!(j, 0x2133..=0x2137 | 0x2139) { (0.747434, 0.1074) } else { (k.em, 0.0) }
        }
        Metric::Min => match j {
            0x2146 => (0.353665, 0.6086),
            0x2148 | 0x214A | 0x214C | 0x214E | 0x2150 | 0x2152 | 0x2154 | 0x2156 | 0x2158 | 0x215A => (0.504013, 0.4582),
            0x2147 | 0x2124 | 0x2125 | 0x212B | 0x212C => (0.353665, 0.0),
            0x2126 | 0x2127 | 0x2128 | 0x212A | 0x212D | 0x212E | 0x213E | 0x2142 | 0x2143 => (0.353665, 0.3043),
            0x2129 | 0x212F | 0x2130 | 0x2133 | 0x2135 | 0x2178 => (0.504013, 0.2291),
            0x216B..=0x216D => (0.504013, 0.0),
            _ if close => (0.504013, 0.0),
            0x2136 | 0x2137 | 0x2139 | 0x2168 | 0x2169 | 0x216A | 0x2170 | 0x2171 | 0x2172 => (0.747434, 0.1074),
            _ if small => (0.747434, 0.1074),
            _ => (k.em, 0.0),
        },
    }
}
fn uni_mark(c: u32) -> u32 {   // Unicode の約物・小さな仮名 → JIS の番号 (それ以外は 0)
    const M: [(char, u32); 36] = [('、', 0x2122), ('。', 0x2123), ('，', 0x2124), ('．', 0x2125), ('・', 0x2126), ('：', 0x2127), ('；', 0x2128), ('？', 0x2129), ('！', 0x212A), ('ー', 0),
        ('‘', 0x2146), ('’', 0x2147), ('“', 0x2148), ('”', 0x2149), ('（', 0x214A), ('）', 0x214B), ('〔', 0x214C), ('〕', 0x214D), ('［', 0x214E), ('］', 0x214F), ('｛', 0x2150), ('｝', 0x2151),
        ('〈', 0x2152), ('〉', 0x2153), ('《', 0x2154), ('》', 0x2155), ('「', 0x2156), ('」', 0x2157), ('『', 0x2158), ('』', 0x2159), ('【', 0x215A), ('】', 0x215B), ('\u{b7}', 0x2126),
        ('々', 0x2139), ('ゝ', 0x2135), ('ゞ', 0x2136)];
    if (0x3041..=0x3093).contains(&c) { return 0x2421 + (c - 0x3041); }
    if (0x30A1..=0x30F6).contains(&c) { return 0x2521 + (c - 0x30A1); }
    M.iter().find(|m| m.0 as u32 == c).map_or(0, |m| m.1)
}
