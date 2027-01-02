// 【追加 0.10941】DynaCAD の図面 (.dcz) のうち、戻した本体の表から「どの記録をどこに描くか」を決める所
// (src/cad-engine/dcz/reader.ts の readLayers・readPartTable・dczMarkSubViews・assignParts・reachGroups・readImageNames。
// 0.10871 までは TypeScript。tests/unit/ref/dcz-ts.ts に凍結したものと同じ結果にする)。
// dcz_tables (cad/dcz/doc.rs) の後に呼ぶ。結果は JSON で、JS はそれで部品の表・まとまりの辿り・画像の名前を作り、記録に印を付けるだけ。
// 文字は Shift_JIS (TextDecoder('shift_jis') と同じ)、正規表現は UTF-16 の字で見る (Shift_JIS の字はみな BMP)。
// 版 7 の部分図を見る所は表の外の行を読むことがあり、JS の DataView は RangeError を投げていた。そのときは 1 を返し、JS が同じ文で投げる。
use crate::cad::dcz::doc::{body_and_tables, ROW};
use crate::cad::dxf::tables::num;
use crate::base::jsutil::{js_trim, sjis_decode, Json};
use crate::set_result;
use std::collections::{BTreeSet, HashMap, HashSet};

/// 本体を読む小道具 (cad-engine/dcz/reader.ts の dczRows)
struct Rows<'a> { d: &'a [u8], n: usize }
/// DataView の範囲の外 (RangeError)
struct OutOfRange;
impl Rows<'_> {
    /// U32 (範囲の外は投げる)
    fn uc(&self, r: u64, o: usize) -> Result<u32, OutOfRange> { if r < self.n as u64 { Ok(self.u(r as usize, o)) } else { Err(OutOfRange) } }
    /// U32 (呼ぶ側が範囲を確かめた)
    fn u(&self, r: usize, o: usize) -> u32 { let k = r * ROW + o; u32::from_le_bytes([self.d[k], self.d[k + 1], self.d[k + 2], self.d[k + 3]]) }
    /// B (範囲の外は undefined → None)
    fn b(&self, r: u64, o: usize) -> Option<u8> { if r < self.n as u64 { Some(self.d[r as usize * ROW + o]) } else { None } }
    fn f(&self, k: usize) -> f64 { f64::from_le_bytes(self.d[k..k + 8].try_into().unwrap()) }   // 位置 k の 64 ビット浮動小数 (リトルエンディアン)
    fn pt(&self, r: usize) -> Option<(f64, f64)> {   // r 行目の点 (x, y) (有限で大きすぎない数だけ、ほかは None)
        let (x, y) = (self.f(r * ROW + 16), self.f(r * ROW + 24));
        let ok = |v: f64| v.is_finite() && v.abs() < 1e12;
        if ok(x) && ok(y) { Some((x, y)) } else { None }
    }
    /// r 行目の from バイト目からの文字 (Shift_JIS、NUL まで)。続きの行は 8 バイト目から
    fn str(&self, r: usize, from: usize, rows_n: u64) -> String {
        let rows_in = rows_n.min((self.n as u64).saturating_sub(r as u64));
        let mut out: Vec<u8> = Vec::new();
        'a: for k in 0..rows_in as usize {
            let s = (r + k) * ROW + if k == 0 { from } else { 8 };
            for &c in &self.d[s..(r + k + 1) * ROW] { if c == 0 { break 'a; } out.push(c); }
        }
        sjis_decode(&out)
    }
    /// runTable (範囲の外は投げる)
    fn run_table(&self, q: u64, n: u64, tot: u32) -> Result<bool, OutOfRange> {
        let mut sum = 0u64;
        for k in 1..n {
            if self.uc(q + k, 4)? as u64 != sum || self.uc(q + k, 0)? != 0 { return Ok(false); }
            sum += self.u((q + k) as usize, 8) as u64;
        }
        Ok(sum == tot as u64)
    }
    /// layerColumn (範囲の外は投げる)
    fn layer_column(&self, q: u64, n: u64, layers: u32) -> Result<bool, OutOfRange> {
        let mut seen = HashSet::new();
        for k in 1..n {
            let ly = self.uc(q + k, 12)?;
            if self.u((q + k) as usize, 0) != 0 || ly < 1 || ly > layers || !seen.insert(ly) { return Ok(false); }
        }
        Ok(true)
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Rec { pub t: u32, pub r: usize, pub n: usize, pub part: bool, pub hidden: bool, pub sub: bool, pub via: bool }   // 描く記録 1 つ (型・始まりの行・行の数・部品の中か・隠すか など)
struct Def { base: (f64, f64), min: (f64, f64), max: (f64, f64), ents: Vec<(u32, usize, usize, bool)>, flagged: bool, row: usize, prefixed: bool }   // 部品の定義 1 つ (基準の点・範囲・中の図形・表の行)

fn digit(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // 数字か
/// `\d+(\.\d+)?` の終わり (合わなければ None)
fn number(s: &[u16], i: usize) -> Option<usize> {
    let mut j = i;
    while j < s.len() && digit(s[j]) { j += 1; }
    if j == i { return None; }
    if j + 1 < s.len() && s[j] == 0x2e && digit(s[j + 1]) { j += 2; while j < s.len() && digit(s[j]) { j += 1; } }
    Some(j)
}
/// `^[^\d:]{0,4}\d+(\.\d+)?:\d+(\.\d+)?` の終わり
fn scale(s: &[u16]) -> Option<usize> {
    let p = s.iter().take_while(|&&c| !digit(c) && c != 0x3a).count();
    if p > 4 { return None; }
    let j = number(s, p)?;
    if j >= s.len() || s[j] != 0x3a { return None; }
    number(s, j + 1)
}
/// SCALE_LABEL (/^[^\d:]{0,4}\d+(\.\d+)?:\d+(\.\d+)?$/)
fn scale_label(s: &[u16]) -> bool { scale(s) == Some(s.len()) }
/// SCALE_ANGLE_LABEL (/^[^\d:]{0,4}\d+(\.\d+)?:\d+(\.\d+)? -?\d+(\.\d+)?$/)
fn scale_angle_label(s: &[u16]) -> bool {
    let Some(mut j) = scale(s) else { return false };
    if j >= s.len() || s[j] != 0x20 { return false; }
    j += 1;
    if j < s.len() && s[j] == 0x2d { j += 1; }
    number(s, j) == Some(s.len())
}
/// /^\$\$ATRU\$\$(\d+)\$\$[^$]*\$\$[^$]*\$\$(.+)$/ の番号 (+m[1]) と名前
fn image_name(s: &str) -> Option<(f64, String)> {
    let u: Vec<u16> = s.encode_utf16().collect();
    let pre: Vec<u16> = "$$ATRU$$".encode_utf16().collect();
    if !u.starts_with(&pre) { return None; }
    let mut j = pre.len();
    let d0 = j;
    while j < u.len() && digit(u[j]) { j += 1; }
    if j == d0 { return None; }
    let no: f64 = String::from_utf16_lossy(&u[d0..j]).parse().ok()?;
    let dd = |j: usize| j + 1 < u.len() && u[j] == 0x24 && u[j + 1] == 0x24;
    if !dd(j) { return None; }
    j += 2;
    for _ in 0..2 {
        while j < u.len() && u[j] != 0x24 { j += 1; }
        if !dd(j) { return None; }
        j += 2;
    }
    let rest = &u[j..];
    if rest.is_empty() || rest.iter().any(|&c| matches!(c, 0x0a | 0x0d | 0x2028 | 0x2029)) { return None; }
    Some((no, String::from_utf16_lossy(rest)))
}
/// recs の中で r が from 以上の最初の位置
fn lower(recs: &[Rec], from: u64) -> usize { recs.partition_point(|x| (x.r as u64) < from) }

/// readPartTable: 部品の表 (縮尺の文字で終わる 7 行)
fn read_part_table(rs: &Rows, part_rows: &[u32]) -> (Vec<Def>, usize, Option<Vec<i64>>, Option<Vec<usize>>) {
    let mut defs: Vec<Def> = Vec::new();
    let (mut by_no, mut rows_all): (Vec<i64>, Vec<usize>) = (Vec::new(), Vec::new());
    let mut angled = false;
    let mut defs_end = rs.n;
    let mut found: Vec<usize> = Vec::new();
    for &r in part_rows {
        let lab: Vec<u16> = rs.str(r as usize, 8, 1).encode_utf16().collect();
        if scale_label(&lab) || scale_angle_label(&lab) { found.push(r as usize); }
    }
    // 1 件目には縮尺の文字の無い図面がある。中身の行がすき間なく続く 7 行を前へたどって、いつも数える。
    // 7 行の先頭の 2 バイト目は 0 でない図面がある (02) ので見ない
    let mut unnamed = 0;
    let mut front: Vec<usize> = Vec::new();   // 前へたどって見つけた分 (新しい順)
    while let Some(&r0) = front.last().or_else(|| found.first()) {
        if r0 < 13 || rs.u(r0 - 13, 0) & !0xff00 != 0 || (r0 - 12..r0 - 6).any(|r| rs.u(r, 0) != 0) || rs.u(r0 - 7, 4) != 0 { break; }
        let (start, count) = (rs.u(r0 - 13, 4) as u64, rs.u(r0 - 13, 8) as u64);
        if count == 0 || start + count != rs.u(r0 - 6, 4) as u64 { break; }
        front.push(r0 - 7);
        unnamed += 1;
    }
    if unnamed > 0 { found.splice(0..0, front.into_iter().rev()); }   // 【変更 0.14411】1 件ごとに先頭へ入れない (壊れた図面で 2 乗の時間)
    for (i, &r) in found.iter().enumerate() {
        let lab: Vec<u16> = rs.str(r, 8, 1).encode_utf16().collect();
        let sl = scale_label(&lab);
        let angle = !sl && scale_angle_label(&lab);
        rows_all.push(r);
        if angle { by_no.push(-1); angled = true; continue; }
        by_no.push(defs.len() as i64);
        let (mn, mx, base) = (rs.pt(r - 6), rs.pt(r - 5), rs.pt(r - 4));
        defs.push(Def { base: base.unwrap_or((0.0, 0.0)), min: mn.unwrap_or((f64::INFINITY, f64::INFINITY)), max: mx.unwrap_or((f64::NEG_INFINITY, f64::NEG_INFINITY)),
            ents: Vec::new(), flagged: false, row: r, prefixed: i >= unnamed && !lab.first().is_some_and(|&c| digit(c)) });
        defs_end = r;
    }
    (defs, defs_end, if angled { Some(by_no) } else { None }, if angled { Some(rows_all) } else { None })
}

/// 【追加 0.12891】レイヤの名前の並びの 1 組の長さ (件数を割り切り、並びが一致する一番短い長さ。末尾の 1 件が区分の表の頭のこともあるので、
/// 件数と件数 − 1 の順に見る)。どれも無ければ全部
fn group_len(names: &[&str]) -> usize {
    let n = names.len();
    for c in [n, n.saturating_sub(1)] {
        for p in 1..c {
            if c % p == 0 && (0..c).all(|i| names[i] == names[i % p]) { return p; }
        }
    }
    n
}

/// dczMarkSubViews: 版 7 の部分図の中身に印 (sub)
fn mark_sub_views(rs: &Rows, recs: &mut [Rec], defs: &mut [Def], v7: bool, layers: u32) -> Result<u32, OutOfRange> {
    if !v7 { return Ok(0); }   // 【変更 0.10911】部品のファイル (.pzd) は中身をその場に描くので呼ぶ側で 0 (dcz_layout)
    if recs.iter().any(|x| x.t == 0x10 && !x.part && !x.hidden) { return Ok(0); }
    let mut marked = 0;
    for d in defs.iter_mut() {
        let (name_row, q) = (d.row as u64 + 1, d.row as u64 + 2);
        if rs.uc(name_row, 0)? != 0 || rs.uc(name_row, 4)? != 1 || rs.b(name_row, 8) == Some(0) { continue; }
        let (m, tot) = (rs.uc(q, 4)? as u64, rs.uc(q, 8)?);
        if rs.u(q as usize, 0) != 0 || m < 3 || tot < 1 || rs.b(q, 3).unwrap() & 0x80 != 0 || !rs.run_table(q, m, tot)? || !rs.layer_column(q, m, layers)? { continue; }
        let (from, to) = (q + m, q + m + tot as u64);
        let mut any = false;
        let mut i = lower(recs, from);
        while i < recs.len() && (recs[i].r as u64) < to {
            let x = &mut recs[i];
            i += 1;
            if x.part { continue; }
            x.sub = true; any = true;
            if !x.hidden { d.ents.push((x.t, x.r, x.n, false)); }
        }
        if any { marked += 1; }
    }
    Ok(marked)
}

/// assignParts: 部品の中身の記録を部品の表に振り分ける
#[allow(clippy::too_many_arguments)]
/// 配置される部品の中のまとまりへの参照 (0x20) は、中身の印の有無によらず、部品を置いた所に描く (扉の開きの弧など)
fn via_placed(rs: &Rows, recs: &mut [Rec], defs: &mut [Def], by_no: &Option<Vec<i64>>) {
    let mut placed: BTreeSet<usize> = BTreeSet::new();
    for x in recs.iter() {
        if x.t != 0x10 || x.hidden || x.n < 7 { continue; }   // 入れ子の配置も数える
        let i = rs.u(x.r + 2, 4) as i64 - 1;
        let d = match by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i };
        if d >= 0 && (d as usize) < defs.len() { placed.insert(d as usize); }
    }
    for k in placed {
        for e in defs[k].ents.iter_mut() {
            if e.0 != 0x20 || e.3 { continue; }
            e.3 = true;
            if let Ok(i) = recs.binary_search_by_key(&e.1, |x| x.r) { recs[i].via = true; }
        }
    }
}

fn assign_parts(rs: &Rows, recs: &mut [Rec], defs: &mut [Def], defs_end: usize, part_file: bool, by_no: &Option<Vec<i64>>, rows_all: &Option<Vec<usize>>) {
    let n = rs.n as i64;
    let def_at = |no: u32| -> i64 {
        let i = no as i64 - 1;
        match by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i }
    };
    if part_file { for x in recs.iter_mut() { x.part = false; } return; }
    if defs.is_empty() { return; }
    let mut pos: i64 = 0;
    let mut span_at = |row: usize| -> Option<(i64, i64)> {
        let (s, c) = (rs.u(row - 6, 4) as i64, rs.u(row - 6, 8) as i64);
        let ok = s == pos && c > 0;
        pos += c;
        if ok { Some((s, c)) } else { None }
    };
    let span: Vec<Option<(i64, i64)>> = match rows_all {
        Some(ra) => {
            let by: HashMap<usize, Option<(i64, i64)>> = ra.iter().map(|&row| (row, span_at(row))).collect();
            defs.iter().map(|d| by.get(&d.row).copied().flatten()).collect()
        }
        None => defs.iter().map(|d| span_at(d.row)).collect(),
    };
    let top = defs_end as i64 + 1;
    let first = recs.iter().find(|x| x.part && x.r > defs_end).map_or(-1, |x| x.r as i64);
    let mut placed: BTreeSet<i64> = BTreeSet::new();
    for x in recs.iter() { if x.t == 0x10 && !x.part && x.n >= 7 { placed.insert(def_at(rs.u(x.r + 2, 4))); } }
    let top_ok = (first >= 0 || rows_all.is_some()) && top + pos <= n
        && span.iter().all(|sp| sp.is_some_and(|(s, _)| rs.u((top + s) as usize, 0) == 0 && rs.u((top + s) as usize, 4) == 1));
    // 部品の表の区画がすべて先頭の行から合えば、そこから数える。印のある最初の記録から数えると、先の部品に印が無い図面で次の部品の中身が混ざる
    let base = if top_ok { top } else { first };
    let by_span = base >= 0 && span.iter().all(|s| s.is_some()) && base + pos <= n;
    let nd = defs.len();
    let span_of = |r: usize| -> Option<usize> {
        let (mut lo, mut hi, mut k) = (0i64, nd as i64 - 1, -1i64);
        while lo <= hi { let mid = (lo + hi) >> 1; if base + span[mid as usize].unwrap().0 <= r as i64 { k = mid; lo = mid + 1; } else { hi = mid - 1; } }
        if k >= 0 && (r as i64) < base + span[k as usize].unwrap().0 + span[k as usize].unwrap().1 { Some(k as usize) } else { None }
    };
    const E: f64 = 1e-6;
    for i in 0..recs.len() {
        let x = recs[i];
        if !x.part { continue; }
        let d = if by_span { span_of(x.r) } else {
            defs.iter().position(|d: &Def| {
                if x.n < 2 { return false; }
                match (rs.pt(x.r), rs.pt(x.r + 1)) {
                    (Some(a), Some(b)) => a.0 >= d.min.0 - E && a.1 >= d.min.1 - E && b.0 <= d.max.0 + E && b.1 <= d.max.1 + E,
                    _ => false,
                }
            })
        };
        if let Some(k) = d { defs[k].flagged = true; if !x.hidden { defs[k].ents.push((x.t, x.r, x.n, false)); } }
    }
    if top_ok && first < top + pos {
        for k in 0..defs.len() {
            if !placed.contains(&(k as i64)) { continue; }
            let (s, c) = span[k].unwrap();
            let (from, to) = (top + s, top + s + c);
            let mut i = lower(recs, from as u64);
            while i < recs.len() && (recs[i].r as i64) < to {
                let x = &mut recs[i];
                i += 1;
                if x.part || x.t == 0x98 || x.t == 0x21 || x.t == 0x22 { continue; }
                x.part = true; defs[k].flagged = true;
                if x.t == 0x20 { x.via = true; }
                if !x.hidden { defs[k].ents.push((x.t, x.r, x.n, x.via)); }
            }
        }
    }
    if !defs.iter().any(|d| d.flagged) {
        let sp: Vec<Option<i64>> = defs.iter().map(|d| { let c = rs.u(d.row - 6, 8) as i64; if c > 0 { Some(c) } else { None } }).collect();
        let mut blk: Vec<i64> = Vec::new();
        { let mut at = defs_end as i64 + 1; for x in &sp { blk.push(at); at += x.unwrap_or(0); } }
        // 中身の無い部品 (区画が 2 行以下) があり、全部の部品の区画 (始まりの順、先頭の行は u32 0、u32 1) が表の行数と合う図面は、
        // 塊のある区画の部品に入れる。順に入れると、空の部品から後ろが 1 つずつずれる
        let at: Option<Vec<(i64, i64)>> = defs.iter().map(|d| {
            let (s, c) = (rs.u(d.row - 6, 4) as i64, rs.u(d.row - 6, 8) as i64);
            let from = defs_end as i64 + 1 + s;
            (c > 0 && from + c <= n && rs.u(from as usize, 0) == 0 && rs.u(from as usize, 4) == 1).then_some((from, from + c))
        }).collect::<Option<Vec<_>>>().filter(|v| v.iter().any(|x| x.1 - x.0 <= 2) && v.windows(2).all(|w| w[0].1 <= w[1].0));
        if let Some(v) = &at { blk = v.iter().map(|x| x.0).collect(); }
        let mut k = 0usize;
        let mut q = defs_end as i64 + 1;
        while q + 1 < n && k < defs.len() {
            let qu = q as usize;
            let (m, tot) = (rs.u(qu, 4) as i64, rs.u(qu, 8) as i64);
            if rs.u(qu, 0) != 0 || !(2..=64).contains(&m) || tot < 1 || q + m + tot > n { q += 1; continue; }
            let exact = sp[k].is_some() && q > blk[k] && q < blk[k] + 8 && q + m + tot == blk[k] + sp[k].unwrap() && rs.u(qu, 12) == 0;
            let rt = rs.run_table(q as u64, m as u64, tot as u32).unwrap_or(false);
            if let Some(v) = &at {
                while k < defs.len() && v[k].1 <= q { k += 1; }
                if k >= defs.len() { break; }
                if q < v[k].0 || q + m + tot > v[k].1 { q += 1; continue; }
            }
            if !rt || (m > 2 && !exact && !(defs[k].prefixed && rs.u(qu - 1, 0) == 0 && rs.u(qu - 1, 4) == 1 && rs.u(qu - 1, 8) & 0xff != 0 && rs.u(qu, 12) == 0)) { q += 1; continue; }
            let (from, to) = (q + m, q + m + tot);
            let dk = k;
            k += 1;
            if m > 2 && exact && !placed.contains(&(dk as i64)) && !(defs[dk].prefixed && rs.u(qu - 1, 4) == 1) { q = q.max(to - 1) + 1; continue; }
            let mut i = lower(recs, from as u64);
            while i < recs.len() && (recs[i].r as i64) < to {
                let x = &mut recs[i];
                i += 1;
                if x.t != 0x98 { if !x.hidden { defs[dk].ents.push((x.t, x.r, x.n, false)); } x.part = true; }
            }
            q = q.max(to - 1) + 1;
        }
    }
}

/// 【追加 0.13051】版 21: 置く記録 (0x10) の無い部分図 (表題欄・図枠) の中身は、用紙の座標のまま図面の本体として描く。
/// 塊は「名前の行 (u32 0、u32 1、名前) … レイヤの区分の表、中身」で、区分の表は塊の終わりとちょうど合う。
/// 縮尺の前に字の付く部品 (「測1:50000」) は今までどおり描かない (0.1737)
fn unplaced_views(rs: &Rows, recs: &[Rec], defs: &[Def], defs_end: usize, by_no: &Option<Vec<i64>>, rows_all: &Option<Vec<usize>>, layers: u32) -> Vec<(u64, u64, u64)> {
    let mut found = Vec::new();   // (名前の行、中身の始まり、終わり)
    let placed: HashSet<i64> = recs.iter().filter(|x| x.t == 0x10 && x.n >= 7).map(|x| {
        let i = rs.u(x.r + 2, 4) as i64 - 1;
        match by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i }
    }).collect();
    // 塊の位置は部品の表の行数を順に足したもの (assign_parts の span と同じ。角度の付いた表の行も数える)
    let rows: Vec<usize> = match rows_all { Some(r) => r.clone(), None => defs.iter().map(|d| d.row).collect() };
    let mut pos = 0u64;
    for row in rows {
        let (s, c) = (rs.u(row - 6, 4) as u64, rs.u(row - 6, 8) as u64);
        if s != pos || c == 0 { break; }
        pos += c;
        let Some(k) = defs.iter().position(|d| d.row == row) else { continue };
        if defs[k].prefixed || placed.contains(&(k as i64)) { continue; }
        let (head, end) = (defs_end as u64 + 1 + s, defs_end as u64 + 1 + s + c);
        if end > rs.n as u64 || rs.u(head as usize, 0) != 0 || rs.u(head as usize, 4) != 1 || rs.b(head, 8) == Some(0) { continue; }
        for q in head + 1..(head + 8).min(end) {
            let (m, tot) = (rs.u(q as usize, 4) as u64, rs.u(q as usize, 8));
            if rs.u(q as usize, 0) != 0 || !(2..=64).contains(&m) || tot < 1 || q + m + tot as u64 != end || rs.b(q, 3).unwrap() & 0x80 != 0 { continue; }
            if !rs.run_table(q, m, tot).unwrap_or(false) || !rs.layer_column(q, m, layers).unwrap_or(false) { continue; }
            found.push((head, q + m, end));
            break;
        }
    }
    found
}
/// 【追加 0.13051】部分図 "Viewport-…" が 2 つ以上の図面で、後から (上に) 描く中身の行の範囲 (描く順)。
/// DynaCAD Viewer はファイルの逆順に描く (3 つ以上は推測)。ファイルで最後の部分図はその場のまま
fn front_views(rs: &Rows, recs: &[Rec], views: &[(u64, u64, u64)]) -> Vec<(u64, u64)> {
    let v: Vec<&(u64, u64, u64)> = views.iter()
        .filter(|v| (0..8).all(|k| rs.b(v.0, 8 + k) == Some(b"Viewport"[k])))
        .filter(|v| recs.iter().any(|x| !x.part && (x.r as u64) >= v.1 && (x.r as u64) < v.2)).collect();
    v.iter().rev().skip(1).map(|v| (v.1, v.2)).collect()
}

/// groupIndex
pub(crate) fn group_of(grp: &Option<(u64, u64, Vec<u32>)>, r: usize) -> u64 {
    let Some((base, tot, st)) = grp else { return 0 };
    let r = r as u64;
    if r < *base || r >= base + tot { return 0; }
    let off = r - base;
    let (mut lo, mut hi) = (0i64, st.len() as i64 - 1);
    while lo < hi { let m = (lo + hi + 1) >> 1; if st[m as usize] as u64 <= off { lo = m; } else { hi = m - 1; } }
    (lo + 1) as u64
}

/// どの配置 (0x10) もサブシート (0x22) も番号を指していない部品の中身は、印の無い記録も描かない。部分図の形 (views) はそのまま。
/// 表の行数が部品の区画 (先頭の行は u32 0、u32 1) とすき間なく合う図面だけ
fn unplaced_parts(rs: &Rows, recs: &mut [Rec], defs: &[Def], defs_end: usize, by_no: &Option<Vec<i64>>, rows_all: &Option<Vec<usize>>, views: &[(u64, u64, u64)]) {
    let rows: Vec<usize> = match rows_all { Some(r) => r.clone(), None => defs.iter().map(|d| d.row).collect() };
    let mut spans = Vec::new();
    let mut pos = 0usize;
    for &row in &rows {
        let (s, c) = (rs.u(row - 6, 4) as usize, rs.u(row - 6, 8) as usize);
        let head = defs_end + 1 + s;
        if s != pos || c == 0 || head + c > rs.n || rs.u(head, 0) != 0 || rs.u(head, 4) != 1 { return; }
        spans.push((head, head + c));
        pos += c;
    }
    // 指されている表の行 (削除の印のある 0x22 は数えない)。記録の一覧は最初の図形の記録から始まり、その前の 0x22・0x10 は入らないので、行を全部見る
    let mut used: HashSet<usize> = HashSet::new();
    let mut sheeted: HashSet<usize> = HashSet::new();
    for r in 0..rs.n.saturating_sub(2) {
        let (t, n) = (rs.u(r, 0) & 0xff, rs.u(r, 4));
        if (t != 0x10 && t != 0x22) || rs.u(r, 0) & 0x8000_0000 == 0 { continue; }
        let i = rs.u(r + 2, 4) as i64 - 1;
        if t == 0x10 && (7..64).contains(&n) {
            let d = match by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i };
            if d >= 0 && (d as usize) < defs.len() { used.insert(defs[d as usize].row); }
        } else if t == 0x22 && rs.u(r, 0) & 0x4000_0000 != 0 && n == 9 && i >= 0 && (i as usize) < rows.len() {
            used.insert(rows[i as usize]);
            sheeted.insert(rows[i as usize]);
        }
    }
    for (&row, &(from, to)) in rows.iter().zip(&spans) {
        if !defs.iter().any(|d| d.row == row) || views.iter().any(|v| v.0 == from as u64) { continue; }
        if used.contains(&row) {
            // 配置 (0x10) で置く部品の中のまとまりの記録 (0x20) は、置いた所にだけ描く。部分図 (0x22) が指す部品は今までどおり
            if !sheeted.contains(&row) {
                let mut i = lower(recs, from as u64);
                while i < recs.len() && recs[i].r < to { let x = &mut recs[i]; if x.t == 0x20 { x.via = true; } i += 1; }
            }
            continue;
        }
        let mut i = lower(recs, from as u64);
        while i < recs.len() && recs[i].r < to { let x = &mut recs[i]; if !x.sub && !matches!(x.t, 0x98 | 0x21 | 0x22) { x.part = true; }
            // 中の参照 (寸法・ハッチングなど) からまとまりを辿らない。まとまりの中身になっている線なども描かない (まとまりの参照は部品の印を見ない)
            if x.part || matches!(x.t, 0x20 | 0x21 | 0x90 | 0x94) { x.hidden = true; }
            i += 1; }
    }
}

/// サブシート (0x22、9 行) の中身: 2 行目の 4 バイト目が部品の表の番号で、その項の範囲の記録を、2 行目の 16 バイト目の移動量だけ動かして
/// 図面の本体として描く。枠の欄 (0・1 行目) が有限の値の物だけ。枠の無い物 (±DBL_MAX) と部品として置かれる項はそのまま。返り値は (中身の始まりの行、終わりの行、移動量 x、y)
fn sheets(rs: &Rows, recs: &mut [Rec], defs: &[Def], defs_end: usize, by_no: &Option<Vec<i64>>, rows_all: &Option<Vec<usize>>) -> Vec<(usize, usize, f64, f64)> {
    let rows: Vec<usize> = match rows_all { Some(r) => r.clone(), None => defs.iter().map(|d| d.row).collect() };
    let placed: HashSet<i64> = recs.iter().filter(|x| x.t == 0x10 && !x.part && !x.hidden && x.n >= 7).map(|x| {
        let i = rs.u(x.r + 2, 4) as i64 - 1;
        match by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i }
    }).collect();
    let found: Vec<(usize, (f64, f64))> = recs.iter().filter(|x| x.t == 0x22 && !x.part && !x.hidden && x.n == 9 && rs.pt(x.r).is_some() && rs.pt(x.r + 1).is_some())
        .filter_map(|x| Some((rs.u(x.r + 2, 4) as usize, rs.pt(x.r + 2)?))).collect();
    let mut out = Vec::new();
    for (no, (dx, dy)) in found {
        if no < 1 || no > rows.len() { continue; }
        let row = rows[no - 1];
        if defs.iter().position(|d| d.row == row).is_some_and(|k| placed.contains(&(k as i64))) { continue; }
        let (s, c) = (rs.u(row - 6, 4) as usize, rs.u(row - 6, 8) as usize);
        let (from, to) = (defs_end + 1 + s, defs_end + 1 + s + c);
        if c == 0 || to > rs.n { continue; }
        let mut i = lower(recs, from as u64);
        while i < recs.len() && recs[i].r < to { let x = &mut recs[i]; x.part = false; x.sub = false; x.via = false; i += 1; }
        out.push((from, to, dx, dy));
    }
    out
}

/// 【追加 0.10942】dcz_layout の結果 (dcz_emit.rs が図形にするのに使う)
pub(crate) struct State {
    pub recs: Vec<Rec>,
    pub shift: Vec<(usize, usize, f64, f64)>,   // サブシートの中身の行の範囲 (始まり、終わり) と移動量
    pub defs: Vec<((f64, f64), Vec<(u32, usize, usize, bool)>)>,
    pub by_no: Option<Vec<i64>>,
    pub grp: Option<(u64, u64, Vec<u32>)>,
    pub reached: HashSet<u64>,
    pub owner: HashMap<u64, usize>,
    pub members: HashMap<u64, Vec<usize>>,
    pub v7: bool,   // 版 7
}
pub(crate) static mut STATE: Option<State> = None;

/// 部品・まとまり・部分図・画像の名前を決める (dcz_tables の後)。結果は JSON:
///   {layers:[[名前, ペン, 線種, 表示]…], defs:[[基点 x, y, [[種類, 行, 行数, viaInsert]…]]…], byNo:[…]|null, flags:[記録ごとの印 (1 部品の中身・2 部分図・4 viaInsert)…],
///    sub:部分図の数, drawn:描くまとまりの数, reached:[…], owner:[[まとまり, 行]…], members:[[まとまり, [記録の位置…]]…], img:[[番号, 名前]…]}
/// 版 7 の部分図を見る所で表の外を読んだら 1 (JS が RangeError を投げる)
#[unsafe(no_mangle)]
pub extern "C" fn dcz_layout(v7: u32, part_file: u32, layers: u32, v21: u32) -> u32 {
    let (d, tab) = body_and_tables();
    let rs = Rows { d, n: d.len() / ROW };
    let (gq, gb, gt, ns, np, nr) = (tab[1], tab[2], tab[3], tab[4] as usize, tab[5] as usize, tab[6] as usize);
    let mut o = 8;
    let starts = tab[o..o + ns].to_vec(); o += ns;
    let part_rows = &tab[o..o + np]; o += np;
    let mut recs: Vec<Rec> = (0..nr).map(|i| { let (tf, r, n) = (tab[o + 3 * i], tab[o + 3 * i + 1], tab[o + 3 * i + 2]);
        Rec { t: tf & 0xff, r: r as usize, n: n as usize, part: tf & 0x100 != 0, hidden: tf & 0x200 != 0, sub: false, via: false } }).collect();
    let grp = if gq == u32::MAX { None } else { Some((gb as u64, gt as u64, starts)) };
    // ---- レイヤ (3 行で 1 つ。最初の組) ----
    let mut j = Json::new();
    j.raw("{\"layers\":[");
    // 【変更 0.12891】一覧は同じ名前の並びが何組かくり返す。組の長さは、名前の並び全体がくり返す一番短い長さで決める (名前は組の中で重なってよい。
    //   0.12881 までは 1 番目と同じ名前が出た所で切っていて、その後ろの番号の図形が黒くなった)。区分の表が指す番号の分は必ず読む
    let mut all: Vec<(String, f64, f64, bool)> = Vec::new();
    let mut r = 0usize;
    while r + 1 < rs.n && r < 3 * layers as usize {
        if rs.u(r, 0) != 0 || rs.u(r, 4) != 3 { break; }
        let s = rs.str(r + 1, 8, 1);
        all.push((js_trim(&s).to_string(), rs.b(r as u64, 8).unwrap() as f64, rs.b(r as u64, 10).unwrap() as f64, rs.b(r as u64, 15).unwrap() & 0x80 != 0));
        r += 3;
    }
    let names: Vec<&str> = all.iter().map(|a| a.0.as_str()).collect();
    let nl = group_len(&names).max(crate::cad::dcz::doc::sec_max().min(all.len()));
    for (i, (name, pen, lt, shown)) in all.iter().take(nl).enumerate() {
        let name = if name.is_empty() { format!("ﾚｲﾔ{}", i + 1) } else { name.clone() };
        j.sep().raw("[").str(&name).raw(",").num(*pen).raw(",").num(*lt).raw(if *shown { ",1" } else { ",0" }).raw(if rs.b((i * 3) as u64, 14).unwrap_or(0) & 1 != 0 { ",1]" } else { ",0]" });
    }
    j.raw("]");
    // ---- 部品の表・部分図・部品の中身 ----
    let (mut defs, defs_end, by_no, rows_all) = read_part_table(&rs, part_rows);
    let sub = match mark_sub_views(&rs, &mut recs, &mut defs, v7 != 0 && part_file == 0, layers) { Ok(v) => v, Err(OutOfRange) => { set_result(Vec::new()); return 1; } };
    assign_parts(&rs, &mut recs, &mut defs, defs_end, part_file != 0, &by_no, &rows_all);
    via_placed(&rs, &mut recs, &mut defs, &by_no);
    let views = if v7 == 0 && part_file == 0 { unplaced_views(&rs, &recs, &defs, defs_end, &by_no, &rows_all, layers) } else { Vec::new() };
    if v21 != 0 {   // 版 21 は置く記録の無い部分図 (表題欄・図枠) の中身を描く
        for &(_, from, end) in &views {
            let mut i = lower(&recs, from);
            while i < recs.len() && (recs[i].r as u64) < end { recs[i].part = false; i += 1; }
        }
    }
    if part_file == 0 { unplaced_parts(&rs, &mut recs, &defs, defs_end, &by_no, &rows_all, &views); }
    let shift = if part_file == 0 { sheets(&rs, &mut recs, &defs, defs_end, &by_no, &rows_all) } else { Vec::new() };
    j.k("front").raw("[");
    for (a, b) in front_views(&rs, &recs, &views) { j.sep().raw("[").num(a as f64).raw(",").num(b as f64).raw("]"); }
    j.raw("]");
    j.k("defs").raw("[");
    for d in &defs {
        j.sep().raw("[");
        num(&mut j, d.base.0); j.raw(","); num(&mut j, d.base.1); j.raw(",[");
        for e in &d.ents { j.sep().raw("[").num(e.0 as f64).raw(",").num(e.1 as f64).raw(",").num(e.2 as f64).raw(if e.3 { ",1]" } else { ",0]" }); }
        j.raw("]]");
    }
    j.raw("]");
    j.k("byNo");
    match &by_no { Some(b) => { j.raw("["); for &v in b { j.sep().num(v as f64); } j.raw("]"); } None => { j.raw("null"); } }
    // ---- まとまり: 参照から辿れるもの ----
    let mut reached: Vec<u64> = Vec::new();
    let mut owner: Vec<(u64, usize)> = Vec::new();
    let mut mem_keys: Vec<u64> = Vec::new();
    let mut members: HashMap<u64, Vec<usize>> = HashMap::new();
    if let Some((_, _, st)) = &grp {
        let ng = st.len() as u64;
        for (i, x) in recs.iter().enumerate() {
            let g = group_of(&grp, x.r);
            if g != 0 { members.entry(g).or_insert_with(|| { mem_keys.push(g); Vec::new() }).push(i); }
        }
        let refs = |x: &Rec| -> Option<u64> {
            if x.hidden || x.n < 3 { return None; }
            if matches!(x.t, 0x20 | 0x21 | 0x90 | 0x94) { Some(rs.u(x.r + 2, 4) as u64) } else { None }
        };
        let mut stack: Vec<(u64, usize)> = Vec::new();
        let mut hatch: HashSet<u64> = HashSet::new();
        let mut owner_set: HashSet<u64> = HashSet::new();
        let mut reached_set: HashSet<u64> = HashSet::new();
        let refer = |x: &Rec, stack: &mut Vec<(u64, usize)>, hatch: &mut HashSet<u64>| {
            if let Some(g) = refs(x) { stack.push((g, x.r)); if x.t == 0x94 { hatch.insert(g); } }
        };
        for x in &recs { if group_of(&grp, x.r) == 0 && !x.sub && !x.via { refer(x, &mut stack, &mut hatch); } }
        for seed in [true, false] {
            if !seed { for x in &recs { if group_of(&grp, x.r) == 0 && !x.sub && x.via { refer(x, &mut stack, &mut hatch); } } }
            let mut into: HashSet<u64> = HashSet::new();
            stack.reverse();
            while let Some((g, from)) = stack.pop() {
                let has = if seed { reached_set.contains(&g) } else { into.contains(&g) };
                if g < 1 || g > ng || has || (!seed && reached_set.contains(&g)) { continue; }
                if seed { reached_set.insert(g); reached.push(g); } else { into.insert(g); }
                if owner_set.insert(g) { owner.push((g, from)); }
                if !hatch.contains(&g) && let Some(ms) = members.get(&g) { for &i in ms { refer(&recs[i], &mut stack, &mut hatch); } }
            }
        }
    }
    j.k("flags").raw("[");
    for x in &recs { j.sep().num((x.part as u32 | (x.sub as u32) << 1 | (x.via as u32) << 2) as f64); }
    j.raw("]");
    j.k("sub").num(sub as f64);
    j.k("drawn").num(reached.len() as f64);
    j.k("reached").raw("[");
    for g in &reached { j.sep().num(*g as f64); }
    j.raw("]").k("owner").raw("[");
    for (g, f) in &owner { j.sep().raw("[").num(*g as f64).raw(",").num(*f as f64).raw("]"); }
    j.raw("]").k("members").raw("[");
    for g in &mem_keys { j.sep().raw("[").num(*g as f64).raw(",["); for i in &members[g] { j.sep().num(*i as f64); } j.raw("]]"); }
    j.raw("]");
    // ---- 画像の名前 (0x9b) ----
    j.k("img").raw("[");
    for x in &recs {
        if x.t != 0x9b || x.n < 4 { continue; }
        for q in x.r + 2..x.r + x.n {
            if rs.u(q, 8) & 0xffff != 0x2424 { continue; }
            let c = rs.u(q, 4) as u64;
            let s = rs.str(q, 8, (if c == 0 { 1 } else { c }).min((x.r + x.n - q) as u64));
            if let Some((no, name)) = image_name(js_trim(&s)) { j.sep().raw("["); num(&mut j, no); j.raw(",").str(&name).raw("]"); break; }
        }
    }
    j.raw("]}");
    set_result(j.s.into_bytes());
    unsafe {
        STATE = Some(State {
            defs: defs.into_iter().map(|d| (d.base, d.ents)).collect(), by_no, grp, recs, shift,
            reached: reached.into_iter().collect(), owner: owner.into_iter().collect(),
            members: mem_keys.iter().map(|g| (*g, members[g].clone())).collect(), v7: v7 != 0,
        });
    }
    0
}
