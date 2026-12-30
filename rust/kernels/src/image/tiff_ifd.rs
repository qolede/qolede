// 【追加 0.10974】TIFF の IFD (タグの一覧) とページの一覧を Rust で読む。src/tiff/tiff-decoder.ts の readIfd・readBigIfd・u64・
// attachSub・attachSubIfds・listBigPages・listPages (0.10973 まで。tests/unit/ref/tiff-10974/tiff-decoder.ts に凍結) をそのまま写した。
// JS の決まりも同じにしてある:
//  ・位置は数 (f64) のまま足し引きし、読むのは DataView と同じく小数を切った所 (SubIFDs の値が有理数・浮動小数点のときに小数になる)
//  ・幅・高さ・NewSubfileType が文字 (型 2) なら、比べるときは Number(文字)、& は 32 ビットの整数にしてから
//  ・タグは番号の順 (JS のオブジェクトの整数の鍵の順)。同じ番号が 2 度あれば後のもの
//  ・値の数の予算 (budget) は全部の IFD で共有し、文字は 1 字ずつ・数は 1 つのタグの数をまとめて引く
// 直し: SubIFDs (330) が文字 (型 2) のときは使わない (前の TS は文字の位置で IFD を読もうとして、ずれた所の値を拾っていた)。
//
// 受け渡し: tiff_pages(位置, 長さ, 予算, 1 つのタグの値の数, IFD の数) → 0 なら OUT_F64 に
//   [ページの数, ページ…]、ページ = [タグの数, (番号, 種類 0 数・1 文字, 数の個数 か 文字の始め, 数… か 文字の長さ)…, 子の数, (0 マスク・1 縮小版, ページ)…]
//   文字は RESULT (1 バイト = 1 字)。1 = 短すぎる、2 = バイト順の印が無い、3 = マジックナンバーが違う
use std::collections::{BTreeMap, HashSet};
use crate::{bytes, set_result};
use crate::base::jsnum::{js_number, ws_len, ws_len_back};

#[derive(Clone)]
enum Val { Num(Vec<f64>), Str(Vec<u8>) }   // タグの値 (Num 数の並び・Str 文字のバイト列)
struct Page { tags: BTreeMap<u16, Val>, kids: Vec<(u8, Page)> }   // IFD 1 つ (タグと、中の IFD)

struct Rd<'a> { b: &'a [u8], le: bool, budget: f64, values: f64 }   // IFD の読み手 (le はリトルエンディアンか、budget は残りの手間、values は読んだ値の数)
impl<'a> Rd<'a> {
    #[inline] fn len(&self) -> f64 { self.b.len() as f64 }
    #[inline] fn at(&self, p: f64, n: usize) -> &[u8] { let i = p as usize; &self.b[i..i + n] }
    fn u8_(&self, p: f64) -> f64 { self.b[p as usize] as f64 }   // 位置 p の符号なし 8 ビット
    fn i8_(&self, p: f64) -> f64 { self.b[p as usize] as i8 as f64 }   // 位置 p の符号つき 8 ビット
    fn u16_(&self, p: f64) -> f64 { let s = self.at(p, 2); (if self.le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) }) as f64 }   // 位置 p の符号なし 16 ビット (ファイルのバイト順)
    fn i16_(&self, p: f64) -> f64 { self.u16_(p) as u16 as i16 as f64 }   // 位置 p の符号つき 16 ビット
    fn u32r(&self, p: f64) -> u32 { let s = self.at(p, 4); let a = [s[0], s[1], s[2], s[3]]; if self.le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) } }   // 位置 p の 32 ビット (ファイルのバイト順)
    fn u32_(&self, p: f64) -> f64 { self.u32r(p) as f64 }   // 位置 p の符号なし 32 ビット
    fn i32_(&self, p: f64) -> f64 { self.u32r(p) as i32 as f64 }   // 位置 p の符号つき 32 ビット
    fn f32_(&self, p: f64) -> f64 { f32::from_bits(self.u32r(p)) as f64 }   // 位置 p の 32 ビット浮動小数
    fn u64r(&self, p: f64) -> u64 { let s = self.at(p, 8); let mut a = [0u8; 8]; a.copy_from_slice(s); if self.le { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) } }   // 位置 p の 64 ビット (ファイルのバイト順)
    fn f64_(&self, p: f64) -> f64 { f64::from_bits(self.u64r(p)) }   // 位置 p の 64 ビットの小数
    /// u64 (hi × 2^32 + lo)
    fn u64_(&self, p: f64) -> f64 { let lo = self.u32_(p + if self.le { 0.0 } else { 4.0 }); let hi = self.u32_(p + if self.le { 4.0 } else { 0.0 }); hi * 4294967296.0 + lo }
    fn i64_(&self, p: f64) -> f64 { self.u64r(p) as i64 as f64 }   // 位置 p の符号つき 64 ビット

    /// 文字の値 (0 まで、予算を 1 字ずつ引く)
    fn ascii(&mut self, p: f64, num: f64) -> Vec<u8> {
        let mut s = Vec::new();
        let mut k = 0.0;
        while k < num && self.budget > 0.0 {
            if p + k >= self.len() { break; }
            let c = self.b[(p + k) as usize];
            if c == 0 { break; }
            s.push(c);
            k += 1.0;
            self.budget -= 1.0;
        }
        s
    }
    fn nums(&mut self, p: f64, num: f64, ty: f64, unit: f64, big: bool) -> Vec<f64> {   // タグの値 num 個を位置 p から単位 unit バイトずつ読んで数の並びにする (個数は values と全体の残り budget で打ち切り、使った分を budget から引く)
        let limit = 0f64.max(num.min(self.values).min(self.budget));
        self.budget -= limit;
        let mut v = Vec::new();
        let mut j = 0.0;
        while j < limit {
            let q = p + j * unit;
            if q + unit > self.len() { break; }
            let x = match ty as u32 {
                1 | 7 => self.u8_(q),
                3 => self.u16_(q),
                4 | 13 => self.u32_(q),
                5 => self.u32_(q) / { let d = self.u32_(q + 4.0); if d == 0.0 { 1.0 } else { d } },
                6 => self.i8_(q),
                8 => self.i16_(q),
                9 => self.i32_(q),
                10 => self.i32_(q) / { let d = self.i32_(q + 4.0); if d == 0.0 { 1.0 } else { d } },
                11 => self.f32_(q),
                12 => self.f64_(q),
                16 | 18 if big => self.u64_(q),
                17 if big => self.i64_(q),
                _ => self.u8_(q),
            };
            v.push(x);
            j += 1.0;
        }
        v
    }
    /// readIfd
    fn ifd(&mut self, off: f64) -> (BTreeMap<u16, Val>, f64) {
        let mut tags = BTreeMap::new();
        if off + 2.0 > self.len() { return (tags, 0.0); }
        let count = self.u16_(off);
        let mut i = 0.0;
        while i < count {
            let e = off + 2.0 + i * 12.0;
            i += 1.0;
            if e + 12.0 > self.len() { break; }
            if self.budget <= 0.0 { break; }
            self.budget -= 1.0;
            let tag = self.u16_(e) as u16;
            let ty = self.u16_(e + 2.0);
            let num = self.u32_(e + 4.0);
            let unit = type_size(ty, false);
            let p = if unit * num > 4.0 { self.u32_(e + 8.0) } else { e + 8.0 };
            if tag == ICC_TAG { tags.insert(tag, Val::Num(vec![p, num])); continue; }
            let v = if ty == 2.0 { Val::Str(self.ascii(p, num)) } else { Val::Num(self.nums(p, num, ty, unit, false)) };
            tags.insert(tag, v);
        }
        let np = off + 2.0 + count * 12.0;
        (tags, if np + 4.0 <= self.len() { self.u32_(np) } else { 0.0 })
    }
    /// readBigIfd
    fn big_ifd(&mut self, off: f64) -> (BTreeMap<u16, Val>, f64) {
        let mut tags = BTreeMap::new();
        if off + 8.0 > self.len() { return (tags, 0.0); }
        let count = self.u64_(off);
        let mut i = 0.0;
        while i < count {
            let e = off + 8.0 + i * 20.0;
            if e + 20.0 > self.len() || self.budget <= 0.0 { break; }
            i += 1.0;
            self.budget -= 1.0;
            let tag = self.u16_(e) as u16;
            let ty = self.u16_(e + 2.0);
            let num = self.u64_(e + 4.0);
            let unit = type_size(ty, true);
            let p = if unit * num > 8.0 { self.u64_(e + 12.0) } else { e + 12.0 };
            if tag == ICC_TAG { tags.insert(tag, Val::Num(vec![p, num])); continue; }
            let v = if ty == 2.0 { Val::Str(self.ascii(p, num)) } else { Val::Num(self.nums(p, num, ty, unit, true)) };
            tags.insert(tag, v);
        }
        let np = off + 8.0 + count * 20.0;
        (tags, if np + 8.0 <= self.len() { self.u64_(np) } else { 0.0 })
    }
}
const ICC_TAG: u16 = 34675;
fn type_size(ty: f64, big: bool) -> f64 {   // TIFF の型 ty の 1 要素のバイト数 (big は BigTIFF)
    match ty as u32 { 1 | 2 | 6 | 7 => 1.0, 3 | 8 => 2.0, 4 | 9 | 11 | 13 => 4.0, 5 | 10 | 12 => 8.0, 16..=18 if big => 8.0, _ => 1.0 }
}

/// t1 の値を Number にしたもの (無ければ dflt)。文字は Number(文字)
fn t1n(tags: &BTreeMap<u16, Val>, tag: u16, dflt: f64) -> f64 {
    match tags.get(&tag) {
        Some(Val::Num(v)) if !v.is_empty() => v[0],
        Some(Val::Str(s)) => str_number(s),
        _ => dflt,
    }
}
/// t1(tags, tag, d) === 2 (文字は 2 にならない)
fn t1_is2(tags: &BTreeMap<u16, Val>, tag: u16, dflt: f64) -> bool {
    match tags.get(&tag) { Some(Val::Num(v)) if !v.is_empty() => v[0] == 2.0, Some(Val::Str(_)) => false, _ => dflt == 2.0 }
}
/// Number(文字) (1 バイト = 1 字の文字を UTF-8 にして前後の空白を除く)
fn str_number(s: &[u8]) -> f64 {
    let u: String = s.iter().map(|&c| c as char).collect();
    let b = u.as_bytes();
    let (mut a, mut e) = (0, b.len());
    while a < e { let n = ws_len(&b[..e], a); if n == 0 { break; } a += n; }
    while e > a { let n = ws_len_back(&b[..e], e); if n == 0 { break; } e -= n; }
    js_number(&b[a..e])
}
/// ToInt32
fn i32of(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc().rem_euclid(4294967296.0);
    t as u64 as u32 as i32
}
fn sized(p: &Page) -> bool { t1n(&p.tags, 256, 0.0) > 0.0 && t1n(&p.tags, 257, 0.0) > 0.0 }   // 幅 (256) と高さ (257) の両方が入っているか

/// attachSub
fn attach_sub(last: Option<&mut Page>, page: Page) {
    let Some(last) = last else { return };
    if !sized(&page) { return; }
    let sub = i32of(t1n(&page.tags, 254, 0.0));
    if sub & 4 != 0 { last.kids.push((0, page)); }
    else if sub & 1 != 0 || t1_is2(&page.tags, 255, 1.0) { last.kids.push((1, page)); }
}
/// attachSubIfds (seen は f64 のビット)
fn attach_sub_ifds(r: &mut Rd, page: &mut Page, big: bool, seen: &mut HashSet<u64>) {
    let subs = match page.tags.get(&330) { Some(Val::Num(v)) if !v.is_empty() => v.clone(), _ => return };
    for so in subs.into_iter().take(16) {
        if !(so > 0.0 && so < r.len()) || seen.contains(&so.to_bits()) { continue; }
        seen.insert(so.to_bits());
        let (tags, _) = if big { r.big_ifd(so) } else { r.ifd(so) };
        let sp = Page { tags, kids: Vec::new() };
        if !sized(&sp) { continue; }
        let mask = i32of(t1n(&sp.tags, 254, 0.0)) & 4 != 0;
        page.kids.push((if mask { 0 } else { 1 }, sp));
    }
}
fn list(r: &mut Rd, big: bool, pages_max: f64) -> Vec<Page> {   // TIFF のページの一覧を作る。主の IFD の鎖と SubIFD をたどり (同じ位置は 1 度だけ)、寸法のあるものを先に、無いものを後に並べて pages_max 件までにする
    let mut pages: Vec<Page> = Vec::new();
    let mut all_sized: Vec<Page> = Vec::new();
    let mut all_rest: Vec<Page> = Vec::new();   // 寸法の無いもの (all に残すため)
    let mut order: Vec<bool> = Vec::new();   // all の並び (true = 寸法あり)
    let mut seen_main: HashSet<u64> = HashSet::new();
    let mut seen_sub: HashSet<u64> = HashSet::new();
    let mut off = if big { r.u64_(8.0) } else { r.u32_(4.0) };
    let mut guard = 0.0;
    while off > 0.0 && off < r.len() {
        let g = guard; guard += 1.0;
        if !(g < pages_max) { break; }
        // BigTIFF は本の並びと SubIFDs で同じ控え (seen) を使う
        let key = off.to_bits();
        if if big { seen_sub.contains(&key) } else { seen_main.contains(&key) } { break; }
        if big { seen_sub.insert(key); } else { seen_main.insert(key); }
        let (tags, next) = if big { r.big_ifd(off) } else { r.ifd(off) };
        let page = Page { tags, kids: Vec::new() };
        let sub = i32of(t1n(&page.tags, 254, 0.0));
        let is_page = sized(&page) && (sub & if big { 5 } else { 1 }) == 0 && (big || sub & 4 == 0) && !t1_is2(&page.tags, 255, 1.0);
        // all (寸法の無いものも) の写し: ページが無いときにだけ使う。そのときは子を付けないので、中身の写しで足りる
        let copy = Page { tags: page.tags.clone(), kids: Vec::new() };
        if sized(&copy) { all_sized.push(copy); order.push(true); } else { all_rest.push(copy); order.push(false); }
        if is_page {
            pages.push(page);
            let last = pages.last_mut().unwrap();
            if big { attach_sub_ifds(r, last, true, &mut seen_sub); } else { attach_sub_ifds(r, last, false, &mut seen_sub); }
        } else {
            attach_sub(pages.last_mut(), page);
        }
        off = next;
    }
    if !pages.is_empty() { return pages; }
    if !all_sized.is_empty() { return all_sized; }
    let (mut a, mut b) = (all_sized.into_iter(), all_rest.into_iter());
    order.into_iter().filter_map(|s| if s { a.next() } else { b.next() }).collect()
}
fn put(o: &mut Vec<f64>, pool: &mut Vec<u8>, p: &Page) {   // ページの項目を出力に書く (個数・各項目)
    o.push(p.tags.len() as f64);
    for (&t, v) in &p.tags {
        o.push(t as f64);
        match v {
            Val::Num(x) => { o.push(0.0); o.push(x.len() as f64); o.extend_from_slice(x); }
            Val::Str(s) => { o.push(1.0); o.push(pool.len() as f64); o.push(s.len() as f64); pool.extend_from_slice(s); }
        }
    }
    o.push(p.kids.len() as f64);
    for (k, c) in &p.kids { o.push(*k as f64); put(o, pool, c); }
}

/// listPages (src/tiff/tiff-decoder.ts)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pages(data: *const u8, len: usize, budget: f64, values: f64, pages_max: f64) -> u32 { unsafe {
    let b = bytes(data, len);
    if b.len() < 8 { return 1; }
    let le = match (b[0], b[1]) { (0x49, 0x49) => true, (0x4D, 0x4D) => false, _ => return 2 };
    let mut r = Rd { b, le, budget, values };
    let magic = r.u16_(2.0);
    let pages = if magic == 43.0 {
        if b.len() < 16 || r.u16_(4.0) != 8.0 { Vec::new() } else { list(&mut r, true, pages_max) }
    } else if magic != 42.0 { return 3; } else { list(&mut r, false, pages_max) };
    let mut o = vec![pages.len() as f64];
    let mut pool = Vec::new();
    for p in &pages { put(&mut o, &mut pool, p); }
    crate::OUT_F64 = o;
    set_result(pool);
    0
}}
