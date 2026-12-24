// 【追加 0.9381】CD・DVD・BD のイメージ (ISO 9660・UDF) の目次を読む所のうち、バイトをなめる所。
// 【変更 0.9752】目次を読む所を全部ここに移した (第 2 段)。ボリューム記述子とボリューム認識列の見分け、ISO 9660 の根と Rock Ridge の有無、
// フォルダのたどり (同じ所を 2 度読まない・深さの上限・Rock Ridge の続き (CE)・移したフォルダ (CL)・複数の範囲に分けたファイル)、UDF のアンカー・
// ボリューム記述子の列 (主・予備)・パーティションの対応 (種類 1・スペアリング・仮想 (VAT を探す)・メタデータ)・ファイル集合記述子・File Entry の
// 間接・割り付け記述子の続き (AED)・ファイルの中身の範囲、名前の文字 (Joliet・UDF の UCS-2、UDF の 1 バイトの名前は windows-1252)、版 (;1) を外すこと、
// 壊れの数・知らせの文。0.9751 までの TypeScript (src/common/disc-image.ts の discList。tests/unit/ref/disc-image-ts.ts に凍結。0.9381 で移した
// バイトをなめる所と同じ) をそのまま写した。JS の数と同じ値になるよう、位置・大きさは f64 で数える (メタデータパーティションで端数の位置もある)。
//
// イメージを読むのは JS (Blob.slice)。部品は読みたい位置と長さを返して止まり (disc_step が 1)、JS が読んで disc_feed で渡すと続きから読み直す。
// 読み直しは「一歩」(見出し・UDF の準備・ISO 9660 の準備・フォルダを開く・目次の 1 件) の頭から行い、一歩が終わるまで状態は書き換えない
// (読んだものは塊 (64 KB) で覚えるので、読み直しは速い)。一歩の中で読んだ塊は一歩が終わるまで捨てない。
// 部品は discList ごとに起こす (openKernels)。状態は static に置く。
use crate::{bytes, set_result, OUT_F64};
use std::collections::{HashMap, HashSet};

const SECTOR: f64 = 2048.0;
const MAX_DEPTH: u32 = 64;

fn le16(b: &[u8], o: usize) -> u32 { b[o] as u32 | ((b[o + 1] as u32) << 8) }   // 位置 o の 16 ビット (リトルエンディアン)
fn le32(b: &[u8], o: usize) -> u32 { b[o] as u32 | ((b[o + 1] as u32) << 8) | ((b[o + 2] as u32) << 16) | ((b[o + 3] as u32) << 24) }   // 位置 o の 32 ビットの数 (下位が先)
/// 範囲の外のバイトは 0 (JS の undefined を | で数にしたのと同じ)
fn at0(b: &[u8], o: usize) -> u32 { if o < b.len() { b[o] as u32 } else { 0 } }
fn le16z(b: &[u8], o: usize) -> u32 { at0(b, o) | (at0(b, o + 1) << 8) }   // 位置 o の 16 ビット (範囲外は 0 として読む)
fn le32z(b: &[u8], o: usize) -> u32 { at0(b, o) | (at0(b, o + 1) << 8) | (at0(b, o + 2) << 16) | (at0(b, o + 3) << 24) }   // 位置 o の 32 ビット (範囲外は 0 として読む)

/// JS の Date.UTC と同じ値 (ミリ秒)。月 mo は 0 から。年が 0〜99 なら 1900 を足す (Date.UTC の決まり)。時・分・秒が範囲の外でもそのまま足す
fn date_utc(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64, ms: i64) -> f64 {
    let y = if (0..=99).contains(&y) { 1900 + y } else { y };
    let ym = y + mo.div_euclid(12);
    let mn = mo.rem_euclid(12) + 1;
    // 年月日から 1970-01-01 からの日数 (proleptic グレゴリオ暦)
    let (yy, mm) = if mn <= 2 { (ym - 1, mn + 9) } else { (ym, mn - 3) };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * mm + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468 + (d - 1);
    (days * 86_400_000 + h * 3_600_000 + mi * 60_000 + s * 1000 + ms) as f64
}

/// ディレクトリレコードの日時 (7 バイト)。読めなければ NaN
fn iso_date(b: &[u8], o: usize) -> f64 {
    let mo = b[o + 1] as i64;
    let d = b[o + 2] as i64;
    if mo == 0 || mo > 12 || d == 0 || d > 31 || b[o] == 0 { return f64::NAN; }
    let tz = b[o + 6] as i8 as i64;
    date_utc(1900 + b[o] as i64, mo - 1, d, b[o + 3] as i64, b[o + 4] as i64, b[o + 5] as i64, 0) - (tz * 15 * 60000) as f64
}

/// UDF の時刻 (12 バイト)。読めなければ NaN
fn udf_time(b: &[u8], o: usize) -> f64 {
    let tt = le16(b, o);
    let y = le16(b, o + 2) as i64;
    let mo = b[o + 4] as i64;
    let d = b[o + 5] as i64;
    if y == 0 || mo == 0 || mo > 12 || d == 0 || d > 31 { return f64::NAN; }
    let mut tz = (tt & 0xfff) as i64;
    if tz & 0x800 != 0 { tz -= 0x1000; }
    if tz == -2047 || (tt >> 12) != 1 { tz = 0; }
    date_utc(y, mo - 1, d, b[o + 6] as i64, b[o + 7] as i64, b[o + 8] as i64, b[o + 9] as i64 * 10) - (tz * 60000) as f64
}

/// 記述子の札 (16 バイト) の検査: 識別子・札の検査和。だめなら None
fn tag_ok(b: &[u8], o: usize) -> Option<u32> {
    if b.len() < o + 16 { return None; }
    let mut s = 0u32;
    for i in 0..16 { if i != 4 { s += b[o + i] as u32; } }
    if (s & 0xff) as u8 != b[o + 4] { return None; }
    Some(le16(b, o))
}

/// JS の数を文字にしたもの (知らせの文に入れる。ここで出るのは整数か NaN。端数は出ないので、出たときは整数の部分と「.…」にする。
/// 文字にする core::fmt の f64 の所を持ち込まないため自前で書く)
fn jsnum(v: f64) -> String {
    if v.is_nan() { return "NaN".into(); }
    if v.is_infinite() { return if v > 0.0 { "Infinity".into() } else { "-Infinity".into() }; }
    let neg = v < 0.0;
    let mut t = v.abs().trunc();
    let mut d: Vec<u8> = Vec::new();
    if t == 0.0 { d.push(b'0'); }
    while t >= 1.0 { let q = (t / 10.0).trunc(); d.push(b'0' + (t - q * 10.0) as u8); t = q; }
    if neg && v.trunc() != 0.0 { d.push(b'-'); }
    d.reverse();
    if v != v.trunc() { d.extend_from_slice(".…".as_bytes()); }
    String::from_utf8(d).unwrap_or_default()
}
/// 文をつなぐ
fn cat(parts: &[&str]) -> String { parts.concat() }

// ---- 読み手 ----------------------------------------------------------------------------------------------

#[derive(Clone)]
struct Fail { class: u8, read: u32, msg: String }   // class: 0 = FormatError、1 = UserError。read は JS の読みの失敗の番号 (0 は無し)
enum E { Need, Fail(Fail) }   // 読みの結果の誤り (Need はまだ読んでいない所がある、Fail は本当の誤り)
type R<T> = Result<T, E>;   // 読みの結果 (だめなら誤り E)
fn fmt_err(msg: String) -> E { E::Fail(Fail { class: 0, read: 0, msg }) }   // 形式の誤り (FormatError) を作る
/// 読みの失敗 (Fail) だけを受け止める。足りない読み (Need) はそのまま上へ
macro_rules! caught { ($e:expr) => { match $e { Ok(v) => Ok(v), Err(E::Need) => return Err(E::Need), Err(E::Fail(f)) => Err(f) } } }

const RANGE: &str = "イメージの範囲の外を指しています (壊れているか、途中で切れています)。";

struct Io {   // イメージを塊ごとに読む所 (JS に読んでもらった塊を覚える)
    size: f64, chunk: f64, keep: usize,
    chunks: HashMap<u64, (Vec<u8>, u64)>,   // 塊の番号 → 中身・最後に使った時
    clock: u64,
    pinned: HashSet<u64>,                   // この一歩で使った塊 (一歩が終わるまで捨てない)
    direct: Vec<((u64, u64), Vec<u8>)>,     // 塊をまたぐ・大きな読み (一歩が終わったら捨てる)
    failed: Vec<((u8, u64, u64), u32)>,     // 読めなかった所 (JS の失敗の番号。一歩が終わったら忘れる)
    need: Option<(u8, u64, u64, f64, f64)>, // 読みたい所: 種類 (0 = 塊、1 = そのまま)・鍵・位置・長さ
}
impl Io {
    fn new(size: f64, chunk: f64, keep: usize) -> Io {   // 読み込み (Io) を作る (size は全体の大きさ・chunk は 1 回の塊・keep は覚える数)
        Io { size, chunk, keep, chunks: HashMap::new(), clock: 0, pinned: HashSet::new(), direct: Vec::new(), failed: Vec::new(), need: None }
    }
    /// 0.9751 までの discReader と同じ値を返す読み (範囲の外は知らせ、塊の中は塊から、またぐものはそのまま読む)
        fn read(&mut self, off: f64, len: f64) -> R<Vec<u8>> {
        if off < 0.0 || len < 0.0 || off + len > self.size { return Err(fmt_err(RANGE.into())); }
        let c = (off / self.chunk).floor();
        if len <= self.chunk && ((off + len - 1.0) / self.chunk).floor() == c {
            let key = c as u64;
            if let Some(id) = self.fail_of((0, key, 0)) { return Err(E::Fail(Fail { class: 0, read: id, msg: String::new() })); }
            self.clock += 1;
            let now = self.clock;
            let Some((data, used)) = self.chunks.get_mut(&key) else {
                let at = c * self.chunk;
                self.need = Some((0, key, 0, at, (self.size.min(at + self.chunk)) - at));
                return Err(E::Need);
            };
            *used = now;
            self.pinned.insert(key);
            return Ok(subarray(data, off - c * self.chunk, off - c * self.chunk + len).to_vec());
        }
        // そのまま読む (Blob.slice(off, off + len))。長さが 0 以下・NaN なら空
        if !(len > 0.0) { return Ok(Vec::new()); }
        let key = (off.to_bits(), len.to_bits());
        if let Some(id) = self.fail_of((1, key.0, key.1)) { return Err(E::Fail(Fail { class: 0, read: id, msg: String::new() })); }
        match self.direct.iter().find(|x| x.0 == key) {
            Some(d) => Ok(d.1.clone()),
            None => { self.need = Some((1, key.0, key.1, off, len)); Err(E::Need) }
        }
    }
    fn fail_of(&self, k: (u8, u64, u64)) -> Option<u32> { self.failed.iter().find(|x| x.0 == k).map(|x| x.1) }   // 塊 k の失敗の番号 (無ければ None)
    fn feed(&mut self, d: &[u8]) {   // JS から渡された d を待っている読みに入れる (塊は覚え、そのままの読みは一時の置き場へ)
        if let Some((kind, a, b, _, _)) = self.need.take() {
            if kind == 0 { self.clock += 1; self.chunks.insert(a, (d.to_vec(), self.clock)); self.pinned.insert(a); }
            else { self.direct.push(((a, b), d.to_vec())); }
        }
    }
    fn feed_fail(&mut self, id: u32) {   // 待っている読み取りの失敗 id を覚える
        if let Some((kind, a, b, _, _)) = self.need.take() { self.failed.push(((kind, a, b), id)); }
    }
    /// 一歩が終わった: 大きな読みと失敗を忘れ、古い塊を捨てる
    fn step_done(&mut self) {
        self.pinned.clear();
        self.direct.clear();
        self.failed.clear();
        if self.chunks.len() > self.keep {
            let mut v: Vec<(u64, u64)> = self.chunks.iter().map(|(k, (_, t))| (*t, *k)).collect();
            v.sort_unstable();
            let drop = self.chunks.len() - self.keep;
            for (_, k) in v.into_iter().take(drop) { self.chunks.remove(&k); }
        }
    }
}
/// JS の Uint8Array の subarray(begin, end) と同じ切り方 (端数は 0 の方へ切り捨て、負は後ろから、範囲に収める)
fn subarray(d: &[u8], begin: f64, end: f64) -> &[u8] {
    let n = d.len() as f64;
    let norm = |v: f64| -> usize {
        let t = if v.is_nan() { 0.0 } else { v.trunc() };
        let r = if t < 0.0 { (n + t).max(0.0) } else { t.min(n) };
        r as usize
    };
    let (s, e) = (norm(begin), norm(end));
    if e <= s { &d[0..0] } else { &d[s..e] }
}

// ---- 名前の文字 ------------------------------------------------------------------------------------------

/// UTF-16 (大きい方から) を TextDecoder('utf-16be') と同じに読む (奇数の終わりの 1 バイトは捨てる、頭の BOM は外す、対にならない代用対は U+FFFD)
fn ucs2(b: &[u8]) -> Vec<u16> {
    let n = b.len() & !1;
    let mut units: Vec<u16> = (0..n / 2).map(|i| ((b[2 * i] as u16) << 8) | b[2 * i + 1] as u16).collect();
    if units.first() == Some(&0xFEFF) { units.remove(0); }
    let mut out = Vec::with_capacity(units.len());
    let mut i = 0;
    while i < units.len() {
        let u = units[i];
        if (0xD800..0xDC00).contains(&u) {
            if i + 1 < units.len() && (0xDC00..0xE000).contains(&units[i + 1]) { out.push(u); out.push(units[i + 1]); i += 2; continue; }
            out.push(0xFFFD);
        } else if (0xDC00..0xE000).contains(&u) { out.push(0xFFFD); } else { out.push(u); }
        i += 1;
    }
    out
}
const CP1252: [u16; 32] = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F,
    0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];
/// OSTA 圧縮 Unicode (先頭の 1 バイトが 16・255 = UCS-2 の大きい方から、ほかは 1 バイトずつ。TextDecoder('latin1') は windows-1252)
fn osta_name(b: &[u8]) -> Vec<u16> {
    if b.is_empty() { return Vec::new(); }
    let s = &b[1..];
    if b[0] == 16 || b[0] == 255 { return ucs2(s); }
    s.iter().map(|&c| if (0x80..0xA0).contains(&c) { CP1252[(c - 0x80) as usize] } else { c as u16 }).collect()
}
/// 版 (;数字) と末尾の . を外す (JS の replace(/;\d*$/, '').replace(/\.$/, '') と、バイト列の stripVersionBytes は同じ決まり)
fn strip_version<T: Copy + Into<u32>>(v: &mut Vec<T>) {
    if let Some(semi) = v.iter().rposition(|&c| c.into() == 0x3B) {
        if v[semi + 1..].iter().all(|&c| (0x30..=0x39).contains(&c.into())) { v.truncate(semi); }
    }
    if v.last().map(|&c| c.into() == 0x2E).unwrap_or(false) { v.pop(); }
}
/// UTF-16 を UTF-8 に (TextEncoder。代用対はもう正しい)
fn utf8(u: &[u16]) -> Vec<u8> { String::from_utf16_lossy(u).into_bytes() }

// ---- 目次の 1 件 ------------------------------------------------------------------------------------------

#[derive(Clone)]
enum Name { Str(Vec<u16>), Raw(Vec<u8>) }   // 名前 (Str は字にしたもの、Raw は文字コードを JS で見分けるバイト列)
#[derive(Clone, Copy)]
struct Ext { off: f64, len: f64, zero: bool }   // 中身の置き場 1 つ (位置・長さ・記録していない = 0 で埋める所か)
#[derive(Clone)]
struct Item {   // 目次の 1 件 (名前・フォルダか・大きさ・日時・中身の置き場)
    name: Name, dir: bool, size: f64, mtime: f64,
    ext: u8,                    // 0 = extents の鍵なし、1 = あり、2 = 鍵はあるが undefined
    extents: Vec<Ext>,
    inline: Option<Vec<u8>>,
    bad: u8, bad_n: f64,        // 1 リンク・2 zisofs・3 未対応の種類 (bad_n)・4 大きさが壊れている・5 範囲が読めない
}
impl Item {
    fn new(name: Name, dir: bool, size: f64, mtime: f64) -> Item { Item { name, dir, size, mtime, ext: 0, extents: Vec::new(), inline: None, bad: 0, bad_n: 0.0 } }   // 項目 (名前・フォルダーか・大きさ・更新日時) を作る
}

// ---- ISO 9660 --------------------------------------------------------------------------------------------

#[derive(Clone)]
struct IsoRec { lba: f64, size: f64, flags: u8, name: (usize, usize), su: (usize, usize), date: f64, data_off: f64 }
/// ISO 9660 のディレクトリの区画 dir からレコードを読む
fn iso_records(dir: &[u8], su_skip: usize) -> Vec<IsoRec> {
    let mut out = Vec::new();
    let mut p = 0usize;
    while p < dir.len() {
        let l = dir[p] as usize;
        if l == 0 { p = (p / 2048 + 1) * 2048; continue; }   // 区画の残りは 0
        if l < 34 || p + l > dir.len() { break; }
        let nlen = dir[p + 32] as usize;
        if 33 + nlen > l { break; }
        let lba = le32(dir, p + 2);
        let ext = dir[p + 1];
        let su_at = p + 33 + nlen + if nlen % 2 == 1 { 0 } else { 1 };
        let su_s = (su_at + su_skip).min(p + l);
        out.push(IsoRec { lba: lba as f64, size: le32(dir, p + 10) as f64, flags: dir[p + 25], name: (p + 33, p + 33 + nlen), su: (su_s, p + l),
            date: iso_date(dir, p + 18), data_off: (lba as f64 + ext as f64) * SECTOR });
        p += l;
    }
    out
}

struct RrInfo { name: Option<Vec<u8>>, relocated: bool, child: Option<f64>, link: bool, zisofs: bool }
/// Rock Ridge (SUSP) の項目を読む。CE (続き) は読みに行く (16 回まで。読めなければそこまで)
fn rr_info(io: &mut Io, su: &[u8], max_ce: u32) -> R<RrInfo> {
    let mut r = RrInfo { name: None, relocated: false, child: None, link: false, zisofs: false };
    let mut name: Vec<u8> = Vec::new();
    let mut named = false;
    let mut area: Option<Vec<u8>> = Some(su.to_vec());
    let mut hops = 0;
    while let Some(a) = area.take() {
        if hops >= 16 { break; }
        hops += 1;
        let mut ce = [0u32; 3];
        let mut p = 0usize;
        while p + 4 <= a.len() {
            let sig = [a[p], a[p + 1]];
            let l = a[p + 2] as usize;
            if l < 4 || p + l > a.len() { break; }
            match &sig {
                b"NM" if l >= 5 => { if a[p + 4] & 6 == 0 { named = true; name.extend_from_slice(&a[p + 5..p + l]); } }
                b"CE" if l >= 28 => {
                    let n = le32(&a, p + 20);
                    if n > 0 && n <= max_ce { ce = [le32(&a, p + 4), le32(&a, p + 12), n]; }
                }
                b"RE" => r.relocated = true,
                b"CL" if l >= 12 => { r.child = Some(le32(&a, p + 4) as f64); }
                b"SL" => r.link = true,
                b"ZF" => r.zisofs = true,
                b"ST" => break,
                _ => {}
            }
            p += l;
        }
        // 続き (CE) は区域の中の最後の使えるもの
        if ce[2] > 0 { area = caught!(io.read(ce[0] as f64 * SECTOR + ce[1] as f64, ce[2] as f64)).ok(); }
    }
    if named { r.name = Some(name); }
    Ok(r)
}

struct IsoCtx { mode: u8, rr: bool, su_skip: usize }   // mode: 0 = rockridge、1 = joliet、2 = iso9660
struct IFrame { lba: f64, size: f64, data_off: f64, prefix: Name, depth: u32, open: Option<(Vec<u8>, Vec<IsoRec>)>, i: usize }   // ISO 9660 で今たどっているフォルダ (位置・大きさ・中身の位置・上の名前・深さ・読んだ中身と次の番号)

/// 根のレコード (34 バイト) は長さの欄に依らず読む (lba, 大きさ, 中身の位置)
fn root_of(vd: &[u8]) -> Option<(f64, f64, f64)> {
    let lba = le32(vd, 158);
    if lba == 0 { return None; }
    Some((lba as f64, le32(vd, 166) as f64, (lba as f64 + vd[157] as f64) * SECTOR))
}

// ---- UDF -------------------------------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct Ad { part: f64, lbn: f64, len: f64, ty: u32 }   // UDF の割り付け記述子 1 つ (区画・塊の番号・長さ・種類)
#[derive(Clone)]
struct Icb { file_type: f64, size: f64, mtime: f64, ads: Vec<Ad>, inline: Option<Vec<u8>> }   // UDF のファイルの記録 (種類・大きさ・日時・中身の割り付け・記録の中に直に入った中身)
#[derive(Clone)]
enum Map { Phys { start: f64, spare: Option<Vec<(u64, f64)>>, packet: f64 }, Virt { base: usize, vat: Option<Vec<u32>> }, Meta { base: usize, ext: Vec<(f64, f64, f64)> } }   // UDF の区画の引き方 (Phys そのまま・Virt 読み替えの表を通す・Meta メタデータの区画)
#[derive(Clone)]
struct Udf { bs: f64, maps: Vec<Map> }
/// 数の鍵 (JS の Map と同じく -0 と 0 は同じ)
fn nkey(v: f64) -> u64 { if v == 0.0 { 0 } else { v.to_bits() } }
impl Udf {
    fn map(&self, part: f64) -> Option<&Map> {   // 区画 part の対応表 (範囲外は None)
        if part >= 0.0 && part == part.trunc() && part < self.maps.len() as f64 { Some(&self.maps[part as usize]) } else { None }
    }
    /// 論理ブロック (パーティションの参照番号・ブロック番号) から、イメージの区画番号 (ブロック単位) へ
        fn block(&self, part: f64, lbn: f64) -> R<f64> {
        let Some(m) = self.map(part) else { return Err(fmt_err(cat(&["UDF のパーティションの参照番号 ", &jsnum(part), " がありません。"]))) };
        match m {
            Map::Phys { start, spare, packet } => {
                if let Some(sp) = spare {
                    if *packet != 0.0 && !packet.is_nan() {
                        let pk = lbn - (lbn % packet);
                        if let Some(&(_, to)) = sp.iter().find(|x| x.0 == nkey(pk)) { return Ok(to + (lbn - pk)); }
                    }
                }
                Ok(start + lbn)
            }
            Map::Virt { base, vat } => {
                let bad = || Err(fmt_err(cat(&["UDF の仮想パーティションのブロック ", &jsnum(lbn), " が VAT にありません。"])));
                let Some(v) = vat else { return bad() };
                if lbn >= v.len() as f64 { return bad(); }
                if lbn >= 0.0 && lbn == lbn.trunc() {
                    let x = v[lbn as usize];
                    if x == 0xFFFFFFFF { return bad(); }
                    return self.block(*base as f64, x as f64);
                }
                self.block(*base as f64, f64::NAN)   // JS は vat[端数] が undefined
            }
            Map::Meta { base, ext } => {
                // メタデータパーティション: メタデータファイルの中の lbn 番目のブロック
                let off = lbn * self.bs;
                for &(eo, el, en) in ext { if off >= eo && off < eo + en { return self.block(*base as f64, el + (off - eo) / self.bs); } }
                Err(fmt_err(cat(&["UDF のメタデータパーティションのブロック ", &jsnum(lbn), " がメタデータファイルの外です。"])))
            }
        }
    }
    /// そのパーティションが連続しているか (種類 1 でスペアリングの付け替えが無い)
    fn linear(&self, part: f64) -> bool { matches!(self.map(part), Some(Map::Phys { spare: None, .. })) }
    fn read_block(&self, io: &mut Io, part: f64, lbn: f64) -> R<Vec<u8>> { let b = self.block(part, lbn)?; io.read(b * self.bs, self.bs) }   // 区画 part の論理ブロック lbn を読む
}

/// UDF のフォルダの目次 (File Identifier Descriptor の並び) を読む。消したもの・親は飛ばす。(子のパーティション, 子のブロック, 名前の位置, 長さ) と、札が 257 でない所で止めたか
fn udf_fids(b: &[u8]) -> (Vec<(f64, f64, usize, usize)>, bool) {
    let mut out = Vec::new();
    let mut p = 0usize;
    while p + 38 <= b.len() {
        if tag_ok(b, p) != Some(257) { return (out, true); }
        let ch = b[p + 18];
        let lfi = b[p + 19] as usize;
        let liu = le16(b, p + 36) as usize;
        let cpart = le16(b, p + 28);
        let clbn = le32(b, p + 24);
        let ns = (p + 38 + liu).min(b.len());
        let ne = (p + 38 + liu + lfi).min(b.len());
        p += (38 + liu + lfi + 3) & !3;
        if ch & 0x0C != 0 { continue; }
        out.push((cpart as f64, clbn as f64, ns, ne.max(ns)));
    }
    (out, false)
}

/// 割り付け記述子 (short_ad 8 バイト・long_ad 16 バイト) を読む。種類 3 は続き (AED、札 258)
fn allocs(io: &mut Io, u: &Udf, area: &[u8], ad_type: u32, part: f64) -> R<Vec<Ad>> {
    let sz = match ad_type { 0 => 8, 1 => 16, _ => return Err(fmt_err(cat(&["UDF の割り付け記述子の種類 ", &jsnum(ad_type as f64), " は未対応です。"]))) };
    let mut out = Vec::new();
    let mut area = area.to_vec();
    let mut hops = 0;
    loop {
        let mut next: Option<Ad> = None;
        let mut p = 0usize;
        while p + sz <= area.len() {
            let raw = le32(&area, p);
            let l = raw & 0x3FFFFFFF;
            let ty = raw >> 30;
            if l == 0 { break; }
            let pt = if ad_type == 0 { part } else { le16(&area, p + 8) as f64 };
            let ad = Ad { part: pt, lbn: le32(&area, p + 4) as f64, len: l as f64, ty };
            if ty == 3 { next = Some(ad); break; }
            out.push(ad);
            p += sz;
        }
        let Some(nx) = next else { break };
        if hops > 1024 { break; }
        hops += 1;
        let b = u.read_block(io, nx.part, nx.lbn)?;
        if tag_ok(&b, 0) != Some(258) { break; }
        let n = (le32(&b, 20) as usize).min(b.len() - 24);
        area = b[24..24 + n].to_vec();
    }
    Ok(out)
}

/// File Entry (261)・Extended File Entry (266) を読む。間接 (259) は先へたどる
fn read_icb(io: &mut Io, u: &Udf, part: f64, lbn: f64) -> R<Icb> {
    let (mut part, mut lbn) = (part, lbn);
    for _ in 0..8 {
        let b = u.read_block(io, part, lbn)?;
        let t = tag_ok(&b, 0);
        match t {
            Some(259) if b.len() >= 46 => { part = le16(&b, 44) as f64; lbn = le32(&b, 40) as f64; continue; }
            Some(t @ (261 | 266)) if b.len() >= if t == 266 { 216 } else { 176 } => {
                let ext = t == 266;
                let file_type = b[27] as f64;
                let ad_type = le16(&b, 34) & 7;
                let lea = le32(&b, if ext { 208 } else { 168 }) as u64;
                let lad = le32(&b, if ext { 212 } else { 172 }) as u64;
                let at = (if ext { 216 } else { 176 }) as u64 + lea;
                if at + lad > b.len() as u64 { return Err(fmt_err("UDF のファイルの記述子が壊れています。".into())); }
                let size = le32(&b, 56) as f64 + le32(&b, 60) as f64 * 4294967296.0;
                let mtime = udf_time(&b, if ext { 92 } else { 84 });
                let area = &b[at as usize..(at + lad) as usize];
                if ad_type == 3 { return Ok(Icb { file_type, size, mtime, ads: Vec::new(), inline: Some(area.to_vec()) }); }
                let ads = allocs(io, u, area, ad_type, part)?;
                return Ok(Icb { file_type, size, mtime, ads, inline: None });
            }
            Some(259 | 261 | 266) => return Err(fmt_err("UDF のファイルの記述子が壊れています。".into())),
            Some(t) => return Err(fmt_err(cat(&["UDF のファイルの記述子 (札 ", &jsnum(t as f64), ") ではありません。"]))),
            None => return Err(fmt_err("UDF のファイルの記述子 (札 null) ではありません。".into())),
        }
    }
    Err(fmt_err("UDF の間接の記述子が続きすぎます。".into()))
}

/// ファイルの中身のイメージ上の範囲 (連続したブロックはまとめる)
fn file_extents(u: &Udf, ads: &[Ad], size: f64) -> R<Vec<Ext>> {
    let mut out: Vec<Ext> = Vec::new();
    let mut left = size;
    let push = |out: &mut Vec<Ext>, off: f64, len: f64, zero: bool| {
        if let Some(last) = out.last_mut() {
            if !zero && !last.zero && last.off + last.len == off { last.len += len; return; }
            if zero && last.zero { last.len += len; return; }
        }
        out.push(if zero { Ext { off: 0.0, len, zero: true } } else { Ext { off, len, zero: false } });
    };
    for a in ads {
        if left <= 0.0 { break; }
        let len = a.len.min(left);
        left -= len;
        if a.ty != 0 { push(&mut out, 0.0, len, true); continue; }   // 割り付けたが記録していない所は 0
        if u.linear(a.part) { let b = u.block(a.part, a.lbn)?; push(&mut out, b * u.bs, len, false); continue; }
        let mut k = 0.0;
        while k * u.bs < len {
            let b = u.block(a.part, a.lbn + k)?;
            push(&mut out, b * u.bs, u.bs.min(len - k * u.bs), false);
            k += 1.0;
        }
    }
    if left > 0.0 { push(&mut out, 0.0, left, true); }
    Ok(out)
}
/// ICB の中身 (フォルダの目次・VAT) を読む
fn icb_data(io: &mut Io, u: &Udf, c: &Icb, max: f64) -> R<Vec<u8>> {
    if let Some(il) = &c.inline { return Ok(subarray(il, 0.0, c.size.min(max)).to_vec()); }
    let mut out = Vec::new();
    for e in file_extents(u, &c.ads, c.size.min(max))? {
        if e.zero { out.resize(out.len() + e.len as usize, 0); } else { out.extend_from_slice(&io.read(e.off, e.len)?); }
    }
    Ok(out)
}
/// 仮想パーティションの VAT を探す (追記で書いたディスク。最後に書いたブロックの近くにある File Entry)
fn find_vat(io: &mut Io, u: &Udf, size: f64, base: usize, dir_max: f64) -> R<Vec<u32>> {
    let n = (size / u.bs).floor();
    let mut s = n - 1.0;
    while s >= (n - 300.0).max(0.0) {
        let b = io.read(s * u.bs, u.bs)?;
        let t = tag_ok(&b, 0);
        if t == Some(261) || t == Some(266) {
            let start_lbn = s - u.block(base as f64, 0.0)?;   // 物理パーティションの中の番号
            if start_lbn >= 0.0 {
                if let Ok(icb) = caught!(read_icb(io, u, base as f64, start_lbn)) {
                    let data = icb_data(io, u, &icb, dir_max)?;
                    if icb.file_type == 248.0 {   // UDF 2.00 以降: 頭の長さ (2 バイト) の後に 4 バイトずつ
                        let hl = le16z(&data, 0) as usize;
                        if hl >= 24 && hl <= data.len() {
                            let n4 = (data.len() - hl) / 4;
                            return Ok((0..n4).map(|i| le32(&data, hl + 4 * i)).collect());
                        }
                    } else if data.len() >= 36 && &data[data.len() - 36 + 1..data.len() - 36 + 23] == b"*UDF Virtual Alloc Tbl" {
                        // UDF 1.50: 4 バイトずつの後に「*UDF Virtual Alloc Tbl」(36 バイト)
                        let n4 = (data.len() - 36) >> 2;
                        return Ok((0..n4).map(|i| le32(&data, 4 * i)).collect());
                    }
                }
            }
        }
        s -= 1.0;
    }
    Err(E::Fail(Fail { class: 1, read: 0, msg: "追記で書いたディスク (UDF の仮想パーティション) の VAT が見つかりません。ディスクを閉じて (ファイナライズして) から取ったイメージで開いてください。".into() }))
}
/// ボリューム記述子の列を読む (パーティション記述子 5・論理ボリューム記述子 6・続き 3・終わり 8)。読めなくなった所までの分は残る
fn read_vds(io: &mut Io, bs: f64, len: f64, loc: f64, parts: &mut Vec<(u32, f64, f64)>, lvd: &mut Option<Vec<u8>>) -> R<()> {
    let (mut len, mut loc) = (len, loc);
    let mut hops = 0;
    while len > 0.0 && hops < 8 {
        hops += 1;
        let n = (len / bs).floor().min(4096.0);
        let area = io.read(loc * bs, n * bs)?;
        let mut next: Option<(f64, f64)> = None;
        let mut i = 0.0;
        while i < n {
            let d = subarray(&area, i * bs, (i + 1.0) * bs);
            let t = tag_ok(d, 0);
            if t == Some(5) {
                let (pn, st, ln) = (le16z(d, 22), le32z(d, 188) as f64, le32z(d, 192) as f64);
                match parts.iter_mut().find(|p| p.0 == pn) { Some(p) => { p.1 = st; p.2 = ln; } None => parts.push((pn, st, ln)) }
            } else if t == Some(6) { *lvd = Some(d.to_vec()); }
            else if t == Some(3) { next = Some((le32z(d, 20) as f64, le32z(d, 24) as f64)); break; }
            else if t == Some(8) || t.is_none() { break; }
            i += 1.0;
        }
        let Some((l2, c2)) = next else { break };
        len = l2; loc = c2;
    }
    Ok(())
}
/// UDF の準備 (アンカー → ボリューム記述子の列 → パーティションの対応 → ファイル集合記述子)。根のフォルダの (パーティション, ブロック) を返す
fn udf_setup(io: &mut Io, size: f64, dir_max: f64) -> R<(Udf, f64, f64)> {
    // アンカー (AVDP、札 2) は区画 256 か、最後の区画、最後から 256 区画前。ブロックの大きさは 2048 (光ディスク) を先に、512・4096 も見る
    let mut avdp: Option<Vec<u8>> = None;
    let mut bs = SECTOR;
    'outer: for b in [2048.0, 4096.0, 512.0] {
        let n = (size / b).floor();
        for s in [256.0, n - 1.0, n - 257.0, 512.0] {
            if s < 0.0 || (s + 1.0) * b > size { continue; }
            let d = io.read(s * b, b)?;
            if tag_ok(&d, 0) == Some(2) && le32(&d, 12) as f64 == s { avdp = Some(d); bs = b; break 'outer; }
        }
    }
    let Some(avdp) = avdp else { return Err(fmt_err("UDF の見出し (アンカー) が見つかりません。".into())) };
    let mut parts: Vec<(u32, f64, f64)> = Vec::new();
    let mut lvd: Option<Vec<u8>> = None;
    // ボリューム記述子の列 (主、だめなら予備)
    let _ = caught!(read_vds(io, bs, le32(&avdp, 16) as f64, le32(&avdp, 20) as f64, &mut parts, &mut lvd));
    if lvd.is_none() || parts.is_empty() {
        parts.clear(); lvd = None;
        read_vds(io, bs, le32(&avdp, 24) as f64, le32(&avdp, 28) as f64, &mut parts, &mut lvd)?;
    }
    let (Some(l), false) = (lvd, parts.is_empty()) else { return Err(fmt_err("UDF のボリューム記述子が読めません。".into())) };
    let part_of = |pn: u32| parts.iter().find(|p| p.0 == pn).map(|p| p.1);
    let lbs = le32z(&l, 212) as f64;
    if lbs != 0.0 && lbs != bs { return Err(fmt_err(cat(&["UDF の論理ブロックの大きさ (", &jsnum(lbs), ") が区画の大きさと違うイメージは未対応です。"]))); }
    // パーティションの対応表
    let mut u = Udf { bs, maps: Vec::new() };
    let n_maps = le32z(&l, 268) as f64;
    let mtl = le32z(&l, 264) as usize;
    let mut phys_by_num: Vec<(u32, usize)> = Vec::new();
    let set_phys = |v: &mut Vec<(u32, usize)>, pn: u32, idx: usize| match v.iter_mut().find(|x| x.0 == pn) { Some(x) => x.1 = idx, None => v.push((pn, idx)) };
    let mut pending: Vec<(usize, Vec<u8>, Vec<u8>)> = Vec::new();   // (対応表の番号, 種類の名前, 対応表)
    let mut p = 440usize;
    let mut i = 0.0;
    while i < n_maps && (p + 2) as u64 <= 440 + mtl as u64 && p + 2 <= l.len() {
        let (ty, len) = (l[p], l[p + 1] as usize);
        if len < 6 || p + len > l.len() { break; }
        if ty == 1 {
            let pn = le16(&l, p + 4);
            let Some(st) = part_of(pn) else { return Err(fmt_err(cat(&["UDF のパーティション ", &jsnum(pn as f64), " の記述子がありません。"]))) };
            set_phys(&mut phys_by_num, pn, u.maps.len());
            u.maps.push(Map::Phys { start: st, spare: None, packet: 0.0 });
        } else if ty == 2 {
            let mut id: Vec<u8> = l[(p + 5).min(l.len())..(p + 28).min(l.len())].to_vec();
            while id.last() == Some(&0) { id.pop(); }
            pending.push((u.maps.len(), id, l[p..p + len].to_vec()));
            u.maps.push(Map::Phys { start: 0.0, spare: None, packet: 0.0 });   // 後で置き換える
        } else { return Err(fmt_err(cat(&["UDF のパーティションの対応表の種類 ", &jsnum(ty as f64), " は未対応です。"]))); }
        p += len;
        i += 1.0;
    }
    // 種類 2 の対応表 (スペアリング・仮想・メタデータ)
    for (idx, kind, d) in pending {
        let pn = le16z(&d, 38);
        let base = match phys_by_num.iter().find(|x| x.0 == pn) {
            Some(x) => x.1,
            None => {
                let Some(st) = part_of(pn) else { return Err(fmt_err(cat(&["UDF のパーティション ", &jsnum(pn as f64), " の記述子がありません。"]))) };
                u.maps.push(Map::Phys { start: st, spare: None, packet: 0.0 });
                set_phys(&mut phys_by_num, pn, u.maps.len() - 1);
                u.maps.len() - 1
            }
        };
        if kind == b"*UDF Sparable Partition" {
            let st = part_of(pn).unwrap_or(f64::NAN);
            let (packet, nt, tsize) = (le16z(&d, 40) as f64, at0(&d, 42), le32z(&d, 44) as f64);
            let mut spare: Vec<(u64, f64)> = Vec::new();
            let mut t = 0;
            while t < nt && t < 4 {
                let loc = le32z(&d, 48 + t as usize * 4) as f64;
                if let Ok(tb) = caught!(io.read(loc * bs, bs.max((tsize / bs).ceil() * bs))) {
                    // 【修正 0.9753】識別子 (EntityID の 17 バイト目から) は「*UDF Sparing Table」(18 文字、UDF 2.60 の 2.2.12)。0.4843〜0.9752 は頭の * が無い
                    // 17 文字と比べていて合うことが無く、書き換えた CD-RW・DVD-RW で付け替えたブロックを元の (古い) 場所から読んでいた
                    let id = subarray(&tb, 17.0, 35.0);
                    if tag_ok(&tb, 0) == Some(0) && id == b"*UDF Sparing Table" {
                        let n = le16(&tb, 48) as usize;
                        let mut k = 0;
                        while k < n && 56 + k * 8 + 8 <= tb.len() {
                            let (orig, to) = (le32(&tb, 56 + k * 8), le32(&tb, 60 + k * 8));
                            if orig < 0xFFFFFFF0 { match spare.iter_mut().find(|x| x.0 == nkey(orig as f64)) { Some(x) => x.1 = to as f64, None => spare.push((nkey(orig as f64), to as f64)) } }
                            k += 1;
                        }
                        break;
                    }
                }
                t += 1;
            }
            u.maps[idx] = Map::Phys { start: st, spare: if spare.is_empty() { None } else { Some(spare) }, packet };
        } else if kind == b"*UDF Virtual Partition" {
            let vat = find_vat(io, &u, size, base, dir_max)?;
            u.maps[idx] = Map::Virt { base, vat: Some(vat) };
        } else if kind == b"*UDF Metadata Partition" {
            let try_file = |io: &mut Io, u: &Udf, lbn: f64| -> R<Vec<(f64, f64, f64)>> {
                let icb = read_icb(io, u, base as f64, lbn)?;
                let mut off = 0.0;
                let mut ext = Vec::new();
                for a in &icb.ads { if a.ty == 0 { ext.push((off, a.lbn, a.len)); } off += a.len; }
                if ext.is_empty() { return Err(fmt_err("UDF のメタデータファイルが空です。".into())); }
                Ok(ext)
            };
            let ext = match caught!(try_file(io, &u, le32z(&d, 40) as f64)) { Ok(e) => e, Err(_) => try_file(io, &u, le32z(&d, 44) as f64)? };   // だめなら写し (mirror)
            u.maps[idx] = Map::Meta { base, ext };
        } else {
            let k: String = kind.iter().map(|&c| c as char).collect();
            return Err(fmt_err(cat(&["UDF のパーティションの種類「", &k, "」は未対応です。"])));
        }
    }
    // ファイル集合記述子 (FSD) → 根のフォルダ
    let fsd = u.read_block(io, le16z(&l, 256) as f64, le32z(&l, 252) as f64)?;
    if tag_ok(&fsd, 0) != Some(256) { return Err(fmt_err("UDF のファイル集合記述子が読めません。".into())); }
    let (rp, rl) = (le16(&fsd, 408) as f64, le32(&fsd, 404) as f64);
    Ok((u, rp, rl))
}
struct UFrame { part: f64, lbn: f64, prefix: Vec<u16>, depth: u32, open: Option<Vec<(f64, f64, Vec<u16>)>>, i: usize }   // UDF で今たどっているフォルダ (区画・塊の番号・上の名前・深さ・読んだ中身と次の番号)

// ---- 全体 -------------------------------------------------------------------------------------------------

#[derive(PartialEq)]
enum Phase { Head, Udf, UdfWalk, IsoSetup, IsoWalk, Done }   // 目次を読む段階
struct Walker {   // 目次を少しずつ読む作業の状態
    io: Io, size: f64, limit: f64, dir_max: f64, susp_max: u32,
    phase: Phase,
    pvd: Option<Vec<u8>>, joliet: Option<Vec<u8>>, nsr: bool,
    udf_err: Option<Fail>,
    kind: u8,   // 0 = udf、1 = joliet、2 = rockridge、3 = iso9660
    items: Vec<Item>, omitted: f64, broken: f64,
    warns: Vec<String>,
    udf: Option<Udf>, uframes: Vec<UFrame>, useen: HashSet<u64>,
    iso: Option<IsoCtx>, iframes: Vec<IFrame>, iseen: HashSet<u64>,
}
static mut WALKER: Option<Box<Walker>> = None;

fn ascii5(b: &[u8], o: usize) -> &[u8] { &b[o.min(b.len())..(o + 5).min(b.len())] }   // 位置 o から 5 バイト (範囲を超えない分)

impl Walker {
    /// 区画 16 からの見出し (ISO 9660 のボリューム記述子と、UDF のボリューム認識列)
        fn head(&mut self) -> R<()> {
        if self.size < 17.0 * SECTOR { return Err(fmt_err("CD・DVD・BD のイメージとして短すぎます。".into())); }
        let head = self.io.read(16.0 * SECTOR, (32.0 * SECTOR).min(self.size - 16.0 * SECTOR))?;
        let (mut pvd, mut joliet, mut nsr) = (None, None, false);
        let mut i = 0;
        while (i + 1) * 2048 <= head.len() {
            let d = &head[i * 2048..(i + 1) * 2048];
            let id = ascii5(d, 1);
            if id == b"CD001" {
                if d[0] == 1 && pvd.is_none() { pvd = Some(d.to_vec()); }
                // Joliet: 補助ボリューム記述子 (種類 2) のエスケープ列が %/@・%/C・%/E (UCS-2 のレベル 1〜3)
                else if d[0] == 2 && d[88] == 0x25 && d[89] == 0x2F && (d[90] == 0x40 || d[90] == 0x43 || d[90] == 0x45) && joliet.is_none() { joliet = Some(d.to_vec()); }
            } else if id == b"NSR02" || id == b"NSR03" { nsr = true; }
            else if id != b"BEA01" && id != b"TEA01" && id != b"BOOT2" && id != b"CDW02" { if pvd.is_some() || nsr { break; } }
            i += 1;
        }
        if pvd.is_none() && !nsr { return Err(fmt_err("CD・DVD・BD のイメージ (ISO 9660・UDF) ではありません。".into())); }
        self.pvd = pvd; self.joliet = joliet; self.nsr = nsr;
        self.phase = if nsr { Phase::Udf } else { Phase::IsoSetup };
        Ok(())
    }
        fn udf_open(&mut self) -> R<()> {   // UDF を開いて作業の準備をする
        match caught!(udf_setup(&mut self.io, self.size, self.dir_max)) {
            Ok((u, rp, rl)) => {
                self.udf = Some(u);
                self.kind = 0;
                self.uframes.push(UFrame { part: rp, lbn: rl, prefix: Vec::new(), depth: 0, open: None, i: 0 });
                self.phase = Phase::UdfWalk;
            }
            Err(e) => {
                if self.pvd.is_none() { return Err(E::Fail(e)); }
                self.udf_err = Some(e);
                self.phase = Phase::IsoSetup;
            }
        }
        Ok(())
    }
    /// UDF のフォルダの一歩: 開く (File Entry と目次を読む) か、目次の 1 件
        fn udf_step(&mut self) -> R<()> {
        let u = self.udf.as_ref().unwrap();
        let Some(f) = self.uframes.last() else { self.phase = Phase::Done; return Ok(()); };
        let Some(entries) = &f.open else {
            let key = nkey(f.part * 4294967296.0 + f.lbn);   // パーティションは 16 ビット、ブロックは 32 ビットの整数
            if self.useen.contains(&key) || f.depth > MAX_DEPTH { self.broken += 1.0; self.uframes.pop(); return Ok(()); }
            let r = caught!((|| -> R<Vec<u8>> { let icb = read_icb(&mut self.io, u, f.part, f.lbn)?; icb_data(&mut self.io, u, &icb, icb.size.min(self.dir_max)) })());
            self.useen.insert(key);
            match r {
                Err(e) => {
                    let p = if f.prefix.is_empty() { "(根)".to_string() } else { String::from_utf16_lossy(&f.prefix) };
                    self.warns.push(cat(&["UDF のフォルダが読めません: ", &p, " ", &e.msg]));
                    self.broken += 1.0;
                    self.uframes.pop();
                }
                Ok(data) => {
                    let (fids, stopped) = udf_fids(&data);
                    if stopped { self.broken += 1.0; }   // 札が違う所で止めた (止めた所より前の分は読む)
                    let mut list = Vec::with_capacity(fids.len());
                    for (cp, cl, ns, ne) in fids {
                        let mut name = osta_name(&data[ns..ne]);
                        if name.is_empty() { continue; }
                        for c in name.iter_mut() { if *c == 0x2F { *c = 0x5F; } }
                        list.push((cp, cl, name));
                    }
                    self.uframes.last_mut().unwrap().open = Some(list);
                }
            }
            return Ok(());
        };
        if f.i >= entries.len() { self.uframes.pop(); return Ok(()); }
        let (cpart, clbn, name) = &entries[f.i];
        let (cpart, clbn) = (*cpart, *clbn);
        let mut path = f.prefix.clone();
        if !path.is_empty() { path.push(0x2F); }
        path.extend_from_slice(name);
        let depth = f.depth;
        if self.items.len() as f64 >= self.limit { self.omitted += 1.0; self.uframes.last_mut().unwrap().i += 1; return Ok(()); }
        let c = match caught!(read_icb(&mut self.io, u, cpart, clbn)) {
            Ok(c) => c,
            Err(e) => {
                self.warns.push(cat(&["UDF のファイルの記述子が読めません: ", &String::from_utf16_lossy(&path), " ", &e.msg]));
                self.broken += 1.0;
                self.uframes.last_mut().unwrap().i += 1;
                return Ok(());
            }
        };
        if c.file_type == 4.0 {
            self.items.push(Item::new(Name::Str(path.clone()), true, 0.0, c.mtime));
            self.uframes.last_mut().unwrap().i += 1;
            self.uframes.push(UFrame { part: cpart, lbn: clbn, prefix: path, depth: depth + 1, open: None, i: 0 });
            return Ok(());
        }
        let mut item = Item::new(Name::Str(path.clone()), false, c.size, c.mtime);
        if c.file_type == 12.0 { item.bad = 1; }
        else if c.file_type != 5.0 && c.file_type != 0.0 { item.bad = 3; item.bad_n = c.file_type; }
        else if let Some(il) = &c.inline { item.inline = Some(subarray(il, 0.0, c.size).to_vec()); }
        else {
            match file_extents(u, &c.ads, c.size) {
                Ok(ex) => {
                    // 記録されていない (0 で埋める) 所がイメージより大きいものは壊れている (File Entry の大きさが壊れたもの)
                    let zero: f64 = ex.iter().fold(0.0, |a, x| a + if x.zero { x.len } else { 0.0 });
                    if zero > self.size { item.bad = 4; item.ext = 2; } else { item.ext = 1; item.extents = ex; }
                }
                Err(E::Fail(e)) => { item.bad = 5; self.warns.push(cat(&["UDF のファイルの範囲が読めません: ", &String::from_utf16_lossy(&path), " ", &e.msg])); }
                Err(E::Need) => return Err(E::Need),
            }
        }
        self.items.push(item);
        self.uframes.last_mut().unwrap().i += 1;
        Ok(())
    }
    /// ISO 9660 の準備: 根と Rock Ridge の有無、名前の読み方
        fn iso_open(&mut self) -> R<()> {
        let pvd = self.pvd.as_ref().unwrap();
        let Some(root) = root_of(pvd) else { return Err(fmt_err("ISO 9660 の根のフォルダが読めません。".into())) };
        let root_dir = self.io.read(root.2, root.1.min(SECTOR))?;
        let recs = iso_records(&root_dir, 0);
        // Rock Ridge があるか: 基本の根の「.」のシステム使用域が SP で始まる
        let (rr, su_skip) = match recs.first() {
            Some(dot) => {
                let su = &root_dir[dot.su.0..dot.su.1];
                if su.len() >= 7 && su[0] == 0x53 && su[1] == 0x50 && su[4] == 0xBE && su[5] == 0xEF { (true, su[6] as usize) } else { (false, 0) }
            }
            None => (false, 0),
        };
        // 名前の読み方の順: Rock Ridge (大文字小文字・長い名前・UTF-8 か地域の文字コード) → Joliet (UCS-2) → 基本 (8.3)
        let mode = if rr { 0 } else if self.joliet.is_some() { 1 } else { 2 };
        let start = if mode == 1 { root_of(self.joliet.as_ref().unwrap()) } else { Some(root) };
        let Some(start) = start else { return Err(fmt_err("ISO 9660 の根のフォルダが読めません。".into())) };
        self.kind = [2, 1, 3][mode as usize];
        self.iso = Some(IsoCtx { mode, rr, su_skip });
        self.iframes.push(IFrame { lba: start.0, size: start.1, data_off: start.2, prefix: Name::Str(Vec::new()), depth: 0, open: None, i: 0 });
        self.phase = Phase::IsoWalk;
        Ok(())
    }
    /// ISO 9660 のフォルダの一歩: 開く (記録を読む) か、記録の 1 件 (複数の範囲に分けたファイルは続きのレコードも)
        fn iso_step(&mut self) -> R<()> {
        let ctx = self.iso.as_ref().unwrap();
        let Some(f) = self.iframes.last() else { self.phase = Phase::Done; return Ok(()); };
        let Some((dir, recs)) = &f.open else {
            // 同じ位置を 2 度読まない・深すぎる所は壊れとして数える
            let key = nkey(f.lba);
            if self.iseen.contains(&key) || f.depth > MAX_DEPTH { self.broken += 1.0; self.iframes.pop(); return Ok(()); }
            let r = caught!(self.io.read(f.data_off, f.size.min(self.dir_max)));
            self.iseen.insert(key);
            match r {
                Err(_) => { self.broken += 1.0; self.iframes.pop(); }
                Ok(dir) => { let recs = iso_records(&dir, if ctx.rr { ctx.su_skip } else { 0 }); self.iframes.last_mut().unwrap().open = Some((dir, recs)); }
            }
            return Ok(());
        };
        let mut i = f.i;
        if i >= recs.len() { self.iframes.pop(); return Ok(()); }
        let rec = &recs[i];
        let rname = &dir[rec.name.0..rec.name.1];
        if (rname.len() == 1 && rname[0] <= 1) || rec.flags & 4 != 0 { self.iframes.last_mut().unwrap().i += 1; return Ok(()); }   // 「.」「..」・関連付けファイル
        let mut raw: Option<Vec<u8>> = None;
        let mut name: Option<Vec<u16>> = None;
        let mut info: Option<RrInfo> = None;
        if ctx.mode == 0 {
            let inf = rr_info(&mut self.io, &dir[rec.su.0..rec.su.1], self.susp_max)?;
            if inf.relocated { self.iframes.last_mut().unwrap().i += 1; return Ok(()); }   // 深い階層から移されたフォルダ (CL の所で出す)
            raw = inf.name.clone();
            info = Some(inf);
        }
        if raw.is_none() {
            if ctx.mode == 1 { let mut s = ucs2(rname); strip_version(&mut s); name = Some(s); }
            else { let mut b = rname.to_vec(); strip_version(&mut b); raw = Some(b); }
        }
        let child = info.as_ref().and_then(|x| x.child);
        let is_dir = rec.flags & 2 != 0 || child.is_some();
        // パス (Unicode のものは文字列で、そうでないものはバイト列で、/ でつなぐ)
        let path = match (&f.prefix, &name) {
            (Name::Str(p), Some(n)) => { let mut v = p.clone(); if !v.is_empty() { v.push(0x2F); } v.extend_from_slice(n); Name::Str(v) }
            _ => {
                let pre = match &f.prefix { Name::Str(p) => utf8(p), Name::Raw(p) => p.clone() };
                let me = match &raw { Some(r) => r.clone(), None => utf8(name.as_deref().unwrap_or(&[])) };
                let mut v = pre;
                if !v.is_empty() { v.push(0x2F); }
                v.extend_from_slice(&me);
                Name::Raw(v)
            }
        };
        if self.items.len() as f64 >= self.limit {
            self.omitted += 1.0;
            // 複数の範囲に分けたファイルの続きのレコードは、別のファイルに数えない
            while !is_dir && recs[i].flags & 0x80 != 0 && i + 1 < recs.len() { i += 1; }
            self.iframes.last_mut().unwrap().i = i + 1;
            return Ok(());
        }
        if is_dir {
            let depth = f.depth;
            let mut sub: Option<IFrame> = None;
            let mut broke = false;
            if let Some(cl) = child {
                // CL: 移されたフォルダの場所。大きさはその「.」のレコードから
                match caught!(self.io.read(cl * SECTOR, SECTOR)) {
                    Ok(b) => { if let Some(first) = iso_records(&b, ctx.su_skip).first() { sub = Some(IFrame { lba: cl, size: first.size, data_off: cl * SECTOR, prefix: path.clone(), depth: depth + 1, open: None, i: 0 }); } }
                    Err(_) => broke = true,
                }
            } else { sub = Some(IFrame { lba: rec.lba, size: rec.size, data_off: rec.data_off, prefix: path.clone(), depth: depth + 1, open: None, i: 0 }); }
            self.items.push(Item::new(path, true, 0.0, rec.date));
            if broke { self.broken += 1.0; }
            self.iframes.last_mut().unwrap().i = i + 1;
            if let Some(s) = sub { self.iframes.push(s); }
            return Ok(());
        }
        // 複数の範囲に分けたファイル (フラグ 0x80 のレコードが続く。4 GB を超えるファイル)
        let mut extents = vec![Ext { off: rec.data_off, len: rec.size, zero: false }];
        let mut size = rec.size;
        let (mut j, mut fl) = (i, rec.flags);
        while fl & 0x80 != 0 && j + 1 < recs.len() { j += 1; let nx = &recs[j]; extents.push(Ext { off: nx.data_off, len: nx.size, zero: false }); size += nx.size; fl = nx.flags; }
        i = j;
        let mut item = Item::new(path, false, size, rec.date);
        let inf = info.as_ref();
        if inf.map(|x| x.link).unwrap_or(false) { item.bad = 1; }
        else if inf.map(|x| x.zisofs).unwrap_or(false) { item.bad = 2; }
        else { item.ext = 1; item.extents = extents.into_iter().filter(|e| e.len > 0.0).collect(); }
        self.items.push(item);
        self.iframes.last_mut().unwrap().i = i + 1;
        Ok(())
    }
    fn step(&mut self) -> R<()> {   // 作業を 1 段進める (phase に応じて)
        match self.phase {
            Phase::Head => self.head(),
            Phase::Udf => self.udf_open(),
            Phase::UdfWalk => self.udf_step(),
            Phase::IsoSetup => self.iso_open(),
            Phase::IsoWalk => self.iso_step(),
            Phase::Done => Ok(()),
        }
    }
}

/// 目次を読み始める (部品は discList ごとに起こしたもの)。limit は件数の上限、dir_max はフォルダの目次・VAT を読む大きさの上限、susp_max は CE の大きさの上限
#[no_mangle]
pub unsafe extern "C" fn disc_open(size: f64, chunk: f64, keep: u32, limit: f64, dir_max: f64, susp_max: u32) {
    WALKER = Some(Box::new(Walker {
        io: Io::new(size, chunk, keep as usize), size, limit, dir_max, susp_max, phase: Phase::Head,
        pvd: None, joliet: None, nsr: false, udf_err: None, kind: 0, items: Vec::new(), omitted: 0.0, broken: 0.0, warns: Vec::new(),
        udf: None, uframes: Vec::new(), useen: HashSet::new(), iso: None, iframes: Vec::new(), iseen: HashSet::new(),
    }));
}

/// 読めるところまで読む。返す値: 0 = 読み終えた (disc_items で受け取る)、1 = f64 の置き場の [位置, 長さ] を読んで disc_feed (読めなければ disc_feed_fail) で渡す、
/// 2 = 読めない (f64 の置き場に [0 = FormatError・1 = UserError, JS の読みの失敗の番号 (0 は無し)]、RESULT に知らせの文)
#[no_mangle]
pub unsafe extern "C" fn disc_step() -> u32 {
    let w = (*std::ptr::addr_of_mut!(WALKER)).as_mut().unwrap();
    let out = &mut *std::ptr::addr_of_mut!(OUT_F64);
    out.clear();
    while w.phase != Phase::Done {
        match w.step() {
            Ok(()) => w.io.step_done(),
            Err(E::Need) => { let n = w.io.need.unwrap(); out.extend_from_slice(&[n.3, n.4]); return 1; }
            Err(E::Fail(f)) => { out.extend_from_slice(&[f.class as f64, f.read as f64]); set_result(f.msg.into_bytes()); return 2; }
        }
    }
    if let Some(e) = w.udf_err.take() { w.warns.push(cat(&["UDF として読めなかったので ISO 9660 として読みました: ", &e.msg])); }
    0
}
/// 読んだもの (disc_step が 1 で求めた所) を渡す
#[no_mangle]
pub unsafe extern "C" fn disc_feed(data: *const u8, len: usize) { (*std::ptr::addr_of_mut!(WALKER)).as_mut().unwrap().io.feed(bytes(data, len)); }
/// 求めた所が読めなかった (id は JS が覚えた失敗の番号、1 から)
#[no_mangle]
pub unsafe extern "C" fn disc_feed_fail(id: u32) { (*std::ptr::addr_of_mut!(WALKER)).as_mut().unwrap().io.feed_fail(id); }

/// 目次を渡す。f64 の置き場: [種類 (0 udf・1 joliet・2 rockridge・3 iso9660), 省いた数, 壊れた数, 件数, 知らせの数] の後に 1 件ずつ
/// [名前の種類 (0 バイト列・1 UTF-16), 名前の位置, 長さ, フォルダか, 大きさ, 日時 (NaN は無し), 壊れの印, その数, 埋め込みの位置 (-1 は無し), 長さ,
///  extents の鍵 (0 無し・1 あり・2 undefined), 範囲の数, 範囲ごとに (位置, 長さ, 0 で埋めるか)]。知らせは長さ (バイト) を並べる。
/// 名前・埋め込み・知らせの文 (UTF-8) は RESULT に続けて置く
#[no_mangle]
pub unsafe extern "C" fn disc_items() {
    let w = (*std::ptr::addr_of_mut!(WALKER)).take().unwrap();
    let mut f: Vec<f64> = vec![w.kind as f64, w.omitted, w.broken, w.items.len() as f64, w.warns.len() as f64];
    let mut b: Vec<u8> = Vec::new();
    for it in &w.items {
        let (nk, nb): (f64, Vec<u8>) = match &it.name { Name::Raw(r) => (0.0, r.clone()), Name::Str(s) => (1.0, s.iter().flat_map(|c| c.to_le_bytes()).collect()) };
        f.extend_from_slice(&[nk, b.len() as f64, nb.len() as f64, it.dir as u8 as f64, it.size, it.mtime, it.bad as f64, it.bad_n]);
        b.extend_from_slice(&nb);
        match &it.inline { Some(d) => { f.extend_from_slice(&[b.len() as f64, d.len() as f64]); b.extend_from_slice(d); } None => f.extend_from_slice(&[-1.0, 0.0]) }
        f.extend_from_slice(&[it.ext as f64, it.extents.len() as f64]);
        for e in &it.extents { f.extend_from_slice(&[e.off, e.len, e.zero as u8 as f64]); }
    }
    for s in &w.warns { f.push(s.len() as f64); b.extend_from_slice(s.as_bytes()); }
    OUT_F64 = f;
    set_result(b);
}

/// 見出しから、ISO 9660 か UDF のイメージかを見る (先頭 64 KB 以降の区画 16〜)
#[no_mangle]
pub unsafe extern "C" fn disc_is_head(data: *const u8, len: usize) -> u32 {
    let h = bytes(data, len);
    let mut s = 16usize;
    while s < 32 && (s + 1) * 2048 <= h.len() {
        let id = ascii5(h, s * 2048 + 1);
        if id == b"CD001" || id == b"BEA01" || id == b"NSR02" || id == b"NSR03" { return 1; }
        s += 1;
    }
    0
}
