// 【追加 0.10801】.ppt の骨組み: 現在の利用者 → UserEdit の鎖 → 持続オブジェクトの表 → 文書 → スライドの一覧 ([MS-PPT] 2.1.2・2.3)。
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
pub struct SlideRef { pub id: u32, pub persist: u32, pub rec: Rec, pub master: u32 }

pub enum OpenErr { NoStream, NoSlides, Password, WrongPassword, BadCrypt, NotCfb }
impl OpenErr {
    pub fn code(&self) -> &'static str {
        match self { OpenErr::NoStream => "no_stream", OpenErr::NoSlides => "no_slides", OpenErr::Password => "password",
            OpenErr::WrongPassword => "wrong_password", OpenErr::BadCrypt => "bad_crypt", OpenErr::NotCfb => "not_cfb" }
    }
}

struct Edit { doc_ref: u32, crypt_ref: u32, dirs: Vec<usize>, last: u32 }
fn user_edit(s: &[u8], off: usize) -> Option<Edit> {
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

type Lists = (Vec<SlideRef>, Vec<SlideRef>, usize);
/// 文書の SlideListWithText (0 = スライド、1 = マスター、2 = ノート) を持続オブジェクトの表で引く。引けなかった数も返す
fn slide_lists(s: &[u8], dr: &Rec, map: &HashMap<u32, usize>) -> (Lists, usize) {
    let mut out: Lists = (vec![], vec![], 0);
    let mut miss = 0;
    for l in kids(s, dr).filter(|k| k.typ == RT_SLIDE_LIST_WITH_TEXT) {
        for a in kids(s, &l).filter(|k| k.typ == RT_SLIDE_PERSIST_ATOM && k.len() >= 16) {
            let pref = u32le(s, a.start);
            let id = u32le(s, a.start + 12);
            let want: &[u16] = match l.inst { 0 => &[RT_SLIDE], 1 => &[RT_MAIN_MASTER, RT_SLIDE], _ => &[RT_NOTES] };
            let Some(r) = map.get(&pref).and_then(|&off| rec_at(s, off)).filter(|r| want.contains(&r.typ)) else { miss += 1; continue };
            let master = if r.typ == RT_SLIDE { kid(s, &r, RT_SLIDE_ATOM).map_or(0, |sa| u32le(s, sa.start + 12)) } else { 0 };
            let sr = SlideRef { id, persist: pref, rec: r, master };
            match l.inst { 0 => out.0.push(sr), 1 => out.1.push(sr), _ => out.2 += 1 }
        }
    }
    (out, miss)
}

pub fn open(file: &[u8], password: Option<&str>) -> Result<Doc, OpenErr> {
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
    if let Some(r) = rec_at(&cu, 0) {
        if r.typ == RT_CURRENT_USER_ATOM && r.len() >= 12 {
            let off = u32le(&cu, r.start + 8) as usize;
            if chain(&s, off, &mut map, &mut head) > 0 { cu_ok = true; } else { diag.push("current_user_edit".into()); }
        }
    }
    let top = scan(&s);
    // 2. 一番上の記録をなめて最後の UserEdit から
    if !cu_ok || head.as_ref().map_or(true, |h| !map.contains_key(&h.doc_ref)) {
        map.clear(); head = None;
        if let Some(last) = top.iter().rev().find(|r| r.typ == RT_USER_EDIT_ATOM) {
            mode = "scan";
            chain(&s, last.pos, &mut map, &mut head);
        }
    }
    // 2'. 鎖が使えなければ、流れの中の持続オブジェクトの表を並びの順に全部読む (後の表が勝つ。増分の保存は後ろに足されるため)
    if head.as_ref().map_or(true, |h| !map.contains_key(&h.doc_ref)) {
        let mut all = HashMap::new();
        for r in top.iter().filter(|r| r.typ == RT_PERSIST_DIRECTORY_ATOM) { read_dir(&s, r, &mut all, true); }
        if !all.is_empty() { map = all; mode = "dirs"; }
    }
    // 暗号
    let mut encrypted = false;
    if let Some(h) = head.as_ref() {
        if h.crypt_ref != 0 {
            if let Some(&cp) = map.get(&h.crypt_ref) {
                if let Some(r) = rec_at(&s, cp) {
                    if r.typ == RT_CRYPT_SESSION10 {
                        encrypted = true;
                        let info = s[r.start..r.end].to_vec();
                        let key = match crypt::open(&info, password.unwrap_or(crypt::DEFAULT_PASSWORD)) {
                            crypt::Info::Ok(k) => k,
                            crypt::Info::Wrong => return Err(if password.is_some() { OpenErr::WrongPassword } else { OpenErr::Password }),
                            crypt::Info::Bad => return Err(OpenErr::BadCrypt),
                        };
                        let skip: HashSet<usize> = [cp].into_iter().collect();
                        let mut objs: Vec<(u32, usize)> = map.iter().map(|(&k, &v)| (k, v)).filter(|(_, v)| !skip.contains(v)).collect();
                        objs.sort();
                        for (id, off) in objs {
                            if off + 8 > s.len() { continue; }
                            let mut rc = key.block(id);
                            let mut hd = [0u8; 8];
                            hd.copy_from_slice(&s[off..off + 8]);
                            rc.apply(&mut hd);
                            let len = u32::from_le_bytes([hd[4], hd[5], hd[6], hd[7]]) as usize;
                            s[off..off + 8].copy_from_slice(&hd);
                            let end = (off + 8).saturating_add(len).min(s.len());
                            rc.apply(&mut s[off + 8..end]);
                        }
                    }
                }
            }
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
    let mut d = Doc { s: vec![], persist: HashMap::new(), doc, w: 5760, h: 4320, slides: vec![], masters: vec![], notes: 0, mode, encrypted, diag };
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
            if l2.0.len() > lists.0.len() { d.diag.push(format!("dirs_retry {}", miss)); lists = l2; miss = m2; map = all; d.mode = "dirs"; }
        }
        if miss > 0 { d.diag.push(format!("persist_missing {}", miss)); }
        (d.slides, d.masters, d.notes) = lists;
    }
    d.persist = map;
    if d.slides.is_empty() {
        // 3. スライドの一覧が使えなければ、なめた中のスライドの入れ物を並びの順に
        let mut ids = HashSet::new();
        for r in top.iter().filter(|r| r.typ == RT_SLIDE) {
            if !ids.insert(r.pos) { continue; }
            let master = kid(&s, r, RT_SLIDE_ATOM).map_or(0, |sa| u32le(&s, sa.start + 12));
            d.slides.push(SlideRef { id: 0, persist: 0, rec: *r, master });
        }
        if !d.slides.is_empty() { d.mode = "direct"; d.diag.push("slides_by_scan".into()); }
    }
    if d.slides.is_empty() { return Err(OpenErr::NoSlides); }
    d.s = s;
    Ok(d)
}
