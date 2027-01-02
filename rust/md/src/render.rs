// 【追加 0.10001】comrak が読んだ木から HTML を書く。0.9992 までの markdown-it 15.1.0 (と cjk-friendly・task-lists・footnote) に
// qolede の規則 (formats/text/md-render.ts の engine) を足した出力と同じ印・同じ改行にする。
//   ・リンクは http・https・mailto だけ新しいタブで開く。成果品の中の相対リンクは a.md-rel。data:image/ は span.md-link。ほかの行き先は文字のまま。
//   ・画像は読み込まず span.md-img に代わりの文字を出す。コードは pre.md-code。表は div.md-table で包む。
//   ・文書の中の HTML は文字のまま (comrak の qd_text_html)。<br> は改行、コメント (<!-- -->) は出さない。
//   ・脚注の id は文書ごとの印 (qdmdN) を付ける (markdown-it-footnote の docId と同じ形)。
use comrak::nodes::{AstNode, ListType, NodeValue, TableAlignment};
use comrak::{parse_document, Arena, Options};

use crate::linkify;
use crate::url::{normalize_link, normalize_link_text, ok_url, rel, validate_link};

/// 書く入れ子の深さの上限 (ブロック・行の中の印)。markdown-it の maxNesting 100 に合わせる
const MAX_BLOCK: u32 = 100;
const MAX_INLINE: u32 = 400;

pub fn options() -> Options<'static> {   // comrak の設定 (表・取り消し線など)
    let mut o = Options::default();
    o.extension.table = true;
    o.extension.strikethrough = true;
    o.extension.tasklist = true;
    o.extension.footnotes = true;
    o.extension.inline_footnotes = true;
    o.extension.cjk_friendly_emphasis = true;
    o.extension.alerts = true;   // 【追加 0.12331】引用の頭の [!NOTE]・[!TIP]・[!IMPORTANT]・[!WARNING]・[!CAUTION] を注意書きの枠にする
    o.extension.qd_text_html = true;
    o.extension.qd_link_ok = Some(link_ok);
    o.extension.qd_linkify = Some(linkify::inline_at);
    o
}

/// comrak に渡す行き先の確かめ (markdown-it と同じく、整えてから確かめる)
fn link_ok(u: &str) -> bool { validate_link(&normalize_link(u)) }

pub fn esc(out: &mut String, s: &str) {   // HTML の特別な字を置き換えて足す
    for c in s.chars() {
        match c { '&' => out.push_str("&amp;"), '<' => out.push_str("&lt;"), '>' => out.push_str("&gt;"), '"' => out.push_str("&quot;"), _ => out.push(c) }
    }
}

struct R<'s> {   // HTML を書く作業の状態
    out: String,
    src: &'s str,
    lines: Vec<usize>,   // 行の始まりのバイト位置
    doc: &'s str,        // 脚注の印 (qdmd1 など)
    hidden_last: bool,   // 直前に書いたのが隠れた段落 (詰めた箇条書きの中の段落) か
    notes: Vec<(u32, String)>,   // 脚注 (番号, HTML)
    fnum: Fnum,
    after_sp: bool,   // 直前に書いたのが文字参照・\ の写し
    core_ok: bool,   // 今の塊で core の linkify が働くか (linkify::test)
    skip: Option<usize>,   // 書かない次の塊 (コメントの下の見出しの下線にしたもの)
    lead: Option<(usize, usize)>,   // コメントから始まる見出し (見出しの節, コメントの位置)
    depth: u32,                     // 入れ子の深さ (MAX_BLOCK・MAX_INLINE を超えた所は書かない)
    raw_from: Option<usize>,        // 次の inlines の元の文の始まりを前へ広げる
}

/// 脚注の番号。markdown-it は参照を読んだ順 (定義の中の参照も、文書の中の位置の順) に番号を振る。
/// comrak は本文の参照の順なので、参照を文書の位置で並べ直して振り直す
#[derive(Default)]
struct Fnum {
    ix: std::collections::HashMap<String, (u32, u32)>,   // 脚注の名前 (fold) → (番号, 参照の数)
    sub: std::collections::HashMap<usize, u32>,       // 参照の節 → 同じ脚注の何番目の参照か
}

/// 脚注の名前を比べる形に (comrak の normalize_label と同じく空白をまとめ、大小を問わない)
fn fold(s: &str) -> String { s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase() }

fn number_notes<'a>(root: N<'a>) -> Fnum {   // 脚注に参照の順の番号を付ける
    // 使わない定義・重なった定義 (Raw にしたもの) の中の参照も数える
    let mut refs: Vec<(usize, usize, usize, String)> = Vec::new();
    for d in root.descendants() {
        if let NodeValue::FootnoteReference(ref f) = d.data().value {
            let sp = d.data().sourcepos.start;
            refs.push((sp.line, sp.column, std::ptr::from_ref(d) as usize, fold(&f.name)));
        }
    }
    refs.sort();
    let mut f = Fnum::default();
    for (_, _, p, name) in refs {
        let next = f.ix.len() as u32 + 1;
        let e = f.ix.entry(name).or_insert((next, 0));
        f.sub.insert(p, e.1);
        e.1 += 1;
    }
    f
}

type N<'a> = &'a AstNode<'a>;   // comrak の木の節

impl<'s> R<'s> {
    fn off(&self, line: usize, col: usize) -> usize {   // 行と桁を、文のバイトの位置にする
        let b = self.lines.get(line.wrapping_sub(1)).copied().unwrap_or(self.src.len());
        (b + col.saturating_sub(1)).min(self.src.len())
    }
    fn slice(&self, a: usize, e: usize) -> &'s str {   // 文の a 〜 e を取り出す (字の途中なら切れ目まで動かす)
        let mut a = a.min(self.src.len());
        let mut e = e.min(self.src.len()).max(a);
        while !self.src.is_char_boundary(a) { a -= 1; }
        while !self.src.is_char_boundary(e) { e += 1; }
        &self.src[a..e]
    }
    // ブロックの開きの前: 直前が隠れた段落なら改行 (markdown-it の renderToken と同じ)
    fn open(&mut self) { if self.hidden_last { self.out.push('\n'); } self.hidden_last = false; }

    fn blocks<'a>(&mut self, n: N<'a>, tight: bool) {   // 子の塊を順に書く
        for c in n.children() { self.block(c, tight); }
    }

    fn block<'a>(&mut self, n: N<'a>, tight: bool) {   // 塊 (段落・見出し・表など) を HTML に書く (tight = 詰めた箇条書きの中)
        // markdown-it の maxNesting (100) と同じく、深すぎる入れ子の中は書かない (積み場があふれないように)
        if self.depth >= MAX_BLOCK { return; }
        self.depth += 1;
        self.block_in(n, tight);
        self.depth -= 1;
    }

    fn block_in<'a>(&mut self, n: N<'a>, tight: bool) {   // 塊 1 つを書く
        if self.skip == Some(std::ptr::from_ref(n) as usize) { self.skip = None; return; }
        let v = n.data().value.clone();
        match v {
            NodeValue::Paragraph => {
                if tight {
                    // 隠れた段落: 中身だけ
                    let was = self.hidden_last;
                    let _ = was;
                    self.inlines(n);
                    self.hidden_last = true;
                } else {
                    self.open();
                    self.out.push_str("<p>");
                    self.inlines(n);
                    self.out.push_str("</p>\n");
                }
            }
            NodeValue::Heading(h) => {
                self.open();
                let tag = format!("h{}", h.level);
                self.out.push('<'); self.out.push_str(&tag); self.out.push('>');
                if let Some((p, from)) = self.lead.take()
                    && p == std::ptr::from_ref(n) as usize { self.out.push('\n'); self.raw_from = Some(from); }
                self.inlines(n);
                self.out.push_str("</"); self.out.push_str(&tag); self.out.push_str(">\n");
            }
            NodeValue::ThematicBreak(_) => { self.open(); self.out.push_str("<hr>\n"); }
            NodeValue::CodeBlock(cb) => {
                // markdown-it の fence・code_block は qolede の規則で書くので、隠れた段落の後でも改行を前に置かない
                self.hidden_last = false;
                let lit = cb.literal.strip_suffix('\n').unwrap_or(&cb.literal);
                self.out.push_str("<pre class=\"md-code\"><code>");
                esc(&mut self.out, lit);
                self.out.push_str("</code></pre>\n");
            }
            NodeValue::BlockQuote => {
                self.open();
                if self.depth < MAX_BLOCK && n.children().any(|c| !silent(c)) { self.out.push_str("<blockquote>\n"); } else { self.out.push_str("<blockquote>"); }
                self.blocks(n, false);
                self.open();   // 閉じの前の改行は書かない (閉じは改行を前に置かない)。隠れた段落の印だけ消す
                self.out.push_str("</blockquote>\n");
            }
            NodeValue::Alert(a) => {   // 【追加 0.12331】注意書きの枠。見出しは種類の名前 (文書が見出しを書いていればその字)
                use comrak::nodes::AlertType;
                let (cls, name) = match a.alert_type {
                    AlertType::Note => ("note", "補足"), AlertType::Tip => ("tip", "ヒント"), AlertType::Important => ("important", "重要"),
                    AlertType::Warning => ("warning", "警告"), AlertType::Caution => ("caution", "注意"), _ => ("note", "補足"),
                };
                self.open();
                self.out.push_str("<blockquote class=\"md-alert md-alert-"); self.out.push_str(cls); self.out.push_str("\">\n<p class=\"md-alert-title\">");
                match a.title { Some(ref t) if !t.trim().is_empty() => esc(&mut self.out, t.trim()), _ => self.out.push_str(name) }
                self.out.push_str("</p>\n");
                self.blocks(n, false);
                self.open();
                self.out.push_str("</blockquote>\n");
            }
            NodeValue::List(l) => {
                self.open();
                let task = n.children().any(|c| task_of(c).is_some());
                if l.list_type == ListType::Bullet { self.out.push_str("<ul"); } else {
                    self.out.push_str("<ol");
                    if l.start != 1 { self.out.push_str(&format!(" start=\"{}\"", l.start)); }
                }
                if task { self.out.push_str(" class=\"contains-task-list\""); }
                self.out.push_str(">\n");
                for c in n.children() { self.item(c, l.tight); }
                self.out.push_str(if l.list_type == ListType::Bullet { "</ul>\n" } else { "</ol>\n" });
            }
            NodeValue::Table(t) => {
                self.hidden_last = false;   // table_open も qolede の規則 (改行を前に置かない)
                self.out.push_str("<div class=\"md-table\"><table>\n");
                let mut head = true;
                let mut body_open = false;
                for row in n.children() {
                    let is_head = matches!(row.data().value, NodeValue::TableRow(ref r) if r.header);
                    if is_head && head { self.out.push_str("<thead>\n"); }
                    if !is_head && !body_open {  body_open = true; self.out.push_str("<tbody>\n"); }
                    self.out.push_str("<tr>\n");
                    for (i, cell) in row.children().enumerate() {
                        let tag = if is_head { "th" } else { "td" };
                        self.out.push('<'); self.out.push_str(tag);
                        match t.alignments.get(i) {
                            Some(TableAlignment::Left) => self.out.push_str(" style=\"text-align:left\""),
                            Some(TableAlignment::Center) => self.out.push_str(" style=\"text-align:center\""),
                            Some(TableAlignment::Right) => self.out.push_str(" style=\"text-align:right\""),
                            _ => {}
                        }
                        self.out.push('>');
                        self.inlines(cell);
                        self.out.push_str("</"); self.out.push_str(tag); self.out.push_str(">\n");
                    }
                    self.out.push_str("</tr>\n");
                    if is_head && head { self.out.push_str("</thead>\n"); head = false; }
                }
                if body_open { self.out.push_str("</tbody>\n"); }
                self.out.push_str("</table></div>\n");
            }
            NodeValue::HtmlBlock(hb) => {
                // markdown-it は見出し (下線) の規則をコメントの規則より先に試すので、コメントだけの塊のすぐ下の
                // "---"・"===" の行は、中身の無い見出しになる
                // コメントのすぐ下の行から下線付きの見出しなら、見出しの中身はコメントから始まる (頭に改行が残る)
                if let Some(next) = self.comment_heading(n) {
                    self.lead = Some((std::ptr::from_ref(next) as usize, self.off(n.data().sourcepos.start.line, n.data().sourcepos.start.column)));
                    return;
                }
                if let Some((lv, next)) = self.comment_setext(n) {
                    self.open();
                    self.out.push_str(&format!("<h{lv}></h{lv}>\n"));
                    self.skip = Some(std::ptr::from_ref(next) as usize);
                    return;
                }
                self.html_block(&hb.literal)
            }
            // 使わない脚注の定義 (comrak の手直しで Raw にしたもの) は書かない
            NodeValue::Raw(_) => {}
            NodeValue::FootnoteDefinition(fd) => {
                // 脚注は文書の終わりにまとめて書く (参照の番号の順)
                // 番号は参照を文書の位置の順に振り直したもの (number_notes)
                let cix = self.notes.len() as u32 + 1;
                let (ix, refs) = self.fnum.ix.get(&fold(&fd.name)).copied().unwrap_or((cix, fd.total_references));
                {
                    let saved = std::mem::take(&mut self.out);
                    let hid = self.hidden_last;
                    self.hidden_last = false;
                    // 最後の塊が段落なら、戻りのリンクをその段落の中に入れる
                    let kids: Vec<N<'a>> = n.children().filter(|c| !silent(c)).collect();
                    let anchors = (0..refs.max(1)).map(|j| {
                        let sub = if j > 0 { format!(":{j}") } else { String::new() };
                        format!(" <a href=\"#fnref-{}-{}{}\" class=\"footnote-backref\">\u{21a9}\u{fe0e}</a>", self.doc, ix, sub)
                    }).collect::<String>();
                    for (k, c) in kids.iter().enumerate() {
                        if k + 1 == kids.len() && matches!(c.data().value, NodeValue::Paragraph) {
                            self.open();
                            self.out.push_str("<p>");
                            self.inlines(c);
                            self.out.push_str(&anchors);
                            self.out.push_str("</p>\n");
                        } else {
                            self.block(c, false);
                            if k + 1 == kids.len() { self.out.push_str(&anchors); }
                        }
                    }
                    if kids.is_empty() { self.out.push_str(&anchors); }
                    let body = std::mem::replace(&mut self.out, saved);
                    self.hidden_last = hid;
                    self.notes.push((ix, body));
                }
            }
            _ => {
                // ほかの種類 (使わない拡張) は子をそのまま
                self.blocks(n, tight);
            }
        }
    }

    fn item<'a>(&mut self, n: N<'a>, tight: bool) {   // 箇条書きの項目 1 つを HTML に書く
        // 項目も 1 段と数える (markdown-it は list_open と list_item_open で 2 段)
        if self.depth >= MAX_BLOCK { return; }
        self.depth += 1;
        self.item_in(n, tight);
        self.depth -= 1;
    }

    fn item_in<'a>(&mut self, n: N<'a>, tight: bool) {   // 箇条書きの項目 1 つを書く (チェック付きも)
        let task = task_of(n);
        // comrak はチェックの印だけ (後ろに文が無い・文が次の行) でもチェック付きにするが、markdown-it-task-lists は "[ ] 文" の形だけ。
        // その形でないものは、印を文字として段落の頭に戻す
        let lit = match n.data().value { NodeValue::TaskItem(ref t) if task.is_none() => Some(format!("[{}]", t.symbol.unwrap_or(' '))), _ => None };
        if let Some(lit) = lit {
            self.open();
            self.out.push_str("<li>");
            match n.first_child() {
                Some(p) if matches!(p.data().value, NodeValue::Paragraph) => {
                    if tight { self.out.push_str(&lit); self.out.push('\n'); self.inlines(p); self.hidden_last = true; }
                    else { self.out.push_str("\n<p>"); self.out.push_str(&lit); self.out.push('\n'); self.inlines(p); self.out.push_str("</p>\n"); }
                    for c in n.children().skip(1) { self.block(c, tight); }
                }
                Some(_) => {
                    if tight { self.out.push_str(&lit); self.hidden_last = true; } else { self.out.push_str("\n<p>"); self.out.push_str(&lit); self.out.push_str("</p>\n"); }
                    for c in n.children() { self.block(c, tight); }
                }
                None => { if tight { self.out.push_str(&lit); } else { self.out.push_str("\n<p>"); self.out.push_str(&lit); self.out.push_str("</p>\n"); } }
            }
            self.hidden_last = false;
            self.out.push_str("</li>\n");
            return;
        }
        self.open();
        self.out.push_str(if task.is_some() { "<li class=\"task-list-item\">" } else { "<li>" });
        // 何も書かない子 (閉じたコメントだけの塊・使わない脚注の定義) は markdown-it ではトークンが無い
        let first = if self.depth < MAX_BLOCK { n.children().find(|c| !silent(c)) } else { None };
        let first_hidden = tight && first.is_some_and(|c| matches!(c.data().value, NodeValue::Paragraph));
        if first.is_some() && !first_hidden { self.out.push('\n'); }
        let mut box_done = task.is_none();
        for c in n.children() {
            if !box_done {
                box_done = true;
                if matches!(c.data().value, NodeValue::Paragraph) {
                    let checked = task.unwrap();
                    let cb = if checked { "<input class=\"task-list-item-checkbox\" checked=\"\" disabled=\"\" type=\"checkbox\"> " } else { "<input class=\"task-list-item-checkbox\" disabled=\"\" type=\"checkbox\"> " };
                    if tight { self.out.push_str(cb); self.inlines(c); self.hidden_last = true; }
                    else { self.open(); self.out.push_str("<p>"); self.out.push_str(cb); self.inlines(c); self.out.push_str("</p>\n"); }
                    continue;
                }
            }
            self.block(c, tight);
        }
        self.hidden_last = false;
        self.out.push_str("</li>\n");
    }

    // 文書の中の HTML のブロック (qd_text_html ではコメントだけ)
    fn comment_heading<'a>(&self, n: N<'a>) -> Option<N<'a>> {
        if !silent(n) { return None; }
        let next = n.next_sibling()?;
        if !matches!(next.data().value, NodeValue::Heading(ref h) if h.setext) { return None; }
        if next.data().sourcepos.start.line != n.data().sourcepos.end.line + 1 { return None; }
        if !self.comment_lines_ok(n) { return None; }
        Some(next)
    }

    /// コメントの中の行に段落を切る形 (見出し・引用・箇条書き・フェンスなど) が無いか (markdown-it の lheading が先へ進めるか)
    fn comment_lines_ok<'a>(&self, n: N<'a>) -> bool {
        let (sa, se) = (n.data().sourcepos.start.line, n.data().sourcepos.end.line);
        for l in sa + 1..=se {
            let Some(a) = self.lines.get(l - 1).copied() else { return false };
            let e = self.lines.get(l).map_or(self.src.len(), |&x| x - 1);
            let x = self.slice(a, e);
            let y = x.trim_start_matches(' ');
            if x.len() - y.len() > 3 { continue; }
            let b = y.as_bytes();
            let list = matches!(b.first(), Some(b'-' | b'*' | b'+')) && matches!(b.get(1), None | Some(b' ' | b'\t'));
            let olist = { let d = b.iter().take_while(|c| c.is_ascii_digit()).count(); d > 0 && d < 10 && matches!(b.get(d), Some(b'.' | b')')) && matches!(b.get(d + 1), None | Some(b' ' | b'\t')) };
            if list || olist || y.starts_with('#') || y.starts_with('>') || y.starts_with("```") || y.starts_with("~~~") || y.starts_with("<!--") || y.starts_with("[^")
                || y.starts_with("***") || y.starts_with("___") || y.starts_with("---") { return false; }
        }
        true
    }

    fn comment_setext<'a>(&self, n: N<'a>) -> Option<(u8, N<'a>)> {   // 見えない注記の次の行が見出しの下線になる形か
        if !silent(n) { return None; }
        let next = n.next_sibling()?;
        let end = n.data().sourcepos.end.line;
        let nl = next.data().sourcepos.start.line;
        if nl != end + 1 { return None; }
        let a = self.lines.get(nl - 1).copied()?;
        let e = self.lines.get(nl).map_or(self.src.len(), |&x| x - 1);
        let line = self.slice(a, e);
        let lv = match next.data().value {
            NodeValue::ThematicBreak(_) => 2,
            NodeValue::Paragraph if next.data().sourcepos.end.line == nl => 1,
            _ => return None,
        };
        let t = line.trim_start_matches(' ');
        if line.len() - t.len() > 3 { return None; }
        let mk = if lv == 2 { '-' } else { '=' };
        let body = t.trim_end_matches([' ', '\t']);
        if body.is_empty() || !body.chars().all(|c| c == mk) { return None; }
        if !self.comment_lines_ok(n) { return None; }
        Some((lv, next))
    }

    fn html_block(&mut self, lit: &str) {   // HTML の塊を書く
        let lead = lit.len() - lit.trim_start_matches(' ').len();
        let mut body = &lit[lead..];
        if let Some(mut rest) = body.strip_prefix("<!--") {
            while let Some(c) = rest.find("-->") {
                let after = &rest[c + 3..];
                if after.trim_matches(|ch: char| ch == ' ' || ch == '\t' || ch == '\n').is_empty() { return; }
                // --> の後ろに文が続く: 段落として読む (コメントは消える)
                let next = after.trim_start_matches([' ', '\t']);
                // 【変更】同じ行に続くコメントは、ここで続けて外す (1 つごとに解析し直すと再帰が深くなった)
                if let Some(r) = next.strip_prefix("<!--") && r.contains("-->") && !next.trim_end_matches('\n').contains('\n') { body = next; rest = r; continue; }
                self.sub(next);
                return;
            }
            // 閉じの無い <!-- は文字のまま
            let mut s = String::from("\\");
            s.push_str(body);
            self.sub(&s);
            return;
        }
        let mut s = String::from("\\");
        s.push_str(body);
        self.sub(&s);
    }
    fn sub(&mut self, text: &str) {   // 切り出した文を、あらためて Markdown として書く
        self.open();
        let arena = Arena::new();
        let opts = options();
        let root = parse_document(&arena, text, &opts);
        let mut r = R { out: String::new(), src: text, lines: line_starts(text), doc: self.doc, hidden_last: false, notes: Vec::new(), fnum: Fnum::default(), after_sp: false, core_ok: true, skip: None, lead: None, raw_from: None, depth: self.depth };   // 深さを引き継ぐ (引き継がないと、コメントの多い行で再帰が止まらずスタックが尽きる)
        r.blocks(root, false);
        self.out.push_str(&r.out);
    }

    // ---- インライン ----
    fn inlines<'a>(&mut self, n: N<'a>) {   // 文の中身 (文字・強調・リンクなど) を HTML に書く
        // markdown-it の core の linkify は、塊の元の文にリンクにできる所が無ければ塊ごと飛ばす
        let (mut a, mut e) = (usize::MAX, 0usize);
        for d in n.descendants().skip(1) {
            let sp = d.data().sourcepos;
            if sp.start.line == 0 { continue; }
            a = a.min(self.off(sp.start.line, sp.start.column));
            e = e.max(self.off(sp.end.line, sp.end.column) + 1);
        }
        if let Some(f) = self.raw_from.take() { a = a.min(f); }
        let saved = self.core_ok;
        self.core_ok = a < e && linkify::test(self.slice(a, e));
        self.inl_children(n, false);
        self.core_ok = saved;
    }

    fn inl_children<'a>(&mut self, n: N<'a>, in_link: bool) { let _ = self.inl_children_c(n, in_link, false); }   // 行の中の子を書く

    /// 子を書く。carry なら、終わりにある ~ の余り (Raw) を書かずに返す
    /// (markdown-it は ~ の並びの余りを、すぐ後ろに続く </s> の外へ出す)
    fn inl_children_c<'a>(&mut self, n: N<'a>, in_link: bool, carry: bool) -> String {
        if self.depth >= MAX_INLINE { return String::new(); }
        self.depth += 1;
        let r = self.inl_children_in(n, in_link, carry);
        self.depth -= 1;
        r
    }

    fn inl_children_in<'a>(&mut self, n: N<'a>, in_link: bool, carry: bool) -> String {   // 行の中の子を書く (続いた文字はまとめてリンクを探す)
        let mut buf = String::new();   // 続いた文字 (リンクにする所を探すため、まとめてから書く)
        let mut lone = 0usize;          // buf の終わりの ~ の余りのバイト数
        for c in n.children() {
            match c.data().value {
                NodeValue::Text(ref t) => { buf.push_str(t); lone = 0; continue; }
                NodeValue::Raw(ref t) => { buf.push_str(t); lone += t.len(); continue; }
                // 文中のコメントは何も残さない (前後の文字は 1 つのトークンのまま)
                NodeValue::HtmlInline(ref h) if h.starts_with("<!--") => continue,
                // markdown-it は改行の前の空白を pending から削る (コメントをはさんだ空白も)。2 つ以上なら <br>
                // 末尾の空白 2 つの改行 (\ の改行でないもの) も、コメントをはさんだ前の空白ごと削る
                NodeValue::LineBreak if buf.ends_with(' ') && self.src.as_bytes().get(self.off(c.data().sourcepos.start.line, c.data().sourcepos.start.column)) != Some(&b'\\') => {
                    let k = buf.len() - buf.trim_end_matches(' ').len();
                    buf.truncate(buf.len() - k);
                    lone = 0;
                    self.flush(&mut buf, in_link);
                    self.out.push_str("<br>\n");
                    continue;
                }
                NodeValue::SoftBreak if !buf.is_empty() => {
                    // comrak が削った行末の空白 (コメントの後ろのもの) も pending の空白として数える
                    let l = c.data().sourcepos.start.line;
                    let le = self.lines.get(l).map_or(self.src.len(), |&x| x.saturating_sub(1));
                    let la = self.lines.get(l.wrapping_sub(1)).copied().unwrap_or(le).min(le);
                    let st = { let t = &self.src.as_bytes()[la..le]; t.len() - t.iter().rposition(|&b| b != b' ').map_or(0, |p| p + 1) };
                    let bt = buf.len() - buf.trim_end_matches(' ').len();
                    if bt == 0 && st < 2 { self.flush(&mut buf, in_link); lone = 0; self.out.push('\n'); continue; }
                    let k = bt + st;
                    buf.truncate(buf.len() - bt);
                    lone = 0;
                    self.flush(&mut buf, in_link);
                    self.out.push_str(if k >= 2 { "<br>\n" } else { "\n" });
                    continue;
                }
                NodeValue::Escaped => {
                    // 文字参照・\ の写しは前後の文字とは別のトークン (リンクの見分けを分ける)
                    self.flush(&mut buf, in_link);
                    lone = 0;
                    let mut t = String::new();
                    plain(c, &mut t);
                    esc(&mut self.out, &t);
                    self.after_sp = true;
                    continue;
                }
                NodeValue::Strikethrough(_) => {
                    self.flush(&mut buf, in_link);
                    self.out.push_str("<s>");
                    let k = self.inl_children_c(c, in_link, true);
                    self.out.push_str("</s>");
                    buf.push_str(&k);
                    lone = k.len();
                    continue;
                }
                _ => {}
            }
            lone = 0;
            self.flush(&mut buf, in_link);
            self.inline(c, in_link);
        }
        let k = if carry { buf.split_off(buf.len() - lone) } else { String::new() };
        self.flush(&mut buf, in_link);
        k
    }
    fn flush(&mut self, buf: &mut String, in_link: bool) {   // まとめた文字を、リンクを付けて書く
        let after_sp = std::mem::take(&mut self.after_sp);
        if buf.is_empty() { return; }
        if in_link { esc(&mut self.out, buf); buf.clear(); return; }
        let mut links = if self.core_ok { linkify::find(buf) } else { Vec::new() };
        // markdown-it の linkify は、文字参照・\ の写し (text_special) のすぐ後ろから始まるリンクを数えない
        if after_sp && links.first().is_some_and(|l| l.start == 0) { links.remove(0); }
        let mut p = 0;
        for l in links {
            esc(&mut self.out, &buf[p..l.start]);
            self.link_open(&l.href, None);
            esc(&mut self.out, &l.text);
            self.link_close(&l.href);
            p = l.end;
        }
        esc(&mut self.out, &buf[p..]);
        buf.clear();
    }

    fn link_open(&mut self, href: &str, title: Option<&str>) {   // リンクの始まりを書く
        if starts_ci(href, "data:") { self.out.push_str("<span class=\"md-link\">"); return; }
        if !ok_url(href) && rel(href) {
            self.out.push_str("<a href=\"#\" class=\"md-rel\" data-qd-rel=\"");
            esc(&mut self.out, href);
            self.out.push_str("\" title=\"成果品の中のファイルを開く: ");
            esc(&mut self.out, &normalize_link_text(href));
            self.out.push_str("\">");
            return;
        }
        self.out.push_str("<a href=\"");
        esc(&mut self.out, href);
        let t = normalize_link_text(href);
        if title.is_some_and(|s| !s.is_empty()) {
            // 文書に題があった: 題の位置 (href の次) に、行き先の文字で置き換えて出す
            self.out.push_str("\" title=\"");
            esc(&mut self.out, &t);
            self.out.push_str("\" target=\"_blank\" rel=\"noopener noreferrer\">");
        } else {
            self.out.push_str("\" target=\"_blank\" rel=\"noopener noreferrer\" title=\"");
            esc(&mut self.out, &t);
            self.out.push_str("\">");
        }
    }
    fn link_close(&mut self, href: &str) { self.out.push_str(if starts_ci(href, "data:") { "</span>" } else { "</a>" }); }   // リンクの終わりを書く

    // 行き先が通らないリンク・画像は、文字のまま (ラベルの中身は読む)
    fn literal_link<'a>(&mut self, c: N<'a>, bang: bool, in_link: bool) {
        let sp = c.data().sourcepos;
        let start = self.off(sp.start.line, sp.start.column);
        let end = self.off(sp.end.line, sp.end.column) + 1;
        if self.slice(start, start + 1) == "<" {   // 自動リンク <...>
            let s = self.slice(start, end);
            esc(&mut self.out, s);
            return;
        }
        let label_end = match c.last_child() {
            Some(l) => { let e = l.data().sourcepos.end; self.off(e.line, e.column) + 1 }
            None => start + if bang { 2 } else { 1 },
        };
        self.out.push_str(if bang { "![" } else { "[" });
        self.inl_children(c, in_link);
        let s = self.slice(label_end, end);
        esc(&mut self.out, s);
    }

    fn inline<'a>(&mut self, c: N<'a>, in_link: bool) {   // 行の中の物 1 つを書く
        let v = c.data().value.clone();
        match v {
            NodeValue::SoftBreak => self.out.push('\n'),
            NodeValue::LineBreak => self.out.push_str("<br>\n"),
            NodeValue::Code(code) => { self.out.push_str("<code>"); esc(&mut self.out, &code.literal); self.out.push_str("</code>"); }
            NodeValue::HtmlInline(h) => {
                if h.starts_with("<!--") { } else if h.len() >= 3 && h.as_bytes()[1].eq_ignore_ascii_case(&b'b') { self.out.push_str("<br>\n"); } else { esc(&mut self.out, &h); }
            }
            NodeValue::Emph(_) => { self.out.push_str("<em>"); self.inl_children(c, in_link); self.out.push_str("</em>"); }
            NodeValue::Strong(_) => { self.out.push_str("<strong>"); self.inl_children(c, in_link); self.out.push_str("</strong>"); }
            NodeValue::Strikethrough(_) => { self.out.push_str("<s>"); self.inl_children(c, in_link); self.out.push_str("</s>"); }
            NodeValue::Link(l) if l.title.starts_with('\0') => {
                // 文の中の URL (comrak の qd_linkify が作った)。リンクの中では文字のまま (markdown-it はリンクの中で linkify しない)
                if in_link { esc(&mut self.out, &l.title[1..]); return; }
                self.link_open(&l.url, None);
                self.inl_children(c, true);
                self.link_close(&l.url);
            }
            NodeValue::Link(l) => {
                let sp = c.data().sourcepos;
                let start = self.off(sp.start.line, sp.start.column);
                let auto = self.slice(start, start + 1) == "<";
                let (raw, shown) = if auto {
                    let inner = self.slice(start + 1, self.off(sp.end.line, sp.end.column));
                    if l.url.starts_with("mailto:") && !starts_ci(inner, "mailto:") { (l.url.clone(), Some(inner.to_string())) } else { (inner.to_string(), Some(inner.to_string())) }
                } else { (l.url.clone(), None) };
                let href = normalize_link(&raw);
                // 行き先が空のリンク ([a]()) は comrak が qd_link_ok を通して作ったもの。markdown-it と同じく href="" のリンク
                if !auto && l.url.is_empty() {
                    // [a]() : markdown-it は行き先の無いリンクを作る
                    self.out.push_str("<a href=\"\" target=\"_blank\" rel=\"noopener noreferrer\" title=\"\">");
                    self.inl_children(c, true);
                    self.out.push_str("</a>");
                    return;
                }
                self.link_open(&href, if auto { None } else { Some(&l.title) });
                if let Some(s) = shown { esc(&mut self.out, &normalize_link_text(&s)); } else { self.inl_children(c, true); }
                self.link_close(&href);
            }
            NodeValue::Image(l) => {
                let href = normalize_link(&l.url);
                if !validate_link(&href) { self.literal_link(c, true, in_link); return; }   // (comrak が断るので来ない)
                let mut alt = String::new();
                plain(c, &mut alt);
                let short: String = href.encode_utf16().take(300).collect::<Vec<u16>>().iter().map(|&u| u as u32).filter_map(char::from_u32).collect();
                self.out.push_str("<span class=\"md-img\" title=\"画像は表示しません: ");
                esc(&mut self.out, &short);
                self.out.push_str("\">\u{1f5bc} ");
                esc(&mut self.out, if alt.is_empty() { &short } else { &alt });
                self.out.push_str("</span>");
            }
            NodeValue::FootnoteReference(f) => {
                let ix = self.fnum.ix.get(&fold(&f.name)).map_or(f.ix, |e| e.0);
                let k = self.fnum.sub.get(&(std::ptr::from_ref(c) as usize)).copied().unwrap_or(f.ref_num.saturating_sub(1));
                let sub = if k > 0 { format!(":{k}") } else { String::new() };
                self.out.push_str(&format!("<sup class=\"footnote-ref\"><a href=\"#fn-{d}-{n}\" id=\"fnref-{d}-{n}{s}\">[{n}{s}]</a></sup>", d = self.doc, n = ix, s = sub));
            }
            NodeValue::Text(t) => { esc(&mut self.out, &t); }
            NodeValue::Raw(t) => { esc(&mut self.out, &t); }
            _ => self.inl_children(c, in_link),
        }
    }
}

/// markdown-it でトークンを作らない塊か (閉じたコメントだけの塊・Raw にした脚注の定義)
fn silent<'a>(n: N<'a>) -> bool {
    match n.data().value {
        NodeValue::Raw(_) => true,
        NodeValue::HtmlBlock(ref hb) => {
            let body = hb.literal.trim_start_matches(' ');
            body.strip_prefix("<!--").and_then(|r| r.find("-->").map(|c| r[c + 3..].trim_matches(|ch: char| ch == ' ' || ch == '\t' || ch == '\n').is_empty())).unwrap_or(false)
        }
        _ => false,
    }
}

/// markdown-it-task-lists のチェック付きの項目か (印の行に段落が続くとき)。印が付いていれば Some(真)
fn task_of<'a>(n: N<'a>) -> Option<bool> {
    let NodeValue::TaskItem(ref t) = n.data().value else { return None };
    let p = n.first_child()?;
    if !matches!(p.data().value, NodeValue::Paragraph) { return None; }
    if p.data().sourcepos.start.line != t.symbol_sourcepos.start.line { return None; }
    Some(t.symbol.is_some())
}

fn starts_ci(s: &str, p: &str) -> bool { s.len() >= p.len() && s.as_bytes()[..p.len()].eq_ignore_ascii_case(p.as_bytes()) }   // p で始まるか (大文字小文字を分けない)

// 画像の代わりの文字 (markdown-it の子のトークンを平文にしたものと同じ)
fn plain<'a>(n: N<'a>, out: &mut String) {
    for c in n.descendants().skip(1) {   // 再帰で降りると、画像が 1 万段入れ子の文書で止まる
        match c.data().value {
            NodeValue::Text(ref t) => out.push_str(t),
            NodeValue::Raw(ref t) => out.push_str(t),
            NodeValue::Code(ref k) => out.push_str(&k.literal),
            NodeValue::SoftBreak => out.push(' '),
            NodeValue::LineBreak => out.push('\n'),
            NodeValue::HtmlInline(ref h) => { if !h.starts_with("<!--") { out.push('\n'); } }
            _ => {}   // 子のある物は descendants が続けてたどる
        }
    }
}

pub fn line_starts(s: &str) -> Vec<usize> {   // 各行の始まりの位置
    let mut v = vec![0];
    for (i, b) in s.bytes().enumerate() { if b == b'\n' { v.push(i + 1); } }
    v
}

/// 本文 (前置きを除いたもの) を HTML にする
pub fn render_body(text: &str, doc: &str) -> String {
    let arena = Arena::new();
    let opts = options();
    let root = parse_document(&arena, text, &opts);
    let mut r = R { out: String::new(), src: text, lines: line_starts(text), doc, hidden_last: false, notes: Vec::new(), fnum: number_notes(root), after_sp: false, core_ok: true, skip: None, lead: None, raw_from: None, depth: 0 };
    // 脚注の定義は comrak が文書の終わりに番号の順で置く
    let mut defs = Vec::new();
    for c in root.children() {
        if matches!(c.data().value, NodeValue::FootnoteDefinition(_)) { defs.push(c); continue; }
        r.block(c, false);
    }
    r.open();
    for d in defs { r.block(d, false); }
    if !r.notes.is_empty() {
        r.out.push_str("<hr class=\"footnotes-sep\">\n<section class=\"footnotes\">\n<ol class=\"footnotes-list\">\n");
        let mut notes = std::mem::take(&mut r.notes);
        notes.sort_by_key(|e| e.0);
        for (ix, body) in notes {
            r.out.push_str(&format!("<li id=\"fn-{doc}-{ix}\" class=\"footnote-item\">"));
            r.out.push_str(&body);
            r.out.push_str("</li>\n");
        }
        r.out.push_str("</ol>\n</section>\n");
    }
    r.out
}
