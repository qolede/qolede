// 【追加 0.9825】MS Project の計画 (.mpp) の作業・リソース・割り当て・先行の関係を読む。
// 0.9824 までは mppwriter 0.4.3 (MIT、Kevin McAleer) の readProject と、足りない値を読む extras.ts (TypeScript) だった。
// 【変更 0.12321】Project 2000〜2003 (MPP9)・2007 (MPP12) も読む。消した作業・割り当て・関係を除き、行の番号を振り直し、手動の作業の日時・
// 期間、1 日や 1 か月の長さの設定、経過の期間、合言葉の印を見る。版ごとの違いは MPXJ (LGPL-2.1-or-later、Jon Iles) の MPP9Reader・MPP12Reader・
// MPP14Reader・FieldMap などを参考にして書いた。MPXJ の試験データ 577 個で、読んだ値を MPXJ と突き合わせてある。形式の説明は docs/formats/ms-project.md。
// 【変更】メモ・WBS・優先度・制約・期限・作業のカレンダー・基準の開始と終了・カレンダーも読む (中身の解き方は mpp/extra.ts)。
//
// 入力: JS が OLE の器から取り出した流れ (28 本、順は NAMES、根の Props、TBkndTask と TBkndRsc の Props) を 1 つにつないだもの。頭に 28 × (位置 u32、長さ u32。無い流れは長さ 0xFFFFFFFF)。
// 出力 (OUT_F64): [表題の位置, 長さ, 始まり (ミリ秒。無ければ NaN), 作業の数, リソースの数, 割り当ての数, 関係の数]、続けて
//   作業 15 個ずつ (UID, 名前の位置, 長さ, 開始 (無ければ NaN), 終了, 期間 (日), アウトラインの深さ, 親の UID, 単位 (0 分・1 時間・2 日・3 週・4 か月、5〜9 は同じ順の経過の時間),
//   推定, 達成率, 手動, ID, マイルストーン, サマリー)、リソース 6 個ずつ (UID, 名前の位置, 長さ, 頭文字の位置, 長さ, 最大の単位)、
//   割り当て 3 個ずつ (作業の UID, リソースの UID, 単位)、関係 4 個ずつ (先行の UID, 後続の UID, 種類 (0 FF・1 FS・2 SF・3 SS), 間隔 (日))。
// 続けて、作業ごとに [WBS (位置, 長さ), メモ, 優先度, 制約の種類, 制約の日時, 期限, カレンダーの UID, 基準の開始, 基準の終了] (無い値は NaN。メモは 1 バイトを 1 字にした並び)、
//   リソースごとのメモ、割り当てごとのメモ、2013 以降の順かの印、既定のカレンダー名、中身の無い基本のカレンダーの中身、カレンダーの数、
//   カレンダーごとに [UID, 元の UID, リソースの UID, 名前, 中身]。続けて、作業ごとの非アクティブの印、列の別名 (作業、リソースの順に [数][番号, 名前]…)、ユーザー設定の列の値 (作業ごと、リソースごと)。
// 文字は RESULT に UTF-16 (リトルエンディアン) で並べ、位置・長さは 16 ビットの数で数える。
// 読めないときは知らせを RESULT に UTF-8 で置き、-1 を返す。
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use crate::{bytes, set_result};
use crate::image::tiff_unpack::js_round;

const MAGIC: u32 = 0xFADF_ADBA;
const EPOCH_MS: f64 = 441_676_800_000.0;   // 1983-12-31 (UTC)
const DAY_MS: f64 = 86_400_000.0;
const TENTHS_PER_DAY: f64 = 4800.0;
const PCT_SCALE: f64 = 10000.0;
const PROPS_TASK_FIELD_MAP: u32 = 131092;
const PROPS_DEFAULT_CALENDAR_NAME: u32 = 37748750;
const PROPS_BASE_CALENDAR: u32 = 37753736;
const PROPS_RESOURCE_FIELD_MAP: u32 = 131093;
const PROPS_RELATION_FIELD_MAP: u32 = 131094;
const PROPS_ASSIGNMENT_FIELD_MAP: u32 = 131095;
const PROPS_PROJECT_START_DATE: u32 = 37748738;
const PROPS_TITLE: u32 = 37748744;
const PROPS_MINUTES_PER_DAY: u32 = 37748765;
const PROPS_MINUTES_PER_WEEK: u32 = 37748766;
const PROPS_DAYS_PER_MONTH: u32 = 37753743;
// 根の Props14・Props12・Props9 の合言葉の項目
const PROPS_PASSWORD_FLAG: u32 = 893386752;
const PROPS_PASSWORD_HASH: u32 = 893386756;
const PROPS_ENCRYPTION_CODE: u32 = 893386759;
const PASSWORD: &str = "password";   // 読むのに合言葉が要る印 (-2 を返す)

// 作業の項目の番号
const F_UID: u16 = 86;
const F_ID: u16 = 23;
const F_NAME: u16 = 14;
const F_DURATION: u16 = 29;
const F_UNITS: u16 = 181;
const F_LEVEL: u16 = 249;
const F_PARENT: u16 = 160;
const F_PCT: u16 = 32;
const F_START: u16 = 35;
const F_FINISH: u16 = 36;
const F_LATE_START: u16 = 39;
const F_LATE_FINISH: u16 = 40;
const F_CONSTRAINT: u16 = 17;
const F_CREATED: u16 = 93;
const F_MILESTONE: u16 = 24;
const F_SUMMARY: u16 = 92;
const F_TASK_START: u16 = 1283;
const F_TASK_FINISH: u16 = 1284;
const F_OWN_DURATION: u16 = 1288;
const F_OWN_UNITS: u16 = 1289;
const F_NOTES: u16 = 15;
const F_WBS: u16 = 16;
const F_CONSTRAINT_DATE: u16 = 18;
const F_PRIORITY: u16 = 25;
const F_CALENDAR: u16 = 401;
const F_DEADLINE: u16 = 437;
const F_BASE_START: u16 = 43;
const F_BASE_FINISH: u16 = 44;
const F_BASE_START2: u16 = 1299;
const F_BASE_FINISH2: u16 = 1300;
const R_NOTES: u16 = 20;
const A_NOTES: u16 = 71;
const PROPS_CURRENCY_SYMBOL: u32 = 37748752;
const PROPS_CURRENCY_DIGITS: u32 = 37748754;
// 実績・作業時間・費用の項目: 作業時間・実績の作業時間・基準の作業時間・費用・実績の費用・基準の費用の順
const T_AMOUNTS: [u16; 6] = [0, 2, 1, 5, 7, 6];
const R_AMOUNTS: [u16; 6] = [13, 14, 15, 12, 11, 17];
const A_AMOUNTS: [u16; 6] = [8, 10, 16, 26, 28, 32];
const F_FIXED_COST: u16 = 8;
const F_PCT_WORK: u16 = 33;
const F_ACT_START: u16 = 41;
const F_ACT_FINISH: u16 = 42;
const F_BASE_DUR: u16 = 27;
const F_BASE_DUR2: u16 = 1301;
// リソースと割り当ての項目の番号
const R_UID: u16 = 27;
const R_NAME: u16 = 1;
const R_INITIALS: u16 = 2;
const R_MAX: u16 = 4;
const A_UID: u16 = 0;
const A_TASK: u16 = 1;
const A_RSC: u16 = 2;
const A_UNITS: u16 = 7;

// 流れの番号 (JS の NAMES と同じ順)
const S_PROPS: usize = 0;
const S_TASK: usize = 1;   // FixedMeta・FixedData・Fixed2Meta・Fixed2Data・VarMeta・Var2Data の 6 本
const S_RSC: usize = 7;
const S_ASSN: usize = 13;
const S_CONS: usize = 19;   // FixedMeta・FixedData
const S_CAL: usize = 21;   // TBkndCal の FixedMeta・FixedData・VarMeta・Var2Data
const S_ROOT: usize = 25;   // 根の Props14・Props12・Props9
const S_ALIAS_T: usize = 26;   // TBkndTask/Props (2007 以降の列の別名)
const S_ALIAS_R: usize = 27;   // TBkndRsc/Props
const S_OUTL: usize = 28;   // TBkndOutlCode の FixedMeta・FixedData・VarMeta・Var2Data (アウトラインコードの値の名前)
const S_TABLE: usize = 32;   // 版の番号が 2 で始まるフォルダーの CTable の FixedData・VarMeta・Var2Data (表の列)
const N_STREAMS: usize = 35;

type R<T> = Result<T, String>;   // 読みの結果 (だめなら誤り String)

fn u16_at(b: &[u8], o: usize) -> u16 { u16::from_le_bytes([b[o], b[o + 1]]) }   // 位置 o の 16 ビット (リトルエンディアン)
fn u32_at(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビット (リトルエンディアン)
fn need(b: &[u8], o: usize, n: usize) -> R<()> {   // 位置 o から n バイト読めるか確かめる (足りなければエラー)
    if o.checked_add(n).is_none_or(|e| e > b.len()) { Err("Offset is outside the bounds of the DataView".into()) } else { Ok(()) }
}
/// JS の subarray(begin, end) (0 以上の位置。長さで抑え、終わりが前なら空)
fn sub(b: &[u8], begin: u64, end: u64) -> &[u8] {
    let l = b.len() as u64;
    let s = begin.min(l) as usize;
    let e = end.min(l) as usize;
    if e <= s { &b[s..s] } else { &b[s..e] }
}
fn round4(n: f64) -> f64 { js_round(n * 10000.0) / 10000.0 }   // 小数第 4 位で四捨五入する

/// Props: 鍵 → 中身 (同じ鍵は後のもの)
fn parse_props(d: &[u8]) -> R<HashMap<u32, &[u8]>> {
    need(d, 12, 2)?;
    let count = u16_at(d, 12) as usize;
    let mut out = HashMap::new();
    let mut pos: u64 = 16;
    for _ in 0..count {
        if (d.len() as u64) < pos + 12 { break; }
        let p = pos as usize;
        let size = u32_at(d, p) as u64;
        let key = u32_at(d, p + 4);
        pos += 12;
        out.insert(key, sub(d, pos, pos + size));
        pos += size + (size & 1);
    }
    Ok(out)
}

/// フィールドの表: 固定の記録の中の位置 (最初のもの)、可変の値の鍵、印のビットの番号 (最初のもの)、固定の記録の大きさ (塊 0)
struct FieldMap { fixed: HashMap<u16, (usize, u32)>, var: HashMap<u16, u16>, bit: HashMap<u16, usize>, size: usize }
/// 表が無い古いファイル (2000〜2007) の決まった位置。(項目, 塊 0 の位置) と (項目, 可変の値の鍵)
type Defaults = (&'static [(u16, usize)], &'static [(u16, u16)]);
const TASK_DEF: &[(u16, usize)] = &[(F_UID, 0), (F_ID, 4), (F_LATE_START, 12), (F_PARENT, 36), (F_LEVEL, 40), (F_DURATION, 60), (F_UNITS, 64),
    (F_CONSTRAINT, 80), (F_BASE_START, 104), (F_BASE_FINISH, 108), (F_CONSTRAINT_DATE, 112), (F_PRIORITY, 120), (F_CALENDAR, 160), (F_DEADLINE, 164), (F_BASE_DUR, 74), (5, 200), (F_ACT_START, 96), (F_ACT_FINISH, 100), (F_PCT_WORK, 124), (0, 168), (1, 176), (2, 184), (F_FIXED_COST, 208), (7, 216), (6, 232), (F_START, 88), (F_FINISH, 92), (F_PCT, 122), (F_CREATED, 130), (F_LATE_FINISH, 152)];
const RSC_DEF: &[(u16, usize)] = &[(R_UID, 0), (R_MAX, 44)];
const ASN_DEF: &[(u16, usize)] = &[(A_UID, 0), (A_TASK, 4), (A_RSC, 8), (A_UNITS, 54)];
fn parse_field_map(d: Option<&&[u8]>, ver: u32, def: Defaults) -> FieldMap {   // 項目の表 (固定の位置と旗の位置) を読む
    let mut fm = FieldMap { fixed: HashMap::new(), var: HashMap::new(), bit: HashMap::new(), size: 0 };
    let Some(d) = d else {
        if ver < 14 {
            fm.fixed.extend(def.0.iter().map(|&(f, o)| (f, (o, 0))));
            if ver == 9 { fm.var.extend(def.1.iter().copied()); }
        }
        return fm;
    };
    let (mut last, mut block) = (0u16, 0u32);
    let mut i = 0usize;
    let mut idx = 0usize;
    while i + 28 <= d.len() {
        let offset = u16_at(d, i + 4);
        let field = u16_at(d, i + 12);   // typeValue & 0xffff
        let category = u16_at(d, i + 20);
        let meta = category == 0x0b || category == 0x64;
        let in_fixed = !meta && offset != 65535;
        if in_fixed {
            if offset < last { block += 1; }
            last = offset;
            fm.fixed.entry(field).or_insert((offset as usize, block));
            if block == 0 { fm.size = fm.size.max(offset as usize + u16_at(d, i + 22) as usize); }
        } else if !meta && ver == 9 && d[i + 6] != 0 {   // 2000〜2003 は、可変の値の鍵が項目の番号と別にある
            fm.var.entry(field).or_insert(d[i + 6] as u16);
        }
        fm.bit.entry(field).or_insert(idx);
        i += 28;
        idx += 1;
    }
    fm
}

/// FixedMeta の項目 (size バイトずつ)
fn parse_fixed_meta(d: &[u8], size: usize) -> R<Vec<&[u8]>> {
    need(d, 0, 16)?;
    if u32_at(d, 0) != MAGIC { return Err(format!("bad FixedMeta magic 0x{:x}", u32_at(d, 0))); }
    Ok(d[16..].chunks_exact(size).collect())
}
/// 項目の大きさが版で違う FixedMeta。もう 1 つの組の項目の数に合う大きさ、無ければ頭の数にいちばん近い大きさ
fn meta_size(d: &[u8], other: usize, sizes: &[usize]) -> R<usize> {
    need(d, 0, 16)?;
    let (count, rest) = (u32_at(d, 8) as i64, d.len() - 16);
    let (mut best, mut dist) = (sizes[0], i64::MIN);
    for &s in sizes {
        if !rest.is_multiple_of(s) { continue; }
        if rest / s == other { return Ok(s); }
        let t = count * s as i64 - rest as i64;
        if t <= 0 && t > dist { best = s; dist = t; }
    }
    Ok(best)
}
/// FixedData の記録 1 つ (中身と FixedData の中の位置)。中身が無い記録は空
#[derive(Clone, Copy, Default)]
struct Rec<'a> { d: &'a [u8], off: usize }
/// FixedData を項目の位置 (各項目の 4 バイト目) で区切る。max は 1 つの大きさの上限 (0 なら無し)、min は大きさ 0 のときの大きさ
fn split_fixed<'a>(metas: &[&[u8]], data: &'a [u8], max: usize, min: usize) -> Vec<Rec<'a>> {
    let off = |m: &[u8]| u32_at(m, 4) as i32 as i64;
    let len = data.len() as i64;
    metas.iter().enumerate().map(|(i, m)| {
        let a = off(m);
        if a < 0 || a > len { return Rec::default(); }
        let mut n = metas.get(i + 1).map_or(len, |x| off(x)) - a;
        if n == 0 { n = min as i64; }
        if n < 0 || n > len - a { n = len - a; }
        if max != 0 { n = n.min(max as i64); }
        if n == 0 { return Rec::default(); }
        Rec { d: &data[a as usize..(a + n) as usize], off: a as usize }
    }).collect()
}
/// FixedData を決まった大きさで区切る
fn split_blocks(data: &[u8], size: usize) -> Vec<Rec<'_>> { data.chunks_exact(size).enumerate().map(|(i, d)| Rec { d, off: i * size }).collect() }

struct Klass<'a> {   // 仕事・資源などの記録の組 1 つ (欄の置き場の表と、固定長・可変長の中身)
    fm: FieldMap,
    metas: Vec<&'a [u8]>, recs: Vec<Rec<'a>>,
    metas2: Vec<&'a [u8]>, recs2: Vec<Rec<'a>>,
    table: HashMap<(u32, u16), u32>, uids: BTreeSet<u32>, vdata: &'a [u8],
}
impl<'a> Klass<'a> {
    fn new(fm: FieldMap, vm: Option<&'a [u8]>, vd: Option<&'a [u8]>, ver: u32) -> R<Klass<'a>> {   // 可変の値の目次を読む (固定の記録は呼ぶ側が入れる)
        let mut k = Klass { fm, metas: vec![], recs: vec![], metas2: vec![], recs2: vec![], table: HashMap::new(), uids: BTreeSet::new(), vdata: &[] };
        let (Some(vm), Some(vd)) = (vm, vd) else { return Ok(k) };
        need(vm, 8, 4)?;
        let step = if ver == 9 { 8 } else { 12 };
        for e in vm.get(24..).unwrap_or(&[]).chunks_exact(step).take(u32_at(vm, 8) as usize) {
            let (uid, key, off) = if ver == 9 { (u32_at(e, 0) & 0xFF_FFFF, e[3] as u16, u32_at(e, 4)) } else { (u32_at(e, 0), u16_at(e, 8), u32_at(e, 4)) };
            k.table.insert((uid, key), off);
            k.uids.insert(uid);
        }
        k.vdata = vd;
        Ok(k)
    }
    fn at(&self, i: usize, field: u16, size: usize) -> Option<(&[u8], usize)> {   // 記録 i の項目 field の位置 (範囲に収まらなければ None)
        let &(off, block) = self.fm.fixed.get(&field)?;
        let s = (if block == 0 { &self.recs } else { &self.recs2 }).get(i)?.d;
        if off + size > s.len() { None } else { Some((s, off)) }
    }
    fn u32(&self, i: usize, f: u16) -> Option<u32> { self.at(i, f, 4).map(|(s, o)| u32_at(s, o)) }   // 項目 f の 32 ビット整数
    fn i32(&self, i: usize, f: u16) -> Option<i32> { self.at(i, f, 4).map(|(s, o)| u32_at(s, o) as i32) }   // 項目 f の符号つき 32 ビット整数
    fn u16(&self, i: usize, f: u16) -> Option<u16> { self.at(i, f, 2).map(|(s, o)| u16_at(s, o)) }   // 項目 f の 16 ビット整数
    fn f64(&self, i: usize, f: u16) -> Option<f64> { self.at(i, f, 8).map(|(s, o)| f64::from_le_bytes(s[o..o + 8].try_into().unwrap())) }   // 項目 f の 64 ビット浮動小数
    fn timestamp(&self, i: usize, f: u16) -> Option<f64> { self.at(i, f, 4).and_then(|(s, o)| timestamp(s, o)) }   // 項目 f の日時
    fn flag(&self, i: usize, f: u16) -> bool {   // 項目 f の旗が立っているか
        let (Some(&idx), Some(&m1)) = (self.fm.bit.get(&f), self.metas.get(i)) else { return false };
        let bits = (m1.len() - 8) * 8;
        let (buf, j) = if idx < bits { (m1, idx) } else { (*self.metas2.get(i).unwrap_or(&&[][..]), idx - bits) };
        buf.get(8 + j / 8).is_some_and(|b| (b >> (j % 8)) & 1 == 1)
    }
    /// 可変の値 (無ければ None。位置が外なら読めない)
    fn var(&self, uid: u32, f: u16) -> R<Option<&[u8]>> {
        let key = *self.fm.var.get(&f).unwrap_or(&f);
        let Some(&off) = self.table.get(&(uid, key)) else { return Ok(None) };
        let off = off as usize;
        need(self.vdata, off, 4)?;
        let size = u32_at(self.vdata, off) as u64;
        Ok(Some(sub(self.vdata, off as u64 + 4, off as u64 + 4 + size)))
    }
    /// 固定の記録か可変の値にある項目の中身 (n バイト。無ければ None)
    fn item(&self, i: usize, uid: u32, f: u16, n: usize) -> Option<&[u8]> {
        if let Some((s, o)) = self.at(i, f, n) { return Some(&s[o..o + n]); }
        if self.fm.fixed.contains_key(&f) { return None; }
        self.var(uid, f).ok().flatten().filter(|v| v.len() >= n).map(|v| &v[..n])
    }
    /// 数の項目 (作業時間・費用は f64)。2000〜2003 は、場所の分かる項目だけ
    fn known(&self, f: u16, ver: u32) -> bool { ver != 9 || self.fm.fixed.contains_key(&f) || self.fm.var.contains_key(&f) }
    fn amount(&self, i: usize, uid: u32, f: u16, ver: u32) -> f64 {   // 項目 f の 8 バイトの小数 (無ければ NaN)
        if !self.known(f, ver) { return f64::NAN; }
        self.item(i, uid, f, 8).map_or(f64::NAN, |b| f64::from_le_bytes(b.try_into().unwrap()))
    }
    /// 可変の値の 8 ビットの並びを、1 バイトを 1 字にした並びに (RTF。長すぎる物は切る)
    fn bytes_of(&self, uid: u32, f: u16) -> Vec<u16> { self.var(uid, f).ok().flatten().map_or_default(|v| v.iter().take(65536).map(|&b| b as u16).collect()) }
    fn text(&self, uid: u32, f: u16) -> R<Vec<u16>> { Ok(self.var(uid, f)?.map_or_default(unicode)) }   // 番号 uid の項目 f の文字 (無ければ空)
}

/// 日時 (1983-12-31 からの日と 1/10 分)。日が 0・1・65535 は無し
fn timestamp(b: &[u8], o: usize) -> Option<f64> {
    let mut time = u16_at(b, o);
    let days = u16_at(b, o + 2);
    if days <= 1 || days == 65535 { return None; }
    if time == 65535 { time = 0; }
    Some(EPOCH_MS + days as f64 * DAY_MS + time as f64 * 6000.0)
}
/// UTF-16 の文字 (0 で終わり)
fn unicode(b: &[u8]) -> Vec<u16> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < b.len() {
        let c = u16_at(b, i);
        if c == 0 { break; }
        out.push(c);
        i += 2;
    }
    out
}

/// 合言葉の印と、合言葉つきで保存したファイルの流れを戻す XOR の値。読むのに合言葉が要れば Err(PASSWORD)
fn mask_of(root: Option<&[u8]>, ver: u32) -> R<u8> {
    let Some(root) = root else { return Ok(0) };
    let p = parse_props(root)?;
    let byte = |k: u32| p.get(&k).and_then(|v| v.first()).copied().unwrap_or(0);
    let flag = byte(PROPS_PASSWORD_FLAG);
    if flag == 0 { return Ok(0); }
    let code = byte(PROPS_ENCRYPTION_CODE);
    let mask = if code == 0 { 0 } else { 0xFF - code };
    let hash = p.get(&PROPS_PASSWORD_HASH);
    let locked = flag & 1 != 0 && match ver {
        // 2000〜2003 は合言葉がファイルの中にあり、空なら Project も尋ねずに開く。2010 以降は印だけで中身が無いことがある
        9 => hash.is_some_and(|h| h.len() >= 64 && h[60] != mask),
        12 => true,
        _ => hash.is_some(),
    };
    if locked { Err(PASSWORD.into()) } else { Ok(mask) }
}

/// 作業の記録を選ぶ (UID → 記録の番号)。消した作業・途中で切れた記録を除き、同じ UID は後ろの記録を優先する (MPXJ の createTaskMap と同じ)
fn task_map(tk: &Klass, ver: u32, null_size: usize) -> BTreeMap<u32, Option<usize>> {
    let mut map: BTreeMap<u32, Option<usize>> = BTreeMap::new();
    for i in (3..tk.recs.len()).rev() {   // 先頭の 3 つは作業ではない
        let d = tk.recs[i].d;
        if d.len() < 4 || (ver != 9 && tk.recs2.get(i).is_none_or(|r| r.d.is_empty())) { continue; }
        let flags = u32_at(tk.metas[i], 0);
        if flags & 2 != 0 {   // 消した作業 (UID は 16 ビットだけ残る)
            let e = map.entry(u16_at(d, 0) as u32).or_insert(None);
            if ver < 14 { *e = None; }
        } else if d.len() == null_size {
            map.entry(u32_at(d, 0)).or_insert(Some(i));
        } else if tk.fm.size == 0 || d.len() * 100 / tk.fm.size > 75 {
            let Some(uid) = tk.u32(i, F_UID) else { continue };
            if !map.contains_key(&uid) || (tk.uids.contains(&uid) && flags & 4 == 0) { map.insert(uid, Some(i)); }
        }
    }
    map
}

struct Task { uid: u32, id: i64, rec: usize, name: Option<Vec<u16>>, start: Option<f64>, finish: Option<f64>, manual: bool }

/// 行の番号 (ID) を振り直す。ファイルの ID は消した作業の分が抜けていることがあり、Project は空の行も数えて続き番号で出す (MPXJ の postProcessTasks と同じ)
fn renumber(tasks: &mut [Task], nulls: &BTreeMap<i64, u32>) {
    let first = !tasks.iter().any(|t| t.uid == 0) as i64;
    let inc = ((nulls.len() as i64 / 1000) + 1) * 2000;
    let order: BTreeMap<i64, u32> = tasks.iter().map(|t| (t.id, t.uid)).collect();
    let mut rows: BTreeMap<i64, u32> = order.values().enumerate().map(|(i, &u)| ((i as i64 + first) * inc, u)).collect();
    let mut used: HashMap<i64, i64> = HashMap::new();
    for (n, (&id, &uid)) in nulls.iter().enumerate() {
        let base = (id - n as i64) * inc;
        let mut at = base;
        let mut off = used.get(&base).map_or(0, |o| o + 1);
        while rows.contains_key(&at) {
            off += 1;
            if off >= inc { return; }   // 並べられないときはファイルの ID のまま
            at = base - (inc - off);
        }
        used.insert(base, off);
        rows.insert(at, uid);
    }
    let ids: HashMap<u32, i64> = rows.values().enumerate().map(|(i, &u)| (u, i as i64 + first)).collect();
    for t in tasks { if let Some(&id) = ids.get(&t.uid) { t.id = id; } }
}

/// 期間 (1/10 分) を、JS の durationText が単位で割って戻せる日数にする。1 日・1 週・1 か月の長さはファイルの設定による。返り: (日数, 単位の番号)
struct Cal { day: f64, week: f64, month: f64 }
fn duration(tenths: f64, units: u16, c: &Cal) -> (f64, f64) {   // 期間 (1/10 分) を、単位の指定に合わせた数と単位の番号にする
    let per = |t: f64, k: f64| if t == 0.0 { 0.0 } else { tenths / t * k };
    match units & 0x1F {
        3 => (tenths / 4800.0, 0.0),
        5 => (tenths / 4800.0, 1.0),
        9 => (per(c.week, 5.0), 3.0),
        11 => (per(c.month, 20.0), 4.0),
        4 => (tenths / 14400.0, 5.0),
        6 => (tenths / 14400.0, 6.0),
        8 => (tenths / 14400.0, 7.0),
        10 => (tenths / 14400.0, 8.0),
        12 => (tenths / 14400.0, 9.0),
        _ => (per(c.day, 1.0), 2.0),
    }
}

// ユーザー設定の列。番号 (code) は 種類 × 100 + 何番目。種類は 0 Text・1 Number・2 Cost・3 Date・4 Start・5 Finish・6 Duration・7 Flag・8 Outline Code
const KIND_COUNT: [u16; 9] = [30, 20, 10, 10, 10, 10, 10, 20, 10];
/// 項目の番号 (task は作業、でなければリソース)。n は 1 から。Duration は単位の項目の番号も返す
fn user_field(task: bool, kind: u16, n: u16) -> (u16, u16) {
    let pick = |t: u16, r: u16| if task { t } else { r };
    let f = match kind {
        0 => match n { 1..=2 => pick(51 + (n - 1) * 3, 7 + n), 3..=5 => pick(51 + (n - 1) * 3, 27 + n), 6..=10 => pick(60 + n, 91 + n), _ => pick(306 + n, 214 + n) },
        1 => match n { 1..=5 => pick(86 + n, 111 + n), _ => pick(296 + n, 199 + n) },
        2 => match n { 1..=3 => pick(105 + n, 122 + n), _ => pick(254 + n, 162 + n) },
        3 => pick(264 + n, 172 + n),
        4 => match n { 1..=5 => pick(49 + n * 3, 101 + n), _ => pick(270 + n * 2, 214 + n) },
        5 => match n { 1..=5 => pick(50 + n * 3, 106 + n), _ => pick(271 + n * 2, 184 + n) },
        6 => match n { 1..=3 => pick(102 + n, 116 + n), _ => pick(271 + n, 179 + n) },
        7 => match n { 1..=9 => pick(71 + n, 126 + n), 10 => pick(81, 126), _ => pick(281 + n, 184 + n) },
        _ => pick(414 + n * 2, 276 + n * 2),   // アウトラインコード (値の鍵はこの番号 + 1)
    };
    let units = if kind != 6 { 0 } else if n <= 3 { pick(182 + n, 119 + n) } else { pick(333 + n, 241 + n) };
    (f, units)
}
/// 2000〜2003 の別名の並びで、何番目がどの列か (0 から数える)
fn alias_slot(task: bool, at: usize) -> Option<u16> {
    let a = at as u16;
    let r = |from: u16, len: u16| (a >= from && a < from + len).then(|| a - from + 1);
    let code = |kind: u16, n: u16| Some(kind * 100 + n);
    if task {
        if let Some(n) = r(118, 10) { return code(0, n); }
        if let Some(n) = r(194, 20) { return code(0, n + 10); }
        if let Some(n) = r(128, 20) { return code(if n % 2 == 1 { 4 } else { 5 }, n.div_ceil(2)); }
        if let Some(n) = r(149, 10) { return code(1, n); }
        if let Some(n) = r(214, 10) { return code(1, n + 10); }
        if (159..=177).contains(&a) && (a - 159).is_multiple_of(2) { return code(6, (a - 159) / 2 + 1); }
        if let Some(n) = r(184, 10) { return code(3, n); }
        if let Some(n) = r(278, 10) { return code(2, n); }
        if let Some(n) = r(237, 20) { return code(7, n); }
        if let Some(n) = r(227, 10) { return code(8, n); }
    } else {
        if let Some(n) = r(52, 30) { return code(0, n); }
        if let Some(n) = r(82, 10) { return code(4, n); }
        if let Some(n) = r(92, 10) { return code(5, n); }
        if let Some(n) = r(102, 20) { return code(1, n); }
        if let Some(n) = r(122, 10) { return code(6, n); }
        if let Some(n) = r(145, 10) { return code(3, n); }
        if let Some(n) = r(207, 10) { return code(2, n); }
        if let Some(n) = r(166, 9) { return code(7, n); }
        if a == 165 { return code(7, 10); }
        if let Some(n) = r(175, 10) { return code(7, n + 10); }
        if let Some(n) = r(155, 10) { return code(8, n); }
    }
    None
}
/// 項目の番号からユーザー設定の列の番号 (種類 × 100 + 何番目)
fn user_code(task: bool, field: u16) -> Option<u16> {
    (0..9u16).flat_map(|k| (1..=KIND_COUNT[k as usize]).map(move |n| (k, n))).find(|&(k, n)| user_field(task, k, n).0 == field).map(|(k, n)| k * 100 + n)
}
/// アウトラインコードの値の番号 → (親の番号, 名前)
struct Outline<'a> { k: Option<Klass<'a>>, parent: HashMap<u32, u32> }
impl Outline<'_> {
    /// 値の番号 v の名前。階層は親をたどって「親.子」(10 段まで)
    fn name(&self, mut v: u32) -> Vec<u16> {
        let mut parts: Vec<Vec<u16>> = Vec::new();
        let Some(k) = &self.k else { return Vec::new() };
        for _ in 0..10 {
            if v == 0 { break; }
            let Some(b) = k.var(v, 22).ok().flatten() else { break };
            parts.push(unicode(b));
            match self.parent.get(&v) { Some(&p) if p != v => v = p, _ => break }
        }
        parts.reverse();
        parts.join(&(b'.' as u16))
    }
}
/// 表の列の並び。作業 (task) かリソースの表で名前が Entry・入力の物、無ければ最初の物。返り: (列の番号, 幅, 中身の揃え, 見出し)
fn table_columns(task: bool, ver: u32, st: &[Option<&[u8]>]) -> Vec<(u16, u8, u8, Vec<u16>)> {
    let Some(fixed) = st[S_TABLE] else { return Vec::new() };
    let size = if ver == 9 { if fixed.len() % 115 == 0 { 115 } else { 110 } } else { 230 };
    let kind = if task { 0 } else { 1 };
    let tables: Vec<&[u8]> = fixed.chunks_exact(size).take(500).filter(|r| u16_at(r, 108) == kind).collect();
    let entry = tables.iter().find(|r| {
        let name = String::from_utf16_lossy(&unicode(&r[4..104])).replace('&', "");
        name == "Entry" || name == "入力"
    }).or(tables.first());
    let Some(entry) = entry else { return Vec::new() };
    let Ok(k) = Klass::new(FieldMap { fixed: HashMap::new(), var: HashMap::new(), bit: HashMap::new(), size: 0 }, st[S_TABLE + 1], st[S_TABLE + 2], ver) else { return Vec::new() };
    let types: &[u16] = if ver == 9 { &[2, 1] } else { &[8, 7, 6] };
    let Some(d) = types.iter().find_map(|&t| k.var(u32_at(entry, 0), t).ok().flatten()) else { return Vec::new() };
    if d.len() < 8 { return Vec::new(); }
    let n = (u16_at(d, 4) as usize + 1).min(200);
    let (start, step) = if ver == 14 { (12, 115) } else { (8, 12) };
    let head: u32 = if task { 0x0B40 } else { 0x0C40 };
    let mut out = Vec::new();
    for c in d.get(start..).unwrap_or(&[]).chunks_exact(step).take(n) {
        let id = u32_at(c, 0);
        if id >> 16 != head { continue; }
        let (width, align, title) = if ver == 14 {
            (c[4], c[7], unicode(&c[13..]))
        } else {
            let at = u16_at(c, 6) as usize;
            (c[4], c[10], if at == 0 { Vec::new() } else { d.get(at..).map_or_default(unicode) })
        };
        out.push((id as u16, width, align & 0x0F, title));
    }
    out
}
/// 列の別名 (code → 名前)。2007 以降は TBkndTask・TBkndRsc の Props、2000〜2003 は本体の Props の文字の並び
fn aliases(task: bool, ver: u32, props: &HashMap<u32, &[u8]>, own: Option<&[u8]>) -> Vec<(u16, Vec<u16>)> {
    let mut out: BTreeMap<u16, Vec<u16>> = BTreeMap::new();
    if ver == 9 {
        if let Some(d) = props.get(&if task { 1048577 } else { 1048578 }) {
            let units: Vec<u16> = d.as_chunks::<2>().0.iter().take(20000).map(|c| u16_at(c, 0)).collect();
            for (at, name) in units.split(|&c| c == 0).enumerate() {
                if !name.is_empty() && let Some(code) = alias_slot(task, at) { out.insert(code, name.to_vec()); }
            }
        }
    } else if let Some(Ok(p)) = own.map(parse_props)
        && let Some(d) = p.get(&71303169) && d.len() >= 12 {
        let size = (u32_at(d, 0) as usize).min(d.len());
        let head: u32 = if task { 0x0B40 } else { 0x0C40 };
        for e in d[12..].as_chunks::<8>().0.iter().take((u32_at(d, 8) as usize).min(2000)) {
            let (id, pos) = (u32_at(e, 0), u32_at(e, 4) as usize);
            if id >> 16 != head || pos.saturating_add(4) >= size { continue; }
            let name = unicode(&d[pos + 4..size]);
            let field = id as u16;
            let code = user_code(task, field);
            if let Some(code) = code && !name.is_empty() { out.insert(code, name); }
        }
    }
    out.into_iter().collect()
}
/// 記録 i (番号 uid) のユーザー設定の列の値。値のある物だけ: [数][code, 値 (文字は位置と長さ、Duration は日数と単位)]…
fn user_values(k: &Klass, i: usize, uid: u32, task: bool, ver: u32, cal: &Cal, ol: &Outline, out: &mut Vec<f64>, strs: &mut Vec<u16>) {
    let at = out.len();
    out.push(0.0);
    let mut count = 0;
    for kind in 0..9u16 {
        for n in 1..=KIND_COUNT[kind as usize] {
            let (f, uf) = user_field(task, kind, n);
            let code = (kind * 100 + n) as f64;
            if kind == 7 {
                if k.flag(i, f) { out.extend_from_slice(&[code, 1.0]); count += 1; }
                continue;
            }
            if kind == 8 {
                // 値は項目の表に無い可変の値 (MPP9 は調べていないので出さない)
                if ver == 9 { continue; }
                let Some(b) = k.var(uid, f + 1).ok().flatten().filter(|b| b.len() >= 6) else { continue };
                let s = ol.name(u32_at(b, 2));
                if s.is_empty() { continue; }
                out.extend_from_slice(&[code, strs.len() as f64, s.len() as f64]);
                strs.extend_from_slice(&s);
                count += 1;
                continue;
            }
            if !k.known(f, ver) { continue; }
            match kind {
                0 => {
                    let s = k.var(uid, f).ok().flatten().map_or_default(unicode);
                    if s.is_empty() { continue; }
                    out.extend_from_slice(&[code, strs.len() as f64, s.len() as f64]);
                    strs.extend_from_slice(&s);
                }
                1 | 2 => {
                    let v = k.amount(i, uid, f, ver);
                    if !v.is_finite() || v == 0.0 { continue; }
                    out.extend_from_slice(&[code, if kind == 2 { v / 100.0 } else { v }]);
                }
                6 => {
                    let Some(t) = k.item(i, uid, f, 4).map(|b| u32_at(b, 0) as i32).filter(|&t| t > 0) else { continue };
                    let units = k.item(i, uid, uf, 2).map_or(7, |b| u16_at(b, 0));
                    let (days, unit) = duration(t as f64, units, cal);
                    out.extend_from_slice(&[code, days, unit]);
                }
                _ => {
                    let Some(v) = k.item(i, uid, f, 4).and_then(|b| timestamp(b, 0)) else { continue };
                    out.extend_from_slice(&[code, v]);
                }
            }
            count += 1;
        }
    }
    out[at] = count as f64;
}

fn read(input: &[u8], ver: u32, out: &mut Vec<f64>, strs: &mut Vec<u16>) -> R<()> {   // 入力の各ストリームを読んで out と strs に出す
    need(input, 0, N_STREAMS * 8)?;
    let mut raw: Vec<Option<&[u8]>> = Vec::with_capacity(N_STREAMS);
    for i in 0..N_STREAMS {
        let (o, l) = (u32_at(input, i * 8) as usize, u32_at(input, i * 8 + 4));
        if l == 0xFFFF_FFFF { raw.push(None); continue; }
        need(input, o, l as usize)?;
        raw.push(Some(&input[o..o + l as usize]));
    }
    // 合言葉つきで保存したファイル (書き込みの合言葉だけなら見られる) は、一部の流れが 1 つの値との XOR になっている
    let mask = mask_of(raw[S_ROOT], ver)?;
    let coded = |i: usize| matches!(i, S_PROPS | 8 | 10 | 14 | 16 | 20) || (i == S_TASK + 1 && ver == 9);
    let plain: Vec<Option<Vec<u8>>> = raw.iter().enumerate().map(|(i, s)| s.filter(|_| mask != 0 && coded(i)).map(|s| s.iter().map(|b| b ^ mask).collect())).collect();
    let st: Vec<Option<&[u8]>> = raw.iter().zip(&plain).map(|(r, p)| p.as_deref().or(*r)).collect();

    let Some(props) = st[S_PROPS] else { return Err("no Props stream".into()) };
    let props = parse_props(props)?;
    let map = |key: u32, old: u32, def: Defaults| parse_field_map(props.get(&key).or_else(|| props.get(&old).filter(|_| ver < 14)), ver, def);
    let int = |key: u32| props.get(&key).filter(|v| v.len() >= 2).map_or(0, |v| if v.len() >= 4 { u32_at(v, 0) } else { u16_at(v, 0) as u32 }) as f64;

    let mut tk = Klass::new(map(PROPS_TASK_FIELD_MAP, 50331668, (TASK_DEF, &[(F_NAME, 11), (F_NOTES, 144), (F_WBS, 10)])), st[S_TASK + 4], st[S_TASK + 5], ver)?;
    if let (Some(m), Some(d)) = (st[S_TASK], st[S_TASK + 1]) {
        let size = tk.fm.size;
        tk.metas = parse_fixed_meta(m, 47)?;
        tk.recs = if ver == 14 { split_fixed(&tk.metas, d, size, 0) } else { split_fixed(&tk.metas, d, 768, size) };
        if let (Some(m), Some(d), true) = (st[S_TASK + 2], st[S_TASK + 3], ver != 9) {
            tk.metas2 = parse_fixed_meta(m, if ver == 12 { 86 } else { meta_size(m, tk.recs.len(), &[92, 93, 94, 95, 96])? })?;
            tk.recs2 = split_fixed(&tk.metas2, d, 0, 0);
        }
    }
    let mut rk = Klass::new(map(PROPS_RESOURCE_FIELD_MAP, 50331669, (RSC_DEF, &[(R_NAME, 1), (R_INITIALS, 3), (R_NOTES, 124)])), st[S_RSC + 4], st[S_RSC + 5], ver)?;
    if let (Some(m), Some(d)) = (st[S_RSC], st[S_RSC + 1]) {
        rk.metas = parse_fixed_meta(m, 37)?;
        rk.recs = split_fixed(&rk.metas, d, 0, 0);
        if let (Some(m), Some(d), true) = (st[S_RSC + 2], st[S_RSC + 3], ver != 9) {
            rk.metas2 = parse_fixed_meta(m, if ver == 12 { 49 } else { meta_size(m, rk.recs.len(), &[50, 51])? })?;
            rk.recs2 = split_fixed(&rk.metas2, d, 0, 0);
        }
    }
    let mut ak = Klass::new(map(PROPS_ASSIGNMENT_FIELD_MAP, 50331671, (ASN_DEF, &[(A_NOTES, 6)])), st[S_ASSN + 4], st[S_ASSN + 5], ver)?;
    if let (Some(m), Some(d)) = (st[S_ASSN], st[S_ASSN + 1]) {
        ak.metas = parse_fixed_meta(m, 34)?;
        ak.recs = match ver {
            14 => split_blocks(d, 110),
            9 if d.len() / 142 == ak.metas.len() => split_blocks(d, 142),
            _ => split_fixed(&ak.metas, d, 0, 0),
        };
        ak.recs2 = st[S_ASSN + 3].filter(|_| ver != 9).map_or_default(|d| split_blocks(d, 48));
    }
    let mut put = |s: &[u16], out: &mut Vec<f64>| { out.push(strs.len() as f64); out.push(s.len() as f64); strs.extend_from_slice(s); };

    let rfm = parse_field_map(props.get(&PROPS_RELATION_FIELD_MAP), ver, (&[], &[]));
    let old = ver < 14 || rfm.fixed.get(&9).is_some_and(|f| f.0 == 0);   // 2010 までの形式 (2013 以降と少し違う)

    // 作業
    let null_size = if ver == 9 { 8 } else { 16 };   // 空の行の記録の大きさ
    let mut tasks: Vec<Task> = Vec::new();
    let mut nulls: BTreeMap<i64, u32> = BTreeMap::new();   // 空の行 (ID → UID)
    let mut by_id: HashMap<i64, usize> = HashMap::new();
    for (uid, rec) in task_map(&tk, ver, null_size) {
        let Some(i) = rec else { continue };
        let d = tk.recs[i].d;
        if d.len() == null_size {
            nulls.entry(if ver == 9 { u16_at(d, 4) as i64 } else { u32_at(d, 4) as i32 as i64 }).or_insert(uid);
            continue;
        }
        if ver < 14 && uid != 0 && (d.len() < tk.fm.size || (ver == 9 && !tk.uids.contains(&uid))) { continue; }
        let id = tk.i32(i, F_ID).unwrap_or(0) as i64;
        if let Some(&old) = by_id.get(&id) {   // 同じ ID が 2 つなら、可変の値があるほうが本物
            if !tk.uids.contains(&uid) { continue; }
            if tasks[old].name.is_none() { tasks[old].rec = usize::MAX; }
        }
        let name = tk.var(uid, F_NAME)?.map(unicode);
        let manual = ver == 14 && tk.metas2.get(i).is_some_and(|m| m[8] & if old { 0x08 } else { 0x80 } != 0);   // 項目の表の順と印の位置が合わないので、決まった位置で読む
        // 2010 以降は「自動の日程」(35・36) と「作業の開始・終了」(1283・1284) が別にあり、手動の作業は後のほう
        let pick = |auto: u16, own: u16| match tk.timestamp(i, own) { Some(t) if manual || tk.timestamp(i, auto).is_none() => Some(t), _ => tk.timestamp(i, auto) };
        let (mut start, mut finish) = (pick(F_START, F_TASK_START), pick(F_FINISH, F_TASK_FINISH));
        let (ls, lf) = (tk.timestamp(i, F_LATE_START), tk.timestamp(i, F_LATE_FINISH));
        match tk.u16(i, F_CONSTRAINT) {
            Some(1) => { if start < ls { start = ls; } if finish < lf { finish = lf; } }   // できるだけ遅く
            Some(5 | 7) if finish.is_some() && finish < start && lf.is_some() => finish = lf,   // 〜までに開始・終了
            _ => {}
        }
        if name.is_none() && (start.is_none() || finish.is_none() || (ver != 12 && tk.timestamp(i, F_CREATED).is_none())) {   // 名前も日時も無ければ空の行
            nulls.entry(id).or_insert(uid);
            continue;
        }
        by_id.insert(id, tasks.len());
        tasks.push(Task { uid, id, rec: i, name, start, finish, manual });
    }
    tasks.retain(|t| t.rec != usize::MAX);
    renumber(&mut tasks, &nulls);

    let or = |v: f64, d: f64| if v > 0.0 { v } else { d };
    let day = int(PROPS_MINUTES_PER_DAY) * 10.0;
    let cal = Cal { day: or(day, TENTHS_PER_DAY), week: or(int(PROPS_MINUTES_PER_WEEK) * 10.0, TENTHS_PER_DAY * 5.0), month: or(day, TENTHS_PER_DAY) * or(int(PROPS_DAYS_PER_MONTH), 20.0) };
    let mut tbuf: Vec<f64> = Vec::new();
    let mut n_tasks = 0usize;
    let mut min_start = f64::INFINITY;
    let known: HashSet<u32> = tasks.iter().map(|t| t.uid).filter(|&u| u != 0).collect();
    for t in tasks.iter().filter(|t| t.uid != 0) {   // UID 0 はプロジェクトのサマリーの行
        let i = t.rec;
        // 手動の作業は、自分で入れた期間 (1288・1289) が自動の日程の期間と別にある
        let own = if t.manual { tk.i32(i, F_OWN_DURATION).zip(tk.u16(i, F_OWN_UNITS)).filter(|d| d.0 >= 0) } else { None };
        let (tenths, units) = own.unwrap_or_else(|| (tk.i32(i, F_DURATION).unwrap_or(0), tk.u16(i, F_UNITS).unwrap_or(0)));
        let (days, unit) = duration(tenths as f64, units, &cal);
        tbuf.push(t.uid as f64);
        put(t.name.as_deref().unwrap_or(&[]), &mut tbuf);
        tbuf.push(t.start.unwrap_or(f64::NAN));
        tbuf.push(t.finish.unwrap_or(f64::NAN));
        tbuf.push(days);
        tbuf.push(match tk.u16(i, F_LEVEL) { Some(v) if v != 0 => v as f64, _ => 1.0 });
        tbuf.push(tk.u32(i, F_PARENT).filter(|p| known.contains(p)).unwrap_or(0) as f64);
        tbuf.push(unit);
        let b = |v: bool| v as u8 as f64;
        let mile = if ver == 14 { tk.flag(i, F_MILESTONE) } else { tk.metas[i][8] & 0x20 != 0 };
        tbuf.extend_from_slice(&[b(units & 0x20 != 0), tk.u16(i, F_PCT).unwrap_or(0) as f64, b(t.manual), t.id as f64, b(mile), b(ver == 14 && tk.flag(i, F_SUMMARY))]);
        if let Some(s) = t.start { min_start = min_start.min(s); }
        n_tasks += 1;
    }

    // リソース (UID 0 と名前の無いものは出さない)
    let mut rmap: BTreeMap<u32, usize> = BTreeMap::new();
    for i in 0..rk.recs.len() {
        let d = rk.recs[i].d;
        let o = if ver == 14 { rk.fm.fixed.get(&R_UID).map_or(0, |f| f.0) } else { 0 };
        if d.len() < rk.fm.size.max(o + 2) { continue; }
        let uid = u16_at(d, o) as u32;
        if ver == 9 { if u32_at(rk.metas[i], 0) & 2 == 0 { rmap.insert(uid, i); } } else { rmap.entry(uid).or_insert(i); }
    }
    let mut rsc: Vec<f64> = Vec::new();
    let mut names: HashSet<u32> = HashSet::new();
    for (&uid, &i) in rmap.iter().filter(|(u, _)| **u != 0 && rk.uids.contains(u)) {
        let name = rk.text(uid, R_NAME)?;
        if name.is_empty() { continue; }
        let ini = rk.text(uid, R_INITIALS)?;
        rsc.push(uid as f64);
        put(&name, &mut rsc);
        put(&ini, &mut rsc);
        rsc.push(round4(rk.f64(i, R_MAX).unwrap_or(PCT_SCALE) / PCT_SCALE));
        names.insert(uid);
    }

    // 割り当て。消した物 (FixedMeta の頭が 0 でない) と、可変の値の無い物は出さない
    let mut asn: Vec<f64> = Vec::new();
    let mut asn_notes: Vec<Vec<u16>> = Vec::new();
    let mut sums: HashMap<u32, [f64; 6]> = HashMap::new();
    let index = |recs: &[Rec]| { let mut m = HashMap::new(); for (i, r) in recs.iter().enumerate() { m.entry(r.off).or_insert(i); } m };
    let at = index(&ak.recs);
    let mut seen: HashSet<(u32, u32)> = HashSet::new();
    // 2010 以降は、頭の数より後ろに古い記録が残ることがある
    let count = if ver == 14 { st[S_ASSN].filter(|m| m.len() >= 12).map_or(0, |m| u32_at(m, 8) as usize) } else { usize::MAX };
    for m in ak.metas.iter().take(count).filter(|m| m[0] == 0) {
        let Some(&i) = at.get(&(u32_at(m, 4) as usize)) else { continue };
        let (Some(task), Some(r)) = (ak.u32(i, A_TASK), ak.u32(i, A_RSC)) else { continue };
        if (ver != 14 && !ak.u32(i, A_UID).is_some_and(|u| ak.uids.contains(&u))) || !known.contains(&task) || !names.contains(&r) || !seen.insert((task, r)) { continue; }
        asn.extend_from_slice(&[task as f64, r as f64, round4(ak.f64(i, A_UNITS).unwrap_or(PCT_SCALE) / PCT_SCALE)]);
        let sum = sums.entry(r).or_insert([0.0; 6]);
        for (s, f) in sum.iter_mut().zip(A_AMOUNTS) {
            let v = ak.amount(i, ak.u32(i, A_UID).unwrap_or(0), f, ver);
            if v.is_finite() { *s += v; }
        }
        asn_notes.push(ak.u32(i, A_UID).map_or_default(|u| ak.bytes_of(u, A_NOTES)));
    }

    // 先行の関係 (TBkndCons)。間隔は 2010 までの形式なら 16 バイト目、2013 以降なら 14 バイト目。消した物は出さない
    let mut rel: Vec<f64> = Vec::new();
    if let (Some(meta), Some(data)) = (st[S_CONS], st[S_CONS + 1]) {
        let mut seen: HashSet<(u32, u32)> = HashSet::new();
        for m in parse_fixed_meta(meta, 10)?.iter().take(u32_at(meta, 8) as usize) {
            if u16_at(m, 0) != 0 { continue; }
            let Some(r) = data.get(u32_at(m, 4) as usize..).and_then(|r| r.get(..20)) else { continue };
            let (pred, succ) = (u32_at(r, 4), u32_at(r, 8));
            if pred == succ || !known.contains(&pred) || !known.contains(&succ) || !seen.insert((pred, succ)) { continue; }
            let ty = match u16_at(r, 12) { t @ 0..=3 => t as f64, _ => 1.0 };
            let (lag, units) = if old { (u32_at(r, 16), u16_at(r, 14)) } else { (u32_at(r, 14), u16_at(r, 18)) };
            // 間隔は日で出す (割合の間隔 [19・20] は、XML を読む所と同じく出さない)
            let days = match units & 0x1F { 19 | 20 => 0.0, 4 | 6 | 8 | 10 | 12 => lag as i32 as f64 / 14400.0, _ => lag as i32 as f64 / cal.day };
            rel.extend_from_slice(&[pred as f64, succ as f64, ty, round4(days)]);
        }
    }

    // 表題 (無ければ「Project」) と始まり (Props に無ければ作業の最も早い開始)
    let mut title = props.get(&PROPS_TITLE).map_or_default(|t| unicode(t));
    if title.is_empty() { title = "Project".encode_utf16().collect(); }
    let start = match props.get(&PROPS_PROJECT_START_DATE) {
        Some(raw) => { need(raw, 0, 4)?; timestamp(raw, 0) }
        None => None,
    }.unwrap_or(if min_start.is_finite() { min_start } else { f64::NAN });
    put(&title, out);
    out.extend_from_slice(&[start, n_tasks as f64, (rsc.len() / 6) as f64, (asn.len() / 3) as f64, (rel.len() / 4) as f64]);
    out.extend_from_slice(&tbuf);
    out.extend_from_slice(&rsc);
    out.extend_from_slice(&asn);
    out.extend_from_slice(&rel);

    // 追加の項目
    let mut put = |s: &[u16], out: &mut Vec<f64>| { out.push(strs.len() as f64); out.push(s.len() as f64); strs.extend_from_slice(s); };
    for t in tasks.iter().filter(|t| t.uid != 0) {
        let (i, uid) = (t.rec, t.uid);
        let num = |f: u16| tk.item(i, uid, f, 2).map_or(f64::NAN, |b| u16_at(b, 0) as f64);
        let date = |f: u16| tk.item(i, uid, f, 4).and_then(|b| timestamp(b, 0)).unwrap_or(f64::NAN);
        put(&tk.var(uid, F_WBS).ok().flatten().map_or_default(unicode), out);
        put(&tk.bytes_of(uid, F_NOTES), out);
        let cal = tk.item(i, uid, F_CALENDAR, 4).map_or(f64::NAN, |b| u32_at(b, 0) as i32 as f64);
        let base = |a: u16, b: u16| { let v = date(a); if v.is_nan() { date(b) } else { v } };
        out.extend_from_slice(&[num(F_PRIORITY), num(F_CONSTRAINT), date(F_CONSTRAINT_DATE), date(F_DEADLINE), cal, base(F_BASE_START, F_BASE_START2), base(F_BASE_FINISH, F_BASE_FINISH2)]);
    }
    for u in rsc.as_chunks::<6>().0 { put(&rk.bytes_of(u[0] as u32, R_NOTES), out); }
    for n in &asn_notes { put(n, out); }
    out.push(if old { 0.0 } else { 1.0 });
    put(&props.get(&PROPS_DEFAULT_CALENDAR_NAME).map_or_default(|t| unicode(t)), out);
    let wide = |b: &[u8]| -> Vec<u16> { b.iter().take(65536).map(|&x| x as u16).collect() };
    put(&props.get(&PROPS_BASE_CALENDAR).map_or_default(|b| wide(b)), out);
    let ck = Klass::new(FieldMap { fixed: HashMap::new(), var: HashMap::new(), bit: HashMap::new(), size: 0 }, st[S_CAL + 2], st[S_CAL + 3], ver).ok();
    let mut cals: Vec<(u32, i32, i32)> = Vec::new();
    let mut seen: HashMap<u32, usize> = HashMap::new();   // UID → cals の位置
    // 記録の区切りは FixedMeta の位置 (頭の 16 バイトの記録は UID が 0 以下なので下で飛ぶ)
    let crecs = match (st[S_CAL], st[S_CAL + 1]) { (Some(m), Some(d)) => parse_fixed_meta(m, 10).map_or_default(|m| split_fixed(&m, d, 0, 0)), _ => Vec::new() };
    for r in crecs.iter().flat_map(|r| r.d.as_chunks::<12>().0).take(20000) {
        let v = [u32_at(r, 0) as i32, u32_at(r, 4) as i32, u32_at(r, 8) as i32];
        let [uid, base, rsc_uid] = if old { v } else { [v[2], v[0], v[1]] };
        // 元のカレンダー UID が 0 の組には使い残しがあるので、同じ UID の 0 でない組があればそちらを採る
        // (2013 以降は本物の基本のカレンダーも 0 のことがあるので、0 の組だけの UID は、名前があるものを残す)
        if uid <= 0 { continue; }
        match seen.get(&(uid as u32)) {
            Some(&i) => if cals[i].1 == 0 && base != 0 { cals[i] = (uid as u32, base, rsc_uid); },
            None if cals.len() < 2000 => { seen.insert(uid as u32, cals.len()); cals.push((uid as u32, base, rsc_uid)); }
            None => {}
        }
    }
    let named = |uid: u32| ck.as_ref().and_then(|k| k.var(uid, 1).ok().flatten()).is_some_and(|b| !unicode(b).is_empty());
    cals.retain(|&(uid, base, _)| base != 0 || named(uid));
    out.push(cals.len() as f64);
    for (uid, base, rsc_uid) in cals {
        out.extend_from_slice(&[uid as f64, base as f64, rsc_uid as f64]);
        put(&ck.as_ref().and_then(|k| k.var(uid, 1).ok().flatten()).map_or_default(unicode), out);
        put(&ck.as_ref().and_then(|k| k.var(uid, if ver == 9 { 3 } else { 8 }).ok().flatten()).map_or_default(wide), out);
    }
    // 実績・作業時間・費用 (単位はファイルのまま: 作業時間は 1/1000 分、費用は 1/100。無ければ NaN)
    put(&props.get(&PROPS_CURRENCY_SYMBOL).map_or_default(|t| unicode(t)), out);
    out.push(props.get(&PROPS_CURRENCY_DIGITS).filter(|v| v.len() >= 2).map_or(f64::NAN, |v| u16_at(v, 0) as f64));
    for t in tasks.iter().filter(|t| t.uid != 0) {
        let (i, uid) = (t.rec, t.uid);
        let date = |f: u16| if tk.known(f, ver) { tk.item(i, uid, f, 4).and_then(|b| timestamp(b, 0)).unwrap_or(f64::NAN) } else { f64::NAN };
        let pct = if tk.known(F_PCT_WORK, ver) { tk.item(i, uid, F_PCT_WORK, 2).map_or(f64::NAN, |b| u16_at(b, 0) as f64) } else { f64::NAN };
        let dur = |f: u16| if tk.known(f, ver) { tk.item(i, uid, f, 4).map_or(f64::NAN, |b| u32_at(b, 0) as i32 as f64 / cal.day) } else { f64::NAN };
        let base = dur(F_BASE_DUR);
        out.extend_from_slice(&[date(F_ACT_START), date(F_ACT_FINISH), pct, if base > 0.0 { base } else { dur(F_BASE_DUR2) }, tk.amount(i, uid, F_FIXED_COST, ver)]);
        out.extend(T_AMOUNTS.iter().map(|&f| tk.amount(i, uid, f, ver)));
    }
    let rmap_of: HashMap<u32, usize> = rmap.iter().map(|(&u, &i)| (u, i)).collect();
    for u in rsc.as_chunks::<6>().0 {
        let uid = u[0] as u32;
        let own = rmap_of.get(&uid).copied();
        let sum = sums.get(&uid).copied().unwrap_or([0.0; 6]);
        out.extend(R_AMOUNTS.iter().zip(sum).map(|(&f, s)| { let v = own.map_or(f64::NAN, |i| rk.amount(i, uid, f, ver)); if v.is_finite() && v != 0.0 { v } else { s } }));
    }

    // 非アクティブの作業 (2010 以降)。手動の印と同じバイトの、2010 の形式は 0x04、2013 以降は 0x40 が立てば有効。
    // 全部が非アクティブになるときは読み違いとみて、全部を有効にする
    let bit: u8 = if old { 0x04 } else { 0x40 };
    let active: Vec<bool> = tasks.iter().filter(|t| t.uid != 0).map(|t| ver != 14 || tk.metas2.get(t.rec).is_none_or(|m| m[8] & bit != 0)).collect();
    let all_off = !active.iter().any(|&a| a);
    out.extend(active.iter().map(|&a| if a || all_off { 0.0 } else { 1.0 }));
    // ユーザー設定の列: 別名 (作業、リソース) と値 (作業ごと、リソースごと)
    for (task, own) in [(true, st[S_ALIAS_T]), (false, st[S_ALIAS_R])] {
        let a = aliases(task, ver, &props, own);
        out.push(a.len() as f64);
        for (code, name) in a {
            out.extend_from_slice(&[code as f64, strs.len() as f64, name.len() as f64]);
            strs.extend_from_slice(&name);
        }
    }
    let mut ol = Outline { k: Klass::new(FieldMap { fixed: HashMap::new(), var: HashMap::new(), bit: HashMap::new(), size: 0 }, st[S_OUTL + 2], st[S_OUTL + 3], ver).ok(), parent: HashMap::new() };
    if let (Some(m), Some(d)) = (st[S_OUTL], st[S_OUTL + 1])
        && let Ok(metas) = parse_fixed_meta(m, 10) {
        let at = if old { 8 } else { 10 };
        for meta in metas.iter().take(20000) {
            let Some(r) = d.get(u32_at(meta, 4) as usize..).and_then(|r| r.get(..12)) else { continue };
            ol.parent.insert(u16_at(r, 4) as u32, u16_at(r, at) as u32);
        }
    }
    for t in tasks.iter().filter(|t| t.uid != 0) { user_values(&tk, t.rec, t.uid, true, ver, &cal, &ol, out, strs); }
    for u in rsc.as_chunks::<6>().0 {
        let uid = u[0] as u32;
        match rmap_of.get(&uid) { Some(&i) => user_values(&rk, i, uid, false, ver, &cal, &ol, out, strs), None => out.push(0.0) }
    }
    // 表の列 (作業、リソース)。ユーザー設定の列は番号の符号を反転して返す
    for task in [true, false] {
        let cols = table_columns(task, ver, &st);
        out.push(cols.len() as f64);
        for (field, width, align, title) in cols {
            let code = user_code(task, field).map_or(field as f64, |c| -(c as f64));
            out.extend_from_slice(&[code, width as f64, align as f64, strs.len() as f64, title.len() as f64]);
            strs.extend_from_slice(&title);
        }
    }
    Ok(())
}

/// 計画を読む。ver は 14 (2010 以降)・12 (2007)・9 (2000〜2003)。戻り値 0 = 読めた (OUT_F64 と RESULT の文字)、-1 = 読めない (知らせは RESULT)、-2 = 合言葉が要る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mpp_read(ptr: *const u8, len: usize, ver: u32) -> i32 { unsafe {
    let mut out = Vec::new();
    let mut strs = Vec::new();
    match read(bytes(ptr, len), ver, &mut out, &mut strs) {
        Ok(()) => {
            *(&raw mut crate::OUT_F64) = out;
            set_result(strs.iter().flat_map(|c| c.to_le_bytes()).collect());
            0
        }
        Err(e) => { let rc = if e == PASSWORD { -2 } else { -1 }; set_result(e.into_bytes()); rc }
    }
}}
