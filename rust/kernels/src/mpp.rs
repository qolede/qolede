// 【追加 0.9825】MS Project の計画 (.mpp、Project 2010 以降の MPP14) の作業・リソース・割り当て・先行の関係を読む。
// 0.9824 までは mppwriter 0.4.3 (MIT、Kevin McAleer) の readProject と、足りない値を読む extras.ts (TypeScript) だった。
// 読み方は mppwriter の reader.js・blocks.js と同じ (フィールドの位置はファイル自身の Props の表で引き、印は FixedMeta のビット)。
// 画面に出さない値 (メモ・WBS・制約・優先度・ベースライン・メール) は読まない。
//
// 入力: JS が OLE の器から取り出した流れ (21 本、順は NAMES) を 1 つにつないだもの。頭に 21 × (位置 u32、長さ u32。無い流れは長さ 0xFFFFFFFF)。
// 出力 (OUT_F64): [表題の位置, 長さ, 始まり (ミリ秒。無ければ NaN), 作業の数, リソースの数, 割り当ての数, 関係の数]、続けて
//   作業 15 個ずつ (UID, 名前の位置, 長さ, 開始, 終了, 期間 (日), アウトラインの深さ, 親の UID, 単位 (0 分・1 時間・2 日・3 週・4 か月),
//   推定, 達成率, 手動, ID, マイルストーン, サマリー)、リソース 6 個ずつ (UID, 名前の位置, 長さ, 頭文字の位置, 長さ, 最大の単位)、
//   割り当て 3 個ずつ (作業の UID, リソースの UID, 単位)、関係 4 個ずつ (先行の UID, 後続の UID, 種類 (0 FF・1 FS・2 SF・3 SS), 間隔 (日))。
// 文字は RESULT に UTF-16 (リトルエンディアン) で並べ、位置・長さは 16 ビットの数で数える。
// 読めないとき (mppwriter が例外を投げる所) は知らせを RESULT に UTF-8 で置き、-1 を返す。
use std::collections::HashMap;
use crate::{bytes, set_result};
use crate::tiff::js_round;

const MAGIC: u32 = 0xFADF_ADBA;
const EPOCH_MS: f64 = 441_676_800_000.0;   // 1983-12-31 (UTC)
const DAY_MS: f64 = 86_400_000.0;
const TENTHS_PER_DAY: f64 = 4800.0;
const PCT_SCALE: f64 = 10000.0;
const PROPS_TASK_FIELD_MAP: u32 = 131092;
const PROPS_RESOURCE_FIELD_MAP: u32 = 131093;
const PROPS_RELATION_FIELD_MAP: u32 = 131094;
const PROPS_ASSIGNMENT_FIELD_MAP: u32 = 131095;
const PROPS_PROJECT_START_DATE: u32 = 37748738;
const PROPS_TITLE: u32 = 37748744;

// 流れの番号 (JS の NAMES と同じ順)
const S_PROPS: usize = 0;
const S_TASK: usize = 1;   // FixedMeta・FixedData・Fixed2Meta・Fixed2Data・VarMeta・Var2Data の 6 本
const S_RSC: usize = 7;
const S_ASSN: usize = 13;
const S_CONS: usize = 19;   // FixedMeta・FixedData
const N_STREAMS: usize = 21;

type R<T> = Result<T, String>;   // 読みの結果 (だめなら誤り String)

fn u16_at(b: &[u8], o: usize) -> u16 { u16::from_le_bytes([b[o], b[o + 1]]) }   // 位置 o の 16 ビット (リトルエンディアン)
fn u32_at(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビット (リトルエンディアン)
fn need(b: &[u8], o: usize, n: usize) -> R<()> {   // 位置 o から n バイト読めるか確かめる (足りなければエラー)
    if o.checked_add(n).map_or(true, |e| e > b.len()) { Err("Offset is outside the bounds of the DataView".into()) } else { Ok(()) }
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

/// フィールドの表: 固定の記録の中の位置 (最初のもの) と、印のビットの番号 (最初のもの)
struct FieldMap { fixed: HashMap<u16, (usize, u32)>, bit: HashMap<u16, usize> }
fn parse_field_map(d: Option<&&[u8]>) -> FieldMap {   // 項目の表 (固定の位置と旗の位置) を読む
    let mut fm = FieldMap { fixed: HashMap::new(), bit: HashMap::new() };
    let Some(d) = d else { return fm };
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
        }
        fm.bit.entry(field).or_insert(idx);
        i += 28;
        idx += 1;
    }
    fm
}

/// FixedMeta の項目 (位置と長さ)。項目の大きさは頭の数から (割り切れなければ既定)
fn parse_fixed_meta(d: &[u8], default_size: i64) -> R<Vec<(usize, usize)>> {
    need(d, 8, 4)?;
    let count = u32_at(d, 8) as i64;
    let rest = d.len() as i64 - 16;
    let mut size = default_size;
    if count != 0 && rest % count == 0 { size = rest / count; }
    if u32_at(d, 0) != MAGIC { return Err(format!("bad FixedMeta magic 0x{:x}", u32_at(d, 0))); }
    let n: i64 = if size == 0 { 0 } else { (rest as f64 / size as f64).floor() as i64 };
    let mut items = Vec::new();
    for i in 0..n.max(0) {
        if size > 0 { items.push(((16 + i * size) as usize, size as usize)); } else { items.push((d.len(), 0)); }
    }
    Ok(items)
}
/// FixedData を項目の位置 (各項目の 4 バイト目) で区切る
fn split_fixed(meta: &[u8], items: &[(usize, usize)], data: &[u8]) -> R<Vec<(usize, usize)>> {
    let off = |it: &(usize, usize)| -> R<u64> { if it.1 < 8 { Err("Offset is outside the bounds of the DataView".into()) } else { Ok(u32_at(meta, it.0 + 4) as u64) } };
    let mut out = Vec::with_capacity(items.len());
    for i in 0..items.len() {
        let a = off(&items[i])?;
        let b = if i + 1 < items.len() { off(&items[i + 1])? } else { data.len() as u64 };
        let s = sub(data, a, b);
        let start = s.as_ptr() as usize - data.as_ptr() as usize;
        out.push((start, s.len()));
    }
    Ok(out)
}

struct Klass<'a> {   // 仕事・資源などの記録の組 1 つ (欄の置き場の表と、固定長・可変長の中身)
    fm: FieldMap,
    meta: &'a [u8], metas: Vec<(usize, usize)>, data: &'a [u8], recs: Vec<(usize, usize)>,
    meta2: &'a [u8], metas2: Vec<(usize, usize)>, data2: &'a [u8], recs2: Vec<(usize, usize)>,
    table: HashMap<(u32, u16), u32>, vdata: &'a [u8],
}
impl<'a> Klass<'a> {
    fn new(st: &[Option<&'a [u8]>], base: usize, props: &HashMap<u32, &[u8]>, key: u32, meta_size: i64, meta2_size: i64) -> R<Klass<'a>> {   // クラスの定義を読んで項目の表と記録を用意する
        let mut k = Klass { fm: parse_field_map(props.get(&key)), meta: &[], metas: vec![], data: &[], recs: vec![], meta2: &[], metas2: vec![], data2: &[], recs2: vec![], table: HashMap::new(), vdata: &[] };
        let (Some(meta), Some(data)) = (st[base], st[base + 1]) else { return Ok(k) };
        k.metas = parse_fixed_meta(meta, meta_size)?;
        k.recs = split_fixed(meta, &k.metas, data)?;
        k.meta = meta; k.data = data;
        if let (Some(m2), Some(d2)) = (st[base + 2], st[base + 3]) {
            k.metas2 = parse_fixed_meta(m2, meta2_size)?;
            k.recs2 = split_fixed(m2, &k.metas2, d2)?;
            k.meta2 = m2; k.data2 = d2;
        }
        if let (Some(vm), Some(vd)) = (st[base + 4], st[base + 5]) {
            need(vm, 8, 4)?;
            let count = u32_at(vm, 8) as usize;
            let mut pos = 24usize;
            for _ in 0..count {
                if vm.len() < pos + 12 { break; }
                k.table.insert((u32_at(vm, pos), u16_at(vm, pos + 8)), u32_at(vm, pos + 4));
                pos += 12;
            }
            k.vdata = vd;
        }
        Ok(k)
    }
    fn rec(&self, i: usize) -> &[u8] { let (s, l) = self.recs[i]; &self.data[s..s + l] }   // i 番目の記録のバイト列
    fn src(&self, i: usize, block: u32) -> &[u8] {   // 記録 i の元のバイト列 (block 0 か 1 か)
        if block == 0 { self.recs.get(i).map_or(&[], |&(s, l)| &self.data[s..s + l]) } else { self.recs2.get(i).map_or(&[], |&(s, l)| &self.data2[s..s + l]) }
    }
    fn at(&self, i: usize, field: u16, size: usize) -> Option<(&[u8], usize)> {   // 記録 i の項目 field の位置 (範囲に収まらなければ None)
        let &(off, block) = self.fm.fixed.get(&field)?;
        let s = self.src(i, block);
        if off + size > s.len() { None } else { Some((s, off)) }
    }
    fn u32(&self, i: usize, f: u16) -> Option<u32> { self.at(i, f, 4).map(|(s, o)| u32_at(s, o)) }   // 項目 f の 32 ビット整数
    fn i32(&self, i: usize, f: u16) -> Option<i32> { self.at(i, f, 4).map(|(s, o)| u32_at(s, o) as i32) }   // 項目 f の符号つき 32 ビット整数
    fn u16(&self, i: usize, f: u16) -> Option<u16> { self.at(i, f, 2).map(|(s, o)| u16_at(s, o)) }   // 項目 f の 16 ビット整数
    fn f64(&self, i: usize, f: u16) -> Option<f64> { self.at(i, f, 8).map(|(s, o)| f64::from_le_bytes(s[o..o + 8].try_into().unwrap())) }   // 項目 f の 64 ビット浮動小数
    fn timestamp(&self, i: usize, f: u16) -> Option<f64> { self.at(i, f, 4).and_then(|(s, o)| timestamp(s, o)) }   // 項目 f の日時
    fn flag(&self, i: usize, f: u16) -> bool {   // 項目 f の旗が立っているか
        let Some(&idx) = self.fm.bit.get(&f) else { return false };
        if i >= self.metas.len() { return false; }
        let (ms, ml) = self.metas[i];
        let meta = &self.meta[ms..ms + ml];
        let meta2: &[u8] = self.metas2.get(i).map_or(&[], |&(s, l)| &self.meta2[s..s + l]);
        let nbits0 = (ml as i64 - 8) * 8;
        let first = (idx as i64) < nbits0;
        let (buf, j) = if first { (meta, idx as i64) } else { (meta2, idx as i64 - nbits0) };
        let byte = 8 + (j / 8) as usize;
        byte < buf.len() && (buf[byte] >> (j % 8)) & 1 == 1
    }
    /// 可変の値 (無ければ None。位置が外なら mppwriter と同じく読めない)
    fn var(&self, uid: u32, f: u16) -> R<Option<&[u8]>> {
        let Some(&off) = self.table.get(&(uid, f)) else { return Ok(None) };
        let off = off as usize;
        need(self.vdata, off, 4)?;
        let size = u32_at(self.vdata, off) as u64;
        Ok(Some(sub(self.vdata, off as u64 + 4, off as u64 + 4 + size)))
    }
    fn text(&self, uid: u32, f: u16) -> R<Vec<u16>> { Ok(self.var(uid, f)?.map(unicode).unwrap_or_default()) }   // 番号 uid の項目 f の文字 (無ければ空)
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

fn read(input: &[u8], out: &mut Vec<f64>, strs: &mut Vec<u16>) -> R<()> {   // 入力の各ストリームを読んで out と strs に出す
    need(input, 0, N_STREAMS * 8)?;
    let mut st: Vec<Option<&[u8]>> = Vec::with_capacity(N_STREAMS);
    for i in 0..N_STREAMS {
        let (o, l) = (u32_at(input, i * 8) as usize, u32_at(input, i * 8 + 4));
        if l == 0xFFFF_FFFF { st.push(None); continue; }
        need(input, o, l as usize)?;
        st.push(Some(&input[o..o + l as usize]));
    }
    let Some(props) = st[S_PROPS] else { return Err("no    114/Props stream — not an MPP14 project file".into()) };
    let props = parse_props(props)?;
    let tk = Klass::new(&st, S_TASK, &props, PROPS_TASK_FIELD_MAP, 47, 92)?;
    let rk = Klass::new(&st, S_RSC, &props, PROPS_RESOURCE_FIELD_MAP, 37, 53)?;
    let ak = Klass::new(&st, S_ASSN, &props, PROPS_ASSIGNMENT_FIELD_MAP, 34, 53)?;
    let mut put = |s: &[u16], out: &mut Vec<f64>| { out.push(strs.len() as f64); out.push(s.len() as f64); strs.extend_from_slice(s); };

    // 作業。ID・マイルストーン・サマリーは同じ UID の最後の記録のもの (0.9824 までの extras.ts の Map と同じ)
    let mut extras: HashMap<u32, (f64, bool, bool)> = HashMap::new();
    for i in 0..tk.recs.len() {
        if tk.rec(i).len() <= 100 { continue; }
        let Some(uid) = tk.u32(i, 86).filter(|&u| u != 0) else { continue };
        extras.insert(uid, (tk.u32(i, 23).unwrap_or(0) as f64, tk.flag(i, 24), tk.flag(i, 92)));
    }
    let mut tasks: Vec<f64> = Vec::new();
    let mut n_tasks = 0usize;
    let mut min_start = f64::INFINITY;
    for i in 0..tk.recs.len() {
        if tk.rec(i).len() <= 100 { continue; }
        let Some(uid) = tk.u32(i, 86).filter(|&u| u != 0) else { continue };   // UID 0 はプロジェクトのサマリーの行
        let (Some(start), Some(finish)) = (tk.timestamp(i, 35), tk.timestamp(i, 36)) else { continue };
        let tenths = tk.i32(i, 29).unwrap_or(0);
        let units = tk.u16(i, 181).unwrap_or(0);
        let name = tk.text(uid, 14)?;
        tasks.push(uid as f64);
        put(&name, &mut tasks);
        tasks.push(start);
        tasks.push(finish);
        tasks.push(round4(tenths as f64 / TENTHS_PER_DAY));
        tasks.push(match tk.u16(i, 249) { Some(v) if v != 0 => v as f64, _ => 1.0 });
        tasks.push(tk.u32(i, 160).unwrap_or(0) as f64);
        tasks.push(match units & !0x20 { 3 => 0.0, 5 => 1.0, 9 => 3.0, 11 => 4.0, _ => 2.0 });
        tasks.push(if units & 0x20 != 0 { 1.0 } else { 0.0 });
        tasks.push(tk.u16(i, 32).unwrap_or(0) as f64);
        tasks.push(if tk.flag(i, 1408) { 1.0 } else { 0.0 });
        let ex = extras[&uid];
        tasks.extend_from_slice(&[ex.0, ex.1 as u8 as f64, ex.2 as u8 as f64]);
        if start < min_start { min_start = start; }
        n_tasks += 1;
    }

    // リソース (UID 0 と名前の無いものは出さない)
    let mut rsc: Vec<f64> = Vec::new();
    let mut n_rsc = 0usize;
    for i in 0..rk.recs.len() {
        if rk.rec(i).len() <= 100 { continue; }
        let Some(uid) = rk.u32(i, 27).filter(|&u| u != 0) else { continue };
        let name = rk.text(uid, 1)?;
        if name.is_empty() { continue; }
        let max = rk.f64(i, 4);
        let ini = rk.text(uid, 2)?;
        rsc.push(uid as f64);
        put(&name, &mut rsc);
        put(&ini, &mut rsc);
        rsc.push(round4(max.unwrap_or(PCT_SCALE) / PCT_SCALE));
        n_rsc += 1;
    }

    // 割り当て
    let mut asn: Vec<f64> = Vec::new();
    for i in 0..ak.recs.len() {
        let task = ak.u32(i, 1).unwrap_or(0);
        let Some(r) = ak.i32(i, 2) else { continue };
        if task == 0 || r <= 0 { continue; }
        asn.extend_from_slice(&[task as f64, r as f64, round4(ak.f64(i, 7).unwrap_or(PCT_SCALE) / PCT_SCALE)]);
    }

    // 先行の関係 (TBkndCons)。間隔は 2010 の形式なら 16 バイト目、Microsoft 365 なら 14 バイト目
    let mut rel: Vec<f64> = Vec::new();
    let rfm = parse_field_map(props.get(&PROPS_RELATION_FIELD_MAP));
    let is2010 = rfm.fixed.get(&9).map_or(false, |f| f.0 == 0);
    if let (Some(meta), Some(data)) = (st[S_CONS], st[S_CONS + 1]) {
        let items = parse_fixed_meta(meta, 10)?;
        for (s, l) in split_fixed(meta, &items, data)? {
            if l < 20 { continue; }
            let r = &data[s..s + l];
            let (pred, succ) = (u32_at(r, 4), u32_at(r, 8));
            if pred == 0 || succ == 0 { continue; }
            let ty = match u16_at(r, 12) { t @ 0..=3 => t as f64, _ => 1.0 };
            let lag = u32_at(r, if is2010 { 16 } else { 14 }) as i32;
            rel.extend_from_slice(&[pred as f64, succ as f64, ty, round4(lag as f64 / TENTHS_PER_DAY)]);
        }
    }

    // 表題 (無ければ「Project」) と始まり (Props に無ければ作業の最も早い開始)
    let mut title = props.get(&PROPS_TITLE).map(|t| unicode(t)).unwrap_or_default();
    if title.is_empty() { title = "Project".encode_utf16().collect(); }
    let start = match props.get(&PROPS_PROJECT_START_DATE) {
        Some(raw) => { need(raw, 0, 4)?; timestamp(raw, 0) }
        None => None,
    }.unwrap_or(if n_tasks > 0 { min_start } else { f64::NAN });
    put(&title, out);
    out.extend_from_slice(&[start, n_tasks as f64, n_rsc as f64, (asn.len() / 3) as f64, (rel.len() / 4) as f64]);
    out.extend_from_slice(&tasks);
    out.extend_from_slice(&rsc);
    out.extend_from_slice(&asn);
    out.extend_from_slice(&rel);
    Ok(())
}

/// 計画を読む。戻り値 0 = 読めた (OUT_F64 と RESULT の文字)、-1 = 読めない (知らせは RESULT)
#[no_mangle]
pub unsafe extern "C" fn mpp_read(ptr: *const u8, len: usize) -> i32 {
    let mut out = Vec::new();
    let mut strs = Vec::new();
    match read(bytes(ptr, len), &mut out, &mut strs) {
        Ok(()) => {
            *std::ptr::addr_of_mut!(crate::OUT_F64) = out;
            set_result(strs.iter().flat_map(|c| c.to_le_bytes()).collect());
            0
        }
        Err(e) => { set_result(e.into_bytes()); -1 }
    }
}
