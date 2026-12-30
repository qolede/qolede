// 【追加 0.9835】Word 97-2003・6.0/95 の書式を当てる所 (スタイルの継承・文字スタイル・段落と文字の直接の書式・セクション)。
// 0.9834 までの TypeScript (src/office-core/word/reader.ts の applyChp・applyPap・rOfStyle・pOfStyle・chain・セクションの読み・fcOf・runAt) は
// tests/unit/ref/doc-ts.ts に凍結し、試験 wasm-kernels-9835 で readDoc の結果を突き合わせる。
// 書式は JSON の文字 (書体は書体の表の番号。JS が名前に置き換える) で返し、JS は JSON.parse して物にするだけ。
// 書式の指定 (sprm) の読みは office/word/sprm.rs の ops_into
use crate::{bytes, set_result};
use crate::office::word::sprm::*;
use std::collections::HashMap;

/// 16 色の表 (sprmCIco など)。0 は自動 (null)
const ICO: [Option<[u8; 3]>; 17] = [None, Some([0, 0, 0]), Some([0, 0, 255]), Some([0, 255, 255]), Some([0, 255, 0]), Some([255, 0, 255]), Some([255, 0, 0]),
    Some([255, 255, 0]), Some([255, 255, 255]), Some([0, 0, 128]), Some([0, 128, 128]), Some([0, 128, 0]), Some([128, 0, 128]), Some([128, 0, 0]),
    Some([128, 128, 0]), Some([128, 128, 128]), Some([192, 192, 192])];
/// 網掛けの模様 (0〜13) の前景の濃さ (%)
const SHD_PCT: [f64; 14] = [0.0, 100.0, 5.0, 10.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 70.0, 75.0, 80.0, 90.0];

use crate::base::jsnum::js_round;   // 【変更 0.9838】JS の Math.round は jsnum.rs (1 か所)
/// JS の toHex (0〜255 に抑えて丸め、大文字の #RRGGBB)
fn hex(r: f64, g: f64, b: f64) -> String {
    let c = |v: f64| js_round(v).clamp(0.0, 255.0) as u8;
    format!("#{:02X}{:02X}{:02X}", c(r), c(g), c(b))
}
fn ico_hex(i: f64) -> V { match ico_rgb(i) { Some(c) => V::S(hex(c[0], c[1], c[2])), None => V::Null } }   // Word の色番号 (ico) を #rrggbb にする (範囲外は null)
pub(crate) fn ico_rgb(i: f64) -> Option<[f64; 3]> {   // Word の色番号 (0〜16) を RGB にする
    if (0.0..17.0).contains(&i) && i.fract() == 0.0 { ICO[i as usize].map(|c| [c[0] as f64, c[1] as f64, c[2] as f64]) } else { None }
}
/// 【追加 0.13191】模様の番号 0x23〜0x3D の前景の濃さ (%)。[MS-DOC] の Ipat の表
const SHD_PCT_NEW: [f64; 27] = [2.5, 7.5, 12.5, 15.0, 17.5, 22.5, 27.5, 32.5, 35.0, 37.5, 42.5, 45.0, 47.5, 52.5, 55.0, 57.5, 62.5, 65.0, 67.5, 72.5, 77.5, 82.5, 85.0, 87.5, 92.5, 95.0, 97.5];
/// 模様の番号の前景の濃さ (%)。割合で表せない模様 (線の模様など) は None
pub(crate) fn shd_pct(ipat: f64) -> Option<f64> {
    if ipat.fract() != 0.0 { None }
    else if (0.0..14.0).contains(&ipat) { Some(SHD_PCT[ipat as usize]) }
    else if (35.0..62.0).contains(&ipat) { Some(SHD_PCT_NEW[ipat as usize - 35]) }
    else { None }
}
/// 前景の色を pct % の濃さで背景に混ぜた色 (色の指定が無いとき、前景は黒、背景は白)
pub(crate) fn shd_blend(fore: Option<[f64; 3]>, back: Option<[f64; 3]>, pct: f64) -> [f64; 3] {
    let f = fore.unwrap_or([0.0; 3]);
    let b = back.unwrap_or([255.0; 3]);
    [0, 1, 2].map(|k: usize| js_round(b[k] + (f[k] - b[k]) * pct / 100.0))
}
/// 前景・背景の色と模様から塗る色 (模様の濃さで混ぜる)。読めない模様なら null
fn shd_mix(fore: Option<[f64; 3]>, back: Option<[f64; 3]>, ipat: f64) -> V {
    if ipat == 0.0 { return match back { Some(b) => V::S(hex(b[0], b[1], b[2])), None => V::Null }; }
    let Some(pct) = shd_pct(ipat) else { return V::Null };
    let m = shd_blend(fore, back, pct);
    V::S(hex(m[0], m[1], m[2]))
}
/// JS の ToInt32 (ビット演算の前の値)
fn i32of(x: f64) -> i32 { if x.is_finite() { (x.trunc().rem_euclid(4294967296.0) as u64 as u32) as i32 } else { 0 } }
fn shd_css(fore: f64, back: f64, ipat: f64) -> V {   // 網掛けの前景・背景・模様から CSS の色を決める
    let rgb = |cv: f64| { let v = i32of(cv) as u32; if v >> 24 == 0xFF { None } else { Some([(v & 0xFF) as f64, ((v >> 8) & 0xFF) as f64, ((v >> 16) & 0xFF) as f64]) } };
    shd_mix(rgb(fore), rgb(back), ipat)
}
fn shd80_css(v: f64) -> V {   // Word 97 の網掛けの値から CSS の色を決める
    let v = i32of(v);
    shd_mix(ico_rgb((v & 0x1F) as f64), ico_rgb(((v >> 5) & 0x1F) as f64), ((v >> 10) & 0x3F) as f64)
}

/// 書式の値 (JSON にする)
#[derive(Clone, PartialEq)]
enum V { N(f64), B(bool), Null, S(String), Raw(String) }
// 【変更 0.9838】数は jsutil.rs の json_num_push (1 か所。-0 は前と同じく 0 と書く)
fn num(x: f64) -> String { let mut s = String::new(); crate::base::jsutil::json_num_push(&mut s, if x == 0.0 { 0.0 } else { x }); s }
/// 書式 1 つ (名前と値の並び。JS の物と同じく、当てた名前だけを持つ)
#[derive(Clone, Default)]
struct Rec(Vec<(&'static str, V)>);
impl Rec {
    fn set(&mut self, k: &'static str, v: V) { if let Some(e) = self.0.iter_mut().find(|e| e.0 == k) { e.1 = v; } else { self.0.push((k, v)); } }   // 項目 k に値を入れる (あれば替える)
    fn get(&self, k: &str) -> Option<&V> { self.0.iter().find(|e| e.0 == k).map(|e| &e.1) }   // 項目 k の値を引く
    fn truthy(&self, k: &str) -> bool { matches!(self.get(k), Some(V::B(true))) || matches!(self.get(k), Some(V::N(x)) if *x != 0.0 && !x.is_nan()) }   // 項目 k が真か (true か 0・NaN でない数)
    fn num(&self, k: &str) -> f64 { match self.get(k) { Some(V::N(x)) => *x, _ => f64::NAN } }   // 項目 k の数 (数でなければ NaN)
    fn json(&self) -> String {   // 項目を JSON の文字にする
        let mut s = String::from("{");
        for (i, (k, v)) in self.0.iter().enumerate() {
            if i > 0 { s.push(','); }
            s.push('"'); s.push_str(k); s.push_str("\":");
            match v { V::N(x) => s.push_str(&num(*x)), V::B(b) => s.push_str(if *b { "true" } else { "false" }), V::Null => s.push_str("null"),
                V::S(t) => { s.push('"'); s.push_str(t); s.push('"'); } V::Raw(t) => s.push_str(t) }
        }
        s.push('}');
        s
    }
}
/// 文字の書式の切り替えの値 (0 切・1 入・0x80 スタイルのまま・ほかは逆)
fn toggle(v: f64, cur: bool) -> bool { if v == 0.0 { false } else if v == 1.0 { true } else if v == 128.0 { cur } else { !cur } }

#[derive(Clone, Copy)]
struct Style { base: f64, pap: Option<(f64, f64)>, chp: Option<(f64, f64)> }   // スタイル 1 つ (元のスタイルの番号と、段落・文字の書式の指定の範囲)
#[derive(Clone, Copy)]
struct Piece { cs: f64, fc: f64, comp: bool }   // 文字の区切り 1 つ (始まりの文字の位置・ファイルの中の位置・縮めてあるか)
#[derive(Clone, Copy)]
struct Run { f0: f64, f1: f64, s: f64, e: f64, istd: f64 }   // 書式の同じ範囲 (ファイルの中の位置 f0〜f1・書式の指定の範囲 s〜e・スタイルの番号)

/// 文書で変わらない部分 (doc_fmt_init で置き、doc_paras が何度も使う。部品は文書ごとに起こすので文書ごと)
#[derive(Default)]
struct Fmt {
    mode: u32, named: Vec<bool>, symbol: Vec<bool>, w6: bool, ext6: bool, styles: Vec<Option<Style>>, r_style: HashMap<u64, Rec>, p_style: HashMap<u64, Rec>,
    base: Rec, pieces: Vec<Piece>, chpx: Vec<Run>, papx: Vec<Run>, lvls: Vec<(f64, f64)>,
}
static mut FMT: Option<Fmt> = None;
/// タブ位置の変更 1 つ (buf の s〜e。[MS-DOC] の PChgTabsPapx・PChgTabs) を JSON の {"d":[消す位置],"a":[[位置, TBD]]} にする。
/// 長さが合わないものは None
fn tab_change(buf: &[u8], s: usize, e: usize, close: bool) -> Option<String> {
    let b = buf.get(s..e)?;
    let i16at = |o: usize| i16::from_le_bytes([b[o], b[o + 1]]);
    let nd = *b.first()? as usize;
    let mut p = 1 + nd * 2 * if close { 2 } else { 1 };
    let na = *b.get(p)? as usize;
    p += 1;
    if p + na * 3 > b.len() || nd > 64 || na > 64 { return None; }
    let del: Vec<String> = (0..nd).map(|i| i16at(1 + i * 2).to_string()).collect();
    let add: Vec<String> = (0..na).map(|i| format!("[{},{}]", i16at(p + i * 2), b[p + na * 2 + i])).collect();
    Some(format!("{{\"d\":[{}],\"a\":[{}]}}", del.join(","), add.join(",")))
}
impl Fmt {
    fn font(&self, a: f64) -> bool { a >= 0.0 && a.fract() == 0.0 && (a as usize) < self.named.len() && self.named[a as usize] }   // 番号 a が名前つきのフォントか
    fn style(&self, i: f64) -> Option<Style> { if i >= 0.0 && i.fract() == 0.0 && (i as usize) < self.styles.len() { self.styles[i as usize] } else { None } }   // i 番目のスタイル (整数で範囲の中でなければ無し)
    /// スタイルの継承の鎖 (元から順に。16 段まで)
    fn chain(&self, mut istd: f64) -> Vec<Style> {
        let mut out = Vec::new();
        for _ in 0..16 {
            if istd == 4095.0 { break; }
            let Some(st) = self.style(istd) else { break };
            out.push(st);
            istd = st.base;
        }
        out.reverse();
        out
    }
    /// buf の s〜e の書式の指定の指図 (範囲はファイルの長さで抑える)
    fn ops(&self, buf: &[u8], s: f64, e: f64) -> Vec<f64> {
        let l = buf.len() as f64;
        let lo = s.clamp(0.0, l);
        let lo = if lo.is_nan() { 0 } else { lo as usize };
        let hi = e.clamp(0.0, l);
        let hi = (if hi.is_nan() { 0 } else { hi as usize }).max(lo);
        let mut v = Vec::new();
        ops_into(buf, lo, hi, self.mode, 0.0, &mut v);
        v
    }
    fn apply_chp(&self, r: &mut Rec, buf: &[u8], s: f64, e: f64) {   // 文字の書式の命令 (範囲 s〜e) を記録 r に反映する
        let v = self.ops(buf, s, e);
        for op in v[1..].as_chunks::<4>().0 {
            let (a, b, c) = (op[1], op[2], op[3]);
            let t = op[0];
            if t == OP_B { let x = toggle(a, r.truthy("b")); r.set("b", V::B(x)); }
            else if t == OP_I { let x = toggle(a, r.truthy("i")); r.set("i", V::B(x)); }
            else if t == OP_STRIKE { let x = toggle(a, r.truthy("strike")); r.set("strike", V::B(x)); }
            else if t == OP_EMBOSS { let x = toggle(a, r.truthy("emboss")); r.set("emboss", V::B(x)); }
            else if t == OP_SHADOW { let x = toggle(a, r.truthy("shadow")); r.set("shadow", V::B(x)); }
            else if t == OP_OUTLINE { let x = toggle(a, r.truthy("outline")); r.set("outline", V::B(x)); }
            else if t == OP_SMALLCAPS { let x = toggle(a, r.truthy("smallCaps")); r.set("smallCaps", V::B(x)); }
            else if t == OP_CAPS { let x = toggle(a, r.truthy("caps")); r.set("caps", V::B(x)); }
            else if t == OP_VANISH { let x = toggle(a, r.truthy("vanish")); r.set("vanish", V::B(x)); }
            else if t == OP_DEL { let x = toggle(a, r.truthy("del")); r.set("del", V::B(x)); }
            else if t == OP_U { r.set("u", V::N(a)); }
            else if t == OP_SZ { r.set("sz", V::N(a)); }
            else if t == OP_ICO { r.set("color", ico_hex(a)); }
            else if t == OP_CV { r.set("color", if a < 0.0 { V::Null } else { V::S(hex(a, b, c)) }); }
            else if t == OP_VA { r.set("va", V::N(a)); }
            else if t == OP_HL { r.set("hl", ico_hex(a)); }
            else if t == OP_SPEC { r.set("spec", V::B(a != 0.0 && !a.is_nan())); }
            else if t == OP_PIC { r.set("pic", V::N(a)); }
            else if t == OP_FA { if self.font(a) { r.set("fA", V::N(a)); } }
            else if t == OP_FE { if self.font(a) { r.set("fE", V::N(a)); } }
            else if t == OP_ISTDC { r.set("istdC", V::N(a)); }
            else if t == OP_KCD { r.set("kcd", V::N(a)); }
            else if t == OP_SCALE { r.set("scale", V::N(a)); }
            else if t == OP_SPC { r.set("spc", V::N(a)); }
            else if t == OP_DSTRIKE { let x = toggle(a, r.truthy("dstrike")); r.set("dstrike", V::B(x)); }
            else if t == OP_CBRC {
                let ci = i32of(c);
                let color = if c < 0.0 { "null".to_string() } else { format!("\"{}\"", hex((ci & 0xFF) as f64, ((ci >> 8) & 0xFF) as f64, ((ci >> 16) & 0xFF) as f64)) };
                r.set("cbrc", V::Raw(format!("{{\"w\":{},\"type\":{},\"ico\":0,\"color\":{}}}", num(a), num(b), color)));
            }
            else if t == OP_CBRC80 { r.set("cbrc", V::Raw(format!("{{\"w\":{},\"type\":{},\"ico\":{}}}", num(a), num(b), num(c)))); }
            else if t == OP_CSHD { r.set("cshd", shd_css(a, b, c)); }
            else if t == OP_CSHD80 { r.set("cshd", shd80_css(a)); }
            else if t == OP_FE_LAYOUT { let ai = i32of(a); r.set("tny", V::B(ai & 1 != 0)); r.set("warichu", V::B(ai & 2 != 0)); r.set("bracket", V::N(((ai >> 8) & 7) as f64)); }
            else if t == OP_SYM { r.set("symF", if self.font(a) { V::N(a) } else { V::Null }); r.set("sym", V::N(b)); }
        }
    }
    fn apply_pap(&self, p: &mut Rec, buf: &[u8], s: f64, e: f64) {   // 段落の書式の命令 (範囲 s〜e) を記録 p に反映する
        let v = self.ops(buf, s, e);
        let pair = |a: f64, b: f64| V::Raw(format!("[{},{}]", num(a), num(b)));
        for op in v[1..].as_chunks::<4>().0 {
            let (a, b, c) = (op[1], op[2], op[3]);
            let t = op[0];
            let truth = a != 0.0 && !a.is_nan();
            if t == OP_JC { p.set("jc", V::N(a)); }
            else if t == OP_IND_L { p.set("indL", V::N(a)); }
            else if t == OP_IND_R { p.set("indR", V::N(a)); }
            else if t == OP_IND_F { p.set("indF", V::N(a)); }
            else if t == OP_SP_B { p.set("spB", V::N(a)); }
            else if t == OP_SP_A { p.set("spA", V::N(a)); }
            else if t == OP_LINE { p.set("line", V::N(a)); p.set("mult", V::B(b == 1.0)); }
            else if t == OP_IN_TABLE { p.set("inTable", V::B(truth)); }
            else if t == OP_TTP { p.set("ttp", V::B(truth)); }
            else if t == OP_ITAP { p.set("itap", V::N(a)); }
            else if t == OP_INNER_CELL { p.set("innerCell", V::B(truth)); }
            else if t == OP_INNER_TTP { p.set("innerTtp", V::B(truth)); }
            else if t == OP_PBB { p.set("pbb", V::B(truth)); }
            else if t == OP_TDEF { p.set("tdef", pair(a, b)); }
            else if t == OP_ROW_H { p.set("rowH", V::N(a)); }
            else if t == OP_SHD80 { p.set("shd80", pair(a, b)); }
            else if t == OP_SHD { p.set("shd", pair(a, b)); }
            else if t == OP_PSHD { p.set("pshd", shd_css(a, b, c)); }
            else if t == OP_PSHD80 { p.set("pshd", shd80_css(a)); }
            else if t == OP_TBRC { p.set("tbrc", pair(a, b)); }
            else if t == OP_TBRC80 { p.set("tbrc80", pair(a, b)); }
            else if t == OP_TSETBRC {
                let item = format!("[{},{},{}]", num(a), num(b), num(c));
                let v = match p.get("tsetbrc") { Some(V::Raw(x)) => format!("{},{}]", &x[..x.len() - 1], item), _ => format!("[{item}]") };
                p.set("tsetbrc", V::Raw(v));
            }
            else if t == OP_TJC { p.set("tjc", V::N(a)); }
            else if t == OP_ILFO { p.set("ilfo", V::N(a)); }
            else if t == OP_ILVL { p.set("ilvl", V::N(a)); }
            else if t == OP_ANLD { p.set("anld", pair(a, b)); }
            else if t == OP_NLVL { p.set("nlvl", V::N(a)); }
            else if t == OP_W6TB { p.set("w6tb", V::B(true)); }
            else if t == OP_TABS {
                if let Some(item) = tab_change(buf, a as usize, b as usize, c == 1.0) {
                    let v = match p.get("tabs") { Some(V::Raw(x)) if x.len() < 4096 => format!("{},{}]", &x[..x.len() - 1], item), _ => format!("[{item}]") };
                    p.set("tabs", V::Raw(v));
                }
            }
        }
    }
    /// スタイルの文字の書式 (既定の書式に鎖の順で当てる)
    fn r_of_style(&mut self, istd: f64, tbl: &[u8]) -> Rec {
        if let Some(r) = self.r_style.get(&istd.to_bits()) { return r.clone(); }
        let mut r = self.base.clone();
        for s in self.chain(istd) { if let Some((a, b)) = s.chp { self.apply_chp(&mut r, tbl, a, b); } }
        self.r_style.insert(istd.to_bits(), r.clone());
        r
    }
    fn p_of_style(&mut self, istd: f64, tbl: &[u8]) -> Rec {   // スタイル番号 istd の段落の書式 (覚えたものがあればそれ)
        if let Some(p) = self.p_style.get(&istd.to_bits()) { return p.clone(); }
        let mut p = Rec::default();
        p.set("istd", V::N(istd));
        for s in self.chain(istd) { if let Some((a, b)) = s.pap { self.apply_pap(&mut p, tbl, a, b); } }
        self.p_style.insert(istd.to_bits(), p.clone());
        p
    }
}

/// f64 の並びを順に読む (足りなければ 0)
struct Cur<'a> { v: &'a [f64], i: usize }
impl<'a> Cur<'a> { fn n(&mut self) -> f64 { let x = self.v.get(self.i).copied().unwrap_or(0.0); self.i += 1; x } }

/// 書式の表 (同じ JSON は同じ番号)。JSON の文字は blob に続けて置く
#[derive(Default)]
struct Table { idx: HashMap<String, usize>, at: Vec<(usize, usize)> }
impl Table {
    fn add(&mut self, s: String, blob: &mut Vec<u8>) -> f64 {   // 文字 s を表に入れて番号を返す (同じ文字は 1 度だけ)
        if let Some(&i) = self.idx.get(&s) { return i as f64; }
        self.at.push((blob.len(), s.len()));
        blob.extend_from_slice(s.as_bytes());
        let i = self.at.len() - 1;
        self.idx.insert(s, i);
        i as f64
    }
}

/// 書式を当てる準備。prm (f64) = [指定の読み方 (0・1・3), 既定の欧文・和文の書体, 書体の数, 名前が有るか …,
/// スタイルの数, (有るか, 元のスタイル, 段落の書式の始め・終わり, 文字の始め・終わり) …, ピースの数, (始め, 終わり, 位置, 1 バイトか) …,
/// 文字の FKP の数, (f0, f1, s, e, istd) …, 段落の FKP の数, (同じ) …, 箇条書きの段の数, (段落の書式の始め・終わり) …,
/// Word 6.0 / 95 か, 2 バイトの単位 (fExtChar) か]。書体の印は 0 = 名前が無い、1 = 有る、2 = Symbol・Wingdings の類。
/// 書式の位置: FKP は WordDocument、スタイル・箇条書きは表の流れ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_fmt_init(prm: *const f64, nprm: usize) -> i32 { unsafe {
    let v = if nprm == 0 { &[][..] } else { std::slice::from_raw_parts(prm, nprm) };
    let mut c = Cur { v, i: 0 };
    let mut f = Fmt { mode: c.n() as u32, ..Default::default() };
    let (def0, def1) = (c.n(), c.n());
    let nf = c.n() as usize;
    let fl: Vec<f64> = (0..nf).map(|_| c.n()).collect();
    f.named = fl.iter().map(|&x| x != 0.0).collect();
    f.symbol = fl.iter().map(|&x| x == 2.0).collect();
    let ns = c.n() as usize;
    for _ in 0..ns {
        let (has, base, ps, pe, cs, ce) = (c.n(), c.n(), c.n(), c.n(), c.n(), c.n());
        f.styles.push(if has != 0.0 { Some(Style { base, pap: if ps.is_nan() { None } else { Some((ps, pe)) }, chp: if cs.is_nan() { None } else { Some((cs, ce)) } }) } else { None });
    }
    let np = c.n() as usize;
    f.pieces = (0..np).map(|_| { let (cs, _ce, fc, comp) = (c.n(), c.n(), c.n(), c.n()); Piece { cs, fc, comp: comp != 0.0 } }).collect();
    let nc = c.n() as usize;
    f.chpx = (0..nc).map(|_| Run { f0: c.n(), f1: c.n(), s: c.n(), e: c.n(), istd: c.n() }).collect();
    let npx = c.n() as usize;
    f.papx = (0..npx).map(|_| Run { f0: c.n(), f1: c.n(), s: c.n(), e: c.n(), istd: c.n() }).collect();
    let nl = c.n() as usize;
    f.lvls = (0..nl).map(|_| (c.n(), c.n())).collect();
    f.w6 = c.n() != 0.0;   // 【追加 0.9836】Word 6.0 / 95 か
    f.ext6 = c.n() != 0.0;   // 【追加 0.9836】日本語版などの Word 95 の 2 バイトの単位 (fExtChar) か
    // 既定の文字の書式 (JS の baseR と同じ並び)
    for (k, x) in [("b", V::B(false)), ("i", V::B(false)), ("u", V::N(0.0)), ("strike", V::B(false)), ("sz", V::N(20.0)), ("color", V::Null), ("hl", V::Null),
        ("va", V::N(0.0)), ("vanish", V::B(false))] { f.base.set(k, x); }
    f.base.set("fA", if f.font(def0) { V::N(def0) } else { V::Null });
    f.base.set("fE", if f.font(def1) { V::N(def1) } else { V::Null });
    for (k, x) in [("spec", V::B(false)), ("pic", V::Null), ("istdC", V::N(0.0))] { f.base.set(k, x); }
    FMT = Some(f);
    0
}}

/// 段落 (始め, 終わり) n 個の段落の書式と文字の書式を当てる (doc_fmt_init の後)。lvls が 1 なら箇条書きの段の字下げも返す。
/// 出力 OUT_F64 = [文字の書式の数, (JSON の位置, 長さ) …, 段落の書式の数, (同じ) …, 段落の数, 段落ごとに (段落の書式, スタイルの文字の書式,
/// 字句の数, (種類, a, b, 文字の書式, 書式の表の鍵) …), 箇条書きの段の数, (左の字下げ, 1 行目の字下げ。無ければ NaN) …]、JSON は RESULT。
/// 【変更 0.9836】字句の種類 1 = ふつうの文字の続き (文字位置 a〜b)、2 = 1 文字ずつ見る文字 (位置 a)。本文の文字は doc_layout (KEEP) が残したもの。
/// 書式の表の番号はこの呼び出しの中だけのもの。戻り値 -1 = 準備が無い
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_paras(wp: *const u8, wl: usize, tp: *const u8, tl: usize, ranges: *const f64, n: usize, lvls: u32) -> i32 { unsafe {
    let wd = bytes(wp, wl);
    let tbl = bytes(tp, tl);
    let Some(f) = (*(&raw mut FMT)).as_mut() else { return -1 };
    let rg = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ranges, n * 2) };
    let pieces = std::mem::take(&mut f.pieces);
    let chpx = std::mem::take(&mut f.chpx);
    let papx = std::mem::take(&mut f.papx);
    let fc_of = |cp: f64| -> f64 {
        let (mut lo, mut hi) = (0usize, pieces.len().saturating_sub(1));
        while lo < hi { let m = (lo + hi + 1) >> 1; if pieces[m].cs <= cp { lo = m; } else { hi = m - 1; } }
        let pc = pieces[lo];
        pc.fc + (cp - pc.cs) * if pc.comp { 1.0 } else { 2.0 }
    };
    let run_at = |runs: &[Run], fc: f64| -> Option<Run> {
        let (mut lo, mut hi) = (0isize, runs.len() as isize - 1);
        while lo <= hi {
            let m = ((lo + hi) >> 1) as usize;
            if runs[m].f1 <= fc { lo = m as isize + 1; } else if runs[m].f0 > fc { hi = m as isize - 1; } else { return Some(runs[m]); }
        }
        None
    };
    let mut blob = Vec::new();
    let (mut rt, mut pt) = (Table::default(), Table::default());
    let mut body: Vec<f64> = Vec::new();
    body.push(n as f64);
    // 並びが順で重ならない (ふつうの文書) なら、文字の書式の区切りは文字ごとに探さず、ピース・FKP の区切りまで一気に進む。
    // そうでない (壊れた) 文書は JS と同じく 1 文字ずつ探す
    let fin = |x: f64| x.is_finite() && x.fract() == 0.0;
    let fast = pieces.windows(2).all(|w| w[0].cs < w[1].cs) && pieces.iter().all(|p| fin(p.cs) && fin(p.fc))
        && chpx.iter().all(|r| fin(r.f0) && fin(r.f1) && r.f0 < r.f1) && chpx.windows(2).all(|w| w[0].f1 <= w[1].f0);
    let mut p_cache: HashMap<(u64, u64, u64, bool), (f64, f64, f64)> = HashMap::new();   // 段落の FKP → (段落の書式, スタイルの文字の書式, スタイル)
    let mut r_cache: HashMap<(u64, u64, u64, bool), f64> = HashMap::new();   // (スタイル, 文字の FKP) → 文字の書式
    let mut r0_cache: HashMap<u64, Rec> = HashMap::new();
    let mut rinfo: HashMap<u64, (bool, bool)> = HashMap::new();   // 文字の書式の番号 → (記号 (sprmCSymbol) が有るか, 欧文の書体が Symbol などか)
    let info = |r: &Rec, f: &Fmt| { let a = r.num("fA"); (r.get("sym").is_some(), a >= 0.0 && (a as usize) < f.symbol.len() && f.symbol[a as usize]) };
    let text: &[u16] = &*(&raw const crate::office::word::text::DOC_TEXT);
    let ext6 = f.ext6;
    for r in rg.as_chunks::<2>().0 {
        let (cs, ce) = (r[0], r[1]);
        let mark = if pieces.is_empty() { None } else { run_at(&papx, fc_of(ce)) };
        let pk = mark.map_or((0, 0, 0, false), |m| (m.s.to_bits(), m.e.to_bits(), m.istd.to_bits(), true));
        let (pi, r0i, r0istd) = match p_cache.get(&pk) {
            Some(&x) => x,
            None => {
                let mut p = f.p_of_style(mark.map_or(0.0, |m| m.istd), tbl);
                if let Some(m) = mark && m.e > m.s { f.apply_pap(&mut p, wd, m.s, m.e); }
                let istd = p.num("istd");
                let ri = if istd != 0.0 && !istd.is_nan() { istd } else { 0.0 };
                let r0 = f.r_of_style(ri, tbl);
                let x = (pt.add(p.json(), &mut blob), rt.add(r0.json(), &mut blob), ri);
                rinfo.insert(x.1.to_bits(), info(&r0, f));
                r0_cache.entry(ri.to_bits()).or_insert(r0);
                p_cache.insert(pk, x);
                x
            }
        };
        body.push(pi);
        body.push(r0i);
        let at = body.len();
        body.push(0.0);
        let mut keys: Vec<(u64, f64)> = Vec::new();   // 段落の中の 鍵 → 文字の書式 (JS の rCache。始めに出会ったものを使う)
        let mut cp = cs;
        if pieces.is_empty() && cp < ce {
            // ピースが無い (壊れた) 文書: 書式はスタイルのもの、鍵は 0
            rinfo.entry(r0i.to_bits()).or_insert_with(|| info(&r0_cache[&r0istd.to_bits()], f));
            tokens(&mut body, at, text, f, ext6, &rinfo, cp, ce, r0i, 0.0);
            cp = ce;
        }
        while cp < ce && !pieces.is_empty() {
            let fc = fc_of(cp);
            let ci = {
                let (mut lo, mut hi) = (0isize, chpx.len() as isize - 1);
                let mut found = None;
                while lo <= hi {
                    let m = ((lo + hi) >> 1) as usize;
                    if chpx[m].f1 <= fc { lo = m as isize + 1; } else if chpx[m].f0 > fc { hi = m as isize - 1; } else { found = Some(m); break; }
                }
                (found, lo.max(0) as usize)
            };
            let cr = ci.0.map(|m| chpx[m]);
            let key = cr.map_or(0.0, |r| r.s);
            let kb = key.to_bits();
            let rk = (r0istd.to_bits(), kb, cr.map_or(0, |c| c.e.to_bits()), cr.is_some());
            let known = keys.iter().find(|k| k.0 == kb).map(|k| k.1);
            let ri = match (cr, r_cache.get(&rk)) {
                _ if known.is_some() => known.unwrap(),
                (None, _) => r0i,
                (Some(_), Some(&x)) => x,
                (Some(c), None) => {
                    let r0 = &r0_cache[&r0istd.to_bits()];
                    let mut r = r0.clone();
                    if c.e > c.s {
                        let mut tmp = r0.clone();
                        f.apply_chp(&mut tmp, wd, c.s, c.e);
                        let ic = tmp.num("istdC");
                        if ic != 0.0 && !ic.is_nan() && f.style(ic).is_some() { for s in f.chain(ic) { if let Some((a, b)) = s.chp { f.apply_chp(&mut r, tbl, a, b); } } }
                        f.apply_chp(&mut r, wd, c.s, c.e);
                    }
                    let x = rt.add(r.json(), &mut blob);
                    rinfo.insert(x.to_bits(), info(&r, f));
                    r_cache.insert(rk, x);
                    x
                }
            };
            if known.is_none() { keys.push((kb, ri)); }
            let mut lim = cp + 1.0;
            if fast {
                // 次に区切りが変わりうる所: この書式の終わりか次の書式の始め、ピースの終わり (そこまで鍵は同じ)
                let (mut lo, mut hi) = (0usize, pieces.len() - 1);
                while lo < hi { let m = (lo + hi + 1) >> 1; if pieces[m].cs <= cp { lo = m; } else { hi = m - 1; } }
                let step = if pieces[lo].comp { 1.0 } else { 2.0 };
                let mut l = ce;
                if lo + 1 < pieces.len() { l = l.min(pieces[lo + 1].cs); }
                let bound = match cr { Some(c) => Some(c.f1), None => chpx.get(ci.1).map(|r| r.f0) };
                if let Some(b) = bound { l = l.min(cp + ((b - fc) / step).ceil()); }
                if l > cp { lim = l; }
            }
            lim = lim.min(ce);
            // cp〜lim の文字を、ふつうの文字の続き (1, 始め, 終わり) と 1 文字ずつ見る文字 (2, 位置, 0) に分ける。
            // 1 文字ずつ見るのは 0x20 未満・ノーブレークスペース (Word 97)・記号の「(」・Symbol などの書体の文字・私用領域 F0xx・
            // 日本語版などの Word 95 の 2 バイトの字 (読んだ字が分からない)・本文の外
            tokens(&mut body, at, text, f, ext6, &rinfo, cp, lim, ri, key);
            cp = lim;
        }
    }
    let lv = if lvls != 0 { f.lvls.clone() } else { Vec::new() };
    body.push(lv.len() as f64);
    for &(s, e) in &lv {
        let mut q = Rec::default();
        q.set("istd", V::N(0.0));
        if !s.is_nan() { f.apply_pap(&mut q, tbl, s, e); }
        body.push(q.num("indL"));
        body.push(q.num("indF"));
    }
    f.pieces = pieces;
    f.chpx = chpx;
    f.papx = papx;
    let mut out = Vec::with_capacity(2 + (rt.at.len() + pt.at.len()) * 2 + body.len());
    out.push(rt.at.len() as f64);
    for &(o, l) in &rt.at { out.extend_from_slice(&[o as f64, l as f64]); }
    out.push(pt.at.len() as f64);
    for &(o, l) in &pt.at { out.extend_from_slice(&[o as f64, l as f64]); }
    out.extend_from_slice(&body);
    *(&raw mut crate::OUT_F64) = out;
    set_result(blob);
    0
}}

/// 【追加 0.9836】文字位置 cp〜lim の文字を、ふつうの文字の続き (1, 始め, 終わり) と 1 文字ずつ見る文字 (2, 位置, 0) に分けて body に足す。
/// 1 文字ずつ見るのは 0x20 未満・ノーブレークスペース (Word 97)・記号の「(」・Symbol などの書体の文字・私用領域 F0xx・
/// 日本語版などの Word 95 の 2 バイトの字 (読んだ字が分からない)・本文の外
#[allow(clippy::too_many_arguments)]
fn tokens(body: &mut Vec<f64>, at: usize, text: &[u16], f: &Fmt, ext6: bool, rinfo: &HashMap<u64, (bool, bool)>, cp: f64, lim: f64, ri: f64, key: f64) {
    let (has_sym, fa_sym) = rinfo.get(&ri.to_bits()).copied().unwrap_or((false, false));
    let mut run0 = cp;
    let mut j = cp;
    while j < lim {
        let special = match if j >= 0.0 { text.get(j as usize) } else { None } {
            None => true,
            Some(&u) => {
                let code = if ext6 { if u >= 0x3000 { 0x10000 } else { (u & 0xFF) as u32 } } else { u as u32 };
                code < 0x20 || code == 0x10000 || (code == 0xA0 && !f.w6) || (code == 0x28 && has_sym) || (0xF000..=0xF0FF).contains(&code) || (code < 0x100 && fa_sym)
            }
        };
        if special {
            if j > run0 { body.extend_from_slice(&[1.0, run0, j, ri, key]); body[at] += 1.0; }
            body.extend_from_slice(&[2.0, j, 0.0, ri, key]);
            body[at] += 1.0;
            run0 = j + 1.0;
        }
        j += 1.0;
    }
    if lim > run0 { body.extend_from_slice(&[1.0, run0, lim, ri, key]); body[at] += 1.0; }
}

/// セクション (用紙) の書式。prm = [指定の読み方, セクションの数, (終わりの文字位置, SEPX の位置) …]。
/// 出力 OUT_F64 = セクションごとに [JSON の位置, 長さ, Word 6.0 / 95 のヘッダー・フッターの印 (無ければ NaN)]、JSON は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_sects(wp: *const u8, wl: usize, prm: *const f64, nprm: usize) -> i32 { unsafe {
    let wd = bytes(wp, wl);
    let v = if nprm == 0 { &[][..] } else { std::slice::from_raw_parts(prm, nprm) };
    let f = Fmt { mode: v.first().copied().unwrap_or(0.0) as u32, ..Default::default() };
    let n = v.get(1).copied().unwrap_or(0.0) as usize;
    let mut out = Vec::with_capacity(n * 3);
    let mut blob = Vec::new();
    for k in 0..n {
        let (cp_end, fc) = (v.get(2 + k * 2).copied().unwrap_or(0.0), v.get(3 + k * 2).copied().unwrap_or(0.0));
        let mut s = Rec::default();
        for (key, x) in [("cpEnd", cp_end), ("pgW", 11906.0), ("pgH", 16838.0), ("mT", 1985.0), ("mB", 1701.0), ("mL", 1701.0), ("mR", 1701.0), ("cols", 1.0)] { s.set(key, V::N(x)); }
        s.set("pitch", V::Null);
        s.set("vertical", V::B(false));
        let mut ihdt = f64::NAN;
        if fc != 4294967295.0 && fc + 2.0 < wd.len() as f64 && fc >= 0.0 {
            let fcu = fc as usize;
            let cb = u16::from_le_bytes([wd[fcu], wd[fcu + 1]]) as f64;
            let ops = f.ops(wd, fc + 2.0, fc + 2.0 + cb);
            for op in ops[1..].as_chunks::<4>().0 {
                let (t, a) = (op[0], op[1]);
                let key = if t == OP_PG_W { "pgW" } else if t == OP_PG_H { "pgH" } else if t == OP_M_L { "mL" } else if t == OP_M_R { "mR" } else if t == OP_M_T { "mT" }
                    else if t == OP_M_B { "mB" } else if t == OP_COLS { "cols" } else if t == OP_PITCH { "pitchRaw" } else if t == OP_CLM { "clm" }
                    else if t == OP_HDR_TOP { "hdrTop" } else if t == OP_FTR_BOTTOM { "ftrBottom" } else { "" };
                if !key.is_empty() { s.set(key, V::N(a)); }
                else if t == OP_VERTICAL { s.set("vertical", V::B(a == 1.0)); }
                else if t == OP_TITLE_PG { s.set("titlePg", V::B(a == 1.0)); }
                else if t == OP_IHDT6 { ihdt = a; }
                else if t == OP_SBKC { s.set("bkc", V::N(a)); }
            }
            let (pr, clm) = (s.num("pitchRaw"), s.num("clm"));
            if pr != 0.0 && !pr.is_nan() && clm != 0.0 && !clm.is_nan() { s.set("pitch", V::N(pr / 20.0)); }
        }
        let j = s.json();
        out.extend_from_slice(&[blob.len() as f64, j.len() as f64, ihdt]);
        blob.extend_from_slice(j.as_bytes());
    }
    *(&raw mut crate::OUT_F64) = out;
    set_result(blob);
    0
}}
