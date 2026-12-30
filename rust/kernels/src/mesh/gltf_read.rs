// 【追加 0.10981】glTF 2.0 の読み (src/mesh/gltf.ts の sniffGltf・readGltf の JSON・GLB の入れ物・バッファー・bufferView・accessor・
// meshopt の呼び出し・材質と貼る画像・場面と節の木・Draco の結果の当てはめ・GPU の並べ・情報。0.10980 までの TypeScript は
// tests/unit/ref/mesh-10981/gltf.ts)。数の芯 (accessor の値・疎な値・帯と扇・線・画像の座標の変換・色の和) は前から gltf.rs。
// 形 (GeomBuilder) を作るのは JS。meshopt の復号 (meshoptimizer) と Draco の復号は JS の部品のまま (meshopt は js_gltf_meshopt で同期に呼ぶ)。
//
// 前の TypeScript は JSON の値を any で扱っていた。ここは JS の値の決まり (?.・??・真偽・String()・Number()・a[b] の鍵・for…of・
// SameValueZero の Map と Set) を写して、型の違う値でも同じに動く。前の TypeScript が英語の TypeError で止まった所
// (null の属性・配列でない値の forEach など) は、MeshError (corrupt) で止める (直し)。
//
//   gltf_sniff(頭, 頭の長さ, ファイルの長さ) → 1 = glTF らしい (頭は 1 MB まで)
//   gltf_ext(名前 u16, 長さ, 位置, 長さ) = 別のファイル (gltf_open の前に。位置のバイトは gltf_close まで置いたまま)
//   gltf_open(位置, 長さ) → RESULT {e: ["m", 符号, 文] か ["t"]} か {w: 手順, mo: meshopt を使うか}。ファイルのバイトは gltf_close まで置いたまま
//   gltf_mats(meshopt を使えるか) → 手順 (材質・画像・場面の知らせ)
//   gltf_draco_next() → -1 = 終わり、1 = 塊を戻す、2 = 誤り。RESULT {w: 手順, ids: [番号…]} (1 のときは gltf_draco_ptr・gltf_draco_len の塊を戻す)
//     gltf_draco_attr(番号の順, 位置, 数, 成分, 正規化) と gltf_draco_idx(位置, 数) で戻した値を渡し、gltf_draco_end() → 手順。
//     戻せなければ gltf_draco_fail()
//   gltf_walk() → 手順 (要素・入れ物・形・線・知らせ・進み具合)。gltf_end() → 情報。gltf_close() で放す
//   手順: ["w", 文, 鍵 か null]、["t", 番号, wrap があるか, wrapS, wrapT, cut, name があるか, name, バイト (置き場の番号 か -1), mime があるか, mime]、
//     ["s", 材質, 名前, [r, g, b], 種類, 画像の名前があるか, 画像の名前, 画像の番号 か -1, 不透明度があるか, 不透明度, roughness があるか, roughness, metallic があるか, metallic]、
//     ["e", 名前, className, categoryName, typeName, familyName か null]、["b", 鍵, 種類 (0 既定・1 頂点の色・2 材質・3 材質 + 頂点の色), 材質, [r, g, b], 名前]、
//     ["m", 要素, 位置, 法線 か -1, 番号 か -1, 順の番号の数 か -1, 行列, uv か -1]、["l", 線, 行列]、["p", 進み具合]
//   置き場 (gltf_arr_ptr・gltf_arr_len・gltf_arr_kind): 0 = Float32Array、1 = Uint32Array、2 = Float64Array、3 = Uint8Array
//   数で有限でないもの (NaN・±Infinity) は JSON で "NaN" などの文字にする (JS が Number() で戻す)
use crate::cad::common::acis::{cos, sin};
use crate::base::jsutil::{js_num_str, FxMap};
use crate::base::xml;
use std::rc::Rc;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_pow(x: f64, y: f64) -> f64;   // JS の Math.pow を呼ぶ (wasm の外の部品)
    /// meshopt の復号 (JS の MeshoptDecoder.decodeGltfBuffer)。1 = できた
    fn js_gltf_meshopt(out: *mut u8, count: u32, stride: u32, src: *const u8, len: u32, mode: u32, filter: *const u16, flen: u32) -> u32;
}

const MESH_TRIS: f64 = 20_000_000.0;                 // limits.ts の MESH_TRIS
const MESHOPT_BYTES: f64 = 1024.0 * 1048576.0;      // limits.ts の MESH_MESHOPT_BYTES
const SUPPORTED: &[&str] = &["KHR_mesh_quantization", "KHR_materials_unlit", "KHR_materials_emissive_strength", "KHR_texture_transform", "KHR_materials_pbrSpecularGlossiness", "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_dispersion", "KHR_materials_diffuse_transmission", "KHR_materials_variants", "KHR_lights_punctual", "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif", "EXT_mesh_gpu_instancing", "KHR_xmp_json_ld", "KHR_animation_pointer", "KHR_node_visibility"];
// JS の組み込みの原型の名前 (a[鍵] で関数が返る)
const P_OBJ: &[&str] = &["constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString"];
const P_ARR: &[&str] = &["at", "concat", "copyWithin", "fill", "find", "findIndex", "findLast", "findLastIndex", "lastIndexOf", "pop", "push", "reverse", "shift", "unshift", "slice", "sort", "splice", "includes", "indexOf", "join", "keys", "entries", "values", "forEach", "filter", "flat", "flatMap", "map", "every", "some", "reduce", "reduceRight", "toReversed", "toSorted", "toSpliced", "with"];
const P_STR: &[&str] = &["anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "fontcolor", "fontsize", "fixed", "includes", "indexOf", "isWellFormed", "italics", "lastIndexOf", "link", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice", "small", "split", "strike", "sub", "substr", "substring", "sup", "startsWith", "toString", "toWellFormed", "trim", "trimStart", "trimLeft", "trimEnd", "trimRight", "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toUpperCase", "valueOf"];
const P_NUM: &[&str] = &["toExponential", "toFixed", "toPrecision", "toString", "valueOf", "toLocaleString"];

pub(crate) type S = Rc<[u16]>;   // UTF-16 の文字 (写さずに分け合う)
fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // Rust の &str を JS の文字列と同じ UTF-16 の並びにする
fn eq_s(a: &[u16], b: &str) -> bool { a.len() == b.len() && a.iter().zip(b.bytes()).all(|(&x, y)| x == y as u16) }   // UTF-16 の列 a が ASCII の文字列 b と等しいか
fn in_list(k: &[u16], l: &[&str]) -> bool { l.iter().any(|s| eq_s(k, s)) }   // キー k が一覧 l のどれかと等しいか

/// JS の値。A・O は Js の中の配列・物の番号。F は組み込みの関数 (原型の名前で取った物)。E は {} (?? {} の既定)
#[derive(Clone)]
pub(crate) enum V { U, N, B(bool), D(f64), S(S), A(u32), O(u32), F, E }
/// SameValueZero の鍵 (Map・Set)
#[derive(Clone, PartialEq, Eq, Hash)]
enum K { U, N, B(bool), D(u64), S(S), A(u32), O(u32), F, E }
pub(crate) enum Er { Type, Unr(Vec<u16>), Mesh(&'static str, Vec<u16>) }   // 読みの誤り (Type は JS の TypeError、Unr は未対応、Mesh は形の誤り)
pub(crate) type R<T> = Result<T, Er>;   // 読みの結果 (だめなら誤り Er)
fn unr(v: Vec<u16>) -> Er { Er::Unr(v) }   // Er::Unr (未対応の知らせ) を作る

/// 文を作る
struct T(Vec<u16>);
impl T {
    fn n() -> T { T(Vec::new()) }   // 空の文を作る
    fn s(mut self, x: &str) -> T { self.0.extend(x.encode_utf16()); self }   // ASCII/UTF-8 の文字列を UTF-16 にして末尾に足す
    fn v(mut self, x: &[u16]) -> T { self.0.extend_from_slice(x); self }   // UTF-16 の列をそのまま末尾に足す
}

pub(crate) struct Obj { pub(crate) keys: Vec<S>, pub(crate) vals: Vec<V>, ix: Option<FxMap<S, usize>> }
/// 【変更 0.10990】geo_map.rs (TopoJSON) からも使う
pub(crate) struct Js { pub(crate) arrs: Vec<Vec<V>>, pub(crate) objs: Vec<Obj> }

/// 配列の添え字の鍵 (0 から 2^32-2 の整数を正しい形で書いたもの)
fn canon_index(k: &[u16]) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k[0] == 48) || !k.iter().all(|&c| (48..=57).contains(&c)) { return None; }
    let n: u64 = k.iter().fold(0u64, |a, &c| a * 10 + (c - 48) as u64);
    if n < 4294967295 { Some(n as u32) } else { None }
}
fn num_key(x: f64) -> K { if x == 0.0 { K::D(0) } else if x.is_nan() { K::D(0x7ff8000000000000) } else { K::D(x.to_bits()) } }   // 数を連想配列のキーにする (0 と -0 は同じ、NaN は 1 つにまとめる)
fn key(v: &V) -> K {   // JS の値を連想配列のキー K にする (同じ値は同じキー)
    match v { V::U => K::U, V::N => K::N, V::B(b) => K::B(*b), V::D(x) => num_key(*x), V::S(s) => K::S(s.clone()), V::A(i) => K::A(*i), V::O(i) => K::O(*i), V::F => K::F, V::E => K::E }
}
pub(crate) fn nullish(v: &V) -> bool { matches!(v, V::U | V::N) }   // undefined か null か
fn is_u(v: &V) -> bool { matches!(v, V::U) }   // undefined か
pub(crate) fn truthy(v: &V) -> bool {   // JS の真偽値への変換 (undefined・null・0・NaN・空文字は偽)
    match v { V::U | V::N => false, V::B(b) => *b, V::D(x) => *x != 0.0 && !x.is_nan(), V::S(s) => !s.is_empty(), _ => true }
}
fn or(v: V, d: V) -> V { if nullish(&v) { d } else { v } }   // v が undefined/null なら既定値 d を返す (JS の ??)
fn num_is(v: &V, n: f64) -> bool { matches!(v, V::D(x) if *x == n) }   // v が数で n と等しいか
fn str_is(v: &V, s: &str) -> bool { matches!(v, V::S(t) if eq_s(t, s)) }   // v が文字列で s と等しいか
fn js_min(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == 0.0 && b == 0.0 { if a.is_sign_negative() { a } else { b } } else if a < b { a } else { b } }   // JS の Math.min (NaN は NaN、-0 は 0 より小さい)
fn js_max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == 0.0 && b == 0.0 { if a.is_sign_positive() { a } else { b } } else if a > b { a } else { b } }   // JS の Math.max (NaN は NaN、+0 は -0 より大きい)
pub(crate) fn to_int32(v: f64) -> i32 {   // JS の ToInt32 (2^32 の剰余で 32 ビット符号つき整数にする)
    if v > -2147483649.0 && v < 2147483648.0 { return v as i32; }
    if !v.is_finite() { return 0; }
    v.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32
}

impl Js {
    fn arr(&mut self, v: Vec<V>) -> V { self.arrs.push(v); V::A(self.arrs.len() as u32 - 1) }   // 配列を作って V::A で返す
    fn own(&self, o: u32, k: &[u16]) -> Option<&V> {   // オブジェクト o が自分で持つキー k の値 (継承は見ない)
        let ob = &self.objs[o as usize];
        if let Some(ix) = &ob.ix { return ix.get(k).map(|&i| &ob.vals[i]); }
        ob.keys.iter().position(|x| &x[..] == k).map(|i| &ob.vals[i])
    }
    /// a[k] (k は鍵の文字)。a が null・undefined なら TypeError
    pub(crate) fn get(&self, v: &V, k: &[u16]) -> R<V> {
        Ok(match v {
            V::U | V::N => return Err(Er::Type),
            V::S(s) => {
                if let Some(i) = canon_index(k) && (i as usize) < s.len() { return Ok(V::S(Rc::from(&s[i as usize..i as usize + 1]))); }
                if eq_s(k, "length") { V::D(s.len() as f64) } else if in_list(k, P_STR) || in_list(k, P_OBJ) || eq_s(k, "constructor") { V::F } else { V::U }
            }
            V::A(a) => {
                let a = &self.arrs[*a as usize];
                if let Some(i) = canon_index(k) { return Ok(a.get(i as usize).cloned().unwrap_or(V::U)); }
                if eq_s(k, "length") { V::D(a.len() as f64) } else if in_list(k, P_ARR) || in_list(k, P_OBJ) { V::F } else { V::U }
            }
            V::O(o) => match self.own(*o, k) { Some(x) => x.clone(), None => if in_list(k, P_OBJ) { V::F } else { V::U } },
            V::E => if in_list(k, P_OBJ) { V::F } else { V::U },
            V::D(_) | V::B(_) => if in_list(k, P_NUM) || in_list(k, P_OBJ) { V::F } else { V::U },
            V::F => V::U,
        })
    }
    pub(crate) fn g(&self, v: &V, k: &str) -> R<V> { self.get(v, &u(k)) }   // a.k (名前は ASCII の文字)
    /// a?.k
    fn go(&self, v: &V, k: &str) -> V { if nullish(v) { V::U } else { self.g(v, k).unwrap_or(V::U) } }
    /// a[b] (b は JS の値。ToPropertyKey)
    fn at(&self, v: &V, b: &V) -> R<V> { let k = self.key_str(b); self.get(v, &k) }
    fn key_str(&self, v: &V) -> Vec<u16> { self.to_s(v) }   // 値をキーの文字に (ToPropertyKey)
    /// ToString (String(v)・`${v}`)
    fn to_s(&self, v: &V) -> Vec<u16> { let mut o = Vec::new(); self.push_s(&mut o, v, 0); o }
    fn push_s(&self, o: &mut Vec<u16>, v: &V, depth: u32) {   // 値 v を JSON.stringify に近い形で文字列 o に足す (depth は入れ子の深さ)
        match v {
            V::U => o.extend(u("undefined")), V::N => o.extend(u("null")), V::B(b) => o.extend(u(if *b { "true" } else { "false" })),
            V::D(x) => o.extend(js_num_str(*x).encode_utf16()), V::S(s) => o.extend_from_slice(s),
            V::A(a) => { if depth < 2000 { for (i, x) in self.arrs[*a as usize].iter().enumerate() { if i > 0 { o.push(44); } if !nullish(x) { self.push_s(o, x, depth + 1); } } } }
            V::O(_) | V::E => o.extend(u("[object Object]")),
            V::F => o.extend(u("function () { [native code] }")),
        }
    }
    /// ToNumber (Number(v)・算術)
    pub(crate) fn to_n(&self, v: &V) -> f64 {
        match v { V::U | V::F => f64::NAN, V::N => 0.0, V::B(b) => if *b { 1.0 } else { 0.0 }, V::D(x) => *x, V::S(s) => xml::js_number(s), _ => xml::js_number(&self.to_s(v)) }
    }
    /// for…of・[...v] (配列は要素、文字はコードポイント)
    fn iter(&self, v: &V) -> R<Vec<V>> {
        match v {
            V::A(a) => Ok(self.arrs[*a as usize].clone()),
            V::S(s) => {
                let mut out = Vec::new();
                let mut i = 0;
                while i < s.len() {
                    let w = if (0xD800..0xDC00).contains(&s[i]) && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]) { 2 } else { 1 };
                    out.push(V::S(Rc::from(&s[i..i + w])));
                    i += w;
                }
                Ok(out)
            }
            _ => Err(Er::Type),
        }
    }
    /// 配列の方法 (forEach・map・some・reduce) の受け手。配列でなければ TypeError
    fn items(&self, v: &V) -> R<Vec<V>> { if let V::A(a) = v { Ok(self.arrs[*a as usize].clone()) } else { Err(Er::Type) } }
    /// Object.entries
    pub(crate) fn entries(&self, v: &V) -> Vec<(Vec<u16>, V)> {
        match v {
            V::O(o) => { let ob = &self.objs[*o as usize]; ob.keys.iter().zip(&ob.vals).map(|(k, v)| (k.to_vec(), v.clone())).collect() }
            V::A(a) => self.arrs[*a as usize].iter().enumerate().map(|(i, v)| (u(&i.to_string()), v.clone())).collect(),
            V::S(s) => s.iter().enumerate().map(|(i, &c)| (u(&i.to_string()), V::S(Rc::from(&[c][..])))).collect(),
            _ => Vec::new(),
        }
    }
    /// a > n (n は数)
    fn gt(&self, v: &V, n: f64) -> bool { self.to_n(v) > n }
    fn lt(&self, v: &V, n: f64) -> bool { self.to_n(v) < n }   // v < n (v は数にして比べる)
    /// JSON に書く (JSON.parse で同じ値に戻る。-0 は -0。±Infinity は {"\u0000n": ±1} にして JS の raw() が戻す)
    fn raw(&self, o: &mut String, v: &V, depth: u32) {
        match v {
            V::U | V::N | V::F => o.push_str("null"), V::B(b) => o.push_str(if *b { "true" } else { "false" }),
            V::D(x) => if x.is_finite() { crate::base::jsutil::json_num_push(o, *x) } else { o.push_str(if *x > 0.0 { "{\"\\u0000n\":1}" } else { "{\"\\u0000n\":-1}" }) },
            V::S(s) => xml::json_str(o, s), V::E => o.push_str("{}"),
            V::A(a) => {
                if depth > 2000 { o.push_str("null"); return; }
                o.push('[');
                for (i, x) in self.arrs[*a as usize].iter().enumerate() { if i > 0 { o.push(','); } self.raw(o, x, depth + 1); }
                o.push(']');
            }
            V::O(i) => {
                if depth > 2000 { o.push_str("null"); return; }
                o.push('{');
                let ob = &self.objs[*i as usize];
                for (j, (k, x)) in ob.keys.iter().zip(&ob.vals).enumerate() { if j > 0 { o.push(','); } xml::json_str(o, k); o.push(':'); self.raw(o, x, depth + 1); }
                o.push('}');
            }
        }
    }

    // ---- JSON.parse ----
    pub(crate) fn parse(&mut self, t: &[u16]) -> Option<V> {   // JSON の文字を値にする (入れ子は積み重ねで読む。正しくなければ None)
        enum Fr { A(Vec<V>), O(Vec<S>, Vec<V>, Option<FxMap<S, usize>>, S) }   // JSON の読みかけの入れ物 1 段 (A 配列・O 物)
        let n = t.len();
        let c = |i: usize| -> u32 { if i < n { t[i] as u32 } else { 0x110000 } };
        let ws = |i: &mut usize| { while *i < n && matches!(t[*i], 0x20 | 9 | 10 | 13) { *i += 1; } };
        let mut i = 0;
        let mut st: Vec<Fr> = Vec::new();
        ws(&mut i);
        loop {
            // 値を 1 つ読む
            let mut v = match c(i) {
                0x7B => {
                    i += 1; ws(&mut i);
                    if c(i) == 0x7D { i += 1; self.objs.push(Obj { keys: vec![], vals: vec![], ix: None }); V::O(self.objs.len() as u32 - 1) }
                    else {
                        let k = Self::pstr(t, &mut i)?; ws(&mut i);
                        if c(i) != 0x3A { return None; }
                        i += 1; ws(&mut i);
                        st.push(Fr::O(vec![], vec![], None, k.into()));
                        continue;
                    }
                }
                0x5B => {
                    i += 1; ws(&mut i);
                    if c(i) == 0x5D { i += 1; self.arr(vec![]) } else { st.push(Fr::A(vec![])); continue; }
                }
                0x22 => V::S(Self::pstr(t, &mut i)?.into()),
                0x74 => { if t.get(i..i + 4)? != [116, 114, 117, 101] { return None; } i += 4; V::B(true) }
                0x66 => { if t.get(i..i + 5)? != [102, 97, 108, 115, 101] { return None; } i += 5; V::B(false) }
                0x6E => { if t.get(i..i + 4)? != [110, 117, 108, 108] { return None; } i += 4; V::N }
                0x2D | 0x30..=0x39 => {
                    let s0 = i;
                    if c(i) == 0x2D { i += 1; }
                    if c(i) == 0x30 { i += 1; } else if (0x31..=0x39).contains(&c(i)) { while (0x30..=0x39).contains(&c(i)) { i += 1; } } else { return None; }
                    if c(i) == 0x2E { i += 1; if !(0x30..=0x39).contains(&c(i)) { return None; } while (0x30..=0x39).contains(&c(i)) { i += 1; } }
                    if c(i) == 0x65 || c(i) == 0x45 {
                        i += 1;
                        if c(i) == 0x2B || c(i) == 0x2D { i += 1; }
                        if !(0x30..=0x39).contains(&c(i)) { return None; }
                        while (0x30..=0x39).contains(&c(i)) { i += 1; }
                    }
                    let s: String = t[s0..i].iter().map(|&x| x as u8 as char).collect();
                    V::D(s.parse::<f64>().ok()?)
                }
                _ => return None,
            };
            // 親に入れる
            loop {
                match st.last_mut() {
                    None => { ws(&mut i); return if i == n { Some(v) } else { None }; }
                    Some(Fr::A(a)) => {
                        a.push(v);
                        ws(&mut i);
                        if c(i) == 0x2C { i += 1; ws(&mut i); break; }
                        if c(i) != 0x5D { return None; }
                        i += 1;
                        let Some(Fr::A(a)) = st.pop() else { return None };
                        v = self.arr(a);
                    }
                    Some(Fr::O(keys, vals, ix, k)) => {
                        // 同じ鍵は後の値 (場所は先のまま)
                        let found = if let Some(m) = ix { m.get(&k[..]).copied() } else { keys.iter().position(|x| x == k) };
                        match found {
                            Some(p) => vals[p] = v,
                            None => {
                                keys.push(k.clone()); vals.push(v);
                                if let Some(m) = ix { m.insert(k.clone(), keys.len() - 1); }
                                else if keys.len() > 16 { *ix = Some(keys.iter().enumerate().map(|(j, x)| (x.clone(), j)).collect()); }
                            }
                        }
                        ws(&mut i);
                        if c(i) == 0x2C {
                            i += 1; ws(&mut i);
                            let nk = Self::pstr(t, &mut i)?; ws(&mut i);
                            if c(i) != 0x3A { return None; }
                            i += 1; ws(&mut i);
                            *k = nk.into();
                            break;
                        }
                        if c(i) != 0x7D { return None; }
                        i += 1;
                        let Some(Fr::O(keys, vals, _, _)) = st.pop() else { return None };
                        v = self.finish_obj(keys, vals);
                    }
                }
            }
        }
    }
    /// 物の鍵の順 (配列の添え字の鍵が小さい順に先、ほかは入れた順)
    fn finish_obj(&mut self, keys: Vec<S>, vals: Vec<V>) -> V {
        let idx: Vec<Option<u32>> = keys.iter().map(|k| canon_index(k)).collect();
        let (keys, vals) = if idx.iter().any(|x| x.is_some()) {
            let mut ord: Vec<usize> = (0..keys.len()).filter(|&j| idx[j].is_some()).collect();
            ord.sort_by_key(|&j| idx[j]);
            ord.extend((0..keys.len()).filter(|&j| idx[j].is_none()));
            (ord.iter().map(|&j| keys[j].clone()).collect::<Vec<_>>(), ord.iter().map(|&j| vals[j].clone()).collect::<Vec<_>>())
        } else { (keys, vals) };
        let ix = if keys.len() > 16 { Some(keys.iter().enumerate().map(|(j, x)| (x.clone(), j)).collect()) } else { None };
        self.objs.push(Obj { keys, vals, ix });
        V::O(self.objs.len() as u32 - 1)
    }
    fn pstr(t: &[u16], i: &mut usize) -> Option<Vec<u16>> {   // JSON の字句 t の位置 i から "…" の文字列を 1 つ読み、エスケープを戻した UTF-16 を返す (引用符で始まらなければ None)
        if t.get(*i) != Some(&0x22) { return None; }
        *i += 1;
        let mut o = Vec::new();
        loop {
            let c = *t.get(*i)?;
            *i += 1;
            match c {
                0x22 => return Some(o),
                0x5C => {
                    let e = *t.get(*i)?;
                    *i += 1;
                    o.push(match e {
                        0x22 => 0x22, 0x5C => 0x5C, 0x2F => 0x2F, 0x62 => 8, 0x66 => 12, 0x6E => 10, 0x72 => 13, 0x74 => 9,
                        0x75 => {
                            let h = t.get(*i..*i + 4)?;
                            let mut x = 0u16;
                            for &d in h { x = x * 16 + (if d < 0x80 { (d as u8 as char).to_digit(16)? } else { return None }) as u16; }
                            *i += 4;
                            x
                        }
                        _ => return None,
                    });
                }
                0..=0x1F => return None,
                _ => o.push(c),
            }
        }
    }
}

// ------------------------------------------------------------------ 置き場
enum Arr { W(u8, Vec<u32>), D(Vec<f64>), B(Vec<u8>) }   // 数の置き場 1 つ (W 型の番号と 32 ビットの並び・D 倍精度・B バイト)
#[derive(Clone)]
enum Buf { Raw(*const u8, usize), Own(Rc<Vec<u8>>) }   // buffer の中身 (Raw は JS の渡した範囲、Own は作った中身)
impl Buf { fn bytes(&self) -> &[u8] { match self { Buf::Raw(p, n) => if *n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(*p, *n) } }, Buf::Own(v) => v } } }
/// bufferView の中身 (位置・長さ) と間隔
struct View { p: *const u8, n: usize, stride: f64 }
impl View { fn bytes(&self) -> &[u8] { if self.n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(self.p, self.n) } } } }

struct Mat { name: V, color: [f64; 3] }   // 材質 1 つ (名前と色)
struct DracoJob { prim: V, src: Option<View>, ids: Vec<f64>, got: Vec<Option<(Vec<f32>, f64, bool)>>, idx: Option<Vec<u32>> }   // Draco の展開を JS に頼んでいる面 1 つ (圧縮の中身・属性の番号・受け取った結果)

struct St {   // 開いている glTF の作業の状態
    js: Js, json: V, glb: bool, file: (*const u8, usize),
    used: V, ver: Vec<u16>,
    buffers: Vec<Option<Buf>>, buf_why: Vec<Vec<u16>>,
    meshopt_ok: bool, meshopt_cache: FxMap<K, Rc<Vec<u8>>>,
    views: V, accessors: V, images: V, textures: V, samplers: V, nodes: V, meshes: V, roots: V,
    cache: FxMap<K, usize>, store: Vec<Arr>, ops: String,
    mats: Vec<Mat>, mat_uv: Vec<Option<(f64, Option<[f64; 6]>)>>, tex_cache: FxMap<Vec<u16>, Option<usize>>, ntex: usize,
    draco: Vec<V>, draco_at: usize, job: Option<DracoJob>,
    draco_done: FxMap<K, ()>, draco_failed: FxMap<K, ()>, draco_idx: FxMap<K, usize>,
    prim_done: f64, prim_total: f64, visited: FxMap<K, ()>, skipped: FxMap<K, ()>, instances: f64, nel: u32,
}
static mut EXTS: Vec<(Vec<u16>, *const u8, usize)> = Vec::new();
static mut ST: Option<St> = None;
#[allow(static_mut_refs)]
fn st() -> &'static mut St { unsafe { ST.as_mut().expect("gltf") } }   // glTF の作業状態 (ST) を返す

fn fnum(o: &mut String, x: f64) { if x.is_finite() { crate::base::jsutil::json_num_push(o, x); } else { o.push('"'); o.push_str(&js_num_str(x)); o.push('"'); } }   // 数を JSON の数として足す (有限でない数は文字列にする)
fn q(o: &mut String, s: &str) { xml::json_str(o, &u(s)); }   // 文字列を JSON の引用符つきで足す

/// linearToSrgb (common.ts)
fn linear_to_srgb(c: f64) -> f64 {
    let c = js_min(1.0, js_max(0.0, c));
    if c <= 0.0031308 { c * 12.92 } else { 1.055 * unsafe { js_pow(c, 1.0 / 2.4) } - 0.055 }
}
type M4 = [f64; 16];   // 4×4 の行列
fn ident() -> M4 { let mut m = [0.0; 16]; m[0] = 1.0; m[5] = 1.0; m[10] = 1.0; m[15] = 1.0; m }   // 単位行列 (4x4、列の順)
fn mul(a: &M4, b: &M4) -> M4 {   // 4x4 行列の積 a×b
    let mut r = [0.0; 16];
    for c in 0..4 { for rr in 0..4 { let mut s = 0.0; for k in 0..4 { s += a[k * 4 + rr] * b[c * 4 + k]; } r[c * 4 + rr] = s; } }
    r
}
fn translation(x: f64, y: f64, z: f64) -> M4 { let mut m = ident(); m[12] = x; m[13] = y; m[14] = z; m }   // 平行移動の行列
fn scaling(x: f64, y: f64, z: f64) -> M4 { let mut m = ident(); m[0] = x; m[5] = y; m[10] = z; m }   // 拡大縮小の行列
fn from_quat(x: f64, y: f64, z: f64, w: f64) -> M4 {   // 四元数 (x,y,z,w) から回転の行列を作る
    let mut m = ident();
    m[0] = 1.0 - 2.0 * (y * y + z * z); m[1] = 2.0 * (x * y + z * w); m[2] = 2.0 * (x * z - y * w);
    m[4] = 2.0 * (x * y - z * w); m[5] = 1.0 - 2.0 * (x * x + z * z); m[6] = 2.0 * (y * z + x * w);
    m[8] = 2.0 * (x * z + y * w); m[9] = 2.0 * (y * z - x * w); m[10] = 1.0 - 2.0 * (x * x + y * y);
    m
}
fn y_up() -> M4 { let mut m = [0.0; 16]; m[0] = 1.0; m[6] = 1.0; m[9] = -1.0; m[15] = 1.0; m }   // y が上の座標を z が上の座標にする行列
/// NCOMP[鍵]
fn ncomp(k: &[u16]) -> Option<f64> {
    [("SCALAR", 1.0), ("VEC2", 2.0), ("VEC3", 3.0), ("VEC4", 4.0), ("MAT2", 4.0), ("MAT3", 9.0), ("MAT4", 16.0)].iter().find(|(s, _)| eq_s(k, s)).map(|x| x.1)
}
/// COMP[鍵] → (型, 大きさ, norm)
fn comp(k: &[u16]) -> Option<(u32, f64, f64)> {
    [(5120u32, 1.0, 127.0), (5121, 1.0, 255.0), (5122, 2.0, 32767.0), (5123, 2.0, 65535.0), (5125, 4.0, 4294967295.0), (5126, 4.0, 1.0)]
        .iter().find(|(c, _, _)| eq_s(k, &c.to_string())).copied()
}
/// safeUri (decodeURIComponent。壊れていればそのまま)
fn safe_uri(s: &[u16]) -> Vec<u16> { crate::office::ooxml::package::decode_uri(s).unwrap_or_else(|| s.to_vec()) }
/// TextEncoder の encode (lone surrogate は U+FFFD)
fn utf8_enc(s: &[u16]) -> Vec<u8> { String::from_utf16_lossy(s).into_bytes() }
/// base64ToBytes (JS の空白を外して atob)
fn b64(s: &[u16]) -> Option<Vec<u8>> {
    let c: Vec<u16> = s.iter().copied().filter(|&x| !xml::js_ws(x)).collect();
    crate::mesh::fbx_read::atob(&c)
}

impl St {
    fn op(&mut self) { if !self.ops.is_empty() { self.ops.push(','); } }   // 手順の列に区切りの , を足す (先頭は足さない)
    fn warn(&mut self, msg: &[u16], k: Option<&[u16]>) {   // 知らせ ["w", 文, キー] を手順の列に足す
        self.op();
        self.ops.push_str("[\"w\",");
        xml::json_str(&mut self.ops, msg);
        self.ops.push(',');
        match k { Some(k) => xml::json_str(&mut self.ops, k), None => self.ops.push_str("null") }
        self.ops.push(']');
    }
    fn take_ops(&mut self) -> String { format!("[{}]", std::mem::take(&mut self.ops)) }   // 溜めた手順を JSON の配列にして取り出す (中身は空に戻る)
    fn put(&mut self, a: Arr) -> usize { self.store.push(a); self.store.len() - 1 }   // 配列を保管庫に入れて番号を返す
    fn empty(&mut self) -> V { self.js.arr(vec![]) }   // 空の配列を作る

    /// byteNum
    fn byte_num(&self, v: &V, what: &str, d: f64) -> R<f64> {
        match v {
            V::U => Ok(d),
            V::D(x) if x.fract() == 0.0 && x.abs() <= 9007199254740991.0 && !(*x < 0.0) => Ok(*x),
            _ => Err(unr(T::n().s(what).s(" is not a non-negative integer").0)),
        }
    }
    /// buffers[k] (JS の配列。添え字でない鍵は無いとする)
    fn buffer(&self, b: &V) -> (Option<Buf>, Vec<u16>) {
        let k = self.js.key_str(b);
        match canon_index(&k) {
            Some(i) if (i as usize) < self.buffers.len() => (self.buffers[i as usize].clone(), self.buf_why[i as usize].clone()),
            _ => (None, Vec::new()),
        }
    }
    fn meshopt_view(&mut self, vi: &V, ext: &V) -> R<Rc<Vec<u8>>> {   // EXT_meshopt_compression の bufferView を、元のバッファーの範囲・数・間隔を読んで復号した結果の入れ物にする (同じ bufferView は覚えておいた結果を返す)
        if let Some(h) = self.meshopt_cache.get(&key(vi)) { return Ok(h.clone()); }
        let eb = self.js.g(ext, "buffer")?;
        let (src, why) = self.buffer(&eb);
        let Some(src) = src else { return Err(unr(if why.is_empty() { T::n().s("buffer ").v(&self.js.to_s(&eb)).s(" missing").0 } else { why })) };
        let off = self.byte_num(&self.js.g(ext, "byteOffset")?, "meshopt byteOffset", 0.0)?;
        let len = self.byte_num(&self.js.g(ext, "byteLength")?, "meshopt byteLength", 0.0)?;
        let count = self.byte_num(&self.js.g(ext, "count")?, "meshopt count", 0.0)?;
        let stride = self.byte_num(&self.js.g(ext, "byteStride")?, "meshopt byteStride", 0.0)?;
        let sb = src.bytes();
        if off + len > sb.len() as f64 { return Err(unr(u("meshopt data outside its buffer (truncated file)"))); }
        if !(count >= 0.0 && stride > 0.0 && stride <= 256.0) || count * stride > MESHOPT_BYTES { return Err(unr(u("meshopt count or byteStride out of range"))); }
        let mode = self.js.g(ext, "mode")?;
        let filter = or(self.js.g(ext, "filter")?, V::S(u("NONE").into()));
        let m = if str_is(&mode, "ATTRIBUTES") { 0 } else if str_is(&mode, "TRIANGLES") { 1 } else if str_is(&mode, "INDICES") { 2 } else {
            return Err(unr(T::n().s("meshopt mode ").v(&self.js.to_s(&mode)).0));
        };
        let total = (count * stride) as usize;
        let mut out: Vec<u8> = Vec::new();
        if out.try_reserve_exact(total).is_err() { return Err(unr(u("meshopt data too large to decode"))); }
        out.resize(total, 0);
        let fk = self.js.key_str(&filter);
        let s = &sb[off as usize..(off + len) as usize];
        let ok = unsafe { js_gltf_meshopt(out.as_mut_ptr(), count as u32, stride as u32, s.as_ptr(), s.len() as u32, m, fk.as_ptr(), fk.len() as u32) };
        if ok != 1 { return Err(unr(u("meshopt data could not be decoded"))); }
        let rc = Rc::new(out);
        self.meshopt_cache.insert(key(vi), rc.clone());
        Ok(rc)
    }
    /// viewBytes
    fn view_bytes(&mut self, vi: &V) -> R<View> {
        let v = self.js.at(&self.views, vi)?;
        if !truthy(&v) { return Err(unr(T::n().s("bufferView ").v(&self.js.to_s(vi)).s(" missing").0)); }
        let ex = self.js.g(&v, "extensions")?;
        let mut mx = self.js.go(&ex, "EXT_meshopt_compression");
        if !truthy(&mx) { mx = self.js.go(&ex, "KHR_meshopt_compression"); }
        if truthy(&mx) {
            if !self.meshopt_ok { return Err(unr(u("meshopt"))); }
            let d = self.meshopt_view(vi, &mx)?;
            let stride = self.byte_num(&self.js.g(&v, "byteStride")?, "byteStride", 0.0)?;
            return Ok(View { p: d.as_ptr(), n: d.len(), stride });
        }
        let vb = self.js.g(&v, "buffer")?;
        let (b, why) = self.buffer(&vb);
        let Some(b) = b else { return Err(unr(if why.is_empty() { T::n().s("buffer ").v(&self.js.to_s(&vb)).s(" missing").0 } else { why })) };
        let off = self.byte_num(&self.js.g(&v, "byteOffset")?, "byteOffset", 0.0)?;
        let len = self.byte_num(&self.js.g(&v, "byteLength")?, "byteLength", 0.0)?;
        let bb = b.bytes();
        if off + len > bb.len() as f64 { return Err(unr(u("bufferView outside its buffer (truncated file)"))); }
        let stride = self.byte_num(&self.js.g(&v, "byteStride")?, "byteStride", 0.0)?;
        Ok(View { p: unsafe { bb.as_ptr().add(off as usize) }, n: len as usize, stride })
    }
    /// readAcc (置き場の番号を返す)
    fn read_acc(&mut self, ai: &V, as_index: bool) -> R<usize> {
        let ck = if as_index { num_key(-1.0 - self.js.to_n(ai)) } else { key(ai) };
        if let Some(&id) = self.cache.get(&ck) { return Ok(id); }
        let ais_s = self.js.to_s(ai);
        let ais = || ais_s.clone();
        let a = self.js.at(&self.accessors, ai)?;
        if !truthy(&a) { return Err(unr(T::n().s("accessor ").v(&ais()).s(" missing").0)); }
        let ty = self.js.g(&a, "type")?;
        let ctv = self.js.g(&a, "componentType")?;
        let (Some(nc), Some((ct, csz, _))) = (ncomp(&self.js.key_str(&ty)), comp(&self.js.key_str(&ctv))) else {
            return Err(unr(T::n().s("accessor ").v(&ais()).s(" has an unknown type").0));
        };
        let count = to_int32(self.js.to_n(&self.js.g(&a, "count")?)) as f64;
        if count < 0.0 || count * nc > MESH_TRIS * 9.0 { return Err(unr(T::n().s("accessor ").v(&ais()).s(" has a bad count").0)); }
        let bv = self.js.g(&a, "bufferView")?;
        let view = if !is_u(&bv) { Some(self.view_bytes(&bv)?) } else { None };
        let es = csz * nc;
        let stv = match &view { Some(v) if v.stride != 0.0 => v.stride, _ => es };
        let base = self.byte_num(&self.js.g(&a, "byteOffset")?, "accessor byteOffset", 0.0)?;
        if let Some(v) = &view && count > 0.0 && base + stv * (count - 1.0) + es > v.n as f64 { return Err(unr(T::n().s("accessor ").v(&ais()).s(" reads past its bufferView").0)); }
        let norm = truthy(&self.js.g(&a, "normalized")?) && !num_is(&ctv, 5126.0);
        let (sp, sn) = match &view { Some(v) if count > 0.0 => (unsafe { v.p.add(base as usize) }, (stv * (count - 1.0) + es) as usize), _ => (std::ptr::null(), 0) };
        let stu = if stv > 4294967295.0 { usize::MAX } else { stv as usize };
        unsafe { crate::mesh::gltf::gltf_acc(sp, sn, stu, count as usize, nc as usize, ct, norm as u32, as_index as u32, view.is_some() as u32); }
        let sparse = self.js.g(&a, "sparse")?;
        if truthy(&sparse) {
            let n = to_int32(self.js.to_n(&self.js.g(&sparse, "count")?)) as f64;
            let ind = self.js.g(&sparse, "indices")?;
            if !truthy(&ind) || !truthy(&self.js.g(&sparse, "values")?) { return Err(unr(T::n().s("accessor ").v(&ais()).s(" sparse has no indices or values").0)); }
            let vals = self.js.g(&sparse, "values")?;
            let iv = self.view_bytes(&self.js.g(&ind, "bufferView")?)?;
            let vv = self.view_bytes(&self.js.g(&vals, "bufferView")?)?;
            let Some((ict, isz, _)) = comp(&self.js.key_str(&self.js.g(&ind, "componentType")?)) else {
                return Err(unr(T::n().s("accessor ").v(&ais()).s(" sparse indices have an unknown type").0));
            };
            let io = self.byte_num(&self.js.g(&ind, "byteOffset")?, "sparse byteOffset", 0.0)?;
            let vo = self.byte_num(&self.js.g(&vals, "byteOffset")?, "sparse byteOffset", 0.0)?;
            if n < 0.0 || io + n * isz > iv.n as f64 || vo + n * nc * csz > vv.n as f64 { return Err(unr(T::n().s("accessor ").v(&ais()).s(" sparse data is outside its bufferView").0)); }
            unsafe {
                crate::mesh::gltf::gltf_sparse(iv.p.add(io as usize), (n * isz) as usize, ict, vv.p.add(vo as usize), (n * nc * csz) as usize, n as usize, count as usize, nc as usize, ct, norm as u32, as_index as u32);
            }
        }
        let out = crate::mesh::gltf::take_out();
        let id = self.put(Arr::W(as_index as u8, out));
        self.cache.insert(ck, id);
        Ok(id)
    }
    fn arr_len(&self, id: usize) -> usize { match &self.store[id] { Arr::W(_, w) => w.len(), Arr::D(d) => d.len(), Arr::B(b) => b.len() } }   // 型付き配列 id の要素の数
    /// 型付き配列の要素 (外は undefined → NaN)
    fn elem(&self, id: usize, i: usize) -> f64 {
        match &self.store[id] { Arr::W(0, w) => w.get(i).map_or(f64::NAN, |&x| f32::from_bits(x) as f64), Arr::W(_, w) => w.get(i).map_or(f64::NAN, |&x| x as f64), _ => f64::NAN }
    }
    fn words(&self, id: usize) -> &[u32] { match &self.store[id] { Arr::W(_, w) => w, _ => &[] } }   // 番号 id の配列が整数列ならその中身、それ以外は空

    // ---- 材質と画像
    fn tex_name(&self, ti: &V) -> R<Option<V>> {   // テクスチャーの指定から画像の名前を求める (無ければ None)
        if !truthy(ti) { return Ok(None); }
        let t = self.js.at(&self.textures, &self.js.g(ti, "index")?)?;
        if !truthy(&t) { return Ok(None); }
        let ex = self.js.g(&t, "extensions")?;
        let mut src = self.js.g(&t, "source")?;
        for e in ["KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif"] { if nullish(&src) { src = self.js.go(&self.js.go(&ex, e), "source"); } }
        let im = self.js.at(&self.images, &src)?;
        if !truthy(&im) { return Ok(None); }
        let uri = self.js.g(&im, "uri")?;
        if truthy(&uri) {
            let V::S(s) = &uri else { return Err(Er::Type) };
            if !s.starts_with(&u("data:")) { return Ok(Some(V::S(safe_uri(s).into()))); }
        }
        let nm = self.js.g(&im, "name")?;
        if !nullish(&nm) { return Ok(Some(nm)); }
        let mt = self.js.g(&im, "mimeType")?;
        let s = if truthy(&mt) { T::n().s("embedded image ").v(&self.js.to_s(&src)).s(" (").v(&self.js.to_s(&mt)).s(")").0 } else { T::n().s("embedded image ").v(&self.js.to_s(&src)).0 };
        Ok(Some(V::S(s.into())))
    }
    fn tex_of(&mut self, ti: &V, cut: bool) -> R<Option<usize>> {   // 材質が指すテクスチャー (index) を、画像・標本抽出の設定と合わせて 1 つの番号にする (同じ組は覚えておく。cut は透過の切り抜き用の別の鍵)
        if !truthy(ti) { return Ok(None); }
        let idx = self.js.g(ti, "index")?;
        if !matches!(idx, V::D(_)) { return Ok(None); }
        let mut ck = self.js.to_s(&idx);
        if cut { ck.push(99); }
        if let Some(&h) = self.tex_cache.get(&ck) { return Ok(h); }
        let t = self.js.at(&self.textures, &idx)?;
        let ex = or(self.js.go(&t, "extensions"), V::E);
        let src = if !truthy(&t) { V::U } else {
            let mut s = self.js.g(&t, "source")?;
            if nullish(&s) { s = self.js.go(&self.js.g(&ex, "EXT_texture_webp")?, "source"); }
            if nullish(&s) { s = self.js.go(&self.js.g(&ex, "EXT_texture_avif")?, "source"); }
            s
        };
        let im = if matches!(src, V::D(_)) { self.js.at(&self.images, &src)? } else { V::U };
        if truthy(&t) && is_u(&src) && truthy(&self.js.g(&ex, "KHR_texture_basisu")?) { self.warn(&u("KTX2 (Basis Universal) の画像は読めないので、その面は材質の色で描きました"), Some(&u("basisu"))); }
        let mut tex: Option<usize> = None;
        if truthy(&im) {
            let sm = self.js.g(&t, "sampler")?;
            let smp = if matches!(sm, V::D(_)) { or(self.js.at(&self.samplers, &sm)?, V::E) } else { V::E };
            let ws = or(self.js.g(&smp, "wrapS")?, V::D(10497.0));
            let wt = or(self.js.g(&smp, "wrapT")?, V::D(10497.0));
            let has_wrap = !num_is(&ws, 10497.0) || !num_is(&wt, 10497.0);
            let srcs = self.js.to_s(&src);
            let bvw = self.js.g(&im, "bufferView")?;
            // (名前, バイト, mime)
            let mut got: Option<(Option<V>, Option<Vec<u8>>, Option<V>)> = None;
            if !is_u(&bvw) {
                let nm = self.js.g(&im, "name")?;
                match self.view_bytes(&bvw) {
                    Ok(v) => {
                        let mt = self.js.g(&im, "mimeType")?;
                        got = Some((if nullish(&nm) { None } else { Some(nm) }, Some(v.bytes().to_vec()), if matches!(mt, V::S(_)) { Some(mt) } else { None }));
                    }
                    Err(Er::Unr(why)) => { let w = T::n().s("画像 ").v(&srcs).s(" のデータを読めません (").v(&why).s(")").0; self.warn(&w, Some(&T::n().s("img:").v(&srcs).0)); }
                    Err(e) => return Err(e),
                }
            } else if let V::S(uri) = self.js.g(&im, "uri")? {
                if let Some((m1, m2, m3)) = img_data_uri(&uri) {
                    let ok = if ends_with_ci(&m2, ";base64") { b64(&m3) } else { crate::office::ooxml::package::decode_uri(&m3).map(|s| utf8_enc(&s)) };
                    match ok {
                        Some(b) => got = Some((None, Some(b), if m1.is_empty() { None } else { Some(V::S(m1.into())) })),
                        None => { let w = T::n().s("画像 ").v(&srcs).s(" の data: の URI を読めません").0; self.warn(&w, Some(&T::n().s("img:").v(&srcs).0)); }
                    }
                } else { got = Some((Some(V::S(safe_uri(&uri).into())), None, None)); }
            }
            if let Some((nm, bytes, mime)) = got {
                let id = self.ntex;
                self.ntex += 1;
                let bid = match bytes { Some(b) => self.put(Arr::B(b)) as i64, None => -1 };
                self.op();
                let mut o = String::new();
                o.push_str(&format!("[\"t\",{},{},", id, has_wrap as u8));
                self.js.raw(&mut o, &ws, 0); o.push(','); self.js.raw(&mut o, &wt, 0);
                o.push_str(&format!(",{},{},", cut as u8, nm.is_some() as u8));
                match &nm { Some(n) => self.js.raw(&mut o, n, 0), None => o.push_str("null") }
                o.push_str(&format!(",{},{},", bid, mime.is_some() as u8));
                match &mime { Some(n) => self.js.raw(&mut o, n, 0), None => o.push_str("null") }
                o.push(']');
                self.ops.push_str(&o);
                tex = Some(id);
            }
        }
        self.tex_cache.insert(ck, tex);
        Ok(tex)
    }
    /// v?.[j] (v が null・undefined なら undefined)
    fn ix(&self, v: &V, j: f64) -> V { if nullish(v) { V::U } else { self.js.at(v, &V::D(j)).unwrap_or(V::U) } }
    fn uv_xf(&self, tt: &V) -> R<Option<[f64; 6]>> {   // KHR_texture_transform (offset・rotation・scale) を 2×3 の行列にして返す (指定が無ければ None)
        if !truthy(tt) { return Ok(None); }
        let z = |x: f64| if x.is_nan() || x == 0.0 { 0.0 } else { x };
        let off = self.js.g(tt, "offset")?;
        let ox = z(self.js.to_n(&or(self.ix(&off, 0.0), V::D(0.0))));
        let off = self.js.g(tt, "offset")?;
        let oy = z(self.js.to_n(&or(self.ix(&off, 1.0), V::D(0.0))));
        let r = z(self.js.to_n(&or(self.js.g(tt, "rotation")?, V::D(0.0))));
        let sc = self.js.g(tt, "scale")?;
        let sx = self.js.to_n(&or(self.ix(&sc, 0.0), V::D(1.0)));
        let sc = self.js.g(tt, "scale")?;
        let sy = self.js.to_n(&or(self.ix(&sc, 1.0), V::D(1.0)));
        let (c, s) = (cos(r), sin(r));
        let kx = if sx.is_finite() { sx } else { 1.0 };
        let ky = if sy.is_finite() { sy } else { 1.0 };
        Ok(Some([c * kx, s * ky, ox, -s * kx, c * ky, oy]))
    }
    fn materials(&mut self) -> R<()> {   // glTF の materials を順に読み、色・金属度・粗さ・透明・貼る画像 (pbr と KHR_materials_pbrSpecularGlossiness の両方) を材質の一覧にする
        let ms = or(self.js.g(&self.json, "materials")?, V::U);
        let ms = if nullish(&ms) { self.empty() } else { ms };
        let list = self.js.items(&ms)?;
        for (i, m) in list.iter().enumerate() {
            let pbr = or(self.js.g(m, "pbrMetallicRoughness")?, V::E);
            let sg = self.js.go(&self.js.g(m, "extensions")?, "KHR_materials_pbrSpecularGlossiness");
            let mut f = self.js.go(&sg, "diffuseFactor");
            if nullish(&f) { f = self.js.g(&pbr, "baseColorFactor")?; }
            let fi = |me: &St, j: f64| -> R<V> { if nullish(&f) { Ok(V::D(1.0)) } else { Ok(or(me.js.at(&f, &V::D(j))?, V::D(1.0))) } };
            let alpha = self.js.g(m, "alphaMode")?;
            let mut opacity: V = if str_is(&alpha, "BLEND") { fi(self, 3.0)? } else { V::D(1.0) };
            let tr = self.js.go(&self.js.g(m, "extensions")?, "KHR_materials_transmission");
            let tr = self.js.go(&tr, "transmissionFactor");
            if truthy(&tr) && self.js.gt(&tr, 0.2) { opacity = V::D(js_min(self.js.to_n(&opacity), 1.0 - 0.65 * js_min(1.0, self.js.to_n(&tr)))); }
            let nm = self.js.g(m, "name")?;
            let name = if truthy(&nm) { nm } else { V::S(T::n().s("material ").s(&i.to_string()).0.into()) };
            let color = [linear_to_srgb(self.js.to_n(&fi(self, 0.0)?)), linear_to_srgb(self.js.to_n(&fi(self, 1.0)?)), linear_to_srgb(self.js.to_n(&fi(self, 2.0)?))];
            let mut ti = self.js.go(&sg, "diffuseTexture");
            if nullish(&ti) { ti = self.js.g(&pbr, "baseColorTexture")?; }
            let tn = self.tex_name(&ti)?;
            let cut = str_is(&alpha, "MASK") || str_is(&alpha, "BLEND");
            let tex = self.tex_of(&ti, cut)?;
            if tex.is_some() {
                let tt = self.js.go(&self.js.g(&ti, "extensions")?, "KHR_texture_transform");
                let a = self.js.go(&tt, "texCoord");
                let set = if let V::D(x) = a { x } else if let V::D(x) = self.js.g(&ti, "texCoord")? { x } else { 0.0 };
                let xf = self.uv_xf(&tt)?;
                while self.mat_uv.len() <= i { self.mat_uv.push(None); }
                self.mat_uv[i] = Some((set, xf));
            }
            let opacity = if self.js.lt(&opacity, 1.0) { Some(js_max(0.05, self.js.to_n(&opacity))) } else { None };
            let rough = if let V::D(x) = self.js.g(&pbr, "roughnessFactor")? { Some(x) } else { None };
            let metal = if let V::D(x) = self.js.g(&pbr, "metallicFactor")? { Some(x > 0.5) } else { None };
            // 手順に書く
            let mut o = String::new();
            o.push_str(&format!("[\"s\",{i},"));
            self.js.raw(&mut o, &name, 0);
            o.push_str(",[");
            for (j, c) in color.iter().enumerate() { if j > 0 { o.push(','); } fnum(&mut o, *c); }
            o.push_str("],");
            q(&mut o, if truthy(&sg) { "glTF KHR_materials_pbrSpecularGlossiness" } else { "glTF pbrMetallicRoughness" });
            o.push_str(&format!(",{},", tn.is_some() as u8));
            match &tn { Some(v) => self.js.raw(&mut o, v, 0), None => o.push_str("null") }
            o.push_str(&format!(",{},{},", tex.map_or(-1, |x| x as i64), opacity.is_some() as u8));
            fnum(&mut o, opacity.unwrap_or(0.0));
            o.push_str(&format!(",{},", rough.is_some() as u8));
            fnum(&mut o, rough.unwrap_or(0.0));
            o.push_str(&format!(",{},{}]", metal.is_some() as u8, metal.unwrap_or(false) as u8));
            self.op();
            self.ops.push_str(&o);
            self.mats.push(Mat { name, color });
        }
        Ok(())
    }
    fn bucket_for(&mut self, mi: &V, vc: Option<[f64; 3]>) {   // 材質の番号 mi と頂点色 vc の組を、描く物をまとめる箱 (bucket) の JSON の頭にする
        let spec = if is_u(mi) { None } else { canon_index(&self.js.key_str(mi)).filter(|&i| (i as usize) < self.mats.len()).map(|i| i as usize) };
        let vcs = |v: &[f64; 3]| -> String { v.iter().map(|&x| js_num_str(x)).collect::<Vec<_>>().join(",") };
        let mut o = String::new();
        o.push_str("[\"b\",");
        let mut vcj = String::from("[");
        if let Some(v) = &vc { for (j, x) in v.iter().enumerate() { if j > 0 { vcj.push(','); } fnum(&mut vcj, *x); } }
        vcj.push(']');
        match spec {
            None => match &vc {
                Some(v) => { q(&mut o, &format!("vc{}", vcs(v))); o.push_str(&format!(",1,0,{vcj},null]")); }
                None => { q(&mut o, "default"); o.push_str(",0,0,[],null]"); }
            },
            Some(i) => {
                let mk = T::n().s("m").v(&self.js.to_s(mi)).0;
                let s = &self.mats[i];
                if let (Some(v), true) = (&vc, s.color.iter().all(|&c| c > 0.98)) {
                    xml::json_str(&mut o, &T::n().v(&mk).s("vc").s(&vcs(v)).0);
                    o.push_str(&format!(",3,{i},{vcj},"));
                    xml::json_str(&mut o, &T::n().v(&self.js.to_s(&s.name)).s(" (vertex colours)").0);
                    o.push(']');
                } else { xml::json_str(&mut o, &mk); o.push_str(&format!(",2,{i},[],null]")); }
            }
        }
        self.op();
        self.ops.push_str(&o);
    }
    fn progress(&mut self, v: f64) { self.op(); self.ops.push_str("[\"p\","); fnum(&mut self.ops, v); self.ops.push(']'); }   // 進み具合 ["p", v] を手順に足す

    // ---- 形
    fn draw_mesh(&mut self, mi: &V, world: &M4, el: u32) -> R<()> {   // メッシュ mi の形 (primitive) を行列 world で置いて描く要素 el に足す
        let mesh = self.js.at(&self.meshes, mi)?;
        if !truthy(&mesh) { return Ok(()); }
        let mname = or(self.js.g(&mesh, "name")?, V::S(T::n().s("mesh ").v(&self.js.to_s(mi)).0.into()));
        let mns = self.js.to_s(&mname);
        let prims = or(self.js.g(&mesh, "primitives")?, V::U);
        let prims = if nullish(&prims) { vec![] } else { self.js.iter(&prims)? };
        for prim in prims {
            self.prim_done += 1.0;
            let mode = or(self.js.g(&prim, "mode")?, V::D(4.0));
            let dx = self.js.go(&self.js.g(&prim, "extensions")?, "KHR_draco_mesh_compression");
            if truthy(&dx) && !self.draco_done.contains_key(&key(&prim)) {
                if !self.draco_failed.contains_key(&key(&prim)) && !self.skipped.contains_key(&key(&mname)) {
                    let w = T::n().s("形「").v(&mns).s("」は Draco で圧縮されていて読めないので描いていません").0;
                    self.warn(&w, Some(&T::n().s("draco:").v(&mns).0));
                }
                self.skipped.insert(key(&mname), ());
                continue;
            }
            match self.prim(&prim, &mode, &mns, world, el) {
                Ok(true) => {}
                Ok(false) => continue,
                Err(Er::Unr(why)) => {
                    if eq_s(&why, "meshopt") { let w = T::n().s("形「").v(&mns).s("」は meshopt で圧縮されていて読めないので描いていません").0; self.warn(&w, Some(&T::n().s("meshopt:").v(&mns).0)); }
                    else { let w = T::n().s("形「").v(&mns).s("」を描いていません (").v(&why).s(")").0; self.warn(&w, Some(&T::n().s("skip:").v(&mns).v(&why).0)); }
                }
                Err(e) => return Err(e),
            }
            if self.prim_done % 16.0 == 0.0 { let p = 0.1 + 0.85 * (self.prim_done / self.prim_total); self.progress(p); }
        }
        Ok(())
    }
    /// 形 1 つ (false = continue)
    fn prim(&mut self, prim: &V, mode: &V, mns: &[u16], world: &M4, el: u32) -> R<bool> {
        let at = self.js.g(prim, "attributes")?;
        let pos = self.js.go(&at, "POSITION");
        if is_u(&pos) { return Ok(false); }
        let p = self.read_acc(&pos, false)?;
        let plen = self.arr_len(p);
        let nv = plen as f64 / 3.0;
        let nrm = self.js.g(&at, "NORMAL")?;
        let mut nid = if !is_u(&nrm) { Some(self.read_acc(&nrm, false)?) } else { None };
        if let Some(n) = nid && self.arr_len(n) != plen { nid = None; }
        let pi = self.js.g(prim, "indices")?;
        let mut idx: Option<usize> = if !is_u(&pi) { Some(self.read_acc(&pi, true)?) } else { self.draco_idx.get(&key(prim)).copied() };
        let mut vc: Option<[f64; 3]> = None;
        let c0 = self.js.g(&at, "COLOR_0")?;
        if !is_u(&c0) {
            let a = self.js.at(&self.accessors, &c0)?;
            let c = self.read_acc(&c0, false)?;
            let nc = ncomp(&self.js.key_str(&self.js.g(&a, "type")?)).unwrap_or(4.0);
            let w = self.words(c);
            let n = unsafe { crate::mesh::gltf::gltf_csum(w.as_ptr().cast::<f32>(), w.len(), nc as usize) };
            if n != 0.0 && !n.is_nan() {
                let (r, g, b) = unsafe { (crate::mesh::gltf::gltf_sum(0), crate::mesh::gltf::gltf_sum(1), crate::mesh::gltf::gltf_sum(2)) };
                let qq = |x: f64| crate::base::jsnum::js_round(linear_to_srgb(x / n) * 32.0) / 32.0;
                vc = Some([qq(r), qq(g), qq(b)]);
            }
        }
        let tn = nv.trunc();   // new Uint32Array(nv) の長さ
        if num_is(mode, 4.0) || num_is(mode, 5.0) || num_is(mode, 6.0) {
            let mut iota: i64 = -1;
            if num_is(mode, 4.0) {
                if idx.is_none() { let k = tn as i64; iota = k - k % 3; }
            } else {
                let seq: Vec<u32> = match idx { Some(i) => self.words(i).to_vec(), None => (0..tn as u32).collect() };
                let n3 = unsafe { crate::mesh::gltf::gltf_tri(seq.as_ptr(), seq.len(), if num_is(mode, 5.0) { 5 } else { 6 }) };
                let _ = n3;
                let out = crate::mesh::gltf::take_out();
                idx = Some(self.put(Arr::W(1, out)));
            }
            let mut uv: Option<usize> = None;
            let mat = self.js.g(prim, "material")?;
            let mu = if let V::D(x) = mat { crate::office::ooxml::package::index(x, self.mat_uv.len()).and_then(|i| self.mat_uv[i]) } else { None };
            if let Some((set, xf)) = mu {
                let tk = T::n().s("TEXCOORD_").s(&js_num_str(set)).0;
                let ai = self.js.get(&at, &tk)?;
                if !is_u(&ai) {
                    let t = self.read_acc(&ai, false)?;
                    if self.arr_len(t) as f64 >= nv * 2.0 {
                        if let Some(x) = xf {
                            let w = self.words(t);
                            let nn = tn as usize;
                            unsafe { crate::mesh::gltf::gltf_uvxf(w.as_ptr().cast::<f32>(), nn, x[0], x[1], x[2], x[3], x[4], x[5]); }
                            let mut out = crate::mesh::gltf::take_out();
                            let want = (nv * 2.0).floor() as usize;   // new Float32Array(…, nv * 2) の長さ
                            while out.len() < want { out.push(0); }
                            uv = Some(self.put(Arr::W(0, out)));
                        } else { uv = Some(t); }
                    }
                }
                if uv.is_none() {
                    let w = T::n().s("形「").v(mns).s("」はテクスチャーの座標 (TEXCOORD_").s(&js_num_str(set)).s(") が無いので、画像を貼れません").0;
                    self.warn(&w, Some(&T::n().s("nouv:").v(mns).0));
                }
            }
            self.bucket_for(&mat, vc);
            let wid = self.put(Arr::D(world.to_vec()));
            self.op();
            self.ops.push_str(&format!("[\"m\",{},{},{},{},{},{},{}]", el, p, nid.map_or(-1, |x| x as i64), idx.map_or(-1, |x| x as i64), iota, wid, uv.map_or(-1, |x| x as i64)));
        } else if num_is(mode, 1.0) || num_is(mode, 2.0) || num_is(mode, 3.0) {
            let fl = nv.floor();
            let seq: Vec<u32> = match idx { Some(i) => self.words(i).to_vec(), None => (0..fl as u32).collect() };
            let pw = self.words(p);
            let m = if num_is(mode, 1.0) { 1 } else if num_is(mode, 2.0) { 2 } else { 3 };
            unsafe { crate::mesh::gltf::gltf_lines(pw.as_ptr().cast::<f32>(), pw.len(), seq.as_ptr(), seq.len(), m); }
            let l = crate::mesh::gltf::take_lines();
            let lid = self.put(Arr::D(l));
            let wid = self.put(Arr::D(world.to_vec()));
            self.op();
            self.ops.push_str(&format!("[\"l\",{lid},{wid}]"));
        } else if num_is(mode, 0.0) { self.warn(&u("点だけの形は描いていません"), None); }
        Ok(true)
    }
    fn node_matrix(&self, n: &V) -> R<M4> {   // 節の変換を 4×4 にする。matrix があればそれ、無ければ translation・rotation・scale から作る
        let mx = self.js.g(n, "matrix")?;
        if let V::A(a) = &mx {
            let l = &self.js.arrs[*a as usize];
            if l.len() == 16 { let mut m = [0.0; 16]; for (j, x) in l.iter().enumerate() { m[j] = self.js.to_n(x); } return Ok(m); }
        }
        let mut m = ident();
        let tr = self.js.g(n, "translation")?;
        if truthy(&tr) { let c = |j: f64| self.js.to_n(&self.js.at(&tr, &V::D(j)).unwrap_or(V::U)); m = mul(&m, &translation(c(0.0), c(1.0), c(2.0))); }
        let ro = self.js.g(n, "rotation")?;
        if truthy(&ro) { let c = |j: f64| self.js.to_n(&self.js.at(&ro, &V::D(j)).unwrap_or(V::U)); m = mul(&m, &from_quat(c(0.0), c(1.0), c(2.0), c(3.0))); }
        let sc = self.js.g(n, "scale")?;
        if truthy(&sc) { let c = |j: f64| self.js.to_n(&self.js.at(&sc, &V::D(j)).unwrap_or(V::U)); m = mul(&m, &scaling(c(0.0), c(1.0), c(2.0))); }
        Ok(m)
    }
    fn element(&mut self, name: &V, cls: &str, cat: &V, ty: Option<&V>, fam: Option<&[u16]>) -> u32 {   // 部品 (名前・分類・種類・族) の記録 ["e", …] を作って出力 ops に足し、その番号 (何番目の部品か) を返す
        let mut o = String::from("[\"e\",");
        self.js.raw(&mut o, name, 0); o.push(','); q(&mut o, cls); o.push(',');
        self.js.raw(&mut o, cat, 0); o.push(',');
        match ty { Some(t) => self.js.raw(&mut o, t, 0), None => o.push_str("null") }
        o.push(',');
        match fam { Some(f) => xml::json_str(&mut o, f), None => o.push_str("null") }
        o.push(']');
        self.op();
        self.ops.push_str(&o);
        self.nel += 1;
        self.nel - 1
    }
    fn walk(&mut self, ni: &V, parent: &M4, path: &[V], depth: u32) -> R<()> {   // 節 ni を親の変換 parent を掛けながら木の順にたどり、形 (mesh) を持つ節で描く物を出す。輪や共有の節は知らせて飛ばし、深さは 256 まで
        let n = self.js.at(&self.nodes, ni)?;
        if !truthy(&n) || depth > 256 { return Ok(()); }
        if self.visited.contains_key(&key(ni)) { self.warn(&u("節のつながりが輪になっているか共有されているので、2 度目の節は描いていません"), None); return Ok(()); }
        self.visited.insert(key(ni), ());
        let world = mul(parent, &self.node_matrix(&n)?);
        let mut name = self.js.g(&n, "name")?;
        if nullish(&name) {
            let mm = self.js.g(&n, "mesh")?;
            name = if !is_u(&mm) { self.js.go(&self.js.at(&self.meshes, &mm)?, "name") } else { V::N };
        }
        if nullish(&name) { name = V::S(T::n().s("node ").v(&self.js.to_s(ni)).0.into()); }
        let mut here = path.to_vec();
        here.push(name.clone());
        let mesh = self.js.g(&n, "mesh")?;
        if !is_u(&mesh) {
            let inst = self.js.go(&self.js.go(&self.js.g(&n, "extensions")?, "EXT_mesh_gpu_instancing"), "attributes");
            let cat = if let Some(p0) = path.first() { p0.clone() } else { name.clone() };
            let ty = or(self.js.go(&self.js.at(&self.meshes, &mesh)?, "name"), V::N);
            let mut fam = Vec::new();
            for (j, h) in here.iter().enumerate() { if j > 0 { fam.extend(u(" / ")); } if !nullish(h) { fam.extend(self.js.to_s(h)); } }
            let el = self.element(&name, "GltfNode", &cat, Some(&ty), Some(&fam));
            if truthy(&inst) {
                let r = (|| -> R<()> {
                    let mut ids = [None; 3];
                    for (j, k) in ["TRANSLATION", "ROTATION", "SCALE"].iter().enumerate() {
                        let a = self.js.g(&inst, k)?;
                        if !is_u(&a) { ids[j] = Some(self.read_acc(&a, false)?); }
                    }
                    let len = |me: &St, x: Option<usize>| x.map_or(0.0, |i| me.arr_len(i) as f64);
                    let mut count = len(self, ids[0]) / 3.0;
                    if count == 0.0 || count.is_nan() { count = len(self, ids[1]) / 4.0; }
                    if count == 0.0 || count.is_nan() { count = len(self, ids[2]) / 3.0; }
                    let mut i = 0usize;
                    while (i as f64) < count {
                        let mut m = ident();
                        if let Some(t) = ids[0] { m = mul(&m, &translation(self.elem(t, i * 3), self.elem(t, i * 3 + 1), self.elem(t, i * 3 + 2))); }
                        if let Some(r) = ids[1] { m = mul(&m, &from_quat(self.elem(r, i * 4), self.elem(r, i * 4 + 1), self.elem(r, i * 4 + 2), self.elem(r, i * 4 + 3))); }
                        if let Some(s) = ids[2] { m = mul(&m, &scaling(self.elem(s, i * 3), self.elem(s, i * 3 + 1), self.elem(s, i * 3 + 2))); }
                        self.draw_mesh(&mesh, &mul(&world, &m), el)?;
                        self.instances += 1.0;
                        i += 1;
                    }
                    Ok(())
                })();
                match r { Ok(()) => {}, Err(Er::Unr(why)) => { let w = T::n().s("同じ形を並べる指定が読めません (").v(&why).s(")").0; self.warn(&w, None); }, Err(e) => return Err(e) }
            } else { self.draw_mesh(&mesh, &world, el)?; }
        }
        let ch = self.js.g(&n, "children")?;
        let ch = if nullish(&ch) { vec![] } else { self.js.iter(&ch)? };
        for c in ch { self.walk(&c, &world, &here, depth + 1)?; }
        Ok(())
    }
}

/// /^data:([^,;]*)([^,]*?),(.*)$/s
fn img_data_uri(s: &[u16]) -> Option<(Vec<u16>, Vec<u16>, Vec<u16>)> {
    if !s.starts_with(&u("data:")) { return None; }
    let r = &s[5..];
    let c = r.iter().position(|&x| x == 44)?;
    let h = &r[..c];
    let a = h.iter().position(|&x| x == 59).unwrap_or(h.len());
    Some((h[..a].to_vec(), h[a..].to_vec(), r[c + 1..].to_vec()))
}
fn ends_with_ci(s: &[u16], t: &str) -> bool {   // s の末尾が t か (ASCII の大文字小文字は区別しない)
    s.len() >= t.len() && s[s.len() - t.len()..].iter().zip(t.bytes()).all(|(&a, b)| a < 128 && (a as u8).to_ascii_lowercase() == b)
}

// ------------------------------------------------------------------ 口
unsafe fn sl<'a>(p: *const u8, n: usize) -> &'a [u8] { unsafe { if p.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS が置いたバイトの並び (無ければ空)

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_sniff(p: *const u8, n: usize, total: f64) -> u32 { unsafe {   // 先頭のバイトで glTF かを見分ける。先頭が glTF の印 (全体 12 バイト以上) なら GLB で 1、{ で始まり "asset" と "version" の鍵が両方あれば JSON で 1、ほかは 0
    let b = sl(p, n);
    if total >= 12.0 && b.len() >= 4 && b[..4] == *b"glTF" { return 1; }
    let mut i = 0;
    if b.len() >= 3 && b[..3] == [0xef, 0xbb, 0xbf] { i = 3; }
    while i < b.len() && matches!(b[i], 32 | 9 | 10 | 13) { i += 1; }
    if b.get(i) != Some(&0x7b) { return 0; }
    // TextDecoder('latin1') は windows-1252。\s に当たるのは 9〜13・32・0xA0 だけ
    let ws = |c: u8| matches!(c, 9..=13 | 32 | 0xA0);
    let find = |pat: &[u8], tail: &dyn Fn(&[u8], usize) -> bool| -> bool {
        let mut j = 0;
        while j + pat.len() <= b.len() { if &b[j..j + pat.len()] == pat && tail(b, j + pat.len()) { return true; } j += 1; }
        false
    };
    let skip = |b: &[u8], mut k: usize| { while k < b.len() && ws(b[k]) { k += 1; } k };
    let asset = find(b"\"asset\"", &|b, k| { let k = skip(b, k); b.get(k) == Some(&b':') });
    let ver = find(b"\"version\"", &|b, k| { let k = skip(b, k); if b.get(k) != Some(&b':') { return false; } let k = skip(b, k + 1); b.get(k) == Some(&b'"') && b.get(k + 1) == Some(&b'2') });
    (asset && ver) as u32
}}

#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn gltf_ext(np: *const u16, nn: usize, p: *const u8, n: usize) { unsafe {   // 外部ファイル (名前 np・中身 p) を 1 つ登録する
    let name = if nn == 0 { Vec::new() } else { std::slice::from_raw_parts(np, nn).to_vec() };
    EXTS.push((name, p, n));
}}

fn err_json(e: Er) -> String {   // エラーを JSON の文字列にする
    match e {
        Er::Mesh(c, m) => { let mut o = String::from("{\"e\":[\"m\","); q(&mut o, c); o.push(','); xml::json_str(&mut o, &m); o.push_str("]}"); o }
        Er::Unr(m) => { let mut o = String::from("{\"e\":[\"m\",\"corrupt\","); xml::json_str(&mut o, &m); o.push_str("]}"); o }
        Er::Type => String::from("{\"e\":[\"t\"]}"),
    }
}
fn done(r: R<String>) -> u32 {   // 結果を set_result に渡し、成功なら 1、失敗なら 0 を返す
    match r { Ok(s) => { crate::set_result(s.into_bytes()); 1 } Err(e) => { crate::set_result(err_json(e).into_bytes()); 0 } }
}

#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn gltf_open(p: *const u8, n: usize) -> u32 { unsafe {   // glTF (GLB か JSON) を開く。GLB の入れ物・JSON・バッファーを読み、形の数や拡張 (Draco・meshopt など) を調べて結果の JSON を返す
    let exts = std::mem::take(&mut EXTS);
    let bytes = sl(p, n);
    let mut js = Js { arrs: Vec::new(), objs: Vec::new() };
    let r = (|| -> R<String> {
        let mut json = V::U;
        let mut bin: Option<(*const u8, usize)> = None;
        let mut glb = false;
        let mut ops0 = String::new();
        let rd = |o: usize| u32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]) as f64;
        if bytes.len() >= 12 && bytes[..4] == *b"glTF" {
            glb = true;
            let version = rd(4);
            if version != 2.0 { return Err(Er::Mesh("unsupported-version", T::n().s("GLB の入れ物の版 ").s(&js_num_str(version)).s(" は読めません (glTF 2.0 だけ)").0)); }
            let total = rd(8).min(bytes.len() as f64);
            if rd(8) > bytes.len() as f64 { ops0.push_str("[\"w\",\"GLB のファイルが途中で切れています\",null]"); }
            let mut o = 12.0;
            while o + 8.0 <= total {
                let (clen, ctype) = (rd(o as usize), rd(o as usize + 4));
                let a = (o + 8.0) as usize;
                let e = (total.min(o + 8.0 + clen) as usize).max(a);
                let data = &bytes[a.min(bytes.len())..e.min(bytes.len())];
                if ctype == 0x4e4f534a as f64 && !truthy(&json) {
                    let t = crate::base::textdec::decode16(encoding_rs::UTF_8, data, false).unwrap_or_default();
                    json = js.parse(&t).ok_or_else(|| Er::Mesh("corrupt", u("GLB の JSON の塊が JSON として読めません")))?;
                } else if ctype == 0x004e4942 as f64 && bin.is_none() { bin = Some((data.as_ptr(), data.len())); }
                o += 8.0 + clen + (4.0 - (clen % 4.0)) % 4.0;
            }
            if !truthy(&json) { return Err(Er::Mesh("corrupt", u("GLB に JSON の塊がありません"))); }
        } else {
            let t = crate::base::textdec::decode16(encoding_rs::UTF_8, bytes, false).unwrap_or_default();
            json = js.parse(&t).ok_or_else(|| Er::Mesh("not-format", u("glTF (JSON) のファイルではありません")))?;
        }
        let asset = js.go(&json, "asset");
        let ver = js.to_s(&or(js.go(&asset, "version"), V::S(Rc::from(&[][..]))));
        if ver.first() != Some(&50) {
            return Err(Er::Mesh("unsupported-version", T::n().s("glTF の版「").v(if ver.is_empty() { &[] } else { &ver }).s(if ver.is_empty() { "不明" } else { "" }).s("」は読めません (2.0 だけ。1.0 は作りが違う)").0));
        }
        let mut s = St {
            js, json: json.clone(), glb, file: (p, n), used: V::U, ver,
            buffers: vec![], buf_why: vec![], meshopt_ok: false, meshopt_cache: FxMap::default(),
            views: V::U, accessors: V::U, images: V::U, textures: V::U, samplers: V::U, nodes: V::U, meshes: V::U, roots: V::U,
            cache: FxMap::default(), store: vec![], ops: ops0, mats: vec![], mat_uv: vec![], tex_cache: FxMap::default(), ntex: 0,
            draco: vec![], draco_at: 0, job: None, draco_done: FxMap::default(), draco_failed: FxMap::default(), draco_idx: FxMap::default(),
            prim_done: 0.0, prim_total: 1.0, visited: FxMap::default(), skipped: FxMap::default(), instances: 0.0, nel: 0,
        };
        let _ = s.file;
        let used = s.js.g(&json, "extensionsUsed")?;
        s.used = if nullish(&used) { s.empty() } else { used };
        let req = s.js.g(&json, "extensionsRequired")?;
        let req = if nullish(&req) { s.empty() } else { req };
        for r in s.js.iter(&req)? {
            let rs = s.js.to_s(&r);
            let sup = matches!(&r, V::S(t) if in_list(t, SUPPORTED));
            let low: Vec<u16> = rs.iter().map(|&c| if (65..=90).contains(&c) { c + 32 } else { c }).collect();
            let has = |p: &str| { let p = u(p); low.windows(p.len()).any(|w| w == &p[..]) };
            if !sup && !has("draco") && !has("meshopt") { let w = T::n().s("必須の拡張 ").v(&rs).s(" に対応していないので、形が違って見えるかもしれません").0; s.warn(&w, None); }
        }
        // バッファー
        let bufs = s.js.g(&json, "buffers")?;
        let bufs = if nullish(&bufs) { s.empty() } else { bufs };
        for (i, b) in s.js.items(&bufs)?.iter().enumerate() {
            let uri = s.js.g(b, "uri")?;
            if is_u(&uri) {
                if glb && i == 0 && let Some((bp, bn)) = bin { s.buffers.push(Some(Buf::Raw(bp, bn))); s.buf_why.push(vec![]); }
                else {
                    let ex = s.js.g(b, "extensions")?;
                    let fb = truthy(&s.js.go(&s.js.go(&ex, "EXT_meshopt_compression"), "fallback")) || truthy(&s.js.go(&s.js.go(&ex, "KHR_meshopt_compression"), "fallback"));
                    s.buffers.push(None); s.buf_why.push(u(if fb { "meshopt fallback buffer (no data)" } else { "buffer has no data" }));
                }
                continue;
            }
            let us = s.js.to_s(&uri);
            if let Some((b64h, data)) = buf_data_uri(&us) {
                let got = if b64h { b64(&data) } else { crate::office::ooxml::package::decode_uri(&data).map(|t| utf8_enc(&t)) };
                match got { Some(v) => { s.buffers.push(Some(Buf::Own(Rc::new(v)))); s.buf_why.push(vec![]); }, None => { s.buffers.push(None); s.buf_why.push(u("data URI could not be decoded")); } }
            } else {
                let nm = safe_uri(&us);
                if let Some((_, ep, en)) = exts.iter().find(|(k, _, _)| *k == nm) { s.buffers.push(Some(Buf::Raw(*ep, *en))); s.buf_why.push(vec![]); }
                else {
                    s.buffers.push(None);
                    s.buf_why.push(T::n().s("external file \"").v(&nm).s("\"").0);
                    let w = T::n().s("データ ").s(&i.to_string()).s(" の別のファイル「").v(&nm).s("」が同じフォルダに無いので、それを使う形は描いていません").0;
                    s.warn(&w, None);
                }
            }
        }
        let mut mo = false;
        let mut all = s.js.iter(&s.used)?;
        all.extend(s.js.iter(&req)?);
        for e in &all { let t = s.js.to_s(e); if eq_s(&t, "EXT_meshopt_compression") || eq_s(&t, "KHR_meshopt_compression") { mo = true; break; } }
        let out = format!("{{\"w\":{},\"mo\":{}}}", s.take_ops(), mo as u8);
        ST = Some(s);
        Ok(out)
    })();
    done(r)
}}
/// /^data:([^,]*?)(;base64)?,(.*)$/s → (base64 か, 中身)
fn buf_data_uri(s: &[u16]) -> Option<(bool, Vec<u16>)> {
    if !s.starts_with(&u("data:")) { return None; }
    let r = &s[5..];
    let c = r.iter().position(|&x| x == 44)?;
    let h = &r[..c];
    Some((h.ends_with(&u(";base64")), r[c + 1..].to_vec()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_mats(meshopt_ok: u32) -> u32 {   // bufferViews・accessors・images・textures・samplers の表を整え、材質を作る (meshopt_ok は meshopt の復号が使えるか)
    let s = st();
    s.meshopt_ok = meshopt_ok != 0;
    let r = (|| -> R<String> {
        let j = s.json.clone();
        for (f, k) in [(0, "bufferViews"), (1, "accessors"), (2, "images"), (3, "textures"), (4, "samplers")] {
            let v = s.js.g(&j, k)?;
            let v = if nullish(&v) { s.empty() } else { v };
            match f { 0 => s.views = v, 1 => s.accessors = v, 2 => s.images = v, 3 => s.textures = v, _ => s.samplers = v }
        }
        s.materials()?;
        let nodes = s.js.g(&j, "nodes")?;
        s.nodes = if nullish(&nodes) { s.empty() } else { nodes };
        let meshes = s.js.g(&j, "meshes")?;
        s.meshes = if nullish(&meshes) { s.empty() } else { meshes };
        let scene = or(s.js.g(&j, "scene")?, V::D(0.0));
        let scenes = s.js.g(&j, "scenes")?;
        let sn = if nullish(&scenes) { V::U } else { s.js.go(&s.js.at(&scenes, &scene)?, "nodes") };
        if truthy(&sn) { s.roots = sn; }
        else {
            let mut child: FxMap<K, ()> = FxMap::default();
            for n in s.js.items(&s.nodes)? {
                let c = s.js.g(&n, "children")?;
                let c = if nullish(&c) { vec![] } else { s.js.items(&c)? };
                for x in c { child.insert(key(&x), ()); }
            }
            let len = s.js.items(&s.nodes)?.len();
            let roots: Vec<V> = (0..len).filter(|&i| !child.contains_key(&num_key(i as f64))).map(|i| V::D(i as f64)).collect();
            s.roots = s.js.arr(roots);
            if !truthy(&scenes) { s.warn(&u("場面 (scene) が無いので、一番上の節をすべて描きました"), None); }
        }
        let sl = or(s.js.go(&scenes, "length"), V::D(0.0));
        if s.js.gt(&sl, 1.0) {
            let w = T::n().s("場面が ").v(&s.js.to_s(&s.js.g(&scenes, "length")?)).s(" 個あり、").v(&s.js.to_s(&scene)).s(" 番の場面を描きました").0;
            s.warn(&w, None);
        }
        if truthy(&s.js.go(&s.js.g(&j, "skins")?, "length")) { s.warn(&u("骨組みで動く形は元の姿勢で描き、動きは見ません"), None); }
        let ms = s.js.items(&s.meshes)?;
        let mut morph = false;
        'm: for m in &ms {
            let pr = s.js.g(m, "primitives")?;
            if nullish(&pr) { continue; }
            for p in s.js.items(&pr)? { if truthy(&s.js.go(&s.js.g(&p, "targets")?, "length")) { morph = true; break 'm; } }
        }
        if morph { s.warn(&u("形の変化 (morph) は見ず、元の形を描きました"), None); }
        // primTotal (meshes.reduce の + を写す。進み具合だけに使う)
        let mut tot = V::D(0.0);
        for m in &ms {
            let l = or(s.js.go(&s.js.g(m, "primitives")?, "length"), V::D(0.0));
            tot = match (&tot, &l) {
                (V::D(a), V::D(b)) => V::D(a + b),
                _ => {
                    let (sa, sb) = (matches!(tot, V::S(_)) || matches!(tot, V::A(_) | V::O(_) | V::E), matches!(l, V::S(_)) || matches!(l, V::A(_) | V::O(_) | V::E));
                    if sa || sb { let mut t = s.js.to_s(&tot); t.extend(s.js.to_s(&l)); V::S(t.into()) } else { V::D(s.js.to_n(&tot) + s.js.to_n(&l)) }
                }
            };
        }
        s.prim_total = if truthy(&tot) { s.js.to_n(&tot) } else { 1.0 };
        // Draco の形の一覧
        for m in s.js.iter(&s.meshes)? {
            let pr = s.js.go(&m, "primitives");
            let pr = if nullish(&pr) { vec![] } else { s.js.iter(&pr)? };
            for p in pr { if truthy(&s.js.go(&s.js.go(&p, "extensions"), "KHR_draco_mesh_compression")) { s.draco.push(p); } }
        }
        Ok(s.take_ops())
    })();
    done(r)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_next() -> i32 {   // Draco 圧縮の形を 1 つ取り出して JS に復号させる準備をする。もう無ければ -1、戻す塊があれば 1、誤りなら 2 を返す
    let s = st();
    s.job = None;
    loop {
        if s.draco_at >= s.draco.len() { return -1; }
        let prim = s.draco[s.draco_at].clone();
        s.draco_at += 1;
        if s.draco_done.contains_key(&key(&prim)) || s.draco_failed.contains_key(&key(&prim)) { continue; }
        let dx = s.js.go(&s.js.go(&prim, "extensions"), "KHR_draco_mesh_compression");
        let bv = s.js.go(&dx, "bufferView");
        match s.view_bytes(&bv) {
            Ok(v) => {
                let ids = or(s.js.go(&dx, "attributes"), V::E);
                let mut list: Vec<f64> = Vec::new();
                for (_, x) in s.js.entries(&ids) {
                    if let V::D(d) = x && (0.0..=4294967295.0).contains(&d) && !list.contains(&d) { list.push(d); }
                }
                let mut o = String::from("{\"w\":");
                o.push_str(&s.take_ops());
                o.push_str(",\"ids\":[");
                for (j, d) in list.iter().enumerate() { if j > 0 { o.push(','); } crate::base::jsutil::json_num_push(&mut o, *d); }
                o.push_str("]}");
                crate::set_result(o.into_bytes());
                let n = list.len();
                s.job = Some(DracoJob { prim, src: Some(v), ids: list, got: (0..n).map(|_| None).collect(), idx: None });
                return 1;
            }
            Err(Er::Unr(why)) => {
                s.draco_failed.insert(key(&prim), ());
                let w = T::n().s("Draco の形を戻せませんでした (").v(&why).s(")").0;
                s.warn(&w, Some(&u("draco-fail")));
            }
            Err(e) => { crate::set_result(err_json(e).into_bytes()); return 2; }
        }
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_ptr() -> usize { st().job.as_ref().and_then(|j| j.src.as_ref()).map_or(0, |v| v.p as usize) }   // 復号待ちの Draco の元データの先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_len() -> usize { st().job.as_ref().and_then(|j| j.src.as_ref()).map_or(0, |v| v.n) }   // 復号待ちの Draco の元データの長さ
/// 先の手順 (gltf_draco_next が知らせだけを出して終わったとき) を JSON で
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_ops() { let s = st(); let o = s.take_ops(); crate::set_result(o.into_bytes()); }
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_fail() { let s = st(); if let Some(j) = s.job.take() { s.draco_failed.insert(key(&j.prim), ()); } }   // Draco の復号に失敗したことを覚える (この形は以後飛ばす)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_attr(j: usize, p: *const f32, n: usize, comps: f64, norm: u32) { unsafe {   // JS が復号した属性 j の値 (成分数 comps・正規化 norm) を受け取る
    let s = st();
    if let Some(job) = s.job.as_mut() {
        let d = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n).to_vec() };
        if j < job.got.len() { job.got[j] = Some((d, comps, norm != 0)); }
    }
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_idx(p: *const u32, n: usize) { unsafe {   // JS が復号した頂点の番号列を受け取る
    let s = st();
    if let Some(job) = s.job.as_mut() { job.idx = Some(if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n).to_vec() }); }
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_draco_end() -> u32 {   // JS が復号した Draco の結果を、元の形の attributes に当てはめる (失敗した形は知らせを足す)
    let s = st();
    let Some(mut job) = s.job.take() else { crate::set_result(b"[]".to_vec()); return 1; };
    let r = (|| -> R<Result<Vec<(V, usize)>, Vec<u16>>> {
        let dx = s.js.go(&s.js.go(&job.prim, "extensions"), "KHR_draco_mesh_compression");
        let ids = or(s.js.go(&dx, "attributes"), V::E);
        let attrs = s.js.go(&job.prim, "attributes");
        let mut puts: Vec<(V, usize)> = Vec::new();
        for (name, id) in s.js.entries(&ids) {
            let ai = if nullish(&attrs) { V::U } else { s.js.get(&attrs, &name)? };
            let gi = if let V::D(d) = id { job.ids.iter().position(|&y| y == d).filter(|&k| job.got[k].is_some()) } else { None };
            let Some(gi) = gi else { continue };
            if is_u(&ai) { continue; }
            let a = s.js.at(&s.accessors, &ai)?;
            let comps = job.got[gi].as_ref().unwrap().1;
            let nc = if truthy(&a) { ncomp(&s.js.key_str(&s.js.g(&a, "type")?)) } else { None };
            if !truthy(&a) || nc != Some(comps) { return Ok(Err(T::n().s("属性 ").v(&name).s(" の accessor が Draco の中身と合いません").0)); }
            let ctv = s.js.g(&a, "componentType")?;
            let ct = comp(&s.js.key_str(&ctv));
            if truthy(&s.js.g(&a, "normalized")?) && !num_is(&ctv, 5126.0) && let Some(t) = ct && !job.got[gi].as_ref().unwrap().2 {
                let k = 1.0 / t.2;
                for x in job.got[gi].as_mut().unwrap().0.iter_mut() { *x = js_max(-1.0, *x as f64 * k) as f32; }
            }
            puts.push((ai, gi));
        }
        Ok(Ok(puts))
    })();
    match r {
        Err(e) => { crate::set_result(err_json(e).into_bytes()); 0 }
        Ok(Err(msg)) => {
            s.draco_failed.insert(key(&job.prim), ());
            let w = T::n().s("Draco の形を戻せませんでした (").v(&msg).s(")").0;
            s.warn(&w, Some(&u("draco-fail")));
            let o = s.take_ops(); crate::set_result(o.into_bytes()); 1
        }
        Ok(Ok(puts)) => {
            let mut sid: FxMap<usize, usize> = FxMap::default();
            for (ai, gi) in puts {
                let id = match sid.get(&gi) { Some(&x) => x, None => {
                    let w: Vec<u32> = job.got[gi].as_ref().unwrap().0.iter().map(|x| x.to_bits()).collect();
                    let x = s.put(Arr::W(0, w)); sid.insert(gi, x); x
                } };
                s.cache.insert(key(&ai), id);
            }
            let idx = s.put(Arr::W(1, job.idx.take().unwrap_or_default()));
            let pi = s.js.go(&job.prim, "indices");
            if !is_u(&pi) { let k = num_key(-1.0 - s.js.to_n(&pi)); s.cache.insert(k, idx); } else { s.draco_idx.insert(key(&job.prim), idx); }
            s.draco_done.insert(key(&job.prim), ());
            let o = s.take_ops(); crate::set_result(o.into_bytes()); 1
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_walk() -> u32 {   // 場面の根から節をたどって描く物にする。節が無く形だけあるときは原点に置いて知らせる
    let s = st();
    let r = (|| -> R<String> {
        for r in s.js.iter(&s.roots.clone())? { s.walk(&r, &y_up(), &[], 0)?; }
        let nl = s.js.g(&s.nodes, "length")?;
        let ml = s.js.items(&s.meshes)?;
        if !truthy(&nl) && !ml.is_empty() {
            s.warn(&u("形はあるが節が無いので、原点に置いて描きました"), None);
            for (i, m) in ml.iter().enumerate() {
                let nm = or(s.js.g(m, "name")?, V::S(T::n().s("mesh ").s(&i.to_string()).0.into()));
                let el = s.element(&nm, "GltfMesh", &V::S(u("glTF").into()), None, None);
                s.draw_mesh(&V::D(i as f64), &y_up(), el)?;
            }
        }
        Ok(s.take_ops())
    })();
    done(r)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_end() -> u32 {   // glTF の読みの最後に、GLB の別・生成元・件数・知らせをまとめた JSON を作る
    let s = st();
    let r = (|| -> R<String> {
        let mut o = String::from("{\"glb\":");
        o.push_str(if s.glb { "1" } else { "0" });
        let asset = s.js.go(&s.json, "asset");
        let generation = or(s.js.go(&asset, "generator"), V::S(Rc::from(&[][..])));
        o.push_str(",\"gen\":"); s.js.raw(&mut o, &generation, 0);
        o.push_str(",\"ver\":"); xml::json_str(&mut o, &s.ver);
        let nl = s.js.g(&s.nodes, "length")?;
        o.push_str(&format!(",\"hasNodes\":{},\"nodes\":", (!is_u(&nl)) as u8)); s.js.raw(&mut o, &nl, 0);
        let ml = s.js.items(&s.meshes)?.len();
        let mats = s.js.g(&s.json, "materials")?;
        let mc = if nullish(&mats) { 0 } else { s.js.items(&mats)?.len() };
        o.push_str(&format!(",\"meshes\":{ml},\"materials\":{mc}"));
        let ul = s.js.g(&s.used, "length")?;
        o.push_str(",\"used\":");
        if truthy(&ul) {
            let V::A(_) = &s.used else { return Err(Er::Type) };
            let mut t = Vec::new();
            for (j, x) in s.js.items(&s.used)?.iter().enumerate() { if j > 0 { t.extend(u(", ")); } if !nullish(x) { t.extend(s.js.to_s(x)); } }
            xml::json_str(&mut o, &t);
        } else { o.push_str("null"); }
        o.push_str(",\"inst\":"); fnum(&mut o, s.instances);
        let cr = s.js.go(&asset, "copyright");
        o.push_str(",\"copyright\":");
        if truthy(&cr) { xml::json_str(&mut o, &s.js.to_s(&cr)); } else { o.push_str("null"); }
        o.push_str(&format!(",\"skipped\":{}}}", (!s.skipped.is_empty()) as u8));
        Ok(o)
    })();
    done(r)
}
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn gltf_close() { unsafe { ST = None; EXTS.clear(); crate::mesh::gltf::gltf_free(); }}   // 作業状態と外部ファイルを捨てる

#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_arr_ptr(id: usize) -> usize {   // 保管庫の配列 id の中身の先頭の位置 (無ければ 0)
    match st().store.get(id) { Some(Arr::W(_, w)) => w.as_ptr() as usize, Some(Arr::D(d)) => d.as_ptr() as usize, Some(Arr::B(b)) => b.as_ptr() as usize, None => 0 }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_arr_len(id: usize) -> usize { let s = st(); if id < s.store.len() { s.arr_len(id) } else { 0 } }   // 保管庫の配列 id の要素数 (無ければ 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_arr_kind(id: usize) -> u32 {   // 保管庫の配列 id の型の番号 (0 Float32・1 Uint32・2 Float64・3 バイト。無ければ 0)
    match st().store.get(id) { Some(Arr::W(k, _)) => *k as u32, Some(Arr::D(_)) => 2, Some(Arr::B(_)) => 3, None => 0 }
}
