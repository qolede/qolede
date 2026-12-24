//! 【追加 0.9837】Word 97-2003・6.0 / 95 の欄 (フィールド) の命令を読む (src/office-core/doc.ts の eqItems から移した。
//! 0.9836 までの TypeScript は tests/unit/ref/doc-ts.ts)。
//! PAGE の欄はページ番号を描くときに入れる印、EQ の欄 (数式。Word の「ルビ」「囲い文字」はこれで書く) は命令から出す文字を作る。
//! 例: EQ \* jc2 \* "Font:ＭＳ 明朝" \* hps10 \o\ad(\s\up 9(かんじ),漢字)  →  漢字 (ルビ かんじ)
//!     EQ \o\ac(○,１)  →  １ を ○ で囲む。そのほか \f(分子,分母)・\r(根)・\b(括弧)・\x(枠)・\l(並び)・\a(配列)・\i(積分) は文字にする。
//! 文字は JS と同じく UTF-16 の単位で扱う (空白は JS の \s・trim と同じ)。

use crate::set_result;

/// JS の \s・String.prototype.trim の空白
fn ws(c: u16) -> bool { matches!(c, 9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }
fn alpha(c: u16) -> bool { (c as u8).is_ascii_alphabetic() && c < 0x80 }   // ASCII の英字か
fn word(c: u16) -> bool { alpha(c) || (0x30..=0x39).contains(&c) || c == 0x5F }   // 英数字か下線か
fn digit(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
fn lower(c: u16) -> u16 { if (0x41..=0x5A).contains(&c) { c + 32 } else { c } }   // ASCII の大文字を小文字にする
fn trim(s: &[u16]) -> &[u16] {   // 前後の空白を除く
    let (mut a, mut b) = (0, s.len());
    while a < b && ws(s[a]) { a += 1; }
    while b > a && ws(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// s が先頭の空白の後に、大文字・小文字を問わず w で始まるなら、その後ろの位置
fn word_at(s: &[u16], w: &str) -> Option<usize> {
    let mut p = 0;
    while p < s.len() && ws(s[p]) { p += 1; }
    for c in w.bytes() { if p < s.len() && lower(s[p]) == c as u16 { p += 1; } else { return None; } }
    Some(p)
}

/// 命令の木。入れ子が深くても部品の stack (64 KB) を使わないよう、節は並び (arena) に置き、読むのも文字にするのも繰り返しで行う。
/// (0.9836 までの TypeScript は再帰で読んだので、入れ子が千数百〜七千ほどより深いと RangeError で文書を読めなかった)
enum Node { T(Vec<u16>), F { name: u16, opts: Vec<Vec<u16>>, args: Vec<Vec<usize>> } }

enum Fr { Seq { in_arg: bool, out: Vec<usize>, text: Vec<u16> }, Func { name: u16, opts: Vec<Vec<u16>>, args: Vec<Vec<usize>> } }   // 読みかけの入れ子 1 段 (Seq は並び、Func は関数の選びと引数)

/// 並び (引数の中なら , か ) で終わる) と \ で始まる関数 (\o・\s・\f など 1 文字の名前。その選びと引数) を読む
fn parse(s: &[u16], nodes: &mut Vec<Node>) -> Vec<usize> {
    let at = |i: usize| s.get(i).copied();
    let mut p = 0usize;
    let mut st: Vec<Fr> = vec![Fr::Seq { in_arg: false, out: Vec::new(), text: Vec::new() }];
    loop {
        // 上の並びを読み進める
        let Some(Fr::Seq { in_arg, out, text }) = st.last_mut() else { unreachable!() };
        let in_arg = *in_arg;
        let mut sub = false;
        while p < s.len() {
            let c = s[p];
            if in_arg && (c == b',' as u16 || c == b')' as u16) { break; }
            if c == b'\\' as u16 {
                match at(p + 1) {
                    Some(n) if alpha(n) => {
                        if !text.is_empty() { nodes.push(Node::T(std::mem::take(text))); out.push(nodes.len() - 1); }
                        // 関数の名前と選び (\up 9・\ad・\lc\[ など)
                        p += 1;
                        let mut name = 0u16;
                        if let Some(c) = at(p) { if alpha(c) { name = lower(c); p += 1; } }
                        let mut opts = Vec::new();
                        loop {
                            while at(p) == Some(32) { p += 1; }
                            if at(p) == Some(b'\\' as u16) && at(p + 1).is_some_and(alpha) {
                                let mut o = Vec::new();
                                p += 1;
                                while let Some(c) = at(p) { if alpha(c) { o.push(lower(c)); p += 1; } else { break; } }
                                let os = String::from_utf16_lossy(&o);
                                if matches!(os.as_str(), "lc" | "rc" | "bc") && at(p) == Some(b'\\' as u16) {
                                    if let Some(c) = at(p + 1) { o.push(c); }
                                    p += 2;
                                } else if matches!(os.as_str(), "up" | "do" | "fo" | "ba" | "ai" | "di" | "co" | "vs" | "hs" | "li") {
                                    // /^\s*-?\d+/ (前の空白も読み進める。選びの名前には数だけを足す)
                                    let mut q = p;
                                    while at(q).is_some_and(ws) { q += 1; }
                                    let n0 = q;
                                    if at(q) == Some(b'-' as u16) { q += 1; }
                                    let d0 = q;
                                    while at(q).is_some_and(digit) { q += 1; }
                                    if q > d0 { o.extend_from_slice(&s[n0..q]); p = q; }
                                }
                                opts.push(o);
                                continue;
                            }
                            break;
                        }
                        if at(p) == Some(b'(' as u16) {
                            p += 1;
                            st.push(Fr::Func { name, opts, args: Vec::new() });
                            st.push(Fr::Seq { in_arg: true, out: Vec::new(), text: Vec::new() });
                            sub = true;
                            break;
                        }
                        nodes.push(Node::F { name, opts, args: Vec::new() });
                        out.push(nodes.len() - 1);
                        continue;
                    }
                    Some(n) => text.push(n),   // \, \( \) \\ は文字
                    None => {}
                }
                p += 2;
                continue;
            }
            if c == b'(' as u16 {
                // 括弧の中は並びとして読み、外の並びに足す
                p += 1;
                st.push(Fr::Seq { in_arg: true, out: Vec::new(), text: Vec::new() });
                sub = true;
                break;
            }
            text.push(c);
            p += 1;
        }
        if sub { continue; }
        // 並びの終わり: 下の frame に渡す
        let Some(Fr::Seq { out: mut res, text, .. }) = st.pop() else { unreachable!() };
        if !text.is_empty() { nodes.push(Node::T(text)); res.push(nodes.len() - 1); }
        loop {
            match st.last_mut() {
                None => return res,
                Some(Fr::Seq { out, text, .. }) => {
                    // 括弧の中だった
                    if at(p) == Some(b')' as u16) { p += 1; }
                    if !text.is_empty() { nodes.push(Node::T(std::mem::take(text))); out.push(nodes.len() - 1); }
                    out.extend(res);
                    break;
                }
                Some(Fr::Func { args, .. }) => {
                    args.push(res);
                    if at(p) == Some(b',' as u16) { p += 1; st.push(Fr::Seq { in_arg: true, out: Vec::new(), text: Vec::new() }); break; }
                    if at(p) == Some(b')' as u16) { p += 1; }
                    let Some(Fr::Func { name, opts, args }) = st.pop() else { unreachable!() };
                    nodes.push(Node::F { name, opts, args });
                    let Some(Fr::Seq { out, .. }) = st.last_mut() else { unreachable!() };
                    out.push(nodes.len() - 1);
                    break;
                }
            }
        }
    }
}

enum Act<'a> { N(usize), S(&'a [usize]), L(&'a [u16]), Join(&'a [Vec<usize>], &'static [u16]) }   // MathML を書く手順 1 つ (N 節・S 節の並び・L 字そのまま・Join 引数を記号でつなぐ)
const SLASH: &[u16] = &[0x2F];
const ROOT: &[u16] = &[0x221A];
const INTEG: &[u16] = &[0x222B];
const COMMA: &[u16] = &[0x2C];
const SPACE: &[u16] = &[0x20];
/// 並び ns を文字にして out に足す (関数は \f → 分子/分母、\r → √、\b → 括弧、\i → ∫、\l → , で並べる、\a → 空白で並べる、\d → 無し)
fn txt(nodes: &[Node], ns: &[usize], out: &mut Vec<u16>) {
    let mut st: Vec<Act> = vec![Act::S(ns)];
    while let Some(a) = st.pop() {
        match a {
            Act::L(l) => out.extend_from_slice(l),
            Act::S(ns) => for &i in ns.iter().rev() { st.push(Act::N(i)); },
            Act::Join(args, sep) => for (i, x) in args.iter().enumerate().rev() { st.push(Act::S(x)); if i > 0 { st.push(Act::L(sep)); } },
            Act::N(i) => match &nodes[i] {
                Node::T(t) => out.extend_from_slice(t),
                Node::F { name, opts, args } => match *name as u8 {
                    b'f' if args.len() >= 2 => { st.push(Act::S(&args[1])); st.push(Act::L(SLASH)); st.push(Act::S(&args[0])); }
                    b'r' => { if args.len() >= 2 { st.push(Act::S(&args[1])); } else if let Some(x) = args.first() { st.push(Act::S(x)); } st.push(Act::L(ROOT)); }
                    b'b' => {
                        let lc: &[u16] = opts.iter().find(|o| starts(o, "lc") || starts(o, "bc")).map(|o| &o[2..]).filter(|x| !x.is_empty()).unwrap_or(&[0x28]);
                        let rc: &[u16] = opts.iter().find(|o| starts(o, "rc")).map(|o| &o[2..]).filter(|x| !x.is_empty())
                            .or(match lc { [0x28] => Some(&[0x29][..]), [0x5B] => Some(&[0x5D][..]), [0x7B] => Some(&[0x7D][..]), [0x3C] => Some(&[0x3E][..]), _ => None })
                            .unwrap_or(lc);
                        st.push(Act::L(rc));
                        st.push(Act::Join(args, &[]));
                        st.push(Act::L(lc));
                    }
                    b'i' => { st.push(Act::Join(args, &[])); st.push(Act::L(INTEG)); }
                    b'l' => st.push(Act::Join(args, COMMA)),
                    b'a' => st.push(Act::Join(args, SPACE)),
                    b'd' => {}
                    _ => st.push(Act::Join(args, &[])),
                },
            },
        }
    }
}
fn txt_v(nodes: &[Node], ns: &[usize]) -> Vec<u16> { let mut o = Vec::new(); txt(nodes, ns, &mut o); o }   // 節 ns の文字をつないで返す
fn starts(o: &[u16], p: &str) -> bool { o.len() >= p.len() && o.iter().zip(p.bytes()).all(|(&a, b)| a == b as u16) }   // o が p で始まるか
fn encl(s: &[u16]) -> bool { s.len() == 1 && "○◯〇□◇△▽☆◎".encode_utf16().any(|c| c == s[0]) }   // 1 字の丸・四角などの囲み記号か

/// 欄の命令 (UTF-16、len 単位) を読む。戻り値 0 = PAGE でも EQ でもない、1 = PAGE、2 = EQ (出す文字は下)、-1 = 入れ子が深すぎる。
/// EQ のとき OUT_F64 = [項目の数, (種類 0 = 文字・1 = 囲い文字・2 = ルビ, 文字の長さ, 囲い・ルビの長さ) …]、RESULT = その文字を順に並べた UTF-16
#[no_mangle]
pub unsafe extern "C" fn doc_field(ptr: *const u16, len: usize) -> i32 {
    let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    // /^\s*PAGE(\s|\\|$)/i
    if let Some(p) = word_at(s, "page") { if s.get(p).is_none_or(|&c| ws(c) || c == b'\\' as u16) { return 1; } }
    // /^\s*EQ\b/i
    let Some(p) = word_at(s, "eq") else { return 0 };
    if s.get(p).is_some_and(|&c| word(c)) { return 0; }
    // 書式の指定 (\* jc2・\* "Font:…"・\* hps10) は使わない: /\\\*\s*(?:"[^"]*"|\S+)/g を ' ' に
    let rest = &s[p..];
    let mut src: Vec<u16> = Vec::with_capacity(rest.len());
    let mut i = 0;
    while i < rest.len() {
        if rest[i] == b'\\' as u16 && rest.get(i + 1) == Some(&(b'*' as u16)) {
            let mut q = i + 2;
            while q < rest.len() && ws(rest[q]) { q += 1; }
            let mut end = None;
            if rest.get(q) == Some(&(b'"' as u16)) { if let Some(k) = rest[q + 1..].iter().position(|&c| c == b'"' as u16) { end = Some(q + 1 + k + 1); } }
            if end.is_none() {
                // \S+ (空白で止まる。\s* が空白を食べすぎたら戻すが、\S+ は空白を取れないので同じ)
                let mut r = q;
                while r < rest.len() && !ws(rest[r]) { r += 1; }
                if r > q { end = Some(r); }
            }
            if let Some(e) = end { src.push(32); i = e; continue; }
        }
        src.push(rest[i]);
        i += 1;
    }
    let mut nodes: Vec<Node> = Vec::new();
    let top = parse(&src, &mut nodes);
    let mut meta: Vec<f64> = vec![0.0];
    let mut text: Vec<u16> = Vec::new();
    let mut put = |kind: u32, a: &[u16], b: &[u16], meta: &mut Vec<f64>| {
        meta.extend_from_slice(&[kind as f64, a.len() as f64, b.len() as f64]);
        meta[0] += 1.0;
        text.extend_from_slice(a);
        text.extend_from_slice(b);
    };
    for &ni in &top {
        let (name, args) = match &nodes[ni] {
            Node::T(t) => { let t = trim(t); if !t.is_empty() { put(0, t, &[], &mut meta); } continue; }
            Node::F { name, args, .. } => (*name, args),
        };
        if name == b'o' as u16 && args.len() >= 2 {
            // 囲い文字: 引数の 1 つが ○・□ などの 1 文字 (中の字は \s\up で上げてあることがある)。ルビ: 引数の 1 つが \s\up (上付き)
            let texts: Vec<Vec<u16>> = args.iter().map(|x| txt_v(&nodes, x)).collect();
            if let Some(ei) = texts.iter().position(|t| encl(trim(t))) {
                let inner: Vec<u16> = texts.iter().enumerate().filter(|(i, _)| *i != ei).flat_map(|(_, t)| t.iter().copied()).collect();
                let inner = trim(&inner);
                if !inner.is_empty() { put(1, inner, trim(&texts[ei]), &mut meta); continue; }
            }
            let up = args.iter().position(|a| a.len() == 1 && matches!(&nodes[a[0]], Node::F { name, opts, .. } if *name == b's' as u16 && opts.iter().any(|o| starts(o, "up"))));
            if let Some(up) = up {
                let base: Vec<u16> = texts.iter().enumerate().filter(|(i, _)| *i != up).flat_map(|(_, t)| t.iter().copied()).collect();
                if !base.is_empty() { put(2, &base, &texts[up], &mut meta); }
                continue;
            }
        }
        if name == b'x' as u16 {
            let t: Vec<u16> = args.iter().flat_map(|x| txt_v(&nodes, x)).collect();
            if !t.is_empty() { put(1, &t, &[0x25A1], &mut meta); }
            continue;
        }
        let o = txt_v(&nodes, &[ni]);
        if !o.is_empty() { put(0, &o, &[], &mut meta); }
    }
    *std::ptr::addr_of_mut!(crate::OUT_F64) = meta;
    set_result(text.iter().flat_map(|c| c.to_le_bytes()).collect());
    2
}
