//! 【追加 0.9840】Word 2003 の「XML 文書」(WordprocessingML 2003。<w:wordDocument>) を docx の部品に組み直す
//! (src/office-core/wordml.ts の wordMlParts から移した。0.9839 までの TypeScript は tests/unit/ref/wordml-ts.ts)。
//! XML は xml.rs で読む。違う所 (名前空間・要素と属性の名前・箇条書き・画像・リンク・脚注・ヘッダー・フッター・変更履歴・文書のプロパティ) を
//! 直した docx の部品の文字を返す。画像 (w:binData) は base64 でない字を除いた文字を返し、バイトにするのは JS (ブラウザー内蔵の fromBase64 が速い)。

use crate::set_result;
use crate::xml::{eq, js_number, parse, trim, u, Child, Doc};

const W03: &str = "http://schemas.microsoft.com/office/word/2003/wordml";
const W06: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WX: &str = "http://schemas.microsoft.com/office/word/2003/auxHint";
const AML: &str = "http://schemas.microsoft.com/aml/2001/core";
const VML: &str = "urn:schemas-microsoft-com:vml";
const O: &str = "urn:schemas-microsoft-com:office:office";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CT: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n";

/// 番号の種類 (w:nfc の数。MS-DOC の nfc と同じ並び) → docx の w:numFmt の名前
const NFC: [&str; 61] = ["decimal", "upperRoman", "lowerRoman", "upperLetter", "lowerLetter", "ordinal", "cardinalText", "ordinalText", "hex", "chicago",
    "ideographDigital", "japaneseCounting", "aiueo", "iroha", "decimalFullWidth", "decimalHalfWidth", "japaneseLegal", "japaneseDigitalTenThousand",
    "decimalEnclosedCircle", "decimalFullWidth2", "aiueoFullWidth", "irohaFullWidth", "decimalZero", "bullet", "ganada", "chosung",
    "decimalEnclosedFullstop", "decimalEnclosedParen", "decimalEnclosedCircleChinese", "ideographEnclosedCircle", "ideographTraditional",
    "ideographZodiac", "ideographZodiacTraditional", "taiwaneseCounting", "ideographLegalTraditional", "taiwaneseCountingThousand",
    "taiwaneseDigital", "chineseCounting", "chineseLegalSimplified", "chineseCountingThousand", "decimal", "koreanDigital", "koreanCounting",
    "koreanLegal", "koreanDigital2", "vietnameseCounting", "russianLower", "russianUpper", "none", "numberInDash", "hebrew1", "hebrew2",
    "arabicAlpha", "arabicAbjad", "hindiVowels", "hindiConsonants", "hindiNumbers", "hindiCounting", "thaiLetters", "thaiNumbers", "thaiCounting"];
/// 要素の名前の違い (Word 2003 → docx)
const EL_NAME: [(&str, &str); 10] = [("vmerge", "vMerge"), ("hmerge", "hMerge"), ("lsid", "nsid"), ("plt", "multiLevelType"), ("listPr", "numPr"),
    ("ilfo", "numId"), ("nfc", "numFmt"), ("listDef", "abstractNum"), ("list", "num"), ("ilst", "abstractNumId")];
/// 属性の名前の違い (ハイフンの付いた名前は camel で詰める)
const AT_NAME: [(&str, &str); 3] = [("fareast", "eastAsia"), ("listDefId", "abstractNumId"), ("ilfo", "numId")];

fn st(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 の列を文字列にする
fn esc_into(o: &mut String, s: &str) {   // XML の特殊文字を逃がして足す
    for c in s.chars() { match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), _ => o.push(c) } }
}
fn esc(s: &str) -> String { let mut o = String::with_capacity(s.len()); esc_into(&mut o, s); o }   // HTML に書けるように逃がした文字
/// w:sz-cs → szCs (ハイフンの後ろの小文字を大文字に)
fn camel(s: &str) -> String {
    let b: Vec<char> = s.chars().collect();
    let mut o = String::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == '-' && i + 1 < b.len() && b[i + 1].is_ascii_lowercase() { o.push(b[i + 1].to_ascii_uppercase()); i += 2; } else { o.push(b[i]); i += 1; }
    }
    o
}

/// 部品の文脈 (使った接頭辞 → 名前空間 (並びは最初に使った順)・関係・画像の関係の id)
#[derive(Default)]
struct Ctx { ns: Vec<(String, String)>, rels: Vec<String>, media: Vec<(Vec<u16>, String)> }
impl Ctx {
    fn set_ns(&mut self, p: &str, u: &str) { match self.ns.iter_mut().find(|x| x.0 == p) { Some(x) => x.1 = u.to_string(), None => self.ns.push((p.to_string(), u.to_string())) } }   // 名前空間の接頭辞 p に URI u を設定する (あれば替える)
    fn with_w() -> Ctx { let mut c = Ctx::default(); c.set_ns("w", W06); c }   // w の名前空間だけ設定した状態を作る
}
/// 部品 (kind 0 = 文字 (UTF-8)、1 = base64 の文字 (JS がバイトにする))
struct Part { name: String, ty: String, kind: u8, data: String }

struct Conv<'a> {   // WordprocessingML を docx の部品に分ける作業の状態
    d: &'a Doc,
    w03: Option<usize>, wx: Option<usize>, aml: Option<usize>, vml: Option<usize>,
    bin: Vec<(Vec<u16>, usize)>,   // wordml:// の名前 → out の何番目か
    out: Vec<Part>,
    foot: Vec<String>, end: Vec<String>,
    hdr_n: u32, rid: u32,
    ctxs: Vec<Ctx>,
}

enum Fr {
    /// 中身だけ (wx:sect・aml:content・挿入)
    Pass,
    Generic { name: String, t_or_instr: bool, plt: bool },
    Hlink { open: Option<String> },
    Note { ln: &'static str, id: usize },
    Hdr { ln: &'static str, parent: usize },
    SectPr { refs: String },
    Image { name: String, rid: String },
}

impl Conv<'_> {
    fn ns_of(&self, e: usize) -> Option<usize> { self.d.els[e].ns }   // 要素 e の名前空間の番号
    fn is_w(&self, e: usize, ln: &str) -> bool { self.w03.is_some() && self.ns_of(e) == self.w03 && eq(&self.d.els[e].local, ln) }   // 要素 e が WordprocessingML 2003 の名前 ln か
    fn uri(&self, n: Option<usize>) -> &[u16] { match n { Some(k) => &self.d.nss[k], None => &[] } }   // 名前空間の番号 n の URI (無ければ空)
    /// getAttributeNS(W03, name) || getAttribute('w:' + name) || ''
    fn w_attr(&self, e: usize, name: &str) -> String {
        let el = &self.d.els[e];
        if let Some(a) = el.attrs.iter().find(|a| a.ns.is_some() && a.ns == self.w03 && eq(&a.local, name)) { if !a.value.is_empty() { return st(&a.value); } }
        let q = u(&format!("w:{}", name));
        el.attrs.iter().find(|a| a.qname == q).map(|a| st(&a.value)).unwrap_or_default()
    }
    /// 要素の名前 (Word 2003 の名前空間は w (2006 の名前空間) に読み替える)
    fn name_of(&mut self, c: usize, e: usize) -> String {
        let el = &self.d.els[e];
        let uri = st(self.uri(el.ns));
        let p = if uri == W03 || uri == W06 { self.ctxs[c].set_ns("w", W06); "w".to_string() } else {
            let p = match el.qname.iter().position(|&x| x == 0x3A) { Some(k) => st(&el.qname[..k]), None => String::new() };
            if !p.is_empty() && !uri.is_empty() { self.ctxs[c].set_ns(&p, &uri); }
            p
        };
        let ln = st(&el.local);
        if p.is_empty() { return ln; }
        let ln = if p == "w" { EL_NAME.iter().find(|x| x.0 == ln).map(|x| x.1.to_string()).unwrap_or_else(|| camel(&ln)) } else { ln };
        format!("{}:{}", p, ln)
    }
    /// 要素の属性を docx の書き方で (w: の属性は名前を直す。名前空間の宣言は捨てて、部品の根でまとめて書く)
    fn attrs_of(&mut self, c: usize, e: usize, skip_src: bool) -> String {
        let mut s = String::new();
        let d = self.d;
        for a in &d.els[e].attrs {
            if eq(&a.qname, "xmlns") || (a.qname.len() >= 6 && eq(&a.qname[..6], "xmlns:")) { continue; }
            let ln = st(&a.local);
            if skip_src && ln == "src" { continue; }
            let uri = st(self.uri(a.ns));
            let pre = match a.qname.iter().position(|&x| x == 0x3A) { Some(k) => st(&a.qname[..k]), None => String::new() };
            let nm = if uri == W03 || uri == W06 {
                self.ctxs[c].set_ns("w", W06);
                format!("w:{}", AT_NAME.iter().find(|x| x.0 == ln).map(|x| x.1.to_string()).unwrap_or_else(|| camel(&ln)))
            } else if uri == WX || uri == AML { continue; }
            else if !pre.is_empty() && !uri.is_empty() { self.ctxs[c].set_ns(&pre, &uri); format!("{}:{}", pre, ln) }
            else { ln };
            s.push(' '); s.push_str(&nm); s.push_str("=\""); esc_into(&mut s, &st(&a.value)); s.push('"');
        }
        s
    }

    /// 1 つの要素を docx の書き方の文字にする (入れ子は並びで持ち、深くても部品の stack を使い切らない)
    fn conv(&mut self, c0: usize, root: usize) -> String {
        // (要素, 枠, 次の子, 中身, 文脈)
        let mut stack: Vec<(usize, Fr, usize, String, usize)> = Vec::new();
        let mut result = String::new();
        let mut pending = Some(root);
        loop {
            if let Some(e) = pending.take() {
                let c = stack.last().map_or(c0, |x| x.4);
                match self.enter(c, e) {
                    Ok((fr, cc)) => { stack.push((e, fr, 0, String::new(), cc)); }
                    Err(s) => { self.emit(&mut stack, &mut result, e, s); }
                }
                continue;
            }
            let Some(top) = stack.last_mut() else { break };
            let (e, k) = (top.0, top.2);
            match self.d.els[e].kids.get(k) {
                Some(Child::E(x)) => { top.2 += 1; pending = Some(*x); }
                Some(Child::T(t)) | Some(Child::C(t)) => { let t = st(t); top.2 += 1; esc_into(&mut top.3, &t); }
                None => {
                    let (e, fr, _, body, cc) = stack.pop().unwrap();
                    let s = self.leave(cc, e, fr, body);
                    self.emit(&mut stack, &mut result, e, s);
                }
            }
        }
        result
    }
    /// 出来た要素の文字を親の中身 (sectPr ならヘッダー・フッターの参照とそれ以外に分けて) に足す
    fn emit(&self, stack: &mut [(usize, Fr, usize, String, usize)], result: &mut String, e: usize, s: String) {
        let is_ref = self.is_w(e, "hdr") || self.is_w(e, "ftr");
        match stack.last_mut() {
            None => *result = s,
            Some((_, Fr::SectPr { refs }, _, body, _)) => if is_ref { refs.push_str(&s) } else { body.push_str(&s) },
            Some((_, _, _, body, _)) => body.push_str(&s),
        }
    }
    /// 要素に入る: 中身を読む枠 (と中身の文脈) か、中身を見ずに出来た文字 (Err)
    fn enter(&mut self, c: usize, e: usize) -> Result<(Fr, usize), String> {
        let el = &self.d.els[e];
        let ns = el.ns;
        let ln = st(&el.local);
        if ns.is_some() && ns == self.wx { return if ln == "sect" || ln == "sub-section" || ln == "pBdrGroup" { Ok((Fr::Pass, c)) } else { Err(String::new()) }; }
        if ns.is_some() && ns == self.aml {
            // 変更履歴などの注釈。挿入は中身を残す。削除・コメント・ブックマークは捨てる
            if ln == "annotation" { return if self.w_attr(e, "type").contains("Insertion") { Ok((Fr::Pass, c)) } else { Err(String::new()) }; }
            if ln == "content" { return Ok((Fr::Pass, c)); }
            return Err(String::new());
        }
        if ns.is_some() && ns == self.w03 {
            match ln.as_str() {
                "binData" => return Err(String::new()),   // 画像の中身は先に部品にした
                "hlink" => {
                    let dest = self.w_attr(e, "dest");
                    let bm = self.w_attr(e, "bookmark");
                    self.ctxs[c].set_ns("w", W06);
                    if !dest.is_empty() {
                        self.rid += 1;
                        let id = format!("rIdL{}", self.rid);
                        self.ctxs[c].rels.push(format!("<Relationship Id=\"{}\" Type=\"{}hyperlink\" Target=\"{}\" TargetMode=\"External\"/>", id, REL, esc(&dest)));
                        self.ctxs[c].set_ns("r", R);
                        return Ok((Fr::Hlink { open: Some(format!("<w:hyperlink r:id=\"{}\">", id)) }, c));
                    }
                    return Ok((Fr::Hlink { open: if bm.is_empty() { None } else { Some(format!("<w:hyperlink w:anchor=\"{}\">", esc(&bm))) } }, c));
                }
                // 番号は中身を読む前に決める (前の TS と同じ。入れ子の脚注は同じ番号になる)
                "footnote" => return Ok((Fr::Note { ln: "footnote", id: self.foot.len() + 1 }, c)),
                "endnote" => return Ok((Fr::Note { ln: "endnote", id: self.end.len() + 1 }, c)),
                "hdr" | "ftr" => {
                    self.ctxs.push(Ctx::default());
                    return Ok((Fr::Hdr { ln: if ln == "hdr" { "hdr" } else { "ftr" }, parent: c }, self.ctxs.len() - 1));
                }
                "docPr" | "ignoreSubtree" | "ignoreElements" | "fonts" | "lists" | "styles" | "latentStyles" => return Err(String::new()),
                "nfc" => {
                    self.ctxs[c].set_ns("w", W06);
                    let v = js_number(&u(&self.w_attr(e, "val")));
                    let k = if v.fract() == 0.0 && v >= 0.0 && v < NFC.len() as f64 { NFC[v as usize] } else { "decimal" };
                    return Err(format!("<w:numFmt w:val=\"{}\"/>", k));
                }
                "sectPr" => return Ok((Fr::SectPr { refs: String::new() }, c)),
                _ => {}
            }
        }
        if ns.is_some() && ns == self.vml && ln == "imagedata" {
            let src = self.d.attr(e, &u("src")).map(|x| x.to_vec()).unwrap_or_default();
            let mut rid = String::new();
            if let Some(&(_, pi)) = self.bin.iter().find(|x| x.0 == src) {
                rid = self.ctxs[c].media.iter().find(|x| x.0 == src).map(|x| x.1.clone()).unwrap_or_default();
                if rid.is_empty() {
                    self.rid += 1;
                    rid = format!("rIdM{}", self.rid);
                    self.ctxs[c].media.push((src.clone(), rid.clone()));
                    let target = self.out[pi].name.strip_prefix("word/").unwrap_or(&self.out[pi].name).to_string();
                    self.ctxs[c].rels.push(format!("<Relationship Id=\"{}\" Type=\"{}image\" Target=\"{}\"/>", rid, REL, target));
                }
                self.ctxs[c].set_ns("r", R);
            }
            let name = self.name_of(c, e);
            return Ok((Fr::Image { name, rid }, c));
        }
        let name = self.name_of(c, e);
        let w = ns.is_some() && ns == self.w03;
        Ok((Fr::Generic { name, t_or_instr: w && (ln == "t" || ln == "instrText"), plt: w && ln == "plt" }, c))
    }
    /// 要素を出る: 中身 body から要素の文字を作る
    fn leave(&mut self, c: usize, e: usize, fr: Fr, body: String) -> String {
        match fr {
            Fr::Pass => body,
            Fr::Hlink { open } => match open { Some(o) => format!("{}{}</w:hyperlink>", o, body), None => body },
            Fr::Note { ln, id } => {
                // 本文の中の脚注 → 別の部品へ移し、ここには参照を置く
                let list = if ln == "footnote" { &mut self.foot } else { &mut self.end };
                list.push(format!("<w:{0} w:id=\"{1}\">{2}</w:{0}>", ln, id, body));
                self.ctxs[c].set_ns("w", W06);
                format!("<w:{}Reference w:id=\"{}\"/>", ln, id)
            }
            Fr::Hdr { ln, parent } => {
                // c はヘッダー・フッターの文脈 (並びの一番上)、parent は親の文脈
                let kind = if ln == "hdr" { "header" } else { "footer" };
                self.hdr_n += 1;
                let file = format!("{}{}.xml", kind, self.hdr_n);
                let mut sub = self.ctxs.pop().unwrap();
                sub.set_ns("w", W06);
                self.out.push(part_of(&format!("word/{}", file), &format!("{}{}+xml", CT, kind), &format!("w:{}", ln), &body, &sub, ""));
                if !sub.rels.is_empty() { self.out.push(rels_part(&format!("word/_rels/{}.rels", file), &sub.rels)); }
                self.rid += 1;
                let id = format!("rIdH{}", self.rid);
                let ty = esc(&{ let t = self.w_attr(e, "type"); if t.is_empty() { "odd".to_string() } else { t } });
                self.ctxs[parent].rels.push(format!("<Relationship Id=\"{}\" Type=\"{}{}\" Target=\"{}\"/>", id, REL, kind, file));
                self.ctxs[parent].set_ns("r", R);
                format!("<w:{}Reference w:type=\"{}\" r:id=\"{}\"/>", kind, ty, id)
            }
            Fr::SectPr { refs } => { let at = self.attrs_of(c, e, false); format!("<w:sectPr{}>{}{}</w:sectPr>", at, refs, body) }
            Fr::Image { name, rid } => {
                let at = self.attrs_of(c, e, true);
                let r = if rid.is_empty() { String::new() } else { format!(" r:id=\"{}\"", rid) };
                if body.is_empty() { format!("<{}{}{}/>", name, at, r) } else { format!("<{0}{1}{2}>{3}</{0}>", name, at, r, body) }
            }
            Fr::Generic { name, t_or_instr, plt } => {
                let mut at = self.attrs_of(c, e, false);
                if t_or_instr && !at.contains("xml:space=") { at.push_str(" xml:space=\"preserve\""); }   // Word 2003 は空白を残す
                if plt {
                    // Multilevel → multilevel (最初の w:val=" の後ろの英数字 1 字を小文字に)
                    let mut from = 0;
                    while let Some(k) = at[from..].find("w:val=\"") {
                        let p = from + k + 7;
                        if let Some(ch) = at[p..].chars().next() { if ch.is_ascii_alphanumeric() || ch == '_' { let l = ch.to_ascii_lowercase(); at.replace_range(p..p + 1, &l.to_string()); break; } }
                        from = p;
                    }
                }
                if body.is_empty() { format!("<{}{}/>", name, at) } else { format!("<{0}{1}>{2}</{0}>", name, at, body) }
            }
        }
    }
}

fn part_of(name: &str, ty: &str, root: &str, body: &str, c: &Ctx, extra: &str) -> Part {   // ファイルの部品 (名前・種類・ルート・本体) を組み立てる
    let mut s = String::from(XML_HEAD);
    s.push('<'); s.push_str(root);
    for (p, u) in &c.ns { s.push_str(" xmlns:"); s.push_str(p); s.push_str("=\""); esc_into(&mut s, u); s.push('"'); }
    s.push_str(extra); s.push('>'); s.push_str(body); s.push_str("</"); s.push_str(root); s.push('>');
    Part { name: name.into(), ty: ty.into(), kind: 0, data: s }
}
fn rels_part(name: &str, rels: &[String]) -> Part {   // 関係の部品 (.rels) を組み立てる
    Part { name: name.into(), ty: "application/vnd.openxmlformats-package.relationships+xml".into(), kind: 0,
        data: format!("{}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{}</Relationships>", XML_HEAD, rels.concat()) }
}

/// 子孫の要素 (名前空間と局所名で、文書の順に)
fn desc_ns(d: &Doc, root: usize, ns: Option<usize>, ln: &str, first: bool) -> Vec<usize> {
    let mut out = Vec::new();
    if ns.is_none() { return out; }
    let mut st: Vec<(usize, usize)> = vec![(root, 0)];
    while let Some((e, k)) = st.pop() {
        let Some(c) = d.els[e].kids.get(k) else { continue };
        st.push((e, k + 1));
        if let Child::E(x) = c {
            if d.els[*x].ns == ns && eq(&d.els[*x].local, ln) { out.push(*x); if first { return out; } }
            st.push((*x, 0));
        }
    }
    out
}

/// Word 2003 の XML 文書 (UTF-16 の ptr・len 単位) を docx の部品にする。
/// 戻り値 0 = 読めた、-1 = XML として読めない、-2 = 根が w:wordDocument でない。
/// OUT_F64 = [部品の数, (種類 0 = 文字 / 1 = base64, 名前の位置, 長さ, 型の位置, 長さ, 中身の位置, 長さ) …]、文字は RESULT (UTF-8)
#[no_mangle]
pub unsafe extern "C" fn wordml_parts(ptr: *const u16, len: usize) -> i32 {
    let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    let d = parse(s);
    let Some(root) = d.root else { return -1 };
    let nid = |x: &str| d.nss.iter().position(|n| eq(n, x));
    let mut cv = Conv { d: &d, w03: nid(W03), wx: nid(WX), aml: nid(AML), vml: nid(VML), bin: Vec::new(), out: Vec::new(), foot: Vec::new(), end: Vec::new(), hdr_n: 0, rid: 0, ctxs: Vec::new() };
    if !cv.is_w(root, "wordDocument") { return -2; }
    // 画像 (w:binData) は本文より先に部品にしておく (v:imagedata が w:binData より前に来る形もあるため)
    for bd in desc_ns(&d, root, cv.w03, "binData", false) {
        let name = u(&cv.w_attr(bd, "name"));
        if name.is_empty() || cv.bin.iter().any(|x| x.0 == name) { continue; }
        let ns = st(&name);
        let ext = match ns.rfind('.') { Some(k) if k + 1 < ns.len() && ns[k + 1..].chars().all(|c| c.is_ascii_alphanumeric()) => ns[k + 1..].to_ascii_lowercase(), _ => "png".into() };
        let mime = match ext.as_str() { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "bmp" => "image/bmp", "wmf" => "image/x-wmf", "emf" => "image/x-emf", "tif" | "tiff" => "image/tiff", _ => "application/octet-stream" };
        let b64: String = d.text(bd).iter().filter(|&&c| c < 0x80 && ((c as u8).is_ascii_alphanumeric() || c == 0x2B || c == 0x2F || c == 0x3D)).map(|&c| c as u8 as char).collect();
        let part = Part { name: format!("word/media/image{}.{}", cv.bin.len() + 1, ext), ty: mime.into(), kind: 1, data: b64 };
        cv.bin.push((name, cv.out.len()));
        cv.out.push(part);
    }
    let kids_w = |e: Option<usize>, ln: &str| -> Vec<usize> { d.kids(e, None).into_iter().filter(|&k| cv_is_w(&d, cv_w03(&d), k, ln)).collect() };
    let mut parts: Vec<Part> = Vec::new();
    // 書式 (w:styles)。既定の書体 (w:fonts の w:defaultFonts) は docx では styles.xml の w:docDefaults に置く
    let sty = kids_w(Some(root), "styles").first().copied();
    if let Some(stl) = sty {
        cv.ctxs.push(Ctx::with_w());
        let c = cv.ctxs.len() - 1;
        let df = kids_w(kids_w(Some(root), "fonts").first().copied(), "defaultFonts").first().copied();
        let mut s = match df { Some(df) => format!("<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts{}/></w:rPr></w:rPrDefault></w:docDefaults>", cv.attrs_of(c, df, false)), None => String::new() };
        for x in d.kids(Some(stl), None) { if cv.is_w(x, "style") { s.push_str(&cv.conv(c, x)); } }
        let ctx = cv.ctxs.pop().unwrap();
        parts.push(part_of("word/styles.xml", &format!("{}styles+xml", CT), "w:styles", &s, &ctx, ""));
    }
    // 箇条書き (w:lists → numbering.xml)。abstractNum を先に、num を後に並べる
    let ls = kids_w(Some(root), "lists").first().copied();
    if let Some(ls) = ls {
        cv.ctxs.push(Ctx::with_w());
        let c = cv.ctxs.len() - 1;
        let mut s = String::new();
        for x in kids_w(Some(ls), "listDef") { s.push_str(&cv.conv(c, x)); }
        for x in kids_w(Some(ls), "list") { s.push_str(&cv.conv(c, x)); }
        let ctx = cv.ctxs.pop().unwrap();
        parts.push(part_of("word/numbering.xml", &format!("{}numbering+xml", CT), "w:numbering", &s, &ctx, ""));
    }
    // 本文
    let body = kids_w(Some(root), "body").first().copied();
    cv.ctxs.push(Ctx::with_w());
    let dcx = cv.ctxs.len() - 1;
    let body_xml = match body { Some(b) => cv.conv(dcx, b), None => "<w:body/>".into() };
    let mut dc = cv.ctxs.pop().unwrap();
    dc.set_ns("w", W06);
    // 脚注・文末脚注 (区切りの 2 つ (-1・0) は docx の決まりの形で足す)
    for (k, list) in [("footnote", &cv.foot), ("endnote", &cv.end)] {
        if list.is_empty() { continue; }
        let mut c = Ctx::with_w();
        for (p, u) in &dc.ns { c.set_ns(p, u); }
        let sep = format!("<w:{0} w:type=\"separator\" w:id=\"-1\"><w:p><w:r><w:separator/></w:r></w:p></w:{0}><w:{0} w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:{0}>", k);
        parts.push(part_of(&format!("word/{}s.xml", k), &format!("{}{}s+xml", CT, k), &format!("w:{}s", k), &(sep + &list.concat()), &c, ""));
        dc.rels.push(format!("<Relationship Id=\"rIdN{0}\" Type=\"{1}{0}s\" Target=\"{0}s.xml\"/>", k, REL));
    }
    if sty.is_some() { dc.rels.push(format!("<Relationship Id=\"rIdStyles\" Type=\"{}styles\" Target=\"styles.xml\"/>", REL)); }
    if ls.is_some() { dc.rels.push(format!("<Relationship Id=\"rIdNumbering\" Type=\"{}numbering\" Target=\"numbering.xml\"/>", REL)); }
    parts.insert(0, part_of("word/document.xml", &format!("{}document.main+xml", CT), "w:document", &body_xml, &dc, ""));
    parts.push(rels_part("word/_rels/document.xml.rels", &dc.rels));
    // 文書のプロパティ
    let o = nid(O);
    let dp = desc_ns(&d, root, o, "DocumentProperties", true).first().copied();
    let pv = |n: &str| -> String {
        let Some(dp) = dp else { return String::new() };
        match desc_ns(&d, dp, o, n, true).first() { Some(&x) => { let t = d.text(x); if t.is_empty() { String::new() } else { esc(&st(trim(&t))) } } None => String::new() }
    };
    let mut core = format!("{}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">", XML_HEAD);
    for (n, open, close) in [("Title", "<dc:title>", "</dc:title>"), ("Subject", "<dc:subject>", "</dc:subject>"), ("Author", "<dc:creator>", "</dc:creator>"),
        ("LastAuthor", "<cp:lastModifiedBy>", "</cp:lastModifiedBy>"), ("Created", "<dcterms:created xsi:type=\"dcterms:W3CDTF\">", "</dcterms:created>"),
        ("LastSaved", "<dcterms:modified xsi:type=\"dcterms:W3CDTF\">", "</dcterms:modified>")] {
        let v = pv(n);
        if !v.is_empty() { core.push_str(open); core.push_str(&v); core.push_str(close); }
    }
    core.push_str("</cp:coreProperties>");
    parts.push(Part { name: "docProps/core.xml".into(), ty: "application/vnd.openxmlformats-package.core-properties+xml".into(), kind: 0, data: core });
    parts.push(rels_part("_rels/.rels", &[format!("<Relationship Id=\"rId1\" Type=\"{}officeDocument\" Target=\"word/document.xml\"/>", REL),
        "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/>".into()]));
    parts.append(&mut cv.out);
    // 書き出し
    let mut blob: Vec<u8> = Vec::new();
    let mut v = vec![parts.len() as f64];
    for p in &parts {
        v.push(p.kind as f64);
        for t in [&p.name, &p.ty, &p.data] { v.push(blob.len() as f64); v.push(t.len() as f64); blob.extend_from_slice(t.as_bytes()); }
    }
    *std::ptr::addr_of_mut!(crate::OUT_F64) = v;
    set_result(blob);
    0
}
fn cv_w03(d: &Doc) -> Option<usize> { d.nss.iter().position(|n| eq(n, W03)) }   // WordprocessingML 2003 の名前空間の番号
fn cv_is_w(d: &Doc, w03: Option<usize>, e: usize, ln: &str) -> bool { w03.is_some() && d.els[e].ns == w03 && eq(&d.els[e].local, ln) }   // 要素 e が WordprocessingML 2003 の名前 ln か
