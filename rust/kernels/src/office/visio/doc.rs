// 【追加 0.10985】Visio 2000〜2010 (.vsd・.vss・.vst の版 6・11) の VisioDocument ストリームを、.vsdx と同じ模型 (model.ts の VDoc) の材料にする。
//   src/office-core/visio/vsd-stream.ts の vsdTree・VsdReader と vsd.ts の readVsd (0.10984 まで) を写した。
//   ストリームの木・チャンクの木・置き方や線や塗りや文字の枠のセル・形の行と式 (POLYLINE・NURBS)・文字と書式の区切り・差し込みの値・
//   貼った画像の種類と BMP の頭・図形の木と重なりの順・スタイル・マスター・ページ・名前の一覧を読む。
//   文字は JS の TextDecoder と同じ (encoding_rs、textdec.rs)。数の字は String(+v.toPrecision(12))、差し込みの日付は Date の UTC と同じ。
//   結果は JSON (RESULT) と貼った画像のバイト (vsd_doc_bytes)。JS (vsd.ts) は物を作るだけ。
//   0.10984 までの TypeScript は tests/unit/ref/visio-10985/ (試験 wasm-kernels-10985 が結果を比べる)。
use std::collections::HashMap;
use crate::base::xml::json_str;
use crate::base::jsutil::{js_num_str, js_to_fixed};

type S = Vec<u16>;   // UTF-16 の文字
fn u(s: &str) -> S { s.encode_utf16().collect() }   // Rust の文字列を UTF-16 (S) にする
const NONE: u32 = 0xffff_ffff;

// ---- 読み手 (VsdReader。位置は負にもなる。終わりを超えると Short) ----
#[derive(Debug)]
enum E { Short, Fatal(&'static str), Error(&'static str) }   // 読みの誤り (Short 終わりを超えた・Fatal 続けられない・Error 普通の誤り)
struct R<'a> { u: &'a [u8], pos: i64 }   // 位置を持つ読み手 (位置は負にもなる)
impl<'a> R<'a> {
    fn new(u: &'a [u8], pos: i64) -> Self { R { u, pos } }   // 位置 pos からの読み手を作る
    fn left(&self) -> i64 { self.u.len() as i64 - self.pos }   // 残りのバイト数
    fn need(&self, n: i64) -> Result<(), E> {   // n バイト読めるか確かめる (足りなければ E::Short)
        if n < 0 || self.pos + n > self.u.len() as i64 || self.pos < 0 { Err(E::Short) } else { Ok(()) }
    }
    fn u8(&mut self) -> Result<u8, E> { self.need(1)?; let v = self.u[self.pos as usize]; self.pos += 1; Ok(v) }   // 1 バイト (符号なし) を読む
    fn u16(&mut self) -> Result<u16, E> { self.need(2)?; let p = self.pos as usize; self.pos += 2; Ok(u16::from_le_bytes([self.u[p], self.u[p + 1]])) }   // 2 バイトをリトルエンディアンで読む
    fn u32(&mut self) -> Result<u32, E> { self.need(4)?; let p = self.pos as usize; self.pos += 4; Ok(u32::from_le_bytes(self.u[p..p + 4].try_into().unwrap())) }   // 4 バイトをリトルエンディアンで読む
    fn i32(&mut self) -> Result<i32, E> { Ok(self.u32()? as i32) }   // 4 バイトを符号つきで読む
    fn f64(&mut self) -> Result<f64, E> { self.need(8)?; let p = self.pos as usize; self.pos += 8; Ok(f64::from_le_bytes(self.u[p..p + 8].try_into().unwrap())) }   // 8 バイトを f64 として読む
    fn skip(&mut self, n: i64) -> Result<(), E> { self.need(n)?; self.pos += n; Ok(()) }   // n バイトを飛ばす
    fn num(&mut self) -> Result<f64, E> { self.skip(1)?; self.f64() }   // 型の 1 バイトを飛ばして f64 を読む
    fn bytes(&mut self, n: i64) -> Result<&'a [u8], E> { self.need(n)?; let p = self.pos as usize; self.pos += n; Ok(&self.u[p..p + n as usize]) }   // n バイトを切り出す
    fn rgba(&mut self) -> Result<[u8; 4], E> { Ok([self.u8()?, self.u8()?, self.u8()?, self.u8()?]) }   // 4 バイト (R・G・B・A) を読む
}
/// Uint8Array の subarray(begin, end) (負は後ろから)
fn sub(b: &[u8], begin: i64, end: i64) -> &[u8] {
    let n = b.len() as i64;
    let f = |x: i64| if x < 0 { (n + x).max(0) } else { x.min(n) };
    let (a, e) = (f(begin), f(end));
    if e <= a { &[] } else { &b[a as usize..e as usize] }
}

// ---- 数と字 ----
fn fmt(v: f64) -> S {   // 数を有効数字 12 桁までの文字に (有限でなければ 0)
    if !v.is_finite() { return u("0"); }
    if let Some(t) = prec12_fast(v) { return t; }
    u(&js_num_str(prec12(v)))
}
const P10: [f64; 23] = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];
/// 【速さ】String(Number(v.toPrecision(12))) の速い道。|v|·10^k (10^k は f64 で正確、掛け算 1 回の丸めだけ) を 12 桁の整数 N に丸め、
/// 丸めの境目 (.5) の近くなら None (遅い正確な道へ)。N·10^-k は 12 桁以下なので、その最短の書き方は N の末尾の 0 を除いた桁そのもの
fn prec12_fast(v: f64) -> Option<S> {
    if v == 0.0 { return Some(u("0")); }
    let a = v.abs();
    if !(1e-300..1e300).contains(&a) { return None; }
    let mut e = a.log10().floor() as i32;
    let mut m = 0.0;
    for _ in 0..3 {
        let k = 11 - e;
        if k.unsigned_abs() > 22 { return None; }
        m = if k >= 0 { a * P10[k as usize] } else { a / P10[(-k) as usize] };
        if m < 1e11 { e -= 1; } else if m >= 1e12 { e += 1; } else { break; }
    }
    if !(1e11..1e12).contains(&m) { return None; }
    let f = m - m.floor();
    if (f - 0.5).abs() < 1e-3 { return None; }
    let mut n = m.round() as u64;
    let mut e10 = e;   // 先頭の桁の位
    if n >= 1_000_000_000_000 { n /= 10; e10 += 1; }
    let mut digits = n.to_string().into_bytes();
    while digits.len() > 1 && *digits.last().unwrap() == b'0' { digits.pop(); }
    let k = digits.len() as i32;
    let nn = e10 + 1;   // JS の n (値 = 桁 × 10^(n−k))
    let ds = std::str::from_utf8(&digits).unwrap();
    let mut o = String::with_capacity(24);
    if v < 0.0 { o.push('-'); }
    if k <= nn && nn <= 21 { o.push_str(ds); for _ in 0..nn - k { o.push('0'); } }
    else if 0 < nn && nn <= 21 { o.push_str(&ds[..nn as usize]); o.push('.'); o.push_str(&ds[nn as usize..]); }
    else if -6 < nn && nn <= 0 { o.push_str("0."); for _ in 0..-nn { o.push('0'); } o.push_str(ds); }
    else {
        o.push_str(&ds[..1]);
        if k > 1 { o.push('.'); o.push_str(&ds[1..]); }
        o.push('e'); o.push(if nn > 0 { '+' } else { '-' }); o.push_str(&(nn - 1).abs().to_string());
    }
    Some(u(&o))
}
/// Number(v.toPrecision(12))。13 桁で書いて 12 桁に丸める。13 桁目が 5 (丸めの境目かもしれない) のときだけ遅い正確な道
/// (JS は境目で大きい方、Rust の書式は偶数)
fn prec12(v: f64) -> f64 {
    let s13 = format!("{:.12e}", v.abs());
    let (m, e) = s13.split_once('e').unwrap_or((&s13, "0"));
    let mut d: Vec<u8> = m.bytes().filter(|c| c.is_ascii_digit()).collect();
    if d.len() != 13 || d[12] == b'5' { return crate::base::jsnum::js_number(crate::office::common::numfmt::to_precision(v, 12).as_bytes()); }
    let up = d[12] > b'5';
    d.truncate(12);
    let mut e: i32 = e.parse().unwrap_or(0);
    if up {
        let mut i = 12;
        loop {
            if i == 0 { d.insert(0, b'1'); d.truncate(12); e += 1; break; }
            i -= 1;
            if d[i] == b'9' { d[i] = b'0'; } else { d[i] += 1; break; }
        }
    }
    let t = format!("{}{}.{}e{}", if v < 0.0 { "-" } else { "" }, d[0] as char, std::str::from_utf8(&d[1..]).unwrap_or("0"), e);
    t.parse().unwrap_or(v)
}
fn hex2(n: u8) -> String { format!("{n:02X}") }   // 1 バイトを大文字 2 桁の 16 進にする
fn rgb(c: [u8; 4]) -> S { u(&format!("#{}{}{}", hex2(c[0]), hex2(c[1]), hex2(c[2]))) }   // 色を #rrggbb に
/// 文字の並び (UTF-16LE、または版 6 の ANSI。日本語の書体なら Shift_JIS)。NUL の前まで
fn decode_text(b: &[u8], utf16: bool, sjis: bool) -> S {
    let mut s = if utf16 { crate::base::textdec::decode16(encoding_rs::UTF_16LE, &b[..b.len() & !1], false).unwrap_or_default() }
    else { crate::base::textdec::decode16(if sjis { encoding_rs::SHIFT_JIS } else { encoding_rs::WINDOWS_1252 }, b, false).unwrap_or_default() };
    if let Some(z) = s.iter().position(|&c| c == 0) { s.truncate(z); }
    s
}

// ---- 順のある表 (JS の Map<string, …>) ----
/// 入れた順を保つ表 (JS の Map)。小さい間は並びを順に見る (セルの表は大抵 30 個に満たない)、大きくなったら索引を作る
struct OMap<V> { keys: Vec<S>, vals: Vec<V>, ix: Option<HashMap<S, usize>> }
const OMAP_IX: usize = 24;
impl<V> OMap<V> {
    fn new() -> Self { OMap { keys: Vec::new(), vals: Vec::new(), ix: None } }   // 空の順序つきの表を作る
    fn find(&self, k: &[u16]) -> Option<usize> {   // 鍵 k の位置を返す (索引があれば索引で、無ければ順に探す)
        match &self.ix { Some(ix) => ix.get(k).copied(), None => self.keys.iter().position(|x| x.as_slice() == k) }
    }
    fn push(&mut self, k: S, v: V) -> usize {   // 鍵と値を末尾に足して位置を返す
        let i = self.keys.len();
        if let Some(ix) = &mut self.ix { ix.insert(k.clone(), i); }
        else if i + 1 > OMAP_IX { let mut ix: HashMap<S, usize> = self.keys.iter().enumerate().map(|(j, x)| (x.clone(), j)).collect(); ix.insert(k.clone(), i); self.ix = Some(ix); }
        self.keys.push(k); self.vals.push(v); i
    }
    fn get(&self, k: &[u16]) -> Option<&V> { self.find(k).map(|i| &self.vals[i]) }   // 鍵 k の値を返す
    fn set(&mut self, k: S, v: V) { match self.find(&k) { Some(i) => self.vals[i] = v, None => { self.push(k, v); } } }   // 鍵 k の値を入れる (あれば置き換え、無ければ足す)
    fn len(&self) -> usize { self.keys.len() }   // 項目の数
    fn delete(&mut self, k: &[u16]) {   // 鍵 k の項目を消す
        if let Some(i) = self.find(k) {
            self.keys.remove(i); self.vals.remove(i);
            if let Some(ix) = &mut self.ix { ix.remove(k); for (j, key) in self.keys.iter().enumerate().skip(i) { ix.insert(key.clone(), j); } }
        }
    }
    fn entry(&mut self, k: S, f: impl FnOnce() -> V) -> &mut V {   // 鍵 k の値を返す。無ければ f で作って足す
        let i = match self.find(&k) { Some(i) => i, None => { let v = f(); self.push(k, v) } };
        &mut self.vals[i]
    }
}
type Cells = OMap<S>;   // セルの名前 → 値
struct Row { t: S, cells: Cells }   // 節の行 1 つ (型とセル)
struct Sec { n: S, ix: S, cells: Cells, rows: OMap<Row> }   // 節 1 つ (名前・番号・セル・行)
fn sec<'a>(secs: &'a mut OMap<Sec>, n: &str, ix: &str) -> &'a mut Sec {   // 節の表から「名前:番号」の節を取り出す (無ければ作る)
    let k = u(&format!("{n}:{ix}"));
    secs.entry(k, || Sec { n: u(n), ix: u(ix), cells: OMap::new(), rows: OMap::new() })
}
fn row<'a>(s: &'a mut Sec, key: &str, t: &str) -> &'a mut Row { s.rows.entry(u(key), || Row { t: u(t), cells: OMap::new() }) }   // 節の行 key を取り出す (無ければ型 t で作る)

// ---- ストリームとチャンク ----
#[derive(Clone, Copy)]
struct Ptr { typ: u32, offset: u32, length: u32, format: u16 }   // 流れの置き場 (種類・位置・長さ・形)
#[derive(Clone)]
struct Chunk { typ: u32, id: u32, level: f64, trailer: u32, a: usize, b: usize }   // チャンク 1 つ (種類・番号・深さ・後ろの余り・中身の範囲)
struct Stream { ptr: Ptr, idx: usize, data: Vec<u8>, shift: usize, chunks: Option<Vec<Chunk>>, blob: Option<usize>, children: Vec<Stream>, order: Vec<u32> }   // 流れ 1 つ (置き場・展開した中身・チャンク・子の流れ)
impl Stream { fn blob(&self) -> Option<&[u8]> { self.blob.map(|a| &self.data[a..]) } }

struct Tree<'a> { u: &'a [u8], version: u8, count: usize, total: u64, visited: std::collections::HashSet<u32>, lim_streams: usize, lim_bytes: f64, lim_chunks: usize }   // 流れの木をたどる状態 (読んだ所・数・上限)
fn read_ptr(r: &mut R) -> Result<Ptr, E> { let typ = r.u32()?; r.skip(4)?; let offset = r.u32()?; let length = r.u32()?; let format = r.u16()?; Ok(Ptr { typ, offset, length, format }) }   // ストリームのポインタ (型・位置・長さ・形式) を読む
impl Tree<'_> {
    fn open(&mut self, ptr: Ptr, idx: usize, depth: u32) -> Result<Stream, E> {   // ポインタ ptr の流れを 1 つ開く (圧縮なら展開し、総量・個数の上限を超えたら致命的な例外)。形式の上位 4 ビットで、子の目次を持つ・チャンクの列を持つ・ただの塊に分ける
        self.count += 1;
        if self.count > self.lim_streams { return Err(E::Fatal("ストリームが多すぎます")); }
        let n = self.u.len() as u64;
        let a = (ptr.offset as u64).min(n) as usize;
        let b = (ptr.offset as u64 + ptr.length as u64).min(n) as usize;
        let raw = if b > a { &self.u[a..b] } else { &[][..] };
        let comp = ptr.format & 2 == 2;
        let data = if comp {
            match crate::office::visio::chunks::inflate(raw, self.lim_bytes.min(4294967295.0) as usize) { Some(v) => v, None => return Err(E::Fatal("ほどいた大きさが上限を超えました")) }
        } else { raw.to_vec() };
        self.total += data.len() as u64;
        if self.total as f64 > self.lim_bytes { return Err(E::Fatal("ほどいた大きさが上限を超えました")); }
        let shift = if comp { 4 } else { 0 };
        let mut s = Stream { ptr, idx, data, shift, chunks: None, blob: None, children: Vec::new(), order: Vec::new() };
        let hi = ptr.format >> 4;
        if self.version < 6 {
            if hi == 4 || hi == 5 || hi == 0 {
                s.blob = Some(shift.min(s.data.len()));
                if hi == 5 && ptr.typ != 0x16 && depth < 32 && !self.visited.contains(&ptr.offset) {
                    self.visited.insert(ptr.offset);
                    s.children = self.children5(&s, depth)?;
                    if ptr.typ == 0x1d { s.order = order5(&s); }
                }
                if hi == 5 && shape_t(ptr.typ).is_some() { shape_stream5(&mut s, self.lim_chunks); }
            } else if hi == 0xd || hi == 0xc || hi == 8 {
                s.chunks = Some(chunks5(&s.data, 0, self.lim_chunks));
            }
        } else if hi == 4 || hi == 5 || hi == 0 {
            s.blob = Some(shift.min(s.data.len()));
            if hi == 5 && ptr.typ != 0x16 && depth < 32 && !self.visited.contains(&ptr.offset) {
                self.visited.insert(ptr.offset);
                s.children = self.children(&s, depth)?;
                if ptr.typ == 0x1d { s.order = Self::order_of(&s); }
            }
            if hi == 5 && matches!(ptr.typ, 0x47 | 0x48 | 0x4e) { shape_stream6(&mut s, self.lim_chunks); }
        } else if hi == 0xd || hi == 0xc || hi == 8 {
            s.chunks = Some(crate::office::visio::chunks::chunks(&s.data, self.version as u32, self.lim_chunks).into_iter()
                .map(|v| Chunk { typ: v[0] as u32, id: v[1] as u32, level: v[3], trailer: v[4] as u32, a: v[5] as usize, b: v[6] as usize }).collect());
        }
        Ok(s)
    }
    /// 版 5 以前の子の指し。個数 (i16) の位置は流れの種類で決まり、その後ろに 16 バイトの指しが並ぶ (順番の表は無い)
    fn children5(&mut self, s: &Stream, depth: u32) -> Result<Vec<Stream>, E> {
        let at: i64 = match s.ptr.typ { 0x14 => 0x82, 0x15 => 0x42, 0x18 => 0x2e, 0x1a => 0x12, 0x1d | 0x4e => 0x1e, 0x1e => 0x36, t if t > 0x45 => 0x1e, _ => 0x0a };
        let mut r = R::new(&s.data, s.shift as i64 + at);
        let mut ptrs = Vec::new();
        if let Ok(n) = r.u16() {
            for i in 0..(n as i16).max(0) as usize {
                let p = (|| -> Result<Ptr, E> { let typ = r.u16()? as u32 & 0xff; let format = r.u16()? & 0xff; r.skip(4)?; let offset = r.u32()?; let length = r.u32()?; Ok(Ptr { typ, offset, length, format }) })();
                let Ok(p) = p else { break };
                if p.typ != 0 { ptrs.push((i, p)); }
            }
        }
        let mut out = Vec::new();
        // 色・フォント・名前は先に開く (版 6 と同じ)
        let first = |t: u32| t == 0x16 || t == 0x18 || t == 0x32;
        for &(i, p) in ptrs.iter().filter(|x| first(x.1.typ)).chain(ptrs.iter().filter(|x| !first(x.1.typ))) { out.push(self.open(p, i, depth + 1)?); }
        Ok(out)
    }
    /// 指しの一覧の「順の並び」(番号の列)。版 6 以降の図形集のマスターの並び順に使う
    fn order_of(s: &Stream) -> Vec<u32> {
        let mut rr = R::new(&s.data, s.shift as i64);
        let mut order = Vec::new();
        let _ = (|| -> Result<(), E> {
            let off = rr.u32()?;
            rr.pos = off as i64 + s.shift as i64 - 4;
            let list_size = rr.u32()?;
            let n = rr.i32()?;
            rr.skip(4)?;
            rr.skip((n.max(0) as i64).saturating_mul(18).min(rr.left()))?;
            if list_size > 1 { let mut i = 0u32; while i < list_size && rr.left() >= 4 { order.push(rr.u32()?); i += 1; } }
            Ok(())
        })();
        order
    }
    fn children(&mut self, s: &Stream, depth: u32) -> Result<Vec<Stream>, E> {   // 子のポインタを開く。途中で短くなっても、そこまでに開けたものを返す
        let mut out = Vec::new();
        match self.children_in(s, depth, &mut out) { Ok(()) | Err(E::Short) => Ok(out), Err(e) => Err(e) }
    }
    fn children_in(&mut self, s: &Stream, depth: u32, out: &mut Vec<Stream>) -> Result<(), E> {   // 目次を持つ流れの子のポインタを読み、先に出す型 (0xd8・0x32・0xc9・0x34) → 順の表の順 → 残りの順で開いて out に足す
        let mut rr = R::new(&s.data, s.shift as i64);
        let off = rr.u32()?;
        rr.pos = off as i64 + s.shift as i64 - 4;
        let list_size = rr.u32()?;
        let n = rr.i32()?;
        rr.skip(4)?;
        let mut ptrs: Vec<(i64, Ptr)> = Vec::new();
        let mut i = 0i64;
        while i < n as i64 && rr.left() >= 18 { let p = read_ptr(&mut rr)?; if p.typ != 0 { ptrs.push((i, p)); } i += 1; }
        let mut order: Vec<u32> = Vec::new();
        if list_size > 1 { let mut i = 0u32; while i < list_size && rr.left() >= 4 { order.push(rr.u32()?); i += 1; } }
        let first = |t: u32| t == 0xd8 || t == 0x32 || t == 0xc9 || t == 0x34;
        let mut done: std::collections::HashSet<i64> = Default::default();
        for &(i, p) in &ptrs { if first(p.typ) { done.insert(i); let st = self.open(p, i as usize, depth + 1)?; out.push(st); } }
        for &j in &order {
            // 【変更 0.14101】ptrs は番号の昇順なので二分で探す (図形が数万あるページで、順の表の 1 件ごとに全部を見ていた)
            if let Ok(at) = ptrs.binary_search_by_key(&(j as i64), |x| x.0)
                && let (_, p) = ptrs[at]
                && !done.contains(&(j as i64)) { done.insert(j as i64); let st = self.open(p, j as usize, depth + 1)?; out.push(st); }
        }
        for &(i, p) in &ptrs { if !done.contains(&i) { done.insert(i); let st = self.open(p, i as usize, depth + 1)?; out.push(st); } }
        Ok(())
    }
}

/// 版 5 以前の記録の並び (頭は 12 バイト)。まとめの記録は、末尾の表で中の記録に分けて 1 つ深い段にする
fn chunks5(data: &[u8], start: usize, max: usize) -> Vec<Chunk> {
    let mut out = Vec::new();
    let mut pos = start.min(data.len());
    let g16 = |p: usize| u16::from_le_bytes([data[p], data[p + 1]]);
    while out.len() < max {
        while pos < data.len() && data[pos] == 0 { pos += 1; }
        if data.len() - pos < 12 { break; }
        let (typ, id, level) = (g16(pos) as u32, g16(pos + 2) as u32, data[pos + 4] as f64);
        let len = u32::from_le_bytes(data[pos + 8..pos + 12].try_into().unwrap()) as usize;
        let a = pos + 12;
        let b = a.saturating_add(len).min(data.len());
        out.push(Chunk { typ, id, level, trailer: 0, a, b });
        split_list(data, typ, a, b, level, max, &mut out);
        if b == data.len() { break; }
        pos = b;
    }
    out
}

/// まとめの記録 (種類 0x2C・0x32・0x64〜0x76) の中身 a..b を、末尾の表で中の記録に分けて 1 つ深い段で足す
fn split_list(data: &[u8], typ: u32, a: usize, b: usize, level: f64, max: usize, out: &mut Vec<Chunk>) {
    if !(typ == 0x2c || typ == 0x32 || (0x64..=0x76).contains(&typ)) || b - a < 4 { return; }
    let g16 = |p: usize| u16::from_le_bytes([data[p], data[p + 1]]);
    let n = g16(b - 4) as usize;
    let end = g16(b - 2) as usize;
    if 4 * (n + 1) > b - a { return; }
    let table = b - 4 * (n + 1);
    let mut subs: Vec<(usize, u32)> = (0..n).map(|i| (g16(table + i * 4 + 2) as usize, g16(table + i * 4) as u32)).collect();
    subs.sort_by_key(|x| x.0);
    let starts: Vec<usize> = subs.iter().map(|x| x.0.div_ceil(4) * 4).collect();
    for (i, &(_, t)) in subs.iter().enumerate() {
        if out.len() >= max { break; }
        let s = a.saturating_add(starts[i]).min(table);
        let e = a.saturating_add(starts.get(i + 1).copied().unwrap_or(end)).min(table).max(s);
        out.push(Chunk { typ: t, id: i as u32, level: level + 1.0, trailer: 0, a: s, b: e });
    }
}

/// 版 5 以前の図形集の並び順。指しの一覧 (位置 0x1E の個数と 16 バイトずつ) の直後に u16 の番号が、マスターの数だけ並ぶ
fn order5(s: &Stream) -> Vec<u32> {
    let mut r = R::new(&s.data, s.shift as i64 + 0x1e);
    let mut out = Vec::new();
    let _ = (|| -> Result<(), E> {
        let n = r.u16()? as i16;
        r.skip(n.max(0) as i64 * 16)?;
        for _ in 0..s.children.iter().filter(|c| c.ptr.typ == 0x1e).count() { out.push(r.u16()? as u32); }
        Ok(())
    })();
    out
}

/// 版 5 以前の、指しの流れに置かれた図形 (ひとかたまりが図形の記録、下の指しが 0x68 や画像) を、記録の並びに組み直す
fn shape_stream5(s: &mut Stream, max: usize) {
    let Some(head) = s.blob() else { return };
    let mut data = head.to_vec();
    let mut chunks = vec![Chunk { typ: s.ptr.typ, id: s.idx as u32, level: 1.0, trailer: 0, a: 0, b: data.len() }];
    for c in &s.children {
        if chunks.len() >= max { break; }
        let Some(b) = c.blob() else { continue };
        let a = data.len();
        data.extend_from_slice(b);
        let e = data.len();
        chunks.push(Chunk { typ: c.ptr.typ, id: c.idx as u32, level: 2.0, trailer: 0, a, b: e });
        split_list(&data, c.ptr.typ, a, e, 2.0, max, &mut chunks);
    }
    s.data = data;
    s.shift = 0;
    s.blob = None;
    s.chunks = Some(chunks);
}

/// 版 6 以降の、指しの流れに置かれた図形 (流れが図形の記録、下の指しが記録 1 件ずつや一覧) を、記録の並びに組み直す
fn shape_stream6(s: &mut Stream, max: usize) {
    fn add(c: &Stream, level: f64, max: usize, data: &mut Vec<u8>, out: &mut Vec<Chunk>) {   // 流れ c とその下の流れを、記録の並びに足す
        if out.len() >= max { return; }
        let a = data.len();
        // 指しの一覧 (下に流れを持つ) は中身を持たない記録にする
        if c.children.is_empty() && let Some(b) = c.blob() { data.extend_from_slice(b); }
        out.push(Chunk { typ: c.ptr.typ, id: c.idx as u32, level, trailer: 0, a, b: data.len() });
        for k in &c.children { add(k, level + 1.0, max, data, out); }
    }
    let Some(head) = s.blob() else { return };
    let mut data = head.to_vec();
    let mut chunks = vec![Chunk { typ: s.ptr.typ, id: s.idx as u32, level: 1.0, trailer: 0, a: 0, b: data.len() }];
    for c in &s.children { add(c, 2.0, max, &mut data, &mut chunks); }
    s.data = data;
    s.shift = 0;
    s.blob = None;
    s.chunks = Some(chunks);
}

/// マスターのアイコン (型 0x23) を SVG の絵にする。16 色と透明の面を持ち、詰めてある。読めなければ None
fn icon_svg(b: &[u8]) -> Option<String> {
    const PAL: [&str; 16] = ["000", "800000", "008000", "808000", "000080", "800080", "008080", "c0c0c0", "808080", "f00", "0f0", "ff0", "00f", "f0f", "0ff", "fff"];
    let mut r = R::new(b, 2);
    let (w, h) = (r.u16().ok()? as usize, r.u16().ok()? as usize);
    r.skip(2).ok()?;
    let n = r.u32().ok()? as usize;
    r.skip(2).ok()?;
    if !matches!(w, 32 | 64) || !matches!(h, 32 | 64) { return None; }
    let (mask_row, color_row) = (w.div_ceil(32) * 4, (w * 4).div_ceil(32) * 4);
    let size = (mask_row + color_row) * h;
    let src = r.bytes(n.min(r.left().max(0) as usize) as i64).ok()?;
    let mut d = Vec::with_capacity(size);
    let mut i = 0;
    while i < src.len() && d.len() < size {
        let t = src[i]; i += 1;
        if t & 0x80 != 0 { let v = *src.get(i)?; i += 1; d.resize(d.len() + (t & 0x7f) as usize, v); }
        else { d.extend_from_slice(src.get(i..i + t as usize)?); i += t as usize; }
    }
    if d.len() < size { return None; }
    let mut o = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\" shape-rendering=\"crispEdges\">");
    let mut any = false;
    for y in 0..h {
        let row = h - 1 - y;   // 下の行が先
        let pix = |x: usize| -> Option<u8> {
            if d[row * mask_row + x / 8] >> (7 - x % 8) & 1 != 0 { return None; }
            let v = d[mask_row * h + row * color_row + x / 2];
            Some(if x.is_multiple_of(2) { v >> 4 } else { v & 15 })
        };
        let mut x = 0;
        while x < w {
            let c = pix(x);
            let mut e = x + 1;
            while e < w && pix(e) == c { e += 1; }
            if let Some(c) = c { any = true; o.push_str(&format!("<path fill=\"#{}\" d=\"M{x} {y}h{}v1h-{}z\"/>", PAL[c as usize], e - x, e - x)); }
            x = e;
        }
    }
    o.push_str("</svg>");
    any.then_some(o)
}

// ---- チャンクの木 ----
struct Node { c: usize, kids: Vec<usize> }   // チャンクの木の節 (チャンクの番号と子)
struct Forest<'a> { cs: &'a [Chunk], data: &'a [u8], nodes: Vec<Node> }   // チャンクを深さで木にしたもの
impl<'a> Forest<'a> {
    fn new(cs: &'a [Chunk], data: &'a [u8]) -> (Self, Vec<usize>) {   // チャンクの並びをレベルで木 (森) にし、根の番号も返す
        let mut f = Forest { cs, data, nodes: Vec::new() };
        let mut roots = Vec::new();
        let mut stack: Vec<usize> = Vec::new();
        for i in 0..cs.len() {
            let n = f.nodes.len();
            f.nodes.push(Node { c: i, kids: Vec::new() });
            while let Some(&t) = stack.last() { if f.cs[f.nodes[t].c].level >= cs[i].level { stack.pop(); } else { break; } }
            match stack.last() { Some(&t) => f.nodes[t].kids.push(n), None => roots.push(n) }
            stack.push(n);
        }
        (f, roots)
    }
    fn c(&self, n: usize) -> &Chunk { &self.cs[self.nodes[n].c] }   // 節 n のチャンク
    fn d(&self, n: usize) -> &'a [u8] { let c = &self.cs[self.nodes[n].c]; &self.data[c.a..c.b] }   // 節 n のチャンクの中身のバイト列
}

// ---- 文書の物 ----
struct Run { text: S, cp: S, pp: S }   // 文字の並び 1 つ (文字・文字の書式の番号・段落の書式の番号)
#[derive(Clone)]
struct FieldRaw { str: Option<S>, ct: u8, v: f64, fmt: f64, fmt_name: Option<S>, pic: Option<S>, area: u8 }   // 文字の中の欄 1 つ (文字か、数と表示形式)
struct Shape {   // 図形 1 つ (種類・元のマスター・スタイル・セル・文字・子・貼った物)
    id: f64, typ: &'static str, master: Option<u32>, master_shape: Option<u32>, line: Option<u32>, fill: Option<u32>, text_style: Option<u32>,
    cells: Cells, sections: OMap<Sec>, text: Option<Vec<Run>>, children: Vec<usize>, foreign: Option<(usize, usize, &'static str)>,
    geom_own: bool, raw: Option<Vec<FieldRaw>>, fields: Option<Vec<S>>,
}
struct Style { id: u32, ls: Option<u32>, fs: Option<u32>, ts: Option<u32>, cells: Cells, sections: OMap<Sec> }   // スタイル 1 つ (元になる線・塗り・文字のスタイルと、セル)
struct Master { id: usize, name: S, shapes: Vec<usize>, by_id: Vec<(f64, usize)>, hidden: bool, icon: Option<(usize, usize)> }   // マスター 1 つ (名前・図形・ID → 図形・アイコンの絵の置き場)
struct Page { id: usize, name: S, background: bool, back: Option<u32>, cells: Cells, sections: OMap<Sec>, shapes: Vec<usize>, unit: u8 }   // ページ 1 枚 (名前・背景か・背景のページ・セル・図形・図面の単位)
struct Ctx { version: u8, colors: Vec<S>, fonts: OMap<(S, bool)>, count: usize, lim_shapes: usize, lim_points: usize, shapes: Vec<Shape>, foreign: Vec<u8>, charsets: HashMap<S, u8> }   // 文書を組み立てる作業の状態 (版・色と書体の表・上限・図形・貼った物の中身)

impl Ctx {
    fn colour(&self, i: usize) -> S { self.colors.get(i).cloned().unwrap_or_else(|| u("#000000")) }   // 色の表の i 番
}
fn shape_t(t: u32) -> Option<&'static str> { match t { 0x47 => Some("Group"), 0x48 => Some("Shape"), 0x4e => Some("Foreign"), 0x4d => Some("Guide"), _ => None } }   // 形のチャンクの型を名前 (Group・Shape・Foreign・Guide) にする
fn row_t(t: u32) -> Option<&'static str> {   // 行のチャンクの型を行の名前 (MoveTo・LineTo など) にする
    Some(match t { 0x8a => "MoveTo", 0x8b => "LineTo", 0x8c => "ArcTo", 0x8d => "InfiniteLine", 0x8f => "Ellipse", 0x90 => "EllipticalArcTo",
        0xa5 => "SplineStart", 0xa6 => "SplineKnot", 0xc1 => "PolylineTo", 0xc3 => "NURBSTo", _ => return None })
}
fn key(i: usize) -> S { u(&i.to_string()) }   // 番号を文字の鍵にする
fn fkey(v: f64) -> S { u(&js_num_str(v)) }   // f64 を JS の数の文字にして鍵にする

fn colour_pair(r: &mut R, ctx: &Ctx) -> Result<(S, f64, S, f64), E> {   // 2 つの色 (番号と RGBA) を読む。RGBA がすべて 0 なら色の表の番号から引く
    let i1 = r.u8()?; let c1 = r.rgba()?; let i2 = r.u8()?; let c2 = r.rgba()?;
    let zero = c1.iter().chain(c2.iter()).all(|&v| v == 0);
    let a = if zero { ctx.colors.get(i1 as usize).cloned().unwrap_or_else(|| u("#000000")) } else { rgb(c1) };
    let b = if zero { ctx.colors.get(i2 as usize).cloned().unwrap_or_else(|| u("#FFFFFF")) } else { rgb(c2) };
    Ok((a, if zero { 0.0 } else { c1[3] as f64 / 255.0 }, b, if zero { 0.0 } else { c2[3] as f64 / 255.0 }))
}
fn page_unit(d: &[u8]) -> u8 {   // ページのチャンクの、図面の縮尺の値の前の 1 バイト (図面の単位の種類。読めなければ 0)
    let mut r = R::new(d, 0);
    (|| -> Result<u8, E> { for _ in 0..5 { r.num()?; } r.u8() })().unwrap_or(0)
}
/// 線・塗り・文字の枠など。読めなかったら false
fn prop_chunk(typ: u32, d: &[u8], cells: &mut Cells, ctx: &Ctx) -> bool {
    match typ { 0x9b | 0x9d | 0x9c | 0x85 | 0x86 | 0x87 | 0x92 | 0xa4 | 0x98 | 0xa7 => {} _ => return false }
    let mut r = R::new(d, 0);
    let _ = prop_in(typ, &mut r, cells, ctx);
    true
}
fn prop_in(typ: u32, r: &mut R, cells: &mut Cells, ctx: &Ctx) -> Result<(), E> {   // チャンクの型 typ ごとに、位置・線・塗り・文字の枠などの固定の並びを読んでセルに入れる (読み終わる前に切れたら例外)
    let setn = |cells: &mut Cells, n: &str, v: f64| cells.set(u(n), fmt(v));
    match typ {
        0x9b => {
            for n in ["PinX", "PinY", "Width", "Height", "LocPinX", "LocPinY", "Angle"] { let v = r.num()?; setn(cells, n, v); }
            let v = r.u8()?; setn(cells, "FlipX", if v != 0 { 1.0 } else { 0.0 });
            let v = r.u8()?; setn(cells, "FlipY", if v != 0 { 1.0 } else { 0.0 });
        }
        0x9d => { for n in ["BeginX", "BeginY", "EndX", "EndY"] { let v = r.num()?; setn(cells, n, v); } }
        0x9c => { for n in ["TxtPinX", "TxtPinY", "TxtWidth", "TxtHeight", "TxtLocPinX", "TxtLocPinY", "TxtAngle"] { let v = r.num()?; setn(cells, n, v); } }
        0x85 if ctx.version < 6 => {
            let v = r.num()?; setn(cells, "LineWeight", v);
            let col = r.u8()? as usize;
            cells.set(u("LineColor"), ctx.colour(col));
            let v = r.u8()?; setn(cells, "LinePattern", v as f64);
            let v = r.num()?; setn(cells, "Rounding", v);
            r.skip(1)?;
            for n in ["BeginArrow", "EndArrow", "LineCap"] { let v = r.u8()?; setn(cells, n, v as f64); }
        }
        0x86 if ctx.version < 6 => {
            let fg = r.u8()? as usize; let bg = r.u8()? as usize;
            cells.set(u("FillForegnd"), ctx.colour(fg)); cells.set(u("FillBkgnd"), ctx.colour(bg));
            let v = r.u8()?; setn(cells, "FillPattern", v as f64);
            // 影: 前景の番号、背景の番号、模様
            let sc = r.u8()? as usize; r.skip(1)?;
            let sp = r.u8()?;
            cells.set(u("ShdwForegnd"), ctx.colour(sc)); setn(cells, "ShdwPattern", sp as f64);
        }
        0x85 => {
            let v = r.num()?; setn(cells, "LineWeight", v);
            r.skip(1)?;
            let col = r.rgba()?;
            cells.set(u("LineColor"), rgb(col)); setn(cells, "LineColorTrans", col[3] as f64 / 255.0);
            let v = r.u8()?; setn(cells, "LinePattern", v as f64);
            let v = r.num()?; setn(cells, "Rounding", v);
            // 矢じりの大きさ (0〜6): +24 が終点、+28 が始点
            let v = r.u8()?; if v <= 6 { setn(cells, "EndArrowSize", v as f64); }
            for n in ["BeginArrow", "EndArrow", "LineCap"] { let v = r.u8()?; setn(cells, n, v as f64); }
            let v = r.u8()?; if v <= 6 { setn(cells, "BeginArrowSize", v as f64); }
        }
        0x86 => {
            let (fg, fgt, bg, bgt) = colour_pair(r, ctx)?;
            cells.set(u("FillForegnd"), fg); setn(cells, "FillForegndTrans", fgt); cells.set(u("FillBkgnd"), bg); setn(cells, "FillBkgndTrans", bgt);
            let v = r.u8()?; setn(cells, "FillPattern", v as f64);
            // 影: 色 (番号と RGBA)、背景の色 (使わない)、模様、版 11 は種類とずれ
            let si = r.u8()? as usize; let sc = r.rgba()?;
            r.skip(5)?;
            let sp = r.u8()?;
            let zero = sc.iter().all(|&v| v == 0);
            cells.set(u("ShdwForegnd"), if zero { ctx.colour(si) } else { rgb(sc) });
            setn(cells, "ShdwForegndTrans", if zero { 0.0 } else { sc[3] as f64 / 255.0 });
            setn(cells, "ShdwPattern", sp as f64);
            if ctx.version >= 11 {
                let t = r.u8()?; setn(cells, "ShapeShdwType", t as f64);
                let v = r.num()?; setn(cells, "ShapeShdwOffsetX", v);
                let v = r.num()?; setn(cells, "ShapeShdwOffsetY", v);
            }
        }
        0x87 => {
            for n in ["LeftMargin", "RightMargin", "TopMargin", "BottomMargin"] { let v = r.num()?; setn(cells, n, v); }
            let v = r.u8()?; setn(cells, "VerticalAlign", v as f64);
            let bi = r.u8()?;
            let col = if ctx.version < 6 { [0; 4] } else { r.rgba()? };
            if bi == 0 || bi == 0xff { setn(cells, "TextBkgnd", 0.0); }
            // 色は記録の RGBA。全部 0 のときだけ番号で色の表を引く (番号の先が RGBA と違う色の図がある)
            else { let c = if col != [0; 4] { rgb(col) } else { ctx.colors.get(bi as usize - 1).filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| rgb(col)) }; cells.set(u("TextBkgnd"), c); }
            // 版 6 以降: 既定のタブの間隔と文字の向き
            if ctx.version >= 6 {
                r.skip(1)?;
                let v = r.f64()?; if v > 0.0 { setn(cells, "DefaultTabStop", v); }
                r.skip(12)?;
                let v = r.u8()?; setn(cells, "TextDirection", v as f64);
            }
        }
        0x92 => {
            let v = r.num()?; setn(cells, "PageWidth", js_max0(v));
            let v = r.num()?; setn(cells, "PageHeight", js_max0(v));
            let v = r.num()?; setn(cells, "ShdwOffsetX", v);
            let v = r.num()?; setn(cells, "ShdwOffsetY", v);
            let v = r.num()?; setn(cells, "PageScale", v);
            r.skip(1)?;
            let ds = r.f64()?;
            setn(cells, "DrawingScale", if ds == 0.0 || ds.is_nan() { 1.0 } else { ds });
        }
        0xa4 => { let v = r.u8()?; setn(cells, "HideText", if v & 0x20 != 0 { 1.0 } else { 0.0 }); }
        0x98 => {
            for n in ["ImgOffsetX", "ImgOffsetY", "ImgWidth", "ImgHeight"] { let v = r.num()?; setn(cells, n, v); }
            let mut t = r.u16()?;
            let map_mode = r.u16()?;
            if map_mode == 8 && t != 2 { t = 4; }   // 2 は埋め込んだ OLE の物 (中身は 0x1F の記録)
            r.skip(9)?;
            let format = r.u32()?;
            setn(cells, "_ForeignType", t as f64); setn(cells, "_ForeignFormat", format as f64);
        }
        0xa7 => {
            r.skip(if ctx.version < 6 { 9 } else { 13 })?;
            let n = r.u8()? as i64;
            let b = r.bytes(r.left().min(if ctx.version >= 11 { n * 2 } else { n }))?;
            cells.set(u("LayerMember"), decode_text(b, ctx.version >= 11, false));
        }
        _ => {}
    }
    Ok(())
}
/// Math.max(0, v)
fn js_max0(v: f64) -> f64 { if v.is_nan() { v } else if v > 0.0 { v } else { 0.0 } }

/// 文字の書式の行の、版に共通するセルを入れる
fn char_look(rw: &mut Row, case: u8, pos: u8, width: u16) {   // 大文字化 (1 すべて・2 語頭)、上付き (1)・下付き (2)、字幅 (1 万分率) のセル
    let case = if case & 1 != 0 { 1 } else if case & 2 != 0 { 2 } else { 0 };
    let pos = if pos & 1 != 0 { 1 } else if pos & 2 != 0 { 2 } else { 0 };
    rw.cells.set(u("Case"), u(&case.to_string()));
    rw.cells.set(u("Pos"), u(&pos.to_string()));
    if width > 0 { rw.cells.set(u("FontScale"), fmt(width as f64 / 10000.0)); }
}
fn char_row5(d: &[u8], s: &mut Sec, key: &str, ctx: &Ctx) -> f64 {   // 版 5 以前の文字の書式の行 (色は表の番号)。返りは字数
    let mut r = R::new(d, 0);
    let res = (|| -> Result<f64, E> {
        let count = r.u16()?; let font = r.u16()?;
        let col = r.u8()? as usize;
        let m1 = r.u8()?;
        let case = r.u8()?;
        let pos = r.u8()?;
        let width = r.u16()?;
        r.skip(2)?;
        let size = r.f64()?;
        let rw = row(s, key, "");
        rw.cells.set(u("Font"), u(&font.to_string()));
        rw.cells.set(u("Color"), ctx.colour(col));
        rw.cells.set(u("Style"), u(&(m1 & 15).to_string()));
        rw.cells.set(u("Size"), fmt(size));
        char_look(rw, case, pos, width);
        Ok(count as f64)
    })();
    res.unwrap_or(0.0)
}
fn char_row(d: &[u8], s: &mut Sec, key: &str) -> f64 {   // 文字の書式の行 (書体・色・スタイル・大きさ) を読んで節に足し、文字数を返す (読めなければ 0)
    let mut r = R::new(d, 0);
    let res = (|| -> Result<f64, E> {
        let count = r.u32()?; let font = r.u16()?;
        r.skip(1)?;
        let col = r.rgba()?;
        let m1 = r.u8()?;
        let case = r.u8()?;
        let pos = r.u8()?;
        let width = r.u16()?;
        r.skip(2)?;
        let size = r.f64()?;
        let rw = row(s, key, "");
        rw.cells.set(u("Font"), u(&font.to_string()));
        rw.cells.set(u("Color"), rgb(col));
        rw.cells.set(u("Style"), u(&(m1 & 15).to_string()));
        rw.cells.set(u("Size"), fmt(size));
        char_look(rw, case, pos, width);
        if let Ok(m2) = r.u8() {
            for (name, bit) in [("DblUnderline", 1u8), ("Strikethru", 4), ("DoubleStrikethrough", 0x20)] { rw.cells.set(u(name), u(if m2 & bit != 0 { "1" } else { "0" })); }
        }
        Ok(count as f64)
    })();
    res.unwrap_or(0.0)
}
fn bullet_str(d: &[u8], mut at: usize, wide: bool) -> S {   // 段落の後ろの塊 [長さ u32 (自分を含む)][種類][番号]… から、箇条書きの記号の文字を引く (無ければ空)
    while let Some(h) = d.get(at..).filter(|x| x.len() >= 6) {
        let len = u32::from_le_bytes([h[0], h[1], h[2], h[3]]) as usize;
        if len < 6 || len > h.len() { break; }
        // 中身: 1 バイト (飛ばす)、字数、文字
        if h[4] == 2 && h[5] == 8 && len >= 8 {
            let n = h[7] as usize * if wide { 2 } else { 1 };
            return h.get(8..8 + n).filter(|_| 8 + n <= len).map_or_default(|b| decode_text(b, wide, false));
        }
        at += len;
    }
    Vec::new()
}
fn tab_row(d: &[u8], sections: &mut OMap<Sec>) -> bool {   // タブの記録 [字数 u32][個数 u8] の後に [1 バイト][位置 f64][揃え][埋め字] が個数分。読めたら true
    let Some(&n) = d.get(4) else { return false };
    if d.len() < 5 + 11 * n as usize { return false; }
    let rw = row(sec(sections, "Tabs", ""), "0", "");
    for (i, t) in d[5..].as_chunks::<11>().0.iter().take(n as usize).enumerate() {
        let mut r = R::new(t, 1);
        let (Ok(pos), Ok(align)) = (r.f64(), r.u8()) else { return false };
        rw.cells.set(u(&format!("Position{i}")), fmt(pos));
        rw.cells.set(u(&format!("Alignment{i}")), u(&align.to_string()));
    }
    true
}
fn para_row(d: &[u8], s: &mut Sec, key: &str, version: u8) -> f64 {   // 段落の書式の行 (字下げ・行間・前後の間隔・揃え) を読んで節に足し、数を返す (読めなければ 0)
    let mut r = R::new(d, 0);
    let Ok(count) = (if version < 6 { r.u16().map(u32::from) } else { r.u32() }) else { return 0.0 };
    let rw = row(s, key, "");
    for n in ["IndFirst", "IndLeft", "IndRight", "SpLine", "SpBefore", "SpAfter"] { match r.num() { Ok(v) => rw.cells.set(u(n), fmt(v)), Err(_) => return 0.0 } }
    match r.u8() { Ok(v) => rw.cells.set(u("HorzAlign"), u(&v.to_string())), Err(_) => return 0.0 }
    // 版 6 以降の箇条書き: +59 が番号。記号の文字は後ろの塊 (種類 2・番号 8) にある
    if version >= 6 && let Some(&b) = d.get(59) {
        rw.cells.set(u("Bullet"), u(&b.to_string()));
        rw.cells.set(u("BulletStr"), bullet_str(d, if version >= 11 { 123 } else { 73 }, version >= 11));
    }
    count as f64
}
fn join_nums(head: &str, v: &[f64]) -> S {   // head(数, 数, …) の形の式の文字を作る
    let mut o = u(head);
    o.push('(' as u16);
    for (i, x) in v.iter().enumerate() { if i > 0 { o.extend(u(", ")); } o.extend(fmt(*x)); }
    o.push(')' as u16);
    o
}
fn geom_row(c: &Chunk, d: &[u8], s: &mut Sec, data: &HashMap<u32, S>, ctx: &Ctx) {   // 図形の幾何の行 (0x89 は塗り・線・表示の印、ほかは点・円弧などの行) を読んで節に足す
    let mut r = R::new(d, 0);
    let k = c.id.to_string();
    if c.typ == 0x89 {
        if let Ok(f) = r.u8() {
            s.cells.set(u("NoFill"), u(if f & 1 != 0 { "1" } else { "0" }));
            s.cells.set(u("NoLine"), u(if f & 2 != 0 { "1" } else { "0" }));
            s.cells.set(u("NoShow"), u(if f & 4 != 0 { "1" } else { "0" }));
        }
        return;
    }
    let Some(t) = row_t(c.typ) else { return };
    let rw = row(s, &k, t);
    let _ = (|| -> Result<(), E> {
        let put = |rw: &mut Row, n: &str, v: f64| rw.cells.set(u(n), fmt(v));
        match c.typ {
            0x8a | 0x8b => { let x = r.num()?; put(rw, "X", x); let y = r.num()?; put(rw, "Y", y); }
            0x8c => { for n in ["X", "Y", "A"] { let v = r.num()?; put(rw, n, v); } }
            0x8d => { for n in ["X", "Y", "A", "B"] { let v = r.num()?; put(rw, n, v); } }
            0x8f | 0x90 => { for n in ["X", "Y", "A", "B", "C", "D"] { let v = r.num()?; put(rw, n, v); } }
            0xa5 => {
                for n in ["X", "Y"] { let v = r.num()?; put(rw, n, v); }
                for n in ["A", "B", "C"] { let v = r.f64()?; put(rw, n, v); }
                let v = r.u8()?; put(rw, "D", v as f64);
            }
            0xa6 => { for n in ["X", "Y"] { let v = r.num()?; put(rw, n, v); } let v = r.f64()?; put(rw, "A", v); }
            0xc1 => {
                for n in ["X", "Y"] { let v = r.num()?; put(rw, n, v); }
                r.skip(1)?;
                if r.u8()? == 0x8b { r.skip(3)?; let id = r.u32()?; rw.cells.set(u("_Data"), u(&id.to_string())); if let Some(f) = data.get(&id) { rw.cells.set(u("A"), f.clone()); } return Ok(()); }
                match poly_formula(d, ctx) { Some(f) => rw.cells.set(u("A"), f), None => rw.t = u("LineTo") }
            }
            0xc3 => {
                for n in ["X", "Y"] { let v = r.num()?; put(rw, n, v); }
                for n in ["A", "B", "C", "D"] { let v = r.f64()?; put(rw, n, v); }
                r.skip(1)?;
                if r.u8()? == 0x8a { r.skip(3)?; let id = r.u32()?; rw.cells.set(u("_Data"), u(&id.to_string())); if let Some(f) = data.get(&id) { rw.cells.set(u("E"), f.clone()); } return Ok(()); }
                match nurbs_formula(d, ctx) { Some(f) => rw.cells.set(u("E"), f), None => rw.t = u("LineTo") }
            }
            _ => {}
        }
        Ok(())
    })();
}
fn find_block(d: &[u8], start: i64, cell_ix: u8) -> Option<(i64, i64)> {   // start から長さ付きのブロックの列をたどり、番号 cell_ix のブロックの (中身の始め, 終わり) を返す (無ければ None)
    let mut r = R::new(d, start);
    let res = (|| -> Result<Option<(i64, i64)>, E> {
        while r.left() > 4 {
            let at = r.pos;
            let len = r.u32()? as i64;
            if len == 0 || len < 6 { return Ok(None); }
            r.skip(1)?;
            let ix = r.u8()?;
            if ix == cell_ix { return Ok(Some((r.pos, (d.len() as i64).min(at + len)))); }
            if ix > cell_ix { return Ok(None); }
            r.pos = at + len;
        }
        Ok(None)
    })();
    res.unwrap_or(None)
}
fn typed_num(r: &mut R, t: u8) -> Result<f64, E> { if t == 0x20 { r.f64() } else { Ok(r.u16()? as f64) } }   // 型の印 t が 0x20 なら f64、そうでなければ u16 を数として読む
fn poly_formula(d: &[u8], ctx: &Ctx) -> Option<S> {   // 形の行の式 POLYLINE(...) を、点の並びから文字にして返す (読めなければ None)
    let (pos, end) = find_block(d, 0x30 - 19, 2)?;
    let mut r = R::new(d, pos);
    let res = (|| -> Result<S, E> {
        r.skip(1)?; let xt = r.u16()?; r.skip(1)?; let yt = r.u16()?;
        let mut vals = vec![xt as f64, yt as f64];
        let mut flag = r.u8()?;
        while flag != 0x81 && r.pos < end && vals.len() < 2 * ctx.lim_points {
            let x = typed_num(&mut r, flag)?; let t = r.u8()?; let y = typed_num(&mut r, t)?;
            vals.push(x); vals.push(y);
            flag = r.u8()?;
        }
        Ok(join_nums("POLYLINE", &vals))
    })();
    res.ok()
}
fn nurbs_formula(d: &[u8], ctx: &Ctx) -> Option<S> {   // 形の行の式 NURBS(...) を、節・次数・点・重みから文字にして返す (0x8a は点が 4 つ組の並び、ほかは型付きの数)
    let (pos, end) = find_block(d, 0x50 - 19, 6)?;
    let mut r = R::new(d, pos);
    let res = (|| -> Result<S, E> {
        let pt = r.u8()?;
        let (lk, deg, xt, yt);
        let mut reps: f64 = -1.0;
        if pt == 0x8a { lk = r.f64()?; deg = r.u16()? as f64; xt = r.u8()? as f64; yt = r.u8()? as f64; reps = r.u32()? as f64; }
        else { lk = typed_num(&mut r, pt)?; r.skip(1)?; deg = r.u16()? as f64; r.skip(1)?; xt = r.u16()? as f64; r.skip(1)?; yt = r.u16()? as f64; }
        let mut vals = vec![lk, deg, xt, yt];
        let mut flag = if pt == 0x8a { 0 } else { r.u8()? };
        while (if pt == 0x8a { reps > 0.0 } else { flag != 0x81 }) && r.pos < end && vals.len() < 4 * ctx.lim_points {
            if pt == 0x8a { for _ in 0..4 { let v = r.f64()?; vals.push(v); } reps -= 1.0; }
            else {
                let x = typed_num(&mut r, flag)?; let t = r.u8()?; let y = typed_num(&mut r, t)?;
                let kt = r.u8()?; let k = if kt == 0x20 { r.f64()? } else if kt == 0x62 { r.u16()? as f64 } else { 0.0 };
                let wt = r.u8()?; let w = if wt == 0x20 { r.f64()? } else if wt == 0x62 { r.u16()? as f64 } else { 0.0 };
                vals.extend_from_slice(&[x, y, k, w]);
                flag = r.u8()?;
            }
        }
        Ok(join_nums("NURBS", &vals))
    })();
    res.ok()
}
fn shape_data(d: &[u8]) -> Option<S> {   // 形のデータの塊 (0x80 = 折れ線、0x82 = NURBS) を式の文字にして返す (ほかは None)
    let mut r = R::new(d, 0);
    let res = (|| -> Result<Option<S>, E> {
        let t = r.u8()?;
        r.skip(15)?;
        if t == 0x80 {
            let xt = r.u8()? as f64; let yt = r.u8()? as f64;
            let n = (r.u32()? as i64).min(r.left().div_euclid(16));
            let mut v = vec![xt, yt];
            for _ in 0..n.max(0) { v.push(r.f64()?); v.push(r.f64()?); }
            return Ok(Some(join_nums("POLYLINE", &v)));
        }
        if t == 0x82 {
            let lk = r.f64()?; let deg = r.u16()? as f64; let xt = r.u8()? as f64; let yt = r.u8()? as f64;
            let n = (r.u32()? as i64).min(r.left().div_euclid(32));
            let mut v = vec![lk, deg, xt, yt];
            for _ in 0..n.max(0) { for _ in 0..4 { v.push(r.f64()?); } }
            return Ok(Some(join_nums("NURBS", &v)));
        }
        Ok(None)
    })();
    res.unwrap_or(None)
}
struct Head { parent: u32, master_page: u32, master_shape: u32, fill: u32, line: u32, text: u32 }   // 形のチャンクの頭の番号
fn shape_head(d: &[u8]) -> Head {   // 形のチャンクの頭から、親・マスターのページ・形・塗り・線・文字の番号を読む
    let mut o = Head { parent: 0, master_page: NONE, master_shape: NONE, fill: NONE, line: NONE, text: NONE };
    let mut r = R::new(d, 0);
    let _ = (|| -> Result<(), E> {
        r.skip(10)?; o.parent = r.u32()?; r.skip(4)?; o.master_page = r.u32()?; r.skip(4)?; o.master_shape = r.u32()?;
        r.skip(4)?; o.fill = r.u32()?; r.skip(4)?; o.line = r.u32()?; r.skip(4)?; o.text = r.u32()?;
        Ok(())
    })();
    o
}
fn id_or_null(v: u32) -> Option<u32> { if v == NONE { None } else { Some(v) } }   // NONE (無し) を None にする

/// 版 5 以前の形のチャンクの頭 (番号は 16 ビット。0xFFFF は無し)
fn shape_head5(d: &[u8]) -> Head {
    let get = |p: usize| d.get(p..p + 2).map_or(NONE, |b| match u16::from_le_bytes([b[0], b[1]]) { 0xffff => NONE, v => v as u32 });
    let parent = get(2);
    Head { parent: if parent == NONE { 0 } else { parent }, master_page: get(6), master_shape: get(8), line: get(10), fill: get(12), text: get(14) }
}
/// 版 5 以前の差し込みの項目
fn field_raw5(d: &[u8], names: &HashMap<i64, S>) -> FieldRaw {
    let mut o = FieldRaw { str: Some(Vec::new()), ct: 0, v: 0.0, fmt: -1.0, fmt_name: None, pic: None, area: 0 };
    let mut r = R::new(d, 3);
    let _ = (|| -> Result<(), E> {
        o.ct = r.u8()?;
        if o.ct == 232 { let k = r.u16()? as i16 as i64; o.str = names.get(&k).cloned(); return Ok(()); }
        o.str = None;
        o.v = r.f64()?;
        if d.get(16..19) == Some(&[2, 2, 0x62][..]) { r.pos = 19; o.fmt = r.u16()? as f64; }
        Ok(())
    })();
    o
}
/// Windows の文字セットの番号の文字コード
fn charset(c: u8) -> &'static encoding_rs::Encoding {
    use encoding_rs::*;
    match c { 128 => SHIFT_JIS, 129 => EUC_KR, 134 => GBK, 136 => BIG5, 161 => WINDOWS_1253, 162 => WINDOWS_1254, 177 => WINDOWS_1255, 178 => WINDOWS_1256, 186 => WINDOWS_1257, 204 => WINDOWS_1251, 222 => WINDOWS_874, 238 => WINDOWS_1250, _ => WINDOWS_1252 }
}
/// 版 5 以前の文字 (8 ビット、0 で終わる)。0x1E とその後ろの 3 バイトは差し込みの項目 1 つ (U+FFFC にする)
fn text5(b: &[u8], cs: u8) -> S {
    let decode = |part: &[u8]| crate::base::textdec::decode16(charset(cs), part, false).unwrap_or_default();
    let mut out = S::new();
    let (mut from, mut i) = (0usize, 0usize);
    while i < b.len() && b[i] != 0 {
        if b[i] == 0x1e { out.extend(decode(&b[from..i])); out.push(0xfffc); i = (i + 4).min(b.len()); from = i; } else { i += 1; }
    }
    out.extend(decode(&b[from..i]));
    out
}

/// 一覧の子を、添え物の並び (要素の番号の順) に並べる
fn list_order(f: &Forest, n: usize) -> Vec<usize> {
    let c = f.c(n);
    let d = f.d(n);
    let mut order: Vec<u32> = Vec::new();
    let mut r = R::new(d, 0);
    if c.trailer != 0 {
        let _ = (|| -> Result<(), E> {
            let sub = r.u32()? as i64; let len = r.u32()? as i64; r.skip(sub)?;
            let mut i = 0i64;
            let count = len.min(r.left()).div_euclid(4);   // 読むたびに残りが減るので、件数は先に決める
            while i < count { order.push(r.u32()?); i += 1; }
            Ok(())
        })();
    }
    let kids = f.nodes[n].kids.clone();
    if order.is_empty() { return kids; }
    let mut pos: HashMap<u32, f64> = HashMap::new();
    for (i, id) in order.iter().enumerate() { pos.insert(*id, i as f64); }
    let mut ks = kids;
    ks.sort_by(|a, b| {
        let (x, y) = (pos.get(&f.c(*a).id).copied().unwrap_or(f64::INFINITY), pos.get(&f.c(*b).id).copied().unwrap_or(f64::INFINITY));
        let d = x - y;
        if d.is_nan() || d == 0.0 { std::cmp::Ordering::Equal } else if d < 0.0 { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater }
    });
    ks
}
fn field_raw(d: &[u8], names: &HashMap<i64, S>, version: u8) -> FieldRaw {   // 差し込みの項目の塊から、種類・値・書式の番号と名前を読む (種類 232 は名前の表の文字そのもの)
    let mut o = FieldRaw { str: Some(Vec::new()), ct: 0, v: 0.0, fmt: -1.0, fmt_name: None, pic: None, area: 0 };
    let mut r = R::new(d, 0);
    let _ = (|| -> Result<(), E> {
        r.skip(7)?;
        o.ct = r.u8()?;
        if o.ct == 232 { let k = r.i32()? as i64; o.str = names.get(&k).cloned(); return Ok(()); }
        o.str = None;
        if o.ct == 233 && let Some((v, unit)) = area_of(d, version) { o.v = v; o.ct = 233; o.area = unit; o.fmt = 1.0; return Ok(()); }
        o.v = r.f64()?;
        r.skip(2)?;
        let k = r.i32()? as i64;
        o.fmt_name = names.get(&k).cloned();
        (o.fmt, o.pic) = field_format(d, version);
        Ok(())
    })();
    o
}
/// 面積の項目の値 (平方インチ) と単位の番号を、後ろの小さなチャンク (+4 が 4、+5 が 0) の末尾 11 バイトから読む
fn area_of(d: &[u8], version: u8) -> Option<(f64, u8)> {
    let mut at: usize = if version < 11 { 0x24 } else { 0x36 };
    while at + 6 < d.len() {
        let len = u32::from_le_bytes(d[at..at + 4].try_into().unwrap()) as usize;
        if len < 6 { break; }
        let end = at.checked_add(len)?;
        if d[at + 4] == 4 && d[at + 5] == 0 && len >= 17 && end <= d.len() && d[end - 11] == 0x46 {
            return Some((f64::from_le_bytes(d[end - 10..end - 2].try_into().unwrap()), d[end - 2]));
        }
        at = end;
    }
    None
}
/// 面積の単位の番号から (平方インチを割る数, 単位の文字)
fn area_unit(n: u8) -> Option<(f64, &'static str)> {
    Some(match n {
        36 => (6272640.0, " acres"), 37 => (15500031.0, " ha"), 65 => (1.0, " in^2"), 66 => (144.0, " ft^2"), 69 => (0.15500031, " cm^2"),
        72 => (1550003100.0, " km^2"), 68 => (4014489600.0, " mi^2"), 70 => (0.0015500031, " mm^2"), 71 => (1550.0031, " m^2"), 75 => (1296.0, " yd^2"), _ => return None,
    })
}
/// 単位の番号 49・52・67・73 (パイカ・シセロ・フィートとインチ・分数のインチ) の文字。値はインチ
fn compound_unit(ct: u8, v: f64) -> Option<String> {
    if !(v.abs() <= 1e9) { return None; }
    let sign = if v < 0.0 { "-" } else { "" };
    let v = v.abs();
    let num = |x: f64| js_num_str(crate::base::jsnum::js_number(js_to_fixed(x, 4).as_bytes()));
    let split = |one: f64| { let n = (v / one + 1e-7).floor(); (n, (v - n * one).max(0.0)) };
    Some(match ct {
        49 => { let (p, rest) = split(1.0 / 6.0); format!("{sign}{}p{}", num(p), num(rest * 72.0)) }
        52 => { let (c, rest) = split(0.17716535); format!("{sign}{}c{}", num(c), num(rest / 0.014763780)) }
        67 => { let (f, rest) = split(12.0); format!("{sign}{}' {}\"", num(f), num(rest)) }
        73 => {
            let (mut w, rest) = split(1.0);
            let (mut n, mut d) = ((rest * 32.0).round() as u32, 32u32);
            if n == 32 { w += 1.0; n = 0; }
            while n > 0 && n % 2 == 0 { n /= 2; d /= 2; }
            if n == 0 { format!("{sign}{} in", num(w)) } else if w == 0.0 { format!("{sign}{n}/{d} in") } else { format!("{sign}{} {n}/{d} in", num(w)) }
        }
        _ => return None,
    })
}
fn field_format(d: &[u8], version: u8) -> (f64, Option<S>) {   // 差し込みの項目の書式の番号か書式の文字を、後ろの小さなチャンクから探す (番号が無ければ -1)
    let mut r = R::new(d, if version < 11 { 0x24 } else { 0x36 });   // 塊の並びの始まりは版で違う
    let res = (|| -> Result<(f64, Option<S>), E> {
        while r.left() > 6 {
            let at = r.pos; let len = r.u32()? as i64;
            if len < 6 { break; }
            r.skip(1)?;
            if r.u8()? == 2 {
                if r.u8()? == 0x60 {   // 書式の文字そのもの (文字数 + UTF-16)
                    let n = r.u8()? as i64;
                    return Ok((-1.0, Some(decode_text(r.bytes(n * 2)?, true, false))));
                }
                let f = r.u16()?; if r.u8()? == 0x80 && r.u8()? == 0xc2 { return Ok((f as f64, None)); }
            }
            r.pos = at + len;
        }
        Ok((-1.0, None))
    })();
    res.unwrap_or((-1.0, None))
}
fn unit(ct: u8) -> (f64, &'static str) {   // 単位の符号 ct から (掛ける数, 単位の文字) を返す (不明は 1 と空)
    match ct {
        33 => (100.0, "%"), 50 => (72.0, " pt"), 51 => (6.0, " p"), 53 => (67.75, " d"), 54 => (5.644444, " c"), 76 => (1.0 / 72913.386, " nm."), 65 => (1.0, " in"), 66 => (1.0 / 12.0, " ft"), 69 => (2.54, " cm"), 70 => (25.4, " mm"), 71 => (0.0254, " m"),
        72 => (0.0000254, " km"), 75 => (1.0 / 36.0, " yd"), 36 => (1.0 / 6272640.0, " acres"), 37 => (1.0 / 15500031.0, " ha"), 68 => (1.0 / 63360.0, " mi"), 81 => (180.0 / std::f64::consts::PI, "°"), 83 => (1.0, " rad"), 43 => (1.0 / 7.0, " ew."), 44 => (1.0, " ed."),
        45 => (24.0, " eh."), 46 => (1440.0, " em."), 47 => (86400.0, " es."), _ => (1.0, ""),
    }
}
/// 1970-01-01 からの日数 → (年, 月, 日)
fn civil(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
fn p2(n: i64) -> String { format!("{n:02}") }   // 数を 2 桁のゼロ埋めの文字にする
fn field_text(f: &FieldRaw, base: Option<&FieldRaw>, page_unit: u8) -> S {   // 差し込みの項目を画面に出す文字にする。書式が無ければ元の項目 base のものを使い、日付・時刻の名前なら日付・時刻の文字に直す
    // 232 の番号が自分の名前の表に無いとき (マスターから受け継いだ欄) は、元の項目の文字
    if f.ct == 232 { return f.str.clone().or_else(|| base.and_then(|b| b.str.clone())).unwrap_or_default(); }
    if let Some(s) = &f.str { return s.clone(); }
    let v = f.v;
    if !v.is_finite() { return Vec::new(); }
    let base = base.filter(|b| b.str.is_none());
    let pic = f.pic.clone().or_else(|| if f.fmt >= 0.0 { None } else { base.and_then(|b| b.pic.clone()) });
    let mut fmt_no = if f.fmt >= 0.0 { f.fmt } else if pic.is_some() { -1.0 } else if let Some(b) = base.filter(|b| b.fmt >= 0.0) { b.fmt } else { -1.0 };
    let name = f.fmt_name.clone().or_else(|| base.and_then(|b| b.fmt_name.clone()));
    let (mut is_date, mut is_time) = (false, false);
    // 書式の文字 (引用符の中は除く) から、番号の無い項目の見せ方を決める
    let bare = name.as_ref().map_or_default(|nm| {
        let mut n: S = Vec::new();
        let mut i = 0;
        while i < nm.len() {
            if nm[i] == '"' as u16 && let Some(j) = nm[i + 1..].iter().position(|&c| c == '"' as u16) { i += j + 2; continue; }
            n.push(nm[i]); i += 1;
        }
        String::from_utf16_lossy(&n)
    });
    // 番号が無く、書式の文字が esc(n)・{<n>} の形なら n が書式の番号
    let text = name.as_ref().map_or_default(|n| String::from_utf16_lossy(n));
    if fmt_no < 0.0 && pic.is_none()
        && let Some(n) = text.strip_prefix("esc(").and_then(|t| t.strip_suffix(')')).or_else(|| text.strip_prefix("{<").and_then(|t| t.strip_suffix(">}"))).and_then(|t| t.parse::<u16>().ok()) {
        fmt_no = n as f64;
    }
    // 書式の文字 (#,##0.00 u の形)。番号があるときは使わない
    let picture = match &pic { Some(p) => Some(String::from_utf16_lossy(p)), None if fmt_no < 0.0 && bare.contains(['0', '#']) => Some(text.clone()), None => None };
    if fmt_no < 0.0 && picture.is_none() {
        if bare.contains(['y', 'd', 'Y', 'D']) && bare.contains('M') { is_date = true; }
        else if bare.contains(['h', 'H']) { is_time = true; }
    }
    if fmt_no < 0.0 && picture.is_none() && f.ct == 40 { is_date = true; }
    if fmt_no < 0.0 && !is_date && !is_time && picture.is_none() { fmt_no = if bare.is_empty() { 1.0 } else { 0.0 }; }   // 書式が無くても値は出す
    let fno = fmt_no;
    let inr = |a: f64, b: f64| fno >= a && fno <= b;
    is_date = is_date || inr(20.0, 29.0) || fno == 44.0 || fno == 45.0 || inr(50.0, 65.0) || inr(76.0, 79.0) || inr(200.0, 206.0);
    is_time = is_time || inr(30.0, 36.0) || fno == 46.0 || inr(66.0, 75.0) || fno == 80.0 || fno == 81.0 || inr(213.0, 216.0);
    if fno == 20.0 || fno == 21.0 {   // 曜日だけ (短い形・長い形)
        if !(v.abs() <= 1e8) { return Vec::new(); }
        let w = ["日", "月", "火", "水", "木", "金", "土"][(v.floor() as i64 - 25569 + 4).rem_euclid(7) as usize];
        return u(&if fno == 20.0 { w.to_string() } else { format!("{w}曜日") });
    }
    if is_time && !is_date {
        let secs = fno == 30.0 || fno == 214.0 || fno == 216.0;
        let unit = if secs { 86400 } else { 1440 };
        let t = crate::base::jsnum::js_round((((v % 1.0) + 1.0) % 1.0) * unit as f64) as i64 % unit;
        let (h, m, sec) = if secs { (t / 3600, t / 60 % 60, t % 60) } else { (t / 60, t % 60, 0) };
        let half = fno == 30.0 || fno == 35.0 || fno == 36.0 || fno == 213.0 || fno == 214.0;
        let mut out = if half { format!("{} {}:{}", if h < 12 { "午前" } else { "午後" }, (h + 11) % 12 + 1, p2(m)) }
            else if fno == 215.0 || fno == 216.0 { format!("{}:{}", p2(h), p2(m)) }
            else { format!("{}:{}", h, p2(m)) };
        if secs { out.push(':'); out.push_str(&p2(sec)); }
        return u(&out);
    }
    if is_date {
        let ms = crate::base::jsnum::js_round((v - 25569.0) * 86400000.0);
        if !(ms.abs() <= 8.64e15) { return Vec::new(); }
        let ms = ms as i64;
        let days = ms.div_euclid(86400000);
        let in_day = ms.rem_euclid(86400000);
        let (y, m, d) = civil(days);
        let day = format!("{}/{}/{}", y, p2(m), p2(d));
        return u(&if is_time { format!("{} {}:{}", day, p2(in_day / 3600000), p2(in_day % 3600000 / 60000)) } else { day });
    }
    if f.ct == 233 && let Some((div, un)) = area_unit(f.area) {
        let x = js_num_str(crate::base::jsnum::js_number(js_to_fixed(v / div, 4).as_bytes()));
        return u(&format!("{x}{un}"));
    }
    // 63・64 はページの図面の単位
    let ct = if (f.ct == 63 || f.ct == 64) && page_unit != 0 { page_unit } else { f.ct };
    let (k, un) = unit(ct);
    if picture.is_none() && let Some(s) = compound_unit(ct, v) { return u(&s); }
    if ct == 82 {   // 度分秒 (値は radian)
        let t = crate::base::jsnum::js_round(v.abs() * 180.0 / std::f64::consts::PI * 3600.0);
        if !(t <= 8.64e15) { return Vec::new(); }
        let t = t as i64;
        return u(&format!("{}{} deg {} min {} sec", if v < 0.0 && t != 0 { "-" } else { "" }, t / 3600, t / 60 % 60, t % 60));
    }
    // 80 (角度) は度に直す (書式 11 はラジアンのまま。12 だけ度の記号を付ける)
    let (k, un) = if ct == 80 { (180.0 / std::f64::consts::PI, "") } else { (k, un) };
    let x = if (v * k).abs() < 1e-4 { 0.0 } else { v * k };
    if let Some(p) = &picture { return u(&picture_text(p, x, un)); }
    if inr(2.0, 9.0) {
        let fi = fno as i64;
        return u(&format!("{}{}", js_to_fixed(x, ((fi - 2) >> 1) as usize), if fi & 1 != 0 { un } else { "" }));
    }
    if fno == 11.0 || fno == 12.0 {   // ラジアン (小数 4 桁まで)・度 (整数)。角度の値は radian
        let rad = if fno == 11.0 { v } else { v * 180.0 / std::f64::consts::PI };
        return u(&if fno == 11.0 { format!("{} rad", js_num_str(crate::base::jsnum::js_number(js_to_fixed(rad, 4).as_bytes()))) } else { format!("{}°", js_num_str(crate::base::jsnum::js_round(rad))) });
    }
    let s = js_num_str(crate::base::jsnum::js_number(js_to_fixed(x, 4).as_bytes()));
    u(&format!("{}{}", s, if fno == 0.0 { "" } else { un }))
}
/// Visio の書式の文字 (#,##0.00 u の形) で数を文字にする。`<,$>` は通貨 (記号は付けない)、`<,%>` は百分率
fn picture_text(p: &str, x: f64, un: &str) -> String {
    let (mut p, mut kind) = (p, ' ');
    if let Some(rest) = p.strip_prefix('<') && let Some(end) = rest.find('>') {
        if rest[..end].contains('$') { kind = '$'; } else if rest[..end].contains('%') { kind = '%'; }
        p = &rest[end + 1..];
    }
    let x = if kind == '%' { x * 100.0 } else { x };
    let unit = match kind { '%' => "%", '$' => "", _ => un.trim() };
    let cs: Vec<char> = p.chars().take(200).collect();
    let (mut out, mut i, mut done) = (String::new(), 0, false);
    while i < cs.len() {
        let c = cs[i];
        if (c == '0' || c == '#') && !done {
            let start = i;
            while i < cs.len() && matches!(cs[i], '0' | '#' | ',' | '.') { i += 1; }
            let num: String = cs[start..i].iter().collect();
            let (int, dec) = num.split_once('.').unwrap_or((&num, ""));
            let digits = dec.chars().filter(|c| matches!(c, '0' | '#')).count().min(10);
            let mut s = js_to_fixed(x, digits);
            // 小数の # は、末尾の 0 を省く
            let keep = dec.chars().filter(|&c| c == '0').count();
            if let Some(dot) = s.find('.') { while s.len() > dot + 1 + keep && s.ends_with('0') { s.pop(); } if s.ends_with('.') { s.pop(); } }
            if int.contains(',') && !s.contains('e') {
                let neg = s.starts_with('-');
                let body = s.trim_start_matches('-');
                let (head, tail) = body.split_at(body.find('.').unwrap_or(body.len()));
                let mut g = String::new();
                for (k, d) in head.chars().enumerate() { if k > 0 && (head.len() - k) % 3 == 0 { g.push(','); } g.push(d); }
                s = format!("{}{g}{tail}", if neg { "-" } else { "" });
            }
            out.push_str(&s);
            done = true;
            continue;
        }
        match c {
            'u' | 'U' => { while i + 1 < cs.len() && matches!(cs[i + 1], 'u' | 'U') { i += 1; } out.push_str(unit); }
            '\\' => { if i + 1 < cs.len() { i += 1; out.push(cs[i]); } }
            '"' => { i += 1; while i < cs.len() && cs[i] != '"' { out.push(cs[i]); i += 1; } }
            _ => out.push(c),
        }
        i += 1;
    }
    out.trim().to_string()
}
/// 文字を、文字の書式・段落の書式の文字数で区切る
fn split_runs(s: &[u16], cc: &[(S, f64)], pc: &[(S, f64)]) -> Vec<Run> {
    // 符号位置で分ける
    let mut chars: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let w = if (0xD800..0xDC00).contains(&s[i]) && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]) { 2 } else { 1 };
        chars.push((i, i + w)); i += w;
    }
    let nc = chars.len() as f64;
    let mut bounds: Vec<f64> = vec![0.0, nc];
    let marks = |list: &[(S, f64)], b: &mut Vec<f64>| -> Vec<(f64, S)> {
        let mut out = Vec::new(); let mut at = 0.0;
        for (k, n) in list { out.push((at, k.clone())); at += n; if *n > 0.0 { b.push(at.min(nc)); } }
        out
    };
    if nc == 0.0 { bounds.truncate(1); }
    let cm = marks(cc, &mut bounds);
    let pm = marks(pc, &mut bounds);
    // 【変更 0.14101】区切りは後で並べて重なりを消し、番号は二分して引く (行が多い文字で 2 乗にしない)。at は減らない
    let key_at = |m: &[(f64, S)], i: f64| -> S { match m.partition_point(|x| x.0 <= i) { 0 => m.first().map_or_else(|| u("0"), |x| x.1.clone()), n => m[n - 1].1.clone() } };
    let mut bs = bounds;
    bs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    bs.dedup();
    let mut out = Vec::new();
    for w in bs.windows(2) {
        let (a, b) = (w[0], w[1]);
        let ai = a.max(0.0).min(nc) as usize; let bi = b.max(0.0).min(nc) as usize;
        if bi <= ai { continue; }
        let t: S = s[chars[ai].0..chars[bi - 1].1].to_vec();
        if !t.is_empty() { out.push(Run { text: t, cp: key_at(&cm, a), pp: key_at(&pm, a) }); }
    }
    out
}
fn sniff_image(b: &[u8]) -> Option<&'static str> {   // 貼った画像の先頭のバイトから種類 (png・jpeg・gif・bmp・webp・tiff・emf・wmf・svg) を見分ける (8 バイト未満・不明は None)
    if b.len() < 8 { return None; }
    if b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47 { return Some("png"); }
    if b[0] == 0xFF && b[1] == 0xD8 { return Some("jpeg"); }
    if b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 { return Some("gif"); }
    if b[0] == 0x42 && b[1] == 0x4D { return Some("bmp"); }
    if b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 && b.len() > 12 && b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50 { return Some("webp"); }
    if (b[0] == 0x49 && b[1] == 0x49 && b[2] == 0x2A) || (b[0] == 0x4D && b[1] == 0x4D && b[3] == 0x2A) { return Some("tiff"); }
    if b[0] == 1 && b[1] == 0 && b[2] == 0 && b[3] == 0 && b.len() > 44 && b[40] == 0x20 && b[41] == 0x45 && b[42] == 0x4D && b[43] == 0x46 { return Some("emf"); }
    if (b[0] == 0xD7 && b[1] == 0xCD && b[2] == 0xC6 && b[3] == 0x9A) || ((b[0] == 1 || b[0] == 2) && b[1] == 0 && b[2] == 9 && b[3] == 0) { return Some("wmf"); }
    let head = crate::base::textdec::decode16(encoding_rs::UTF_8, &b[..b.len().min(512)], false).unwrap_or_default();
    // /<svg[\s>]/i
    for i in 0..head.len().saturating_sub(4) {
        let w = &head[i..i + 5];
        let lo = |c: u16| if (65..=90).contains(&c) { c + 32 } else { c };
        if w[0] == '<' as u16 && lo(w[1]) == 's' as u16 && lo(w[2]) == 'v' as u16 && lo(w[3]) == 'g' as u16 && (w[4] == '>' as u16 || crate::base::xml::js_ws(w[4])) { return Some("svg"); }
    }
    None
}
/// 貼った画像の中身と種類。DIB には BMP の頭を付ける
fn foreign_of(b: &[u8], cells: &Cells, out: &mut Vec<u8>) -> Option<(usize, usize, &'static str)> {
    let num = |k: &str, d: f64| cells.get(&u(k)).map_or(d, |v| crate::base::xml::js_number(v));
    let (typ, format) = (num("_ForeignType", -1.0), num("_ForeignFormat", 0.0));
    let at = out.len();
    if typ == 1.0 {
        if format == 0.0 || format == 255.0 {
            if b.len() < 40 { return None; }
            let g32 = |p: usize| u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) as u64;
            let hs = g32(0); let bits = u16::from_le_bytes([b[14], b[15]]) as u64; let used = if b.len() >= 36 { g32(32) } else { 0 };
            let comp = g32(16);
            let pal = if bits <= 8 { (if used != 0 { used } else { 1u64 << bits }) * 4 } else if comp == 3 && hs == 40 { 12 } else { 0 };
            let len = 14 + b.len();
            out.extend_from_slice(&[0x42, 0x4d]);
            out.extend_from_slice(&(len as u32).to_le_bytes());
            out.extend_from_slice(&[0, 0, 0, 0]);
            out.extend_from_slice(&((14 + hs + pal) as u32).to_le_bytes());
            out.extend_from_slice(b);
            return Some((at, len, "bmp"));
        }
        let k = sniff_image(b)?;
        out.extend_from_slice(b);
        return Some((at, b.len(), k));
    }
    if typ == 0.0 || typ == 4.0 {
        let emf = b.len() > 0x2b && b[0x28] == 0x20 && b[0x29] == 0x45 && b[0x2a] == 0x4d && b[0x2b] == 0x46;
        out.extend_from_slice(b);
        return Some((at, b.len(), if emf { "emf" } else { "wmf" }));
    }
    None
}
/// 埋め込んだ OLE の物 (表・グラフ・数式) の見た目の絵。b は 0x1F の記録を順につないだ複合ファイルで、流れ "\x02OlePres000" の
/// +36 が大きさ、+40 からが EMF か WMF (形式の番号は当てにならないので中身で見分ける)
fn ole_picture(b: &[u8], out: &mut Vec<u8>) -> Option<(usize, usize, &'static str)> {
    use std::io::Read;
    let mut f = cfb::CompoundFile::open(std::io::Cursor::new(b)).ok()?;
    let mut v = Vec::new();
    f.open_stream("/\u{2}OlePres000").ok()?.take(b.len() as u64).read_to_end(&mut v).ok()?;
    let size = u32::from_le_bytes(v.get(36..40)?.try_into().unwrap()) as usize;
    let pic = v.get(40..40usize.checked_add(size)?)?;
    let kind = if pic.get(40..44) == Some(b" EMF") { "emf" } else if pic.starts_with(&[1, 0, 9, 0]) { "wmf" } else { return None };
    if kind == "wmf" && !wmf_draws(pic) { return None; }
    let at = out.len();
    out.extend_from_slice(pic);
    Some((at, size, kind))
}
fn wmf_draws(b: &[u8]) -> bool {   // WMF に絵を描く命令か、EMF を包んだ注釈 (WMFC) があるか (どちらも無い絵は、枠だけの置き場になるので貼らない)
    let mut p = 18usize;
    while let Some(h) = b.get(p..p + 6) {
        let n = u32::from_le_bytes([h[0], h[1], h[2], h[3]]) as usize;
        if n < 3 || n > (b.len() - p) / 2 { break; }
        match u16::from_le_bytes([h[4], h[5]]) {
            0x213 | 0x324 | 0x325 | 0x538 | 0x41b | 0x418 | 0x61c | 0x817 | 0x81a | 0x830 | 0x41f | 0x521 | 0xa32 | 0x940 | 0xb41 | 0xf43 | 0x61d => return true,
            0x626 if b.get(p + 10..p + 14) == Some(b"WMFC") => return true,
            _ => {}
        }
        p += n * 2;
    }
    false
}

/// 図形 1 つ (図形のチャンクと、その下のチャンク)。数の上限を超えたら None
fn read_shape(f: &Forest, n: usize, id: f64, ctx: &mut Ctx) -> Option<(usize, u32)> {
    ctx.count += 1;
    if ctx.count > ctx.lim_shapes { return None; }
    let h = if ctx.version < 6 { shape_head5(f.d(n)) } else { shape_head(f.d(n)) };
    let mut s = Shape {
        id, typ: shape_t(f.c(n).typ).unwrap_or("Shape"), master: id_or_null(h.master_page), master_shape: id_or_null(h.master_shape),
        line: id_or_null(h.line), fill: id_or_null(h.fill), text_style: id_or_null(h.text),
        cells: OMap::new(), sections: OMap::new(), text: None, children: Vec::new(), foreign: None, geom_own: false, raw: None, fields: None,
    };
    let mut char_counts: Vec<(S, f64)> = Vec::new();
    let mut para_counts: Vec<(S, f64)> = Vec::new();
    let mut gi = 0usize;
    let mut data: HashMap<u32, S> = HashMap::new();
    fn walk_data(f: &Forest, k: usize, data: &mut HashMap<u32, S>) {   // 形のデータのチャンク (0xd1) を木をたどって集め、id ごとの式の文字にする
        // 【変更 0.14101】再帰にしない (深さの番号は 65535 まであり、壊れた入力でスタックがあふれる)
        let mut st = vec![k];
        while let Some(k) = st.pop() {
            if f.c(k).typ == 0xd1 && let Some(d) = shape_data(f.d(k)) { data.insert(f.c(k).id, d); }
            st.extend(f.nodes[k].kids.iter().rev());
        }
    }
    for &k in &f.nodes[n].kids { walk_data(f, k, &mut data); }
    let mut foreign_bytes: Option<&[u8]> = None;
    let mut text_bytes: Option<&[u8]> = None;
    let mut ole_bytes: Vec<u8> = Vec::new();
    let mut shape_names: HashMap<i64, S> = HashMap::new();
    let mut field_nodes: Vec<usize> = Vec::new();
    let mut stack: Vec<usize> = f.nodes[n].kids.iter().rev().copied().collect();
    while let Some(k) = stack.pop() {
        let c = f.c(k);
        let d = f.d(k);
        if prop_chunk(c.typ, d, &mut s.cells, ctx) { continue; }
        match c.typ {
            0x68 | 0x70 | 0x64 | 0x0d => { for &x in f.nodes[k].kids.iter().rev() { stack.push(x); } }   // 0x0d は埋め込んだ物 (0x1F) のまとまり
            0x6c => {
                let ix = gi.to_string(); gi += 1;
                let g = sec(&mut s.sections, "Geometry", &ix);
                // 形の行は一覧の順の表の順に並ぶ (行の番号の順と違うことがある)。違うときだけ、順を _Order のセルで描く側へ渡す
                let mut ids: Vec<u32> = Vec::new();
                for rr in list_order(f, k) { let c = f.c(rr); geom_row(c, f.d(rr), g, &data, ctx); if row_t(c.typ).is_some() { ids.push(c.id); } }
                if !ids.is_sorted() { let t: Vec<String> = ids.iter().map(u32::to_string).collect(); g.cells.set(u("_Order"), u(&t.join(","))); }
                if g.rows.len() == 0 && g.cells.len() == 0 { s.sections.delete(&u(&format!("Geometry:{ix}"))); }
            }
            0x0e => { text_bytes = Some(sub(d, 8.min(d.len()) as i64, d.len() as i64 - c.trailer as i64)); }
            0x69 => {
                let cs = sec(&mut s.sections, "Character", "");
                for (i, &rr) in list_order(f, k).iter().enumerate() { if f.c(rr).typ == 0x94 { let cnt = if ctx.version < 6 { char_row5(f.d(rr), cs, &i.to_string(), ctx) } else { char_row(f.d(rr), cs, &i.to_string()) }; char_counts.push((key(i), cnt)); } }
            }
            0x6b => { for &rr in &f.nodes[k].kids { if matches!(f.c(rr).typ, 0x88 | 0x96 | 0x97 | 0xb5) && tab_row(f.d(rr), &mut s.sections) { break; } } }
            0x6a => {
                let ps = sec(&mut s.sections, "Paragraph", "");
                for (i, &rr) in list_order(f, k).iter().enumerate() { if f.c(rr).typ == 0x95 { let cnt = para_row(f.d(rr), ps, &i.to_string(), ctx.version); para_counts.push((key(i), cnt)); } }
            }
            0x1f => { ole_bytes.extend_from_slice(d); }
            0x0c => { foreign_bytes = Some(sub(d, 0, d.len() as i64 - c.trailer as i64)); }
            0x2c => {
                for &rr in &f.nodes[k].kids {
                    let rc = f.c(rr);
                    if rc.typ == 0x2d { let rd = f.d(rr); shape_names.insert(rc.id as i64, decode_text(sub(rd, 0, rd.len() as i64 - rc.trailer as i64), ctx.version >= 11, false)); }
                }
            }
            0x66 => { for x in list_order(f, k) { if f.c(x).typ == 0xa1 { field_nodes.push(x); } } }
            _ => {}
        }
    }
    if s.sections.vals.iter().any(|x| x.n == u("Geometry")) { s.geom_own = true; }
    if let Some(tb) = text_bytes {
        let first_font = s.sections.get(&u("Character:")).and_then(|x| x.rows.get(&u("0"))).and_then(|x| x.cells.get(&u("Font")));
        let sjis = ctx.version < 11 && first_font.is_some_and(|ff| !ff.is_empty() && ctx.fonts.get(&fkey(crate::base::xml::js_number(ff))).is_some_and(|x| x.1));
        let mut st = if ctx.version < 6 {
            let font = first_font.filter(|ff| !ff.is_empty()).and_then(|ff| ctx.charsets.get(&fkey(crate::base::xml::js_number(ff))));
            text5(tb, font.copied().unwrap_or(0))
        } else { decode_text(tb, ctx.version >= 11, sjis) };
        // 版 6 の差し込みの位置の印は U+001E (版 11 の U+FFFC と同じに扱う)
        if ctx.version == 6 { for c in st.iter_mut() { if *c == 0x1e { *c = 0xfffc; } } }
        s.text = Some(split_runs(&st, &char_counts, &para_counts));
    }
    if !field_nodes.is_empty() { s.raw = Some(field_nodes.iter().map(|&x| if ctx.version < 6 { field_raw5(f.d(x), &shape_names) } else { field_raw(f.d(x), &shape_names, ctx.version) }).collect()); }
    if let Some(fb) = foreign_bytes { s.foreign = foreign_of(fb, &s.cells, &mut ctx.foreign); }
    if !ole_bytes.is_empty() && s.cells.get(&u("_ForeignType")).is_some_and(|v| crate::base::xml::js_number(v) == 2.0) { s.foreign = ole_picture(&ole_bytes, &mut ctx.foreign); }
    s.cells.delete(&u("_ForeignType")); s.cells.delete(&u("_ForeignFormat"));
    ctx.shapes.push(s);
    Some((ctx.shapes.len() - 1, h.parent))
}
/// 図形の一覧の順 (図形の番号 → 何番目)
fn shape_order(nodes: &[(usize, usize)], forests: &[Forest], version: u8) -> HashMap<u32, f64> {
    let mut out: HashMap<u32, f64> = HashMap::new();
    let Some(&(fi, list)) = nodes.iter().find(|&&(fi, n)| forests[fi].c(n).typ == 0x65) else { return out };
    let f = &forests[fi];
    let mut id_of: OMap<u32> = OMap::new();
    let mut id_keys: Vec<u32> = Vec::new();
    for &k in &f.nodes[list].kids {
        let d = f.d(k);
        if f.c(k).typ == 0x83 && d.len() >= if version < 6 { 2 } else { 4 } {
            let cid = f.c(k).id;
            let kk = fkey(cid as f64);
            if id_of.get(&kk).is_none() { id_keys.push(cid); }
            id_of.set(kk, if version < 6 { u16::from_le_bytes([d[0], d[1]]) as u32 } else { u32::from_le_bytes(d[0..4].try_into().unwrap()) });
        }
    }
    let mut order: Vec<u32> = Vec::new();
    let c = f.c(list);
    let mut r = R::new(f.d(list), 0);
    if c.trailer != 0 {
        let _ = (|| -> Result<(), E> {
            let sub = r.u32()? as i64; let len = r.u32()? as i64; r.skip(sub)?;
            let mut i = 0i64;
            let count = len.min(r.left()).div_euclid(4);   // 件数は先に決める (残りで毎回数えると途中で止まる)
            while i < count { order.push(r.u32()?); i += 1; }
            Ok(())
        })();
    }
    if order.is_empty() { order = id_keys; }
    for (i, cid) in order.iter().enumerate() {
        if let Some(&sid) = id_of.get(&fkey(*cid as f64)) { out.entry(sid).or_insert(i as f64); }
    }
    out
}
fn sort_by(list: &mut Vec<usize>, ord: &HashMap<u32, f64>, shapes: &[Shape]) {   // 図形の並び list を描く順の表 ord の順に並べ替える (表に無いものは後ろに元の順で)
    if ord.is_empty() { return; }
    let size = ord.len() as f64;
    let mut keyed: Vec<(f64, usize)> = list.iter().enumerate().map(|(i, &s)| {
        let id = shapes[s].id;
        let k = if id >= 0.0 && id.fract() == 0.0 && id <= u32::MAX as f64 { ord.get(&(id as u32)).copied() } else { None };
        (k.unwrap_or(size + i as f64), s)
    }).collect();
    keyed.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    *list = keyed.into_iter().map(|x| x.1).collect();
}
fn is_ancestor(a: usize, b: usize, shapes: &[Shape], lim: usize) -> bool {   // 形 a の子孫に b がいるか (たどる数を lim までにして調べる)
    let mut st: Vec<usize> = shapes[a].children.clone();
    let mut n = 0usize;
    while !st.is_empty() && { let ok = n <= lim; n += 1; ok } {
        let x = st.pop().unwrap();
        if x == b { return true; }
        for &c in &shapes[x].children { st.push(c); }
    }
    false
}
/// 図形のチャンクの並び → 図形の木。nodes は (森, 節, id)
fn shapes_of(nodes: &[(usize, usize, f64)], forests: &[Forest], ctx: &mut Ctx, list_nodes: &[(usize, usize)], kids_of: &dyn Fn(usize, usize) -> Vec<(usize, usize)>) -> (Vec<usize>, Vec<usize>) {
    let mut all: Vec<usize> = Vec::new();
    let mut by_id: Vec<(f64, usize)> = Vec::new();
    let mut by_map: HashMap<u64, usize> = HashMap::new();
    let mut parents: Vec<(usize, u32)> = Vec::new();
    for &(fi, n, id) in nodes {
        if shape_t(forests[fi].c(n).typ).is_none() { continue; }
        let Some((s, p)) = read_shape(&forests[fi], n, id, ctx) else { break };
        all.push(s);
        by_map.entry(id.to_bits()).or_insert_with(|| { by_id.push((id, s)); s });
        parents.push((s, p));
    }
    let mut top: Vec<usize> = Vec::new();
    for &(s, p) in &parents {
        let ps = if p != 0 && p != NONE { by_map.get(&(p as f64).to_bits()).copied() } else { None };
        match ps { Some(ps) if ps != s && !is_ancestor(s, ps, &ctx.shapes, ctx.lim_shapes) => ctx.shapes[ps].children.push(s), _ => top.push(s) }
    }
    let ord = shape_order(list_nodes, forests, ctx.version);
    sort_by(&mut top, &ord, &ctx.shapes);
    for &(fi, n, id) in nodes {
        if shape_t(forests[fi].c(n).typ).is_none() { continue; }
        if let Some(&sh) = by_map.get(&id.to_bits())
            && ctx.shapes[sh].children.len() > 1 {
                let o = shape_order(&kids_of(fi, n), forests, ctx.version);
                let mut ch = std::mem::take(&mut ctx.shapes[sh].children);
                sort_by(&mut ch, &o, &ctx.shapes);
                ctx.shapes[sh].children = ch;
            }
    }
    let _ = by_id;
    (top, all)
}
fn names_of(list: Option<&Stream>, version: u8) -> HashMap<usize, S> {   // 名前の一覧の流れの子 (型 0x33) から、番号 → 名前の文字の表を作る (版 11 以上は UTF-16、それ以前は 1 バイトの文字)
    let mut m = HashMap::new();
    let Some(list) = list else { return m };
    for s in &list.children {
        if s.ptr.typ != 0x33 { continue; }
        let Some(bl) = s.blob() else { continue };
        let b = sub(bl, 4, bl.len() as i64);
        if version >= 11 {
            let mut e = 0; while e + 1 < b.len() && (b[e] != 0 || b[e + 1] != 0) { e += 2; }
            m.insert(s.idx, decode_text(&b[..e.min(b.len())], true, false));
        } else {
            let mut e = 0; while e < b.len() && b[e] != 0 { e += 1; }
            m.insert(s.idx, decode_text(&b[..e], false, false));
        }
    }
    m
}
fn name_index(list: &Stream, names: &HashMap<usize, S>) -> HashMap<u32, S> {   // 名前の索引のチャンクから、要素の番号 → 名前の文字の表を作る
    let mut out = HashMap::new();
    let Some(ix) = list.children.iter().find(|s| s.ptr.typ == 0xc9 && s.blob.is_some()) else { return out };
    let mut r = R::new(ix.blob().unwrap(), 0);
    let _ = (|| -> Result<(), E> {
        let n = (r.u32()? as i64).min(r.left().div_euclid(13));
        for _ in 0..n.max(0) {
            let nid = r.u32()?; r.u32()?; let el = r.u32()?; r.skip(1)?;
            if let Some(nm) = names.get(&(nid as usize)) && !nm.is_empty() { out.insert(el, nm.clone()); }
        }
        Ok(())
    })();
    out
}

/// 版 5 以前のページ名。名前の一覧 (まとめの記録) の番号と、ページの一覧の 0xC9 の (名前の番号, ページの番号) を合わせる
fn page_names5(list: Option<&Stream>, pages: &Stream) -> HashMap<u32, S> {
    let mut out = HashMap::new();
    let (Some(b), Some(ix)) = (list.and_then(|s| s.blob()), pages.children.iter().find(|s| s.ptr.typ == 0xc9).and_then(|s| s.blob())) else { return out };
    if b.len() < 4 { return out; }
    let g16 = |d: &[u8], p: usize| u16::from_le_bytes([d[p], d[p + 1]]) as usize;
    let n = g16(b, b.len() - 4);
    if 4 * (n + 1) > b.len() { return out; }
    let table = b.len() - 4 * (n + 1);
    let mut at: Vec<usize> = (0..n).map(|i| g16(b, table + i * 4 + 2)).collect();
    at.sort_unstable();
    if ix.len() < 2 { return out; }
    for k in 0..g16(ix, 0).min((ix.len() - 2) / 4) {
        let (name, page) = (g16(ix, 2 + k * 4), g16(ix, 4 + k * 4));
        let Some(&p) = at.get(name) else { continue };
        let s = (p.div_ceil(4) * 4 + 2).min(table);
        let e = s + b[s..table].iter().take(1000).take_while(|&&c| c != 0).count();
        if e > s { out.insert(page as u32, decode_text(&b[s..e], false, false)); }
    }
    out
}

// ---- JSON ----
fn js(o: &mut String, s: &[u16]) { json_str(o, s); }   // 文字を JSON で足す
fn jnum(o: &mut String, v: f64) { crate::base::xml::json_num(o, v); }   // 数を JSON に書く
fn jopt(o: &mut String, v: Option<u32>) { match v { Some(x) => jnum(o, x as f64), None => o.push_str("null") } }   // 数か null を JSON に書く
fn jcells(o: &mut String, c: &Cells) {   // セルの表を JSON の配列にする
    o.push('[');
    for (i, (k, v)) in c.keys.iter().zip(&c.vals).enumerate() { if i > 0 { o.push(','); } o.push('['); js(o, k); o.push(','); js(o, v); o.push(']'); }
    o.push(']');
}
fn jsecs(o: &mut String, s: &OMap<Sec>) {   // 節の表を JSON の配列にする
    o.push('[');
    for (i, (k, x)) in s.keys.iter().zip(&s.vals).enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); js(o, k); o.push(','); js(o, &x.n); o.push(','); js(o, &x.ix); o.push(','); jcells(o, &x.cells); o.push_str(",[");
        for (j, (rk, r)) in x.rows.keys.iter().zip(&x.rows.vals).enumerate() { if j > 0 { o.push(','); } o.push('['); js(o, rk); o.push(','); js(o, &r.t); o.push(','); jcells(o, &r.cells); o.push(']'); }
        o.push_str("]]");
    }
    o.push(']');
}
fn jlist(o: &mut String, v: &[usize]) { o.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { o.push(','); } jnum(o, *x as f64); } o.push(']'); }   // 番号の並びを JSON の配列にする

struct Out { json: String }   // JSON の文字を溜める所
static mut FOREIGN: Vec<u8> = Vec::new();

/// VisioDocument ストリームを読む。lims = [ストリームの数, ほどいた大きさ, チャンクの数, 式の点の数, 図形の数, マスターの数, ページの数]。
/// 結果は JSON (RESULT)。{"err": "range" か "error", "msg"} か {v, colors, fonts, styles, shapes, masters, pages, notes, cut}。貼った画像は vsd_doc_bytes
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_doc(p: *const u8, n: usize, lims: *const f64) { unsafe {
    let b: &[u8] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let l = std::slice::from_raw_parts(lims, 7);
    let out = match read(b, l) {
        Ok(o) => o.json,
        Err(e) => {
            let (k, m) = match e { E::Fatal(m) => ("range", m), E::Error(m) => ("error", m), E::Short => ("range", "チャンクの終わりを超えて読もうとしました") };
            let mut s = String::from("{\"err\":\""); s.push_str(k); s.push_str("\",\"msg\":"); js(&mut s, &u(m)); s.push('}'); s
        }
    };
    crate::set_result(out.into_bytes());
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_doc_bytes() { unsafe { crate::set_result(std::mem::take(&mut *(&raw mut FOREIGN))); }}   // 貼った画像のバイト列を結果の置き場に出す (中身を渡して空にする)

fn read(u8s: &[u8], l: &[f64]) -> Result<Out, E> {   // VisioDocument ストリーム全体を読む入口。ストリームの木を開き、色の表・書体・スタイル・マスター・ページ・図形を集めて Out にする (短すぎれば致命的な例外)
    if u8s.len() < 0x36 { return Err(E::Fatal("VisioDocument が短すぎます")); }
    let version = u8s[0x1a];
    let mut r = R::new(u8s, 0x24);
    // 版 5 以前は指しの欄の順が違う
    let tp = if version < 6 { r.skip(8)?; let offset = r.u32()?; let length = r.u32()?; let mut h = R::new(u8s, 0x26); Ptr { typ: 0x14, offset, length, format: h.u16()? } } else { read_ptr(&mut r)? };
    let mut tree = Tree { u: u8s, version, count: 0, total: 0, visited: Default::default(), lim_streams: l[0] as usize, lim_bytes: l[1], lim_chunks: l[2] as usize };
    let root = tree.open(Ptr { typ: 0x14, offset: tp.offset, length: tp.length, format: (tp.format & 0xf) | 0x50 }, 0, 0)?;
    let defaults = ["#000000", "#FFFFFF", "#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#FF00FF", "#00FFFF",
        "#800000", "#008000", "#000080", "#808000", "#800080", "#008080", "#C0C0C0", "#E6E6E6",
        "#CDCDCD", "#B3B3B3", "#9A9A9A", "#808080", "#666666", "#4D4D4D", "#333333", "#1A1A1A"];
    let mut ctx = Ctx { version, colors: defaults.iter().map(|s| u(s)).collect(), fonts: OMap::new(), count: 0, lim_shapes: l[4] as usize, lim_points: l[3] as usize, shapes: Vec::new(), foreign: Vec::new(), charsets: HashMap::new() };
    let mut notes: Vec<S> = Vec::new();
    let top = &root.children;
    let find = |t: u32| top.iter().find(|s| s.ptr.typ == t);
    // 色
    if let Some(bl) = find(0x16).and_then(|s| s.blob()) {
        let mut r = R::new(bl, 0);
        let _ = (|| -> Result<(), E> {
            r.skip(2)?; let n = r.u8()? as usize; r.skip(1)?;
            for i in 0..n { let c = rgb(r.rgba()?); if i < ctx.colors.len() { ctx.colors[i] = c; } else { ctx.colors.push(c); } }
            Ok(())
        })();
    }
    // 書体
    for s in top {
        if s.ptr.typ == 0xd8 {
            for f in &s.children {
                if f.ptr.typ != 0xd7 { continue; }
                let Some(bl) = f.blob() else { continue };
                let b = sub(bl, 4, 68);
                let mut e = 0; while e + 1 < b.len() && (b[e] != 0 || b[e + 1] != 0) { e += 2; }
                ctx.fonts.set(fkey(f.idx as f64), (decode_text(&b[..e.min(b.len())], true, false), false));
            }
        }
        if s.ptr.typ == 0x18 && version < 6 {
            for ss in std::iter::once(s).chain(s.children.iter()) {
                let put = |id: u32, d: &[u8], ctx: &mut Ctx| {
                    if d.len() < 5 { return; }
                    let mut e = 4; while e < d.len() && d[e] != 0 { e += 1; }
                    let nm = crate::base::textdec::decode16(charset(d[2]), &d[4..e], false).unwrap_or_default();
                    ctx.fonts.set(fkey(id as f64), (nm, d[2] == 128));
                    ctx.charsets.insert(fkey(id as f64), d[2]);
                };
                if ss.ptr.typ == 0x19 && let Some(d) = ss.blob() { put(ss.idx as u32, d, &mut ctx); }
                for c in ss.chunks.iter().flatten() { if c.typ == 0x19 { put(c.id, &ss.data[c.a..c.b], &mut ctx); } }
            }
        } else if s.ptr.typ == 0x18 {
            let mut fcs: Vec<(&Stream, &Chunk)> = Vec::new();
            for ss in std::iter::once(s).chain(s.children.iter()) { for c in ss.chunks.iter().flatten() { if c.typ == 0x19 { fcs.push((ss, c)); } } }
            for (ss, c) in fcs {
                let d = &ss.data[c.a..c.b];
                let mut r = R::new(d, 0);
                let _ = (|| -> Result<(), E> {
                    r.skip(2)?; let cp = r.u32()? & 0xff;
                    let mut e = r.pos; while e < d.len() as i64 - c.trailer as i64 && d[e as usize] != 0 { e += 1; }
                    let nm = decode_text(sub(d, r.pos, e), false, cp == 0x80);
                    ctx.fonts.set(fkey(c.id as f64), (nm, cp == 0x80));
                    Ok(())
                })();
            }
        }
    }
    // スタイル
    let mut styles: Vec<Style> = Vec::new();
    let mut style_at: HashMap<u32, usize> = HashMap::new();
    if let Some(ss) = find(0x1a)
        && let Some(cs) = &ss.chunks {
            let (f, roots) = Forest::new(cs, &ss.data);
            for &rt in &roots {
                for &n in &f.nodes[rt].kids {
                    if f.c(n).typ != 0x4a { continue; }
                    let mut r = R::new(f.d(n), 0);
                    let (mut ls, mut fs, mut ts) = (NONE, NONE, NONE);
                    if version < 6 { let h = shape_head5(f.d(n)); (ls, fs, ts) = (h.line, h.fill, h.text); }
                    else { let _ = (|| -> Result<(), E> { r.skip(0x22)?; ls = r.u32()?; r.skip(4)?; fs = r.u32()?; r.skip(4)?; ts = r.u32()?; Ok(()) })(); }
                    let mut st = Style { id: f.c(n).id, ls: id_or_null(ls), fs: id_or_null(fs), ts: id_or_null(ts), cells: OMap::new(), sections: OMap::new() };
                    let mut stack: Vec<usize> = f.nodes[n].kids.iter().rev().copied().collect();
                    while let Some(k) = stack.pop() {
                        let c = f.c(k);
                        if prop_chunk(c.typ, f.d(k), &mut st.cells, &ctx) { continue; }
                        if c.typ == 0x68 { for &x in f.nodes[k].kids.iter().rev() { stack.push(x); } }
                        else if c.typ == 0x69 { let cs = sec(&mut st.sections, "Character", ""); for (i, &rr) in list_order(&f, k).iter().enumerate() { if f.c(rr).typ == 0x94 { if version < 6 { char_row5(f.d(rr), cs, &i.to_string(), &ctx); } else { char_row(f.d(rr), cs, &i.to_string()); } } } }
                        else if c.typ == 0x6b { for &rr in &f.nodes[k].kids { if matches!(f.c(rr).typ, 0x88 | 0x96 | 0x97 | 0xb5) && tab_row(f.d(rr), &mut st.sections) { break; } } }
                        else if c.typ == 0x6a { let ps = sec(&mut st.sections, "Paragraph", ""); for (i, &rr) in list_order(&f, k).iter().enumerate() { if f.c(rr).typ == 0x95 { para_row(f.d(rr), ps, &i.to_string(), version); } } }
                    }
                    match style_at.get(&st.id) { Some(&i) => styles[i] = st, None => { style_at.insert(st.id, styles.len()); styles.push(st); } }
                }
            }
        }
    let names = if version < 6 { HashMap::new() } else { names_of(find(0x32), version) };
    // マスター
    let mut masters: Vec<Master> = Vec::new();
    let mut master_at: HashMap<usize, usize> = HashMap::new();
    if let Some(stencils) = find(0x1d) {
        let mnames = if version < 6 { page_names5(find(0x32), stencils) } else { name_index(stencils, &names) };
        let mut list: Vec<&Stream> = stencils.children.iter().filter(|s| s.ptr.typ == 0x1e).collect();
        // 並び順。版 5 以前は番号の列のとおりに並べ直す。版 6 以降は開いた順がすでに順の並びで、並びに無いもの (名前の無い写し) は一覧に出さない
        let at: HashMap<usize, usize> = stencils.order.iter().enumerate().map(|(i, &n)| (n as usize, i)).collect();
        let listed = list.iter().any(|s| at.contains_key(&s.idx));
        if version < 6 { list.sort_by_key(|s| at.get(&s.idx).copied().unwrap_or(usize::MAX)); }
        let mut k = 0usize;
        for sp in list {
            k += 1;
            if k as f64 > l[5] { notes.push(u(&format!("マスターが多いため、{} 個までを読みました。", js_num_str(l[5])))); break; }
            let mut forests: Vec<Forest> = Vec::new();
            let mut nodes: Vec<(usize, usize, f64)> = Vec::new();
            for ss in &sp.children {
                if shape_t(ss.ptr.typ).is_none() { continue; }
                let Some(cs) = &ss.chunks else { continue };
                let (f, roots) = Forest::new(cs, &ss.data);
                let fi = forests.len();
                for &rt in &roots { if shape_t(f.c(rt).typ).is_some() { nodes.push((fi, rt, ss.idx as f64)); } }
                forests.push(f);
            }
            let list: Vec<(usize, usize)> = nodes.iter().map(|x| (x.0, x.1)).collect();
            let kids_of = |fi: usize, n: usize| forests[fi].nodes[n].kids.iter().map(|&k| (fi, k)).collect::<Vec<_>>();
            let (shapes, all) = shapes_of(&nodes, &forests, &mut ctx, &list, &kids_of);
            let mut by_id: Vec<(f64, usize)> = Vec::new();
            let mut seen: std::collections::HashSet<u64> = Default::default();   // 【変更 0.14101】同じ番号は初めの 1 つ (並びを毎回見ない)
            for s in all { let id = ctx.shapes[s].id; if seen.insert(id.to_bits()) { by_id.push((id, s)); } }
            let icon = sp.children.iter().find(|c| c.ptr.typ == 0x23).and_then(|c| c.blob()).and_then(icon_svg).map(|svg| { let at = ctx.foreign.len(); ctx.foreign.extend_from_slice(svg.as_bytes()); (at, svg.len()) });
            let vm = Master { icon, id: sp.idx, name: mnames.get(&(sp.idx as u32)).cloned().unwrap_or_default(), shapes, by_id, hidden: version >= 6 && listed && !at.contains_key(&sp.idx) };
            match master_at.get(&vm.id) { Some(&i) => masters[i] = vm, None => { master_at.insert(vm.id, masters.len()); masters.push(vm); } }
        }
    }
    // ページ
    let Some(pages_s) = find(0x27) else { return Err(E::Error("ページの一覧がありません。")) };
    let pnames = if version < 6 { page_names5(find(0x32), pages_s) } else { name_index(pages_s, &names) };
    let mut pages: Vec<Page> = Vec::new();
    let mut pn = 0usize;
    for ps in &pages_s.children {
        if ps.ptr.typ != 0x15 { continue; }
        let Some(cs) = &ps.chunks else { continue };
        pn += 1;
        if pn as f64 > l[6] { notes.push(u(&format!("ページが多いため、{} 枚までを表示しています。", js_num_str(l[6])))); break; }
        let (f, roots) = Forest::new(cs, &ps.data);
        let root = roots.iter().copied().find(|&r| f.c(r).typ == 0x15);
        let mut page = Page { id: ps.idx, name: pnames.get(&(ps.idx as u32)).cloned().unwrap_or_else(|| u(&format!("ページ {pn}"))), background: ps.ptr.format & 1 == 0, back: None, cells: OMap::new(), sections: OMap::new(), shapes: Vec::new(), unit: 0 };
        if let Some(root) = root {
            let mut r = R::new(f.d(root), 0);
            if version < 6 { if let Ok(bp) = r.u16() { page.back = (bp != 0xffff).then_some(bp as u32); } }
            else if r.skip(8).is_ok() && let Ok(bp) = r.u32() { page.back = id_or_null(bp); }
            if page.back == Some(ps.idx as u32) && ps.idx as u64 == page.back.unwrap() as u64 { page.back = None; }
            let kids = f.nodes[root].kids.clone();
            let sheet = kids.iter().copied().find(|&k| f.c(k).typ == 0x46);
            if let Some(sheet) = sheet {
                let mut stack: Vec<usize> = f.nodes[sheet].kids.iter().rev().copied().collect();
                while let Some(k) = stack.pop() {
                    let c = f.c(k);
                    if c.typ == 0x92 { page.unit = page_unit(f.d(k)); }
                    if prop_chunk(c.typ, f.d(k), &mut page.cells, &ctx) { continue; }
                    if c.typ == 0x68 { for &x in f.nodes[k].kids.iter().rev() { stack.push(x); } }
                    else if c.typ == 0x6f {
                        let ls = sec(&mut page.sections, "Layer", "");
                        for &rr in &f.nodes[k].kids {
                            if f.c(rr).typ != 0xa8 { continue; }
                            // 表示の印は版 5 以前は +6、版 6 以降は +14
                            let mut rd = R::new(f.d(rr), 0);
                            let _ = (|| -> Result<(), E> { rd.skip(if version < 6 { 6 } else { 14 })?; let vis = rd.u8()?; row(ls, &f.c(rr).id.to_string(), "").cells.set(u("Visible"), u(if vis != 0 { "1" } else { "0" })); Ok(()) })();
                        }
                    }
                }
            }
            let forests = vec![f];
            let nodes: Vec<(usize, usize, f64)> = kids.iter().map(|&k| (0, k, forests[0].c(k).id as f64)).collect();
            let mut list: Vec<(usize, usize)> = kids.iter().map(|&k| (0, k)).collect();
            if let Some(sheet) = sheet { list.extend(forests[0].nodes[sheet].kids.iter().map(|&k| (0, k))); }
            let kids_of = |fi: usize, n: usize| forests[fi].nodes[n].kids.iter().map(|&k| (fi, k)).collect::<Vec<_>>();
            page.shapes = shapes_of(&nodes, &forests, &mut ctx, &list, &kids_of).0;
        }
        pages.push(page);
    }
    // 差し込みの値を文字に
    fn fill(sh: usize, mo: Option<u32>, depth: u32, ctx: &mut Ctx, masters: &[Master], master_at: &HashMap<usize, usize>, unit: u8) {
        if depth > 64 { return; }
        if let Some(raw) = ctx.shapes[sh].raw.clone() {
            let master = if mo.is_some() && ctx.shapes[sh].master.is_none() { mo } else { ctx.shapes[sh].master };
            let base = master.and_then(|m| master_at.get(&(m as usize)).map(|&i| &masters[i])).and_then(|m| match ctx.shapes[sh].master_shape {
                Some(ms) => m.by_id.iter().find(|x| x.0 == ms as f64).map(|x| x.1),
                None => if m.shapes.len() == 1 { Some(m.shapes[0]) } else { None },
            });
            let br = base.and_then(|b| ctx.shapes[b].raw.clone());
            let fields = raw.iter().enumerate().map(|(i, f)| field_text(f, br.as_ref().and_then(|x| x.get(i)), unit)).collect();
            ctx.shapes[sh].fields = Some(fields);
        }
        let next = ctx.shapes[sh].master.or(mo);
        for c in ctx.shapes[sh].children.clone() { fill(c, next, depth + 1, ctx, masters, master_at, unit); }
    }
    for m in &masters { for &sh in &m.shapes { fill(sh, None, 0, &mut ctx, &masters, &master_at, 0); } }
    for p in &pages { for &sh in &p.shapes { fill(sh, None, 0, &mut ctx, &masters, &master_at, p.unit); } }
    let ids: Vec<usize> = pages.iter().map(|p| p.id).collect();
    for p in pages.iter_mut() { if let Some(b) = p.back && !ids.iter().any(|&q| q as u64 == b as u64) { p.back = None; } }
    let cut = ctx.count > ctx.lim_shapes;
    // JSON
    let mut o = String::from("{\"v\":");
    jnum(&mut o, version as f64);
    o.push_str(",\"colors\":[");
    for (i, c) in ctx.colors.iter().enumerate() { if i > 0 { o.push(','); } js(&mut o, c); }
    o.push_str("],\"fonts\":[");
    for (i, (k, v)) in ctx.fonts.keys.iter().zip(&ctx.fonts.vals).enumerate() { if i > 0 { o.push(','); } o.push('['); o.push_str(&String::from_utf16_lossy(k)); o.push(','); js(&mut o, &v.0); o.push(']'); }
    o.push_str("],\"styles\":[");
    for (i, s) in styles.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); jnum(&mut o, s.id as f64); o.push(','); jopt(&mut o, s.ls); o.push(','); jopt(&mut o, s.fs); o.push(','); jopt(&mut o, s.ts); o.push(',');
        jcells(&mut o, &s.cells); o.push(','); jsecs(&mut o, &s.sections); o.push(']');
    }
    o.push_str("],\"shapes\":[");
    for (i, s) in ctx.shapes.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); jnum(&mut o, s.id); o.push_str(",\""); o.push_str(s.typ); o.push_str("\",");
        jopt(&mut o, s.master); o.push(','); jopt(&mut o, s.master_shape); o.push(','); jopt(&mut o, s.line); o.push(','); jopt(&mut o, s.fill); o.push(','); jopt(&mut o, s.text_style); o.push(',');
        jcells(&mut o, &s.cells); o.push(','); jsecs(&mut o, &s.sections); o.push(',');
        match &s.text { Some(rs) => { o.push('['); for (j, r) in rs.iter().enumerate() { if j > 0 { o.push(','); } o.push('['); js(&mut o, &r.text); o.push(','); js(&mut o, &r.cp); o.push(','); js(&mut o, &r.pp); o.push(']'); } o.push(']'); } None => o.push_str("null") }
        o.push(','); jlist(&mut o, &s.children); o.push(',');
        match s.foreign { Some((a, n, k)) => { o.push('['); jnum(&mut o, a as f64); o.push(','); jnum(&mut o, n as f64); o.push_str(",\""); o.push_str(k); o.push_str("\"]"); } None => o.push_str("null") }
        o.push_str(if s.geom_own { ",1," } else { ",0," });
        match &s.fields { Some(fs) => { o.push('['); for (j, x) in fs.iter().enumerate() { if j > 0 { o.push(','); } js(&mut o, x); } o.push(']'); } None => o.push_str("null") }
        o.push(']');
    }
    o.push_str("],\"masters\":[");
    for (i, m) in masters.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); jnum(&mut o, m.id as f64); o.push(','); js(&mut o, &m.name); o.push(','); jlist(&mut o, &m.shapes); o.push_str(",[");
        for (j, (id, s)) in m.by_id.iter().enumerate() { if j > 0 { o.push(','); } o.push('['); jnum(&mut o, *id); o.push(','); jnum(&mut o, *s as f64); o.push(']'); }
        o.push_str("],"); o.push(if m.hidden { '1' } else { '0' });
        if let Some((a, n)) = m.icon { o.push_str(",["); jnum(&mut o, a as f64); o.push(','); jnum(&mut o, n as f64); o.push(']'); }
        o.push(']');
    }
    o.push_str("],\"pages\":[");
    for (i, p) in pages.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); jnum(&mut o, p.id as f64); o.push(','); js(&mut o, &p.name); o.push_str(if p.background { ",true," } else { ",false," }); jopt(&mut o, p.back); o.push(',');
        jcells(&mut o, &p.cells); o.push(','); jsecs(&mut o, &p.sections); o.push(','); jlist(&mut o, &p.shapes); o.push(']');
    }
    o.push_str("],\"notes\":[");
    for (i, x) in notes.iter().enumerate() { if i > 0 { o.push(','); } js(&mut o, x); }
    o.push_str("],\"cut\":");
    o.push_str(if cut { "true" } else { "false" });
    o.push('}');
    unsafe { FOREIGN = std::mem::take(&mut ctx.foreign); }
    Ok(Out { json: o })
}
