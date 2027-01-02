// 【追加 0.10751】.ppt の骨組み: 現在の利用者 → UserEdit の鎖 → 持続オブジェクトの表 → 文書 → スライドの一覧 ([MS-PPT] 2.1.2・2.3)。
// 2 つの JS の部品が読めたものは読めるように、どこかが壊れていたら次の手に落とす:
//   1. Current User の offsetToCurrentEdit から UserEdit の鎖をたどる (輪・範囲の外は打ち切る)
//   2. 1 が使えなければ、流れの頭から一番上の記録を順になめ、最後の UserEdit から鎖をたどる
//   3. それでも文書が見つからなければ、なめた中の最後の文書の入れ物と、スライドの入れ物を並びの順に使う
// スライドの一覧の持続オブジェクトが表に無い・種類が違うときは、そのスライドを飛ばす。
use crate::crypt;
use crate::rec::*;
use std::collections::{HashMap, HashSet};

pub struct Doc {
    pub s: Vec<u8>,                     // PowerPoint Document の流れ (暗号は解いたもの)
    pub pics: Vec<u8>,                  // 【追加 0.10753】Pictures の流れ (図の BLIP が並ぶ。暗号は解いたもの)
    pub persist: HashMap<u32, usize>,   // 持続オブジェクトの番号 → 流れの中の位置
    pub doc: Option<Rec>,
    pub w: i32, pub h: i32,             // スライドの大きさ (マスター単位、576 で 1 インチ)
    pub slides: Vec<SlideRef>,
    pub masters: Vec<SlideRef>,
    pub notes: usize,
    pub mode: &'static str,
    pub encrypted: bool,
    pub diag: Vec<String>,
}
#[derive(Clone)]
pub struct SlideRef { pub id: u32, pub persist: u32, pub rec: Option<Rec>, pub master: u32, pub outline: Vec<Vec<Rec>> }   // スライド 1 枚の参照 (番号・置き場の番号・記録・マスター・アウトラインの文字)

pub enum OpenErr { NoStream, NoSlides, EmptyTemplate, Password, WrongPassword, BadCrypt, NotCfb }   // 開けなかった理由
impl OpenErr {
    pub fn code(&self) -> &'static str {   // 画面の側に渡す誤りの名前
        match self { OpenErr::NoStream => "no_stream", OpenErr::NoSlides => "no_slides", OpenErr::EmptyTemplate => "empty_template", OpenErr::Password => "password",
            OpenErr::WrongPassword => "wrong_password", OpenErr::BadCrypt => "bad_crypt", OpenErr::NotCfb => "not_cfb" }
    }
}

struct Edit { doc_ref: u32, crypt_ref: u32, dirs: Vec<usize>, last: u32 }
fn user_edit(s: &[u8], off: usize) -> Option<Edit> {   // 保存 1 回分の記録 (UserEditAtom) を読む
    let r = rec_at(s, off)?;
    if r.typ != RT_USER_EDIT_ATOM || r.len() < 28 { return None; }
    let p = r.start;
    Some(Edit { last: u32le(s, p + 8), dirs: vec![u32le(s, p + 12) as usize], doc_ref: u32le(s, p + 16),
        crypt_ref: if r.len() >= 32 { u32le(s, p + 28) } else { 0 } })
}
/// 持続オブジェクトの表 (PersistDirectoryAtom) を読む。over: 前の値を書き換える (並びの順に読むとき)
fn read_dir(s: &[u8], r: &Rec, map: &mut HashMap<u32, usize>, over: bool) {
    let mut p = r.start;
    while p + 4 <= r.end {
        let v = u32le(s, p);
        let (id0, cnt) = (v & 0xFFFFF, (v >> 20) as usize);
        p += 4;
        for k in 0..cnt {
            if p + 4 > r.end { break; }
            let off = u32le(s, p) as usize;
            if over { map.insert(id0 + k as u32, off); } else { map.entry(id0 + k as u32).or_insert(off); }
            p += 4;
        }
    }
}
/// UserEdit の鎖をたどって表を作る (新しい編集の値が勝つ)。読めた UserEdit の数を返す
fn chain(s: &[u8], first: usize, map: &mut HashMap<u32, usize>, head: &mut Option<Edit>) -> usize {
    let mut seen = HashSet::new();
    let mut off = first;
    let mut n = 0;
    while off != 0 || n == 0 {
        if !seen.insert(off) || seen.len() > 4096 { break; }
        let Some(e) = user_edit(s, off) else { break };
        n += 1;
        for &dp in &e.dirs {
            let Some(r) = rec_at(s, dp) else { continue };
            if r.typ == RT_PERSIST_DIRECTORY_ATOM { read_dir(s, &r, map, false); }
        }
        let last = e.last as usize;
        if head.is_none() { *head = Some(e); }
        if last == 0 { break; }
        off = last;
    }
    n
}
/// 流れの頭から一番上の記録をなめる (位置と種類)
fn scan(s: &[u8]) -> Vec<Rec> {
    let mut out = Vec::new();
    let mut p = 0;
    while let Some(r) = rec_at(s, p) {
        if r.ver > 0xF || (r.ver != 0xF && r.typ < 0x03E8 && r.typ != 0) { /* 種類の外でも長さで進む */ }
        out.push(r);
        if r.cut || out.len() > 1_000_000 { break; }
        p = r.end;
    }
    out
}

/// SlideListWithText の文字の組: TextHeaderAtom で始まり、次の TextHeaderAtom までの記録
fn push_outline(o: &mut Vec<Vec<Rec>>, r: Rec) {
    if r.typ == crate::text::RT_TEXT_HEADER || o.is_empty() { o.push(vec![]); }
    o.last_mut().unwrap().push(r);
}
/// 入れ物の中を深さ depth まで探す (最初の 1 つ)
pub fn find_deep(s: &[u8], r: &Rec, typ: u16, inst: Option<u16>, depth: u32) -> Option<Rec> {
    for k in kids(s, r) {
        if k.typ == typ && inst.is_none_or(|i| i == k.inst) { return Some(k); }
        if k.ver == 0xF && depth > 0 && let Some(x) = find_deep(s, &k, typ, inst, depth - 1) { return Some(x); }
    }
    None
}
type Lists = (Vec<SlideRef>, Vec<SlideRef>, usize);   // スライドの並び・マスターの並び・ノートの数
/// 文書の SlideListWithText (0 = スライド、1 = マスター、2 = ノート) を持続オブジェクトの表で引く。引けなかった数も返す
fn slide_lists(s: &[u8], dr: &Rec, map: &HashMap<u32, usize>) -> (Lists, usize) {
    let mut out: Lists = (vec![], vec![], 0);
    let mut miss = 0;
    for l in kids(s, dr).filter(|k| k.typ == RT_SLIDE_LIST_WITH_TEXT) {
        let mut cur: Option<usize> = None;   // 今のスライド (out.0 の番号)。文字の組はそのスライドの outline に入る
        for a in kids(s, &l) {
            if a.typ != RT_SLIDE_PERSIST_ATOM {
                if l.inst == 0 && let Some(c) = cur { push_outline(&mut out.0[c].outline, a); }
                continue;
            }
            cur = None;
            if a.len() < 16 { continue; }
            let pref = u32le(s, a.start);
            let id = u32le(s, a.start + 12);
            let want: &[u16] = match l.inst { 0 => &[RT_SLIDE], 1 => &[RT_MAIN_MASTER, RT_SLIDE], _ => &[RT_NOTES] };
            let Some(r) = map.get(&pref).and_then(|&off| rec_at(s, off)).filter(|r| want.contains(&r.typ)) else {
                miss += 1;
                // スライドの入れ物が引けなくても、一覧の文字の組があれば文字だけのスライドにする (組が無ければ後で外す)
                if l.inst == 0 { out.0.push(SlideRef { id, persist: pref, rec: None, master: 0, outline: vec![] }); cur = Some(out.0.len() - 1); }
                continue
            };
            let master = if r.typ == RT_SLIDE { kid(s, &r, RT_SLIDE_ATOM).map_or(0, |sa| u32le(s, sa.start + 12)) } else { 0 };
            let sr = SlideRef { id, persist: pref, rec: Some(r), master, outline: vec![] };
            match l.inst { 0 => { out.0.push(sr); cur = Some(out.0.len() - 1); } 1 => out.1.push(sr), _ => out.2 += 1 }
        }
    }
    (out, miss)
}

pub fn open(file: &[u8], password: Option<&str>) -> Result<Doc, OpenErr> {   // ppt を開く (暗号化されていれば解く)
    let cfb = crate::cfb::Cfb::open(file).map_err(|_| OpenErr::NotCfb)?;
    let mut s = cfb.stream("PowerPoint Document").ok_or(OpenErr::NoStream)?;
    if s.len() < 8 { return Err(OpenErr::NoStream); }
    let mut diag = Vec::new();
    let mut map = HashMap::new();
    let mut head: Option<Edit> = None;
    let mut mode = "chain";
    // 1. Current User
    let cu = cfb.stream("Current User").unwrap_or_default();
    let mut cu_ok = false;
    if let Some(r) = rec_at(&cu, 0)
        && r.typ == RT_CURRENT_USER_ATOM && r.len() >= 12 {
            let off = u32le(&cu, r.start + 8) as usize;
            if chain(&s, off, &mut map, &mut head) > 0 { cu_ok = true; } else { diag.push("current_user_edit".into()); }
        }
    let top = scan(&s);
    // 2. 一番上の記録をなめて最後の UserEdit から
    if !cu_ok || head.as_ref().is_none_or(|h| !map.contains_key(&h.doc_ref)) {
        map.clear(); head = None;
        if let Some(last) = top.iter().rev().find(|r| r.typ == RT_USER_EDIT_ATOM) {
            mode = "scan";
            chain(&s, last.pos, &mut map, &mut head);
        }
    }
    // 2'. 鎖が使えなければ、流れの中の持続オブジェクトの表を並びの順に全部読む (後の表が勝つ。増分の保存は後ろに足されるため)
    if head.as_ref().is_none_or(|h| !map.contains_key(&h.doc_ref)) {
        let mut all = HashMap::new();
        for r in top.iter().filter(|r| r.typ == RT_PERSIST_DIRECTORY_ATOM) { read_dir(&s, r, &mut all, true); }
        if !all.is_empty() { map = all; mode = "dirs"; }
    }
    // 暗号
    let mut encrypted = false;
    let mut pics = cfb.stream("Pictures").unwrap_or_default();
    if let Some(h) = head.as_ref()
        && h.crypt_ref != 0
            && let Some(&cp) = map.get(&h.crypt_ref)
                && let Some(r) = rec_at(&s, cp)
                    && r.typ == RT_CRYPT_SESSION10 {
                        encrypted = true;
                        let info = s[r.start..r.end].to_vec();
                        let key = match crypt::open(&info, password.unwrap_or(crypt::DEFAULT_PASSWORD)) {
                            crypt::Info::Ok(k) => k,
                            crypt::Info::Wrong => return Err(if password.is_some() { OpenErr::WrongPassword } else { OpenErr::Password }),
                            crypt::Info::Bad => return Err(OpenErr::BadCrypt),
                        };
                        decrypt_pictures(&key, &mut pics);
                        let skip: HashSet<usize> = [cp].into_iter().collect();
                        let mut objs: Vec<(u32, usize)> = map.iter().map(|(&k, &v)| (k, v)).filter(|(_, v)| !skip.contains(v)).collect();
                        objs.sort();
                        let mut work = 0usize;
                        for (id, off) in objs {
                            if off + 8 > s.len() { continue; }
                            if work > s.len().saturating_mul(4) { break; }   // 【追加】重なる参照を大量に並べた細工で 2 乗にならないように
                            let mut rc = key.block(id);
                            let mut hd = [0u8; 8];
                            hd.copy_from_slice(&s[off..off + 8]);
                            rc.apply(&mut hd);
                            let len = u32::from_le_bytes([hd[4], hd[5], hd[6], hd[7]]) as usize;
                            s[off..off + 8].copy_from_slice(&hd);
                            let end = (off + 8).saturating_add(len).min(s.len());
                            rc.apply(&mut s[off + 8..end]);
                            work = work.saturating_add(end - off);
                        }
                    }
    // 文書
    let mut doc = head.as_ref().and_then(|h| map.get(&h.doc_ref)).and_then(|&p| rec_at(&s, p)).filter(|r| r.typ == RT_DOCUMENT);
    let top = if encrypted { scan(&s) } else { top };
    if doc.is_none() {
        let pointed: HashSet<usize> = map.values().copied().collect();
        doc = top.iter().rev().find(|r| r.typ == RT_DOCUMENT && pointed.contains(&r.pos)).copied();
        if doc.is_some() { diag.push("doc_by_dirs".into()); }
    }
    if doc.is_none() {
        doc = top.iter().rev().find(|r| r.typ == RT_DOCUMENT).copied();
        if doc.is_some() { mode = "direct"; diag.push("doc_by_scan".into()); }
    }
    let mut d = Doc { s: vec![], pics: vec![], persist: HashMap::new(), doc, w: 5760, h: 4320, slides: vec![], masters: vec![], notes: 0, mode, encrypted, diag };
    if let Some(dr) = doc {
        let s = &s;
        if let Some(a) = kid(s, &dr, RT_DOCUMENT_ATOM) {
            let (w, h) = (i32le(s, a.start), i32le(s, a.start + 4));
            if w > 0 && h > 0 && w < 1_000_000 && h < 1_000_000 { d.w = w; d.h = h; }
        }
        let (mut lists, mut miss) = slide_lists(s, &dr, &map);
        if miss > 0 && mode != "dirs" {
            // 鎖の表に無い・種類の違う持続オブジェクトがあれば、流れの中の表を全部読んだもので引き直し、多く引けた方を使う
            let mut all = HashMap::new();
            for r in top.iter().filter(|r| r.typ == RT_PERSIST_DIRECTORY_ATOM) { read_dir(s, r, &mut all, true); }
            let (l2, m2) = slide_lists(s, &dr, &all);
            let found = |l: &Lists| l.0.iter().filter(|x| x.rec.is_some()).count();
            if found(&l2) > found(&lists) { d.diag.push(format!("dirs_retry {miss}")); lists = l2; miss = m2; map = all; d.mode = "dirs"; }
        }
        if miss > 0 { d.diag.push(format!("persist_missing {miss}")); }
        (d.slides, d.masters, d.notes) = lists;
        d.slides.retain(|x| x.rec.is_some() || !x.outline.is_empty());
    }
    d.persist = map;
    if d.slides.iter().all(|x| x.rec.is_none()) {
        // 3. スライドの一覧が使えなければ (引けたスライドが 1 枚も無ければ)、なめた中のスライドの入れ物を並びの順に。
        //    タイトルのマスターもスライドの入れ物 (0x03EE) なので、マスターに使ったものは除く
        let mut ids: HashSet<usize> = d.masters.iter().filter_map(|m| m.rec.map(|r| r.pos)).collect();
        let mut got = vec![];
        for r in top.iter().filter(|r| r.typ == RT_SLIDE) {
            if !ids.insert(r.pos) { continue; }
            let master = kid(&s, r, RT_SLIDE_ATOM).map_or(0, |sa| u32le(&s, sa.start + 12));
            got.push(SlideRef { id: 0, persist: 0, rec: Some(*r), master, outline: vec![] });
        }
        if !got.is_empty() { d.slides = got; d.mode = "direct"; d.diag.push("slides_by_scan".into()); }
        else if !d.slides.is_empty() { d.mode = "outline"; d.diag.push("slides_by_outline".into()); }
    }
    if d.slides.is_empty() {
        // 4. スライドの入れ物も無ければ、SlideListWithText (スライドの一覧) の文字だけのスライドにする (@web-ppt/core と同じ)
        let whole = Rec { ver: 0xF, inst: 0, typ: 0, pos: 0, start: 0, end: s.len(), cut: false };
        if let Some(l) = find_deep(&s, &whole, RT_SLIDE_LIST_WITH_TEXT, Some(0), 4) {
            for a in kids(&s, &l) {
                if a.typ == RT_SLIDE_PERSIST_ATOM { d.slides.push(SlideRef { id: if a.len() >= 16 { u32le(&s, a.start + 12) } else { 0 }, persist: 0, rec: None, master: 0, outline: vec![] }); }
                else if let Some(last) = d.slides.last_mut() { push_outline(&mut last.outline, a); }
            }
            if !d.slides.is_empty() { d.mode = "outline"; d.diag.push("slides_by_outline".into()); }
        }
    }
    if d.slides.is_empty() { return Err(if d.masters.is_empty() { OpenErr::NoSlides } else { OpenErr::EmptyTemplate }); }   // マスターだけがあるのはスライドの無いひな形
    d.s = s;
    d.pics = pics;
    Ok(d)
}
/// 【追加 0.10753】Pictures の流れの暗号を解く。記録 (BLIP・FBSE) ごとに、区切り (頭 8・UID 16・FBSE の欄・メタファイルの頭の欄・
/// 画像の印 1・残りの中身) のたびにブロック 0 の鍵で解き直す ([MS-PPT] の暗号の節と POI の decryptPicture と同じ)
fn decrypt_pictures(key: &crypt::Key, p: &mut [u8]) {
    fn seg(key: &crypt::Key, p: &mut [u8], at: &mut usize, n: usize) -> bool {   // 画像の流れの中の n バイトを解いて進む
        let e = at.saturating_add(n).min(p.len());
        if *at >= e { return false; }
        key.block(0).apply(&mut p[*at..e]);
        *at = e;
        true
    }
    let mut off = 0usize;
    while off + 8 <= p.len() {
        let mut at = off;
        seg(key, p, &mut at, 8);
        let mut inst = (u16le(p, off) >> 4) as u16;
        let mut typ = u16le(p, off + 2) as u16;
        let len = u32le(p, off + 4) as usize;
        if !(0xF007..=0xF117).contains(&typ) { break; }   // 解けた頭が図の記録でなければ止める
        let end = (off + 8).saturating_add(len).min(p.len());
        if typ == 0xF007 {
            for n in [1, 1, 16, 2, 4, 4, 4, 1, 1, 1, 1] { seg(key, p, &mut at, n); }
            let name = if at >= 3 && at <= p.len() { p[at - 3] as usize } else { 0 };
            seg(key, p, &mut at, name);
            if at + 8 > end { off = end.max(off + 8); continue; }
            let h = at;
            seg(key, p, &mut at, 8);
            inst = (u16le(p, h) >> 4) as u16;
            typ = u16le(p, h + 2) as u16;
        }
        let two = matches!(inst, 0x217 | 0x3D5 | 0x46B | 0x543 | 0x6E1 | 0x6E3 | 0x6E5 | 0x7A9);
        for _ in 0..if two { 2 } else { 1 } { seg(key, p, &mut at, 16); }
        if matches!(typ, 0xF01A..=0xF01C) { for n in [4, 16, 8, 4, 1, 1] { seg(key, p, &mut at, n); } } else { seg(key, p, &mut at, 1); }
        if at < end { let n = end - at; seg(key, p, &mut at, n); }
        off = end.max(off + 8);
    }
}
