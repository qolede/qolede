// 【追加 0.12391】青空文庫の番号の無い外字の説明 (「魚＋昜」「くさかんむり／稾」「「螢」の「虫」に代えて「火」」など) を、漢字の部品の表で Unicode の字にする
// (作者の決定 2026-12-26)。説明を部品の並びに直し、同じ並びの字を表から探す。候補が 1 つに決まらないものは字にしない (違う字を出さないため)。
//
/*! 漢字の部品の表 (ids.bin) は CJKVI Database の ids.txt (Copyright (c) 2014-2017 CJKVI Database、CHISE IDS Database をもとにしたもの、
 *  GPL-2.0 以降) から、使う範囲の字だけを tools/ids-pack.mjs で詰めた。 https://github.com/cjkvi/cjkvi-ids https://www.chise.org/ */
use std::collections::HashMap;
use std::sync::OnceLock;

const RANGES: [(u32, u32); 3] = [(0x4E00, 0x9FFF), (0x3400, 0x4DBF), (0x20000, 0x2A6DF)];   // tools/ids-pack.mjs と同じ並び

/// 部品の並び。S は 1 つの字か部品、T は組み立て。種類は H (左右)・V (上下)・O (囲み・重ね)
#[derive(Clone, PartialEq)]
enum Ids { S(char), T(char, Vec<Ids>) }
use Ids::{S, T};

/// 同じ部品の別の形をそろえる
fn same(c: char) -> char {
    match c {
        '⺿' | '⺾' | '䒑' | '艸' => '艹', '⻌' | '⻍' | '⻎' | '⻏' if c != '⻏' => '辶', '⻏' | '⻖' => '阝', '𧾷' | '⻊' => '足', '飠' | '𩙿' | '𠋑' | '⻞' | '⻟' => '食',
        '玉' | '𤣩' | '⺩' => '王', '礻' | '⺭' => '示', '⺡' => '氵', '⺘' => '扌', '⺖' => '忄', '⺨' => '犭', '糹' | '糸' | '⺯' => '糸', '訁' => '言', '釒' => '金', '牜' => '牛', '⺮' => '竹',
        '⻂' => '衤', '⺣' => '灬', '⺅' => '亻', '⻗' => '雨', '⺼' => '月', '爫' => '爫', '⺲' | '㓁' => '罒', '⺌' => '小', '青' => '靑', '黒' => '黑', '戸' | '户' => '戶', '囬' => '回', '襾' => '覀', _ => c
    }
}
struct Table { own: HashMap<char, Vec<Ids>>, key: HashMap<String, Vec<(char, bool)>> }   // 字 → 組み立て、並びの鍵 → 字 (1 番目の組み立てか)

fn parse(c: &[char], i: &mut usize, depth: u32) -> Option<Ids> {   // 「⿰魚昜」を読む
    let x = *c.get(*i)?;
    *i += 1;
    let (op, n) = match x { '⿰' => ('H', 2), '⿲' => ('H', 3), '⿱' => ('V', 2), '⿳' => ('V', 3), '⿴'..='⿻' => ('O', 2), _ => return Some(S(x)) };
    if depth > 12 { return None; }
    Some(T(op, (0..n).map(|_| parse(c, i, depth + 1)).collect::<Option<_>>()?))
}
/// いちばん細かい部品までほどいた並びを鍵にする。左右・上下の続きは 1 つにまとめる
fn key(own: &HashMap<char, Vec<Ids>>, x: &Ids, o: &mut String, inside: char, depth: u32) {
    match x {
        S(c) => { let c = same(*c); match own.get(&c) { Some(v) if depth < 16 => key(own, &v[0], o, inside, depth + 1), _ => o.push(c) } }
        T(op, v) => {
            let join = *op == inside && *op != 'O';
            if !join { o.push(*op); }
            for k in v { key(own, k, o, *op, depth + 1); }
            if !join { o.push('.'); }
        }
    }
}
fn table() -> &'static Table {   // 同梱の字の組み立ての表 (ids.bin) を初回だけ展開して、字 → 部品の並びと、逆引きの表にする
    static T0: OnceLock<Table> = OnceLock::new();
    T0.get_or_init(|| {
        let raw = crate::inflate::run_cap(include_bytes!("ids.bin"), 8 << 20).map_or_default(|x| x.0);
        let txt = String::from_utf8(raw).unwrap_or_default();
        let mut own: HashMap<char, Vec<Ids>> = HashMap::new();
        for (n, l) in RANGES.iter().flat_map(|r| r.0..=r.1).zip(txt.split('\n')) {
            let Some(c) = char::from_u32(n) else { continue };
            let s: Vec<char> = l.chars().collect();
            let (mut i, mut v) = (0, Vec::new());
            while i < s.len() { let Some(x) = parse(&s, &mut i, 0) else { break }; v.push(x); }
            if !v.is_empty() { own.insert(c, v); }
        }
        let mut k: HashMap<String, Vec<(char, bool)>> = HashMap::new();
        for (&c, v) in &own { for (i, x) in v.iter().enumerate() { let mut s = String::new(); key(&own, x, &mut s, ' ', 0); let e = k.entry(s).or_default(); if !e.iter().any(|x| x.0 == c) { e.push((c, i == 0)); } } }
        Table { own, key: k }
    })
}

/// 部首の呼び名 → 部品
fn named(s: &str) -> Option<char> {
    Some(match s {
        "にんべん" => '亻', "ぎょうにんべん" => '彳', "てへん" => '扌', "ころもへん" => '衤', "しめすへん" => '示', "足へん" | "あしへん" => '足', "さんずい" => '氵', "にすい" => '冫', "りっしんべん" => '忄',
        "けものへん" => '犭', "こざとへん" | "おおざと" => '阝', "くさかんむり" | "草かんむり" => '艹', "たけかんむり" | "竹かんむり" => '竹', "うかんむり" => '宀', "わかんむり" => '冖', "あなかんむり" | "穴かんむり" => '穴',
        "あめかんむり" | "雨かんむり" => '雨', "とらかんむり" | "とらがしら" => '虍', "あみがしら" => '罒', "なべぶた" => '亠', "ひとやね" => '𠆢', "やまいだれ" => '疒', "まだれ" => '广', "がんだれ" => '厂', "しかばね" => '尸',
        "しんにょう" | "しんにゅう" | "二点しんにょう" | "二点しんにゅう" | "一点しんにょう" | "一点しんにゅう" => '辶', "えんにょう" => '廴', "風にょう" => '風', "そうにょう" | "走にょう" => '走', "鬼にょう" | "きにょう" => '鬼', "麦にょう" | "ばくにょう" => '麥',
        "くにがまえ" => '囗', "もんがまえ" | "門がまえ" => '門', "つつみがまえ" => '勹', "はこがまえ" => '匚', "きがまえ" => '气', "ぎょうがまえ" => '行', "りっとう" => '刂', "れんが" | "れっか" => '灬', "ぼくづくり" | "のぶん" => '攵',
        "きへん" | "木へん" => '木', "ごんべん" | "言べん" => '言', "かねへん" | "金へん" => '金', "いとへん" | "糸へん" => '糸', "にくづき" | "月へん" => '月', "口へん" | "くちへん" => '口', "土へん" | "つちへん" => '土', "女へん" | "おんなへん" => '女',
        "虫へん" | "むしへん" => '虫', "馬へん" | "うまへん" => '馬', "石へん" | "いしへん" => '石', "王へん" | "おうへん" | "たまへん" => '王', "魚へん" | "さかなへん" | "うおへん" => '魚', "目へん" | "めへん" => '目', "米へん" | "こめへん" => '米',
        "食へん" | "しょくへん" => '食', "車へん" | "くるまへん" => '車', "耳へん" | "みみへん" => '耳', "舟へん" | "ふねへん" => '舟', "のぎへん" => '禾', "おおがい" => '頁', "ふるとり" => '隹', "るまた" | "ほこづくり" => '殳', "あくび" => '欠',
        _ => return None
    })
}
fn open1(t: &Table, x: Ids) -> Ids { if let S(c) = x { t.own.get(&same(c)).map_or(x, |v| v[0].clone()) } else { x } }   // 1 段だけほどく
fn norm(t: &Table, x: &Ids) -> String { let mut s = String::new(); key(&t.own, x, &mut s, ' ', 0); s }

/// 説明の読み取り。項 = 字・部首の呼び名・「○のつくり」・（…）、つなぎ = ＋ (左右か囲み)・／ (上下)・＜ (囲み)・－ (除く)。
/// （…） の中と全体は 「…」の「…」に代えて「…」 でもよい
struct P<'a> { s: Vec<char>, i: usize, t: &'a Table, depth: u32 }
impl P<'_> {
    fn eat(&mut self, w: &str) -> Option<()> {   // 決まった語を読み進める
        for c in w.chars() { if self.s.get(self.i) != Some(&c) { return None; } self.i += 1; }
        Some(())
    }
    fn quoted(&mut self) -> Option<Vec<Ids>> { self.eat("「")?; let v = self.expr()?; self.eat("」")?; Some(v) }
    fn phrase(&mut self) -> Option<Vec<Ids>> {   // 「X」、「X」の「Y」に代えて「Z」
        let mut x = self.quoted()?;
        while self.s.get(self.i) == Some(&'の') {
            self.i += 1;
            let y = self.quoted()?;
            self.eat("に代えて")?;
            let z = self.quoted()?;
            let mut out = Vec::new();
            for a in &x { for b in &y { for c in &z {
                if out.len() > 64 { return None; }
                let mut n = 0;
                let r = swap(self.t, a, &norm(self.t, b), c, &mut n, 0);
                if n == 1 { out.push(r); }
            } } }
            if out.is_empty() { return None; }
            x = out;
        }
        Some(x)
    }
    fn expr(&mut self) -> Option<Vec<Ids>> {   // ＋ は 2 とおりに読めるので、候補の並びで返す
        self.depth += 1;
        if self.depth > 8 { return None; }
        let mut items = vec![self.term()?];
        let mut op = None;
        while let Some(&c) = self.s.get(self.i) {
            if !matches!(c, '＋' | '／' | '＜' | '－') { break; }
            if op.is_some_and(|o| o != c) { return None; }
            op = Some(c);
            self.i += 1;
            items.push(self.term()?);
        }
        self.depth -= 1;
        let Some(op) = op else { return items.pop() };
        let mut all: Vec<Vec<Ids>> = vec![vec![]];   // 項の候補の組み合わせ
        for it in items { all = all.iter().flat_map(|a| it.iter().map(|x| { let mut v = a.clone(); v.push(x.clone()); v }).collect::<Vec<_>>()).collect(); if all.len() > 64 { return None; } }
        let mut out = Vec::new();
        for v in all {
            match op {
                '－' => if let Some(x) = self.without(&v) { out.push(x) },
                '＋' => { out.push(T('H', v.clone())); if v.len() == 2 { out.push(T('O', v)); } }
                '／' => { out.push(T('V', v.clone())); if v.len() == 2 { out.push(T('O', v)); } }
                _ => if v.len() == 2 { out.push(T('O', v)); }
            }
        }
        if out.is_empty() { None } else { Some(out) }
    }
    fn without(&self, v: &[Ids]) -> Option<Ids> {   // 「麈－鹿」: 部品を順に除く
        let mut a = v[0].clone();
        for b in &v[1..] { a = drop1(self.t, &a, &norm(self.t, b), 0)?; }
        Some(a)
    }
    fn term(&mut self) -> Option<Vec<Ids>> {   // 項 1 つ (字・部首の呼び名・「○のつくり」・（…）) を読んで、当てはまる形の候補を返す
        if self.s.get(self.i) == Some(&'（') {
            self.i += 1;
            let x = if self.s.get(self.i) == Some(&'「') { self.phrase()? } else { self.expr()? };
            self.eat("）")?;
            return Some(x);
        }
        let a = self.i;
        while self.s.get(self.i).is_some_and(|c| !"＋／＜－（）「」、".contains(*c)) { self.i += 1; }
        let w: String = self.s[a..self.i].iter().collect();
        let mut c = w.chars();
        let x = c.next()?;
        let rest = c.as_str();
        if rest.is_empty() { return Some(vec![S(x)]); }
        if let Some(y) = w.strip_prefix("二点しんにょうの").or_else(|| w.strip_prefix("一点しんにょうの")) { let mut c = y.chars(); return c.next().filter(|_| c.next().is_none()).map(|c| vec![S(c)]); }
        if let Some(n) = named(&w) { return Some(vec![S(n)]); }
        if w == "戸の旧字" { return Some(vec![S('戶')]); }
        // 「○のつくり」など、ほかの字の一部
        let T(op, v) = open1(self.t, S(x)) else { return None };
        let (want, last) = match rest { "のつくり" => ('H', true), "のへん" => ('H', false), "の脚" | "の下" => ('V', true), "のかんむり" | "の冠" | "の上" => ('V', false), "のにょう" | "のたれ" | "のかまえ" => ('O', false), "の中" => ('O', true), _ => return None };
        if op != want && !(op == 'O' && last) { return None; }
        if last { v.into_iter().next_back() } else { v.into_iter().next() }.map(|x| vec![x])
    }
}
/// 部品 k (鍵) を 1 つ除く。すぐ下に無ければ、1 つ細かい段で除く
fn drop1(t: &Table, a: &Ids, k: &str, depth: u32) -> Option<Ids> {
    let T(op, mut p) = open1(t, a.clone()) else { return None };
    if let Some(i) = p.iter().position(|x| norm(t, x) == k) {
        p.remove(i);
        return if p.len() == 1 { p.pop() } else { Some(T(op, p)) };
    }
    if depth > 4 { return None; }
    let i = (0..p.len()).find_map(|i| drop1(t, &p[i], k, depth + 1).map(|x| (i, x)))?;
    p[i.0] = i.1;
    Some(T(op, p))
}
/// 字 x の中の部品 y を z に替える。替えた数を n に足す
fn swap(t: &Table, x: &Ids, y: &str, z: &Ids, n: &mut u32, depth: u32) -> Ids {
    if norm(t, x) == y { *n += 1; return z.clone(); }
    match x {
        S(c) => match t.own.get(&same(*c)) { Some(v) if depth < 12 => { let m = *n; let r = swap(t, &v[0], y, z, n, depth + 1); if *n > m { r } else { x.clone() } } _ => x.clone() },
        T(op, v) => T(*op, v.iter().map(|k| swap(t, k, y, z, n, depth + 1)).collect())
    }
}

/// JIS X 0208 (第 1・第 2 水準) にある字か。青空文庫ではそのまま書ける字なので、外字の答えにはならない (「木＋市」は柿でなく杮)
fn plain(c: char) -> bool { let mut b = [0u8; 4]; matches!(*encoding_rs::EUC_JP.encode(c.encode_utf8(&mut b)).0, [0xB0..=0xF4, _]) }

/// 迷いの無い答えか。間違った字を出すより、字にしない (〓) ほうを選ぶ
fn sure(c: char, n: usize, swapped: bool) -> bool {
    // 形の近い別の字のことがある字。中国の簡体字 (巠→圣、彔→录) と、同じ部品の字が別にあるもの
    if "泾痉渌另慤𧺯".contains(c) { return false; }
    // めったに使わない範囲 (拡張 B) の字は、ほかに候補があるときと、部品の入れ替えで求めたときは決めない
    (c as u32) < 0x20000 || (n == 1 && !swapped)
}

/// 外字の説明 → 字。底本のページ・行 (「、10-17」) は付いていてもよい
pub fn find(s: &str) -> Option<char> {
    if !s.starts_with('「') || !s.contains(['＋', '／', '＜', '－', '−', 'の']) { return None; }
    let t = table();
    let mut p = P { s: s.trim().chars().map(|c| if c == '−' { '－' } else { c }).collect(), i: 0, t, depth: 0 };
    let cands = p.phrase()?;
    if !matches!(p.s.get(p.i), None | Some('、')) || p.s.get(p.i + 1) == Some(&'「') { return None; }
    let swapped = s.contains("代えて");
    // 先の読み方 (＋ は左右、／ は上下) を優先する。1 番目の組み立てが合う字、ふつうの漢字の範囲の字を先に見て、1 つに決まるものだけ
    for x in &cands {
        let Some(v) = t.key.get(&norm(t, x)) else { continue };
        let v: Vec<(char, bool)> = v.iter().copied().filter(|x| !plain(x.0)).collect();
        let pick = |f: &dyn Fn(&(char, bool)) -> bool| { let mut i = v.iter().filter(|x| f(x)); (i.next().map(|x| x.0), i.next().is_some()) };
        for f in [&(|x: &(char, bool)| x.1 && (x.0 as u32) < 0x10000) as &dyn Fn(&(char, bool)) -> bool, &|x| x.1, &|x| (x.0 as u32) < 0x10000, &|_| true] {
            match pick(f) { (Some(c), false) => return Some(c).filter(|&c| sure(c, v.len(), swapped)), (Some(_), true) => return None, _ => {} }
        }
    }
    None
}
