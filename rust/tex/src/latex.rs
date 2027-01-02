// 【追加 0.12371】LaTeX の文書を、読める形の HTML にする。TeX の組版はしない (改行・改ページの位置は元と違う)。
//   ・章・節・箇条書き・表・図・脚注・相互参照・参考文献・目次・定理と、文書の中で決めた命令 (\newcommand・\def など) を読む
//   ・数式は math.rs (math-core) で MathML にする
//   ・知らない命令は飛ばして中の文字を出し、名前を控える。TikZ などの図は枠だけにする
// 番号と参照のため 2 回読む (1 回目で \label の番号と目次を集める)。
use crate::math::{self, Math, arg_end, name_end, split_top, text};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write;

const MAX_OUT: usize = 40_000_000;      // HTML のバイト数
const MAX_EXPAND: usize = 400_000;      // 命令を開く回数。開いた中身の 50 字も 1 回に数える (自分を呼ぶ命令で止まらなくならないように)
const MAX_DEPTH: usize = 48;            // 表・脚注などの入れ子

#[derive(Default)]
pub struct Doc {
    pub html: String,
    pub needs: Vec<String>,             // \input などで読むファイル (まだ渡されていないもの)
    pub images: Vec<String>,            // 図のファイル名 (HTML の中では data-tex-img の番号)
    pub unknown: Vec<String>,           // 飛ばした命令
    pub flags: u32,                     // 1 描けない図 (TikZ など)、2 読めない数式、4 長すぎて途中まで
    pub title: String,
}

#[derive(Clone, PartialEq, Default)]
struct Style { b: bool, i: bool, tt: bool, sf: bool, sc: bool, ul: bool, st: bool, gt: bool, size: i8, color: Option<String>, bg: Option<String>, shift: i8 }   // 今の字の書体 (太字・斜体・大きさ・色など)
#[derive(Clone)]
struct Group { style: Style, align: &'static str, env: Option<String>, close: String }
#[derive(Clone)]
struct Macro { args: usize, opt: Option<String>, body: Vec<char>, delims: Vec<String> }   // delims: \def の引数の間の文字
#[derive(Clone)]
struct Theorem { title: String, counter: Option<String> }
#[derive(Default, Clone)]
struct List { kind: u8, n: usize, label: Option<String>, open: bool }   // kind 0 記号・1 番号・2 見出し付き

#[derive(Default, Clone)]
struct Known { labels: HashMap<String, (String, usize)>, cites: HashMap<String, String>, toc: Vec<(u8, String, String, usize)>, figs: Vec<(bool, String, String, usize)> }   // 1 回目で集めた番号と目次 (2 回目の参照に使う)

pub struct Tex<'a> {
    files: &'a HashMap<String, String>,
    math: &'a Math,
    src: Vec<char>,                     // 残りの文字 (逆順。末尾が次の字)
    out: String,
    open: Option<Style>,                // 開いている span の書体
    para: bool,
    last: char,
    st: Style,
    align: &'static str,
    groups: Vec<Group>,
    macros: HashMap<String, Macro>,
    envs: HashMap<String, (Macro, Vec<char>)>,
    theorems: HashMap<String, Theorem>,
    ifs: HashMap<String, bool>,
    colors: HashMap<String, String>,
    counters: HashMap<String, i64>,
    within: HashMap<String, String>,    // 数え直しの親 (図 → 章 など)
    lists: Vec<List>,
    notes: Vec<String>,
    known: Known,                       // 1 回目に集めたもの
    found: Known,
    cur_ref: String,
    ids: usize,
    doc: Doc,
    needs: BTreeSet<String>,
    unknown: BTreeMap<String, usize>,
    expands: usize,
    depth: usize,
    book: bool,
    ja: bool,
    appendix: bool,
    title: [Option<String>; 3],
    subeq: Option<String>,
    float: &'static str,
}

// 飛ばす命令と引数の形 (* 星印、o [ ]、m { }、= 長さの代入)
const SKIP: &[(&str, &str)] = &[
    ("usepackage", "omo"), ("RequirePackage", "omo"), ("PassOptionsToPackage", "mm"), ("PassOptionsToClass", "mm"), ("setlength", "mm"), ("addtolength", "mm"), ("settowidth", "mm"), ("settoheight", "mm"), ("settodepth", "mm"),
    ("newlength", "m"), ("pagestyle", "m"), ("thispagestyle", "m"), ("pagenumbering", "m"), ("vspace", "*m"), ("markboth", "mm"), ("markright", "m"), ("index", "m"), ("glossary", "m"),
    ("bibliographystyle", "m"), ("hyphenation", "m"), ("fontsize", "mm"), ("fontencoding", "m"), ("fontfamily", "m"), ("fontseries", "m"), ("fontshape", "m"), ("usefont", "mmmm"), ("linespread", "m"), ("graphicspath", "m"),
    ("geometry", "m"), ("hypersetup", "m"), ("lstset", "m"), ("tikzset", "m"), ("usetikzlibrary", "m"), ("pgfplotsset", "m"), ("captionsetup", "om"), ("setcounter@", "mm"), ("numberwithin@", "mm"), ("DeclareGraphicsExtensions", "m"),
    ("DeclareGraphicsRule", "mmmm"), ("DeclareMathSymbol", "mmmm"), ("DeclareSymbolFont", "mmmmm"), ("SetSymbolFont", "mmmmmm"), ("DeclareFontShape", "mmmmmm"), ("DeclareFontFamily", "mmm"), ("theoremstyle", "m"),
    ("addcontentsline", "mmm"), ("addtocontents", "mm"), ("enlargethispage", "*m"), ("pagecolor", "om"), ("rule", "omm"), ("nocite", "m"), ("titleformat", "*mommmo"), ("titlespacing", "*mmmmo"), ("cline", "m"), ("cmidrule", "om"),
    ("arrayrulecolor", "om"), ("rowcolor", "om"), ("columncolor", "om"), ("rowcolors", "mmm"), ("fancyhead", "om"), ("fancyfoot", "om"), ("fancyhf", "om"), ("lhead", "om"), ("chead", "om"), ("rhead", "om"), ("lfoot", "om"), ("cfoot", "om"), ("rfoot", "om"),
    ("usetheme", "om"), ("usecolortheme", "om"), ("usefonttheme", "om"), ("useoutertheme", "om"), ("useinnertheme", "om"), ("setbeamertemplate", "moo"), ("setbeamercolor", "*mm"), ("setbeamerfont", "*mm"), ("setbeameroption", "m"),
    ("AtBeginSection", "om"), ("AtBeginDocument", "m"), ("AtEndDocument", "m"), ("crefname", "mmm"), ("Crefname", "mmm"), ("newcolumntype", "mom"), ("selectlanguage", "m"), ("setmainfont", "omo"), ("setsansfont", "omo"), ("setmonofont", "omo"),
    ("setmainjfont", "omo"), ("setsansjfont", "omo"), ("setCJKmainfont", "omo"), ("setCJKsansfont", "omo"), ("setstretch", "m"), ("special", "m"), ("write", "m"), ("typeout", "m"), ("message", "m"), ("includeonly", "m"), ("externaldocument", "om"),
    ("setenumerate", "om"), ("setitemize", "om"), ("setlist", "om"), ("SetWatermarkText", "m"), ("hspace@", "*m"), ("allowdisplaybreaks", "o"), ("displaybreak", "o"), ("pagebreak", "o"), ("nopagebreak", "o"), ("linebreak@", "o"), ("nolinebreak", "o"),
    ("affil", "om"), ("bibliographyunit", "o"), ("patchcmd", "mmmmm"), ("sisetup", "m"), ("suppressfloats", "o"), ("kanjiencoding", "m"), ("kanjifamily", "m"), ("kanjiseries", "m"), ("kanjishape", "m"), ("usekanji", "mmmm"), ("setkanjiskip", "m"),
];
// 引数を取らず、何も出さない命令
const NOTHING: &[&str] = &["relax", "protect", "noindent", "indent", "centerline@", "newpage", "clearpage", "cleardoublepage", "maketitle@", "smallskip", "medskip", "bigskip", "hfill", "hfil", "vfill", "vfil", "sloppy", "fussy", "raggedbottom", "flushbottom",
    "frontmatter", "mainmatter", "backmatter", "makeatletter", "makeatother", "makeindex", "printindex", "listfiles", "selectfont", "onecolumn", "twocolumn", "nonfrenchspacing", "frenchspacing", "unskip", "ignorespaces", "leavevmode", "null", "strut", "hline",
    "toprule", "midrule", "bottomrule", "normalcolor", "allowbreak", "nobreak", "break", "bgroup", "egroup", "begingroup", "endgroup", "global", "long", "outer", "expandafter", "noexpand", "/", "-", "@", "phantomsection", "expandafter", "tableofcontents@", "itshape@",
    "samepage", "pause", "titlepage", "singlespacing", "onehalfspacing", "doublespacing", "endinput", "narrowbaselines", "widebaselines", "autoxspacing", "noautoxspacing", "autospacing", "noautospacing", "yoko", "tate", "today", "boldmath", "unboldmath", "displaystyle",
    "qed", "goodbreak", "filbreak", "eject", "vfuzz@", "hrulefill@", "arraybackslash", "endfirsthead", "endhead", "endfoot", "endlastfoot", "columnbreak", "nointerlineskip", "offinterlineskip", "textstyle", "nopagebreak@", "balance", "bibliographyfoot", "kanjiskip@", "inhibitglue"];
// 文字になる命令
const CHARS: &[(&str, &str)] = &[
    ("LaTeX", "LaTeX"), ("LaTeXe", "LaTeX2ε"), ("TeX", "TeX"), ("BibTeX", "BibTeX"), ("pTeX", "pTeX"), ("pLaTeX", "pLaTeX"), ("pLaTeXe", "pLaTeX2ε"), ("upLaTeX", "upLaTeX"), ("AmS", "AMS"), ("AmSLaTeX", "AMS-LaTeX"), ("XeLaTeX", "XeLaTeX"), ("LuaLaTeX", "LuaLaTeX"),
    ("ldots", "…"), ("dots", "…"), ("textellipsis", "…"), ("textbullet", "•"), ("textperiodcentered", "·"), ("textbackslash", "\\"), ("textasciitilde", "~"), ("textasciicircum", "^"), ("textbar", "|"), ("textless", "<"), ("textgreater", ">"),
    ("textunderscore", "_"), ("textendash", "–"), ("textemdash", "—"), ("textquoteleft", "‘"), ("textquoteright", "’"), ("textquotedblleft", "“"), ("textquotedblright", "”"), ("textquotesingle", "'"), ("textdollar", "$"), ("textbraceleft", "{"),
    ("textbraceright", "}"), ("textregistered", "®"), ("texttrademark", "™"), ("textcopyright", "©"), ("copyright", "©"), ("textdegree", "°"), ("textcelsius", "℃"), ("textpm", "±"), ("textmu", "µ"), ("texttimes", "×"), ("textdiv", "÷"), ("textyen", "¥"), ("yen", "¥"),
    ("texteuro", "€"), ("euro", "€"), ("pounds", "£"), ("textsterling", "£"), ("S", "§"), ("P", "¶"), ("dag", "†"), ("ddag", "‡"), ("textdagger", "†"), ("ss", "ß"), ("ae", "æ"), ("AE", "Æ"), ("oe", "œ"), ("OE", "Œ"), ("o", "ø"), ("O", "Ø"), ("aa", "å"),
    ("AA", "Å"), ("l", "ł"), ("L", "Ł"), ("i", "ı"), ("j", "ȷ"), ("textperthousand", "‰"), ("textonehalf", "½"), ("textonequarter", "¼"), ("textreferencemark", "※"), ("textasteriskcentered", "∗"), ("checkmark", "✓"), ("textrightarrow", "→"), ("textleftarrow", "←"),
    ("quad", "\u{2003}"), ("qquad", "\u{2003}\u{2003}"), ("enspace", "\u{2002}"), ("thinspace", "\u{2009}"), ("nobreakspace", "\u{a0}"), ("space", " "), ("lbrack", "["), ("rbrack", "]"), ("slash", "/"), ("hrulefill", "────"), ("dotfill", "……"), ("lq", "‘"), ("rq", "’"),
    ("maru", "○"), ("bigskipamount", ""), ("Box", "□"), ("square", "□"), ("blacksquare", "■"), ("kome", "※"), ("textordmasculine", "º"), ("textsection", "§"), ("textparagraph", "¶"), ("colon", ":"),
];
// 環境の名前としても使える書体の命令
const FONTS: &[&str] = &["em", "bf", "bfseries", "it", "itshape", "tt", "ttfamily", "sf", "sffamily", "sc", "scshape", "sl", "slshape", "gt", "gtfamily", "mc", "mcfamily", "tiny", "LARGE", "huge", "Huge", "centering"];
const COLORS: &[(&str, [u8; 3])] = &[("black", [0, 0, 0]), ("white", [255, 255, 255]), ("red", [255, 0, 0]), ("green", [0, 255, 0]), ("blue", [0, 0, 255]), ("cyan", [0, 255, 255]), ("magenta", [255, 0, 255]), ("yellow", [255, 255, 0]), ("gray", [128, 128, 128]),
    ("lightgray", [191, 191, 191]), ("darkgray", [64, 64, 64]), ("brown", [191, 128, 64]), ("lime", [191, 255, 0]), ("olive", [128, 128, 0]), ("orange", [255, 128, 0]), ("pink", [255, 191, 191]), ("purple", [191, 0, 64]), ("teal", [0, 128, 128]), ("violet", [128, 0, 128])];

fn wide(c: char) -> bool { matches!(c as u32, 0x2E80..=0x9FFF | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFFEF | 0x20000..=0x3FFFF) }   // 全角の字 (漢字・仮名・全角の記号) か
fn esc(s: &str) -> String { let mut o = String::with_capacity(s.len()); for c in s.chars() { esc_c(&mut o, c); } o }   // HTML の特別な字を置き換える
fn esc_c(o: &mut String, c: char) { match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), '\0'..='\u{8}' | '\u{b}'..='\u{1f}' => {} _ => o.push(c) } }   // 1 字を置き換えて足す
fn roman(mut n: i64) -> String {   // ローマ数字 (範囲の外は数字のまま)
    const R: [(i64, &str); 13] = [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")];
    if !(0..5000).contains(&n) { return n.to_string(); }
    let mut o = String::new();
    for (v, s) in R { while n >= v { o.push_str(s); n -= v; } }
    o
}
fn alph(n: i64) -> String { if (1..=26).contains(&n) { ((b'a' + n as u8 - 1) as char).to_string() } else { n.to_string() } }   // a〜z の番号 (範囲の外は数字のまま)
fn strip_tags(s: &str) -> String { let mut o = String::new(); let mut t = false; for c in s.chars() { match c { '<' => t = true, '>' => t = false, _ if !t => o.push(c), _ => {} } } o }   // HTML のタグを外す

// 注釈 (%) を外す (逐語の環境の中は残す)
fn uncomment(s: &str) -> Vec<char> {
    let s: Vec<char> = s.replace("\r\n", "\n").replace('\r', "\n").chars().collect();
    let (mut o, mut i): (Vec<char>, usize) = (Vec::with_capacity(s.len()), 0);
    while i < s.len() {
        match s[i] {
            '\\' if s[i..].starts_with(&['\\', 'b', 'e', 'g', 'i', 'n', '{']) => {
                let e = s[i..].iter().position(|c| *c == '}').map_or(s.len(), |k| i + k + 1);
                let n = text(s.get(i + 7..e - 1).unwrap_or(&[]));
                if is_verbatim(&n) {
                    let end: Vec<char> = format!("\\end{{{n}}}").chars().collect();
                    let k = s[e..].windows(end.len()).position(|w| w == end).map_or(s.len(), |k| e + k + end.len());
                    o.extend_from_slice(&s[i..k]);
                    i = k;
                } else { o.extend_from_slice(&s[i..e]); i = e; }
            }
            '\\' if s[i..].starts_with(&['\\', 'v', 'e', 'r', 'b']) && !s.get(i + 5).is_some_and(|c| c.is_ascii_alphabetic()) => {
                let q = i + 5 + (s.get(i + 5) == Some(&'*')) as usize;
                let d = s.get(q).copied().unwrap_or(' ');
                let k = s.get(q + 1..).and_then(|r| r.iter().position(|c| *c == d || *c == '\n')).map_or(s.len(), |k| q + k + 2);
                o.extend_from_slice(&s[i..k.min(s.len())]);
                i = k;
            }
            '\\' => { o.push('\\'); if let Some(c) = s.get(i + 1) { o.push(*c); } i += 2; }
            '%' => {
                while i < s.len() && s[i] != '\n' { i += 1; }
                // 行の終わりと、次の行の頭の空白まで飛ばす。空の行は段落の切れ目なので残す
                let blank = o.iter().rev().take_while(|c| **c != '\n').all(|c| *c == ' ' || *c == '\t');
                i += 1;
                while i < s.len() && (s[i] == ' ' || s[i] == '\t') { i += 1; }
                if !blank && s.get(i) == Some(&'\n') { o.push('\n'); }
            }
            c => { o.push(c); i += 1; }
        }
    }
    o
}
fn is_verbatim(n: &str) -> bool { matches!(n.trim_end_matches('*'), "verbatim" | "Verbatim" | "lstlisting" | "minted" | "alltt" | "comment" | "BVerbatim" | "LVerbatim" | "verbatimtab") }   // 中身をそのまま出す環境か

pub fn convert(main: &str, files: &HashMap<String, String>) -> Doc {   // LaTeX の文書を HTML にする (番号と参照のために 2 回読む)
    let math = Math::new();
    let mut a = Tex::new(files, &math, Known::default());
    a.run(main);
    let known = std::mem::take(&mut a.found);
    let mut b = Tex::new(files, &math, known);
    b.run(main);
    b.finish()
}

impl<'a> Tex<'a> {
    fn new(files: &'a HashMap<String, String>, math: &'a Math, known: Known) -> Tex<'a> {   // 読み始める前の状態を作る
        Tex { files, math, src: Vec::new(), out: String::new(), open: None, para: false, last: ' ', st: Style::default(), align: "", groups: Vec::new(), macros: HashMap::new(), envs: HashMap::new(), theorems: HashMap::new(),
            ifs: HashMap::new(), colors: HashMap::new(), counters: HashMap::new(), within: HashMap::new(), lists: Vec::new(), notes: Vec::new(), known, found: Known::default(), cur_ref: String::new(), ids: 0, doc: Doc::default(),
            needs: BTreeSet::new(), unknown: BTreeMap::new(), expands: 0, depth: 0, book: false, ja: false, appendix: false, title: [None, None, None], subeq: None, float: "" }
    }
    fn run(&mut self, main: &str) {   // 文書を読む (\begin{document} があれば、前書きは命令の決まりだけ読む)
        let s = uncomment(main.trim_start_matches('\u{feff}'));
        self.ja = main.chars().filter(|c| wide(*c)).take(20).count() >= 10;
        let t = text(&s);
        let at = t.find("\\begin{document}").filter(|i| t[..*i].contains("\\documentclass") || t[..*i].contains("\\documentstyle") || t[..*i].contains("\\usepackage") || t[..*i].trim().is_empty());
        if let Some(i) = at {
            // 前書き: 命令の決まりだけ読み、出たものは捨てる
            self.push(&t[..i]);
            self.go();
            self.reset_out();
            self.groups.clear();
            self.st = Style::default();
            self.align = "";
            let body = &t[i + 16..];
            self.src.clear();
            self.push(&body[..body.rfind("\\end{document}").unwrap_or(body.len())]);
        } else { self.push(&t); }
        self.go();
        while let Some(g) = self.groups.pop() { self.par(); self.out.push_str(&g.close); }
        self.par();
        self.flush_notes();
    }
    fn reset_out(&mut self) { self.out.clear(); self.open = None; self.para = false; self.last = ' '; self.notes.clear(); }   // 出力を空に戻す
    fn finish(mut self) -> Doc {   // 結果をまとめる (知らない命令は多く出た順)
        self.doc.html = std::mem::take(&mut self.out);
        self.doc.needs = self.needs.into_iter().collect();
        let mut u: Vec<_> = self.unknown.into_iter().collect();
        u.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        self.doc.unknown = u.into_iter().map(|x| x.0).collect();
        self.doc
    }
    fn push(&mut self, s: &str) { self.src.extend(s.chars().rev()); }   // s を残りの文字の先頭に足す (次に読まれる)
    fn push_c(&mut self, s: &[char]) { self.src.extend(s.iter().rev()); }   // push と同じ (字の並びで渡す)

    // ── 出す ──
    fn span(&mut self) {   // 今の書体の span にする
        let same = match &self.open { Some(o) => *o == self.st, None => self.st == Style::default() };
        if same { return; }   // 変わらないときは写しを作らない (字ごとに呼ぶ)
        let want = if self.st == Style::default() { None } else { Some(self.st.clone()) };
        if self.open.take().is_some() { self.out.push_str("</span>"); }
        if let Some(s) = want {
            let mut c = Vec::new();
            for (on, n) in [(s.b, "b"), (s.i, "i"), (s.tt, "tt"), (s.sf, "sf"), (s.sc, "sc"), (s.gt, "gt"), (s.ul, "ul"), (s.st, "st")] { if on { c.push(format!("tx-{n}")); } }
            if s.size != 0 { c.push(format!("tx-z{}", if s.size < 0 { format!("m{}", -s.size) } else { s.size.to_string() })); }
            if s.shift != 0 { c.push(if s.shift > 0 { "tx-sup" } else { "tx-sub" }.into()); }
            let mut css = String::new();
            if let Some(k) = &s.color { css.push_str(&format!("color:{k};")); }
            if let Some(k) = &s.bg { css.push_str(&format!("background-color:{k};")); }
            let _ = write!(self.out, "<span class=\"{}\"{}>", c.join(" "), if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") });
            self.open = Some(s);
        }
    }
    fn unspan(&mut self) { if self.open.take().is_some() { self.out.push_str("</span>"); } }   // 開いている span を閉じる
    fn begin_par(&mut self) {   // 段落の中でなければ段落を始める
        if !self.para {
            let _ = write!(self.out, "<p{}>", if self.align.is_empty() { String::new() } else { format!(" class=\"tx-{}\"", self.align) });
            self.para = true;
            self.last = ' ';
        }
    }
    fn chr(&mut self, c: char) {   // 本文の字を 1 つ出す (続く空白は 1 つに)
        if c == ' ' && (self.last == ' ' || !self.para) { return; }
        self.begin_par();
        self.span();
        esc_c(&mut self.out, c);
        self.last = c;
    }
    fn txt(&mut self, s: &str) { for c in s.chars() { if c == ' ' { self.chr(' ') } else { self.begin_par(); self.span(); esc_c(&mut self.out, c); self.last = c; } } }   // 文字の並びを本文に出す
    fn raw(&mut self, s: &str) { self.begin_par(); self.span(); self.out.push_str(s); self.last = 'x'; }   // 行の中の HTML
    fn par(&mut self) {   // 段落を閉じる
        self.unspan();
        if self.para {
            self.out.push_str("</p>\n");
            self.para = false;
        }
        self.last = ' ';
    }
    fn block(&mut self, s: &str) { self.par(); self.out.push_str(s); }   // 段落を閉じて、塊の HTML を出す

    // ── 読む ──
    fn space(&mut self) { while self.src.last().is_some_and(|c| c.is_whitespace()) { self.src.pop(); } }
    fn space1(&mut self) {   // 命令の後の空白 (空の行は段落の切れ目なので残す)
        let mut nl = 0;
        for c in self.src.iter().rev() { if *c == '\n' { nl += 1; } else if !c.is_whitespace() { break; } }
        if nl >= 2 { while self.src.last().is_some_and(|c| *c == ' ' || *c == '\t') { self.src.pop(); } } else { self.space(); }
    }
    fn star(&mut self) -> bool { if self.src.last() == Some(&'*') { self.src.pop(); true } else { false } }   // 次が * なら読み捨てて true
    fn name(&mut self) -> String {   // \ の後の名前
        let mut n = String::new();
        while let Some(&c) = self.src.last() { if c.is_ascii_alphabetic() || c == '@' { n.push(c); self.src.pop(); } else { break; } }
        if n.is_empty() && let Some(c) = self.src.pop() { n.push(c); }
        n
    }
    fn arg(&mut self) -> String {   // { } の引数 (無ければ 1 字か 1 つの命令)
        self.space();
        match self.src.last() {
            None => String::new(),
            Some('{') => {
                self.src.pop();
                let (mut d, mut o) = (1, String::new());
                while let Some(c) = self.src.pop() {
                    match c {
                        '\\' => { o.push(c); if let Some(e) = self.src.pop() { o.push(e); } continue; }
                        '{' => d += 1,
                        '}' => { d -= 1; if d == 0 { return o; } }
                        _ => {}
                    }
                    o.push(c);
                }
                o
            }
            Some('\\') => { self.src.pop(); let n = self.name(); format!("\\{n}") }
            Some('}') => String::new(),
            Some(_) => self.src.pop().map_or_default(String::from),
        }
    }
    fn opt(&mut self) -> Option<String> {   // [ ] の引数
        let at = self.src.len();
        let mut k = at;
        while k > 0 && self.src[k - 1].is_whitespace() { k -= 1; }
        if k == 0 || self.src[k - 1] != '[' { return None; }
        self.src.truncate(k - 1);
        let (mut d, mut o) = (0i32, String::new());
        while let Some(c) = self.src.pop() {
            match c { '\\' => { o.push(c); if let Some(e) = self.src.pop() { o.push(e); } continue; } '{' => d += 1, '}' => d -= 1, ']' if d <= 0 => return Some(o), _ => {} }
            o.push(c);
            if o.len() > 20000 { break; }
        }
        self.push(&o);   // 閉じていない [ はただの文字
        self.chr('[');
        None
    }
    fn until(&mut self, end: &str) -> String {   // end までの生の文字 (end は捨てる)
        let e: Vec<char> = end.chars().rev().collect();
        let n = e.len();
        let mut i = self.src.len();
        while i >= n { if self.src[i - n..i] == e[..] { break; } i -= 1; }
        let cut = if i >= n { i } else { 0 };
        let o: String = self.src[cut..].iter().rev().collect();
        self.src.truncate(i.saturating_sub(n));
        o
    }
    fn body(&mut self, env: &str) -> String {   // \begin{env} の後から、対の \end{env} まで
        let (b, e) = (format!("\\begin{{{env}}}"), format!("\\end{{{env}}}"));
        let (mut o, mut d) = (String::new(), 1);
        loop {
            let s = self.until(&e);
            d += s.matches(&b).count();
            o.push_str(&s);
            d -= 1;
            if d == 0 || self.src.is_empty() { return o; }
            o.push_str(&e);
        }
    }
    // 別に読んで HTML にする (表のセル・脚注・見出しなど)。段落 1 つだけなら <p> を外す
    fn sub(&mut self, s: &str) -> String {
        if self.depth >= MAX_DEPTH { return esc(s); }
        self.depth += 1;
        let src = std::mem::replace(&mut self.src, s.chars().rev().collect());
        let out = std::mem::take(&mut self.out);
        let keep = (self.open.take(), self.para, self.last, self.st.clone(), self.align, std::mem::take(&mut self.groups), std::mem::take(&mut self.lists));
        (self.para, self.last, self.align) = (false, ' ', "");
        self.st = Style::default();
        self.go();
        while let Some(g) = self.groups.pop() { self.par(); self.out.push_str(&g.close); }
        self.par();
        let h = std::mem::replace(&mut self.out, out);
        self.src = src;
        (self.open, self.para, self.last, self.st, self.align, self.groups, self.lists) = keep;
        self.depth -= 1;
        let t = h.trim();
        match t.strip_prefix("<p>").and_then(|t| t.strip_suffix("</p>")) { Some(i) if !i.contains("<p") && !i.contains("</p>") => i.to_string(), _ => t.to_string() }
    }

    fn go(&mut self) {   // 残りの文字を読み切る (出力か命令の開きが多すぎれば打ち切る)
        while let Some(c) = self.src.pop() {
            if self.out.len() > MAX_OUT || self.expands > MAX_EXPAND { self.doc.flags |= 4; self.src.clear(); return; }
            match c {
                '\\' => { let n = self.name(); self.command(&n); }
                '{' => { self.groups.push(Group { style: self.st.clone(), align: self.align, env: None, close: String::new() }); }
                '}' => { if self.groups.last().is_some_and(|g| g.env.is_none()) { self.pop_group(); } }
                '$' => { if self.src.last() == Some(&'$') { self.src.pop(); let s = self.math_until("$$"); self.display(&s, ""); } else { let s = self.math_until("$"); self.inline_math(&s); } }
                '~' => self.txt("\u{a0}"),
                '&' => self.txt(" "),
                '\n' | ' ' | '\t' | '\r' => {
                    let mut nl = (c == '\n') as usize;
                    while let Some(&d) = self.src.last() { if !d.is_whitespace() || d == '\u{3000}' { break; } if d == '\n' { nl += 1; } self.src.pop(); }
                    if nl >= 2 { self.par(); }
                    else if nl == 1 && wide(self.last) && self.src.last().is_some_and(|d| wide(*d)) { }   // 日本語の行の終わりは空白にしない
                    else { self.chr(' '); }
                }
                '`' | '\'' | '-' if !self.st.tt => {
                    let mut k = 1;
                    while self.src.last() == Some(&c) && k < if c == '-' { 3 } else { 2 } { self.src.pop(); k += 1; }
                    self.txt(match (c, k) { ('`', 1) => "‘", ('`', _) => "“", ('\'', 1) => "’", ('\'', _) => "”", ('-', 1) => "-", ('-', 2) => "–", _ => "—" });
                }
                '#' => {}
                _ => { self.begin_par(); self.span(); esc_c(&mut self.out, c); self.last = c; }
            }
        }
    }
    fn pop_group(&mut self) {   // { } の組を閉じて、書体と揃えを戻す
        if let Some(g) = self.groups.pop() {
            if !g.close.is_empty() { if g.close.starts_with('<') { self.unspan(); } let c = g.close; self.out.push_str(&c); }
            self.st = g.style;
            if !self.para || g.env.is_some() { self.align = g.align; }
        }
    }
    // 書体を変えて引数を出す
    fn styled(&mut self, f: impl Fn(&mut Style)) {
        self.space();
        self.groups.push(Group { style: self.st.clone(), align: self.align, env: None, close: String::new() });
        f(&mut self.st);
        if self.src.last() == Some(&'{') { self.src.pop(); } else { let a = self.arg(); self.push("}"); self.push(&a); }
    }

    // ── 数式 ──
    fn math_until(&mut self, end: &str) -> String {
        let (e, mut o, mut d) = (end.chars().collect::<Vec<_>>(), String::new(), 0i32);
        while let Some(c) = self.src.pop() {
            if c == '\\' {
                if e[0] == '\\' && self.src.last() == Some(&e[1]) { self.src.pop(); return o; }
                o.push(c);
                if let Some(x) = self.src.pop() { o.push(x); }
                continue;
            }
            if c == '{' { d += 1; } else if c == '}' { d -= 1; }
            if e[0] == '$' && c == '$' && d <= 0 && (e.len() == 1 || self.src.last() == Some(&'$')) { if e.len() == 2 { self.src.pop(); } return o; }
            o.push(c);
            if c == '\n' && self.src.last() == Some(&'\n') && e.len() == 1 { return o; }   // 閉じていない $
        }
        o
    }
    fn expand(&mut self, s: &str) -> String {   // 文書の中で決めた命令を開く (数式用)
        let keep = std::mem::replace(&mut self.src, s.chars().rev().collect());
        let mut o = String::new();
        let mut n = 0;
        while let Some(c) = self.src.pop() {
            if c != '\\' { o.push(c); continue; }
            let name = self.name();
            if n < 5000 && o.len() < 2_000_000 && let Some(m) = self.macros.get(&name).cloned() { n += 1; self.expands += 1; let b = self.fill(&m); self.push_c(&b); if self.src.len() > 4_000_000 { break; } continue; }
            if let Some(i) = name.strip_prefix("if").filter(|_| name == "iffalse" || self.ifs.contains_key(&name)) { let on = name != "iffalse" && self.ifs[&format!("if{i}")]; self.cond(on); continue; }
            o.push('\\');
            o.push_str(&name);
            // 名前の後の字が英字なら離す (開いた中身の続きのため)
            if name.chars().all(|c| c.is_ascii_alphabetic()) && self.src.last().is_some_and(|c| c.is_ascii_alphabetic()) { o.push(' '); }
        }
        self.src = keep;
        o
    }
    fn inline_math(&mut self, s: &str) {   // 行の中の数式を MathML にする (読めなければ元の文)
        if s.trim().is_empty() { return; }
        let t = self.expand(s);
        let t = math::tidy(&t.chars().collect::<Vec<_>>(), 0);
        let h = match self.math.convert(&t, false) { Some(h) => h, None => { self.doc.flags |= 2; format!("<code class=\"tx-src\">{}</code>", esc(s.trim())) } };
        self.raw(&h);
    }
    // 別の行の数式。env は環境の名前 (空は番号なし)
    fn display(&mut self, s: &str, env: &str) {
        let t: Vec<char> = self.expand(s).chars().collect();
        let base = env.trim_end_matches('*');
        let star = env.is_empty() || env.ends_with('*') || matches!(base, "displaymath" | "math");
        let rows = matches!(base, "align" | "eqnarray" | "gather" | "alignat" | "flalign" | "xalignat");
        let t = if matches!(base, "alignat" | "xalignat") { t[arg_end(&t, 0)..].to_vec() } else { t };
        let mut ids = String::new();
        let mut one = |me: &mut Self, r: &[char], count: bool| -> (Vec<char>, Option<String>) {   // 1 行の \label・\tag・\notag を取り出し、番号を決める
            let (mut o, mut i, mut tag, mut no, mut labels) = (Vec::new(), 0, None, false, Vec::new());
            while i < r.len() {
                if r[i] == '\\' {
                    let e = name_end(r, i + 1);
                    match text(&r[i + 1..e]).as_str() {
                        "label" => { let z = arg_end(r, e); labels.push(text(&r[e..z]).trim().trim_matches(|c| c == '{' || c == '}').to_string()); i = z; continue; }
                        "tag" => { let st = r.get(e) == Some(&'*'); let z = arg_end(r, e + st as usize); let v = text(&r[(e + st as usize).min(z)..z]).trim().trim_start_matches('{').trim_end_matches('}').to_string(); tag = Some((v, st)); i = z; continue; }
                        "notag" | "nonumber" => { no = true; i = e; continue; }
                        "eqno" | "leqno" => { let v = text(&r[e..]).trim().to_string(); tag = Some((v, true)); break; }
                        _ => {}
                    }
                    let k = if e == i + 1 { (i + 2).min(r.len()) } else { e };
                    o.extend_from_slice(&r[i..k]);
                    i = k;
                    continue;
                }
                o.push(r[i]);
                i += 1;
            }
            let n = match tag {
                Some((v, st)) => { me.cur_ref = v.clone(); Some(if st { v } else { format!("({v})") }) }
                None if count && !no => { me.step("equation"); let v = me.the_eq(); me.cur_ref = v.clone(); Some(format!("({v})")) }
                None => None,
            };
            for l in labels { ids.push_str(&me.label(&l)); }
            (o, n)
        };
        let put_tag = |s: String, n: &Option<String>| match n { Some(n) => format!("{s}\\tag*{{{}}}", n.replace('$', "")), None => s };
        let tex = if rows {
            let mut v = Vec::new();
            for r in split_top(&t, false) {
                if r.iter().all(|c| c.is_whitespace()) { continue; }
                let (r, n) = one(self, &r, !star);
                let r = if base == "eqnarray" { math::eqnarray_row(&r) } else { text(&r) };
                v.push(put_tag(math::tidy(&r.chars().collect::<Vec<_>>(), 0), &n));
            }
            let e = if base == "gather" { "gather*" } else { "align*" };
            format!("\\begin{{{e}}}{}\\end{{{e}}}", v.join("\\\\"))
        } else {
            let (r, n) = one(self, &t, !star);
            let b = math::tidy(&r, 0);
            let b = if base == "multline" { format!("\\begin{{gathered}}{b}\\end{{gathered}}") } else if split_top(&r, false).len() > 1 { format!("\\begin{{aligned}}{b}\\end{{aligned}}") } else { b };
            put_tag(b, &n)
        };
        let h = match self.math.convert(&tex, true) { Some(h) => h, None => { self.doc.flags |= 2; format!("<pre class=\"tx-src\">{}</pre>", esc(s.trim())) } };
        // 段落の途中の数式の後は、同じ段落の続き (字下げしない)
        let cont = self.para;
        self.par();
        let _ = writeln!(self.out, "{ids}<div class=\"tx-math\">{h}</div>");
        if cont { self.space1(); if !self.src.is_empty() && self.src.last() != Some(&'\n') { self.out.push_str("<p class=\"tx-cont\">"); self.para = true; } }
    }

    // ── 数 ──
    fn num(&self, c: &str) -> i64 { self.counters.get(c).copied().unwrap_or(0) }
    fn step(&mut self, c: &str) {   // 番号を 1 進め、下の番号を 0 に戻す
        *self.counters.entry(c.to_string()).or_insert(0) += 1;
        // 下の数を 0 に戻す
        let under = |c: &str| -> &'static [&'static str] { match c { "chapter" => &["section", "subsection", "subsubsection", "figure", "table", "equation", "footnote"], "section" => &["subsection", "subsubsection"], "subsection" => &["subsubsection"], _ => &[] } };
        for u in under(c) { if self.book || c != "chapter" || u.contains("section") { self.counters.insert(u.to_string(), 0); } }
        let kids: Vec<String> = self.within.iter().filter(|w| w.1 == c).map(|w| w.0.clone()).collect();
        for k in kids { self.counters.insert(k, 0); }
    }
    fn the(&mut self, c: &str) -> String {   // \the… の番号の文字
        if let Some(m) = self.macros.get(&format!("the{c}")).cloned() && self.depth < 8 { let s = text(&m.body); return strip_tags(&self.sub(&s)); }
        let n = self.num(c);
        let up = |me: &mut Self, p: &str| { let t = me.the(p); if t.is_empty() || t == "0" { String::new() } else { t + "." } };
        if let Some(p) = self.within.get(c).cloned() && p != c && self.depth < 8 { self.depth += 1; let t = up(self, &p); self.depth -= 1; return format!("{t}{n}"); }
        match c {
            "part" => roman(n).to_uppercase(),
            "chapter" => if self.appendix { alph(n).to_uppercase() } else { n.to_string() },
            "section" => if self.book { let t = up(self, "chapter"); format!("{t}{n}") } else if self.appendix { alph(n).to_uppercase() } else { n.to_string() },
            "subsection" => format!("{}.{n}", self.the("section")),
            "subsubsection" => format!("{}.{n}", self.the("subsection")),
            "figure" | "table" | "equation" if self.book => { let t = up(self, "chapter"); format!("{t}{n}") }
            _ => n.to_string(),
        }
    }
    fn the_eq(&mut self) -> String { match &self.subeq { Some(p) => format!("{p}{}", alph(self.num("equation"))), None => self.the("equation") } }   // 今の数式の番号 (subequations の中は英字を付ける)
    fn label(&mut self, l: &str) -> String {   // \label の番号を控え、飛び先の印を返す
        self.ids += 1;
        let id = self.known.labels.get(l).map_or(self.ids, |k| k.1);
        self.found.labels.insert(l.to_string(), (self.cur_ref.clone(), self.ids));
        format!("<span id=\"tex-{id}\"></span>")
    }
    fn link(&mut self, l: &str, t: Option<String>, paren: bool) {   // \ref などの参照を出す (番号が分からなければ ??)
        let (n, id) = self.known.labels.get(l.trim()).cloned().unwrap_or_else(|| ("??".into(), 0));
        let n = t.unwrap_or_else(|| esc(&n));
        let n = if paren { format!("({n})") } else { n };
        self.raw(&if id > 0 { format!("<a href=\"#tex-{id}\">{n}</a>") } else { n });
        self.last = 'x';
    }

    // ── 命令 ──
    fn fill(&mut self, m: &Macro) -> Vec<char> {   // 命令の引数を読み、中身に入れる
        let mut a: Vec<String> = Vec::new();
        if !m.delims.is_empty() {
            if !m.delims[0].is_empty() { let n = m.delims[0].chars().count(); let l = self.src.len(); self.src.truncate(l.saturating_sub(n)); }
            for i in 0..m.args { let d = m.delims.get(i + 1).cloned().unwrap_or_default(); if d.is_empty() { a.push(self.arg()); } else { let v = self.until(&d); a.push(v); } }
        } else {
            if m.args == 0 { self.space1(); }
            if let Some(d) = &m.opt { let v = self.opt().unwrap_or_else(|| d.clone()); a.push(v); }
            while a.len() < m.args { a.push(self.arg()); }
        }
        let (mut o, mut i) = (Vec::with_capacity(m.body.len()), 0);
        while i < m.body.len() {
            if m.body[i] == '#' && let Some(d) = m.body.get(i + 1) {
                if let Some(k) = d.to_digit(10) { if let Some(v) = a.get((k as usize).wrapping_sub(1)) { if o.len() < 20_000_000 { o.extend(v.chars()); } }   /* 【追加】#1 を並べた定義に長い引数を渡すと際限なく膨らみ、メモリが尽きて止まった (超えた分はもともと展開の上限で打ち切る) */ i += 2; continue; }
                if *d == '#' { o.push('#'); i += 2; continue; }
            }
            o.push(m.body[i]);
            i += 1;
        }
        self.expands += o.len() / 50;
        // 名前の後の空白を飛ばしたので、英字の命令で終わるときは離す
        if o.len() > 1 && self.src.last().is_some_and(|c| c.is_ascii_alphabetic()) && o.iter().rposition(|c| *c == '\\').is_some_and(|p| p + 1 < o.len() && o[p + 1..].iter().all(|c| c.is_ascii_alphabetic())) { o.push(' '); }
        o
    }
    fn cond(&mut self, on: bool) {   // \if… の後: 選んだ側だけ残す
        let (mut d, mut yes, mut no, mut second) = (0, String::new(), String::new(), false);
        while let Some(c) = self.src.pop() {
            if c == '\\' {
                let n = self.name();
                if n.starts_with("if") && n != "iff" && n != "ifthenelse" { d += 1; }
                if n == "fi" { if d == 0 { break; } d -= 1; }
                if n == "else" && d == 0 { second = true; self.space1(); continue; }
                let o = if second { &mut no } else { &mut yes };
                o.push('\\');
                o.push_str(&n);
                continue;
            }
            if second { no.push(c) } else { yes.push(c) }
        }
        let s = if on { yes } else { no };
        self.push(&s);
    }
    fn read_macro(&mut self, keep: bool) {   // \newcommand の形
        self.star();
        let n = self.arg();
        let n = n.trim().trim_start_matches('\\').to_string();
        let args = self.opt().and_then(|a| a.trim().parse().ok()).unwrap_or(0usize).min(9);
        let opt = self.opt();
        let body = self.arg();
        if n.is_empty() || keep && (self.macros.contains_key(&n)) { return; }
        self.macros.insert(n, Macro { args, opt, body: body.chars().collect(), delims: Vec::new() });
    }
    fn color(&self, model: Option<&str>, v: &str) -> Option<String> {   // 色の指定 (モデルと値、または名前) を CSS の色に
        let v = v.trim();
        if let Some(m) = model {
            let n: Vec<f64> = v.split(',').filter_map(|t| t.trim().parse().ok()).collect();
            let b = |x: f64| (x.clamp(0.0, 1.0) * 255.0).round() as u8;
            return match (m.trim(), n.len()) {
                ("rgb", 3) => Some(format!("#{:02x}{:02x}{:02x}", b(n[0]), b(n[1]), b(n[2]))),
                ("RGB", 3) => Some(format!("#{:02x}{:02x}{:02x}", n[0] as u8, n[1] as u8, n[2] as u8)),
                ("gray", 1) => Some(format!("#{0:02x}{0:02x}{0:02x}", b(n[0]))),
                ("cmyk", 4) => { let f = |c: f64| b((1.0 - c) * (1.0 - n[3])); Some(format!("#{:02x}{:02x}{:02x}", f(n[0]), f(n[1]), f(n[2]))) }
                ("HTML", _) if v.len() == 6 && v.bytes().all(|c| c.is_ascii_hexdigit()) => Some(format!("#{v}")),
                _ => None,
            };
        }
        let get = |k: &str| -> Option<[u8; 3]> {
            if let Some(h) = self.colors.get(k) { let p = |i: usize| u8::from_str_radix(h.get(i..i + 2)?, 16).ok(); return Some([p(1)?, p(3)?, p(5)?]); }
            COLORS.iter().find(|c| c.0.eq_ignore_ascii_case(k)).map(|c| c.1)
        };
        let mut it = v.split('!');
        let mut c = get(it.next()?.trim())?;
        while let Some(p) = it.next() {
            let p: f64 = p.trim().parse::<f64>().ok()?.clamp(0.0, 100.0) / 100.0;
            let o = match it.next() { Some(k) => get(k.trim())?, None => [255, 255, 255] };
            for i in 0..3 { c[i] = (c[i] as f64 * p + o[i] as f64 * (1.0 - p)).round() as u8; }
        }
        Some(format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]))
    }
    fn heading(&mut self, kind: &str) {   // 章・節の見出し (番号を進めて目次に足す)
        let star = self.star();
        let short = self.opt();
        let t = self.arg();
        let lv: u8 = match kind { "part" => 0, "chapter" => 1, "section" => 2, "subsection" => 3, "subsubsection" => 4, "paragraph" => 5, _ => 6 };
        let num = if star || lv > 4 { String::new() } else {
            self.step(kind);
            let n = self.the(kind);
            self.cur_ref = n.clone();
            match kind {
                "part" => if self.ja { format!("第{}部", self.num("part")) } else { format!("Part {n}") },
                "chapter" if self.ja => if self.appendix { format!("付録{n}") } else { format!("第{n}章") },
                "chapter" => format!("{} {n}", if self.appendix { "Appendix" } else { "Chapter" }),
                _ => n,
            }
        };
        let h = self.sub(&t);
        let h = h.replace("<p>", "").replace("</p>", " ");
        self.par();
        self.ids += 1;
        let id = self.ids;
        if lv >= 5 { self.space1(); self.begin_par(); let _ = write!(self.out, "<b class=\"tx-run\">{h}</b>\u{2003}"); return; }
        if !star { let s = match short { Some(s) => self.sub(&s), None => h.clone() }; self.found.toc.push((lv, num.clone(), strip_ids(&s), id)); }
        let e = match (lv, self.book) { (0, _) => 1, (1, _) => 2, (2, true) => 3, (2, false) => 2, (3, true) => 4, (3, false) => 3, (4, true) => 5, _ => 4 };
        let n = if num.is_empty() { String::new() } else { format!("<span class=\"tx-num\">{num}</span>") };
        let _ = writeln!(self.out, "<h{e} id=\"tex-{id}\" class=\"tx-h{lv}\">{n}{h}</h{e}>");
    }
    fn note(&mut self, s: &str, mark: Option<String>) -> String {   // 脚注。戻り値は本文の印
        let n = mark.unwrap_or_else(|| { self.step("footnote"); self.num("footnote").to_string() });
        let h = self.sub(s);
        self.ids += 1;
        let k = self.ids;
        self.notes.push(format!("<div class=\"tx-note\" id=\"texf-{k}\"><a href=\"#texr-{k}\"><sup>{0}</sup></a> {h}</div>", esc(&n)));
        format!("<sup id=\"texr-{k}\"><a href=\"#texf-{k}\">{}</a></sup>", esc(&n))
    }
    fn flush_notes(&mut self) {   // ためた脚注をまとめて出す
        if self.notes.is_empty() { return; }
        self.par();
        let s = std::mem::take(&mut self.notes).join("\n");
        let _ = writeln!(self.out, "<div class=\"tx-notes\">{s}</div>");
    }
    fn picture(&mut self, opt: &str, name: &str) {   // \includegraphics の図の置き場を出す (大きさの指定は CSS に)
        let k = self.doc.images.len();
        self.doc.images.push(name.trim().to_string());
        let mut css = String::new();
        for kv in opt.split(',') {
            let Some((a, b)) = kv.split_once('=') else { continue };
            let b = b.trim();
            let v = if let Some(p) = b.find("\\linewidth").or(b.find("\\textwidth")).or(b.find("\\columnwidth")).or(b.find("\\hsize")) { let f: f64 = b[..p].trim().parse().unwrap_or(1.0); format!("{}%", (f * 100.0).clamp(1.0, 100.0)) }
                else if let Some(v) = length(b) { format!("{v}pt") } else { continue };
            match a.trim() { "width" => css.push_str(&format!("width:{v};")), "height" | "totalheight" if !v.ends_with('%') => css.push_str(&format!("height:{v};")), _ => {} }
        }
        self.raw(&format!("<img src=\"tex-image:{k}\" alt=\"{}\" class=\"tx-img\"{}>", esc(name.trim()), if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") }));
    }
    fn figure_box(&mut self, what: &str) {   // 描けない図の枠
        self.doc.flags |= 1;
        let s = format!("<span class=\"tx-nofig\">{}</span>", esc(what));
        self.raw(&s);
    }
    fn include(&mut self, f: &str, ext: &str) -> Option<String> {   // \input などで読むファイルの中身 (まだ無ければ名前を控える)
        let f = f.trim().trim_matches('"').trim_start_matches("./").to_string();
        if f.is_empty() || f.contains('\\') { return None; }
        let name = if f.rsplit('/').next().is_some_and(|n| n.contains('.')) { f } else { format!("{f}{ext}") };
        self.expands += 200;
        match self.files.get(&name) { Some(s) => Some(s.clone()), None => { self.needs.insert(name); None } }
    }

    fn command(&mut self, n: &str) {   // 命令 1 つ (文書の中で決めた命令は開いて読み直す)
        self.expands += 1;
        if n.starts_with(|c: char| c.is_ascii_alphabetic()) || n.starts_with('@') {
            if let Some(m) = self.macros.get(n).cloned() {
                let b = self.fill(&m);
                if self.src.len() < 20_000_000 { self.push_c(&b); }
                return;
            }
        } else {
            match n {
                "\\" => { self.star(); self.opt(); if self.para { self.span(); self.out.push_str("<br>"); self.last = ' '; } }
                "(" => { let s = self.math_until("\\)"); self.inline_math(&s); }
                "[" => { let s = self.math_until("\\]"); self.display(&s, ""); }
                " " | "\n" | "\t" => self.txt("\u{a0}"),
                "," | ":" | ";" | "!" | ">" => if n != "!" { self.txt("\u{2009}") },
                "-" | "/" | "@" | ")" | "]" | "" => {}
                "'" | "`" | "^" | "\"" | "~" | "=" | "." => self.accent(n),
                _ => self.txt(n),   // \% \& \# \$ \_ \{ \}
            }
            return;
        }
        // 書体
        let set = |s: &mut Style, n: &str| -> bool {
            match n {
                "bf" | "bfseries" | "textbf" => s.b = true, "it" | "itshape" | "textit" | "sl" | "slshape" | "textsl" => s.i = true, "em" | "emph" => s.i = !s.i, "tt" | "ttfamily" | "texttt" => s.tt = true,
                "sf" | "sffamily" | "textsf" => s.sf = true, "sc" | "scshape" | "textsc" => s.sc = true, "gt" | "gtfamily" | "textgt" => s.gt = true, "mc" | "mcfamily" | "textmc" | "textrm" | "rmfamily" => { s.gt = false; s.sf = false; s.tt = false; }
                "rm" | "normalfont" | "textnormal" => { let c = s.color.clone(); let z = s.size; *s = Style { color: c, size: z, ..Style::default() }; }
                "mdseries" | "textmd" => s.b = false, "upshape" | "textup" => { s.i = false; s.sc = false; }
                "tiny" => s.size = -4, "scriptsize" => s.size = -3, "footnotesize" => s.size = -2, "small" => s.size = -1, "normalsize" => s.size = 0, "large" => s.size = 1, "Large" => s.size = 2, "LARGE" => s.size = 3, "huge" | "Huge" | "HUGE" => s.size = 4,
                "underline" | "uline" | "uwave" | "underbar" => s.ul = true, "sout" | "xout" => s.st = true, "textsuperscript" => s.shift = 1, "textsubscript" => s.shift = -1,
                _ => return false,
            }
            true
        };
        let takes = n.starts_with("text") || matches!(n, "emph" | "underline" | "uline" | "uwave" | "underbar" | "sout" | "xout");
        let mut probe = self.st.clone();
        if set(&mut probe, n) { if takes { self.styled(|s| { set(s, n); }); } else { self.space1(); self.st = probe; } return; }
        if let Some(c) = CHARS.iter().find(|c| c.0 == n) { self.space1(); self.txt(c.1); if self.src.last() == Some(&'{') && self.src.len() > 1 && self.src[self.src.len() - 2] == '}' { self.arg(); } return; }
        match n {
            "part" | "chapter" | "section" | "subsection" | "subsubsection" | "paragraph" | "subparagraph" => self.heading(n),
            "par" | "endgraf" => self.par(),
            "newline" | "linebreak" => { self.opt(); if self.para { self.span(); self.out.push_str("<br>"); self.last = ' '; } }
            "begin" => { let e = self.arg(); self.begin(e.trim()); }
            "end" => { let e = self.arg(); self.end(e.trim()); }
            "documentclass" | "documentstyle" => {
                let o = self.opt().unwrap_or_default();
                let c = self.arg();
                self.opt();
                let c = c.trim();
                self.book = c.contains("book") || c.contains("report") || o.split(',').any(|t| matches!(t.trim(), "book" | "report"));
                self.ja = self.ja || c.starts_with("js") || matches!(c, "jarticle" | "jreport" | "jbook" | "tarticle" | "treport" | "tbook" | "ujarticle" | "ujreport" | "ujbook" | "utarticle" | "jlreq") || c.starts_with("ltj") || c.starts_with("bxjs");
            }
            "newcommand" | "renewcommand" | "DeclareRobustCommand" => self.read_macro(false),
            "providecommand" => self.read_macro(true),
            "NewDocumentCommand" | "RenewDocumentCommand" | "DeclareDocumentCommand" => {
                let n = self.arg();
                let sp = self.arg();
                let body = self.arg();
                let args = sp.chars().filter(|c| matches!(c, 'm' | 'o' | 'O')).count().min(9);
                let opt = sp.trim().starts_with(['o', 'O']).then(String::new);
                self.macros.insert(n.trim().trim_start_matches('\\').to_string(), Macro { args, opt, body: body.chars().collect(), delims: Vec::new() });
            }
            "def" | "gdef" | "edef" | "xdef" => {
                self.space();
                if self.src.pop() != Some('\\') { return; }
                let name = self.name();
                let mut p = String::new();
                while let Some(&c) = self.src.last() { if c == '{' { break; } p.push(c); self.src.pop(); if p.len() > 200 { break; } }
                let body = self.arg();
                let args = p.matches('#').count().min(9);
                let mut d: Vec<String> = Vec::new();
                for (i, t) in p.split('#').enumerate() { d.push(if i == 0 { t.to_string() } else { t.chars().skip(1).collect() }); }
                let plain = d.iter().all(|t| t.trim().is_empty());
                self.macros.insert(name, Macro { args, opt: None, body: body.chars().collect(), delims: if plain { Vec::new() } else { d } });
            }
            "let" | "futurelet" => {
                self.space();
                if self.src.pop() != Some('\\') { return; }
                let a = self.name();
                self.space();
                if self.src.last() == Some(&'=') { self.src.pop(); self.space(); }
                let b = self.arg();
                if let Some(m) = b.strip_prefix('\\').and_then(|b| self.macros.get(b).cloned()) { self.macros.insert(a, m); }
                else if b != format!("\\{a}") { self.macros.insert(a, Macro { args: 0, opt: None, body: b.chars().collect(), delims: Vec::new() }); }
            }
            "DeclareMathOperator" => { let s = self.star(); let a = self.arg(); let b = self.arg(); self.macros.insert(a.trim().trim_start_matches('\\').to_string(), Macro { args: 0, opt: None, body: format!("\\operatorname{}{{{b}}}", if s { "*" } else { "" }).chars().collect(), delims: Vec::new() }); }
            "newenvironment" | "renewenvironment" => {
                self.star();
                let n = self.arg();
                let args = self.opt().and_then(|a| a.trim().parse().ok()).unwrap_or(0usize).min(9);
                let opt = self.opt();
                let (a, b) = (self.arg(), self.arg());
                self.envs.insert(n.trim().to_string(), (Macro { args, opt, body: a.chars().collect(), delims: Vec::new() }, b.chars().collect()));
            }
            "newtheorem" => {
                let star = self.star();
                let n = self.arg();
                let shared = self.opt();
                let t = self.arg();
                let within = self.opt();
                let c = if star { None } else { Some(shared.unwrap_or_else(|| n.clone())) };
                if let (Some(w), Some(c)) = (within, &c) { self.within.insert(c.clone(), w); }
                self.theorems.insert(n, Theorem { title: t, counter: c });
            }
            "numberwithin" | "counterwithin" => { self.star(); let a = self.arg(); let b = self.arg(); self.within.insert(a, b); }
            "newcounter" => { let a = self.arg(); let w = self.opt(); self.counters.insert(a.clone(), 0); if let Some(w) = w { self.within.insert(a, w); } }
            "setcounter" | "addtocounter" => { let a = self.arg(); let v = self.arg(); let v = self.value(&v); let e = self.counters.entry(a).or_insert(0); *e = if n == "setcounter" { v } else { e.saturating_add(v) }; }
            "stepcounter" | "refstepcounter" => { let a = self.arg(); self.step(&a); if n.starts_with("ref") { self.cur_ref = self.the(&a); } }
            "arabic" | "roman" | "Roman" | "alph" | "Alph" | "fnsymbol" | "value" | "kansuji" => {
                let a = self.arg();
                let v = self.num(a.trim());
                let t = match n { "roman" => roman(v), "Roman" => roman(v).to_uppercase(), "alph" => alph(v), "Alph" => alph(v).to_uppercase(), _ => v.to_string() };
                self.txt(&t);
            }
            "newif" => { self.space(); self.src.pop(); let a = self.name(); self.ifs.insert(a, false); }
            "iffalse" | "ifx" | "ifnum" | "ifdim" | "ifodd" | "ifmmode" | "ifcase" | "ifdefined" | "ifpdf" | "ifxetex" | "ifluatex" | "ifhmode" | "ifvmode" | "ifcat" | "if" => self.cond(false),
            "iftrue" | "ifptex" | "ifuptex" => self.cond(true),
            "else" => { self.push("\\iffalse "); let _ = self.name(); self.src.pop(); self.cond(false); }
            "fi" => self.space1(),
            _ if self.ifs.contains_key(n) => { let v = self.ifs[n]; self.space1(); self.cond(v); }
            _ if n.ends_with("true") && self.ifs.contains_key(&format!("if{}", &n[..n.len() - 4])) => { self.ifs.insert(format!("if{}", &n[..n.len() - 4]), true); }
            _ if n.ends_with("false") && self.ifs.contains_key(&format!("if{}", &n[..n.len() - 5])) => { self.ifs.insert(format!("if{}", &n[..n.len() - 5]), false); }
            "input" | "include" | "subfile" | "InputIfFileExists" => {
                let f = if self.src.last() == Some(&'{') || n == "include" { self.arg() } else { self.space(); let mut f = String::new(); while let Some(&c) = self.src.last() { if c.is_whitespace() || c == '\\' { break; } f.push(c); self.src.pop(); } f };
                if let Some(s) = self.include(&f, ".tex") {
                    let s = text(&uncomment(&s));
                    let s = match s.find("\\begin{document}") { Some(i) => { let b = &s[i + 16..]; b[..b.rfind("\\end{document}").unwrap_or(b.len())].to_string() } None => s };
                    if self.src.len() < 20_000_000 { self.push(&s); }
                }
            }
            "import" | "subimport" => { let d = self.arg(); let f = self.arg(); if let Some(s) = self.include(&format!("{}/{f}", d.trim_end_matches('/')), ".tex") { let s = text(&uncomment(&s)); if self.src.len() < 20_000_000 { self.push(&s); } } }
            "verb" => { self.star(); let Some(d) = self.src.pop() else { return }; let s = self.until(&d.to_string()); self.raw(&format!("<code>{}</code>", esc(&s))); }
            "lstinline" | "mintinline" => { self.opt(); if n == "mintinline" { self.arg(); } let s = if self.src.last() == Some(&'{') { self.arg() } else { let Some(d) = self.src.pop() else { return }; self.until(&d.to_string()) }; self.raw(&format!("<code>{}</code>", esc(&s))); }
            "lstinputlisting" | "verbatiminput" | "inputminted" => { self.opt(); if n == "inputminted" { self.arg(); } let f = self.arg(); if let Some(s) = self.include(&f, "") { self.block(&format!("<pre>{}</pre>\n", esc(&s))); } }
            "title" | "author" | "date" | "subtitle" | "institute" => { self.opt(); let a = self.arg(); match n { "title" => { self.title[0] = Some(a) } "author" => self.title[1] = Some(a), "date" => self.title[2] = Some(a), _ => {} } }
            "maketitle" => {
                let t = self.title.clone();
                let part = |me: &mut Self, s: &Option<String>| s.as_ref().map_or_default(|s| me.sub(&s.replace("\\and", "\\quad ")));
                let (a, b, c) = (part(self, &t[0]), part(self, &t[1]), part(self, &t[2]));
                self.par();
                self.doc.title = strip_tags(&a);
                let _ = write!(self.out, "<div class=\"tx-title\"><h1>{a}</h1>");
                if !b.is_empty() { let _ = write!(self.out, "<div>{b}</div>"); }
                if !c.is_empty() { let _ = write!(self.out, "<div>{c}</div>"); }
                self.out.push_str("</div>\n");
            }
            "thanks" => { let a = self.arg(); self.step("thanks"); let m = ["*", "†", "‡", "§", "¶", "‖"][(self.num("thanks") as usize - 1) % 6]; let h = self.note(&a, Some(m.into())); self.raw(&h); }
            "footnote" => { let m = self.opt(); let a = self.arg(); let h = self.note(&a, m); self.raw(&h); }
            "footnotemark" => { let m = self.opt().unwrap_or_else(|| { self.step("footnote"); self.num("footnote").to_string() }); self.raw(&format!("<sup>{}</sup>", esc(&m))); }
            "footnotetext" | "endnotetext" => { let m = self.opt().unwrap_or_else(|| self.num("footnote").to_string()); let a = self.arg(); self.note(&a, Some(m)); }
            "endnote" | "marginpar" | "marginnote" => { self.opt(); let a = self.arg(); let h = self.sub(&a); self.raw(&format!("<span class=\"tx-margin\">{h}</span>")); }
            "tableofcontents" => {
                let t = self.known.toc.clone();
                self.par();
                let _ = write!(self.out, "<div class=\"tx-toc\"><h2>{}</h2>", if self.ja { "目次" } else { "Contents" });
                let depth = if self.counters.contains_key("tocdepth") { self.num("tocdepth") + 1 } else if self.book { 3 } else { 4 };
                for (lv, n, h, id) in t { if lv as i64 <= depth { let _ = write!(self.out, "<div class=\"tx-t{lv}\"><a href=\"#tex-{id}\">{}{h}</a></div>", if n.is_empty() { String::new() } else { format!("{n}\u{2002}") }); } }
                self.out.push_str("</div>\n");
            }
            "listoffigures" | "listoftables" => {
                let f = n == "listoffigures";
                let t = self.known.figs.clone();
                self.par();
                let _ = write!(self.out, "<div class=\"tx-toc\"><h2>{}</h2>", match (f, self.ja) { (true, true) => "図目次", (false, true) => "表目次", (true, _) => "List of Figures", _ => "List of Tables" });
                for (k, n, h, id) in t { if k == f { let _ = write!(self.out, "<div><a href=\"#tex-{id}\">{n}\u{2002}{h}</a></div>"); } }
                self.out.push_str("</div>\n");
            }
            "label" => { let l = self.arg(); let h = self.label(&l); if self.para { self.span(); } self.out.push_str(&h); }
            "ref" | "autoref" | "cref" | "Cref" | "eqref" | "nameref" | "labelcref" => { self.star(); let l = self.arg(); for (i, l) in l.split(',').enumerate() { if i > 0 { self.txt(", "); } self.link(l, None, n == "eqref"); } }
            "pageref" => { self.arg(); self.txt("—"); }
            "hyperref" => { let l = self.opt(); let t = self.arg(); let h = self.sub(&t); match l { Some(l) => self.link(&l, Some(h), false), None => self.raw(&h) } }
            "hyperlink" | "hypertarget" => { self.arg(); let t = self.arg(); self.push(&t); }
            "url" | "path" | "nolinkurl" => { let u = self.arg(); let u = u.replace("\\%", "%").replace("\\#", "#").replace("\\_", "_").replace("\\&", "&"); if n == "url" && u.starts_with("http") { self.raw(&format!("<a href=\"{0}\">{0}</a>", esc(u.trim()))); } else { self.raw(&format!("<code>{}</code>", esc(&u))); } }
            "href" => { self.opt(); let u = self.arg(); let t = self.arg(); let h = self.sub(&t); let u = u.replace("\\%", "%").replace("\\#", "#").replace("\\_", "_").replace("\\&", "&"); if u.starts_with("http") || u.starts_with("mailto:") { self.raw(&format!("<a href=\"{}\">{h}</a>", esc(u.trim()))); } else { self.raw(&h); } }
            "cite" | "citep" | "citet" | "citealp" | "citealt" | "parencite" | "textcite" | "citen" | "citeauthor" | "citeyear" | "citenum" => {
                self.star();
                let a = self.opt();
                let b = self.opt();
                let (pre, post) = match (a, b) { (Some(a), Some(b)) => (Some(a), Some(b)), (a, _) => (None, a) };
                let k = self.arg();
                self.txt("[");
                if let Some(p) = pre.filter(|p| !p.is_empty()) { let h = self.sub(&p); self.raw(&(h + " ")); }
                for (i, k) in k.split(',').enumerate() {
                    if i > 0 { self.txt(", "); }
                    let k = k.trim();
                    match self.known.cites.get(k).cloned() { Some(v) => self.raw(&format!("<a href=\"#texb-{}\">{}</a>", anchor(k), esc(&v))), None => self.txt(k) }
                }
                if let Some(p) = post.filter(|p| !p.is_empty()) { let h = self.sub(&p); self.txt(", "); self.raw(&h); }
                self.txt("]");
            }
            "bibliography" | "printbibliography" => {
                if n == "bibliography" { self.arg(); } else { self.opt(); }
                if let Some(s) = self.include("\u{1}bbl", "") { let s = text(&uncomment(&s)); self.push(&s); }
            }
            "addbibresource" => { self.opt(); self.arg(); }
            "newblock" => self.txt(" "),
            "appendix" => { self.appendix = true; self.counters.insert(if self.book { "chapter" } else { "section" }.into(), 0); }
            "item" => self.item(),
            "caption" | "captionof" => {
                let star = self.star();
                let kind = if n == "captionof" { self.arg() } else { self.float.to_string() };
                self.opt();
                let a = self.arg();
                let fig = kind != "table";
                let h = { if !star { self.step(if fig { "figure" } else { "table" }); self.cur_ref = self.the(if fig { "figure" } else { "table" }); } self.sub(&a) };
                self.par();
                self.ids += 1;
                let id = self.ids;
                let n = if star { String::new() } else { format!("{}{}", match (fig, self.ja) { (true, true) => "図", (false, true) => "表", (true, _) => "Figure ", _ => "Table " }, self.cur_ref) };
                if !star { self.found.figs.push((fig, self.cur_ref.clone(), strip_ids(&h), id)); }
                let _ = writeln!(self.out, "<div class=\"tx-cap\" id=\"tex-{id}\">{}{h}</div>", if n.is_empty() { n } else { n + if self.ja { "\u{3000}" } else { ": " } });
            }
            "includegraphics" | "includepdf" | "includesvg" => { self.star(); let mut o = self.opt().unwrap_or_default(); if let Some(p) = self.opt() { o = p; } let f = self.arg(); self.picture(&o, &f); }
            "epsfig" | "psfig" => { let a = self.arg(); let f = a.split(',').find_map(|t| t.trim().strip_prefix("file=").or(t.trim().strip_prefix("figure="))).unwrap_or("").to_string(); if !f.is_empty() { self.picture(&a, &f); } }
            "epsfbox" => { self.opt(); let f = self.arg(); self.picture("", &f); }
            "centering" | "center" => { self.space1(); self.align = "c"; }
            "raggedright" | "flushleft" => { self.space1(); self.align = "l"; }
            "raggedleft" | "flushright" => { self.space1(); self.align = "r"; }
            "centerline" | "leftline" | "rightline" => { let a = self.arg(); let h = self.sub(&a); self.block(&format!("<p class=\"tx-{}\">{h}</p>\n", match n { "centerline" => "c", "rightline" => "r", _ => "l" })); }
            "color" => { let m = self.opt(); let v = self.arg(); self.space1(); if let Some(c) = self.color(m.as_deref(), &v) { self.st.color = Some(c); } }
            "textcolor" => { let m = self.opt(); let v = self.arg(); let c = self.color(m.as_deref(), &v); self.styled(|s| if c.is_some() { s.color.clone_from(&c) }); }
            "colorbox" => { let m = self.opt(); let v = self.arg(); let c = self.color(m.as_deref(), &v); self.styled(|s| s.bg.clone_from(&c)); }
            "fcolorbox" => { let m = self.opt(); self.arg(); let v = self.arg(); let c = self.color(m.as_deref(), &v); self.styled(|s| s.bg.clone_from(&c)); }
            "definecolor" | "providecolor" => { self.opt(); let a = self.arg(); let m = self.arg(); let v = self.arg(); if let Some(c) = self.color(Some(&m), &v) { self.colors.insert(a, c); } }
            "colorlet" => { let a = self.arg(); let v = self.arg(); if let Some(c) = self.color(None, &v) { self.colors.insert(a, c); } }
            "fbox" | "framebox" | "shadowbox" | "ovalbox" | "doublebox" | "frame" => { if n == "framebox" { self.opt(); self.opt(); } let a = self.arg(); let h = self.sub(&a); self.raw(&format!("<span class=\"tx-box\">{h}</span>")); }
            "mbox" | "hbox" | "makebox" | "raisebox" | "vbox" | "vtop" | "scalebox" | "rotatebox" | "resizebox" | "parbox" | "minipage" | "smash" | "phantom" | "hphantom" | "vphantom" | "llap" | "rlap" | "reflectbox" | "adjustbox" | "sbox" | "savebox" | "newsavebox" | "usebox" => {
                self.star();
                match n { "makebox" => { self.opt(); self.opt(); } "raisebox" => { self.arg(); self.opt(); self.opt(); } "scalebox" => { self.arg(); self.opt(); } "rotatebox" => { self.opt(); self.arg(); } "resizebox" => { self.arg(); self.arg(); } "parbox" => { self.opt(); self.opt(); self.opt(); self.arg(); }
                    "adjustbox" => { self.arg(); } "phantom" | "hphantom" | "vphantom" | "newsavebox" | "usebox" => { self.arg(); return; } "sbox" | "savebox" => { self.arg(); self.opt(); self.opt(); self.arg(); return; } _ => {} }
                self.space();
                if self.src.last() != Some(&'{') { while let Some(&c) = self.src.last() { if c == '{' || c == '\n' { break; } self.src.pop(); } }   // \hbox to 3cm{…}
                let a = self.arg();
                if a.contains("\\\\") || a.contains("\\begin") || a.contains("\\par") { let h = self.sub(&a); self.raw(&format!("<span class=\"tx-ib\">{}</span>", h.replace("<p>", "<span class=\"tx-p\">").replace("</p>", "</span>"))); } else { self.push("}"); self.push(&a); self.push("{"); }
            }
            "ruby" | "kana" | "jruby" => { self.opt(); let a = self.arg(); let b = self.arg(); let (a, b) = (self.sub(&a), self.sub(&b.replace('|', ""))); self.raw(&format!("<ruby>{a}<rt>{b}</rt></ruby>")); }
            "bou" | "kenten" => { let a = self.arg(); self.push("}"); self.push(&a); self.push("{"); }
            "ajMaru" | "textcircled" | "MARU" | "maru@" => { let a = self.arg(); let v: u32 = a.trim().parse().unwrap_or(0); if (1..=20).contains(&v) { self.txt(&char::from_u32(0x245F + v).unwrap_or('○').to_string()); } else { let h = self.sub(&a); self.raw(&h); self.txt("\u{20DD}"); } }
            "UTF" => { let a = self.arg(); if let Some(c) = u32::from_str_radix(a.trim(), 16).ok().and_then(char::from_u32) { self.txt(&c.to_string()); } }
            "char" | "symbol" => { if n == "symbol" { let a = self.arg(); self.push(&(a + " ")); } self.space(); let mut t = String::new(); while let Some(&c) = self.src.last() { if c.is_ascii_hexdigit() || c == '"' || c == '\'' || c == '`' { t.push(c); self.src.pop(); } else { break; } } let v = if let Some(h) = t.strip_prefix('"') { u32::from_str_radix(h, 16).ok() } else { t.parse().ok() }; if let Some(c) = v.filter(|v| (32..127).contains(v)).and_then(char::from_u32) { self.txt(&c.to_string()); } }
            "hspace" | "hskip" | "kern" | "hspace*" => { self.star(); if n == "hspace" { self.arg(); } else { self.dimen(); } self.txt("\u{2002}"); }
            "vskip" | "baselineskip" | "parindent" | "parskip" | "topmargin" | "textwidth" | "textheight" | "oddsidemargin" | "evensidemargin" | "hoffset" | "voffset" | "columnsep" | "tabcolsep" | "headheight" | "headsep" | "footskip" | "marginparwidth" | "marginparsep"
            | "arrayrulewidth" | "fboxsep" | "fboxrule" | "columnseprule" | "leftskip" | "rightskip" | "kanjiskip" | "xkanjiskip" | "itemsep" | "parsep" | "topsep" | "leftmargin" | "hsize" | "vsize" | "paperwidth" | "paperheight" | "unitlength" | "linewidth" | "abovecaptionskip" | "belowcaptionskip" | "vfuzz" | "hfuzz" | "baselinestretch@" | "topskip" | "maxdepth" | "parfillskip" | "abovedisplayskip" | "belowdisplayskip" => self.dimen(),
            "tolerance" | "hbadness" | "vbadness" | "penalty" | "interfootnotelinepenalty" | "widowpenalty" | "clubpenalty" | "pretolerance" | "tracingmacros" => self.dimen(),
            "accentedsymbol" => {}
            "c" | "v" | "u" | "H" | "r" | "k" | "d" | "b" | "t" => self.accent(n),
            "ensuremath" => { let a = self.arg(); self.inline_math(&a); }
            "SI" | "qty" | "si" | "unit" | "num" | "ang" | "ce" => { let mut s = format!("\\{n}"); if let Some(o) = self.opt() { s += &format!("[{o}]"); } for _ in 0..1 + matches!(n, "SI" | "qty") as usize { let a = self.arg(); s += &format!("{{{a}}}"); } self.inline_math(&s); }
            "frametitle" | "framesubtitle" => { let a = self.arg(); let h = self.sub(&a); let e = if n == "frametitle" { 3 } else { 4 }; self.block(&format!("<h{e}>{h}</h{e}>\n")); }
            "tikz" => { self.opt(); if self.src.last() == Some(&'{') { self.arg(); } else { self.until(";"); } self.figure_box(if self.ja { "図 (TikZ)" } else { "Figure (TikZ)" }); }
            "ifthenelse" => { self.arg(); self.arg(); let b = self.arg(); self.push(&b); }
            "csname" => { let s = self.until("\\endcsname"); if self.macros.contains_key(&s) { self.push(&format!("\\{s} ")); } }
            "multicolumn" => { self.arg(); self.arg(); let a = self.arg(); self.push(&a); }
            "multirow" => { self.opt(); self.arg(); self.opt(); self.arg(); self.opt(); let a = self.arg(); self.push(&a); }
            "alert" | "structure" => { self.opt(); self.styled(|s| s.b = true); }
            "only" | "onslide" | "uncover" | "visible" => { if self.src.last() == Some(&'<') { self.until(">"); } }
            "bibitem" => self.bibitem(),
            "abstract" => { let a = self.arg(); self.push("\\end{abstract}"); self.push(&a); self.push("\\begin{abstract}"); }
            "keywords" | "address" | "email" | "affiliation" => { let a = self.arg(); let h = self.sub(&a); self.block(&format!("<p>{h}</p>\n")); }
            "bye" => { self.src.clear(); }
            "hrule" => self.block("<hr>\n"),
            _ => {
                if let Some(k) = SKIP.iter().find(|s| s.0 == n) {
                    for c in k.1.chars() { match c { '*' => { self.star(); } 'o' => { self.opt(); } _ => { self.space(); if matches!(self.src.last(), Some('{' | '\\')) || k.0 == "vspace" { self.arg(); } } } }
                    if self.para { } else { self.space1(); }
                    return;
                }
                self.space1();
                if NOTHING.contains(&n) { return; }
                if n.starts_with("the") && n.len() > 3 { let t = self.the(&n[3..]); return self.txt(&t); }
                if n.starts_with("end") && self.envs.contains_key(&n[3..]) { return self.end(&n[3..]); }
                if self.envs.contains_key(n) { return self.begin(n); }
                // 数式の記号をそのまま文に書いたもの (\alpha など) は数式として出してみる
                if !n.contains('@') && self.src.last() != Some(&'{') && let Some(h) = self.math.convert(&format!("\\{n}"), false).filter(|h| !h.contains("merror") && h.len() > 13) && h != "<math></math>" { return self.raw(&h); }
                *self.unknown.entry(n.to_string()).or_insert(0) += 1;
                if self.unknown.len() > 2000 { self.unknown.clear(); }
                if self.src.last() == Some(&'[') { self.opt(); }
            }
        }
    }
    fn value(&mut self, v: &str) -> i64 { let v = v.trim(); if let Some(r) = v.strip_prefix("\\value") { return self.num(r.trim().trim_matches(|c| c == '{' || c == '}')); } v.parse().unwrap_or(0) }   // \setcounter などの値 (数か \value{…})
    fn dimen(&mut self) { self.dimen_at(0); }
    fn dimen_at(&mut self, d: u32) {   // 長さの代入「= 3mm plus 1mm」を飛ばす (d = plus・minus で呼び直した深さ)
        self.space1();
        if self.src.last() == Some(&'=') { self.src.pop(); self.space1(); }
        let mut n = 0;
        while let Some(&c) = self.src.last() { if c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | ',') { self.src.pop(); n += 1; } else { break; } }
        while self.src.last() == Some(&' ') && n > 0 { self.src.pop(); }
        if self.src.last() == Some(&'\\') { self.src.pop(); let k = self.name(); if !matches!(k.as_str(), "textwidth" | "linewidth" | "baselineskip" | "hsize" | "columnwidth" | "paperwidth" | "textheight" | "z@" | "p@" | "Cvs" | "Cwd" | "zw" | "topskip") { self.push(&k); self.push("\\"); } return; }
        if n == 0 { return; }
        for u in ["truemm", "truecm", "truept", "truein", "zw", "zh", "pt", "cm", "mm", "in", "em", "ex", "bp", "sp", "dd", "pc", "Q", "H"] { let l = self.src.len(); let k = u.len(); if l >= k && self.src[l - k..].iter().rev().collect::<String>() == u { self.src.truncate(l - k); break; } }
        if d >= 16 { return; }   // plus が何万と並ぶ文書で止まらないように
        for w in ["plus", "minus"] { let sp = self.src.iter().rev().take_while(|c| **c == ' ').count(); let l = self.src.len() - sp; if l >= w.len() && self.src[l - w.len()..l].iter().rev().collect::<String>() == w { self.src.truncate(l - w.len()); self.dimen_at(d + 1); } }
    }
    fn accent(&mut self, n: &str) {   // アクセントの命令 (結合文字を付ける)
        let m = match n { "'" => '\u{301}', "`" => '\u{300}', "^" => '\u{302}', "\"" => '\u{308}', "~" => '\u{303}', "=" => '\u{304}', "." => '\u{307}', "c" => '\u{327}', "v" => '\u{30C}', "u" => '\u{306}', "H" => '\u{30B}', "r" => '\u{30A}', "k" => '\u{328}', "d" => '\u{323}', "b" => '\u{331}', _ => '\u{361}' };
        let a = self.arg();
        let a = match a.trim() { "\\i" => "i".to_string(), "\\j" => "j".to_string(), t => t.to_string() };
        let mut c = a.chars();
        if let Some(f) = c.next() { if f == '\\' { return self.push(&a); } self.txt(&format!("{f}{m}")); let r: String = c.collect(); self.push(&r); }
    }

    // ── 環境 ──
    fn enter(&mut self, env: &str, open: &str, close: &str) {
        self.par();
        self.groups.push(Group { style: self.st.clone(), align: self.align, env: Some(env.to_string()), close: close.to_string() });
        self.out.push_str(open);
    }
    fn begin(&mut self, env: &str) {   // \begin{env} (文書の中で決めた環境・定理・知っている環境の順)
        let base = env.trim_end_matches('*');
        if let Some((m, _)) = self.envs.get(env).cloned() {
            let b = self.fill(&m);
            self.groups.push(Group { style: self.st.clone(), align: self.align, env: Some(env.to_string()), close: String::new() });
            self.push_c(&b);
            return;
        }
        if let Some(t) = self.theorems.get(env).cloned() {
            let o = self.opt();
            let num = match &t.counter { Some(c) => { self.step(c); let v = self.the(c); self.cur_ref = v.clone(); format!(" {v}") } None => String::new() };
            let title = self.sub(&t.title);
            let o = match o { Some(o) => format!(" ({})", self.sub(&o)), None => String::new() };
            self.enter(env, "<div class=\"tx-thm\">", "</div>\n");
            self.begin_par();
            let _ = write!(self.out, "<b>{title}{num}{o}</b>\u{2002}");
            self.space();
            return;
        }
        match base {
            "document" | "sloppypar" | "small" | "footnotesize" | "large" | "singlespace" | "spacing" | "landscape" | "titlepage" | "CJK" | "multicols" | "appendices" | "samepage" | "subfigures" | "otherlanguage" | "onehalfspace" | "doublespace" | "adjustbox" | "turn" | "tcolorbox" | "mdframed" | "framed" | "screen" | "boxnote" | "shadebox" | "itembox" | "shaded" | "leftbar" | "columns" | "column" | "normalsize" | "scriptsize" | "Large" => {
                match base { "spacing" | "multicols" | "CJK" | "otherlanguage" | "adjustbox" | "turn" | "column" => { self.arg(); } _ => {} }
                let boxed = matches!(base, "tcolorbox" | "mdframed" | "framed" | "screen" | "boxnote" | "shadebox" | "itembox" | "shaded" | "leftbar");
                let o = if boxed || base == "columns" || base == "multicols" { self.opt() } else { None };
                self.enter(env, if boxed { "<div class=\"tx-frame\">" } else { "" }, if boxed { "</div>\n" } else { "" });
                if base == "itembox" { let t = self.arg(); let h = self.sub(&t); let _ = write!(self.out, "<p><b>{h}</b></p>"); }
                if base == "tcolorbox" && let Some(t) = o.as_deref().and_then(|o| o.split("title=").nth(1)).map(|t| t.split(',').next().unwrap_or("").trim_matches(|c| c == '{' || c == '}').to_string()) { let h = self.sub(&t); let _ = write!(self.out, "<p><b>{h}</b></p>"); }
                match base { "small" => self.st.size = -1, "footnotesize" => self.st.size = -2, "scriptsize" => self.st.size = -3, "large" => self.st.size = 1, "Large" => self.st.size = 2, _ => {} }
            }
            "center" => { self.enter(env, "", ""); self.align = "c"; }
            "flushleft" | "raggedright" => { self.enter(env, "", ""); self.align = "l"; }
            "flushright" | "raggedleft" => { self.enter(env, "", ""); self.align = "r"; }
            "quote" | "quotation" | "verse" => self.enter(env, "<blockquote>", "</blockquote>\n"),
            "abstract" => { let t = if self.ja { "概要" } else { "Abstract" }; self.enter(env, &format!("<div class=\"tx-abs\"><div class=\"tx-c\"><b>{t}</b></div>"), "</div>\n"); }
            "proof" => { let o = self.opt(); let t = match o { Some(o) => self.sub(&o), None => if self.ja { "証明".into() } else { "Proof.".into() } }; self.enter(env, "<div class=\"tx-thm\">", "<div class=\"tx-r\">□</div></div>\n"); self.begin_par(); let _ = write!(self.out, "<i>{t}</i>\u{2002}"); self.space(); }
            "itemize" | "enumerate" | "description" | "list" | "trivlist" | "compactitem" | "compactenum" | "asparaenum" | "inparaenum" => {
                let o = self.opt();
                if base == "list" { self.arg(); self.arg(); }
                let kind = if base.contains("enum") { 1 } else if base == "description" { 2 } else { 0 };
                let label = o.map(|o| match o.split("label=").nth(1) { Some(l) => l.trim().trim_start_matches('{').split(['}', ',']).next().unwrap_or("").to_string() + if l.contains("*}") && !l.contains('{') { "" } else { "" }, None => o }).filter(|l| !l.is_empty() && kind == 1 && !l.contains('='));
                self.enter(env, if kind == 2 { "<dl>" } else { "<ul class=\"tx-list\">" }, if kind == 2 { "</dl>\n" } else { "</ul>\n" });
                self.align = "";
                self.lists.push(List { kind, n: 0, label, open: false });
                if kind == 1 { let d = self.enum_depth(); self.counters.insert(format!("enum{}", ["i", "ii", "iii", "iv"][d.min(3)]), 0); }
            }
            "thebibliography" => {
                self.arg();
                let t = match (self.ja, self.book) { (true, true) => "関連図書", (true, _) => "参考文献", (_, true) => "Bibliography", _ => "References" };
                self.enter(env, &format!("<h2>{t}</h2>\n<ul class=\"tx-list\">"), "</ul>\n");
                self.lists.push(List { kind: 3, n: 0, label: None, open: false });
            }
            "figure" | "table" | "wrapfigure" | "wraptable" | "subfigure" | "subtable" | "SCfigure" | "sidewaystable" | "sidewaysfigure" | "longtable@" => {
                self.opt();
                match base { "wrapfigure" | "wraptable" => { self.arg(); self.opt(); self.arg(); } "subfigure" | "subtable" => { self.arg(); } _ => {} }
                self.float = if base.contains("table") { "table" } else { "figure" };
                self.enter(env, "<div class=\"tx-float\">", "</div>\n");
            }
            "minipage" => { self.opt(); self.opt(); self.opt(); let w = self.arg(); let w = w.find("\\").and_then(|p| w[..p].trim().parse::<f64>().ok()).unwrap_or(1.0); self.enter(env, &format!("<div class=\"tx-mini\" style=\"width:{:.0}%\">", (w * 100.0).clamp(10.0, 100.0)), "</div>\n"); }
            "verbatim" | "Verbatim" | "lstlisting" | "minted" | "alltt" | "BVerbatim" | "LVerbatim" | "verbatimtab" => {
                let o = if base.ends_with("erbatim") && base != "Verbatim" { None } else { self.opt() };
                if base == "minted" { self.arg(); }
                let s = self.until(&format!("\\end{{{env}}}"));
                let s = s.strip_prefix('\n').unwrap_or(&s).trim_end().to_string();
                if let Some(c) = o.as_deref().and_then(|o| o.split("caption=").nth(1)) { let c = c.trim().trim_start_matches('{').split(['}', ',']).next().unwrap_or("").to_string(); let h = self.sub(&c); self.block(&format!("<div class=\"tx-cap\">{h}</div>")); }
                self.block(&format!("<pre>{}</pre>\n", esc(&s)));
            }
            "comment" | "filecontents" | "tikzset" | "CCSXML" => { self.until(&format!("\\end{{{env}}}")); }
            "tikzpicture" | "pspicture" | "picture" | "asy" | "pgfpicture" | "axis" | "circuitikz" | "tikzcd" | "forest" | "musixtex" | "xy" | "overpic" | "zahyou" => {
                self.body(env);
                self.figure_box(&format!("{} ({base})", if self.ja { "図" } else { "Figure" }));
            }
            "tabular" | "tabularx" | "tabulary" | "longtable" | "supertabular" | "xtabular" | "tabu" | "longtabu" | "tblr" | "array" => {
                let b = self.body(env);
                self.table(base, &b, env.ends_with('*'));
            }
            "tabbing" => {
                let b = self.body(env);
                self.par();
                self.out.push_str("<table class=\"tx-tab\">");
                for r in split_top(&b.chars().collect::<Vec<_>>(), false) {
                    let t = text(&r);
                    if t.contains("\\kill") { continue; }
                    self.out.push_str("<tr>");
                    for c in t.replace("\\=", "\u{1}").replace("\\>", "\u{1}").split('\u{1}') { let h = self.sub(c); let _ = write!(self.out, "<td>{h}</td>"); }
                    self.out.push_str("</tr>");
                }
                self.out.push_str("</table>\n");
            }
            "equation" | "align" | "eqnarray" | "gather" | "multline" | "alignat" | "flalign" | "displaymath" | "xalignat" | "math" | "dmath" => { let b = self.body(env); if base == "math" { self.inline_math(&b); } else { self.display(&b, env); } }
            "subequations" => {
                self.step("equation");
                let p = self.the("equation");
                self.cur_ref = p.clone();
                let keep = self.num("equation");
                self.counters.insert("equation@".into(), keep);
                self.counters.insert("equation".into(), 0);
                self.subeq = Some(p);
                self.groups.push(Group { style: self.st.clone(), align: self.align, env: Some(env.into()), close: String::new() });
            }
            "frame" => {
                if self.src.last() == Some(&'<') { self.until(">"); }
                self.opt();
                self.space();
                let t = if self.src.last() == Some(&'{') { Some(self.arg()) } else { None };
                self.enter(env, "<div class=\"tx-frame\">", "</div>\n");
                if let Some(t) = t { let h = self.sub(&t); let _ = write!(self.out, "<h3>{h}</h3>"); }
            }
            "block" | "exampleblock" | "alertblock" => { let t = self.arg(); let h = self.sub(&t); self.enter(env, &format!("<div class=\"tx-frame\"><p><b>{h}</b></p>"), "</div>\n"); }
            _ => {
                let o = self.src.last() == Some(&'[');
                if o { self.opt(); }
                *self.unknown.entry(format!("begin{{{env}}}")).or_insert(0) += 1;
                self.enter(env, "", "");
                if FONTS.contains(&base) { self.unknown.remove(&format!("begin{{{env}}}")); self.command(base); }
            }
        }
    }
    fn end(&mut self, env: &str) {   // \end{env} (対の \begin まで閉じる)
        if let Some((_, b)) = self.envs.get(env).cloned() && self.groups.iter().any(|g| g.env.as_deref() == Some(env)) {
            // 終わりの中身を読んでから閉じる
            let rest = std::mem::replace(&mut self.src, b.iter().rev().copied().collect());
            if self.depth < MAX_DEPTH { self.depth += 1; self.go(); self.depth -= 1; }
            self.src = rest;
        }
        let Some(at) = self.groups.iter().rposition(|g| g.env.as_deref() == Some(env)) else { return };
        let base = env.trim_end_matches('*');
        let known = !self.envs.contains_key(env);
        while self.groups.len() > at + 1 { self.par(); self.pop_group(); }
        if known { self.par(); }
        if matches!(base, "itemize" | "enumerate" | "description" | "list" | "trivlist" | "compactitem" | "compactenum" | "asparaenum" | "inparaenum" | "thebibliography") && let Some(l) = self.lists.pop() && l.open { self.out.push_str(if l.kind == 2 { "</dd>" } else { "</div></li>" }); }
        if base == "subequations" { self.subeq = None; let v = self.num("equation@"); self.counters.insert("equation".into(), v); }
        self.pop_group();
        if known { self.space1(); }
    }
    fn enum_depth(&self) -> usize { self.lists.iter().filter(|l| l.kind == 1).count().saturating_sub(1) }   // 番号の箇条書きの深さ (0 始まり)
    fn item(&mut self) {   // \item (箇条書きの種類ごとの印と番号を出す)
        if self.src.last() == Some(&'<') { self.until(">"); }
        let o = self.opt();
        self.par();
        let d = self.enum_depth();
        let dots = self.lists.iter().filter(|l| l.kind == 0).count();
        let Some(mut l) = self.lists.last().cloned() else { if let Some(o) = o { let h = self.sub(&o); self.raw(&h); } return };
        let close = if l.open { if l.kind == 2 { "</dd>" } else { "</div></li>\n" } } else { "" };
        self.out.push_str(close);
        l.n += 1;
        l.open = true;
        let i = self.lists.len() - 1;
        let mark = match (o, l.kind) {
            (Some(o), _) => self.sub(&o),
            (_, 1) => {
                let c = format!("enum{}", ["i", "ii", "iii", "iv"][d.min(3)]);
                self.step(&c);
                let v = self.num(&c);
                let t = match &l.label {
                    Some(f) => {
                        let f = f.replace("\\arabic*", &v.to_string()).replace("\\roman*", &roman(v)).replace("\\alph*", &alph(v)).replace("\\Roman*", &roman(v).to_uppercase()).replace("\\Alph*", &alph(v).to_uppercase());
                        if f == *l.label.as_ref().unwrap_or(&f) { let mut done = false; f.chars().map(|ch| { if done { return ch.to_string(); } let r = match ch { '1' => v.to_string(), 'i' => roman(v), 'I' => roman(v).to_uppercase(), 'a' => alph(v), 'A' => alph(v).to_uppercase(), _ => return ch.to_string() }; done = true; r }).collect() } else { f }
                    }
                    None => match d { 0 => format!("{v}."), 1 => format!("({})", alph(v)), 2 => format!("{}.", roman(v)), _ => format!("{}.", alph(v).to_uppercase()) },
                };
                self.cur_ref = t.trim_end_matches('.').to_string();
                esc(&t)
            }
            _ => ["•", "–", "∗", "·"][(dots.max(1) - 1).min(3)].into(),
        };
        if l.kind == 2 { let _ = write!(self.out, "<dt>{mark}</dt><dd>"); } else { let _ = write!(self.out, "<li><span class=\"tx-mark\">{mark}</span><div>"); }
        self.lists[i] = l;
        self.space();
    }
    fn bibitem(&mut self) {   // \bibitem (文献の番号か指定の印を出す)
        let o = self.opt();
        let k = self.arg();
        self.par();
        let i = self.lists.len();
        if i == 0 { return; }
        let l = &mut self.lists[i - 1];
        l.n += 1;
        let (n, open) = (l.n, l.open);
        l.open = true;
        if open { self.out.push_str("</div></li>\n"); }
        let t = match o { Some(o) => { let o = o.split('(').next().unwrap_or(&o).to_string(); strip_tags(&self.sub(&o)) } None => n.to_string() };
        self.found.cites.insert(k.trim().to_string(), t.clone());
        let _ = write!(self.out, "<li id=\"texb-{}\"><span class=\"tx-mark\">[{}]</span><div>", anchor(k.trim()), t);
        self.space();
    }
    fn table(&mut self, env: &str, b: &str, star: bool) {   // 表の環境を HTML の表にする
        let s: Vec<char> = self.expand_table(b).chars().collect();
        let mut i = 0;
        let skip_opt = |i: usize| { let mut j = i; while s.get(j).is_some_and(|c| c.is_whitespace()) { j += 1; } if s.get(j) == Some(&'[') { s[j..].iter().position(|c| *c == ']').map_or(i, |k| j + k + 1) } else { i } };
        if star || matches!(env, "tabularx" | "tabulary") { i = arg_end(&s, i); }
        i = skip_opt(i);
        if env == "tabu" || env == "longtabu" { while i < s.len() && s[i] != '{' { i += 1; } }
        let z = arg_end(&s, i);
        let spec = text(&s[i.min(z)..z]);
        let cols = columns(spec.trim().strip_prefix('{').and_then(|t| t.strip_suffix('}')).unwrap_or(&spec), 0);
        let mut rows: Vec<(String, Vec<Vec<char>>)> = Vec::new();   // 行の前の罫線の命令、セル
        for r in split_top(&s[z..], false) {
            let (mut pre, mut p) = (String::new(), 0);
            loop {
                while r.get(p).is_some_and(|c| c.is_whitespace()) { p += 1; }
                if r.get(p) != Some(&'\\') { break; }
                let e = name_end(&r, p + 1);
                let n = text(&r[p + 1..e]);
                match n.as_str() {
                    "hline" | "toprule" | "midrule" | "bottomrule" | "endhead" | "endfirsthead" | "endfoot" | "endlastfoot" | "Hline" | "hdashline" | "noalign" | "centering" | "specialrule" | "addlinespace" => {
                        if n.ends_with("line") || n.ends_with("rule") { pre.push('h'); }
                        p = if n == "noalign" { arg_end(&r, e) } else { e };
                        if n == "addlinespace" || n.ends_with("rule") { let j = r[p..].iter().position(|c| !c.is_whitespace()).unwrap_or(0) + p; if r.get(j) == Some(&'[') { p = r[j..].iter().position(|c| *c == ']').map_or(p, |k| j + k + 1); } }
                    }
                    "cline" | "cmidrule" => { let mut q = e; if r.get(q) == Some(&'(') { q = r[q..].iter().position(|c| *c == ')').map_or(q, |k| q + k + 1); } p = arg_end(&r, q); pre.push_str(&format!("c{};", text(&r[q.min(p)..p]).trim_matches(|c| c == '{' || c == '}'))); }
                    _ => break,
                }
                if p > r.len() { break; }
            }
            rows.push((pre, split_top(&r[p.min(r.len())..], true)));
        }
        let tail = rows.last().filter(|r| r.1.len() == 1 && r.1[0].iter().all(|c| c.is_whitespace())).map(|r| r.0.clone());
        if tail.is_some() { rows.pop(); }
        let line = |pre: &str, c: usize| pre.contains('h') || pre.split(['c', ';']).any(|r| r.split_once('-').is_some_and(|(a, b)| a.trim().parse::<usize>().is_ok_and(|a| a <= c + 1) && b.trim().parse::<usize>().is_ok_and(|b| c < b)));
        let mut h = String::from("<table class=\"tx-tab\">");
        let mut held: HashMap<usize, usize> = HashMap::new();   // 列 → 上のセルが占める残りの行
        let count = rows.len();
        for ri in 0..count {
            let (pre, cells) = rows[ri].clone();
            let next = if ri + 1 < count { rows[ri + 1].0.clone() } else { tail.clone().unwrap_or_default() };
            h.push_str("<tr>");
            let mut c = 0;
            for cell in cells {
                if c > 1000 { break; }
                let t = text(&cell);
                let t = t.trim();
                let (mut body, mut span, mut rspan) = (t.to_string(), 1, 1);
                let mut col = cols.get(c).copied().unwrap_or(('l', false, false));
                if let Some(r) = t.strip_prefix("\\multicolumn") {
                    let r: Vec<char> = r.chars().collect();
                    let (a, b) = { let a = arg_end(&r, 0); (a, arg_end(&r, a)) };
                    let e = arg_end(&r, b);
                    let un = |s: &[char]| { let t = text(s); let t = t.trim().to_string(); t.strip_prefix('{').and_then(|t| t.strip_suffix('}')).map(String::from).unwrap_or(t) };
                    span = un(&r[..a]).trim().parse::<usize>().unwrap_or(1).clamp(1, 1000);
                    col = columns(&un(&r[a..b]), 0).first().copied().unwrap_or(col);
                    body = un(&r[b..e]) + &text(&r[e..]);
                }
                if let Some(r) = body.trim().strip_prefix("\\multirow") {
                    let r: Vec<char> = r.chars().collect();
                    let mut p = 0;
                    if r.first() == Some(&'[') { p = r.iter().position(|c| *c == ']').map_or(0, |k| k + 1); }
                    let a = arg_end(&r, p);
                    let n = text(&r[p..a]).trim_matches(|c| c == '{' || c == '}').trim().parse::<i64>().unwrap_or(1);
                    let mut q = a;
                    if r.get(q) == Some(&'[') { q = r[q..].iter().position(|c| *c == ']').map_or(q, |k| q + k + 1); }
                    let w = arg_end(&r, q);
                    let e = arg_end(&r, w);
                    if n > 1 { rspan = (n as usize).min(count - ri); }
                    body = text(&r[w..e]);
                }
                if held.get(&c).copied().unwrap_or(0) > 0 {   // 上のセルが続いている所
                    for k in c..c + span { if let Some(v) = held.get_mut(&k) { *v = v.saturating_sub(1); } }
                    c += span;
                    continue;
                }
                let content = self.sub(&body);
                if rspan > 1 { for k in c..c + span { held.insert(k, rspan - 1); } }
                let under = if rspan > 1 { if ri + rspan < count { rows[ri + rspan].0.clone() } else { tail.clone().unwrap_or_default() } } else { next.clone() };
                let mut cl = format!("tx-{}", col.0);
                if col.1 { cl.push_str(" tx-bl"); }
                if col.2 { cl.push_str(" tx-br"); }
                if line(&pre, c) { cl.push_str(" tx-bt"); }
                if line(&under, c) { cl.push_str(" tx-bb"); }
                let _ = write!(h, "<td class=\"{cl}\"{}{}>{content}</td>", if span > 1 { format!(" colspan=\"{span}\"") } else { String::new() }, if rspan > 1 { format!(" rowspan=\"{rspan}\"") } else { String::new() });
                c += span;
            }
            h.push_str("</tr>\n");
        }
        h.push_str("</table>");
        let block = !self.para || env.starts_with("long");
        if block { self.par(); let _ = writeln!(self.out, "<div class=\"tx-tabs{}\">{h}</div>", if self.align.is_empty() && self.float.is_empty() { String::new() } else if self.align.is_empty() { String::new() } else { format!(" tx-{}", self.align) }); }
        else { self.par(); let _ = writeln!(self.out, "<div class=\"tx-tabs\">{h}</div>"); }
    }
    // 表の中身のうち、行・セルの区切りを隠している命令だけ先に開く
    fn expand_table(&mut self, b: &str) -> String {
        let hides = |m: &Macro| { let t = text(&m.body); t.contains("\\\\") || t.contains('&') || t.contains("\\hline") || t.contains("\\multicolumn") };
        if !self.macros.iter().any(|(k, m)| hides(m) && b.contains(&format!("\\{k}"))) { return b.to_string(); }
        self.expand(b)
    }
}
// 表の列の数の上限
const MAX_COLS: usize = 10_000;   // *{200}{*{200}{…}} を重ねた指定で、メモリーを使い果たさないように
fn columns(s: &str, d: usize) -> Vec<(char, bool, bool)> {   // 表の列の指定を読む。返りは列ごとの (寄せ, 左の線, 右の線)
    let s: Vec<char> = s.chars().collect();
    let (mut o, mut i, mut bar): (Vec<(char, bool, bool)>, usize, bool) = (Vec::new(), 0, false);
    while i < s.len() && o.len() < 1000 {
        let mut add = |k: char| { o.push((k, bar, false)); bar = false; };
        match s[i] {
            '|' | ':' => { if let Some(l) = o.last_mut() { l.2 = true; } else { bar = true; } i += 1; }
            'l' | 'c' | 'r' => { add(s[i]); i += 1; }
            'X' | 'L' | 'C' | 'R' | 'S' | 'J' | 'D' | 'Y' | 'Z' => { add(match s[i] { 'C' => 'c', 'R' | 'S' => 'r', _ => 'l' }); i += 1; if s.get(i) == Some(&'{') { i = arg_end(&s, i); } }
            'p' | 'm' | 'b' | 'w' => { add('l'); i = arg_end(&s, i + 1); }
            '@' | '!' | '>' | '<' => i = arg_end(&s, i + 1),
            '*' if d < 5 => {
                let a = arg_end(&s, i + 1);
                let b = arg_end(&s, a);
                let un = |t: String| t.trim().trim_start_matches('{').to_string();
                let n: usize = un(text(&s[i + 1..a])).trim_end_matches('}').trim().parse().unwrap_or(1);
                let t = un(text(&s[a..b]));
                let r = columns(t.strip_suffix('}').unwrap_or(&t), d + 1);
                for _ in 0..n.min(200) { if o.len() >= MAX_COLS { break; } for c in &r { let mut c = *c; c.1 |= bar; bar = false; o.push(c); } }
                i = b;
            }
            _ => i += 1,
        }
    }
    o
}
fn anchor(k: &str) -> String { k.bytes().map(|b| format!("{b:02x}")).collect() }   // 文献の名前を id に使える字 (16 進) に
fn strip_ids(h: &str) -> String {   // 目次に写すとき、id と脚注の印を外す
    let mut o = String::new();
    let mut r = h;
    while let Some(i) = r.find("<sup id=") { o.push_str(&r[..i]); r = r[i..].find("</sup>").map_or("", |k| &r[i + k + 6..]); }
    o.push_str(r);
    while let Some(i) = o.find("<span id=\"") { let k = o[i..].find("</span>").map_or(o.len(), |k| i + k + 7); o.replace_range(i..k, ""); }
    while let Some(i) = o.find("<a ") { let k = o[i..].find('>').map_or(o.len(), |k| i + k + 1); o.replace_range(i..k, ""); }
    o.replace("</a>", "")
}
fn length(s: &str) -> Option<f64> { let s = s.trim(); if s.ends_with("zw") || s.ends_with("em") { return s[..s.len() - 2].trim().parse::<f64>().ok().map(|v| v * 10.0); } if s.parse::<f64>().is_ok() { return s.parse().ok(); } crate::dvi::dimen(s).filter(|v| *v > 0.0 && *v < 5000.0) }   // LaTeX の長さを CSS の長さに
