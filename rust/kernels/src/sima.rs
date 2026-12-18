// 【追加 0.9741】SIMA (測量データ共通フォーマット) の読み取り。作者の依頼「DM・SIMA の読みを Rust/WebAssembly に移す」(2026-12-18) と
// 作者の方針 (読み・計算は Rust の 1 か所、TS は図形を作るだけ) で、0.9731 までの src/cad-engine/sima.ts の
// simaDecode (文字コードの見分け)・looksLikeSima・SimaReader.read (記録を読む)・parse (図の並べ方)・simaArea・simaProfileK をここに移した。
// 0.9731 の TS は tests/unit/ref/sima-ts.ts に凍結し、wasm-kernels-9741.test.ts が同じ結果かを比べる。
// 記録の説明 (G00・A01・D00〜D99・B01・F00〜F99・H00〜H99・I00〜I99 など) は sima.ts の頭を見る。
// JS と同じ結果にするため: 字は Shift_JIS も WHATWG と同じ (jsutil::sjis_decode)、空白は JS の trim、数は Number()、
// Math.hypot は JS から借りる、Math.min・max の -0・NaN、toFixed (真ん中は大きい方へ)、String(数)。
//
// sima_read(data, len, mode, limit)
//   mode 0 = read (バイトから)、1 = parse (バイトから。looksLikeSima も見て図にする)、2 = read (UTF-8 の文字から。SimaReader.read(text))。
//   limit は記録の数の上限 (CAD_EXPAND_DOC_ENTITIES)。
//   RESULT に JSON { meta (SimaMeta と同じ形。ただし points は null。面積・周長が有限でなければ文字 "Infinity" など), pchars: 点番号・点名の字をつないだもの,
//   layers: [[名前, ACI]…] (parse), tchars: 図の文字をつないだもの (parse), warns: [[どこ, 何]…], err: [種類 (format・user), 文] }。
//   OUT_F64 (format の誤りのときは空) に、まず点: [点の数, (x, y, h (無ければ NaN), 行, 点番号の長さ, 点名の長さ) × 点の数] (長さは JS の length。
//   点が多いと JSON.parse が重いので JSON にしない)、続けて図形 (parse): [種類, handle の頭の字 (字の番号), handle の番号 (無ければ -1), レイヤーの添字, …]
//     0 折れ線 (閉じる 1/0, 頂点の数, x, y …)、1 点 (x, y)、2 線 (x1, y1, x2, y2)、
//     8 文字 (x, y, 高さ, 角度, 中央そろえ 1/0, 字の長さ。字は tchars の前から順に)
//   図形はどれも自分の属性 (EntityProperties) を持つ (前の TS と同じ。分け合わない)。
// sima_decode(data, len) → 1 = UTF-8 / 0 = Shift_JIS、RESULT に字 (UTF-8)
// sima_looks(data, len) → looksLikeSima(UTF-8 の文字)
// sima_has_points(data, len) → /^\s*A01\s*,/m が simaDecode の字に当たるか (地図に重ねる候補を選ぶ)
use crate::dm::{js_num, Num};
use crate::jsutil::{ja_int, js_num_str, js_trim, js_ws, sjis_decode, FxMap, Json};
use crate::{bytes, set_result, OUT_F64};

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_hypot(x: f64, y: f64) -> f64;
}
fn hypot(x: f64, y: f64) -> f64 { unsafe { js_hypot(x, y) } }

// ---- JS と同じ小さな道具 ----
/// Math.min (NaN はうつる。0 と -0 は -0)
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == b { return if a.is_sign_negative() { a } else { b }; }
    if a < b { a } else { b }
}
/// Math.max (NaN はうつる。0 と -0 は 0)
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == b { return if a.is_sign_negative() { b } else { a }; }
    if a > b { a } else { b }
}
/// sima.ts の arrMin・arrMax (1 つずつ < ・ > で比べる。前のものが残る)
fn arr_min(a: impl Iterator<Item = f64>) -> f64 { let mut m = f64::INFINITY; for x in a { if x < m { m = x; } } m }
fn arr_max(a: impl Iterator<Item = f64>) -> f64 { let mut m = f64::NEG_INFINITY; for x in a { if x > m { m = x; } } m }

/// (x).toFixed(f) (f は 0〜20。正確な 10 進で丸め、真ん中は大きい方へ。1e21 以上は String(x))
pub(crate) fn js_to_fixed(x: f64, f: usize) -> String {
    if x.is_nan() { return "NaN".into(); }
    if x.abs() >= 1e21 || x.is_infinite() { return js_num_str(x); }
    let neg = x < 0.0;
    let ax = x.abs();
    let long = format!("{:.*}", f + 30, ax);   // Rust の桁は正確な 10 進 (30 桁足せば真ん中かどうかが分かる)
    let cut = long.len() - 30;
    let (head, tail) = long.split_at(cut);
    // 捨てる桁が 5 以上なら繰り上げる (ちょうど真ん中も JS は大きい方)
    let mut s = if tail.as_bytes()[0] >= b'5' { inc_decimal(head) } else { head.to_string() };
    if s.ends_with('.') { s.pop(); }
    if neg { format!("-{}", s) } else { s }
}
/// 10 進の字の最後の桁に 1 を足す ("9.99" → "10.00")
fn inc_decimal(s: &str) -> String {
    let mut b: Vec<u8> = s.as_bytes().to_vec();
    let mut i = b.len();
    loop {
        if i == 0 { b.insert(0, b'1'); break; }
        i -= 1;
        if b[i] == b'.' { continue; }
        if b[i] == b'9' { b[i] = b'0'; } else { b[i] += 1; break; }
    }
    String::from_utf8(b).unwrap()
}

/// text.split(/\r\n|\r|\n/)
fn split_lines(t: &str) -> Vec<&str> {
    let b = t.as_bytes();
    let mut out = Vec::new();
    let (mut a, mut i) = (0, 0);
    while i < b.len() {
        match b[i] {
            b'\r' => { out.push(&t[a..i]); i += if i + 1 < b.len() && b[i + 1] == b'\n' { 2 } else { 1 }; a = i; }
            b'\n' => { out.push(&t[a..i]); i += 1; a = i; }
            _ => i += 1,
        }
    }
    out.push(&t[a..]);
    out
}
fn skip_ws(t: &str) -> &str { t.trim_start_matches(js_ws) }

/// simaDecode: UTF-8 として正しければ UTF-8 (先頭の BOM は 2 つまで除く。2 つ目は TextDecoder が除く)、ほかは Shift_JIS
fn decode(u8: &[u8]) -> (String, bool) {
    let body = if u8.starts_with(&[0xEF, 0xBB, 0xBF]) { &u8[3..] } else { u8 };
    match std::str::from_utf8(body) {
        Ok(s) => (s.strip_prefix('\u{FEFF}').unwrap_or(s).to_string(), true),
        Err(_) => (sjis_decode(body), false),
    }
}

/// looksLikeSima: 空でない先頭の 5 行のどれかが /^\s*(G00|A0[01]|D00|H0[01]|I0[012]|F00)\s*,/、
/// どれもが /^\s*[A-Z][0-9]{2}\s*(,|$)/
fn looks_like(text: &str) -> bool {
    let mut ls: Vec<&str> = Vec::new();
    for l in split_lines(text) {
        if !js_trim(l).is_empty() { ls.push(l); if ls.len() == 5 { break; } }
    }
    fn code3(l: &str) -> Option<(String, &str)> {
        let t = skip_ws(l);
        let c: Vec<char> = t.chars().take(3).collect();
        if c.len() == 3 && c[0].is_ascii_uppercase() && c[1].is_ascii_digit() && c[2].is_ascii_digit() { Some((c.iter().collect(), skip_ws(&t[3..]))) } else { None }
    }
    !ls.is_empty()
        && ls.iter().any(|l| matches!(code3(l), Some((c, r)) if matches!(c.as_str(), "G00" | "A00" | "A01" | "D00" | "H00" | "H01" | "I00" | "I01" | "I02" | "F00") && r.starts_with(',')))
        && ls.iter().all(|l| matches!(code3(l), Some((_, r)) if r.is_empty() || r.starts_with(',')))
}

/// num: 欄の字を Number(trim) で読む (空・数でない・有限でなければ None)
fn num(f: Option<&str>) -> Option<f64> {
    let t = js_trim(f?);
    if t.is_empty() || !t.is_ascii() { return None; }
    match js_num(t.as_bytes(), false) { Num::Val(v) => Some(v), _ => None }
}

/// 縦断の高さの倍率 (simaProfileK)
const STEPS: [f64; 9] = [1.0, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0, 200.0, 500.0];
fn profile_k(len: f64, h_range: f64) -> f64 {
    if !(len > 0.0) || !(h_range > 0.0) { return 1.0; }
    for k in STEPS { if h_range * k >= len / 8.0 { return k; } }
    STEPS[STEPS.len() - 1]
}

struct Point<'a> { no: &'a str, name: &'a str, x: f64, y: f64, h: Option<f64>, line: f64 }
struct Parcel<'a> { name: &'a str, kind: &'a str, refs: Vec<usize>, missing: Vec<&'a str>, area: f64, perim: f64, line: f64, declared: f64 }
struct Route<'a> { name: &'a str, refs: Vec<usize>, missing: Vec<&'a str>, line: f64, curves: f64 }
struct ProfilePt<'a> { name: &'a str, dist: f64, h: Option<f64>, kind: &'a str }
struct Section<'a> { name: &'a str, dist: Option<f64>, h: Option<f64>, pts: Vec<(&'a str, f64, f64)> }
#[derive(Default)]
struct Meta<'a> {
    version: &'a str, title: &'a str, points: Vec<Point<'a>>, parcels: Vec<Parcel<'a>>, routes: Vec<Route<'a>>, profile: Vec<ProfilePt<'a>>, profile_k: f64,
    sections: Vec<Section<'a>>, others: Vec<(String, f64)>, bbox: Option<[f64; 4]>, lines: f64,
}
impl Meta<'_> {
    fn other(&mut self, code: &str) {
        match self.others.iter_mut().find(|x| x.0 == code) { Some(x) => x.1 += 1.0, None => self.others.push((code.to_string(), 1.0)) }
    }
}

/// SimaReader.read の本体
fn read<'a>(text: &'a str, limit: f64, warns: &mut Vec<(String, String)>) -> Meta<'a> {
    let mut m = Meta { profile_k: 1.0, ..Default::default() };
    let lines = split_lines(text);
    m.lines = lines.len() as f64;
    let mut by_no: FxMap<&str, usize> = FxMap::default();
    let mut by_name: FxMap<&str, usize> = FxMap::default();
    let mut parcel: Option<Parcel> = None;
    let mut route: Option<Route> = None;
    let mut sec: Option<usize> = None;
    let mut budget = limit;
    // 終わり (D99・F99) の無いまま次が来たら、それまでを読めた所まで使う (0.5601)
    fn close_open<'a>(m: &mut Meta<'a>, parcel: &mut Option<Parcel<'a>>, route: &mut Option<Route<'a>>, warns: &mut Vec<(String, String)>) {
        if let Some(p) = parcel.take() { warns.push((format!("{} 行目の画地", js_num_str(p.line)), "終わり (D99) がない".into())); m.parcels.push(p); }
        if let Some(r) = route.take() { warns.push((format!("{} 行目の路線", js_num_str(r.line)), "終わり (F99) がない".into())); m.routes.push(r); }
    }
    for (i, raw) in lines.iter().enumerate() {
        if js_trim(raw).is_empty() { continue; }
        budget -= 1.0;
        if budget < 0.0 {
            warns.push((format!("{} 行目から後ろ", i + 1), format!("記録の数が上限 ({}) を超えたので読むのをやめた", ja_int(limit as u64))));
            break;
        }
        // 欄 (raw.split(',')。使うのは 0〜5 番目なので 7 つまで覚え、数だけ数える。行ごとに並びを作らない)
        let mut fa: [&'a str; 7] = [""; 7];
        let mut nf = 0usize;
        for x in raw.split(',') { if nf < 7 { fa[nf] = x; } nf += 1; }
        let f = &fa[..nf.min(7)];
        let c0 = js_trim(f[0]);
        let code = if c0.is_ascii() { c0.to_ascii_uppercase() } else { c0.to_uppercase() };   // JS の toUpperCase
        let s = |k: usize| -> &'a str { f.get(k).map(|x| js_trim(x)).unwrap_or("") };
        let fk = |k: usize| -> Option<&'a str> { f.get(k).copied() };
        let line = (i + 1) as f64;
        let r: Result<(), &str> = (|| {
            match code.as_str() {
                "G00" => { m.version = s(1); m.title = s(2); }
                "Z00" | "A00" | "A99" | "H00" | "H99" | "I00" | "I99" | "G99" => {}
                "A01" => {
                    let (Some(x), Some(y)) = (num(fk(3)), num(fk(4))) else { return Err("座標が数でない") };
                    let p = Point { no: s(1), name: s(2), x, y, h: num(fk(5)), line };
                    let k = m.points.len();
                    if !p.no.is_empty() { by_no.entry(p.no).or_insert(k); }
                    if !p.name.is_empty() { by_name.entry(p.name).or_insert(k); }
                    m.points.push(p);
                }
                "D00" => {
                    close_open(&mut m, &mut parcel, &mut route, warns);
                    parcel = Some(Parcel { name: s(2), kind: s(3), refs: vec![], missing: vec![], area: 0.0, perim: 0.0, line, declared: num(fk(1)).unwrap_or(-1.0) });
                }
                "D99" => { if let Some(p) = parcel.take() { m.parcels.push(p); } }
                "F00" => {
                    close_open(&mut m, &mut parcel, &mut route, warns);
                    let nm = s(2);
                    route = Some(Route { name: if nm.is_empty() { s(1) } else { nm }, refs: vec![], missing: vec![], line, curves: 0.0 });
                }
                "F99" => { if let Some(r) = route.take() { m.routes.push(r); } }
                "B01" => {
                    let (no, name) = (s(1), s(2));
                    let a = if no.is_empty() { None } else { by_no.get(no).copied() };
                    let k = a.or_else(|| if name.is_empty() { None } else { by_name.get(name).copied() });
                    let (refs, missing) = match (&mut parcel, &mut route) {
                        (Some(p), _) => (&mut p.refs, &mut p.missing),
                        (None, Some(r)) => (&mut r.refs, &mut r.missing),
                        _ => return Err("画地・路線の外にある構成点"),
                    };
                    match k { Some(k) => refs.push(k), None => missing.push(if name.is_empty() { no } else { name }) }
                }
                "C00" | "C01" | "C02" | "C03" | "C99" | "F03" | "B03" => {
                    match &mut route {
                        Some(r) if code != "C00" && code != "C99" => r.curves += 1.0,
                        _ => m.other(&code),
                    }
                }
                "H01" => {
                    let Some(d) = num(fk(2)) else { return Err("追加距離が数でない") };
                    m.profile.push(ProfilePt { name: s(1), dist: d, h: num(fk(3)), kind: s(5) });
                }
                "I01" => { m.sections.push(Section { name: s(1), dist: num(fk(2)), h: num(fk(3)), pts: vec![] }); sec = Some(m.sections.len() - 1); }
                "I02" => {
                    let Some(si) = sec else { return Err("横断の測点 (I01) の前にある") };
                    let (Some(d), Some(h)) = (num(fk(2)), num(fk(3))) else { return Err("距離・標高が数でない") };
                    let side = s(1);
                    // 距離は左を負で書くのがふつう。正で書いた左は負に直す
                    let d = if side == "左" && d > 0.0 { -d } else { d };
                    m.sections[si].pts.push((side, d, h));
                }
                _ => {
                    let b = code.as_bytes();
                    if !(b.len() == 3 && b[0].is_ascii_uppercase() && b[1].is_ascii_digit() && b[2].is_ascii_digit()) { return Err("記録の種類が読めない"); }
                    m.other(&code);
                }
            }
            Ok(())
        })();
        if let Err(e) = r { warns.push((format!("{} 行目 ({})", i + 1, code), e.into())); }
    }
    close_open(&mut m, &mut parcel, &mut route, warns);
    // 画地の面積 (座標法) と周長 (simaArea)
    for pc in m.parcels.iter_mut() {
        let n = pc.refs.len();
        let (mut s, mut p) = (0.0f64, 0.0f64);
        for i in 0..n {
            let a = &m.points[pc.refs[i]];
            let b = &m.points[pc.refs[(i + 1) % n]];
            s += a.x * b.y - b.x * a.y;
            if n > 1 { p += hypot(b.x - a.x, b.y - a.y); }
        }
        pc.area = s.abs() / 2.0;
        pc.perim = if n > 2 { p } else { 0.0 };
    }
    if !m.points.is_empty() {
        let (mut a, mut b, mut c, mut d) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in &m.points { a = js_min(a, p.x); b = js_min(b, p.y); c = js_max(c, p.x); d = js_max(d, p.y); }
        m.bbox = Some([a, b, c, d]);
    }
    let hs: Vec<f64> = m.profile.iter().filter_map(|p| p.h).collect();
    if m.profile.len() > 1 && !hs.is_empty() {
        let len = m.profile[m.profile.len() - 1].dist - m.profile[0].dist;
        m.profile_k = profile_k(len, arr_max(hs.iter().copied()) - arr_min(hs.iter().copied()));
    }
    m
}

/// 有限でない数も落とさずに書く (面積・周長。TS が Number で戻す)
fn num_any(j: &mut Json, v: f64) { if v.is_finite() { j.num(v); } else { j.str(&js_num_str(v)); } }

/// 字の長さ (JS の length = UTF-16 の数)
fn u16len(s: &str) -> f64 { if s.is_ascii() { s.len() as f64 } else { s.encode_utf16().count() as f64 } }

/// メタの JSON。点 (多いことがある) は JSON にせず (points は null)、tape に [点の数, (x, y, h (無ければ NaN), 行, 点番号の長さ, 点名の長さ) × 点の数] を、
/// 点番号・点名の字はつないで pchars に入れる (JSON.parse を軽くする。TS が組み立てる)
fn meta_json(j: &mut Json, m: &Meta<'_>, encoding: &str, tape: &mut Vec<f64>) {
    j.k("meta").raw("{");
    j.k("version").str(m.version).k("title").str(m.title).k("encoding").str(encoding);
    j.k("points").raw("null");
    tape.push(m.points.len() as f64);
    let mut pc = String::new();
    for p in &m.points {
        tape.extend_from_slice(&[p.x, p.y, p.h.unwrap_or(f64::NAN), p.line, u16len(p.no), u16len(p.name)]);
        pc.push_str(p.no);
        pc.push_str(p.name);
    }
    j.k("parcels").raw("[");
    for p in &m.parcels {
        j.sep().raw("{").k("name").str(&p.name).k("kind").str(&p.kind).k("refs").raw("[");
        for r in &p.refs { j.sep().num(*r as f64); }
        j.raw("]").k("missing").raw("[");
        for x in &p.missing { j.sep().str(x); }
        j.raw("]").k("area");
        num_any(j, p.area);
        j.k("perim");
        num_any(j, p.perim);
        j.k("line").num(p.line).k("declared").num(p.declared).raw("}");
    }
    j.raw("]").k("routes").raw("[");
    for r in &m.routes {
        j.sep().raw("{").k("name").str(&r.name).k("refs").raw("[");
        for x in &r.refs { j.sep().num(*x as f64); }
        j.raw("]").k("missing").raw("[");
        for x in &r.missing { j.sep().str(x); }
        j.raw("]").k("line").num(r.line).k("curves").num(r.curves).raw("}");
    }
    j.raw("]").k("profile").raw("[");
    for p in &m.profile { j.sep().raw("{").k("name").str(&p.name).k("dist").num(p.dist).k("h").opt(p.h).k("kind").str(&p.kind).raw("}"); }
    j.raw("]").k("profileK").num(m.profile_k).k("sections").raw("[");
    for s in &m.sections {
        j.sep().raw("{").k("name").str(&s.name).k("dist").opt(s.dist).k("h").opt(s.h).k("pts").raw("[");
        for (side, d, h) in &s.pts { j.sep().raw("{").k("side").str(side).k("d").num(*d).k("h").num(*h).raw("}"); }
        j.raw("]}");
    }
    j.raw("]").k("others").raw("{");
    for (k, v) in &m.others { j.key(k).num(*v); }
    j.raw("}").k("bbox");
    match m.bbox { Some(b) => { j.raw("["); for v in b { j.sep().num(v); } j.raw("]"); } None => { j.raw("null"); } }
    j.k("lines").num(m.lines).raw("}");
    j.k("pchars").str(&pc);
}

/// 図の並べ方 (SimaReader.parse)
#[derive(Default)]
struct Draw { ops: Vec<f64>, chars: String, layers: Vec<(String, f64)>, n: usize }
impl Draw {
    fn layer(&mut self, name: &str, aci: f64) -> f64 {
        match self.layers.iter().position(|x| x.0 == name) { Some(i) => i as f64, None => { self.layers.push((name.into(), aci)); (self.layers.len() - 1) as f64 } }
    }
    fn head(&mut self, op: f64, h: (char, f64), layer: f64) { self.ops.extend_from_slice(&[op, h.0 as u32 as f64, h.1, layer]); self.n += 1; }
    fn point(&mut self, h: (char, f64), layer: f64, x: f64, y: f64) { self.head(1.0, h, layer); self.ops.extend_from_slice(&[x, y]); }
    fn line(&mut self, h: (char, f64), layer: f64, a: (f64, f64), b: (f64, f64)) { self.head(2.0, h, layer); self.ops.extend_from_slice(&[a.0, a.1, b.0, b.1]); }
    fn poly(&mut self, h: (char, f64), layer: f64, closed: bool, pts: &[(f64, f64)]) {
        self.head(0.0, h, layer);
        self.ops.extend_from_slice(&[closed as u8 as f64, pts.len() as f64]);
        for p in pts { self.ops.extend_from_slice(&[p.0, p.1]); }
    }
    #[allow(clippy::too_many_arguments)]
    fn text(&mut self, x: f64, y: f64, h: f64, s: String, layer: f64, hd: (char, f64), center: bool, rot: f64) {
        let len = u16len(&s);
        self.chars.push_str(&s);
        self.head(8.0, hd, layer);
        self.ops.extend_from_slice(&[x, y, h, rot, center as u8 as f64, len]);
    }
}

fn draw(m: &Meta<'_>) -> Draw {
    let mut d = Draw::default();
    let pt = |p: &Point| (p.y, p.x);   // 図は x = 東 (Y)、y = 北 (X)
    let (mut right, mut top, mut any) = (0.0f64, 0.0f64, false);
    // ---- 平面 (座標・画地・路線) ----
    if let (false, Some([x0, y0, x1, y1])) = (m.points.is_empty(), m.bbox) {
        let diag = js_max(hypot(x1 - x0, y1 - y0), 1.0);
        let th = diag / 120.0;
        let lp = d.layer("座標点", 1.0);
        let ln = d.layer("点名", 7.0);
        for (k, p) in m.points.iter().enumerate() {
            let q = pt(p);
            let h = ('P', k as f64);
            d.point(h, lp, q.0, q.1);
            if !p.name.is_empty() || !p.no.is_empty() {
                d.text(q.0 + th * 0.4, q.1 + th * 0.4, th, (if p.name.is_empty() { p.no } else { p.name }).to_string(), ln, h, false, 0.0);
            }
        }
        if !m.parcels.is_empty() {
            let lg = d.layer("画地", 3.0);
            let lgn = d.layer("画地名", 5.0);
            for (k, pc) in m.parcels.iter().enumerate() {
                let h = ('D', k as f64);
                let n = pc.refs.len();
                if n >= 2 { let v: Vec<(f64, f64)> = pc.refs.iter().map(|&r| pt(&m.points[r])).collect(); d.poly(h, lg, n >= 3, &v); }
                if n >= 3 && !pc.name.is_empty() {
                    let (mut a, mut b) = (0.0f64, 0.0f64);
                    for &r in &pc.refs { a += m.points[r].y; b += m.points[r].x; }
                    d.text(a / n as f64, b / n as f64, th * 1.4, pc.name.to_string(), lgn, h, true, 0.0);
                }
            }
        }
        if !m.routes.is_empty() {
            let lr = d.layer("路線", 4.0);
            for (k, rt) in m.routes.iter().enumerate() {
                if rt.refs.len() >= 2 { let v: Vec<(f64, f64)> = rt.refs.iter().map(|&r| pt(&m.points[r])).collect(); d.poly(('F', k as f64), lr, false, &v); }
            }
        }
        right = y1;
        top = x1;
        any = true;
    }
    let bbox_y0 = m.bbox.map(|b| b[1]).unwrap_or(0.0);
    let gap = |any: bool, right: f64| if any { js_max((right - bbox_y0) * 0.15, 10.0) } else { 0.0 };
    // ---- 縦断 ----
    let pf: Vec<(&ProfilePt, f64)> = m.profile.iter().filter_map(|p| p.h.map(|h| (p, h))).collect();
    if pf.len() >= 2 {
        let k = m.profile_k;
        let d0 = pf[0].0.dist;
        let len = js_max(pf[pf.len() - 1].0.dist - d0, 1.0);
        let hmin = arr_min(pf.iter().map(|x| x.1));
        let hmax = arr_max(pf.iter().map(|x| x.1));
        let base = hmin - js_max((hmax - hmin) * 0.5, len / 40.0 / k);   // 基準の高さ (地盤線のいちばん低い所から少し下)
        let ox = if any { right + gap(any, right) } else { 0.0 };
        let oy = if any { top - (hmax - base) * k } else { 0.0 };
        let xx = |v: f64| ox + (v - d0);
        let yy = |h: f64| oy + (h - base) * k;
        let th = len / 60.0;
        let lg = d.layer("縦断 地盤線", 1.0);
        let lt = d.layer("縦断 測点", 7.0);
        let h = ('H', -1.0);
        let v: Vec<(f64, f64)> = pf.iter().map(|(p, hh)| (xx(p.dist), yy(*hh))).collect();
        d.poly(h, lg, false, &v);
        d.line(h, lt, (xx(d0), yy(base)), (xx(d0 + len), yy(base)));
        for (p, hh) in &pf {
            let main = p.kind == "1" || !p.name.is_empty();
            d.line(h, lt, (xx(p.dist), yy(base)), (xx(p.dist), yy(*hh)));
            if main { d.text(xx(p.dist), yy(base) - th * 0.6, th, if p.name.is_empty() { js_num_str(p.dist) } else { p.name.to_string() }, lt, h, false, -90.0); }
            d.text(xx(p.dist) - th * 0.15, yy(base) + th * 0.3, th * 0.7, js_to_fixed(*hh, 2), lt, h, false, 90.0);
        }
        d.text(xx(d0), yy(hmax) + th * 2.0, th * 1.2, format!("縦断 (高さ {} 倍)", js_num_str(k)), lt, h, false, 0.0);
        right = js_max(right, xx(d0 + len));
        any = true;
    }
    // ---- 横断 (等倍。横に並べ、多ければ折り返す) ----
    let secs: Vec<&Section> = m.sections.iter().filter(|s| !s.pts.is_empty()).collect();
    if !secs.is_empty() {
        let ds = || secs.iter().flat_map(|s| s.pts.iter().map(|p| p.1));
        let w = js_max(arr_max(ds()) - arr_min(ds()), 1.0);
        let spans: Vec<f64> = secs.iter().map(|s| arr_max(s.pts.iter().map(|p| p.2)) - arr_min(s.pts.iter().map(|p| p.2))).collect();
        let hcell = js_max(arr_max(spans.iter().copied()), 1.0) + w * 0.25;
        let wcell = w * 1.25;
        let cols = js_max(1.0, (secs.len() as f64 * hcell / wcell).sqrt().ceil());
        let dmin = arr_min(ds());
        let ox = if any { right + gap(any, right) } else { 0.0 };
        let oy = if any { top } else { 0.0 };
        let th = w / 40.0;
        let lg = d.layer("横断 地盤線", 1.0);
        let lc = d.layer("横断 中心", 7.0);
        for (n, s) in secs.iter().enumerate() {
            let nf = n as f64;
            let col = nf % cols;
            let rowi = (nf / cols).floor();
            let cx = ox + col * wcell - dmin;
            let cy = oy - rowi * hcell;
            let hmax = arr_max(s.pts.iter().map(|p| p.2));
            let mut pts: Vec<&(&str, f64, f64)> = s.pts.iter().collect();
            pts.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));   // toSorted((a, b) => a.d - b.d) (安定)
            let yy = |h: f64| cy - (hmax - h) - th * 3.0;
            let h = ('I', nf);
            let v: Vec<(f64, f64)> = pts.iter().map(|p| (cx + p.1, yy(p.2))).collect();
            d.poly(h, lg, false, &v);
            let hc = s.h.or_else(|| pts.iter().find(|p| p.1 == 0.0).map(|p| p.2));
            let lo = arr_min(s.pts.iter().map(|p| p.2));
            d.line(h, lc, (cx, yy(lo) - th), (cx, yy(hmax) + th));
            let label = match hc { Some(v) => format!("{}  ({})", s.name, js_to_fixed(v, 3)), None => s.name.to_string() };
            d.text(cx, cy - th * 0.8, th * 1.2, label, lc, h, true, 0.0);
        }
    }
    d
}

fn finish(j: &mut Json, warns: &[(String, String)], err: Option<(&str, &str)>) {
    j.k("warns").raw("[");
    for (a, b) in warns { j.sep().raw("[").str(a).raw(",").str(b).raw("]"); }
    j.raw("]");
    if let Some((k, m)) = err { j.k("err").raw("[").str(k).raw(",").str(m).raw("]"); }
    j.raw("}");
}

/// 使う分のメモリーを先に 1 度で取っておく (少しずつ伸ばすと、ブラウザが伸ばすたびに片付けをして遅い)。取った分は放しても部品の中に残る
fn grow_once(n: usize) {
    let v: Vec<u8> = Vec::with_capacity(n);
    std::hint::black_box(&v);
}

/// SIMA を読む (説明は頭)
#[no_mangle]
pub unsafe extern "C" fn sima_read(data: *const u8, len: usize, mode: u32, limit: f64) -> u32 {
    let u = bytes(data, len);
    grow_once(len.saturating_mul(8));
    let (text, utf8) = if mode == 2 { (String::from_utf8_lossy(u).into_owned(), true) } else { decode(u) };
    let encoding = if utf8 { "utf-8" } else { "shift_jis" };
    let mut j = Json::new();
    j.raw("{");
    let mut warns: Vec<(String, String)> = Vec::new();
    if mode == 1 && !looks_like(&text) {
        finish(&mut j, &warns, Some(("format", "SIMA の記録 (G00・A01 など) で始まっていません")));
        set_result(j.s.into_bytes());
        OUT_F64 = Vec::new();
        return 0;
    }
    let m = read(&text, limit, &mut warns);
    let mut tape: Vec<f64> = Vec::with_capacity(1 + m.points.len() * 6);
    meta_json(&mut j, &m, encoding, &mut tape);
    let mut err = None;
    if mode == 1 {
        let d = draw(&m);
        j.k("layers").raw("[");
        for (nm, aci) in &d.layers { j.sep().raw("[").str(nm).raw(",").num(*aci).raw("]"); }
        j.raw("]").k("tchars").str(&d.chars);
        if d.n == 0 {
            err = Some(("user", if m.lines > 0.0 && (!m.points.is_empty() || !m.profile.is_empty() || !m.sections.is_empty()) {
                "SIMA のファイルに描けるもの (座標・縦断・横断) がありません。"
            } else {
                "SIMA のファイルに座標・画地・縦断・横断の記録がありません。"
            }));
        }
        tape.extend_from_slice(&d.ops);
    }
    OUT_F64 = tape;
    finish(&mut j, &warns, err);
    set_result(j.s.into_bytes());
    0
}

/// simaDecode
#[no_mangle]
pub unsafe extern "C" fn sima_decode(data: *const u8, len: usize) -> u32 {
    let (t, utf8) = decode(bytes(data, len));
    set_result(t.into_bytes());
    utf8 as u32
}
/// looksLikeSima (UTF-8 の文字)
#[no_mangle]
pub unsafe extern "C" fn sima_looks(data: *const u8, len: usize) -> u32 { looks_like(&String::from_utf8_lossy(bytes(data, len))) as u32 }
/// /^\s*A01\s*,/m を simaDecode の字で (行の頭は文字の頭と \n・\r・U+2028・U+2029 の後ろ)
#[no_mangle]
pub unsafe extern "C" fn sima_has_points(data: *const u8, len: usize) -> u32 {
    let (t, _) = decode(bytes(data, len));
    let starts = std::iter::once(0).chain(t.char_indices().filter(|(_, c)| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')).map(|(i, c)| i + c.len_utf8()));
    for a in starts {
        let r = skip_ws(&t[a..]);
        if let Some(r) = r.strip_prefix("A01") { if skip_ws(r).starts_with(',') { return 1; } }
    }
    0
}
