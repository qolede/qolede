// 【追加 0.13011】表示用ライブラリに渡す前の手直し。
//   ・輪郭の命令の配列 (pSegmentInfo、0x0146) の、塗りや線の扱いだけを指定する命令 (0xAA00〜0xAD00) を
//     「頂点 0 個の直線」(0x0000) にする。そのままだと、ライブラリは自由な形を外側の四角で描く。
// 【変更 0.13061】記録の大きさも変えるようにした (流れと複合文書を作り直し、記録の位置を指す値も書き直す)。
//   ・1 点 4 バイトの頂点の配列を 1 点 8 バイトに広げる (そのままだと外側の四角になる)。塗りのある閉じていない形には閉じる命令を足す。
//   ・ライブラリが断ったときだけ (rescue): 図形の DrawingML 版 (metroBlob) を外す。折れ線のコネクタと 1 点 4 バイトの自由な形が
//     両方ある用紙は、コネクタを自由な形にして、文字の折り返しを止める。コネクタも角度つきの濃淡も無い文書は、矢印と曲線・直線の
//     コネクタの調整値を外す。
// 【追加 0.13271】台形 (種類 8) は上の辺が長い形なので、同じ形の自由な形にする (ライブラリの台形は下の辺が長く、逆さになる)。
//   識別子を 2 つ持つ PNG (記録の版の印 0x6E1) は、識別子を 1 つにする (ライブラリは読めずに空白にする)。大きさは変えない。
// 【追加 0.13281】番号の形の欄が無い自動の番号は、算用数字とピリオド・始まり 1 の欄を足す (ライブラリは「•」にする)。
//   上付き・下付きの字はライブラリの変換が落とすので、段落の文字と範囲の控えを複合文書の後ろに付ける (【JSON】[長さ u32]"QDPS"。
//   表示用ライブラリの変換の入口 (src/common/lib-patches.mjs の PPT_SCRIPT) が外して、描く前の型に当てる)。
//   暗号化された文書は触らない。
use crate::cfb::Cfb;
use crate::rec::{kids, rec_at, u16le, u32le, Rec, RT_CURRENT_USER_ATOM, RT_PERSIST_DIRECTORY_ATOM, RT_SLIDE, RT_USER_EDIT_ATOM};
use crate::text::{body_from, text_json, Cf};
use std::collections::HashMap;
use std::fmt::Write as _;

const RT_SP: u16 = 0xF004;
const RT_FSP: u16 = 0xF00A;
const RT_OPT: u16 = 0xF00B;
const RT_FOPT: [u16; 3] = [RT_OPT, 0xF121, 0xF122];
const DEPTH: u32 = 32;
const RT_STYLE_PROP9: u16 = 0x0FAC;
const RT_TAG_BLOB: u16 = 0x138B;
const RT_TEXT_HEADER: u16 = 0x0F9F;

#[derive(Default, Clone, Copy)]
struct Ctx { rescue: bool, map: bool, arrows: bool }
struct Prop { op: u16, val: u32, data: Option<Vec<u8>> }

/// 手直しした複合文書。直す所が無ければ None
pub fn repair(file: &[u8], rescue: bool) -> Option<Vec<u8>> {
    let c = Cfb::open(file).ok()?;
    // CurrentUserAtom の headerToken が暗号化の印なら何もしない
    let mut user = c.stream("Current User");
    if user.as_ref().is_some_and(|u| u32le(u, 12) == 0xF3D1_C4DF) { return None; }
    let s = c.stream("PowerPoint Document")?;
    let mut seen = Seen::default();
    let mut p = 0;
    while let Some(r) = rec_at(&s, p) { scan(&s, &r, 0, &mut seen); p = r.end.max(p + 8); }
    let base = Ctx { rescue, map: false, arrows: rescue && !seen.bent && !seen.shade };
    let mut out: Vec<u8> = Vec::with_capacity(s.len());
    let mut moved: HashMap<usize, usize> = HashMap::new();
    let mut p = 0;
    while let Some(r) = rec_at(&s, p) {
        if r.cut { break; }
        let mut ctx = base;
        if rescue && r.typ == RT_SLIDE {
            let mut one = Seen::default();
            scan(&s, &r, 0, &mut one);
            ctx.map = one.bent && one.short;
        }
        moved.insert(p, out.len());
        rewrite(&s, &r, 0, ctx, &mut out);
        p = r.end.max(p + 8);
    }
    out.extend_from_slice(&s[p.min(s.len())..]);
    let mut pic = c.stream("Pictures");
    let pic_fixed = pic.as_mut().is_some_and(|p| one_uid_png(p));
    let marks = scripts(&s);
    if out == s && !pic_fixed { return marks.map(|m| trail(file.to_vec(), &m)); }
    if !pic_fixed && out.len() == s.len() && moved.iter().all(|(a, b)| a == b) {   // 大きさが変わらなければ、元の複合文書の中でその場で書き換える
        let (ssz, map) = c.sector_map("PowerPoint Document")?;
        let mut f = file.to_vec();
        for (at, (&a, &b)) in out.iter().zip(&s).enumerate() {
            if a != b { *f.get_mut(map.get(at / ssz)? + at % ssz)? = a; }
        }
        return Some(match marks { Some(m) => trail(f, &m), None => f });
    }
    {
        relocate(&mut out, &moved);
        if let Some(u) = user.as_mut()
            && u16le(u, 2) as u16 == RT_CURRENT_USER_ATOM { shift(u, 16, &moved); }
    }
    let mut streams = vec![("Current User", user.unwrap_or_default()), ("PowerPoint Document", out)];
    if let Some(pic) = pic { streams.insert(0, ("Pictures", pic)); }
    let f = write_cfb(streams)?;
    Some(match marks { Some(m) => trail(f, &m), None => f })
}

fn trail(mut f: Vec<u8>, json: &str) -> Vec<u8> {   // 上付き・下付きの控えを後ろに付ける
    f.extend_from_slice(json.as_bytes());
    f.extend_from_slice(&(json.len() as u32).to_le_bytes());
    f.extend_from_slice(b"QDPS");
    f
}

// 上付き・下付きのある段落: {"段落の文字": [[始め, 終わり, 行の高さに対する %], …]}。文字は行の区切り (0x0B) を除いて数える。無ければ None
fn scripts(s: &[u8]) -> Option<String> {
    let mut seen: HashMap<Vec<u16>, Vec<(usize, usize, i16)>> = HashMap::new();
    let mut p = 0;
    while let Some(r) = rec_at(s, p) { texts(s, &r, 0, &mut seen); p = r.end.max(p + 8); }
    if seen.is_empty() { return None; }
    let mut all: Vec<_> = seen.into_iter().collect();
    all.sort();
    let mut o = String::from("{");
    for (i, (t, v)) in all.iter().enumerate() {
        if i > 0 { o.push(','); }
        text_json(&mut o, t);
        o.push(':');
        o.push('[');
        for (j, (a, z, pos)) in v.iter().enumerate() { let _ = write!(o, "{}[{a},{z},{pos}]", if j > 0 { "," } else { "" }); }
        o.push(']');
    }
    o.push('}');
    Some(o)
}

fn texts(s: &[u8], r: &Rec, depth: u32, seen: &mut HashMap<Vec<u16>, Vec<(usize, usize, i16)>>) {   // 入れ物の中の文字の組を順にたどり、上付き・下付きのある段落を seen に控える
    if r.ver != 0xF || depth >= DEPTH || r.cut { return; }
    let ks: Vec<Rec> = kids(s, r).filter(|k| !k.cut).collect();
    let starts: Vec<usize> = (0..ks.len()).filter(|&i| ks[i].typ == RT_TEXT_HEADER).collect();
    for (n, &a) in starts.iter().enumerate() {
        let b = body_from(s, &ks[a..starts.get(n + 1).copied().unwrap_or(ks.len())]);
        marked(&b.text, &b.runs, seen);
    }
    for k in &ks { texts(s, k, depth + 1, seen); }
}

fn marked(text: &[u16], runs: &[(u32, Cf)], seen: &mut HashMap<Vec<u16>, Vec<(usize, usize, i16)>>) {   // 文字の組を段落に分け、上付き・下付きの範囲を段落の文字ごとに控える
    if runs.iter().all(|(_, cf)| cf.pos.unwrap_or(0) == 0) { return; }
    let mut at = 0usize;
    let pos: Vec<i16> = runs.iter().flat_map(|(n, cf)| {
        let k = (*n as usize).min(text.len().saturating_sub(at));
        at += k;
        std::iter::repeat_n(cf.pos.unwrap_or(0).clamp(-100, 100), k)
    }).collect();
    let mut start = 0;
    for para in text.split(|&c| c == 0x0D) {
        let (mut t, mut v): (Vec<u16>, Vec<(usize, usize, i16)>) = Default::default();
        for (i, &c) in para.iter().enumerate() {
            if c == 0x0B { continue; }
            let p = pos.get(start + i).copied().unwrap_or(0);
            if p != 0 {
                match v.last_mut() { Some(l) if l.1 == t.len() && l.2 == p => l.1 += 1, _ => v.push((t.len(), t.len() + 1, p)) }
            }
            t.push(c);
        }
        if !v.is_empty() { seen.insert(t, v); }
        start += para.len() + 1;
    }
}

// StyleTextProp9Atom: 自動の番号を使うのに番号の形の欄が無い組へ、形 3 (算用数字とピリオド)・始まり 1 を足す
fn schemes(d: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(d.len());
    let (mut done, mut p) = (0, 0);
    let u16_at = |p: usize| if p + 2 <= d.len() { u16le(d, p) } else { 0 };
    let u32_at = |p: usize| if p + 4 <= d.len() { u32le(d, p) } else { 0 };
    while p + 12 <= d.len() {
        let start = p;
        let m = u32_at(p);
        p += 4;
        if m & 0x80_0000 != 0 { p += 2; }
        let mut auto = false;
        if m & 0x200_0000 != 0 { auto = u16_at(p) == 1; p += 2; }
        let at = p;
        if m & 0x100_0000 != 0 { p += 4; }
        let cm = u32_at(p);
        p += 4;
        if cm & 0x10_0000 != 0 { p += 4; }
        let sm = u32_at(p);
        p += 4;
        for b in [0x1, 0x2, 0x4] { if sm & b != 0 { p += 2; } }
        if sm & 0x20 != 0 { p += 4; }
        if sm & 0x40 != 0 { p += 2; }
        if sm & 0x200 != 0 { p = p.saturating_add(4 + (u32_at(p) as usize).min(10_000) * 4); }
        if p > d.len() { break; }
        if auto && m & 0x100_0000 == 0 {
            out.extend_from_slice(&d[done..start]);
            out.extend_from_slice(&(m | 0x100_0000).to_le_bytes());
            out.extend_from_slice(&d[start + 4..at]);
            out.extend_from_slice(&[3, 0, 1, 0]);
            done = at;
        }
    }
    out.extend_from_slice(&d[done..]);
    out
}

// 識別子が 2 つの PNG の記録を、識別子 1 つの形にする。後ろの画像の位置が変わらないように、記録の長さは変えず末尾を 0 で埋める
fn one_uid_png(d: &mut [u8]) -> bool {
    let (mut p, mut done) = (0, false);
    while p + 8 <= d.len() {
        let (vi, typ, len) = (u16le(d, p) as u16, u16le(d, p + 2) as u16, u32le(d, p + 4) as usize);
        let Some(end) = (p + 8).checked_add(len).filter(|&e| e <= d.len()) else { break };
        if typ == 0xF01E && vi >> 4 == 0x6E1 && len > 33 {
            d[p..p + 2].copy_from_slice(&(vi & 0xF | 0x6E0 << 4).to_le_bytes());
            d.copy_within(p + 40..end, p + 24);
            d[end - 16..end].fill(0);
            done = true;
        }
        p = end;
    }
    done
}

#[derive(Default)]
struct Seen { bent: bool, short: bool, shade: bool }   // 折れ線のコネクタ・1 点 4 バイトの頂点・角度つきの濃淡 (fillType 7) があるか

fn scan(s: &[u8], r: &Rec, depth: u32, o: &mut Seen) {   // 記録の木をたどり、手直しに要る特徴があるかを調べる
    if r.typ == RT_FSP && r.inst == 33 { o.bent = true; }
    if RT_FOPT.contains(&r.typ) && r.ver == 3 {
        for q in props(s, r).unwrap_or_default() {
            if q.op & 0x3FFF == 0x0145 && q.data.as_ref().is_some_and(|d| short_points(d)) { o.short = true; }
            if q.op & 0x3FFF == 0x0180 && q.val == 7 { o.shade = true; }
        }
        return;
    }
    if r.ver == 0xF && depth < DEPTH {
        for k in kids(s, r) { scan(s, &k, depth + 1, o); }
    }
}

fn short_points(d: &[u8]) -> bool {   // 頂点の配列が 1 点 4 バイトで、点が全部そろっているか
    let n = u16le(d, 0) as usize;
    n > 0 && matches!(u16le(d, 4), 0xFFF0 | 4) && d.len() >= 6 + n * 4
}

// 属性の表を読む。長さが合わないときは None (触らない)
fn props(s: &[u8], r: &Rec) -> Option<Vec<Prop>> {
    let n = r.inst as usize;
    let mut data = r.start + n * 6;   // 複合の値は表の後ろに、表の順に並ぶ
    if data > r.end { return None; }
    let mut v = Vec::with_capacity(n);
    for i in 0..n {
        let at = r.start + i * 6;
        let (op, val) = (u16le(s, at) as u16, u32le(s, at + 2));
        let mut blob = None;
        if op & 0x8000 != 0 {
            let mut len = val as usize;
            // 頂点の配列の長さが見出し 6 バイトを含まない書き方は 6 を足して読む
            if op & 0x3FFF == 0x0145 && data + 6 <= r.end && u16le(s, data + 4) == 0xFFF0 && len == u16le(s, data) as usize * 4 && len > 0 { len += 6; }
            if len > r.end - data { return None; }
            blob = Some(s[data..data + len].to_vec());
            data += len;
        }
        v.push(Prop { op, val, data: blob });
    }
    if data < r.end { return None; }
    Some(v)
}

fn head(out: &mut Vec<u8>, ver_inst: u16, typ: u16, len: usize) {   // 記録の頭 (版と instance・種類・長さ) を書く
    out.extend_from_slice(&ver_inst.to_le_bytes());
    out.extend_from_slice(&typ.to_le_bytes());
    out.extend_from_slice(&(len as u32).to_le_bytes());
}

fn put_props(out: &mut Vec<u8>, typ: u16, v: &[Prop]) {   // 性質の表と複合の値を、1 つの記録として書く
    let len = v.len() * 6 + v.iter().map(|p| p.data.as_ref().map_or(0, |d| d.len())).sum::<usize>();
    head(out, 3 | (v.len() as u16) << 4, typ, len);
    for p in v {
        out.extend_from_slice(&p.op.to_le_bytes());
        // 長さが頂点の配列の見出しを含まない書き方のまま残る値は、元の数を書く
        let val = match &p.data { Some(d) if !(p.op & 0x3FFF == 0x0145 && u16le(d, 4) == 0xFFF0 && d.len() == p.val as usize + 6) => d.len() as u32, _ => p.val };
        out.extend_from_slice(&val.to_le_bytes());
    }
    for p in v { if let Some(d) = &p.data { out.extend_from_slice(d); } }
}

fn zero_hints(d: &mut [u8]) {   // 輪郭の命令のうち、塗りや線の扱いだけを指定するもの (0xAA00〜0xAD00) を「頂点 0 個の直線」にする
    if u16le(d, 4) != 2 { return; }
    for k in 0..u16le(d, 0) as usize {
        let q = 6 + k * 2;
        if q + 2 > d.len() { break; }
        if matches!(u16le(d, q), 0xAA00 | 0xAB00 | 0xAC00 | 0xAD00) { d[q] = 0; d[q + 1] = 0; }
    }
}

fn set(v: &mut Vec<Prop>, id: u16, val: u32, data: Option<Vec<u8>>) {   // 性質 id の値を入れる (あれば置き換え、無ければ番号の順の所に足す)
    let op = id | if data.is_some() { 0x8000 } else { 0 };
    let val = data.as_ref().map_or(val, |d| d.len() as u32);
    match v.iter().position(|p| p.op & 0x3FFF == id) {
        Some(i) => v[i] = Prop { op, val, data },
        None => { let i = v.iter().position(|p| p.op & 0x3FFF > id).unwrap_or(v.len()); v.insert(i, Prop { op, val, data }); }
    }
}
fn array(elem: u16, n: usize, body: &[u8]) -> Vec<u8> {   // 性質の配列の値 (数・数・要素の大きさ・中身) を作る
    let mut d = Vec::with_capacity(6 + body.len());
    for x in [n as u16, n as u16, elem] { d.extend_from_slice(&x.to_le_bytes()); }
    d.extend_from_slice(body);
    d
}

// 1 点 4 バイトの頂点を 8 バイトに広げる。広げたら true
fn widen(v: &mut [Prop]) -> bool {
    // 式の表に中身がある形は触らない (要素が 0 個の表を持つ形は多い)
    if v.iter().any(|p| p.op & 0x3FFF == 0x0156 && p.data.as_ref().is_some_and(|d| d.len() >= 6 && u16le(d, 0) >= 1)) { return false; }
    let Some(i) = v.iter().position(|p| p.op & 0x3FFF == 0x0145 && p.data.as_ref().is_some_and(|d| short_points(d))) else { return false };
    let d = v[i].data.take().unwrap_or_default();
    let n = u16le(&d, 0) as usize;
    let at = |k: usize| u16le(&d, 6 + k * 2) as u16 as i16 as i32;
    let body: Vec<u8> = (0..n * 2).flat_map(|k| at(k).to_le_bytes()).collect();
    let wide = array(8, n, &body);
    v[i].val = wide.len() as u32;
    v[i].data = Some(wide);
    true
}

// 塗りのある自由な形に閉じる命令を足す (表示用の部品は、閉じる命令の無い形を塗らない)。
// 元から 8 バイトの形は、枠線に余計な線が出ないときだけ (1 本の線で始点と終点が同じ、または枠線なし)
fn close(v: &mut [Prop], widened: bool) {
    let flag = |id: u16| v.iter().find(|p| p.op & 0x3FFF == id).map(|p| p.val);
    if flag(0x01BF).is_some_and(|f| f & 0x0010_0000 != 0 && f & 0x10 == 0) { return; }   // 塗りなし
    let no_line = flag(0x01FF).is_some_and(|f| f & 0x0008_0000 != 0 && f & 0x8 == 0);
    let same_ends = v.iter().find(|p| p.op & 0x3FFF == 0x0145).and_then(|p| p.data.as_ref()).is_some_and(|d| {
        if d.len() < 14 || u16le(d, 4) != 8 { return false; }
        let n = u16le(d, 0) as usize;
        n >= 3 && d.len() >= 6 + n * 8 && d[6..14] == d[6 + (n - 1) * 8..6 + n * 8]
    });
    let Some(seg) = v.iter_mut().find(|p| p.op & 0x3FFF == 0x0146) else { return };
    let Some(d) = seg.data.as_mut() else { return };
    if d.len() < 6 { return; }
    let n = u16le(d, 0) as usize;
    if u16le(d, 4) != 2 || n == 0 || d.len() < 6 + n * 2 { return; }
    let cmds: Vec<u16> = (0..n).map(|k| u16le(d, 6 + k * 2) as u16).collect();
    if cmds.iter().any(|c| c >> 13 == 3) || cmds[n - 1] >> 13 != 4 { return; }
    let one_line = cmds.iter().filter(|&&c| c >> 13 == 2).count() == 1;
    if !(widened || no_line || same_ends && one_line) { return; }
    d.splice(6 + (n - 1) * 2..6 + (n - 1) * 2, 0x6001u16.to_le_bytes());
    for q in [0, 2] { let m = (n + 1) as u16; d[q..q + 2].copy_from_slice(&m.to_le_bytes()); }
    seg.val = d.len() as u32;
}

// 直角に 1 回曲がる自由な形にする (左右・上下の反転は図形の旗のまま効く)
fn bend(v: &mut Vec<Prop>) {
    v.retain(|p| !(0x0147..=0x0150).contains(&(p.op & 0x3FFF)));
    for (id, x) in [(0x0140, 0), (0x0141, 0), (0x0142, 21600), (0x0143, 21600), (0x0144, 4)] { set(v, id, x, None); }
    let pts: Vec<u8> = [0i32, 0, 21600, 0, 21600, 21600].iter().flat_map(|x| x.to_le_bytes()).collect();
    set(v, 0x0145, 0, Some(array(8, 3, &pts)));
    let cmds: Vec<u8> = [0x4000u16, 0x0002, 0x8000].iter().flat_map(|x| x.to_le_bytes()).collect();
    set(v, 0x0146, 0, Some(array(2, 3, &cmds)));
    let fill = v.iter().find(|p| p.op & 0x3FFF == 0x01BF).map_or(0, |p| p.val);
    set(v, 0x01BF, (fill & !0x10) | 0x0010_0000, None);   // コネクタは塗らない
}

// 上の辺が長い台形 (調整値は下の辺の左右の引っ込み。既定 5400) を自由な形にする。反転は図形の旗のまま効く
fn trapezoid(v: &mut Vec<Prop>) {
    let a = v.iter().find(|p| p.op & 0x3FFF == 0x0147).map_or(5400, |p| (p.val as i32).clamp(0, 10800));
    v.retain(|p| !(0x0147..=0x0150).contains(&(p.op & 0x3FFF)) && p.op & 0x3FFF != 0x03A9);
    for (id, x) in [(0x0140, 0), (0x0141, 0), (0x0142, 21600), (0x0143, 21600), (0x0144, 4)] { set(v, id, x, None); }
    let pts: Vec<u8> = [0, 0, 21600, 0, 21600 - a, 21600, a, 21600].iter().flat_map(|x| x.to_le_bytes()).collect();
    set(v, 0x0145, 0, Some(array(8, 4, &pts)));
    let cmds: Vec<u8> = [0x4000u16, 0x0003, 0x6001, 0x8000].iter().flat_map(|x| x.to_le_bytes()).collect();
    set(v, 0x0146, 0, Some(array(2, 4, &cmds)));
}

// FOPT を書く。kind は図形の種類 (図形の外の表は None)
fn opt(s: &[u8], r: &Rec, kind: Option<u16>, ctx: Ctx, out: &mut Vec<u8>) {
    let Some(mut v) = props(s, r) else { out.extend_from_slice(&s[r.pos..r.end]); return };
    for p in v.iter_mut() {
        if p.op & 0x3FFF == 0x0146 && let Some(d) = p.data.as_mut() { zero_hints(d); }
    }
    let main = r.typ == RT_OPT;
    if let Some(kind) = kind {
        let widened = widen(&mut v);
        close(&mut v, widened);
        if ctx.rescue { v.retain(|p| p.op & 0x3FFF != 0x03A9); }
        if ctx.arrows {
            let drop: &[u16] = match kind { 13 | 67 => &[0x0148], 34 => &[0x0147], 32 => &[0x0147, 0x0148, 0x0149], _ => &[] };
            v.retain(|p| !drop.contains(&(p.op & 0x3FFF)));
        }
        if kind == 8 && main { trapezoid(&mut v); }
        if ctx.map && main {
            if kind == 33 { bend(&mut v); }
            if !v.iter().any(|p| p.op & 0x3FFF == 0x0085) { set(&mut v, 0x0085, 2, None); }
        }
    }
    put_props(out, r.typ, &v);
}

fn rewrite(s: &[u8], r: &Rec, depth: u32, ctx: Ctx, out: &mut Vec<u8>) {   // 記録を手直ししながら写し、入れ物の長さを書き直す
    if RT_FOPT.contains(&r.typ) && r.ver == 3 { opt(s, r, None, ctx, out); return; }
    if r.typ == RT_STYLE_PROP9 && !r.cut {
        let at = out.len();
        out.extend_from_slice(&s[r.pos..r.start]);
        out.extend_from_slice(&schemes(&s[r.start..r.end]));
        let len = (out.len() - at - 8) as u32;
        out[at + 4..at + 8].copy_from_slice(&len.to_le_bytes());
        return;
    }
    // 追加の情報の塊 (0x138B) の中も記録の並び
    if r.ver != 0xF && r.typ != RT_TAG_BLOB || depth >= DEPTH || r.cut { out.extend_from_slice(&s[r.pos..r.end]); return; }
    let at = out.len();
    out.extend_from_slice(&s[r.pos..r.start]);
    let kind = if r.typ == RT_SP { kids(s, r).find(|k| k.typ == RT_FSP).map(|k| k.inst) } else { None };
    let mut end = r.start;
    // 台形は、性質の表が読める時だけ自由な形にする (読めないまま種類を変えると形が無くなる)
    let trap = kind == Some(8) && kids(s, r).any(|k| k.typ == RT_OPT && k.ver == 3 && !k.cut && props(s, &k).is_some());
    let kind = if kind == Some(8) && !trap { None } else { kind };
    for k in kids(s, r) {
        if k.cut { break; }
        if k.typ == RT_FSP && (trap || ctx.map && kind == Some(33)) {
            let i = out.len();
            out.extend_from_slice(&s[k.pos..k.end]);
            out[i] &= 0x0F; out[i + 1] = 0;   // 種類 0 (自由な形)
        } else if kind.is_some() && RT_FOPT.contains(&k.typ) && k.ver == 3 {
            opt(s, &k, kind, ctx, out);
        } else {
            rewrite(s, &k, depth + 1, ctx, out);
        }
        end = k.end;
    }
    out.extend_from_slice(&s[end..r.end]);
    let len = (out.len() - at - 8) as u32;
    out[at + 4..at + 8].copy_from_slice(&len.to_le_bytes());
}

fn shift(d: &mut [u8], at: usize, moved: &HashMap<usize, usize>) {   // at の位置の値 (記録の位置) を、動いた先に直す
    if at + 4 > d.len() { return; }
    if let Some(&to) = moved.get(&(u32le(d, at) as usize)) { d[at..at + 4].copy_from_slice(&(to as u32).to_le_bytes()); }
}

fn relocate(d: &mut [u8], moved: &HashMap<usize, usize>) {   // 保存の記録と持続オブジェクトの表が指す位置を、動いた先に直す
    let mut p = 0;
    while let Some(r) = rec_at(d, p) {
        if r.typ == RT_USER_EDIT_ATOM { shift(d, r.start + 8, moved); shift(d, r.start + 12, moved); }
        if r.typ == RT_PERSIST_DIRECTORY_ATOM {
            let mut q = r.start;
            while q + 4 <= r.end {
                let n = (u32le(d, q) >> 20) as usize;
                q += 4;
                for _ in 0..n { if q + 4 > r.end { break; } shift(d, q, moved); q += 4; }
            }
        }
        p = r.end.max(p + 8);
    }
}

// 複合文書 ([MS-CFB]、版 4・区画 4096 バイト) を書く。流れは小さな流れの置き場を使わないように 4096 バイト以上にする。
// streams は名前の短い順 (目次の木の並び)
fn write_cfb(streams: Vec<(&str, Vec<u8>)>) -> Option<Vec<u8>> {
    const SS: usize = 4096;
    const END: u32 = 0xFFFF_FFFE;
    const FAT: u32 = 0xFFFF_FFFD;
    const NONE: u32 = 0xFFFF_FFFF;
    let sizes: Vec<usize> = streams.iter().map(|(_, d)| d.len().max(SS)).collect();
    let data: usize = sizes.iter().map(|n| n.div_ceil(SS)).sum::<usize>() + 1;   // 流れと目次の区画
    let mut nfat = 1;
    while nfat * (SS / 4) < data + nfat { nfat += 1; }
    if nfat > 109 { return None; }   // 【追加】DIFAT は書かないので、それが要る大きさ (約 450 MB 超) は直さない
    let mut fat: Vec<u32> = vec![FAT; nfat];
    let mut starts = Vec::new();
    for n in std::iter::once(SS).chain(sizes.iter().copied()) {
        let k = n.div_ceil(SS);
        starts.push(fat.len() as u32);
        for i in 0..k { fat.push(if i + 1 == k { END } else { fat.len() as u32 + 1 }); }
    }
    let mut o = vec![0u8; SS];
    o[..8].copy_from_slice(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    let w16 = |o: &mut [u8], p: usize, v: u16| o[p..p + 2].copy_from_slice(&v.to_le_bytes());
    let w32 = |o: &mut [u8], p: usize, v: u32| o[p..p + 4].copy_from_slice(&v.to_le_bytes());
    for (p, v) in [(24, 0x3E), (26, 4), (28, 0xFFFE), (30, 12), (32, 6)] { w16(&mut o, p, v); }
    for (p, v) in [(40, 1), (44, nfat as u32), (48, starts[0]), (56, SS as u32), (60, END), (68, END)] { w32(&mut o, p, v); }
    for i in 0..109 { w32(&mut o, 76 + i * 4, if i < nfat { i as u32 } else { NONE }); }
    for i in 0..nfat * (SS / 4) { o.extend_from_slice(&fat.get(i).copied().unwrap_or(NONE).to_le_bytes()); }
    // 目次: 根と流れ。流れは並びの中ほどを根の子にし、前を左、後ろを右につなぐ
    let mid = 1 + streams.len() / 2;
    let mut dir = vec![0u8; SS];
    for i in 0..SS / 128 {
        let e = &mut dir[i * 128..(i + 1) * 128];
        for p in [68, 72, 76] { w32(e, p, NONE); }
        let (name, kind, start, size) = if i == 0 { ("Root Entry", 5, END, 0) }
            else if let Some((n, _)) = streams.get(i - 1) { (*n, 2, starts[i], sizes[i - 1]) } else { continue };
        for (k, u) in name.encode_utf16().enumerate().take(31) { w16(e, k * 2, u); }
        w16(e, 64, (name.encode_utf16().count() as u16 + 1) * 2);
        e[66] = kind; e[67] = 1;
        if i == 0 { w32(e, 76, mid as u32); }
        if i == mid && i > 1 { w32(e, 68, i as u32 - 1); }
        if i >= mid && i < streams.len() && i > 0 { w32(e, 72, i as u32 + 1); }
        w32(e, 116, start);
        w32(e, 120, size as u32);
    }
    o.extend_from_slice(&dir);
    for ((_, d), n) in streams.iter().zip(&sizes) {
        o.extend_from_slice(d);
        o.resize(o.len() + (n.div_ceil(SS) * SS - d.len()), 0);
    }
    Some(o)
}
