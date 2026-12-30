// 【追加 0.11012】簡易整合確認 (src/common/spec-check.ts の specCheckSteps) のうち、管理ファイルの中身の後に見る所。0.11011 までは TypeScript
// (tests/unit/ref/spec-check-ts/ に凍結):
//   成果品の根 (specRoots)・管理ファイルの名前の打ち間違い (indexTypos)・管理ファイルか (isManagementXml)・要領の版 (specCode・specEdition・
//   specMismatch)・ファイルとフォルダの名前と置き場所・管理ファイルに書かれていないファイル・フォルダの中身 (folderContents)・直し方の文 (fixFor)。
// 管理ファイルの中身から分かったこと (書かれたファイル・フォルダ、LandXML だったもの、版、営繕の根) は spec_xml.rs が同じ会に溜める。
use crate::delivery::spec_tables::*;
use std::collections::{HashMap, HashSet};

pub(crate) const MAX_PER_KIND: usize = 20;
const STEP_FILES: usize = 5000;   // specCheckSteps の区切り (ファイルの数。JS はここで 1 度 yield する)

pub(crate) fn base_of(p: &[u16]) -> &[u16] { match p.iter().rposition(|&c| c == 0x2F) { Some(i) => &p[i + 1..], None => p } }   // パスの最後の / より後ろ
pub(crate) fn dir_of(p: &[u16]) -> &[u16] { match p.iter().rposition(|&c| c == 0x2F) { Some(i) => &p[..i + 1], None => &p[..0] } }   // パスの最後の / まで (フォルダー部分)
fn d(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
fn az(c: u16) -> bool { (0x41..=0x5A).contains(&c) }   // 英大文字か
/// 大文字・小文字を ASCII だけ同じと見て等しいか (JS の u の無い /i と同じ)
pub(crate) fn ci_eq(v: &[u16], s: &str) -> bool { v.len() == s.len() && v.iter().zip(s.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_uppercase() == b) }
fn ci_starts(v: &[u16], s: &str) -> bool { v.len() >= s.len() && ci_eq(&v[..s.len()], s) }   // v が s で (大文字小文字を区別せず) 始まるか
fn jstr(o: &mut String, v: &[u16]) { crate::base::xml::json_str(o, v) }   // 文字を JSON の引用符つきで足す

/// /^INDEX_[A-Z]{1,2}\.XML$/ (ci = /i)
pub(crate) fn index_name(b: &[u16], ci: bool) -> bool {
    let ok = |c: u16| az(c) || (ci && (0x61..=0x7A).contains(&c));
    let pre = |v: &[u16], s: &str| if ci { ci_eq(v, s) } else { eqs(v, s) };
    (b.len() == 11 || b.len() == 12) && pre(&b[..6], "INDEX_") && b[6..b.len() - 4].iter().all(|&c| ok(c)) && pre(&b[b.len() - 4..], ".XML")
}
/// 管理ファイルか (INDEX_*.XML・フォルダと同じ名前の XML・SURV_xxx.XML・COREPIC・GRNDTST・OTHRFLS.XML)
pub(crate) fn is_mgmt(path: &[u16]) -> bool {
    let parts: Vec<&[u16]> = path.split(|&c| c == 0x2F).filter(|s| !s.is_empty()).collect();
    let name = upper(parts.last().copied().unwrap_or(&[]));
    if !ends(&name, ".XML") { return false; }
    if index_name(&name, false) { return true; }
    if name.len() == 12 && starts(&name, "SURV_") && name[5..8].iter().all(|&c| az(c)) { return true; }
    if ["COREPIC.XML", "GRNDTST.XML", "OTHRFLS.XML"].iter().any(|s| eqs(&name, s)) { return true; }
    if parts.len() < 2 { return false; }
    let mut f = upper(parts[parts.len() - 2]);
    f.extend(w(".XML"));
    f == name
}
/// 成果品の根 (INDEX_*.XML のあるフォルダ、末尾は /。出た順)
pub(crate) fn roots(files: &[S]) -> Vec<S> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for p in files { if index_name(base_of(p), true) { let r = dir_of(p).to_vec(); if seen.insert(r.clone()) { out.push(r); } } }
    out
}
/// いちばん深い根 (p が r で始まる)。根が '' (成果品の根が一覧の頭) なら無いのと同じ (前の JS の `|| null` の癖。何も見ない)
pub(crate) fn root_of<'a>(roots: &'a [S], p: &[u16]) -> Option<&'a S> { roots.iter().filter(|r| p.starts_with(r)).max_by_key(|r| r.len()).filter(|r| !r.is_empty()) }

/// 管理ファイルの名前の打ち間違い (INDEX_C.XLM・INDEX-C.XML など) [(path, msg)]
pub(crate) fn typos(files: &[S]) -> Vec<(S, S)> {
    let has: HashSet<S> = files.iter().filter(|p| index_name(base_of(p), true)).map(|p| upper(dir_of(p))).collect();
    let mut out = Vec::new();
    for p in files {
        let b = upper(base_of(p));
        if index_name(&b, false) || has.contains(&upper(dir_of(p))) { continue; }
        // /^INDEX[-_ ]?([CD])(\.[A-Z]{3,4})*$/
        if !starts(&b, "INDEX") { continue; }
        let mut i = 5;
        if matches!(b.get(i), Some(0x2D | 0x5F | 0x20)) && matches!(b.get(i + 1), Some(0x43 | 0x44)) { i += 1; }
        let Some(&cd) = b.get(i).filter(|&&c| c == 0x43 || c == 0x44) else { continue };
        let rest = &b[i + 1..];
        if !(rest.is_empty() || (rest[0] == 0x2E && rest[1..].split(|&c| c == 0x2E).all(|s| (3..=4).contains(&s.len()) && s.iter().all(|&c| az(c))))) { continue; }
        if rest.len() == 4 && (eqs(rest, ".DTD") || eqs(rest, ".XSL")) && i == 6 && b[5] == 0x5F { continue; }
        if [".JPG", ".PDF", ".PNG", ".TIF", ".DOC", ".DOCX", ".XLS", ".XLSX"].iter().any(|e| ends(&b, e)) { continue; }
        let c = if cd == 0x43 { "C" } else { "D" };
        let mut m = w("管理ファイルの名前が INDEX_"); m.extend(w(c)); m.extend(w(".XML ではありません (")); m.extend_from_slice(base_of(p));
        m.extend(w(")。このフォルダには INDEX_")); m.extend(w(c)); m.extend(w(".XML がありません"));
        out.push((p.clone(), m));
    }
    out
}

// ---- 要領の版 (国交省の工事・業務の要領。出典は spec-check.ts の注) ----
pub(crate) struct Ed { pub label: String, pub folders: Vec<&'static str>, pub files: &'static [(&'static str, &'static str)], pub dtd: &'static str, pub code: &'static str, pub names: bool }   // 要領の版 1 つ (名前・フォルダ・要るファイル・DTD・版の印・ファイル名の決まりを見るか)
const PICS: &[(&str, &str)] = &[("REGISTER/PRE-PIC.JPG", "着手前の写真"), ("REGISTER/POST-PIC.JPG", "完成の写真")];
const C_FOLDERS: [&str; 7] = ["MEET", "PLAN", "DRAWINGF", "REGISTER", "BORING", "OTHRS", "ICON"];
const D_FOLDERS: [&str; 7] = ["REPORT", "REGISTER", "DRAWING", "PHOTO", "SURVEY", "BORING", "ICON"];
// [種類, 版, 適用要領基準の年月, DTD, BIMCIM (と業務の OPENREP) があるか, 着手前・完成の写真 (工事), BIM/CIM の実施計画書・報告書の名前の決まり]
const ED_ROWS: [(bool, &str, &str, &str, bool, bool, bool); 12] = [
    (true, "H31.3", "201903", "INDE_C06.DTD", false, false, false),
    (true, "R2.3", "202003", "INDE_C07.DTD", false, true, false),
    (true, "R3.3", "202103", "INDE_C07.DTD", false, true, false),
    (true, "R4.3", "202203", "INDE_C08.DTD", true, true, false),
    (true, "R5.3", "202303", "INDE_C09.DTD", true, true, true),
    (true, "R8.2", "202602", "INDE_C09.DTD", true, true, true),
    (false, "H31.3", "201903", "INDE_D05.DTD", false, false, false),
    (false, "R2.3", "202003", "INDE_D06.DTD", false, false, false),
    (false, "R4.3", "202203", "INDE_D07.DTD", true, false, false),
    (false, "R5.3", "202303", "INDE_D08.DTD", true, false, true),
    (false, "R6.3", "202403", "INDE_D08.DTD", true, false, true),
    (false, "R8.2", "202602", "INDE_D08.DTD", true, false, true),
];
fn ed_row(i: usize) -> Ed {   // 電子納品要領の版の表の i 行目から要領の定義 (Ed) を作る
    let (c, v, code, dtd, bim, pics, names) = ED_ROWS[i];
    let mut folders: Vec<&'static str> = if c { C_FOLDERS.to_vec() } else { D_FOLDERS.to_vec() };
    if bim { if c { folders.push("BIMCIM"); } else { folders.extend(["OPENREP", "BIMCIM"]); } }
    Ed { label: format!("{}{}", if c { "工事 " } else { "業務 " }, v), folders, files: if pics { PICS } else { &[] }, dtd, code, names }
}
/// 適用要領基準 (土木202303-01 など) の年月 (6 桁)。/土木\s*(\d{6})(?:-\d+)?/ を NFKC の後に
pub(crate) fn spec_code(spec: &[u16]) -> S {
    let t = nfkc(spec);
    let key = w("土木");
    let mut from = 0;
    while let Some(a) = find(&t, &key, from) {
        from = a + 1;
        let mut j = a + 2;
        while j < t.len() && crate::base::xml::js_ws(t[j]) { j += 1; }
        if j + 6 <= t.len() && t[j..j + 6].iter().all(|&c| d(c)) { return t[j..j + 6].to_vec(); }
    }
    S::new()
}
fn dtd_base(dt: &[u16]) -> S { upper(base_of(&dt.iter().map(|&c| if c == 0x5C { 0x2F } else { c }).collect::<S>())) }   // DTD のパスから基本名を大文字で取り出す (\ は / として)
fn kind_of(b: &[u16]) -> &'static str { if starts(b, "INDE_C") { "工事" } else if starts(b, "INDE_D") { "業務" } else { "" } }   // INDE_C なら工事、INDE_D なら業務、それ以外は空
fn by_code(code: &[u16], kind: &str) -> Option<usize> {   // 版の符号 code と種類 kind から要領の定義の番号を探す
    if code.is_empty() { return None; }
    (0..ED_ROWS.len()).find(|&i| eqs(code, ED_ROWS[i].2) && (kind.is_empty() || (kind == "工事") == ED_ROWS[i].0))
}
/// DTD のファイル名 (パスでもよい) と適用要領基準から要領の版
pub(crate) fn edition(dt: &[u16], spec: &[u16]) -> Option<Ed> {
    let b = dtd_base(dt);
    if let Some(i) = by_code(&spec_code(spec), kind_of(&b)) { return Some(ed_row(i)); }
    let same: Vec<usize> = (0..ED_ROWS.len()).filter(|&i| eqs(&b, ED_ROWS[i].3)).collect();
    let &l = same.last()?;
    let mut e = ed_row(l);
    if same.len() > 1 { e.label = format!("{} {}", if ED_ROWS[l].0 { "工事" } else { "業務" }, same.iter().map(|&i| ED_ROWS[i].1).collect::<Vec<_>>().join("・")); }
    Some(e)
}
/// 適用要領基準・DOCTYPE の DTD・DTD_version の食い違い。無ければ空
pub(crate) fn mismatch(dt: &[u16], spec: &[u16], ver: &[u16]) -> S {
    let b = dtd_base(dt);
    if let Some(i) = by_code(&spec_code(spec), kind_of(&b)) {
        let e = ed_row(i);
        if !eqs(&b, e.dtd) {
            let mut m = w("適用要領基準 ("); m.extend_from_slice(trim(spec)); m.extend(w(&format!(" = {}) と DTD (", e.label))); m.extend_from_slice(&b);
            if let Some(o) = edition(&b, &[]) { m.extend(w(&format!(" = {}", o.label))); }
            m.extend(w(&format!(") の版が合いません ({} の DTD は {})", e.label, e.dtd)));
            return m;
        }
    }
    // /^INDE_[CD](\d{2})\.DTD$/ と /^\d{1,2}$/ (DTD_version の前後の空白は外す)
    let v = trim(ver);
    if b.len() == 12 && (starts(&b, "INDE_C") || starts(&b, "INDE_D")) && d(b[6]) && d(b[7]) && ends(&b, ".DTD") && (1..=2).contains(&v.len()) && v.iter().all(|&c| d(c)) {
        let n = |s: &[u16]| s.iter().fold(0u32, |a, &c| a * 10 + (c - 0x30) as u32);
        if n(v) != n(&b[6..8]) {
            let mut m = w("DTD_version ("); m.extend_from_slice(v); m.extend(w(") と DTD のファイル名 (")); m.extend_from_slice(&b); m.extend(w(") の版番号が合いません"));
            return m;
        }
    }
    S::new()
}
pub(crate) fn ed_json(o: &mut String, e: &Ed) {   // 要領の定義を JSON で足す
    o.push_str("{\"label\":"); jstr(o, &w(&e.label));
    o.push_str(",\"code\":\""); o.push_str(e.code); o.push_str("\",\"dtd\":\""); o.push_str(e.dtd);
    o.push_str("\",\"bimcimNames\":"); o.push_str(if e.names { "true" } else { "false" });
    o.push_str(",\"files\":["); for (i, (p, wh)) in e.files.iter().enumerate() { if i > 0 { o.push(','); } o.push_str("{\"path\":\""); o.push_str(p); o.push_str("\",\"what\":\""); o.push_str(wh); o.push_str("\"}"); }
    o.push_str("],\"folders\":["); for (i, f) in e.folders.iter().enumerate() { if i > 0 { o.push(','); } o.push('"'); o.push_str(f); o.push('"'); }
    o.push_str("]}");
}

// ---- 直し方 (指摘の文の形から。表の上から最初に合ったもの) ----
// 形は JS の正規表現を「^ で始まる・$ で終わる・.* (改行でない字の並び) で区切った字」に書き直したもの。(a|b) は 2 行に分けた
const FIXES: &[(&str, &str)] = &[
    ("^管理ファイルの名前が INDEX_", "名前を INDEX_C.XML (業務は INDEX_D.XML) に直し、成果品の根に置いてください"),
    ("^管理ファイルを簡易整合確認で読んでいません", "公式の電子納品チェックシステムで、この管理ファイルを確かめてください"),
    ("^XML 宣言 (", "先頭に <?xml version=\"1.0\" encoding=\"Shift_JIS\"?> を書き、Shift_JIS で保存し直してください"),
    ("^XML 宣言に文字コード", "XML 宣言に encoding=\"Shift_JIS\" を書き、Shift_JIS で保存し直してください"),
    ("^文字コードの宣言が Shift_JIS ではありません", "電子納品作成ソフトで、Shift_JIS の管理ファイルとして作り直してください"),
    ("の BOM があります", "電子納品作成ソフトで、Shift_JIS の管理ファイルとして作り直してください"),
    ("^DOCTYPE (", "<!DOCTYPE … SYSTEM \"DTD のファイル名\"> を書き、要領の版に合う DTD を同じフォルダに置いてください"),
    ("^適用要領基準 .* と DTD .* の版が合いません", "契約で決まった要領の版に合わせて、適用要領基準か DTD (DOCTYPE とファイル) のどちらかを直してください (電子納品作成ソフトの要領の版の設定を確かめる)"),
    ("^DTD_version .* の版番号が合いません", "INDEX の DTD_version の値を、DTD のファイル名の版番号 (INDE_C09.DTD なら 09) に合わせてください"),
    ("^BIM/CIM 実施計画書の名前が", "実施計画書は BIMCIMPLAnn_mm.PDF (nn は変更回数で当初 00、mm は連番 01〜99)、実施報告書は BIMCIMREP_mm.PDF にしてください"),
    ("^BIM/CIM 実施報告書の名前が", "実施計画書は BIMCIMPLAnn_mm.PDF (nn は変更回数で当初 00、mm は連番 01〜99)、実施報告書は BIMCIMREP_mm.PDF にしてください"),
    ("^DTD のファイル .* が同じフォルダにありません", "要領の版に合う DTD のファイルを、管理ファイルと同じフォルダに置いてください"),
    ("^XML の書き方に誤りがあります", "電子納品作成ソフトで管理ファイルを作り直すか、タグの閉じ忘れ・使えない文字 (& < など) を直してください"),
    ("^必須の項目 <.*> がありません", "要領の管理項目の表を見て、この項目を書き足してください"),
    ("^必須の項目 <.*> が空です", "要領の管理項目の表を見て、値を書いてください (書くことが無い項目でも、決まった書き方があるものがあります)"),
    ("の日付 .* が CCYY-MM-DD の形ではありません", "西暦の年 4 桁・月 2 桁・日 2 桁をハイフンでつないで書いてください (例 2026-04-01)。ありえない日付も直してください"),
    ("に半角カナがあります", "全角のカタカナに直してください"),
    ("に機種依存文字があります", "①は (1)、㈱は (株)、㎝は cm のように、JIS の文字に書き換えてください"),
    ("のシリアル番号が重なっています", "シリアル番号を 1 から重ならないように振り直してください"),
    ("のシリアル番号に抜けがあります", "シリアル番号を 1 から抜けなく振り直すか、抜けた番号のデータが漏れていないか確かめてください"),
    ("^メディア番号 .* がメディア総枚数", "メディア番号とメディア総枚数を、実際の枚数に合わせてください"),
    ("^<.*> に書かれたファイル .* が、このメディアにありません", "ほかのメディアにそのファイルがあるか確かめてください"),
    ("^<.*> に書かれたファイル .* が、", "ファイルを書かれた場所に置くか、管理ファイルの記載を実際のファイル名に合わせてください"),
    ("^工期の始まり", "契約書の工期 (履行期間) のとおりに、始まりと終わりの日付を直してください"),
    ("^履行期間の始まり", "契約書の工期 (履行期間) のとおりに、始まりと終わりの日付を直してください"),
    ("^<住所コード> が地方公共団体コードの表", "総務省の全国地方公共団体コードの頭 5 桁と見比べてください。表の後にできた市区町村 (合併など) なら、そのままでかまいません"),
    ("^<住所コード> の市区町村と <住所> が合いません", "住所コードと住所のどちらが正しいか確かめ、同じ市区町村にそろえてください"),
    ("^<住所コード>", "施工場所の住所コード (都道府県と市区町村の 5 桁のコード) を書いてください"),
    ("^<発注者コード>", "発注者のコード (8 桁) を、発注者に確かめて書いてください"),
    ("^<発注年度> .* が西暦 4 桁の年ではありません", "西暦の年 4 桁で書いてください (例 2026)"),
    ("^<発注年度>", "契約の年度を確かめてください。繰越などで工期の始まりの年度と違うのが正しいときは、そのままでかまいません"),
    ("境界座標.* が 7 桁の数字", "度 3 桁・分 2 桁・秒 2 桁の 7 桁で、頭の 0 を省かずに書いてください (例 東経 139 度 5 分 3 秒は 1390503)"),
    ("境界座標.* の分か秒が 60 以上です", "度・分・秒 (60 進) で書いてください。10 進の度のままではありませんか"),
    ("境界座標.* が日本のおおよその範囲", "経度と緯度を取り違えていないか、度の桁がずれていないか確かめてください"),
    ("^西側境界座標", "西と東 (南と北) を取り違えていないか確かめてください"),
    ("^南側境界座標", "西と東 (南と北) を取り違えていないか確かめてください"),
    ("^フォルダ名 .* に、半角英大文字", "フォルダ名を半角英大文字・数字・_ に直してください (管理ファイルの記載も合わせて)"),
    ("^フォルダ名 .* は Windows の予約語です", "フォルダ名を別の名前に直してください"),
    ("^フォルダ名 .* は要領に無く", "要領のフォルダ構成に合わせるか、オリジナルファイルのフォルダなら管理ファイルにフォルダ名を書いてください"),
    ("^パスが 255 文字を超えています", "フォルダやファイルの名前を短くしてください"),
    ("^ファイル名に、半角英大文字", "ファイル名を半角英大文字・数字・_ に直してください (管理ファイルの記載も合わせて)"),
    ("^ファイル名 .* は Windows の予約語です", "ファイル名を別の名前に直してください"),
    ("^ファイル名が 8 文字を超えています", "要領のファイル名の決まり (8 文字 + 拡張子 3 文字) に合わせてください。オリジナルファイルなら、置き場所が ORG などのフォルダか確かめてください"),
    ("^拡張子が 3 文字を超えています", "拡張子を 3 文字にしてください (例 .JPEG は .JPG)。オリジナルファイルなら、置き場所が ORG などのフォルダか確かめてください"),
    ("^成果品の根に、管理ファイル・DTD 以外", "要領で決まったフォルダに移し、管理ファイルに書いてください"),
    ("^管理ファイル (.*) に書かれていないファイルです", "管理ファイルに書き足すか、要らないファイルなら成果品から外してください"),
    ("^フォルダ .* に管理ファイル .* がありません", "電子納品作成ソフトで、このフォルダの管理ファイルと DTD を作って置いてください"),
    ("^PHOTO/PIC に写真が 1 枚もありません", "写真を PHOTO/PIC に入れ、PHOTO.XML に書いてください。写真が無い工事なら PHOTO フォルダごと要るか確かめてください"),
    ("^PHOTO/PIC に JPEG でないファイル", "写真は JPEG で納めます。ほかの形式を協議で決めたのなら、そのままでかまいません"),
    ("^PHOTO/DRA に JPEG・TIFF でない参考図", "参考図は JPEG か TIFF で納めます。ほかの形式を協議で決めたのなら、そのままでかまいません"),
    ("に図面 (SXF の", "図面を SXF (P21・SFC など) で入れるか、協議で決めた形式か確かめてください"),
    ("^フォルダ .* は .* の要領のフォルダ構成にありません", "古い版のフォルダ構成のまま作っていないか、適用要領基準と DTD の版 (INDEX_C.XML の DOCTYPE) を確かめてください"),
    (" の要領で決まった .* がありません$", "要領で決まった名前のファイルを、決まった場所に置いてください"),
    ("^書庫 (.*) のまま納められています", "要領では原則として圧縮しないで納めます。展開して納めるか、圧縮のまま納めることを協議で決めたか確かめてください"),
    ("^<試験コード> .* の試験コードの表にありません", "要領の表 4-2〜4-6 の 5 字の試験コードを書いてください。表に無い試験は 99999 (上記以外の試験)"),
    ("^<規格番号> .* と合いません", "試験コードと規格・基準の番号のどちらかが誤っていないか、要領の表 4-2〜4-6 で確かめてください"),
    ("^<基準番号> .* と合いません", "試験コードと規格・基準の番号のどちらかが誤っていないか、要領の表 4-2〜4-6 で確かめてください"),
    ("^<図面番号> .* と図面ファイル名", "表題欄の図面番号に合わせて、<図面番号> か図面ファイル名の先頭 3 字のどちらかを直してください"),
    ("^完成図 .* の改訂履歴が", "完成図として納める最終の図面なら、ファイル名の 8 字目 (改訂履歴) を Z にしてください"),
    ("^図面ファイル名 .* の図面種類 .* が、CAD 製図基準の表にも", "基準の表に無い図面種類を使うときは、図面管理ファイルの <追加図面種類> に略語と概要を書いてください"),
    ("^図面のファイル名", "CAD 製図基準 (1-5-2〜1-5-4) の形に直してください。例 001D0PL1-○○区間平面図.P21 (図面番号 3 字・ライフサイクル S/D/C/M・整理番号・図面種類 2 字・改訂履歴、続けて「-」と図面名。全体 64 字以下)"),
    ("^PDF のフォントが埋め込まれていません", "PDF を作るときにフォントを埋め込む設定にしてください"),
];
/// 「.*」で区切った形が合うか (. は改行 (\n \r U+2028 U+2029) でない字)
fn pat_match(m: &[u16], pat: &str) -> bool {
    let (head, pat) = match pat.strip_prefix('^') { Some(p) => (true, p), None => (false, pat) };
    let (tail, pat) = match pat.strip_suffix('$') { Some(p) => (true, p), None => (false, pat) };
    let parts: Vec<S> = pat.split(".*").map(w).collect();
    let gap_ok = |a: usize, b: usize| !m[a..b].iter().any(|&c| line_end(c));
    // parts[k..] が位置 at から (前の .* の後で) 合うか
    fn rest(m: &[u16], parts: &[S], at: usize, tail: bool, gap_ok: &dyn Fn(usize, usize) -> bool) -> bool {
        let Some((p, more)) = parts.split_first() else { return !tail || gap_ok(at, m.len()) };
        if more.is_empty() && tail {
            return m.len() >= at + p.len() && m[m.len() - p.len()..] == p[..] && gap_ok(at, m.len() - p.len());
        }
        // いちばん早く合う所で残りを見れば足りる (後で合う所は、その前の .* に早い所の後の字を含むので、そこが改行なら同じく合わない)
        match find(m, p, at) { Some(i) => gap_ok(at, i) && rest(m, more, i + p.len(), tail, gap_ok), None => false }
    }
    let (p0, more) = parts.split_first().unwrap();
    if head {
        if !m.starts_with(p0) { return false; }
        if more.is_empty() { return !tail || m.len() == p0.len(); }
        return rest(m, more, p0.len(), tail, &gap_ok);
    }
    // ^ が無ければ最初の字はどこからでも (改行の後で合うこともあるので全部試す)
    let mut from = 0;
    while let Some(i) = find(m, p0, from) {
        let ok = if more.is_empty() { !tail || i + p0.len() == m.len() } else { rest(m, more, i + p0.len(), tail, &gap_ok) };
        if ok { return true; }
        from = i + 1;
    }
    false
}
pub(crate) fn fix_for(m: &[u16]) -> &'static str { FIXES.iter().find(|f| pat_match(m, f.0)).map_or("", |f| f.1) }   // 指摘の文 m に合う直し方の文 (無ければ空)
/// 指摘 1 つを [path, level, msg, fix] の JSON に
pub(crate) fn finding(o: &mut String, first: &mut bool, path: &[u16], level: &str, m: &[u16]) {
    if !*first { o.push(','); }
    *first = false;
    o.push('['); jstr(o, path); o.push_str(",\""); o.push_str(level); o.push_str("\","); jstr(o, m);
    let f = fix_for(m);
    if !f.is_empty() { o.push(','); jstr(o, &w(f)); }
    o.push(']');
}

// ---- 名前・置き場所・フォルダの中身 (ファイルを STEP_FILES ずつ) ----
/// 管理ファイルの中身から溜めたもの
#[derive(Default)]
pub(crate) struct Facts {
    pub referenced: HashMap<S, HashSet<S>>,   // 管理ファイルのフォルダ (大文字) → 書かれたファイル名 (大文字)
    pub declared: HashSet<S>,                 // 管理ファイルに書かれたフォルダ名 (大文字)
    pub orgs: HashSet<S>,                     // …オリジナルファイルフォルダ名 に書かれたフォルダ
    pub data_xml: HashSet<S>,                 // 管理ファイルの形の名前でも LandXML だったもの (大文字)
    pub editions: HashMap<S, Ed>,             // 根 → 要領の版
    pub eizen: HashSet<S>,                    // 官庁営繕の根
}
#[derive(Default)]
pub(crate) struct Walk {   // ファイルを少しずつ確かめる作業の状態 (どこまで見たか・フォルダごとの指摘の数)
    pub pos: usize, resumed: bool,
    folder_seen: HashSet<S>,
    per_folder: Vec<(S, S, &'static str, usize)>,   // (フォルダ, 種類, 段階, 数) を出た順に
    per_idx: HashMap<(S, &'static str), usize>,
}
fn reserved(s: &[u16]) -> bool {   // Windows の予約名 (CON・PRN・AUX・NUL・COM・LPT など) か
    ["CON", "PRN", "AUX", "NUL"].iter().any(|r| eqs(s, r)) || (s.len() == 4 && (starts(s, "COM") || starts(s, "LPT")) && (0x31..=0x39).contains(&s[3]))
}
fn prefix_digits(s: &[u16], pres: &[&str]) -> bool { pres.iter().any(|p| starts(s, p) && s[p.len()..].iter().all(|&c| d(c))) }   // s が pres のどれかで始まり、残りが全部数字か
fn in_bimcim(segs: &[&[u16]]) -> bool { segs.iter().any(|s| ci_eq(s, "BIMCIM")) }   // パスの部分に BIMCIM があるか
fn ext_of(r: &[u16]) -> &[u16] { match r.iter().rposition(|&c| c == 0x2E) { Some(i) => &r[i + 1..], None => r } }   // ファイル名の拡張子 (無ければ全体)
fn ends_any(r: &[u16], es: &[&str]) -> bool { es.iter().any(|e| ends(r, e)) }   // r が es のどれかで終わるか

/// ファイルを pos から見る。STEP_FILES ごとに止まり (false)、全部見てフォルダの中身まで済めば true
pub(crate) fn walk(files: &[S], roots: &[S], known: &HashSet<S>, f: &Facts, st: &mut Walk, o: &mut String, first: &mut bool) -> bool {
    let msgs = |v: &[&str]| -> S { v.iter().flat_map(|s| s.encode_utf16()).collect() };
    while st.pos < files.len() {
        let seen = st.pos + 1;
        if seen.is_multiple_of(STEP_FILES) && !st.resumed { st.resumed = true; return false; }
        st.resumed = false;
        let p = &files[st.pos];
        st.pos += 1;
        let Some(root) = root_of(roots, p) else { continue };
        let rel = &p[root.len()..];
        let segs: Vec<&[u16]> = rel.split(|&c| c == 0x2F).collect();
        let file = *segs.last().unwrap();
        let file_up = upper(file);
        let add_file = |o: &mut String, first: &mut bool, st: &mut Walk, level: &'static str, kind: &'static str, m: S| {
            let dir = dir_of(p).to_vec();
            let k = (dir.iter().copied().chain([0x0A]).chain(kind.encode_utf16()).collect::<S>(), kind);
            let i = match st.per_idx.get(&k) { Some(&i) => i, None => { st.per_folder.push((dir, w(kind), level, 0)); st.per_idx.insert(k, st.per_folder.len() - 1); st.per_folder.len() - 1 } };
            st.per_folder[i].3 += 1;
            if st.per_folder[i].3 <= MAX_PER_KIND { finding(o, first, p, level, &m); }
        };
        // パスの長さ (根のフォルダ名から)
        let root_name = root.split(|&c| c == 0x2F).rfind(|s| !s.is_empty()).unwrap_or(&[]);
        let plen = root_name.len() + 1 + rel.len();
        if plen > 255 { add_file(o, first, st, "error", "path", w(&format!("パスが 255 文字を超えています ({plen} 文字)"))); }
        // フォルダ名 (1 つのフォルダは 1 回だけ)
        let mut acc = root.clone();
        for i in 0..segs.len() - 1 {
            let seg = segs[i];
            acc.extend_from_slice(seg); acc.push(0x2F);
            if !st.folder_seen.insert(acc.clone()) { continue; }
            let s = upper(seg);
            let mut ms: Vec<S> = Vec::new();
            let name = |tail: &str| { let mut m = w("フォルダ名 "); m.extend_from_slice(seg); m.extend(w(tail)); m };
            if seg != &s[..] || s.is_empty() || !s.iter().all(|&c| az(c) || d(c) || c == 0x5F) { ms.push(name(" に、半角英大文字・数字・_ 以外の文字があります")); }
            if reserved(&s) { ms.push(name(" は Windows の予約語です")); }
            if !known.contains(&s) && !f.declared.contains(&s) && !in_bimcim(&segs[..i]) && !prefix_digits(&s, &["ORG", "DRA", "PIC", "SUB", "TEST", "LOG", "DATA"])
                && !((starts(&s, "BRG") || starts(&s, "SIT")) && s.len() == 7 && s[3..].iter().all(|&c| d(c))) { ms.push(name(" は要領に無く、管理ファイルにも書かれていません")); }
            for m in ms { finding(o, first, &acc, "warn", &m); }
        }
        // ファイル名
        let dot = file_up.iter().rposition(|&c| c == 0x2E);
        let (base, ext): (&[u16], &[u16]) = match dot { Some(i) => (&file_up[..i], &file_up[i + 1..]), None => (&file_up, &[]) };
        let dirs = &segs[..segs.len() - 1];
        let in_org = dirs.iter().any(|s| (ci_starts(s, "ORG") && s[3..].iter().all(|&c| d(c))) || ci_eq(s, "OTHRS") || f.orgs.contains(&upper(s)));
        let in_icon = dirs.iter().any(|s| ci_eq(s, "ICON")) || in_bimcim(dirs);
        if segs.len() == 1 && eqs(&file_up, "CHKRES.PDF") { continue; }
        let cad_ext = ["P21", "P2Z", "SFC", "SFZ", "SAF"].iter().any(|e| eqs(ext, e));
        let cad_folder = |s: &[u16]| ci_eq(s, "DRAWING") || ci_eq(s, "DRAWINGS") || ci_eq(s, "DRAWINGF");
        let is_cad = !f.eizen.contains(root) && (cad_ext || (cad_raster_ext(ext) && dirs.iter().any(|s| cad_folder(s))));
        let chars = || msgs(&["ファイル名に、半角英大文字・数字・_ 以外の文字があります"]);
        if is_cad {
            // file.slice(0, 8) + file.slice(file.lastIndexOf('.')) に a-z
            let li = file.iter().rposition(|&c| c == 0x2E);
            let tail: &[u16] = match li { Some(i) => &file[i..], None => &file[file.len().saturating_sub(1)..] };
            if file != &file_up[..] && file[..file.len().min(8)].iter().chain(tail).any(|&c| (0x61..=0x7A).contains(&c)) { add_file(o, first, st, "warn", "chars", chars()); }
            for m in cad_name_issues(file) { add_file(o, first, st, "warn", "cad", m); }
        } else {
            // /^[A-Z0-9_\-]+(\.[A-Z0-9]+)?$/
            let ok_name = {
                let k = file_up.iter().position(|&c| !(az(c) || d(c) || c == 0x5F || c == 0x2D)).unwrap_or(file_up.len());
                k > 0 && (k == file_up.len() || (file_up[k] == 0x2E && file_up.len() > k + 1 && file_up[k + 1..].iter().all(|&c| az(c) || d(c))))
            };
            if file != &file_up[..] || !ok_name { add_file(o, first, st, "warn", "chars", chars()); }
            if !in_icon && base.len() > 8 && !index_base(base) { add_file(o, first, st, "warn", "len", w(&format!("ファイル名が 8 文字を超えています ({} 文字)", base.len()))); }
        }
        if reserved(base) { let mut m = w("ファイル名 "); m.extend_from_slice(file); m.extend(w(" は Windows の予約語です")); add_file(o, first, st, "error", "reserved", m); }
        if !in_icon && !in_org && ext.len() > 3 { let mut m = w("拡張子が 3 文字を超えています ("); m.extend_from_slice(ext); m.push(0x29); add_file(o, first, st, "warn", "ext", m); }
        // 管理ファイルに書かれていないファイル
        if (is_mgmt(p) && !f.data_xml.contains(&upper(p))) || eqs(ext, "DTD") || eqs(ext, "XSL") || in_icon { continue; }
        if segs.len() == 1 { add_file(o, first, st, "warn", "root", w("成果品の根に、管理ファイル・DTD 以外のファイルがあります")); continue; }
        let mut owner: Option<S> = None;
        let mut written = false;
        for i in (0..segs.len()).rev() {
            let mut fp = root.clone();
            for (j, s) in segs[..i].iter().enumerate() { if j > 0 { fp.push(0x2F); } fp.extend_from_slice(s); }
            if i > 0 { fp.push(0x2F); }
            let fu = upper(&fp);
            let Some(r) = f.referenced.get(&fu) else { continue };
            if i >= 1 && owner.is_none() { owner = Some(fu.clone()); }
            if r.contains(&file_up) { written = true; break; }
        }
        if let Some(ed) = f.editions.get(root) { let ru = upper(rel); if ed.files.iter().any(|x| eqs(&ru, x.0)) { continue; } }
        if let (Some(ow), false) = (owner, written) {
            let mut m = w("管理ファイル ("); m.extend_from_slice(base_of(&ow[..ow.len() - 1])); m.extend(w(".XML) に書かれていないファイルです"));
            add_file(o, first, st, "warn", "unlisted", m);
        }
    }
    for (dir, _, level, n) in &st.per_folder {
        if *n > MAX_PER_KIND { finding(o, first, dir, level, &w(&format!("(このフォルダのファイルに、同じ種類の指摘がほかに {} 件あります)", n - MAX_PER_KIND))); }
    }
    // 【変更 0.14101】ファイルの根は 1 度だけ調べる (根が多いと、根の数の 2 乗 × ファイル数の手間になっていた)
    let mut by_root: HashMap<&S, Vec<&S>> = HashMap::new();
    for p in files { if let Some(r) = root_of(roots, p) { by_root.entry(r).or_default().push(p); } }
    for root in roots {
        let mine: Vec<&S> = by_root.remove(root).unwrap_or_default();
        folder_contents(root, &mine, f.editions.get(root), known, o, first);
    }
    true
}
/// /^INDEX_[A-Z]{1,2}$/
fn index_base(b: &[u16]) -> bool { (b.len() == 7 || b.len() == 8) && starts(b, "INDEX_") && b[6..].iter().all(|&c| az(c)) }

const OWN_XML: [&str; 11] = ["MEET", "PLAN", "PHOTO", "DRAWING", "DRAWINGF", "OTHRS", "REPORT", "BORING", "SURVEY", "REGISTER", "OPENREP"];
const ARCHIVE_EXT: [&str; 11] = [".ZIP", ".LZH", ".LHA", ".7Z", ".RAR", ".GZ", ".TGZ", ".TAR", ".CAB", ".ISO", ".UDF"];
/// フォルダの構成 (決まったフォルダ・ファイル名・書庫の有無・版の違い)
fn folder_contents(root: &[u16], files: &[&S], ed: Option<&Ed>, known: &HashSet<S>, o: &mut String, first: &mut bool) {
    let rel: Vec<(&S, S)> = files.iter().map(|p| (*p, upper(&p[root.len()..]))).collect();
    let mut tops: Vec<S> = Vec::new();
    let mut by_top: HashMap<S, Vec<usize>> = HashMap::new();
    for (i, (_, r)) in rel.iter().enumerate() {
        let Some(k) = r.iter().position(|&c| c == 0x2F) else { continue };
        let t = r[..k].to_vec();
        by_top.entry(t.clone()).or_insert_with(|| { tops.push(t.clone()); Vec::new() }).push(i);
    }
    let at = |t: &[u16]| { let mut v = root.to_vec(); v.extend_from_slice(t); v };
    if let Some(ed) = ed {
        for t in &tops {
            if !known.contains(t) || ed.folders.iter().any(|f| eqs(t, f)) { continue; }
            let mut q = at(t); q.push(0x2F);
            if eqs(t, "PHOTO") && ed.folders.contains(&"MEET") {
                finding(o, first, &q, "info", &w(&format!("フォルダ PHOTO は {} の工事完成図書の要領のフォルダ構成にはありません (写真管理基準に沿って工事写真を同じ媒体で納めているのなら問題ありません)", ed.label)));
            } else {
                let mut m = w("フォルダ "); m.extend_from_slice(t); m.extend(w(&format!(" は {} の要領のフォルダ構成にありません", ed.label)));
                finding(o, first, &q, "warn", &m);
            }
        }
        for (path, what) in ed.files { if !rel.iter().any(|x| eqs(&x.1, path)) { finding(o, first, root, "warn", &w(&format!("{} の要領で決まった {} ({}) がありません", ed.label, what, path))); } }
        if ed.names {
            for (p, r) in &rel {
                if !starts(r, "BIMCIM/") { continue; }
                let b = base_of(r);
                let dd = |s: &[u16]| s.len() == 2 && s.iter().all(|&c| d(c));
                if starts(b, "BIMCIMPLA") && !(b.len() == 18 && dd(&b[9..11]) && b[11] == 0x5F && dd(&b[12..14]) && ends(b, ".PDF")) {
                    finding(o, first, p, "warn", &w(&format!("BIM/CIM 実施計画書の名前が {} の要領の決まり (BIMCIMPLAnn_mm.PDF) と違います", ed.label)));
                } else if starts(b, "BIMCIMREP") && !(b.len() == 16 && b[9] == 0x5F && dd(&b[10..12]) && ends(b, ".PDF")) {
                    finding(o, first, p, "warn", &w(&format!("BIM/CIM 実施報告書の名前が {} の要領の決まり (BIMCIMREP_mm.PDF) と違います", ed.label)));
                }
            }
        }
    }
    for t in &tops {
        let in_t: Vec<&(&S, S)> = by_top[t].iter().map(|&i| &rel[i]).collect();
        let mut q = at(t); q.push(0x2F);
        if OWN_XML.iter().any(|x| eqs(t, x)) {
            let mut own = t.clone(); own.push(0x2F); own.extend_from_slice(t); own.extend(w(".XML"));
            if !in_t.iter().any(|x| x.1 == own) && in_t.iter().any(|x| !ends_any(&x.1, &[".DTD", ".XSL"])) {
                let mut m = w("フォルダ "); m.extend_from_slice(t); m.extend(w(" に管理ファイル ")); m.extend_from_slice(t); m.extend(w(".XML がありません"));
                finding(o, first, &q, "warn", &m);
            }
        }
        if eqs(t, "PHOTO") {
            let pic: Vec<_> = in_t.iter().filter(|x| starts(&x.1, "PHOTO/PIC/")).collect();
            let dra: Vec<_> = in_t.iter().filter(|x| starts(&x.1, "PHOTO/DRA/")).collect();
            if pic.is_empty() { finding(o, first, &q, "warn", &w("PHOTO/PIC に写真が 1 枚もありません")); }
            let bad_pic: Vec<_> = pic.iter().filter(|x| !ends_any(&x.1, &[".JPG", ".JPEG"])).collect();
            let bad_dra: Vec<_> = dra.iter().filter(|x| !ends_any(&x.1, &[".JPG", ".JPEG", ".TIF", ".TIFF"])).collect();
            let names = |v: &[&&&(&S, S)]| { let mut m = S::new(); for (i, x) in v.iter().take(3).enumerate() { if i > 0 { m.extend(w("・")); } m.extend_from_slice(base_of(x.0)); } if v.len() > 3 { m.extend(w(" ほか")); } m };
            if !bad_pic.is_empty() { let mut m = w(&format!("PHOTO/PIC に JPEG でないファイルが {} 個あります (", bad_pic.len())); m.extend(names(&bad_pic)); m.push(0x29); finding(o, first, &at(&w("PHOTO/PIC/")), "warn", &m); }
            if !bad_dra.is_empty() { let mut m = w(&format!("PHOTO/DRA に JPEG・TIFF でない参考図が {} 個あります (", bad_dra.len())); m.extend(names(&bad_dra)); m.push(0x29); finding(o, first, &at(&w("PHOTO/DRA/")), "warn", &m); }
        }
        if (eqs(t, "DRAWINGF") || eqs(t, "DRAWING")) && !in_t.iter().any(|x| ends_any(&x.1, &[".P21", ".SFC", ".P2Z", ".SFZ"])) {
            let mut m = w("フォルダ "); m.extend_from_slice(t); m.extend(w(" に図面 (SXF の P21・SFC・P2Z・SFZ) が 1 つもありません"));
            finding(o, first, &q, "warn", &m);
        }
    }
    let arch: Vec<&(&S, S)> = rel.iter().filter(|x| ends_any(&x.1, &ARCHIVE_EXT)).collect();
    for x in arch.iter().take(MAX_PER_KIND) { let mut m = w("書庫 ("); m.extend_from_slice(ext_of(&x.1)); m.extend(w(") のまま納められています")); finding(o, first, x.0, "warn", &m); }
    if arch.len() > MAX_PER_KIND { finding(o, first, root, "warn", &w(&format!("(書庫のまま納められたファイルが、ほかに {} 個あります)", arch.len() - MAX_PER_KIND))); }
}
