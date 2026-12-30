// 【追加 0.10652】一太郎の「シート」(複数の文書) の並び (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。
// 直すときに両方を触らずに済むように」)。0.10651 までの src/office-core/jtd-read.ts の sheetsByInfo (0.460・0.477) と readJtdSheets (0.253・0.3143) を
// そのまま写した。前の TypeScript は tests/unit/ref/jtd-read-ts.ts に凍結し、tests/unit/wasm-kernels-10652.test.ts が同じ結果かを比べる。
// 1 枚目は根の /DocumentText、2 枚目からは /ObjectSheets/DocSheet/DOCS_nnnn/DocumentText。
//   SheetInfo: +0 LE32 シート数 N、+4 から 16 バイト × N (LE16 種類、LE16 参照の番号、12 バイトの 0)、A = 4 + 16N に LE32 開くシート
//     (並びの何番目か)、A + 22 に LE32 根のシートの名前の字数 M、A + 26 から名前 (UTF-16LE)、最後に 8 バイト。
//     種類 2 = 根のシート (1 つだけ)、0 = DocItemInfo の何番目の項目か、1 = OLE のシート (表示しない)。
//   DocItemInfo: +0 LE32 項目数、項目ごとに LE32 (フラグの候補)、LE32 名前の字数 n、名前 (UTF-16LE)、30 バイト (先頭の LE32 が格納庫の番号。
//     DOCS_ + 16 進 4 桁)。形が合わなければ下の今までの読み方に戻る (SheetInfo のある 221 文書で名前・参照・格納庫が全部そろった)
//   OleSheet/ItemInfo: +0 LE32 項目数、項目ごとに LE32 (256)、LE32 (2)、LE32 格納庫の番号、LE32 シート名の字数、シート名 (UTF-16LE)、
//     LE32 アプリケーション名の字数、アプリケーション名、86 バイト。SheetInfo の種類 1 の参照の番号はこの並びの何番目か
//   今までの読み方 (SheetInfo が合わないとき): DOCS_ + 16 進 4 桁の格納庫を番号の順に。SheetInfo の +0 シート数・+36 開くシート・
//     +58 根の名前の字数・+62 名前。DocItemInfo の名前は格納庫の番号で当てる
// 結果は { sheets: [{ name, bytes: null, root } | { name, dir: 格納庫の番号 (渡した並びの何番目), bytes: null } |
//   { name, bytes: null, ole, app? }], active } の JSON か null (シートが 1 枚・無い)。中身 (bytes) と格納庫の名前 (dir) は JS が入れる

use crate::{bytes, set_result};
use std::fmt::Write;

fn u32le(b: &[u8], p: usize) -> u64 { u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as u64 }   // 位置 p の 32 ビット整数 (リトルエンディアン)
fn u16le(b: &[u8], p: usize) -> u64 { u16::from_le_bytes([b[p], b[p + 1]]) as u64 }   // 位置 p の 16 ビットの数 (下位が先)
/// TextDecoder('utf-16le') と同じ (先頭の BOM を落とし、片方だけのサロゲートは U+FFFD)
fn utf16(b: &[u8], p: usize, k: usize) -> String {
    let u: Vec<u16> = b[p..p + 2 * k].as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let s: String = char::decode_utf16(u.iter().copied()).map(|r| r.unwrap_or('\u{fffd}')).collect();
    match s.strip_prefix('\u{feff}') { Some(t) => t.to_string(), None => s }
}
/// replace(/\0+$/, '')
fn strip_nul(s: String) -> String { s.trim_end_matches('\0').to_string() }
fn json_str(o: &mut String, s: &str) {   // 文字列を JSON の文字列として足す
    o.push('"');
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } c => o.push(c) }
    }
    o.push('"');
}

/// 格納庫の名前 (UTF-16 の並び) と /DocumentText があるか
struct Dir { name: Vec<u16>, doc: bool }
/// JS の toUpperCase した名前が want (ASCII) と同じか
fn upper_is(name: &[u16], want: &str) -> bool {
    let mut up = String::new();
    for r in char::decode_utf16(name.iter().copied()) { match r { Ok(c) => up.extend(c.to_uppercase()), Err(_) => return false } }
    up == want
}

enum Sheet { Root(String), Doc(String, usize), Ole(String, Option<String>) }   // シート 1 枚 (Root 元の文書・Doc 中の文書・Ole 貼った別のアプリの物)

fn by_info(info: &[u8], items: &[u8], has_items: bool, oi: &[u8], has_oi: bool, dirs: &[Dir]) -> Option<(Vec<Sheet>, u64)> {   // 文書の情報の流れからシートの並びを作る (形が合わなければ None)
    if info.len() < 4 { return None; }
    let n = u32le(info, 0);
    let a = 4 + 16 * n;
    if !(1..=256).contains(&n) || a + 26 > info.len() as u64 { return None; }
    let a = a as usize;
    let (sel, m) = (u32le(info, a), u32le(info, a + 22));
    if m > 64 || a as u64 + 26 + 2 * m + 8 != info.len() as u64 { return None; }
    let root_name = strip_nul(utf16(info, a + 26, m as usize));
    let mut doc_items: Vec<(String, u64)> = Vec::new();
    if has_items && items.len() >= 4 {
        let mut p = 4usize;
        let cnt = u32le(items, 0);
        let mut i = 0u64;
        while i < cnt {
            if p + 8 > items.len() { return None; }
            let k = u32le(items, p + 4);
            let at = p as u64 + 8 + k * 2;
            if k > 64 || at + 30 > items.len() as u64 { return None; }
            let at = at as usize;
            doc_items.push((strip_nul(utf16(items, p + 8, k as usize)), u32le(items, at)));
            p = at + 30;
            i += 1;
        }
        if p != items.len() { return None; }
    }
    let mut ole_items: Vec<(String, String)> = Vec::new();
    if has_oi && oi.len() >= 4 {
        let mut p = 4usize;
        let cnt = u32le(oi, 0);
        let str_at = |p: &mut usize| -> Option<String> {
            if *p + 4 > oi.len() { return None; }
            let k = u32le(oi, *p);
            if k > 256 || *p as u64 + 4 + k * 2 > oi.len() as u64 { return None; }
            let t = strip_nul(utf16(oi, *p + 4, k as usize));
            *p += 4 + k as usize * 2;
            Some(t)
        };
        let mut i = 0u64;
        while i < cnt && i < 256 {
            if p + 12 > oi.len() { break; }
            p += 12;
            let name = str_at(&mut p);
            let app = if name.is_none() { None } else { str_at(&mut p) };
            let (Some(name), Some(app)) = (name, app) else { break };
            if p + 86 > oi.len() { break; }
            p += 86;
            ole_items.push((name, app));
            i += 1;
        }
    }
    let mut sheets: Vec<Sheet> = Vec::new();
    let mut roots = 0;
    for k in 0..n as usize {
        let (ty, rf) = (u16le(info, 4 + 16 * k), u16le(info, 6 + 16 * k) as usize);
        let fallback = || format!("Sheet{}", k + 1);
        match ty {
            2 => { roots += 1; sheets.push(Sheet::Root(if root_name.is_empty() { fallback() } else { root_name.clone() })); }
            0 => {
                let it = doc_items.get(rf)?;
                if it.1 > 0xffff { return None; }
                let want = format!("DOCS_{:04X}", it.1);
                let d = dirs.iter().position(|d| upper_is(&d.name, &want))?;
                sheets.push(Sheet::Doc(if it.0.is_empty() { fallback() } else { it.0.clone() }, d));
            }
            1 => {
                let it = ole_items.get(rf);
                let name = match it { Some((n, _)) if !n.is_empty() => n.clone(), _ => fallback() };
                sheets.push(Sheet::Ole(name, it.map(|x| x.1.clone())));
            }
            _ => return None,
        }
    }
    if roots != 1 { return None; }
    let active = if sel < n { sel } else { sheets.iter().position(|s| matches!(s, Sheet::Root(_))).map_or(u64::MAX, |x| x as u64) };
    Some((sheets, active))
}

/// 今までの読み方 (SheetInfo が合わないとき)。格納庫の名前の順で
fn by_names(info: &[u8], has_info: bool, items: &[u8], has_items: bool, dirs: &[Dir]) -> Option<(Vec<Sheet>, u64)> {
    let hex = |d: &Dir| -> Option<u64> {
        if d.name.len() != 9 { return None; }
        let s: String = d.name.iter().map(|&c| if c < 128 { c as u8 as char } else { '\u{0}' }).collect();
        if !s[..5].eq_ignore_ascii_case("DOCS_") || !s[5..].chars().all(|c| c.is_ascii_hexdigit()) { return None; }
        u64::from_str_radix(&s[5..], 16).ok()
    };
    let mut docs: Vec<(usize, u64)> = dirs.iter().enumerate().filter_map(|(i, d)| hex(d).map(|h| (i, h))).collect();
    docs.sort_by_key(|x| x.1);
    docs.retain(|x| dirs[x.0].doc);
    if docs.is_empty() { return None; }
    let utf16_opt = |b: &[u8], p: usize, n: u64| -> Option<String> { if p as u64 + n * 2 <= b.len() as u64 { Some(utf16(b, p, n as usize)) } else { None } };
    let mut names: Vec<String> = Vec::new();
    let mut by_id: Vec<(u64, String)> = Vec::new();   // Map (同じ番号は後の名前で置き換える)
    let mut active = 0u64;
    let mut root_name = String::new();
    if has_info && info.len() >= 62 {
        let (count, cur, n) = (u32le(info, 0), u32le(info, 36), u32le(info, 58));
        if count == docs.len() as u64 + 1 && cur < count { active = cur; }
        if n <= 64 { root_name = utf16_opt(info, 62, n).unwrap_or_default(); }
    }
    if has_items && items.len() >= 4 {
        let mut p = 4usize;
        let cnt = u32le(items, 0);
        let mut i = 0u64;
        while i < cnt && i < 256 && p + 8 <= items.len() {
            let n = u32le(items, p + 4);
            if n > 64 { break; }
            let Some(name) = utf16_opt(items, p + 8, n) else { break };
            names.push(name.clone());
            let at = p + 8 + n as usize * 2;
            if at + 30 <= items.len() {
                let id = u32le(items, at);
                match by_id.iter_mut().find(|x| x.0 == id) { Some(x) => x.1 = name, None => by_id.push((id, name)) }
            }
            p = at + 30;
            i += 1;
        }
    }
    let mut sheets = vec![Sheet::Root(if root_name.is_empty() { "Sheet1".to_string() } else { root_name })];
    for (i, &(d, id)) in docs.iter().enumerate() {
        let got = by_id.iter().find(|x| x.0 == id).map_or_default(|x| x.1.clone());
        let name = if !got.is_empty() { got } else if !by_id.is_empty() { String::new() } else { names.get(i).cloned().unwrap_or_default() };
        sheets.push(Sheet::Doc(if name.is_empty() { format!("Sheet{}", i + 2) } else { name }, d));
    }
    Some((sheets, active))
}

/// 【jtd_sheets】シートの並び。info・items・oi は /ObjectSheets/SheetInfo・DocSheet/DocItemInfo・OleSheet/ItemInfo (has は流れがあるか: 1 ビット目 info、
/// 2 ビット目 items、3 ビット目 oi)。dirs は /ObjectSheets/DocSheet の子の並び (u32 LE の数、子ごとに u32 /DocumentText があるか、u32 字数、UTF-16LE の名前)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_sheets(info: *const u8, il: usize, items: *const u8, tl: usize, oi: *const u8, ol: usize, has: u32, dirs: *const u8, dl: usize) -> u32 { unsafe {
    let (info, items, oi, db) = (bytes(info, il), bytes(items, tl), bytes(oi, ol), bytes(dirs, dl));
    let mut ds: Vec<Dir> = Vec::new();
    if db.len() >= 4 {
        let mut p = 4usize;
        for _ in 0..u32le(db, 0) {
            if p + 8 > db.len() { break; }
            let (doc, k) = (u32le(db, p) != 0, u32le(db, p + 4) as usize);
            if p + 8 + 2 * k > db.len() { break; }
            ds.push(Dir { name: db[p + 8..p + 8 + 2 * k].as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).collect(), doc });
            p += 8 + 2 * k;
        }
    }
    let (has_info, has_items, has_oi) = (has & 1 != 0, has & 2 != 0, has & 4 != 0);
    let found = if has_info { by_info(info, items, has_items, oi, has_oi, &ds) } else { None };
    let r = match found {
        Some(x) => if x.0.len() > 1 { Some(x) } else { None },
        None => by_names(info, has_info, items, has_items, &ds),
    };
    let mut o = String::new();
    match r {
        None => o.push_str("null"),
        Some((sheets, active)) => {
            o.push_str("{\"sheets\":[");
            for (i, s) in sheets.iter().enumerate() {
                if i > 0 { o.push(','); }
                o.push_str("{\"name\":");
                match s {
                    Sheet::Root(n) => { json_str(&mut o, n); o.push_str(",\"bytes\":null,\"root\":true}"); }
                    Sheet::Doc(n, d) => { json_str(&mut o, n); let _ = write!(o, ",\"dir\":{d},\"bytes\":null}}"); }
                    Sheet::Ole(n, app) => {
                        json_str(&mut o, n);
                        o.push_str(",\"bytes\":null,\"ole\":true");
                        if let Some(a) = app { o.push_str(",\"app\":"); json_str(&mut o, a); }
                        o.push('}');
                    }
                }
            }
            if active == u64::MAX { o.push_str("],\"active\":-1}"); } else { let _ = write!(o, "],\"active\":{active}}}"); }
        }
    }
    set_result(o.into_bytes());
    1
}}
