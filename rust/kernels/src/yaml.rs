// 【追加 0.9931】YAML の読み (formats/data/data-read.ts の YAML)。0.9925 までは同梱の js-yaml 5.6.0 (MIT) の loadAll と
// Core Schema (CORE_SCHEMA に「安全な整数の外の 10 進の整数は字面のまま」を足したもの) だった。
// 字句と構文は saphyr-parser (MIT OR Apache-2.0、YAML 1.2 の試験集を全部通る読み手) の出来事 (event) を使い、
// 値の決め方は js-yaml の Core Schema と同じにここで書く:
//   ・素の字 (plain) は null (""・~・null・Null・NULL) → 真偽 (true・True・TRUE・false・False・FALSE) → 整数 (0o・0x・10 進) →
//     実数 (.inf・.nan・指数) → 文字の順。整数・実数は JS の parseInt・parseFloat と同じ値で、有限でなければ次の候補へ。
//     安全な整数の外の 10 進の整数は字面 (JsonNum) にする (0.785 からの決まり)。
//   ・明示のタグ (!!str・!!null・!!bool・!!int・!!float・!!seq・!!map と「!」) は js-yaml と同じ。ほかのタグは知らせて止める。
//   ・対応表の鍵は String(値) の文字 (null は "null"、数は JS の数の字)。入れ物・字面の数の鍵と同じ鍵は js-yaml と同じ知らせで止める。
//   ・別名 (*a) は、入れ物なら同じ物を指す (循環も作れる)。字の値は写す。
//   ・入れ物の入れ子は 100 段まで (js-yaml の maxDepth と同じ)。
//   ・構文の誤りを先に知らせる (js-yaml は文書全体を読んでから値を作る。値の誤りより後ろの構文の誤りもそちらが出る)。
// JS (src/app/formats/data/yaml-kernels.ts) には、手順の並び (OUT_F64) と字 (OUT_TEXT、UTF-16) で渡す:
//   0 = null、1 = true、2 = false、3 値 = 数、4 位置 長さ = 字、5 位置 長さ = 字面の数 (JsonNum)、
//   6 番号 = 並びの始め、7 番号 = 対応表の始め (番号は別名で指す入れ物の通し番号。指されないものは -1)、8 = 入れ物の終わり、
//   9 番号 = 入れ物の別名、10 位置 長さ = 次の値の鍵、11 = 文書の始め。
// 読めないとき yaml_read は 1 を返し、知らせは OUT_TEXT、位置 (0 から数えた行・桁) は OUT_F64 の 2 つ。
use crate::jsutil::js_num_push;
use crate::{text_clear, text_push, OUT_F64};
use saphyr_parser::{Event, Parser, ScalarStyle, Tag};
use std::collections::{HashMap, HashSet};

const MAX_DEPTH: usize = 100;   // js-yaml の DEFAULT_PARSER_OPTIONS.maxDepth (節の深さ。一番上が 1、100 段目の節で止める)
const CORE: &str = "tag:yaml.org,2002:";

#[derive(Clone)]
enum Val { Null, Bool(bool), Num(f64), Str(String), Big(String), Coll(i32) }   // 値 (Big は大きな整数の文字、Coll は入れ物の通し番号)

struct Frame { map: bool, id: i32, key: Option<Result<String, &'static str>>, keys: HashSet<String>, key_at: (f64, f64) }   // 開いている入れ物 1 段 (鍵と値の表か・番号・今の鍵・使った鍵)

struct B {   // YAML の出来事を JS に返す並びにする作業の状態
    out: Vec<f64>,
    frames: Vec<Frame>,
    anchors: HashMap<usize, Val>,   // 別名の番号 → 値 (入れ物は Coll(通し番号))
    next_id: i32,
    err: Option<String>,   // 値の誤り (構文の誤りが後ろにあればそちらを出すので、ここに取っておく)
    err_at: (f64, f64),   // その位置 (鍵の誤りは js-yaml と同じく鍵の位置)
    at: (f64, f64),   // 今の出来事の位置 (0 から数えた行・桁)
}

fn push_str(out: &mut Vec<f64>, op: f64, s: &str) { let (p, n) = text_push(s); out.push(op); out.push(p); out.push(n); }   // 文字を文字の置き場へ入れて (命令・位置・長さ) を出力に足す

/// JS の String(値) (鍵の字)。入れ物と字面の数は js-yaml が「object-based map does not support complex keys」で止める
fn key_of(v: &Val) -> Result<String, &'static str> {
    match v {
        Val::Null => Ok("null".into()),
        Val::Bool(b) => Ok(if *b { "true" } else { "false" }.into()),
        Val::Num(x) => { let mut s = String::new(); js_num_push(&mut s, *x); Ok(s) }
        Val::Str(s) => Ok(s.clone()),
        Val::Big(_) | Val::Coll(_) => Err("object-based map does not support complex keys"),
    }
}

// ---- Core Schema の字の値 (js-yaml の int_core・float_core・null_core・bool_core) ----
fn is_dec(s: &[u8]) -> bool { !s.is_empty() && s.iter().all(u8::is_ascii_digit) }   // 数字だけか (空は偽)
fn radix_digits(s: &[u8], r: u32) -> bool { !s.is_empty() && s.iter().all(|&c| (c as char).to_digit(r).is_some()) }   // 基数 r の数字だけか (空は偽)
/// parseInt(字, 基数) (字は基数の数字だけ。2・8・16 は jsnum の 0x などの読みと同じ丸め)
fn parse_radix(d: &[u8], r: u32) -> f64 {
    if r == 10 { return crate::jsnum::js_parse_int(d); }
    let mut t = vec![b'0', match r { 2 => b'b', 8 => b'o', _ => b'x' }];
    t.extend_from_slice(d);
    crate::jsnum::js_number(&t)
}
/// 整数の候補。explicit は !!int (2 進と符号つきの 0o・0x も)。値で表せなければ None (次の候補へ)
fn int_core(s: &str, explicit: bool) -> Option<Val> {
    let b = s.as_bytes();
    let (sign, body) = match b.first() { Some(b'-') => (-1.0, &b[1..]), Some(b'+') => (1.0, &b[1..]), _ => (1.0, b) };
    let signed = body.len() != b.len();
    let (r, d) = if body.starts_with(b"0b") { (2, &body[2..]) } else if body.starts_with(b"0o") { (8, &body[2..]) } else if body.starts_with(b"0x") { (16, &body[2..]) } else { (10, body) };
    let ok = match r {
        10 => is_dec(d),
        2 => explicit && radix_digits(d, 2),
        _ => (explicit || !signed) && radix_digits(d, r),
    };
    if !ok { return None; }
    let v = sign * parse_radix(d, r);
    if !v.is_finite() { return None; }
    // 【0.785 の決まり】安全な整数の外の 10 進の整数は字面のまま (先頭の + は外す)
    if !(v.fract() == 0.0 && v.abs() <= 9007199254740991.0) && r == 10 {
        let t = s.strip_prefix('+').unwrap_or(s);
        return Some(Val::Big(t.to_string()));
    }
    Some(Val::Num(v))
}
fn float_core(s: &str) -> Option<Val> {   // YAML の Core スキーマの浮動小数として読む (違えば None)
    let b = s.as_bytes();
    let body = match b.first() { Some(b'-') | Some(b'+') => &b[1..], _ => b };
    let special = matches!(body, b".inf" | b".Inf" | b".INF") || matches!(b, b".nan" | b".NaN" | b".NAN");
    if !special {
        // [0-9]+ (\.[0-9]*)? ([eE][-+]?[0-9]+)? | \.[0-9]+ ([eE][-+]?[0-9]+)?
        let mut i = 0;
        while i < body.len() && body[i].is_ascii_digit() { i += 1; }
        let int_n = i;
        let mut frac_n = 0;
        if i < body.len() && body[i] == b'.' { i += 1; let f0 = i; while i < body.len() && body[i].is_ascii_digit() { i += 1; } frac_n = i - f0; }
        if int_n == 0 && frac_n == 0 { return None; }
        if i < body.len() && (body[i] == b'e' || body[i] == b'E') {
            i += 1;
            if i < body.len() && (body[i] == b'+' || body[i] == b'-') { i += 1; }
            let e0 = i; while i < body.len() && body[i].is_ascii_digit() { i += 1; }
            if i == e0 { return None; }
        }
        if i != body.len() { return None; }
    }
    let neg = b.first() == Some(&b'-');
    let low = s.to_ascii_lowercase();
    let v = low.trim_start_matches(['+', '-']);
    if v == ".inf" { return Some(Val::Num(if neg { f64::NEG_INFINITY } else { f64::INFINITY })); }
    if v == ".nan" { return Some(Val::Num(f64::NAN)); }
    let x: f64 = v.parse().ok()?;   // parseFloat と同じ (正しく丸める)
    let x = if neg { -x } else { x };
    if x.is_finite() { Some(Val::Num(x)) } else { None }
}
fn null_core(s: &str) -> bool { matches!(s, "" | "~" | "null" | "Null" | "NULL") }   // Core スキーマの null の書き方か
fn bool_core(s: &str) -> Option<bool> { match s { "true" | "True" | "TRUE" => Some(true), "false" | "False" | "FALSE" => Some(false), _ => None } }   // Core スキーマの真偽の書き方なら真偽を返す

/// 素の字の値 (先頭の字で候補を選ぶ。js-yaml の resolveImplicitScalarTag)
fn implicit(s: &str) -> Val {
    let c = s.as_bytes().first().copied();
    match c {
        None | Some(b'~') | Some(b'n') | Some(b'N') => if null_core(s) { return Val::Null; },
        Some(b't') | Some(b'T') | Some(b'f') | Some(b'F') => if let Some(v) = bool_core(s) { return Val::Bool(v); },
        Some(b'-') | Some(b'+') | Some(b'0'..=b'9') => {
            if let Some(v) = int_core(s, false) { return v; }
            if let Some(v) = float_core(s) { return v; }
        }
        Some(b'.') => if let Some(v) = float_core(s) { return v; },
        _ => {}
    }
    Val::Str(s.to_string())
}

/// タグの名前 (js-yaml の tagNameFull と同じ形)。None は「!」(決まっていない = 字・既定の入れ物)
fn tag_name(t: &Tag) -> Option<String> {
    if t.handle.is_empty() && t.suffix == "!" { return None; }
    Some(format!("{}{}", t.handle, t.suffix))
}

impl B {
    fn fail(&mut self, m: String) { let at = self.at; self.fail_at(m, at); }   // いまの位置の失敗を覚える
    fn fail_at(&mut self, m: String, at: (f64, f64)) { if self.err.is_none() { self.err = Some(m); self.err_at = at; } }   // 位置 at の失敗を覚える (最初のものだけ)

    fn emit(&mut self, v: &Val) {   // 値 v を出力の命令にする
        match v {
            Val::Null => self.out.push(0.0),
            Val::Bool(b) => self.out.push(if *b { 1.0 } else { 2.0 }),
            Val::Num(x) => { self.out.push(3.0); self.out.push(*x); }
            Val::Str(s) => push_str(&mut self.out, 4.0, s),
            Val::Big(s) => push_str(&mut self.out, 5.0, s),
            Val::Coll(id) => { self.out.push(9.0); self.out.push(*id as f64); }
        }
    }
    /// 値を今の入れ物に入れる。対応表で鍵の番なら鍵として覚える (値は出さない)。入れ物の別名は 9 番で出す
    fn add(&mut self, v: Val) {
        let Some(f) = self.frames.last_mut() else { self.emit(&v); return; };
        if !f.map { self.emit(&v); return; }
        match f.key.take() {
            None => {
                // 鍵にできない値 (字面の数・入れ物) は、js-yaml と同じく値が揃ったときに知らせる (値の中の誤りが先)
                f.key = Some(key_of(&v));
                f.key_at = self.at;
            }
            Some(Err(e)) => { let at = f.key_at; self.fail_at(e.to_string(), at) }
            Some(Ok(k)) => {
                if !f.keys.insert(k.clone()) { let at = f.key_at; self.fail_at("duplicated mapping key".into(), at); return; }
                push_str(&mut self.out, 10.0, &k);
                self.emit(&v);
            }
        }
    }
    /// 入れ物の始め。対応表の値の番なら鍵を先に出す
    fn open(&mut self, map: bool, anchor: usize) -> bool {
        if self.frames.len() + 1 >= MAX_DEPTH { self.fail(format!("nesting exceeded maxDepth ({})", MAX_DEPTH)); return false; }
        if let Some(f) = self.frames.last_mut() {
            if f.map {
                match &f.key {
                    None => { /* 鍵が入れ物: 中身は作るが鍵にはできない (閉じたときに止める) */ }
                    Some(Err(_)) => { /* 鍵にできない鍵: 値の入れ物を閉じたときに知らせる (値の中の誤りが先) */ }
                    Some(Ok(k)) => {
                        let k = k.clone();
                        if !f.keys.insert(k.clone()) { let at = f.key_at; self.fail_at("duplicated mapping key".into(), at); }
                        push_str(&mut self.out, 10.0, &k);
                    }
                }
            }
        }
        let id = if anchor > 0 { let id = self.next_id; self.next_id += 1; self.anchors.insert(anchor, Val::Coll(id)); id } else { -1 };
        self.out.push(if map { 7.0 } else { 6.0 });
        self.out.push(id as f64);
        self.frames.push(Frame { map, id, key: None, keys: HashSet::new(), key_at: self.at });
        true
    }
    fn close(&mut self) {   // いまの入れ子を閉じる (命令 8 を出し、キーだけが残っていればエラーにする)
        let Some(f) = self.frames.pop() else { return };
        self.out.push(8.0);
        if f.map && f.key.is_some() { self.fail("incomplete mapping pair in event stream".into()); }
        // 入れ物は値として出し終えている。親が対応表で鍵の番なら (入れ物が鍵) 止める
        if let Some(p) = self.frames.last_mut() {
            if p.map {
                match p.key.take() {
                    None => { p.key = Some(Err("object-based map does not support complex keys")); p.key_at = f.key_at; }
                    Some(Err(e)) => { let at = p.key_at; self.fail_at(e.to_string(), at); }
                    Some(Ok(_)) => {}   // 値の番だった (鍵は open で出した)
                }
            }
        }
        let _ = f.id;
    }
    fn scalar(&mut self, v: &str, style: ScalarStyle, anchor: usize, tag: Option<&Tag>) {   // 字の節 1 つを値にして、今の並び・対応表に入れる
        // 空の節 (「k:」の値など、字もタグも別名の印も無いもの) は js-yaml では節を読まないので深さに数えない
        // 対応表の鍵の字も数えない (js-yaml は鍵を節として読まない)
        let empty = v.is_empty() && style == ScalarStyle::Plain && tag.is_none() && anchor == 0;
        let is_key = self.frames.last().is_some_and(|f| f.map && f.key.is_none());
        if !empty && !is_key && self.frames.len() + 1 >= MAX_DEPTH { self.fail(format!("nesting exceeded maxDepth ({})", MAX_DEPTH)); return; }
        let val = match tag.map(tag_name) {
            Some(Some(name)) => match self.explicit(v, &name, anchor) { Some(x) => x, None => return },
            Some(None) => Val::Str(v.to_string()),
            None => if style == ScalarStyle::Plain { implicit(v) } else { Val::Str(v.to_string()) },
        };
        if let Val::Coll(_) = val { return; }   // 空の入れ物 (explicit が出した)
        if anchor > 0 { self.anchors.insert(anchor, val.clone()); }
        self.add(val);
    }
    /// 明示のタグの字 (js-yaml の constructScalar)。読めなければ知らせて None
    fn explicit(&mut self, v: &str, name: &str, anchor: usize) -> Option<Val> {
        let bad = |b: &mut B| { b.fail(format!("cannot resolve a node with !<{}> explicit tag", name)); None };
        let Some(kind) = name.strip_prefix(CORE) else { self.fail(format!("unknown scalar tag !<{}>", name)); return None; };
        match kind {
            "str" => Some(Val::Str(v.to_string())),
            "null" => if null_core(v) { Some(Val::Null) } else { bad(self) },
            "bool" => match bool_core(v) { Some(x) => Some(Val::Bool(x)), None => bad(self) },
            "int" => match int_core(v, true) { Some(x) => Some(x), None => bad(self) },
            "float" => match float_core(v) { Some(x) => Some(x), None => bad(self) },
            "seq" | "map" => {
                if !v.is_empty() { return bad(self); }
                // 空の入れ物 (open と close を続けて出す)
                if self.open(kind == "map", anchor) { self.close(); }
                Some(Val::Coll(-1))
            }
            _ => { self.fail(format!("unknown scalar tag !<{}>", name)); None }
        }
    }
}

/// YAML の文字 (UTF-8) を読む。0 = 読めた、1 = 読めない (知らせは OUT_TEXT、行・桁は OUT_F64)
#[no_mangle]
pub unsafe extern "C" fn yaml_read(p: *const u8, n: usize) -> u32 {
    text_clear();
    OUT_F64 = Vec::new();
    let src = match std::str::from_utf8(crate::bytes(p, n)) { Ok(s) => s, Err(_) => { text_push("UTF-8 ではありません"); OUT_F64 = vec![0.0, 0.0]; return 1; } };
    let mut b = B { out: Vec::new(), frames: Vec::new(), anchors: HashMap::new(), next_id: 0, err: None, err_at: (0.0, 0.0), at: (0.0, 0.0) };
    let mut in_doc = false;
    for ev in Parser::new_from_str(src) {
        let (e, span) = match ev {
            Ok(x) => x,
            Err(e) => {
                text_clear();
                text_push(e.info());
                OUT_F64 = vec![e.marker().line().saturating_sub(1) as f64, e.marker().col() as f64];
                return 1;
            }
        };
        if b.err.is_some() { continue; }   // 値の誤りの後も、構文の誤りを探して読み進める
        b.at = (span.start.line().saturating_sub(1) as f64, span.start.col() as f64);
        match e {
            Event::DocumentStart(_) => { in_doc = true; b.anchors.clear(); b.next_id = 0; b.out.push(11.0); }
            Event::DocumentEnd => { in_doc = false; }
            Event::Scalar(v, style, anchor, tag) => { b.scalar(&v, style, anchor, tag.as_deref()); }
            Event::SequenceStart(anchor, ref tag) | Event::MappingStart(anchor, ref tag) => {
                let map = matches!(e, Event::MappingStart(..));
                let want = if map { "map" } else { "seq" };
                if let Some(t) = tag.as_deref() {
                    if let Some(name) = tag_name(t) {
                        if name != format!("{}{}", CORE, want) { b.fail(format!("unknown {} tag !<{}>", if map { "mapping" } else { "sequence" }, name)); }
                    }
                }
                if b.err.is_none() { b.open(map, anchor); }
            }
            Event::SequenceEnd | Event::MappingEnd => b.close(),
            Event::Alias(id) => {
                if b.frames.len() + 1 >= MAX_DEPTH { b.fail(format!("nesting exceeded maxDepth ({})", MAX_DEPTH)); continue; }
                match b.anchors.get(&id).cloned() {
                    Some(v) => b.add(v),
                    None => b.fail("unidentified alias".into()),
                }
            }
            _ => {}
        }
    }
    let _ = in_doc;
    if let Some(m) = b.err { text_clear(); text_push(&m); OUT_F64 = vec![b.err_at.0, b.err_at.1]; return 1; }
    OUT_F64 = b.out;
    0
}
