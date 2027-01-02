// 【追加 0.10979】3D Studio (.3ds) の塊 (チャンク) の木の読み (src/mesh/tds.ts の sniff3ds・read3ds の parseEditor・parseMaterial・parseTriObject・
// parseKeyframer と、物ごとの面の組分け。0.10978 までの TypeScript は tests/unit/ref/mesh-10979/tds.ts)。
// 物 (頂点・面・材質の組・スムージンググループ・テクスチャーの座標) は部品の中に置き、tds_use で tds.rs の芯 (tds_obj と同じ) に渡し、
// tds_emit_group で組ごとの三角形にする (tds.rs の tds_emit と同じ。結果は tds_ptr・tds_len)。形 (GeomBuilder) を作るのは JS。
//
//   tds_sniff(位置, 長さ, ファイルの長さ) → 1 = 3DS らしい (頭の 16 バイトを渡せば足りる)
//   tds_read(位置, 長さ) → RESULT の JSON:
//     {err: 文} か {range: 1, ev, end} (ファイルの外を読む = 前の RangeError。ev はそれまでの進み具合) か {ev: [[0, 知らせ] か [1, 位置] (進み具合)…], end, version, meshVersion, masterScale (文字), lights, cameras,
//      mats: [[名前, 色 [r, g, b] (文字) か null, 不透明度 (文字), 画像の名前 か null, 画像の拡大・移動 [su, ou, sv, ov] (文字) か null]…] (出た順。同じ名前は後が勝つ),
//      objs: [[名前, 形があるか, 親の名前 か null, 鏡に映すか, 組の数 (形があるとき。組 = [材質の名前 か null (残り)]…)]…]}
//   tds_use(物の番号) → 物を tds.rs の芯に置く。組の材質の名前は tds_read の JSON にある。tds_emit_group(番号, want, x0..x3) で三角形に
use crate::{bytes, set_result};
use crate::base::xml;
use crate::base::jsutil::js_num_str;

struct Obj { name: Vec<u16>, verts: Option<Vec<f32>>, faces: Option<Vec<u16>>, groups: Vec<(Vec<u16>, Vec<u16>)>, smooth: Option<Vec<u32>>, matrix: Option<[f64; 12]>, uv: Option<Vec<f32>> }   // 物 1 つ (名前・頂点・面・材質の組・滑らかさの組・行列・貼り付けの座標)
struct Mat { name: Vec<u16>, color: Option<[f64; 3]>, opacity: f64, texture: Option<Vec<u16>>, xf: Option<[f64; 4]> }   // 材質 1 つ (名前・色・不透明度・画像の名前・拡大と移動)
static mut OBJS: Vec<Obj> = Vec::new();
static mut LISTS: Vec<Vec<u32>> = Vec::new();   // tds_use の後の組ごとの面の並び (使い済みの面を除いたもの)
static mut CUR: usize = 0;

fn u16le(b: &[u8], o: usize) -> u16 { u16::from_le_bytes([b[o], b[o + 1]]) }   // 位置 o の 16 ビット整数 (リトルエンディアン)
fn u32le(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビット整数 (リトルエンディアン)
fn f32le(b: &[u8], o: usize) -> f32 { f32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビット浮動小数 (リトルエンディアン)
/// 行列 (軸 1・2・3 と原点) の行列式が負の物 (鏡に映した物) は、頂点を物の 1 番目の軸の向きで裏返す:
/// v' = o + A・diag(-1, 1, 1)・A⁻¹・(v - o) = v - 2・軸1・((軸2 × 軸3)・(v - o)) / det。行列式が 0 や数でない値があれば何もしない
fn mirror(m: &[f64; 12], v: &mut [f32]) {
    let n = [m[4] * m[8] - m[5] * m[7], m[5] * m[6] - m[3] * m[8], m[3] * m[7] - m[4] * m[6]];   // 軸2 × 軸3
    let det = m[0] * n[0] + m[1] * n[1] + m[2] * n[2];
    if !(det < 0.0) || !m.iter().all(|x| x.is_finite()) { return; }
    for p in v.as_chunks_mut::<3>().0 {
        let t = 2.0 * (0..3).map(|k| n[k] * (p[k] as f64 - m[9 + k])).sum::<f64>() / det;
        for k in 0..3 { p[k] = (p[k] as f64 - m[k] * t) as f32; }
    }
}
fn ns(v: f64) -> String { if v == 0.0 && v.is_sign_negative() { "-0".into() } else { js_num_str(v) } }   // 数を文字列にする (-0 は "-0")
fn put(o: &mut String, v: f64) { xml::json_str(o, &xml::u(&ns(v))); }   // 数を文字列にして JSON の文字列として足す
fn json_s(s: &mut String, t: &str) { xml::json_str(s, &xml::u(t)); }   // 文字列 t を JSON の文字列として足す

/// Math.max・Math.min (NaN があれば NaN)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) } }   // JS の Math.min と同じ (NaN があれば NaN)
/// b はファイルの頭 (16 バイト以上あれば足りる)、total はファイル全体の長さ
fn sniff(b: &[u8], total: usize) -> bool {
    if total < 16 || b.len() < 16 || u16le(b, 0) != 0x4d4d { return false; }
    let len = u32le(b, 2) as u64;
    if len < 6 || len > total as u64 + 16 { return false; }
    matches!(u16le(b, 6), 0x0002 | 0x3d3d | 0xb000 | 0x0001)
}
/// sniff3ds (data はファイルの頭 len バイト、total はファイルの長さ)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_sniff(data: *const u8, len: usize, total: usize) -> u32 { unsafe { sniff(bytes(data, len), total) as u32 }}

struct Rd<'a> { b: &'a [u8], ev: Vec<(u8, String, f64)>, bad: u32, mats: Vec<Mat>, objs: Vec<Obj>, hier: Vec<(Vec<u16>, i32, i32)>,   // 塊の木を読む作業の状態 (知らせと進み具合・壊れた塊の数・材質・物・親子)
                version: u32, mesh_version: u32, master: f64, lights: u32, cameras: u32 }
impl Rd<'_> {
    /// 塊の見出し (id, len)。o + 6 <= lim は呼ぶ側。
    /// 【修正 0.11931】len はファイルの終わりの 10 バイト先まで。壊れた長さ (0xFFFFFFF0 など) をそのまま返すと、呼ぶ側の o + len が 32 ビットで
    /// あふれて位置が後ろへ戻り、同じ塊を回り続けた。lim はファイルの長さ以下なので「範囲を越える」の見分けも、版の塊の「10 バイト以上」の見分けも変わらない
    fn head(&self, o: usize) -> (u16, usize) { (u16le(self.b, o), (u32le(self.b, o + 2) as usize).min(self.b.len() - o + 10)) }
    fn warn(&mut self, m: &str) { self.ev.push((0, m.into(), 0.0)); }   // 注意書きを 1 つ足す
    /// 0 で終わる文字 (Latin-1) と次の位置
    fn cstr(&self, o: usize, lim: usize) -> (Vec<u16>, usize) {
        let mut e = o;
        while e < lim && self.b[e] != 0 { e += 1; }
        (self.b[o..e.max(o)].iter().map(|&c| c as u16).collect(), lim.min(e + 1))
    }
    fn color(&self, mut o: usize, lim: usize) -> Option<[f64; 3]> {   // 3DS の色の塊 (24 ビットの RGB と実数の RGB、それぞれ補正前後) を o〜lim から探し、優先度の高いものを 0〜1 の RGB にして返す
        let (mut best, mut pri0) = (None, 0);
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { break; }
            let b = self.b;
            let (mut c, mut pri) = (None, 0);
            if (id == 0x0011 || id == 0x0012) && len >= 9 { c = Some([b[o + 6] as f64 / 255.0, b[o + 7] as f64 / 255.0, b[o + 8] as f64 / 255.0]); pri = if id == 0x0011 { 4 } else { 3 }; }
            else if (id == 0x0010 || id == 0x0013) && len >= 18 { c = Some([f32le(b, o + 6) as f64, f32le(b, o + 10) as f64, f32le(b, o + 14) as f64]); pri = if id == 0x0010 { 2 } else { 1 }; }
            if c.is_some() && pri > pri0 { best = c; pri0 = pri; }
            o += len;
        }
        best
    }
    fn percent(&self, mut o: usize, lim: usize) -> Option<f64> {   // o から lim までの記録をたどり、割合の値 (0x0030・0x0031) を % から 0〜1 にして返す
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { break; }
            if id == 0x0030 && len >= 8 { return Some(i16::from_le_bytes([self.b[o + 6], self.b[o + 7]]) as f64 / 100.0); }
            if id == 0x0031 && len >= 10 { return Some(f32le(self.b, o + 6) as f64 / 100.0); }
            o += len;
        }
        None
    }
    fn material(&mut self, mut o: usize, lim: usize) {   // 3DS の材質の塊を読み、名前・色・透明度・テクスチャー・変換を Mat にして足す
        let mut m = Mat { name: Vec::new(), color: None, opacity: 1.0, texture: None, xf: None };
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { self.bad += 1; break; }
            let (b, e) = (o + 6, o + len);
            if id == 0xa000 { m.name = self.cstr(b, e).0; }
            else if id == 0xa020 { m.color = self.color(b, e); }
            else if id == 0xa050 { if let Some(p) = self.percent(b, e) { m.opacity = jmax(0.05, 1.0 - jmin(1.0, jmax(0.0, p))); } }
            else if id == 0xa200 && m.texture.as_ref().is_none_or(|t| t.is_empty()) {
                let mut xf = [1.0, 0.0, 1.0, 0.0];
                let mut q = b;
                while q + 6 <= e {
                    let (sid, sl) = self.head(q);
                    if sl < 6 || q + sl > e { break; }
                    if sid == 0xa300 { m.texture = Some(self.cstr(q + 6, q + sl).0); }
                    else if sl >= 10 && matches!(sid, 0xa354 | 0xa356 | 0xa358 | 0xa35a) {
                        let f = f32le(self.b, q + 6) as f64;
                        if f.is_finite() { xf[match sid { 0xa354 => 0, 0xa356 => 2, 0xa358 => 1, _ => 3 }] = f; }
                    }
                    q += sl;
                }
                m.xf = Some(xf);
            }
            o = e;
        }
        if !m.name.is_empty() { self.mats.push(m); }
    }
    fn tri_object(&mut self, obj: &mut Obj, mut o: usize, lim: usize) {   // 3DS の三角形オブジェクトの塊 (点・面・材質の割り当て・UV・行列) を読んで obj に入れる
        let b8 = self.b;
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { self.bad += 1; break; }
            let (b, e) = (o + 6, o + len);
            if id == 0x4110 && e - b >= 2 {
                let n = (u16le(b8, b) as usize).min((e - b - 2) / 12);
                obj.verts = Some((0..n * 3).map(|i| f32le(b8, b + 2 + i * 4)).collect());
            } else if id == 0x4120 && e - b >= 2 {
                let n = (u16le(b8, b) as usize).min((e - b - 2) / 8);
                obj.smooth = None;   // 面の塊が 2 つある壊れたファイルで、前の面の数の滑らかさを読み越さない
                obj.faces = Some((0..n * 4).map(|i| u16le(b8, b + 2 + i * 2)).collect());
                let mut q = b + 2 + n * 8;
                while q + 6 <= e {
                    let (sid, sl) = self.head(q);
                    if sl < 6 || q + sl > e { self.bad += 1; break; }
                    if sid == 0x4130 {
                        let (name, p) = self.cstr(q + 6, q + sl);
                        if p + 2 > q + sl { self.bad += 1; q += sl; continue; }
                        let cnt = (u16le(b8, p) as usize).min((q + sl - p - 2) / 2);
                        obj.groups.push((name, (0..cnt).map(|i| u16le(b8, p + 2 + i * 2)).collect()));
                    } else if sid == 0x4150 {
                        let cnt = n.min((sl - 6) / 4);
                        let mut s = vec![0u32; n];
                        for (i, v) in s.iter_mut().enumerate().take(cnt) { *v = u32le(b8, q + 6 + i * 4); }
                        obj.smooth = Some(s);
                    }
                    q += sl;
                }
            } else if id == 0x4140 && e - b >= 2 {
                let n = (u16le(b8, b) as usize).min((e - b - 2) / 8);
                obj.uv = Some((0..n * 2).map(|i| f32le(b8, b + 2 + i * 4)).collect());
            } else if id == 0x4160 && e - b >= 48 {
                let mut m = [0.0; 12];
                for (i, v) in m.iter_mut().enumerate() { *v = f32le(b8, b + i * 4) as f64; }
                obj.matrix = Some(m);
            }
            o = e;
        }
        // 行列 (0x4160) の塊は頂点の後ろにあるので、読み終えてから裏返す
        if let (Some(m), Some(v)) = (obj.matrix, obj.verts.as_mut()) { mirror(&m, v); }
    }
    fn editor(&mut self, mut o: usize, lim: usize, end: usize) {   // 3DS の編集用の塊 (材質・オブジェクトの並び) を読む。親の範囲を越える塊があれば知らせて残りを読まない
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { self.bad += 1; self.warn("塊が親の範囲を越えているので、残りを読んでいません"); break; }
            let (b, e) = (o + 6, o + len);
            if id == 0x3d3e && len >= 10 { self.mesh_version = u32le(self.b, b); }
            else if id == 0x0100 && len >= 10 { self.master = f32le(self.b, b) as f64; }
            else if id == 0xafff { self.material(b, e); }
            else if id == 0x4000 {
                let (name, p) = self.cstr(b, e);
                let mut q = p;
                while q + 6 <= e {
                    let (sid, sl) = self.head(q);
                    if sl < 6 || q + sl > e { self.bad += 1; break; }
                    if sid == 0x4100 {
                        let mut obj = Obj { name: name.clone(), verts: None, faces: None, groups: Vec::new(), smooth: None, matrix: None, uv: None };
                        self.tri_object(&mut obj, q + 6, q + sl);
                        self.objs.push(obj);
                    } else if sid == 0x4600 { self.lights += 1; } else if sid == 0x4700 { self.cameras += 1; }
                    q += sl;
                }
            }
            o = e;
            let _ = end;
            self.ev.push((1, String::new(), o as f64));
        }
    }
    fn keyframer(&mut self, mut o: usize, lim: usize) {   // 3DS のキーフレームの塊から、節 (0xb002) ごとの名前・親の番号・自分の番号を読んで階層 hier に足す
        while o + 6 <= lim {
            let (id, len) = self.head(o);
            if len < 6 || o + len > lim { break; }
            if id == 0xb002 {
                let (mut q, mut name, mut parent, mut nid) = (o + 6, Vec::new(), -1i32, self.hier.len() as i32);
                while q + 6 <= o + len {
                    let (sid, sl) = self.head(q);
                    if sl < 6 || q + sl > o + len { break; }
                    if sid == 0xb010 { let (s, p) = self.cstr(q + 6, q + sl); name = s; if p + 6 <= q + sl { parent = i16::from_le_bytes([self.b[p + 4], self.b[p + 5]]) as i32; } }
                    else if sid == 0xb030 && sl >= 8 { nid = i16::from_le_bytes([self.b[q + 6], self.b[q + 7]]) as i32; }
                    q += sl;
                }
                self.hier.push((name, parent, nid));
            }
            o += len;
        }
    }
}

/// read3ds の塊の木
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_read(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    OBJS = Vec::new();
    if !sniff(b, b.len()) { let mut s = String::from("{\"err\":"); json_s(&mut s, "3D Studio (.3ds) のファイルではありません"); s.push('}'); set_result(s.into_bytes()); return 0; }
    let total = u32le(b, 2) as usize;
    let end = b.len().min(total);
    let mut r = Rd { b, ev: Vec::new(), bad: 0, mats: Vec::new(), objs: Vec::new(), hier: Vec::new(), version: 0, mesh_version: 0, master: 1.0, lights: 0, cameras: 0 };
    if total > b.len() { r.warn("ファイルが途中で切れています。ある所までを読みました"); }
    let mut o = 6;
    while o + 6 <= end {
        let (id, l) = r.head(o);
        if l < 6 { r.bad += 1; break; }
        let e = end.min(o + l);
        if o + l > end { r.warn("一番上の塊が途中で切れています"); }
        if id == 0x0002 && l >= 10 {
            // 前の DataView と同じく、ファイルの外なら RangeError (JS が投げる)
            // 前の TS はそこまでの進み具合を知らせてから投げたので、進み具合 (位置) も返す
            if o + 10 > b.len() {
                let mut s = String::from("{\"range\":1,\"ev\":[");
                for (i, p) in r.ev.iter().filter(|x| x.0 == 1).map(|x| x.2).enumerate() { if i > 0 { s.push(','); } s.push_str("[1,"); xml::json_num(&mut s, p); s.push(']'); }
                s.push_str("],\"end\":"); xml::json_num(&mut s, end as f64); s.push('}');
                set_result(s.into_bytes()); return 0;
            }
            r.version = u32le(b, o + 6);
        }
        else if id == 0x3d3d { r.editor(o + 6, e, end); }
        else if id == 0xb000 { r.keyframer(o + 6, e); }
        o += l;
    }
    if r.bad > 0 { let m = format!("壊れた塊 {} 個を読み飛ばしました", r.bad); r.warn(&m); }
    // キーフレームの親子 (番号 → 名前は後のものが勝つ)
    // 【変更 0.14101】番号と名前の表を 1 回だけ作る。物ごとに節の並びを見直すと、節が数万ある壊れたファイルで終わらなかった
    let by_nid: std::collections::HashMap<i32, &Vec<u16>> = r.hier.iter().map(|h| (h.2, &h.0)).collect();
    let dummy = xml::u("$$$DUMMY");
    let mut parents: std::collections::HashMap<&[u16], &Vec<u16>> = Default::default();
    for h in &r.hier {
        if h.1 >= 0 && h.0 != dummy && let Some(&p) = by_nid.get(&h.1) { parents.insert(&h.0, p); }
    }
    let mut s = String::from("{\"ev\":[");
    for (i, (k, m, p)) in r.ev.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); xml::json_num(&mut s, *k as f64); s.push(',');
        if *k == 0 { json_s(&mut s, m); } else { xml::json_num(&mut s, *p); }
        s.push(']');
    }
    s.push_str("],\"end\":"); xml::json_num(&mut s, end as f64);
    s.push_str(",\"version\":"); xml::json_num(&mut s, r.version as f64);
    s.push_str(",\"meshVersion\":"); xml::json_num(&mut s, r.mesh_version as f64);
    s.push_str(",\"masterScale\":"); put(&mut s, r.master);
    s.push_str(",\"lights\":"); xml::json_num(&mut s, r.lights as f64);
    s.push_str(",\"cameras\":"); xml::json_num(&mut s, r.cameras as f64);
    s.push_str(",\"mats\":[");
    for (i, m) in r.mats.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); xml::json_str(&mut s, &m.name); s.push(',');
        match m.color { Some(c) => { s.push('['); for (k, v) in c.iter().enumerate() { if k > 0 { s.push(','); } put(&mut s, *v); } s.push(']'); } None => s.push_str("null") }
        s.push(','); put(&mut s, m.opacity); s.push(',');
        match &m.texture { Some(t) => xml::json_str(&mut s, t), None => s.push_str("null") }
        s.push(',');
        match m.xf { Some(x) => { s.push('['); for (k, v) in x.iter().enumerate() { if k > 0 { s.push(','); } put(&mut s, *v); } s.push(']'); } None => s.push_str("null") }
        s.push(']');
    }
    s.push_str("],\"objs\":[");
    for (i, ob) in r.objs.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); xml::json_str(&mut s, &ob.name); s.push(',');
        s.push_str(if ob.verts.is_some() && ob.faces.is_some() { "1," } else { "0," });
        match parents.get(ob.name.as_slice()) { Some(p) => xml::json_str(&mut s, p), None => s.push_str("null") }
        let mir = ob.matrix.is_some_and(|m| m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0.0);
        s.push_str(if mir { ",1]" } else { ",0]" });
    }
    s.push_str("]}");
    OBJS = r.objs;
    set_result(s.into_bytes());
    0
}}
/// 物 i を芯 (tds.rs) に置き、材質の組ごとの面の並び (前の組に出た面と、範囲の外の面の番号を除く) を作る。
/// 結果は RESULT の JSON [材質の名前 か null (残りの面)…] (面の無い組は入れない)。uv があれば 1 を返す
/// # Safety
/// tds_read の後
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_use(i: usize) -> u32 { unsafe {
    #[allow(static_mut_refs)]
    let ob = &OBJS[i];
    let (v, f) = (ob.verts.as_ref().unwrap(), ob.faces.as_ref().unwrap());
    let (nv, nf) = (v.len() / 3, f.len() / 4);
    crate::mesh::tds::tds_obj(v.as_ptr(), nv, f.as_ptr(), nf, ob.smooth.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()));
    CUR = i;
    let mut used = vec![false; nf];
    let mut lists: Vec<Vec<u32>> = Vec::new();
    let mut s = String::from("[");
    for (name, faces) in &ob.groups {
        let mut list = Vec::new();
        for &x in faces { let x = x as usize; if x < nf && !used[x] { used[x] = true; list.push(x as u32); } }
        if !list.is_empty() { if !lists.is_empty() { s.push(','); } xml::json_str(&mut s, name); lists.push(list); }
    }
    let rest: Vec<u32> = (0..nf).filter(|&x| !used[x]).map(|x| x as u32).collect();
    if !rest.is_empty() { if !lists.is_empty() { s.push(','); } s.push_str("null"); lists.push(rest); }
    s.push(']');
    LISTS = lists;
    set_result(s.into_bytes());
    ob.uv.is_some() as u32
}}
/// tds_use の組 g を三角形にする (tds.rs の tds_emit と同じ。uv は物のテクスチャーの座標)
/// # Safety
/// tds_use の後
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_emit_group(g: usize, want: u32, x0: f64, x1: f64, x2: f64, x3: f64) { unsafe {
    #[allow(static_mut_refs)]
    let (ob, list) = (&OBJS[CUR], &LISTS[g]);
    let (tp, tn) = ob.uv.as_ref().map_or((std::ptr::null(), 0), |t| (t.as_ptr(), t.len()));
    crate::mesh::tds::tds_emit(list.as_ptr(), list.len(), want, tp, tn, x0, x1, x2, x3);
}}
/// 置いた物を捨てる
/// # Safety
/// いつでも
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_read_free() { unsafe { OBJS = Vec::new(); LISTS = Vec::new(); crate::mesh::tds::tds_free(); }}
