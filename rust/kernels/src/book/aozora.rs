// 【追加 0.12391】青空文庫の書式のテキストを、章ごとの HTML に直す (画面は src/app/formats/ebook/aozora-read.ts が EPUB の本の形にして見せる)。
//
// 書式は青空文庫の「注記一覧」(https://www.aozora.gr.jp/annotation/) に公開されている。プログラムは写さず、一覧を読んで書いた。
//   ルビ      《…》。付く字は ｜ から、無ければ同じ種類の字 (漢字・ひらがな・カタカナ・英数字) の続き
//   注記      ［＃…］。改ページ・見出し・字下げ・地付き・傍点・傍線・太字・斜体・縦中横・割り注・文字の大きさ・罫囲み・横組み・訓点・挿絵
//   外字      ※［＃「…」、第3水準1-84-14］・※［＃…、U+6677、…］。面区点は jisx0213.txt (JIS X 0213 の表) で字にする。字に無いものは 〓
//   アクセント 〔e'tude〕 (アクセント分解)、くの字点 ／＼・／″＼
// 分からない注記は小さい字でそのまま残す (黙って消さない)。
// 返す JSON: { title, creators, sections: [{ html }], toc: [{ label, sec, id, depth }], images: [名前] }
use crate::set_result;
use crate::base::xml::json_str;

const JISX0213: &str = include_str!("jisx0213.txt");   // 「面-区 94 字」の行。. は JIS X 0208 と同じか空き、( ) は 2 つの符号位置で 1 字
const SPLIT_HEAD: usize = 30_000;   // 改ページの無い長い章は、この字数を過ぎた最初の大見出し・中見出しで分ける
const SPLIT_ANY: usize = 100_000;   // 見出しも無ければ、この字数を過ぎた行で分ける

/// 面区点の字。JIS X 0208 の字は EUC-JP として読む
fn men_ku_ten(p: u32, r: u32, c: u32) -> Option<String> {
    if !(1..=2).contains(&p) || !(1..=94).contains(&r) || !(1..=94).contains(&c) { return None; }
    let head = format!("{p}-{r} ");
    if let Some(l) = JISX0213.lines().find_map(|l| l.strip_prefix(&head)) {
        let mut it = l.chars();
        let mut k = 0;
        while let Some(ch) = it.next() {
            k += 1;
            // ( ) は中に字が 2 つあるときだけ組 (字としての括弧は表に無い)
            let s: String = if ch == '(' { it.by_ref().take_while(|&x| x != ')').collect() } else { ch.into() };
            if k == c { if s != "." { return Some(s); } break; }
        }
    }
    if p == 2 { return None; }
    let b = [r as u8 + 0xA0, c as u8 + 0xA0];
    encoding_rs::EUC_JP.decode_without_bom_handling_and_without_replacement(&b).map(|s| s.into_owned())
}
/// 「1-84-14」の形が s の中にあれば、その字
fn find_mkt(s: &str) -> Option<String> {
    let mut d = 0;   // かぎ括弧の深さ。説明の中で引いた別の字の番号 (「馬＋「…、2-14-72」のつくり」) は見ない
    let b: Vec<char> = s.chars().map(|c| { match c { '「' => d += 1, '」' => d -= 1, _ => {} } if d > 1 { ' ' } else { c } }).collect();
    let num = |i: &mut usize| { let a = *i; let mut n = 0u32; while *i < b.len() && b[*i].is_ascii_digit() && *i - a < 3 { n = n * 10 + b[*i] as u32 - 48; *i += 1; } (*i > a).then_some(n) };
    for s0 in 0..b.len() {
        if !b[s0].is_ascii_digit() || (s0 > 0 && (b[s0 - 1].is_ascii_digit() || b[s0 - 1] == '-')) { continue; }
        let mut i = s0;
        let Some(p) = num(&mut i) else { continue };
        if b.get(i) != Some(&'-') { continue; }
        i += 1;
        let Some(r) = num(&mut i) else { continue };
        if b.get(i) != Some(&'-') { continue; }
        i += 1;
        let Some(c) = num(&mut i) else { continue };
        if let Some(x) = men_ku_ten(p, r, c) { return Some(x); }
    }
    None
}
/// 「U+6677」が s の中にあれば、その字
fn find_uni(s: &str) -> Option<String> {
    let at = s.find("U+").or_else(|| s.find("u+"))? + 2;
    let h: String = s[at..].chars().take_while(|c| c.is_ascii_hexdigit()).take(6).collect();
    let c = char::from_u32(u32::from_str_radix(&h, 16).ok()?)?;
    (!c.is_control()).then(|| c.into())
}

/// 濁点・半濁点の付いた仮名。1 字のものが Unicode に無ければ、合わせる濁点 (U+3099・U+309A) を付ける
fn voiced(c: char, semi: bool) -> Option<String> {
    if let Some(x) = voiced1(c, semi) { return Some(x.into()); }
    matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヶ' | 'ㇰ'..='ㇿ').then(|| [c, if semi { '\u{309A}' } else { '\u{3099}' }].iter().collect())
}
fn voiced1(c: char, semi: bool) -> Option<char> {   // 1 字のもの
    const A: &str = "かきくけこさしすせそたちつてとはひふへほカキクケコサシスセソタチツテトハヒフヘホ";
    if semi { return "はひふへほハヒフヘホ".contains(c).then(|| char::from_u32(c as u32 + 2)).flatten(); }
    Some(match c { 'う' => 'ゔ', 'ウ' => 'ヴ', 'ワ' => 'ヷ', 'ヰ' => 'ヸ', 'ヱ' => 'ヹ', 'ヲ' => 'ヺ', 'ゝ' => 'ゞ', 'ヽ' => 'ヾ', _ if A.contains(c) => return char::from_u32(c as u32 + 1), _ => return None })
}
/// 番号の無い外字の説明のうち、Unicode の字に決まるもの (「二の字点」「ローマ数字3」「丸1」「小書き片仮名ヒ」「濁点付き片仮名ヱ」など)。
/// 説明の後ろの、底本のページ・行 (「、10-17」) は見ない。字の形を「木＋○」のように部品で説明したものは、ここでは決められない
fn find_name(s: &str) -> Option<String> {
    let s = s.split('、').next()?.trim();
    let one = |c: char| Some(c.to_string());
    if let Some(c) = match s {
        "二の字点" => Some('〻'), "より" | "合字より" | "「より」の合字" => Some('ゟ'), "コト" | "こと" | "合字コト" | "「コト」の合字" => Some('ヿ'), "ます記号" => Some('〼'), "蛇の目" => Some('◉'),
        "歌記号" | "庵点" => Some('〽'), "感嘆符二つ" => Some('‼'), "疑問符二つ" => Some('⁇'), "疑問符感嘆符" => Some('⁈'), "感嘆符疑問符" => Some('⁉'),
        _ => None
    } { return one(c); }
    if s == "「卍」を左右反転したもの" { return one('卐'); }
    if s == "感嘆符三つ" { return Some("!!!".into()); }
    let last = |p: &[&str]| p.iter().find_map(|p| s.strip_prefix(p)).and_then(|r| { let mut c = r.trim_matches(['「', '」']).chars(); c.next().filter(|_| c.next().is_none()) });   // 頭の語の後ろの 1 字
    if let Some(c) = last(&["濁点付き平仮名", "濁点付き片仮名", "濁点付き"]) { return voiced(c, false); }
    if let Some(c) = last(&["半濁点付き平仮名", "半濁点付き片仮名", "半濁点付き"]) { return voiced(c, true); }
    if let Some(c) = last(&["小書き平仮名", "小書き片仮名", "小書き"]) {
        const L: &str = "あいうえおつやゆよわかけアイウエオツヤユヨワカケクシストヌハヒフヘホムラリルレロこゐゑをコヰヱヲン";
        const S: &str = "ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ\u{1B132}\u{1B150}\u{1B151}\u{1B152}\u{1B155}\u{1B164}\u{1B165}\u{1B166}\u{1B167}";
        return L.chars().position(|x| x == c).and_then(|i| S.chars().nth(i)).and_then(one);
    }
    if let Some(c) = enclosed(s).or_else(|| unit(s)).or_else(|| greek(s)) { return one(c); }
    // 番号の付いた字。数は半角・全角
    let num = |p: &str| -> Option<u32> { let r: String = s.strip_prefix(p)?.trim_end_matches(['）', ')']).chars().map(|c| match c { '０'..='９' => char::from((c as u32 - '０' as u32) as u8 + b'0'), c => c }).collect(); r.parse().ok().filter(|&n| n > 0) };
    let at = |base: u32, n: u32| char::from_u32(base + n - 1).and_then(one);
    if let Some(n) = num("ローマ数字").or_else(|| num("ローマ数字大文字")) { return if n <= 12 { at(0x2160, n) } else { None }; }
    if let Some(n) = num("ローマ数字小文字").or_else(|| num("小文字ローマ数字")) { return if n <= 12 { at(0x2170, n) } else { None }; }
    if let Some(n) = num("丸") { return match n { 1..=20 => at(0x2460, n), 21..=35 => at(0x3251, n - 20), 36..=50 => at(0x32B1, n - 35), _ => None }; }
    if let Some(n) = num("黒丸") { return match n { 1..=10 => at(0x2776, n), 11..=20 => at(0x24EB, n - 10), _ => None }; }
    if let Some(n) = num("括弧付き").or_else(|| num("（")) { return if n <= 20 { at(0x2474, n) } else { None }; }
    None
}
/// 丸・四角で囲んだ字 (「丸A大文字」「黒四角M大文字」「丸印」「丸ア」)
fn enclosed(s: &str) -> Option<char> {
    let (k, r) = [("黒丸", 1), ("黒四角", 3), ("丸", 0), ("四角", 2)].iter().find_map(|x| Some((x.1, s.strip_prefix(x.0)?)))?;
    let mut c = r.chars();
    let x = c.next()?;
    let x = match x { 'Ａ'..='Ｚ' | 'ａ'..='ｚ' => char::from_u32(x as u32 - 0xFEE0)?, _ => x };
    let at = |base: u32, a: char| char::from_u32(base + x as u32 - a as u32);
    match (c.as_str(), x) {
        ("大文字", 'A'..='Z' | 'a'..='z') => char::from_u32([0x24B6, 0x1F150, 0x1F130, 0x1F170][k] + x.to_ascii_uppercase() as u32 - 'A' as u32),
        ("小文字", 'A'..='Z' | 'a'..='z') if k == 0 => char::from_u32(0x24D0 + x.to_ascii_uppercase() as u32 - 'A' as u32),
        ("", 'A'..='Z') if k == 0 => at(0x24B6, 'A'), ("", 'a'..='z') if k == 0 => at(0x24D0, 'a'),
        ("", _) if k == 0 => {
            const KATA: &str = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヰヱヲ";
            const KAN: &str = "一二三四五六七八九十月火水木金土日株有社名特財祝労秘男女適優印注項休写正上中下左右医宗学監企資協夜";
            KATA.chars().position(|y| y == x).and_then(|i| char::from_u32(0x32D0 + i as u32)).or_else(|| KAN.chars().position(|y| y == x).and_then(|i| char::from_u32(0x3280 + i as u32)))
        }
        _ => None
    }
}
/// 1 字に詰めた単位の名前 (「全角ミリ」) と分数 (「8分の5」)
fn unit(s: &str) -> Option<char> {
    const U: &str = "アパート アルファ アンペア アール イニング インチ ウォン エスクード エーカー オンス オーム カイリ カラット カロリー ガロン ガンマ ギガ ギニー キュリー ギルダー キロ キログラム キロメートル キロワット グラム グラムトン クルゼイロ クローネ ケース コルナ コーポ サイクル サンチーム シリング センチ セント ダース デシ ドル トン ナノ ノット ハイツ パーセント パーツ バーレル ピアストル ピクル ピコ ビル ファラッド フィート ブッシェル フラン ヘクタール ペソ ペニヒ ヘルツ ペンス ページ ベータ ポイント ボルト ホン ポンド ホール ホーン マイクロ マイル マッハ マルク マンション ミクロン ミリ ミリバール メガ メガトン メートル ヤード ヤール ユアン リットル リラ ルピー ルーブル レム レントゲン ワット";
    if let Some(r) = s.strip_prefix("全角") { return U.split(' ').position(|x| x == r).and_then(|i| char::from_u32(0x3300 + i as u32)); }
    let (a, b) = s.split_once("分の")?;
    let n = |x: &str| x.chars().map(|c| if ('０'..='９').contains(&c) { char::from_u32(c as u32 - 0xFEE0).unwrap_or(c) } else { c }).collect::<String>().parse::<u32>().ok();
    Some(match (n(a)?, n(b)?) { (2, 1) => '½', (3, 1) => '⅓', (3, 2) => '⅔', (4, 1) => '¼', (4, 3) => '¾', (5, 1) => '⅕', (5, 2) => '⅖', (5, 3) => '⅗', (5, 4) => '⅘', (6, 1) => '⅙', (6, 5) => '⅚', (8, 1) => '⅛', (8, 3) => '⅜', (8, 5) => '⅝', (8, 7) => '⅞', (7, 1) => '⅐', (9, 1) => '⅑', (10, 1) => '⅒', _ => return None })
}
/// 古典ギリシア文字の気息記号・アクセント (「有気記号と鋭アクセントと下書きのι付きα」)
fn greek(s: &str) -> Option<char> {
    let (m, l) = s.rsplit_once("付き").or_else(|| s.rsplit_once("つき"))?;
    let mut c = l.chars();
    let x = c.next().filter(|_| c.next().is_none())?;
    let (mut breath, mut acc, mut iota, mut other) = (0, 0, false, 0);
    for w in m.split('と') {
        match w { "無気記号" => breath = 1, "有気記号" => breath = 2, "重アクセント" => acc = 1, "鋭アクセント" => acc = 2, "曲アクセント" => acc = 3, "下書きのι" => iota = true, "短音記号" => other = 1, "長音記号" => other = 2, "分離記号" => other = 3, _ => return None }
    }
    let i = "αεηιουω".chars().position(|y| x.to_lowercase().next() == Some(y))?;
    let up = x.is_uppercase();
    let c = if breath > 0 && other == 0 {   // U+1F00〜: 8 字ずつ (無気・有気 × なし・重・鋭・曲)、大文字は 8 後ろ
        let base = if iota { [0x1F80, 0, 0x1F90, 0, 0, 0, 0x1FA0][i] } else { [0x1F00, 0x1F10, 0x1F20, 0x1F30, 0x1F40, 0x1F50, 0x1F60][i] };
        if base == 0 || (acc == 3 && (i == 1 || i == 4)) || (up && i == 5 && breath == 1) { return None; }
        base + (breath - 1) + acc * 2 + if up { 8 } else { 0 }
    } else if breath > 0 { return None } else {
        let row = match (other, acc, iota) {   // α ε η ι ο υ ω の順。. は無い字
            (0, 1, false) => ["ὰὲὴὶὸὺὼ", "ᾺῈῊῚῸῪῺ"], (0, 2, false) => ["άέήίόύώ", "ΆΈΉΊΌΎΏ"], (0, 3, false) => ["ᾶ.ῆῖ.ῦῶ", "......."],
            (0, 0, true) => ["ᾳ.ῃ...ῳ", "ᾼ.ῌ...ῼ"], (0, 1, true) => ["ᾲ.ῂ...ῲ", "......."], (0, 2, true) => ["ᾴ.ῄ...ῴ", "......."], (0, 3, true) => ["ᾷ.ῇ...ῷ", "......."],
            (1, 0, false) => ["ᾰ..ῐ.ῠ.", "Ᾰ..Ῐ.Ῠ."], (2, 0, false) => ["ᾱ..ῑ.ῡ.", "Ᾱ..Ῑ.Ῡ."],
            (3, 0, false) => ["...ϊ.ϋ.", "...Ϊ.Ϋ."], (3, 1, false) => ["...ῒ.ῢ.", "......."], (3, 2, false) => ["...ΐ.ΰ.", "......."], (3, 3, false) => ["...ῗ.ῧ.", "......."],
            _ => return None
        }[up as usize];
        return row.chars().nth(i).filter(|&c| c != '.');
    };
    char::from_u32(c)
}
/// 外字の説明 → 字
fn gaiji(n: &str) -> Option<String> { find_mkt(n).or_else(|| find_uni(n)).or_else(|| find_name(n)).or_else(|| crate::book::aozora_ids::find(n).map(String::from)) }

/// 行の中の 1 つ。C は字 (画面に出す HTML)、O は開くタグ、E は閉じるタグ、X は本文でない差し込み (返り点・図など)
#[derive(Clone)]
enum Tok { C(char, String), O(String), E(&'static str), X(String) }

fn js(s: &str) -> String { let mut o = String::new(); json_str(&mut o, &s.encode_utf16().collect::<Vec<u16>>()); o }   // JSON の文字列に
fn esc(c: char, o: &mut String) { match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), _ => o.push(c) } }   // HTML の特別な字 (& < > ") を置き換えて足す
fn escs(s: &str) -> String { let mut o = String::with_capacity(s.len()); for c in s.chars() { esc(c, &mut o); } o }   // 文字列の全部の字を HTML 用に逃がす
fn ch(c: char) -> Tok { let mut s = String::new(); esc(c, &mut s); Tok::C(c, s) }   // 字 1 つを、逃がした形を持つ字の印にする

/// ルビの付く字の種類 (0 は付かない)
fn class_of(c: char) -> u8 {
    match c {
        '々' | '仝' | '〆' | '〇' | 'ヶ' | '※' | '〻' | '\u{3400}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3FFFF}' => 1,
        'ぁ'..='ゖ' | 'ゝ' | 'ゞ' => 2,
        'ァ'..='ヺ' | 'ㇰ'..='ㇿ' | 'ー' | 'ヽ' | 'ヾ' => 3,
        '０'..='９' | 'Ａ'..='Ｚ' | 'ａ'..='ｚ' | 'Α'..='ω' | 'А'..='я' | 'Ё' | 'ё' | '−' | '＆' | '’' | '，' | '．' => 4,
        '0'..='9' | 'A'..='Z' | 'a'..='z' | '#' | '-' | '&' | '\'' | '\u{C0}'..='\u{24F}' => 5,
        _ => 0,
    }
}

/// アクセント分解の 1 組 (字と印) → 字
fn accent(a: char, m: char) -> Option<char> {
    let mark = match m { '`' => '\u{300}', '\'' => '\u{301}', '^' => '\u{302}', '~' => '\u{303}', ':' => '\u{308}', '&' => '\u{30A}', ',' => '\u{327}', '_' => '\u{304}', '/' => '/', _ => return None };
    Some(match (a, mark) {
        ('s', '\u{30A}') => 'ß',
        ('d', '/') => 'đ', ('D', '/') => 'Đ', ('h', '/') => 'ħ', ('H', '/') => 'Ħ', ('l', '/') => 'ł', ('L', '/') => 'Ł', ('o', '/') => 'ø', ('O', '/') => 'Ø', ('i', '/') => 'ɨ',
        _ => {
            let k = ['\u{300}', '\u{301}', '\u{302}', '\u{303}', '\u{308}', '\u{30A}', '\u{327}', '\u{304}'].iter().position(|&x| x == mark)?;
            let row = ACCENT.iter().find(|r| r.0 == a.to_ascii_uppercase())?.1;
            let up = row.chars().nth(k).filter(|&c| c != '.')?;
            if a.is_ascii_uppercase() { up } else { up.to_lowercase().next()? }
        }
    })
}
// 字ごとの ` ' ^ ~ : & , _ の付いた大文字 (. は無い)
const ACCENT: [(char, &str); 18] = [
    ('A', "ÀÁÂÃÄÅ.Ā"), ('C', ".ĆĈ...Ç."), ('E', "ÈÉÊẼË.ȨĒ"), ('G', ".ǴĜ...ĢḠ"), ('H', "..Ĥ.Ḧ.Ḩ."), ('I', "ÌÍÎĨÏ..Ī"), ('J', "..Ĵ....."), ('K', ".Ḱ....Ķ."),
    ('L', ".Ĺ....Ļ."), ('M', ".Ḿ......"), ('N', "ǸŃ.Ñ..Ņ."), ('O', "ÒÓÔÕÖ..Ō"), ('R', ".Ŕ....Ŗ."), ('S', ".ŚŜ...Ş."), ('T', "......Ţ."), ('U', "ÙÚÛŨÜŮ.Ū"), ('Y', "ỲÝŶỸŸ..Ȳ"), ('Z', ".ŹẐ....."),
];
/// 〔 〕 の中のアクセント分解を直す。1 つも直す所が無ければ None (ふつうの括弧として残す)
fn accents(s: &[char]) -> Option<Vec<char>> {
    let mut o = Vec::new();
    let (mut i, mut hit) = (0, false);
    while i < s.len() {
        let (a, m) = (s[i], s.get(i + 1).copied().unwrap_or(' '));
        if matches!(a, 'a' | 'A' | 'o' | 'O') && matches!(m, 'e' | 'E') && s.get(i + 2) == Some(&'&') {
            o.push(match a { 'a' => 'æ', 'A' => 'Æ', 'o' => 'œ', _ => 'Œ' });
            i += 3; hit = true;
        } else if (a == '!' || a == '?') && m == '@' {
            o.push(if a == '!' { '¡' } else { '¿' });
            i += 2; hit = true;
        } else if let Some(c) = a.is_ascii_alphabetic().then(|| accent(a, m)).flatten() {
            o.push(c);
            i += 2; hit = true;
        } else { o.push(a); i += 1; }
    }
    hit.then_some(o)
}

/// ［＃ の位置から、入れ子を数えて閉じる ］ の位置を返す
fn note_end(s: &[char], at: usize) -> Option<usize> {
    let mut d = 0;
    let mut i = at;
    while i < s.len() {
        if s[i] == '［' && s.get(i + 1) == Some(&'＃') { d += 1; i += 1; } else if s[i] == '］' { d -= 1; if d == 0 { return Some(i); } }
        i += 1;
    }
    None
}
/// 全角・漢数字も読む小さな数。頭から読めた数と残り
fn number(s: &str) -> Option<(u32, &str)> {
    let mut n = 0u32;
    let mut end = 0;
    let mut kan: Option<u32> = None;
    for (i, c) in s.char_indices() {
        let d = match c { '0'..='9' => c as u32 - 48, '０'..='９' => c as u32 - 0xFF10, _ => {
            if let Some(k) = "〇一二三四五六七八九".chars().position(|x| x == c) { k as u32 } else if c == '十' { kan = Some(if end == 0 { 1 } else { n }); n = 0; end = i + c.len_utf8(); continue; } else { break; }
        } };
        n = (n * 10 + d).min(999);
        end = i + c.len_utf8();
    }
    (end > 0).then(|| (n + kan.unwrap_or(0) * 10, &s[end..]))
}

/// 後ろの字の並び (「X」に傍点 の X) に付ける飾り: 開くタグと閉じるタグ
fn decor(what: &str) -> Option<(String, &'static str)> {
    let left = what.starts_with("左に");
    let w = what.strip_prefix("左に").unwrap_or(what);
    let side = if left { " az-left" } else { "" };
    let em = |c: &str| Some((format!("<em class=\"az-em {c}{side}\">"), "</em>"));
    let ln = |c: &str| Some((format!("<span class=\"az-line {c}{side}\">"), "</span>"));
    let sp = |c: &str| Some((format!("<span class=\"{c}\">"), "</span>"));
    match w {
        "傍点" => em("az-sesame"), "白ゴマ傍点" => em("az-osesame"), "丸傍点" => em("az-dot"), "白丸傍点" => em("az-odot"),
        "黒三角傍点" => em("az-tri"), "白三角傍点" => em("az-otri"), "二重丸傍点" => em("az-circle"), "蛇の目傍点" => em("az-fisheye"), "ばつ傍点" => em("az-batsu"),
        "傍線" => ln("az-solid"), "二重傍線" => ln("az-double"), "鎖線" => ln("az-dotted"), "破線" => ln("az-dashed"), "波線" => ln("az-wavy"),
        "太字" => Some(("<b>".into(), "</b>")), "斜体" => Some(("<i>".into(), "</i>")),
        "縦中横" => sp("az-tcy"), "割り注" => sp("az-warichu"), "罫囲み" => sp("az-box"), "横組み" => sp("az-yoko"), "キャプション" => sp("az-caption"),
        "行右小書き" | "上付き小文字" => Some(("<sup>".into(), "</sup>")), "行左小書き" | "下付き小文字" => Some(("<sub>".into(), "</sub>")),
        _ => {
            let (n, r) = number(w)?;
            let n = n.min(9);
            match r { "段階大きな文字" => Some((format!("<span class=\"az-size\" style=\"font-size:{}%\">", 100 + n * 20), "</span>")),
                "段階小さな文字" => Some((format!("<span class=\"az-size\" style=\"font-size:{}%\">", (100 - (n * 12).min(60)).max(40)), "</span>")), _ => None }
        }
    }
}
/// 見出しの名前 (大見出し・同行中見出し・窓小見出し など) の深さ 0〜2
fn heading(w: &str) -> Option<usize> {
    let w = w.strip_prefix("同行").or_else(|| w.strip_prefix("窓")).unwrap_or(w);
    ["大見出し", "中見出し", "小見出し"].iter().position(|&x| x == w)
}

struct Toc { label: String, sec: usize, id: String, depth: usize }
#[derive(Default)]
struct Book {
    depth: usize,   // 【追加 0.12461】注記・ルビの入れ子の深さ (line が数える)
    sections: Vec<String>, cur: String, chars: usize, blocks: Vec<(Kind, String)>, toc: Vec<Toc>, heads: usize, images: Vec<String>,
    head_now: Option<(usize, String)>,   // ここから大見出し… の途中 (深さと集めた字)
}
#[derive(Clone, Copy, PartialEq)]
enum Kind { Indent, Bottom, Other(&'static str) }   // 開いている囲み (字下げ・地付き・ほか)

fn plain(t: &[Tok]) -> String { t.iter().filter_map(|x| if let Tok::C(c, _) = x { Some(*c) } else { None }).collect() }   // 印の並びから字だけをつなぐ (タグは除く)
fn html(t: &[Tok]) -> String { let mut o = String::new(); for x in t { match x { Tok::C(_, s) | Tok::O(s) | Tok::X(s) => o.push_str(s), Tok::E(s) => o.push_str(s) } } o }   // 印の並びを HTML の文字列にする

/// a..b を、途中で切れるタグが無くなるまで広げる
fn balance(t: &[Tok], mut a: usize, mut b: usize) -> (usize, usize) {
    loop {
        let (mut d, mut low) = (0i32, 0i32);
        for x in &t[a..b] { match x { Tok::O(_) => d += 1, Tok::E(_) => { d -= 1; low = low.min(d); } _ => {} } }
        let up = d - low;   // 閉じていない数
        if low < 0 { if a == 0 { return (0, t.len()); } a -= 1; } else if up > 0 { if b == t.len() { return (0, t.len()); } b += 1; } else { return (a, b); }
    }
}
/// 字の並び x を後ろから探し、その範囲 (囲みに納まるよう広げたもの) を返す
fn find_back(t: &[Tok], x: &str) -> Option<(usize, usize)> {
    let want: Vec<char> = x.chars().collect();
    if want.is_empty() { return None; }
    let at: Vec<(usize, char)> = t.iter().enumerate().filter_map(|(i, k)| if let Tok::C(c, _) = k { Some((i, *c)) } else { None }).collect();
    (0..=at.len().checked_sub(want.len())?).rev().find(|&s| want.iter().zip(&at[s..]).all(|(w, a)| *w == a.1)).map(|s| balance(t, at[s].0, at[s + want.len() - 1].0 + 1))
}
fn wrap(t: &mut Vec<Tok>, a: usize, b: usize, open: String, close: &'static str) { t.insert(b, Tok::E(close)); t.insert(a, Tok::O(open)); }   // a..b を open と close で囲む

/// 「X」… の X と残り。「」の入れ子も数える
fn quoted(s: &str) -> Option<(&str, &str)> {
    let r = s.strip_prefix('「')?;
    let mut d = 1;
    for (i, c) in r.char_indices() { match c { '「' => d += 1, '」' => { d -= 1; if d == 0 { return Some((&r[..i], &r[i + 3..])); } } _ => {} } }
    None
}

impl Book {
    fn new_head(&mut self, depth: usize, label: &str) -> String {   // 目次に 1 つ足し、その id を返す
        self.heads += 1;
        let id = format!("az{}", self.heads);
        let label: String = label.trim_matches(|c: char| c.is_whitespace()).chars().take(200).collect();
        if !label.is_empty() { self.toc.push(Toc { label, sec: self.sections.len(), id: id.clone(), depth }); }
        id
    }
    /// 今の章を閉じ、次の章を始める (開いている囲みは閉じて、次の章で開き直す)
    fn page(&mut self) {
        if self.chars == 0 && !self.cur.contains("<img") { return; }
        for _ in &self.blocks { self.cur.push_str("</div>"); }
        let done = std::mem::take(&mut self.cur);
        self.sections.push(done);
        self.chars = 0;
        for (_, o) in &self.blocks { self.cur.push_str(o); }
    }
    fn open(&mut self, k: Kind, tag: String) {   // 囲みを開く。字下げと地付きは、前のものが続いていれば閉じてから
        if matches!(k, Kind::Indent | Kind::Bottom) && self.blocks.last().is_some_and(|b| matches!(b.0, Kind::Indent | Kind::Bottom)) { self.close_top(); }
        self.cur.push_str(&tag);
        self.blocks.push((k, tag));
    }
    fn close_top(&mut self) { if self.blocks.pop().is_some() { self.cur.push_str("</div>"); } }   // いちばん内の囲みを閉じる
    fn close(&mut self, f: impl Fn(Kind) -> bool) {   // 当てはまる囲みを (その内側も含めて) 閉じる。無ければ何もしない
        if let Some(i) = self.blocks.iter().rposition(|b| f(b.0)) { while self.blocks.len() > i { self.close_top(); } }
    }

    /// 行全体に効く注記。分かれば true (style はこの行の段落に付ける)
    fn block(&mut self, n: &str, style: &mut String) -> bool {
        match n {
            "改ページ" | "改頁" | "改丁" | "改見開き" => { self.page(); return true; }
            "改段" => { self.cur.push_str("<div class=\"az-gap\"></div>"); return true; }
            "ページの左右中央" | "ページの左右中央に" => return true,
            "本文終わり" => return true,
            "ここで字下げ終わり" | "字下げ終わり" => { self.close(|k| k == Kind::Indent); return true; }
            "ここで地付き終わり" | "ここで字上げ終わり" => { self.close(|k| k == Kind::Bottom); return true; }
            "地付き" => { style.push_str("text-align:end;"); return true; }
            "ここから地付き" => { self.open(Kind::Bottom, "<div class=\"az-bottom\">".into()); return true; }
            _ => {}
        }
        if let Some((k, "字上げ")) = n.strip_prefix("地から").and_then(number) { style.push_str(&format!("text-align:end;margin-inline-end:{k}em;")); return true; }
        if let Some((k, "字下げ")) = n.strip_prefix("天から").and_then(number).or_else(|| number(n)) { style.push_str(&format!("margin-inline-start:{k}em;")); return true; }
        if let Some(r) = n.strip_prefix("ここから") {
            if let Some((k, "字上げ")) = r.strip_prefix("地から").and_then(number) { self.open(Kind::Bottom, format!("<div class=\"az-bottom\" style=\"margin-inline-end:{k}em\">")); return true; }
            let (first, rest) = if let Some(x) = r.strip_prefix("改行天付き") { (Some(0), x) } else { match number(r) { Some((k, x)) if x.starts_with("字下げ") => (Some(k), &x["字下げ".len()..]), _ => (None, r) } };
            if let Some(k) = first {
                let turn = rest.find("折り返して").and_then(|i| number(&rest[i + "折り返して".len()..])).map_or(k, |x| x.0);
                self.open(Kind::Indent, format!("<div style=\"margin-inline-start:{turn}em;text-indent:{}em\">", k as i32 - turn as i32));
                return true;
            }
            if let Some((k, "字詰め")) = number(r) { self.open(Kind::Other("字詰め"), format!("<div style=\"max-inline-size:{k}em\">")); return true; }
            if let Some(d) = heading(r) { self.head_now = Some((d, String::new())); let id = format!("az{}", self.heads + 1); self.open(Kind::Other("見出し"), format!("<div class=\"az-h{}\" id=\"{id}\">", d + 1)); return true; }
            for (w, c) in [("罫囲み", "az-box"), ("横組み", "az-yoko"), ("太字", "az-bold"), ("斜体", "az-ital"), ("キャプション", "az-caption"), ("割り注", "az-warichu")] {
                if r == w { self.open(Kind::Other(w), format!("<div class=\"{c}\">")); return true; }
            }
            if let Some((k, x)) = number(r) {
                if x == "段階大きな文字" { self.open(Kind::Other("大きな文字"), format!("<div style=\"font-size:{}%\">", 100 + k.min(9) * 20)); return true; }
                if x == "段階小さな文字" { self.open(Kind::Other("小さな文字"), format!("<div style=\"font-size:{}%\">", (100 - (k * 12).min(60)).max(40))); return true; }
            }
            return false;
        }
        if let Some(r) = n.strip_prefix("ここで").and_then(|x| x.strip_suffix("終わり")) {
            if heading(r).is_some() {
                if let Some((d, t)) = self.head_now.take() { self.new_head(d, &t); }
                self.close(|k| k == Kind::Other("見出し"));
                return true;
            }
            for w in ["罫囲み", "横組み", "太字", "斜体", "キャプション", "割り注", "字詰め", "大きな文字", "小さな文字"] { if r == w { self.close(|k| k == Kind::Other(w)); return true; } }
        }
        false
    }

    /// 行の中の注記を t に当てる。open は範囲の注記 (［＃傍点］… の始まり) の積み重ね
    fn inline(&mut self, n: &str, t: &mut Vec<Tok>, open: &mut Vec<(String, usize)>, plain_only: bool) {
        // 長い注記・左のルビ (［＃注記付き］…［＃「Y」の注記付き終わり］・［＃左にルビ付き］…［＃左に「Y」のルビ付き終わり］) と割り注の中の改行
        if !plain_only {
            if matches!(n, "注記付き" | "左に注記付き" | "（左に）注記付き" | "左にルビ付き") { open.push((n.to_string(), t.len())); return; }
            if n == "改行" { t.push(Tok::X("<br>".into())); return; }
            let (side, r) = ["左に", "（左に）"].iter().find_map(|p| n.strip_prefix(p).map(|r| (*p, r))).unwrap_or(("", n));
            if let Some((y, z)) = quoted(r) && matches!(z, "の注記付き終わり" | "のルビ付き終わり") {
                let name = format!("{side}{}", z.trim_start_matches('の').trim_end_matches("終わり"));
                if let Some(i) = open.iter().rposition(|o| o.0 == name) {
                    let a = open.remove(i).1;
                    let (a, b) = balance(t, a.min(t.len()), t.len());
                    let y = html(&self.line(y, true));
                    if a < b {
                        if !side.is_empty() { t.insert(b, Tok::X(format!("<sub class=\"az-side\">{y}</sub>"))); }
                        else if t[a..b].iter().any(|k| matches!(k, Tok::O(s) if s == "<ruby>")) { t.insert(b, Tok::X(format!("<sup class=\"az-side\">{y}</sup>"))); }
                        else { t.insert(b, Tok::E("</ruby>")); t.insert(b, Tok::X(format!("<rt>{y}</rt>"))); t.insert(a, Tok::O("<ruby>".into())); }
                    }
                    return;
                }
            }
        }
        // 「X」… (前の字に付ける)
        if let Some((x, r)) = quoted(n) {
            let want = plain(&self.line(x, true));
            // 「X」に傍点・「X」の左に傍線
            if let Some(w) = r.strip_prefix('は').or_else(|| r.strip_prefix('に')).or_else(|| r.strip_prefix('の').filter(|w| w.starts_with("左に") && decor(w).is_some())) {
                let w = w.trim_end_matches("の注記つき");
                if let Some(d) = heading(w) {
                    if let Some((a, b)) = find_back(t, &want) { let id = self.new_head(d, &want); wrap(t, a, b, format!("<span class=\"az-h{}\" id=\"{id}\">", d + 1), "</span>"); }
                    return;
                }
                let ds: Vec<_> = w.split('、').map(decor).collect();   // 「縦中横、行右小書き」のように続けて書いたもの
                if ds.iter().all(|d| d.is_some()) {
                    for (o, c) in ds.into_iter().flatten() { if let Some((a, b)) = find_back(t, &want) { wrap(t, a, b, o, c); } }
                    return;
                }
                if let Some((y, z)) = quoted(w) && (z == "の注記" || z == "のルビ") {   // 「X」に「ママ」の注記
                    if let Some((a, b)) = find_back(t, &want) { if t[a..b].iter().any(|k| matches!(k, Tok::O(s) if s == "<ruby>")) { t.insert(b, Tok::X(format!("<sup class=\"az-side\">{}</sup>", escs(y)))); } else { t.insert(b, Tok::E("</ruby>")); t.insert(b, Tok::X(format!("<rt>{}</rt>", escs(y)))); t.insert(a, Tok::O("<ruby>".into())); } }
                    return;
                }
                if w == "ママ" || w.contains("底本では") { return; }
            }
            if r.contains("底本では") { return; }   // 入力した人の校訂の覚え書き (本文でない)
            if let Some((y, z)) = r.strip_prefix("の左に").and_then(quoted) && (z == "のルビ" || z == "の注記") {
                if let Some((_, b)) = find_back(t, &want) { t.insert(b, Tok::X(format!("<sub class=\"az-side\">{}</sub>", escs(y)))); }
                return;
            }
        }
        if plain_only || n.starts_with("ルビの") || n.starts_with("底本では") { return; }
        // 挿絵・図: 「…（fig1234_01.png、横321×縦123）入る」
        if n.ends_with("入る") && let Some(i) = n.rfind('（') {
            let name: String = n[i + '（'.len_utf8()..].chars().take_while(|&c| c != '、' && c != '）').collect();
            if name.contains('.') && !name.contains(['/', '\\', ':']) {
                let alt = quoted(n).map_or(&n[..i], |q| q.0);
                if !self.images.contains(&name) { self.images.push(name.clone()); }
                t.push(Tok::X(format!("<img src=\"{}\" alt=\"{}\">", escs(&name), escs(alt))));
                return;
            }
        }
        // 返り点・訓点送り仮名
        if !n.is_empty() && n.chars().count() <= 3 && n.chars().all(|c| "一二三四上中下甲乙丙丁天地人レ".contains(c)) { t.push(Tok::X(format!("<sub class=\"az-kaeri\">{}</sub>", escs(n)))); return; }
        if let Some(k) = n.strip_prefix('（').and_then(|x| x.strip_suffix('）')) { t.push(Tok::X(format!("<sup class=\"az-kaeri\">{}</sup>", escs(k)))); return; }
        // 範囲の注記
        if let Some(w) = n.strip_suffix("終わり") {
            let same = |o: &str| o == w || (w == "大きな文字" && o.ends_with("段階大きな文字")) || (w == "小さな文字" && o.ends_with("段階小さな文字"));
            if let Some(i) = open.iter().rposition(|o| same(&o.0)) {
                let (name, a) = open.remove(i);
                let (a, b) = balance(t, a.min(t.len()), t.len());
                if a < b {
                    if let Some(d) = heading(&name) { let s = plain(&t[a..b]); let id = self.new_head(d, &s); wrap(t, a, b, format!("<span class=\"az-h{}\" id=\"{id}\">", d + 1), "</span>"); }
                    else if let Some((o, c)) = decor(&name) { wrap(t, a, b, o, c); }
                }
                return;
            }
        } else if heading(n).is_some() || decor(n).is_some() { open.push((n.to_string(), t.len())); return; }
        t.push(Tok::X(format!("<span class=\"az-note\">［{}］</span>", escs(n))));
    }

    /// 1 行を字とタグの並びにする。plain_only は注記の中の「X」を読むとき (字だけが要る)
    fn line(&mut self, src: &str, plain_only: bool) -> Vec<Tok> {
        // 【追加 0.12461】注記の中の注記が 64 段を超えたら、字のまま出す (何千段も重なった壊れた文書で部品が止まり、本が開けなかった)
        if self.depth >= 64 { return src.chars().map(ch).collect(); }
        self.depth += 1;
        let t = self.line_in(src, plain_only);
        self.depth -= 1;
        t
    }
    fn line_in(&mut self, src: &str, plain_only: bool) -> Vec<Tok> {   // line の中身
        let s: Vec<char> = src.chars().collect();
        let mut t: Vec<Tok> = Vec::with_capacity(s.len());
        let mut open: Vec<(String, usize)> = Vec::new();
        // 【追加 0.14101】閉じの字の最後の位置 (無い所で毎回行の終わりまで探さない)
        let last = ['《', '》', '〕', '］'].map(|x| s.iter().rposition(|&c| c == x));
        let mut bar: Option<usize> = None;   // ｜ の後ろの最初の位置
        let mut i = 0;
        while i < s.len() {
            let c = s[i];
            if c == '※' && s.get(i + 1) == Some(&'［') && s.get(i + 2) == Some(&'＃') && last[3] >= Some(i) && let Some(e) = note_end(&s, i + 1) {   // 外字
                let n: String = s[i + 3..e].iter().collect();
                i = e + 1;
                match gaiji(&n) {
                    Some(g) => { let f = g.chars().next().unwrap_or('〓'); t.push(Tok::C(f, escs(&g))); }
                    None => t.push(Tok::C('※', format!("<span class=\"az-gaiji\" title=\"{}\">〓</span>", escs(&n)))),
                }
                continue;
            }
            if c == '［' && s.get(i + 1) == Some(&'＃') && last[3] >= Some(i) && let Some(e) = note_end(&s, i) {
                let n: String = s[i + 2..e].iter().collect();
                self.inline(&n, &mut t, &mut open, plain_only);
                i = e + 1;
                continue;
            }
            if c == '｜' { bar = Some(t.len()); i += 1; if last[0] < Some(i) { t.push(ch('｜')); bar = None; } continue; }
            if c == '《' && last[1] >= Some(i) && let Some(e) = s[i..].iter().position(|&x| x == '》') {
                let rt = self.line(&s[i + 1..i + e].iter().collect::<String>(), true);
                let b = t.len();
                let a = bar.take().filter(|&a| a < b).unwrap_or_else(|| {
                    let mut a = b;
                    let mut k = 0;
                    while a > 0 { match &t[a - 1] { Tok::C(c, _) => { let x = class_of(*c); if x == 0 || (k != 0 && x != k) { break; } k = x; a -= 1; } Tok::X(s) if s.contains("az-kaeri") => a -= 1, _ => break } }
                    // 「？《…》」のように、記号 1 字に付けたもの
                    if a == b && b > 0 && matches!(&t[b - 1], Tok::C(c, _) if !c.is_whitespace() && !"、。，．・「」『』（）〔〕［］〈〉".contains(*c)) { a -= 1; }
                    a
                });
                if a < b && e > 1 {
                    let (a, b) = balance(&t, a, b);
                    let r = html(&rt);
                    if t[a..b].iter().any(|k| matches!(k, Tok::O(s) if s == "<ruby>")) { t.push(Tok::X(format!("（{r}）"))); }
                    else { t.insert(b, Tok::E("</ruby>")); t.insert(b, Tok::X(format!("<rt>{r}</rt>"))); t.insert(a, Tok::O("<ruby>".into())); }
                } else { t.extend(s[i..=i + e].iter().map(|&c| ch(c))); }
                i += e + 1;
                continue;
            }
            if c == '／' && s.get(i + 1) == Some(&'＼') { t.push(Tok::C('〳', "〳〵".into())); i += 2; continue; }
            if c == '／' && s.get(i + 1) == Some(&'″') && s.get(i + 2) == Some(&'＼') { t.push(Tok::C('〴', "〴〵".into())); i += 3; continue; }
            if c == '〔' && last[2] >= Some(i) && let Some(e) = s[i..].iter().position(|&x| x == '〕') && !s[i..i + e].contains(&'［') && let Some(v) = accents(&s[i + 1..i + e]) {
                // 直した字の並び。中のルビ・注記は無いものだけ
                if !v.contains(&'《') { t.extend(v.into_iter().map(ch)); i += e + 1; continue; }
            }
            // 「ワ゛」のように濁点を別の字で付けたもの (1 字のものが Unicode にあるときだけ)
            if let Some(m @ ('゛' | '゜')) = s.get(i + 1) && let Some(v) = voiced1(c, *m == '゜') { t.push(ch(v)); i += 2; continue; }
            t.push(ch(c));
            i += 1;
        }
        // 閉じていない範囲の注記は行の終わりまで
        while let Some((name, a)) = open.pop() { if let Some((o, c)) = decor(&name) { let (a, b) = balance(&t, a.min(t.len()), t.len()); if a < b { wrap(&mut t, a, b, o, c); } } }
        t
    }

    /// 本文の 1 行を段落にする
    fn para(&mut self, src: &str) {
        let mut rest = src;
        let mut style = String::new();
        let mut any = false;
        // 行の頭の、行全体に効く注記を続けて読む
        loop {
            let s = rest.trim_start_matches([' ', '\t']);
            if !s.starts_with("［＃") { break; }
            let v: Vec<char> = s.chars().collect();
            let Some(e) = note_end(&v, 0) else { break };
            let n: String = v[2..e].iter().collect();
            if !self.block(&n, &mut style) { break; }
            any = true;
            rest = &s[v[..=e].iter().map(|c| c.len_utf8()).sum::<usize>()..];
        }
        if any && style.is_empty() && rest.trim().is_empty() { return; }   // 注記だけの行
        // 長い章を見出しか行で分ける
        if self.blocks.is_empty() && self.head_now.is_none() && (self.chars > SPLIT_ANY || (self.chars > SPLIT_HEAD && (src.contains("は大見出し］") || src.contains("は中見出し］") || src.contains("大見出し終わり］") || src.contains("中見出し終わり］")))) { self.page(); }
        // 行の途中・終わりの 地付き・地からn字上げ と、行の終わりの「ここで…終わり」
        let mut tail = Vec::new();
        let mut body = rest.to_string();
        let mut end: Option<(String, String)> = None;
        if let Some(i) = body.find("［＃地付き］").or_else(|| body.find("［＃地から")) {
            let v: Vec<char> = body[i..].chars().collect();
            if let Some(e) = note_end(&v, 0) {
                let mut st = String::new();
                if self.block(&v[2..e].iter().collect::<String>(), &mut st) { end = Some((st, v[e + 1..].iter().collect())); body.truncate(i); }
            }
        }
        while let Some(i) = body.rfind("［＃ここで") { if !body.ends_with("終わり］") || body[i..].find('］') != Some(body.len() - i - "］".len()) { break; } tail.push(body[i + "［＃".len()..body.len() - "］".len()].to_string()); body.truncate(i); }
        let only = end.is_some() && body.is_empty();   // 行の頭から地付き (前半は無い)
        for x in (!only).then_some((style, body)).into_iter().chain(end) {
            let t = self.line(&x.1, false);
            let p = plain(&t);
            self.chars += p.chars().count();
            if let Some((_, h)) = &mut self.head_now { h.push_str(&p); }
            let st = if x.0.is_empty() { String::new() } else { format!(" style=\"{}\"", x.0) };
            if t.is_empty() { self.cur.push_str("<p><br></p>\n"); } else { self.cur.push_str(&format!("<p{st}>{}</p>\n", html(&t))); }
        }
        for n in tail.iter().rev() { self.block(n, &mut String::new()); }
    }
}

pub(crate) fn convert(src: &str) -> String {   // 青空文庫の書式の文を HTML の本にする (入口)
    let lines: Vec<&str> = src.trim_start_matches('\u{FEFF}').split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    let mut b = Book::default();
    // 頭: 最初の空行までが作品名・著者名
    let first = lines.iter().position(|l| !l.trim().is_empty()).unwrap_or(lines.len());
    let mut at = first;
    let mut head: Vec<String> = Vec::new();
    while at < lines.len() && !lines[at].trim().is_empty() && !lines[at].starts_with("-----") && head.len() < 8 { let t = b.line(lines[at], true); head.push(plain(&t).trim().to_string()); at += 1; }
    // 作品名と著者名の間に空行のあるもの
    if head.len() == 1 && head[0].chars().count() <= 40 {
        let mut j = at;
        while j < lines.len() && lines[j].trim().is_empty() { j += 1; }
        if j < lines.len() && lines[j].chars().count() <= 20 && !lines[j].contains(['。', '「', '［', '-']) && lines.get(j + 1).is_none_or(|l| l.trim().is_empty()) { head.push(lines[j].trim().to_string()); at = j + 1; }
    }
    // 作品名と著者名の頭は 2〜8 行で、どれも短い。そうでなければ (青空文庫の書式を借りた文章) 頭は無いものとして全部を本文にする
    let ended = at >= lines.len() || lines[at].trim().is_empty() || lines[at].starts_with("-----");
    if !(ended && head.len() >= 2 && head.iter().all(|h| h.chars().count() <= 80)) { head.clear(); at = first; }
    let (mut title, mut creators) = (String::new(), Vec::new());
    if !head.is_empty() {
        let mut k = head.len();
        while k > 2 && ["訳", "編", "校訂", "編訳", "著", "作"].iter().any(|s| head[k - 1].ends_with(s)) { k -= 1; }
        if k >= 2 { creators = head[(k - 1)..].to_vec(); }
        title = head[..(k - 1).max(1)].join(" ");   // 副題・巻の名前も続ける
        b.cur.push_str("<div class=\"az-title\">");
        let toks: Vec<String> = (first..at).filter(|&i| !lines[i].trim().is_empty()).map(|i| html(&b.line(lines[i], false))).collect();
        for (i, h) in toks.iter().enumerate() { let c = if i == 0 { "az-t0" } else if i + 1 >= k { "az-t2" } else { "az-t1" }; b.cur.push_str(&format!("<p class=\"{c}\">{h}</p>")); }
        b.cur.push_str("</div>\n");
    }
    // 記号についての説明 (----- で挟まれた所) は飛ばす
    let mut j = at;
    while j < lines.len() && lines[j].trim().is_empty() { j += 1; }
    if j < lines.len() && lines[j].starts_with("-----")
        && let Some(e) = lines[j + 1..].iter().take(200).position(|l| l.starts_with("-----")) && lines[j + 1..j + 1 + e].iter().any(|l| l.contains("記号について") || l.contains("《》")) { at = j + e + 2; }
    while at < lines.len() && lines[at].trim().is_empty() { at += 1; }
    // 終わり: 「底本：」からは奥付
    let colophon = lines.iter().rposition(|l| l.starts_with("底本：") || l.starts_with("底本:")).filter(|&i| i >= at);
    for l in &lines[at..colophon.unwrap_or(lines.len())] { b.para(l); }
    while !b.blocks.is_empty() { b.close_top(); }
    b.head_now = None;
    b.page();
    if let Some(c) = colophon {
        b.cur.push_str("<div class=\"az-colophon\">");
        let sec = b.sections.len();
        for l in &lines[c..] { let t = b.line(l, true); b.chars += 1; b.cur.push_str(&if t.is_empty() { "<p><br></p>\n".into() } else { format!("<p>{}</p>\n", html(&t)) }); }
        b.cur.push_str("</div>");
        b.page();
        b.toc.push(Toc { label: "底本と入力の記録".into(), sec, id: String::new(), depth: 0 });
    } else if b.sections.is_empty() { let c = std::mem::take(&mut b.cur); b.sections.push(c); }
    // JSON に
    let list = |v: Vec<String>| v.join(",");
    format!("{{\"title\":{},\"creators\":[{}],\"sections\":[{}],\"toc\":[{}],\"images\":[{}]}}", js(&title), list(creators.iter().map(|x| js(x)).collect()),
        list(b.sections.iter().map(|x| js(x)).collect()),
        list(b.toc.iter().map(|t| format!("{{\"label\":{},\"sec\":{},\"id\":{},\"depth\":{}}}", js(&t.label), t.sec, js(&t.id), t.depth)).collect()),
        list(b.images.iter().map(|x| js(x)).collect()))
}

/// 青空文庫のテキスト (UTF-8) を章ごとの HTML にする。結果は JSON
#[unsafe(no_mangle)]
pub extern "C" fn aozora_book(p: *const u8, n: usize) {
    let s = String::from_utf8_lossy(unsafe { crate::bytes(p, n) });
    set_result(convert(&s).into_bytes());
}
/// 面区点・U+ の書いてある外字の説明 (UTF-8) を字にする。無ければ空
#[unsafe(no_mangle)]
pub extern "C" fn aozora_gaiji(p: *const u8, n: usize) {
    let s = String::from_utf8_lossy(unsafe { crate::bytes(p, n) });
    set_result(gaiji(&s).unwrap_or_default().into_bytes());
}
