// 【追加 0.11973】IFC の物 1 つの属性の表・単位・ファイルの見出しと、STEP の見出し (0.11951 までは TypeScript。控えは tests/unit/ref/text-11973/)。
//   ・ifc_detail  属性の表 (src/app/formats/ifc/ifc-read.ts の IfcModel.detail)
//   ・ifc_units   既定の単位 (同じく addUnit)
//   ・ifc_head    FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA の値の字
//   ・step_head   ISO 10303-21 の見出し (src/app/formats/step/step-read.ts の readStepHead)
// 実体の行は JS が持っているので、js_ifc_ent で要る分だけもらう (種類の名前と日本語の名前の表も JS の側)
use crate::mesh::ifc::scan::args_tape;
use crate::base::jsutil::{js_num_str, js_to_fixed};
use crate::office::common::office_diff::Rd;
use crate::cad::sxf::p21_text::{decode16, units};
use crate::delivery::spec_tables::{trim, upper, w, S};
use crate::base::xml::{js_number, js_ws, json_num, json_str};
use crate::set_result;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_ifc_ent(id: f64) -> i32;   // 実体 id の「種類 \x01 名前 \x01 日本語の名前 \x01 引数」(UTF-8) を ifc_ent_buf に置いて長さを返す (無ければ -1)
}
static mut BUF: Vec<u8> = Vec::new();
/// js_ifc_ent が実体の行を置く受け皿 (len バイト)
#[unsafe(no_mangle)]
pub extern "C" fn ifc_ent_buf(len: usize) -> *mut u8 { let v = unsafe { &mut *(&raw mut BUF) }; v.clear(); v.resize(len, 0); v.as_mut_ptr() }

// ---- 引数の値 --------------------------------------------------------------------------------------------
enum V { Null, Bool(bool), Num(f64), Str(S), Ref(f64), En(S), List(Vec<V>), Ty(S, Box<V>) }
/// 文の引数 (括弧の中) を値の並びにする (JS の parseIfcArgs と同じ)
fn args(raw: &str) -> Vec<V> {
    let mut t = Vec::new();
    args_tape(raw.as_bytes(), &mut t);
    let u: S = raw.encode_utf16().collect();
    fn val(u: &[u16], t: &[u32], i: &mut usize) -> V {   // 字句 1 つから値を作り、i を次へ進める (並び・型つきの値は中身も)
        let at = *i;
        let cut = |k: usize| &u[t[at + k] as usize..t[at + k + 1] as usize];
        match t[at] & 0xFF {
            0 => { *i += 1; V::Null }
            1 => { *i += 1; V::Bool(true) }
            2 => { *i += 1; V::Bool(false) }
            3 if t[at] & 0x100 != 0 => { *i += 2; V::Ref(t[at + 1] as f64) }
            3 => { *i += 3; V::Ref(f64::from_bits(t[at + 1] as u64 | (t[at + 2] as u64) << 32)) }
            4 => { *i += 3; V::En(cut(1).to_vec()) }
            5 => { *i += 3; V::Str(decode16(cut(1), false, false)) }
            6 => { *i += 2; V::List(list(u, t, i, t[at + 1])) }
            7 => {
                *i += 4;
                let mut v = list(u, t, i, t[at + 3]);
                V::Ty(upper(cut(1)), Box::new(if v.len() == 1 { v.remove(0) } else { V::List(v) }))
            }
            _ => { *i += 3; let x = js_number(cut(1)); if x.is_finite() { V::Num(x) } else { V::Str(cut(1).to_vec()) } }
        }
    }
    fn list(u: &[u16], t: &[u32], i: &mut usize, n: u32) -> Vec<V> { (0..n).map(|_| val(u, t, i)).collect() }   // n 個の値の並び
    match val(&u, &t, &mut 0) { V::List(v) => v, _ => Vec::new() }
}
static NULL: V = V::Null;
fn arg(a: &[V], i: usize) -> &V { a.get(i).unwrap_or(&NULL) }   // i 番目の引数 (無ければ null)
fn items(v: &V) -> &[V] { if let V::List(l) = v { l } else { &[] } }   // 並びなら中身
fn ref_of(v: &V) -> Option<f64> { if let V::Ref(r) = v { Some(*r) } else { None } }   // 参照なら番号
fn is_enum(v: &V) -> &[u16] { if let V::En(e) = v { e } else { &[] } }   // 列挙なら名前 (無ければ空)
fn n(v: f64) -> S { w(&js_num_str(v)) }   // 数を JS の String(数) と同じ文字に
/// 値を画面に出す文字にする
fn text(v: &V) -> S {
    match v {
        V::Null => S::new(),
        V::Bool(b) => w(if *b { "はい" } else { "いいえ" }),
        V::Num(x) => n(crate::base::jsnum::js_number(crate::office::common::numfmt::to_precision(*x, 12).as_bytes())),
        V::Str(s) | V::En(s) => s.clone(),
        V::Ref(r) => hash(*r),
        V::Ty(_, v) => text(v),
        V::List(l) => join(l.iter().map(text), ", "),
    }
}
fn join(v: impl Iterator<Item = S>, sep: &str) -> S { let mut o = S::new(); for (i, x) in v.enumerate() { if i > 0 { o.extend(w(sep)); } o.extend(x); } o }   // 区切りを挟んでつなぐ
fn hash(id: f64) -> S { cat(&[&w("#"), &n(id)]) }   // #番号
fn cat(v: &[&[u16]]) -> S { v.concat() }   // 文字の並びをつなぐ
fn or(a: S, b: impl FnOnce() -> S) -> S { if a.is_empty() { b() } else { a } }   // 空なら b
/// JS の String(値)
fn js_string(v: &V) -> S {
    match v {
        V::Null => w("null"),
        V::Bool(b) => w(if *b { "true" } else { "false" }),
        V::Num(x) => n(*x),
        V::Str(s) => s.clone(),
        V::List(l) => join(l.iter().map(|x| if let V::Null = x { S::new() } else { js_string(x) }), ","),
        _ => w("[object Object]"),
    }
}
fn string_or_empty(v: &V) -> S { if let V::Null = v { S::new() } else { js_string(v) } }   // String(v ?? '')

// ---- 単位 ------------------------------------------------------------------------------------------------
// SI 接頭辞は IfcSIPrefix の 16 個すべて。知らない接頭辞は名前のまま付ける
const SI_PREFIX: [(&str, &str); 16] = [("EXA", "E"), ("PETA", "P"), ("TERA", "T"), ("GIGA", "G"), ("MEGA", "M"), ("KILO", "k"), ("HECTO", "h"), ("DECA", "da"),
    ("DECI", "d"), ("CENTI", "c"), ("MILLI", "m"), ("MICRO", "µ"), ("NANO", "n"), ("PICO", "p"), ("FEMTO", "f"), ("ATTO", "a")];
const SI_NAME: [(&str, &str); 15] = [("METRE", "m"), ("SQUARE_METRE", "m²"), ("CUBIC_METRE", "m³"), ("GRAM", "g"), ("SECOND", "s"), ("PASCAL", "Pa"), ("NEWTON", "N"), ("JOULE", "J"),
    ("WATT", "W"), ("RADIAN", "rad"), ("DEGREE_CELSIUS", "℃"), ("KELVIN", "K"), ("HERTZ", "Hz"), ("VOLT", "V"), ("AMPERE", "A")];
const MEASURE_UNIT: [(&str, &str); 19] = [("IFCLENGTHMEASURE", "LENGTHUNIT"), ("IFCPOSITIVELENGTHMEASURE", "LENGTHUNIT"), ("IFCNONNEGATIVELENGTHMEASURE", "LENGTHUNIT"),
    ("IFCAREAMEASURE", "AREAUNIT"), ("IFCVOLUMEMEASURE", "VOLUMEUNIT"), ("IFCMASSMEASURE", "MASSUNIT"), ("IFCPLANEANGLEMEASURE", "PLANEANGLEUNIT"), ("IFCPOSITIVEPLANEANGLEMEASURE", "PLANEANGLEUNIT"),
    ("IFCTHERMODYNAMICTEMPERATUREMEASURE", "THERMODYNAMICTEMPERATUREUNIT"), ("IFCPRESSUREMEASURE", "PRESSUREUNIT"), ("IFCTIMEMEASURE", "TIMEUNIT"), ("IFCFORCEMEASURE", "FORCEUNIT"),
    ("IFCENERGYMEASURE", "ENERGYUNIT"), ("IFCPOWERMEASURE", "POWERUNIT"), ("IFCFREQUENCYMEASURE", "FREQUENCYUNIT"), ("IFCELECTRICCURRENTMEASURE", "ELECTRICCURRENTUNIT"),
    ("IFCELECTRICVOLTAGEMEASURE", "ELECTRICVOLTAGEUNIT"), ("IFCLUMINOUSINTENSITYMEASURE", "LUMINOUSINTENSITYUNIT"), ("IFCSOLIDANGLEMEASURE", "SOLIDANGLEUNIT")];
const QTY_UNIT: [(&str, &str); 5] = [("IFCQUANTITYLENGTH", "LENGTHUNIT"), ("IFCQUANTITYAREA", "AREAUNIT"), ("IFCQUANTITYVOLUME", "VOLUMEUNIT"), ("IFCQUANTITYWEIGHT", "MASSUNIT"), ("IFCQUANTITYTIME", "TIMEUNIT")];
fn look(t: &[(&str, &'static str)], k: &[u16]) -> Option<&'static str> { t.iter().find(|x| crate::delivery::spec_tables::eqs(k, x.0)).map(|x| x.1) }   // 表を引く
fn si_text(p: &[u16], name: &[u16]) -> S {   // SI の接頭語と単位の名前を記号に (表に無ければ元の名前のまま)
    let mut o = if p.is_empty() { S::new() } else { look(&SI_PREFIX, p).map_or_else(|| cat(&[p, &[0x20]]), w) };
    match look(&SI_NAME, name) { Some(s) => o.extend(w(s)), None => o.extend_from_slice(name) }
    o
}

// ---- 実体 ------------------------------------------------------------------------------------------------
struct Ent { ty: String, name: S, jp: S, a: Vec<V> }   // 種類・画面の名前・日本語の名前・引数
#[derive(Default)]
struct Row { name: S, value: S, unit: Option<S>, note: Option<S> }   // 属性の 1 行 (名前・値・単位・注)
type Rows = Vec<Row>;   // 属性の行の並び
struct Model { ents: HashMap<u64, Rc<Ent>>, units: HashMap<S, S>, max_rows: usize }
const ANGLE_MICRO: f64 = 0.000001;   // 百万分の 1 秒
const SPATIAL: [&str; 16] = ["SITE", "BUILDING", "BUILDINGSTOREY", "SPACE", "FACILITY", "FACILITYPART", "BRIDGE", "BRIDGEPART", "ROAD", "ROADPART", "RAILWAY", "RAILWAYPART",
    "MARINEFACILITY", "MARINEPART", "SPATIALZONE", "EXTERNALSPATIALELEMENT"];
impl Model {
    fn new(max_rows: usize) -> Model { Model { ents: HashMap::new(), units: HashMap::new(), max_rows } }   // 空の台帳
    fn ent(&mut self, id: f64) -> Rc<Ent> {   // 実体 (初めてのときに JS からもらって読む。無ければ種類が空)
        if let Some(e) = self.ents.get(&id.to_bits()) { return e.clone(); }
        let len = unsafe { js_ifc_ent(id) };
        let e = if len < 0 { Ent { ty: String::new(), name: S::new(), jp: S::new(), a: Vec::new() } } else {
            let b = unsafe { std::mem::take(&mut *(&raw mut BUF)) };
            let s = String::from_utf8_lossy(&b[..len as usize]);
            let mut p = s.splitn(4, '\x01');
            let mut g = || p.next().unwrap_or("");
            Ent { ty: g().to_string(), name: w(g()), jp: w(g()), a: args(g()) }
        };
        let e = Rc::new(e);
        self.ents.insert(id.to_bits(), e.clone());
        e
    }
    fn unit_of(&self, k: &str) -> S { self.units.get(&w(k)).cloned().unwrap_or_default() }   // 量の種類の既定の単位
    fn named_unit(&mut self, v: &V) -> S {   // 単位の定義の字
        let Some(r) = ref_of(v) else { return S::new() };
        let e = self.ent(r);
        match &e.ty[..] {
            "IFCSIUNIT" => { let nm = is_enum(arg(&e.a, 3)); if nm.is_empty() { S::new() } else { si_text(is_enum(arg(&e.a, 2)), nm) } }
            "IFCCONVERSIONBASEDUNIT" | "IFCCONVERSIONBASEDUNITWITHOFFSET" | "IFCCONTEXTDEPENDENTUNIT" => text(arg(&e.a, 2)),
            _ => S::new(),
        }
    }
    fn measure_unit(&self, v: &V) -> S { if let V::Ty(t, _) = v { look(&MEASURE_UNIT, t).map_or(S::new(), |k| self.unit_of(k)) } else { S::new() } }   // 値の型から単位の字を決める
    /// 数量 1 つ。複合数量は中の数量をたどって字下げで並べる (深さ 8 まで・同じものは 1 回)
    fn quantity(&mut self, id: f64, rows: &mut Rows, d: usize, seen: &mut HashSet<u64>) {
        if d > 8 || !seen.insert(id.to_bits()) { return; }
        let e = self.ent(id);
        let (name, note) = (indent(d, arg(&e.a, 0)), Some(text(arg(&e.a, 1))));
        if e.ty == "IFCPHYSICALCOMPLEXQUANTITY" {
            rows.push(Row { name, note, ..Default::default() });
            for x in items(arg(&e.a, 2)) { if let Some(r) = ref_of(x) { self.quantity(r, rows, d + 1, seen); } }
            return;
        }
        let u = self.named_unit(arg(&e.a, 2));
        let unit = or(u, || QTY_UNIT.iter().find(|x| x.0 == e.ty).map_or(S::new(), |x| self.unit_of(x.1)));
        rows.push(Row { name, value: text(arg(&e.a, 3)), unit: Some(unit), note });
    }
    /// プロパティ 1 つを表の行にする (複合プロパティは中を下げて、行の数は上限まで)
    fn property(&mut self, id: f64, rows: &mut Rows, d: usize) {
        if rows.len() > self.max_rows { return; }
        if rows.len() == self.max_rows { rows.push(Row { name: w("(件数が多いので、ここから先は省きました)"), ..Default::default() }); return; }
        let e = self.ent(id);
        let a = &e.a;
        let name = indent(d, arg(a, 0));
        let note = Some(text(arg(a, 1)));
        match &e.ty[..] {
            "IFCPROPERTYSINGLEVALUE" => {
                let u = self.named_unit(arg(a, 3));
                rows.push(Row { name, value: text(arg(a, 2)), unit: Some(or(u, || self.measure_unit(arg(a, 2)))), note });
            }
            "IFCPROPERTYENUMERATEDVALUE" | "IFCPROPERTYLISTVALUE" => {
                let vals = if let V::List(l) = arg(a, 2) { &l[..] } else { std::slice::from_ref(arg(a, 2)) };
                // 明示の単位 (列挙は参照先の IfcPropertyEnumeration の 3 番目、リストは 4 番目) を先に、無ければ値の型の既定の単位
                let u = if e.ty == "IFCPROPERTYLISTVALUE" { self.named_unit(arg(a, 3)) } else {
                    match ref_of(arg(a, 3)) { Some(r) => { let q = self.ent(r); if q.ty == "IFCPROPERTYENUMERATION" { self.named_unit(arg(&q.a, 2)) } else { S::new() } } None => S::new() }
                };
                let first = vals.iter().find(|v| !matches!(v, V::Null)).unwrap_or(&NULL);
                rows.push(Row { name, value: join(vals.iter().map(text), ", "), unit: Some(or(u, || self.measure_unit(first))), note });
            }
            "IFCPROPERTYBOUNDEDVALUE" => {
                let (lo, hi, sp) = (text(arg(a, 3)), text(arg(a, 2)), text(arg(a, 5)));
                let r = [2, 3].into_iter().map(|i| arg(a, i)).find(|v| !matches!(v, V::Null)).unwrap_or(arg(a, 5));
                let mut value = cat(&[&lo, &w(" 〜 "), &hi]);
                if !sp.is_empty() { value.extend(cat(&[&w(" (設定値 "), &sp, &w(")")])); }
                let u = self.named_unit(arg(a, 4));
                rows.push(Row { name, value, unit: Some(or(u, || self.measure_unit(r))), note });
            }
            "IFCCOMPLEXPROPERTY" => {
                rows.push(Row { name, ..Default::default() });
                if d < 8 { for x in items(arg(a, 3)) { if let Some(r) = ref_of(x) { self.property(r, rows, d + 1); } } }
            }
            "" => {}
            _ => rows.push(Row { name, value: cat(&[&w("("), &e.name, &w(")")]), ..Default::default() }),
        }
    }
    /// 物に付いた定義 (プロパティセット・数量) を表の区切りにして足す
    fn definition(&mut self, id: f64, out: &mut Vec<(S, Rows)>, tail: &str) {
        let e = self.ent(id);
        let a = &e.a;
        let title = |t: S| if tail.is_empty() { t } else { cat(&[&t, &w(" "), &w(tail)]) };
        let mut rows = Rows::new();
        if e.ty == "IFCPROPERTYSET" {
            for x in items(arg(a, 4)) { if let Some(r) = ref_of(x) { self.property(r, &mut rows, 0); } }
            out.push((title(or(text(arg(a, 2)), || w("プロパティ"))), rows));
        } else if e.ty == "IFCELEMENTQUANTITY" {
            for x in items(arg(a, 5)) { if let Some(r) = ref_of(x) { self.quantity(r, &mut rows, 0, &mut HashSet::new()); } }
            out.push((title(cat(&[&or(text(arg(a, 2)), || w("数量")), &w(" (数量)")])), rows));
        } else if !a.is_empty() && !e.ty.is_empty() {   // 2x3 の Pset 相当の決まった定義 (IfcDoorLiningProperties など) は値を並べるだけ
            for (i, v) in a.iter().skip(4).enumerate() { let value = text(v); if !value.is_empty() { rows.push(Row { name: n(i as f64 + 1.0), value, ..Default::default() }); } }
            out.push((title(e.name.clone()), rows));
        }
    }
    /// 材料。行の数とたどる回数に上限を置き、今たどっている番号には戻らない (path)
    fn material(&mut self, id: f64, rows: &mut Rows, d: usize, calls: &mut usize, path: &mut Vec<u64>) {
        if d > 6 || rows.len() >= self.max_rows { return; }
        *calls += 1;
        if *calls > self.max_rows * 4 || path.contains(&id.to_bits()) { return; }
        path.push(id.to_bits());
        let e = self.ent(id);
        let a = &e.a;
        let sub = match &e.ty[..] { "IFCMATERIALLIST" | "IFCMATERIALLAYERSET" => Some(0), "IFCMATERIALCONSTITUENTSET" | "IFCMATERIALPROFILESET" => Some(2), _ => None };
        match &e.ty[..] {
            _ if sub.is_some() => for x in items(arg(a, sub.unwrap_or(0))) { if let Some(r) = ref_of(x) { self.material(r, rows, d + 1, calls, path); } },
            "IFCMATERIAL" => rows.push(Row { name: w("材料"), value: text(arg(a, 0)), ..Default::default() }),
            "IFCMATERIALLAYERSETUSAGE" | "IFCMATERIALPROFILESETUSAGE" => if let Some(r) = ref_of(arg(a, 0)) { self.material(r, rows, d + 1, calls, path); },
            "IFCMATERIALLAYER" => {
                let value = match ref_of(arg(a, 0)) { Some(r) => text(arg(&self.ent(r).a, 0)), None => w("(空気層など)") };
                let t = text(arg(a, 1));
                let unit = Some(if t.is_empty() { t } else { cat(&[&w("厚さ "), &t, &w(" "), &self.unit_of("LENGTHUNIT")]) });
                rows.push(Row { name: w("層"), value, unit, note: None });
            }
            "IFCMATERIALCONSTITUENT" | "IFCMATERIALPROFILE" => {
                let value = match ref_of(arg(a, 2)) { Some(r) => text(arg(&self.ent(r).a, 0)), None => S::new() };
                rows.push(Row { name: or(text(arg(a, 0)), || w("材料")), value, ..Default::default() });
            }
            "" => {}
            _ => rows.push(Row { name: e.name.clone(), value: hash(id), ..Default::default() }),
        }
        path.pop();
    }
    fn system_of(&mut self, c: f64) -> S {   // 分類の体系の名前
        let e = self.ent(c);
        let v = arg(&e.a, 3);
        if e.ty != "IFCCLASSIFICATIONREFERENCE" { return or(text(v), || hash(c)); }
        match ref_of(v) { Some(s) => { let q = self.ent(s); or(text(arg(&q.a, 3)), || hash(s)) } None => S::new() }
    }
}
fn indent(d: usize, v: &V) -> S { let mut o = vec![0x3000; d]; o.extend(text(v)); o }   // 段の数だけ全角の空白で下げた名前
/// IfcCompoundPlaneAngleMeasure (度, 分, 秒, 百万分の 1 秒) を度分秒の文字にする
fn lat_long(v: &V) -> S {
    let l = items(v);
    let x: Vec<f64> = l.iter().filter_map(|x| if let V::Num(x) = x { Some(*x) } else { None }).collect();
    if x.len() < 3 || x.len() != l.len() { return S::new(); }
    let (d, m, s, u) = (x[0], x[1], x[2], x.get(3).copied().unwrap_or(0.0));
    let neg = d < 0.0 || m < 0.0 || s < 0.0 || u < 0.0;
    let sec = s.abs() + u.abs() * ANGLE_MICRO;
    let dec = d.abs() + m.abs() / 60.0 + sec / 3600.0;
    w(&format!("{}{}°{}′{}″ ({}°)", if neg { "-" } else { "" }, js_num_str(d.abs()), js_num_str(m.abs()), js_to_fixed(sec, 2), js_to_fixed(if neg { -dec } else { dec }, 6)))
}
fn rows_json(o: &mut String, rows: &Rows) {   // 表の行の並びを JSON に (単位・補足は有るときだけ)
    o.push('[');
    for (i, r) in rows.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"name\":"); json_str(o, &r.name);
        o.push_str(",\"value\":"); json_str(o, &r.value);
        if let Some(u) = &r.unit { o.push_str(",\"unit\":"); json_str(o, u); }
        if let Some(u) = &r.note { o.push_str(",\"note\":"); json_str(o, u); }
        o.push('}');
    }
    o.push(']');
}
fn nums(r: &mut Rd) -> Vec<f64> { (0..r.cnt()).map(|_| r.num()).collect() }   // 個数つきの数の並び
unsafe fn rd<'a>(pool: *const u16, pn: usize, shape: *const f64, sn: usize) -> Rd<'a> { unsafe { Rd { shape: if sn == 0 { &[] } else { std::slice::from_raw_parts(shape, sn) }, pool: units(pool, pn), i: 0, at: 0 } }}   // 呼び手が渡した文字の溜まりと数の並びを読む口にする

/// 物 1 つの属性の表 (JSON)。形: [番号, 節の上限, 行の合計の上限, 1 つの節の行の上限, 型の有無, 型の番号 (型の名前などは JS からもらう実体の行で見る),
/// 付いた定義 (数, 番号…), 材料 (同じ形), 分類 (同じ形), 型の分類 (同じ形), 単位の数, (種類, 字)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_detail(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let (id, max_sec, max_sum) = (r.num(), r.cnt(), r.cnt());
    let mut m = Model::new(r.cnt());
    let ty = if r.num() != 0.0 { Some(r.num()) } else { r.num(); None };
    let (props, mats, own_cls, type_cls) = (nums(&mut r), nums(&mut r), nums(&mut r), nums(&mut r));
    for _ in 0..r.cnt() { let k = r.s().to_vec(); let v = r.s().to_vec(); m.units.insert(k, v); }
    let e = m.ent(id);
    let a = &e.a;
    let mut base = Rows::new();
    let add = |base: &mut Rows, name: &str, value: S| if !value.is_empty() { base.push(Row { name: w(name), value, ..Default::default() }); };
    base.push(Row { name: w("種類"), value: if e.jp.is_empty() { e.name.clone() } else { cat(&[&e.name, &w(" ("), &e.jp, &w(")")]) }, ..Default::default() });
    base.push(Row { name: w("STEP の番号"), value: hash(id), ..Default::default() });
    for (k, i) in [("GlobalId", 0), ("名前 (Name)", 2), ("説明 (Description)", 3), ("ObjectType", 4)] { add(&mut base, k, text(arg(a, i))); }
    let length = |m: &Model, name: &str, v: S, base: &mut Rows| if !v.is_empty() { base.push(Row { name: w(name), value: v, unit: Some(m.unit_of("LENGTHUNIT")), note: None }); };
    if e.ty == "IFCPROJECT" { add(&mut base, "LongName", text(arg(a, 5))); add(&mut base, "Phase", text(arg(a, 6))); }
    else if e.ty.strip_prefix("IFC").is_some_and(|t| SPATIAL.contains(&t)) {
        add(&mut base, "LongName", text(arg(a, 7)));
        if e.ty == "IFCBUILDINGSTOREY" { length(&m, "高さ (Elevation)", text(arg(a, 9)), &mut base); }
        if e.ty == "IFCSITE" {
            add(&mut base, "緯度", lat_long(arg(a, 9)));
            add(&mut base, "経度", lat_long(arg(a, 10)));
            length(&m, "標高 (RefElevation)", text(arg(a, 11)), &mut base);
            add(&mut base, "地番 (LandTitleNumber)", text(arg(a, 12)));
        }
    } else { add(&mut base, "タグ (Tag)", text(arg(a, 7))); }
    // 定義の種類 (PredefinedType): 列挙の値を 1 つだけ出す
    if let Some(v) = a.iter().skip(4).rev().map(is_enum).find(|v| !v.is_empty()) { add(&mut base, "区分 (列挙)", v.to_vec()); }
    let mut sec: Vec<(S, Rows)> = Vec::new();
    // 同じ定義は 1 回だけ出し、節の数と行の合計にも上限を置く (超えたら 1 行で知らせて止める)。型からの分と物に付いた分は別に出す
    let (mut sum, mut cut) = (0, false);
    let mut add_def = |m: &mut Model, r: f64, sec: &mut Vec<(S, Rows)>, tail: &str| -> bool {
        if cut { return false; }
        if sec.len() >= max_sec || sum >= max_sum {
            cut = true;
            sec.push((w("(省略)"), vec![Row { name: w("属性の集まりが多いので、ここから先は省きました"), ..Default::default() }]));
            return false;
        }
        let k = sec.len();
        m.definition(r, sec, tail);
        sum += sec[k..].iter().map(|x| x.1.len()).sum::<usize>();
        true
    };
    let is_str = |v: &V| -> S { if let V::Str(s) = v { s.clone() } else { S::new() } };
    if let Some(t) = ty {
        let te = m.ent(t);
        sec.push((w("型 (Type)"), vec![Row { name: te.name.clone(), value: or(is_str(arg(&te.a, 2)), || hash(t)), ..Default::default() }]));
        // 同じ定義が物にも直に付いていれば、型からの方は出さない (直の方で 1 回だけ出す)
        let mut done: HashSet<u64> = props.iter().map(|x| x.to_bits()).collect();
        for x in items(arg(&te.a, 5)) { if let Some(r) = ref_of(x) && done.insert(r.to_bits()) && !add_def(&mut m, r, &mut sec, "(型から)") { break; } }
    }
    let mut done = HashSet::new();
    for &d in &props { if done.insert(d.to_bits()) && !add_def(&mut m, d, &mut sec, "") { break; } }
    let mut mat = Rows::new();
    for &x in &mats { m.material(x, &mut mat, 0, &mut 0, &mut Vec::new()); }
    if !mat.is_empty() { sec.push((w("材料"), mat)); }
    // 型に付いた分類も「(型から)」と添えて出す。物に同じ体系の分類があれば物の方だけ
    let own_sys: HashSet<S> = own_cls.iter().map(|&c| m.system_of(c)).filter(|s| !s.is_empty()).collect();
    let has = |c: f64| own_cls.iter().any(|x| x.to_bits() == c.to_bits());
    let from_type: Vec<f64> = type_cls.iter().copied().filter(|&c| !has(c) && !own_sys.contains(&m.system_of(c))).collect();
    let mut cls = Rows::new();
    for (&c, note) in own_cls.iter().map(|c| (c, None)).chain(from_type.iter().map(|c| (c, Some(w("(型から)"))))) {
        let q = m.ent(c);
        let g = |i: usize| text(arg(&q.a, i));
        if q.ty == "IFCCLASSIFICATIONREFERENCE" { cls.push(Row { name: or(or(g(2), || g(1)), || hash(c)), value: g(1), unit: None, note }); }
        else if q.ty == "IFCCLASSIFICATION" { cls.push(Row { name: g(3), value: g(2), unit: None, note }); }
    }
    if !cls.is_empty() { sec.push((w("分類"), cls)); }
    let title = or(is_str(arg(a, 2)), || or(is_str(arg(a, 3)), || e.name.clone()));
    let mut o = String::from("{\"id\":");
    json_num(&mut o, id);
    o.push_str(",\"type\":"); json_str(&mut o, &w(&e.ty));
    o.push_str(",\"title\":"); json_str(&mut o, &title);
    o.push_str(",\"base\":"); rows_json(&mut o, &base);
    o.push_str(",\"sections\":[");
    for (i, (t, rows)) in sec.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"title\":"); json_str(&mut o, t); o.push_str(",\"rows\":"); rows_json(&mut o, rows); o.push('}');
    }
    o.push_str("]}");
    set_result(o.into_bytes());
}}
/// 単位の定義の番号の並びから、[種類, 字, …] (JSON。後のものが先のものに勝つ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_units(p: *const f64, k: usize) { unsafe {
    let mut m = Model::new(0);
    let mut o = String::from("[");
    for &id in if k == 0 { &[][..] } else { std::slice::from_raw_parts(p, k) } {
        let e = m.ent(id);
        let kind = is_enum(arg(&e.a, 1));
        if kind.is_empty() { continue; }
        let t = match &e.ty[..] {
            "IFCSIUNIT" => { let nm = is_enum(arg(&e.a, 3)); if nm.is_empty() { continue; } si_text(is_enum(arg(&e.a, 2)), nm) }
            "IFCCONVERSIONBASEDUNIT" | "IFCCONVERSIONBASEDUNITWITHOFFSET" => string_or_empty(arg(&e.a, 2)),
            _ => continue,
        };
        if o.len() > 1 { o.push(','); }
        json_str(&mut o, kind); o.push(','); json_str(&mut o, &t);
    }
    o.push(']');
    set_result(o.into_bytes());
}}

// ---- 見出し ----------------------------------------------------------------------------------------------
fn skip_ws(s: &[u16], mut i: usize) -> usize { while i < s.len() && js_ws(s[i]) { i += 1; } i }   // 空白を飛ばした位置
fn lead(s: &[u16], t: &str) -> bool { s.len() >= t.len() && t.bytes().zip(s).all(|(c, &x)| x < 0x80 && (x as u8).to_ascii_uppercase() == c) }   // t (大文字) で始まるか (大小の字を問わない)
/// 見出しの文「名前 (」の種類 (0 = FILE_DESCRIPTION、1 = FILE_NAME、2 = FILE_SCHEMA) と、括弧の次の位置
fn head_kind(s: &[u16]) -> Option<(usize, usize)> {
    ["FILE_DESCRIPTION", "FILE_NAME", "FILE_SCHEMA"].iter().position(|t| lead(s, t) && { let i = skip_ws(s, t.len()); s.get(i) == Some(&0x28) })
        .map(|k| (k, skip_ws(s, [16, 9, 11][k]) + 1))
}
fn texts(o: &mut String, v: impl Iterator<Item = S>) { o.push('['); for (i, x) in v.enumerate() { if i > 0 { o.push(','); } json_str(o, &x); } o.push(']'); }   // 文字の並びを JSON の配列で足す
/// IFC の見出しの文 1 つ。答え (JSON): [種類, [引数ごとの字…]] か、見出しの文でなければ null。FILE_SCHEMA は字が 1 つ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_head(p: *const u16, len: usize) { unsafe {
    let s = units(p, len);
    let mut o = String::from("null");
    if let Some((k, i)) = head_kind(s) {
        // JS の s.slice(i, s.lastIndexOf(')')) と同じ (閉じの括弧が無ければ終わりの 1 字を除く)
        let e = s.iter().rposition(|&c| c == 0x29).unwrap_or(s.len() - 1);
        let a = args(&String::from_utf16_lossy(if e > i { &s[i..e] } else { &[] }));
        o = format!("[{k},");
        if k == 2 { let v = arg(&a, 0); let v = if let V::List(l) = v { arg(l, 0) } else { v }; texts(&mut o, [string_or_empty(v)].into_iter()); }
        else { texts(&mut o, a.iter().map(text)); }
        o.push(']');
    }
    set_result(o.into_bytes());
}}
/// 文を、文字列 ('…' の '' を含む) と注釈 (/* … */) を見分けて ; で区切る。注釈は空白 1 つにする
fn statements(t: &[u16], mut i: usize, max: usize) -> Vec<S> {
    let mut out = Vec::new();
    let mut cur = S::new();
    let nx = |i: usize| t.get(i + 1).copied().unwrap_or(0);
    while i < t.len() && out.len() < max {
        let c = t[i];
        if c == 0x27 {
            let st = i;
            i += 1;
            while i < t.len() { if t[i] == 0x27 { if nx(i) == 0x27 { i += 1; } else { break; } } i += 1; }
            cur.extend_from_slice(&t[st..t.len().min(i + 1)]);
        } else if c == 0x2F && nx(i) == 0x2A {
            let Some(e) = crate::cad::sxf::p21_text::index16(t, i + 2, b"*/") else { break };
            cur.push(0x20);
            i = e + 1;
        } else if c == 0x3B { out.push(trim(&cur).to_vec()); cur.clear(); }
        else { cur.push(c); }
        i += 1;
    }
    out
}
/// STEP の見出し (JSON の {schema, name, desc, complete})。ISO 10303-21 でなければ null
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_head(p: *const u16, len: usize) { unsafe {
    let t = units(p, len);
    let t = t.strip_prefix(&[0xFEFF]).unwrap_or(t);
    let i = skip_ws(t, 0);
    let j = skip_ws(t, i + 12);
    if !crate::cad::sxf::p21_text::starts16(t, i, b"ISO-10303-21") || t.get(j) != Some(&0x3B) { set_result(b"null".to_vec()); return; }
    let mut schema = S::new();
    let mut lists = [String::from("[]"), String::from("[]")];   // desc・name
    let mut complete = false;
    fn flat(v: &V, o: &mut Vec<S>) { if let V::List(l) = v { for x in l { flat(x, o); } } else { let t = text(v); if !t.is_empty() { o.push(t); } } }   // 入れ子の並びを平たい字の並びにする (空は除く)
    let all = |v: &V| { let mut o = Vec::new(); flat(v, &mut o); join(o.into_iter(), ", ") };
    let st = statements(t, j + 1, 64);
    if st.first().is_some_and(|s| s.len() == 6 && lead(s, "HEADER")) {
        for s in &st[1..] {
            if s.len() == 6 && lead(s, "ENDSEC") { complete = true; break; }
            let Some((k, i)) = head_kind(s) else { continue };
            if s.last() != Some(&0x29) { continue; }
            let a = args(&String::from_utf16_lossy(&s[i..s.len() - 1]));
            if k == 2 { schema = all(arg(&a, 0)); } else { let mut o = String::new(); texts(&mut o, a.iter().map(all)); lists[k] = o; }
        }
    }
    let mut o = String::from("{\"schema\":");
    json_str(&mut o, &schema);
    o.push_str(&format!(",\"name\":{},\"desc\":{},\"complete\":{complete}}}", lists[1], lists[0]));
    set_result(o.into_bytes());
}}
