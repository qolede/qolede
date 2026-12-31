// 【追加 0.12371】LaTeX の数式を MathML にする。読み取りは math-core 0.9.1 (MIT)。文書の側の命令・math-core が知らない書き方は、渡す前に直す
use math_core::{LatexToMathML, MathCoreConfig, MathDisplay, TaggingStrategy};

/// 【追加 0.12461】入れ子が深すぎる式か。math-core は入れ子ごとに自分を呼ぶので、800 段ほどで部品ごと止まり、文書が開けなかった。
/// 括弧・\left・\begin が 150 段か、命令だけの並び (\hat\hat\hat… と 1 つずつ中に入るもの) が 300 個を超えたら真
fn too_deep(s: &str) -> bool {
    let (mut depth, mut run) = (0i32, 0); let mut it = s.char_indices().peekable();
    while let Some((i, c)) = it.next() {
        match c {
            '{' => { depth += 1; run = 0; } '}' => { depth -= 1; run = 0; }
            '\\' => {
                let n = s[i + 1..].bytes().take_while(u8::is_ascii_alphabetic).count();
                match &s[i + 1..i + 1 + n] { "left" | "begin" => depth += 1, "right" | "end" => depth -= 1, _ => {} }
                run += 1;
                for _ in 0..n.max(1) { it.next(); }
            }
            c if c.is_whitespace() => {}
            _ => run = 0,
        }
        if depth > 150 || run > 300 { return true; }
    }
    false
}
pub struct Math { conv: LatexToMathML }

// 位置 i の { から、対の } の次まで。{ でなければ 1 字か 1 つの命令
pub fn arg_end(s: &[char], mut i: usize) -> usize {
    while s.get(i).is_some_and(|c| c.is_whitespace()) { i += 1; }
    match s.get(i) {
        None => s.len(),
        Some('{') => {
            let mut d = 0usize;
            while i < s.len() {
                match s[i] { '\\' => i += 1, '{' => d += 1, '}' => { d -= 1; if d == 0 { return i + 1; } } _ => {} }
                i += 1;
            }
            s.len()
        }
        Some('\\') => { let e = name_end(s, i + 1); e.max(i + 2).min(s.len()) }
        _ => i + 1,
    }
}
pub fn name_end(s: &[char], mut i: usize) -> usize { while s.get(i).is_some_and(|c| c.is_ascii_alphabetic() || *c == '@') { i += 1; } i }   // 命令の名前 (英字と @) の終わりの位置
pub fn text(s: &[char]) -> String { s.iter().collect() }   // 字の並びを文字列に
fn inner(s: &[char]) -> &[char] {   // 外側の { } と空白を外す
    let a = s.iter().position(|c| !c.is_whitespace()).unwrap_or(s.len());
    let b = s.iter().rposition(|c| !c.is_whitespace()).map_or(a, |i| i + 1);
    let s = &s[a..b.max(a)];
    if s.len() >= 2 && s[0] == '{' && s[s.len() - 1] == '}' { &s[1..s.len() - 1] } else { s }
}
fn opt_end(s: &[char], mut i: usize) -> usize {   // [ ] があればその次まで
    let at = i;
    while s.get(i).is_some_and(|c| c.is_whitespace()) { i += 1; }
    if s.get(i) != Some(&'[') { return at; }
    let mut d = 0;
    while i < s.len() { match s[i] { '\\' => i += 1, '{' => d += 1, '}' => d -= 1, ']' if d <= 0 => return i + 1, _ => {} } i += 1; }
    s.len()
}

// かっこ { } と環境の外にある区切り (\\ か &) で分ける
pub fn split_top(s: &[char], amp: bool) -> Vec<Vec<char>> {
    let (mut out, mut cur, mut i, mut brace, mut env) = (Vec::new(), Vec::new(), 0, 0i32, 0i32);
    while i < s.len() {
        let c = s[i];
        if c == '\\' {
            let e = name_end(s, i + 1);
            if e > i + 1 {
                match text(&s[i + 1..e]).as_str() { "begin" => env += 1, "end" => env -= 1, "tabularnewline" if !amp && brace == 0 && env == 0 => { out.push(std::mem::take(&mut cur)); i = e; continue; } _ => {} }
                cur.extend_from_slice(&s[i..e]);
                i = e;
                continue;
            }
            if s.get(i + 1) == Some(&'\\') && !amp && brace == 0 && env == 0 {
                out.push(std::mem::take(&mut cur));
                i += 2;
                if s.get(i) == Some(&'*') { i += 1; }
                i = opt_end(s, i);
                continue;
            }
            cur.push(c);
            if let Some(d) = s.get(i + 1) { cur.push(*d); }
            i += 2;
            continue;
        }
        match c { '{' => brace += 1, '}' => brace -= 1, '&' if amp && brace == 0 && env == 0 => { out.push(std::mem::take(&mut cur)); i += 1; continue; } _ => {} }
        cur.push(c);
        i += 1;
    }
    out.push(cur);
    out
}

// 化学式 \ce{H2O}: 数字を下付きに
fn chem(s: &[char]) -> String {
    let mut o = String::from("\\mathrm{");
    let mut prev = ' ';
    for (i, &c) in s.iter().enumerate() {
        if c.is_ascii_digit() && (prev.is_ascii_alphabetic() || prev == ')' || prev == ']') { o.push_str(&format!("_{{{}}}", s[i..].iter().take_while(|c| c.is_ascii_digit()).collect::<String>())); }
        else if c.is_ascii_digit() && i > 0 && s[i - 1].is_ascii_digit() && o.ends_with('}') { }
        else if c == '-' && s.get(i + 1) == Some(&'>') { o.push_str("\\rightarrow "); }
        else if c == '>' && prev == '-' { }
        else { o.push(c); }
        prev = c;
    }
    o + "}"
}
fn unit(s: &[char]) -> String {   // siunitx の単位の名前
    const U: [(&str, &str); 44] = [("meter", "m"), ("metre", "m"), ("gram", "g"), ("second", "s"), ("ampere", "A"), ("kelvin", "K"), ("mole", "mol"), ("candela", "cd"), ("newton", "N"), ("pascal", "Pa"),
        ("joule", "J"), ("watt", "W"), ("volt", "V"), ("ohm", "Ω"), ("hertz", "Hz"), ("celsius", "℃"), ("degreeCelsius", "℃"), ("degree", "°"), ("percent", "\\%"), ("litre", "L"), ("liter", "L"), ("minute", "min"),
        ("hour", "h"), ("day", "d"), ("tonne", "t"), ("bar", "bar"), ("coulomb", "C"), ("farad", "F"), ("tesla", "T"), ("radian", "rad"), ("kilo", "k"), ("mega", "M"), ("giga", "G"), ("milli", "m"), ("micro", "μ"),
        ("nano", "n"), ("centi", "c"), ("hecto", "h"), ("per", "/"), ("squared", "^2"), ("cubed", "^3"), ("square", ""), ("cubic", ""), ("kg", "kg")];
    let (mut o, mut i, mut raise) = (String::from("\\mathrm{"), 0, "");
    while i < s.len() {
        if s[i] == '\\' {
            let e = name_end(s, i + 1);
            let n = text(&s[i + 1..e]);
            if n == "square" { raise = "^2"; } else if n == "cubic" { raise = "^3"; }
            o.push_str(U.iter().find(|u| u.0 == n).map_or(n.as_str(), |u| u.1));
            if !raise.is_empty() && !matches!(n.as_str(), "square" | "cubic" | "kilo" | "milli" | "centi" | "mega") { o.push_str(raise); raise = ""; }
            i = e.max(i + 1);
        } else { if s[i] == '.' { o.push('·'); } else { o.push(s[i]); } i += 1; }
    }
    o + "}"
}

/// siunitx の数。1.5e-3 は 1.5 \times 10^{-3} に。その形でなければふつうの数式として読む
/// 【修正 0.12461】0.12421 までは e をすべて「\times 10^」に替えたので、指数の 2 字目からが落ち (10^-3 の指数が「-」だけ)、\times などの命令の中の e まで替えた。\num は e のまま出た
fn sci(a: &[char], depth: usize) -> String {
    let t: String = a.iter().filter(|c| !c.is_whitespace()).collect();
    if let Some(k) = t.find(['e', 'E', 'd', 'D']) {
        let (m, x) = (&t[..k], &t[k + 1..]); let d = x.trim_start_matches(['+', '-']);
        if m.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '+' | '-')) && x.len() - d.len() < 2 && !d.is_empty() && d.bytes().all(|c| c.is_ascii_digit()) {
            return format!("{m}{}10^{{{}}}", if m.bytes().any(|c| c.is_ascii_digit()) { "\\times " } else { "" }, x.trim_start_matches('+'));
        }
    }
    tidy(a, depth + 1)
}
// math-core に渡す前の直し
pub fn tidy(s: &[char], depth: usize) -> String {
    let (mut o, mut i) = (String::new(), 0);
    if depth > 40 { return text(s); }
    while i < s.len() {
        if s[i] != '\\' { o.push(s[i]); i += 1; continue; }
        let e = name_end(s, i + 1);
        if e == i + 1 { o.push('\\'); if let Some(c) = s.get(i + 1) { o.push(*c); } i += 2; continue; }
        let n = text(&s[i + 1..e]);
        let star = s.get(e) == Some(&'*');
        let arg = |at: usize| { let z = arg_end(s, at); (inner(&s[at.min(z)..z]), z) };
        i = e;
        match n.as_str() {
            "mbox" | "hbox" | "text" | "textrm" | "textnormal" | "textmd" | "textup" | "textsf" | "textbf" | "textit" | "texttt" | "textgt" | "textmc" | "makebox" | "fbox" | "framebox" => {
                if n == "makebox" || n == "framebox" { i = opt_end(s, opt_end(s, i)); }
                let (a, z) = arg(i);
                let k = match n.as_str() { "textbf" | "textgt" => "textbf", "textit" => "textit", "texttt" => "texttt", _ => "text" };
                if n == "fbox" || n == "framebox" { o.push_str("\\boxed{"); }
                // 中の $…$ は数式に戻す
                for (j, p) in split_dollar(a).iter().enumerate() {
                    if j % 2 == 1 { o.push('{'); o.push_str(&tidy(p, depth + 1)); o.push('}'); } else if !p.is_empty() { o.push_str(&format!("\\{k}{{{}}}", plain(p))); }
                }
                if n == "fbox" || n == "framebox" { o.push('}'); }
                i = z;
            }
            "ensuremath" | "leavevmode" | "smashoperator" | "mathchoice" if n != "leavevmode" => { let (a, z) = arg(if star { e + 1 } else { e }); o.push('{'); o.push_str(&tidy(a, depth + 1)); o.push('}'); i = z; }
            "hspace" | "hskip" | "kern" | "mskip" | "mkern" if star || n != "hspace" => {
                if n == "hspace" { let (a, z) = arg(e + 1); o.push_str(&format!("\\hspace{{{}}}", text(a))); i = z; }
                else {
                    let t: String = s[e..].iter().skip_while(|c| c.is_whitespace()).take(24).collect();
                    let num = t.find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+'))).unwrap_or(t.len());
                    let u: String = t[num..].trim_start().chars().take(2).collect();
                    let sp = t[num..].len() - t[num..].trim_start().len();
                    while s.get(i).is_some_and(|c| c.is_whitespace()) { i += 1; }
                    i = (i + num + sp + 2).min(s.len());
                    if num > 0 && ["pt", "em", "ex", "mm", "cm", "in", "mu", "zw", "bp"].contains(&u.as_str()) {
                        let u = if u == "zw" { "em" } else { &u };
                        if u == "mu" { o.push_str(&format!("\\mspace{{{}mu}}", &t[..num])); } else { o.push_str(&format!("\\hspace{{{}{u}}}", &t[..num])); }
                        let r: String = s[i..].iter().take(40).collect();   // plus・minus の伸び縮みは要らない
                        for k in ["plus", "minus"] { if r.trim_start().starts_with(k) { let j = s[i..].iter().position(|c| *c == '\\' || *c == '}').unwrap_or(s.len() - i); i += j.min(24); break; } }
                    }
                }
            }
            "vspace" | "vskip" | "label" | "raisetag" | "thispagestyle" | "pagestyle" | "index" | "setlength" | "addtolength" => {
                let (_, z) = arg(if star { e + 1 } else { e });
                i = if n.starts_with("set") || n.starts_with("add") { arg(z).1 } else { z };
            }
            "centering" | "small" | "normalsize" | "footnotesize" | "large" | "Large" | "scriptsize" | "tiny" | "LARGE" | "huge" | "Huge" | "protect" | "nonumber" | "notag" | "noindent" | "displaybreak" | "allowdisplaybreaks" | "nobreak"
            | "break" | "leavevmode" | "relax" | "hfill" | "hfil" | "par" | "bgroup" | "egroup" | "strut" | "xstrut" | "unskip" | "ignorespaces" | "null" | "allowbreak" | "limitsalign" => o.push(' '),
            "SI" | "qty" => { let a0 = opt_end(s, e); let (a, z) = arg(a0); let (b, y) = arg(opt_end(s, z)); o.push_str(&format!("{}\\,{}", sci(a, depth), unit(b))); i = y; }
            "si" | "unit" => { let (a, z) = arg(opt_end(s, e)); o.push_str(&unit(a)); i = z; }
            "num" | "ang" => { let (a, z) = arg(opt_end(s, e)); if n == "ang" { o.push_str(&text(a)); o.push('°'); } else { o.push_str(&sci(a, depth)); } i = z; }
            "ce" => { let (a, z) = arg(e); o.push_str(&chem(a)); i = z; }
            "substack" => { let (a, z) = arg(e); o.push_str(&format!("\\begin{{smallmatrix}}{}\\end{{smallmatrix}}", tidy(a, depth + 1))); i = z; }
            "intertext" | "shortintertext" => { let (a, z) = arg(e); o.push_str(&format!("\\text{{{}}}\\\\", plain(a))); i = z; }
            "buildrel" => {
                let r = &s[e..];
                if let Some(k) = text(r).find("\\over") { let k = text(r)[..k].chars().count(); let (b, z) = arg(e + k + 5); o.push_str(&format!("\\overset{{{}}}{{{}}}", tidy(&r[..k], depth + 1), tidy(b, depth + 1))); i = z; }
            }
            "begin" | "end" => {
                let (a, z) = arg(e);
                let env = text(a);
                i = z;
                let to = match env.trim() { "split" | "gathered" if env.trim() == "split" => "aligned", "alignedat" | "alignat" | "alignat*" | "xalignat" | "xalignat*" => { if n == "begin" { i = arg_end(s, i); } if env.starts_with("aligned") { "aligned" } else { "align*" } }
                    "flalign" | "flalign*" => "align*", "tabular" => "array", "displaymath" | "math" | "subequations" | "small" | "center" => { continue; } v => v };
                if n == "begin" && matches!(to, "array" | "aligned" | "gathered") { i = opt_end(s, i); }
                o.push_str(&format!("\\{n}{{{to}}}"));
                if n == "begin" && to == "array" { let (a, z) = arg(i); o.push_str(&format!("{{{}}}", colspec(a, 0))); i = z; }
            }
            _ => { o.push('\\'); o.push_str(&n); }
        }
    }
    o
}
fn colspec(s: &[char], d: u32) -> String {   // array の列の指定: @{} などを外し、p{…} は l に
    let (mut o, mut i) = (String::new(), 0);
    while i < s.len() {
        match s[i] {
            '@' | '!' | '>' | '<' => i = arg_end(s, i + 1),
            'p' | 'm' | 'b' => { o.push('l'); i = arg_end(s, i + 1); }
            '*' if d < 5 => { let a = arg_end(s, i + 1); let b = arg_end(s, a); let k: usize = text(inner(&s[i + 1..a])).trim().parse().unwrap_or(1); let r = colspec(inner(&s[a..b]), d + 1); for _ in 0..k.min(100) { if o.len() >= 10_000 { break; } o.push_str(&r); } i = b; }   // 重ねた繰り返しは 5 段・1 万字まで (メモリーを使い果たさない)
            c @ ('l' | 'c' | 'r' | '|') => { o.push(c); i += 1; }
            _ => i += 1,
        }
    }
    if o.is_empty() { "c".into() } else { o }
}
fn split_dollar(s: &[char]) -> Vec<Vec<char>> {   // $ で区切る (\$ は区切りにしない)
    let (mut v, mut i) = (vec![Vec::new()], 0);
    while i < s.len() {
        if s[i] == '\\' { let l = v.len() - 1; v[l].push('\\'); if let Some(c) = s.get(i + 1) { v[l].push(*c); } i += 2; continue; }
        if s[i] == '$' { v.push(Vec::new()); } else { let l = v.len() - 1; v[l].push(s[i]); }
        i += 1;
    }
    v
}
fn plain(s: &[char]) -> String {   // \text の中: 書体の命令とかっこを外し、文字だけに
    let (mut o, mut i) = (String::new(), 0);
    while i < s.len() {
        match s[i] {
            '\\' => { let e = name_end(s, i + 1); let name = text(&s[(i + 1).min(e)..e]); if e == i + 1 { if let Some(c) = s.get(i + 1) { if "%&#_$".contains(*c) { o.push('\\'); o.push(*c); } else if *c == '{' || *c == '}' { } else { o.push(' '); } } i += 2; } else { i = e; if matches!(name.as_str(), "quad" | "qquad") { o.push('\u{2003}'); } while s.get(i) == Some(&' ') { i += 1; } } }
            '{' | '}' => i += 1,
            '~' => { o.push('\u{a0}'); i += 1; }
            c => { o.push(c); i += 1; }
        }
    }
    o
}

impl Math {
    pub fn new() -> Math {   // MathML への変換器を作る (知らない命令は飛ばす)
        let cfg = MathCoreConfig { ignore_unknown_commands: true, allow_unreliable_rendering: true, tags: TaggingStrategy::None, ..Default::default() };
        Math { conv: LatexToMathML::new(cfg, Vec::new()).unwrap_or_default() }
    }
    // 直した数式を MathML に。読めなければ None
    pub fn convert(&self, s: &str, block: bool) -> Option<String> {
        if too_deep(s) { return None; }
        self.conv.convert_with_local_state(s.trim(), if block { MathDisplay::Block } else { MathDisplay::Inline }).ok().map(|r| r.mathml)
    }
}
// eqnarray の行を align の行に: 「a & = & b」→「a & = b」
pub fn eqnarray_row(r: &[char]) -> String {
    let c = split_top(r, true);
    let t: Vec<String> = c.iter().map(|v| text(v)).collect();
    match t.len() { 0 | 1 => t.concat(), 2 => format!("{} & {}", t[0], t[1]), _ => format!("{} & {} {}", t[0], t[1], t[2..].join(" ")) }
}
