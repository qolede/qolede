// 【追加 0.1595】E57 のビットで詰めた整数 (bitPackCodec) の取り出し。src/app/formats/points/point-read.ts の E57Stream.feed
// (0.1502〜0.1594) を写した。下の桁から詰めた幅 bits (1〜56。読む側が 45 ビットまでに絞っている) の整数を順に取り出し、f64 の並びにする。
// 持ち越し (前の組の残りのビット、bits + 7 ビットまで) は JS が持ち、呼ぶたびに渡す (項目ごとに別の流れなので)。
use crate::set_result;

static mut ACC: [u32; 2] = [0; 2];   // e57_unpack の後の持ち越し。JS が e57_acc・e57_nb で読み、次の呼び出しに渡す
static mut NB: u32 = 0;

/// data を幅 bits で取り出す。持ち越しは acc (a0 が下の 32 ビット)・nb ビット。取り出した数を返し、値は result (f64 の並び)
#[no_mangle]
pub unsafe extern "C" fn e57_unpack(data: *const u8, len: usize, bits: u32, a0: u32, a1: u32, nb: u32) -> usize {
    let d = crate::bytes(data, len);
    let mut acc: u64 = a0 as u64 | (a1 as u64) << 32;
    let mut nb = nb;
    let mut out: Vec<u8> = Vec::with_capacity(if bits == 0 { 0 } else { (len * 8 + nb as usize) / bits as usize * 8 });
    if bits > 0 && bits <= 56 {   // 1 バイトずつ溜め、bits ビット以上溜まったら下から取り出す (溜めるのは 64 ビットまでなので幅は 56 ビットまで)
        let mask: u64 = (1u64 << bits) - 1;
        for &b in d {
            acc |= (b as u64) << nb;
            nb += 8;
            while nb >= bits { out.extend_from_slice(&((acc & mask) as f64).to_le_bytes()); acc >>= bits; nb -= bits; }
        }
    }
    let n = out.len() / 8;
    set_result(out);
    ACC = [acc as u32, (acc >> 32) as u32];
    NB = nb;
    n
}
/// e57_unpack の後の持ち越し (i = 0・1、下の 32 ビットから)
#[no_mangle]
pub unsafe extern "C" fn e57_acc(i: usize) -> u32 { ACC[i.min(1)] }
#[no_mangle]
pub unsafe extern "C" fn e57_nb() -> u32 { NB }   // e57_unpack の後の持ち越しのビット数
