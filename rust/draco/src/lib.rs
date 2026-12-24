// 【追加 0.10012】glTF の Draco 圧縮 (KHR_draco_mesh_compression) の塊を戻す所。draco-core 2.6 (Apache-2.0、Draco 1.5.9 を純 Rust に写したもの)。
// 0.10011 までは draco3dgltf 1.5.9 (C++ を Emscripten で WASM にしたもの) を three.js の DRACOLoader と同じ呼び方で使っていた。
// 呼ぶ所は src/mesh/draco.ts。接続は C 風の関数とバイト列の受け渡しだけ (wasm-bindgen は使わない)。
//   alloc(n) で塊の置き場を取り、JS が書き込んでから decode(n, max_points) を呼ぶ。
//   三角形の番号は indices_ptr() から num_faces() * 3 個の u32 (C++ の GetTrianglesUInt32Array と同じ)。
//   attr(unique_id) は属性を全部の点について f32 に広げて out_ptr() に置き、成分の数を返す (無ければ -1)。正規化の印のある整数の属性は
//   型の最大値で割る (C++ の GetAttributeDataArrayForAllPoints(DT_FLOAT32) = GeometryAttribute::ConvertComponentValue と同じ)。
//   状態の値: 0 = できた、1 = 壊れている・途中で切れている、2 = 対応していない作り、3 = 大きすぎる (max_points を超える)。
// panic は abort (trap) になる。JS はそのとき「壊れている」とする。部品 (インスタンス) は Worker の中で使い回す。
use draco_core::{DataType, DecodeLimits, DecoderBuffer, ErrorKind, Mesh, MeshDecoder};

const OK: i32 = 0;
const BROKEN: i32 = 1;
const UNSUPPORTED: i32 = 2;
const TOO_BIG: i32 = 3;

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<f32> = Vec::new();
static mut IDX: Vec<u32> = Vec::new();
static mut MESH: Option<Mesh> = None;
static mut NORM: i32 = 0;

#[allow(static_mut_refs)]
fn mesh() -> Option<&'static Mesh> { unsafe { MESH.as_ref() } }   // 今の形 (まだ読んでいなければ None)

/// n バイトの入力の置き場を返す (前の入力と結果は放す)。0 は取れなかったとき
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    unsafe { *core::ptr::addr_of_mut!(MESH) = None; *core::ptr::addr_of_mut!(OUT) = Vec::new(); *core::ptr::addr_of_mut!(IDX) = Vec::new(); }
    let v = unsafe { &mut *core::ptr::addr_of_mut!(IN) };
    *v = Vec::new();
    if v.try_reserve_exact(n.max(1)).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn out_ptr() -> *const f32 { unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() } }   // 取り出した属性の値の場所
#[no_mangle]
pub extern "C" fn indices_ptr() -> *const u32 { unsafe { (*core::ptr::addr_of!(IDX)).as_ptr() } }   // 面の頂点の番号の場所
#[no_mangle]
pub extern "C" fn num_faces() -> u32 { mesh().map_or(0, |m| m.num_faces() as u32) }   // 面の数
#[no_mangle]
pub extern "C" fn num_points() -> u32 { mesh().map_or(0, |m| m.num_points() as u32) }   // 復号した形の点の数 (無ければ 0)
/// 直前の attr の属性に正規化の印があったか (1 / 0)
#[no_mangle]
pub extern "C" fn normalized() -> i32 { unsafe { NORM } }

/// 入力の先頭 n バイトをメッシュとして戻す。点が max_points を超えるもの (三角形の頂点の番号が max_points * 6 を超えるもの) は TOO_BIG
#[no_mangle]
pub extern "C" fn decode(n: usize, max_points: u32) -> i32 {
    let inp: &Vec<u8> = unsafe { &*core::ptr::addr_of!(IN) };
    let data = &inp[..n.min(inp.len())];
    // 点と三角形の数の上限は部品の中で先に断る (宣言だけ大きい壊れた塊でメモリーを取りに行かない)。属性のバイト数は draco-core の既定 (2 GiB)
    let limits = DecodeLimits::default().with_max_points(max_points as u64).with_max_faces(max_points as u64 * 2);
    let mut buf = DecoderBuffer::new(data).with_limits(limits);
    let mut m = Mesh::new();
    match MeshDecoder::new().decode(&mut buf, &mut m) {
        Ok(()) => {}
        Err(e) => return match e.kind() {
            ErrorKind::LimitExceeded => TOO_BIG,
            ErrorKind::UnsupportedVersion | ErrorKind::UnsupportedFeature => UNSUPPORTED,
            _ => BROKEN,
        },
    }
    let np = m.num_points();
    let idx = unsafe { &mut *core::ptr::addr_of_mut!(IDX) };
    let mut v = Vec::new();
    if v.try_reserve_exact(m.num_faces() * 3).is_err() { return TOO_BIG; }
    for f in m.faces() {
        for p in f { if p.0 as usize >= np { return BROKEN; } v.push(p.0); }
    }
    *idx = v;
    unsafe { *core::ptr::addr_of_mut!(MESH) = Some(m); }
    OK
}

/// 型の最大値 (正規化の印のある整数を割る数)。浮動小数は割らない
fn type_max(t: DataType) -> Option<f32> {
    Some(match t {
        DataType::Int8 => i8::MAX as f32, DataType::Uint8 => u8::MAX as f32,
        DataType::Int16 => i16::MAX as f32, DataType::Uint16 => u16::MAX as f32,
        DataType::Int32 => i32::MAX as f32, DataType::Uint32 => u32::MAX as f32,
        _ => return None,
    })
}

/// 属性 (glTF の拡張の attributes に書かれた番号 = unique id) を全部の点について f32 に広げる。成分の数を返す (無ければ -1)
#[no_mangle]
pub extern "C" fn attr(unique_id: u32) -> i32 {
    unsafe { NORM = 0; *core::ptr::addr_of_mut!(OUT) = Vec::new(); }
    let Some(m) = mesh() else { return -1 };
    let Some(a) = m.attribute_by_unique_id(unique_id) else { return -1 };
    let comps = a.num_components() as usize;
    let mut v = a.read_f32s(m.num_points(), comps);
    if a.normalized() {
        if let Some(mx) = type_max(a.data_type()) { for x in v.iter_mut() { *x /= mx; } }
        unsafe { NORM = 1; }
    }
    unsafe { *core::ptr::addr_of_mut!(OUT) = v; }
    comps as i32
}
