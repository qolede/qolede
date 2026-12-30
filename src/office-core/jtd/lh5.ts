import { JTDC_EXPANDED_BYTES } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { FormatError } from '../../common/errors';   // 【追加 0.874】
import { crc16, lh5Decode as lh5Core } from '../../common/archive/lh5';
// -------------------------------------------------------------------------------------------------
// 【追加 0.406】圧縮した一太郎文書 (.jtdc・.jttc) の中身を取り出す
//
// 圧縮した一太郎文書は、複合文書 (CFB) の /JSCompDocument に、38 バイトの頭 (先頭の LE u16 = 38、続いて
// "JustCompressedDocument") と LHA (ヘッダーのレベル 1、-lh5- の 1 つだけの中身) が入っていて、展開すると普通の一太郎文書の
// 複合文書になる。一太郎文書ファイル解析フォルダの analysis_result/z_drive/round49〜52 の解析知見.md (sample の 31 件を
// 7-Zip の展開結果と全バイト照合)。
// -lh5- の展開は LHA の標準の方式 (辞書 8 KB、符号表は 3 種類のハフマン符号) をここで書いたもの。表が足りない・余る・
// 展開済みより前を指す・本文が余る・CRC が合わないものは断る (round50〜52 で 7-Zip が断った形)
// -------------------------------------------------------------------------------------------------
// 【修正 0.874】(0.848 のレビュー D7) 素の Error だったので、壊れた .jtdc が「ビューワの不具合かもしれません」と出ていた。ファイルの壊れとして伝える
const fail = (s: string): never => { throw new FormatError('圧縮した一太郎文書を展開できませんでした (' + s + ')。'); };
const MAX_OUT = JTDC_EXPANDED_BYTES;   // 展開後の上限 (読める大きさの上限 300 MB の内側)
// 【変更 0.959】CRC-16 と -lh5- の展開は common/lh5.ts へ移した (フォルダの中の LZH でも使うため。共通の部品はほかの分野を読まない決まり)。
// 失敗の文は今までどおり「圧縮した一太郎文書を展開できませんでした (…)」
// 【変更 0.1563】crc16 を出し直すのをやめた (使う所が無く、中継の export は docs/naming.md の 9 に反する)
function jtdLh5Decode(data: Uint8Array, size: number): Uint8Array { return lh5Core(data, size, { fail }); }
// /JSCompDocument → 中の一太郎文書 (複合文書) のバイト列
export function unwrapJtdc(b: Uint8Array): Uint8Array {
  const MARK = 'JustCompressedDocument';
  if (b.length < 38 || b[0] !== 38 || b[1] !== 0) fail('頭');
  for (let i = 0; i < MARK.length; i++) if (b[2 + i] !== MARK.charCodeAt(i)) fail('頭');
  const a = b.subarray(38);
  if (a.length < 25) fail('LHA の頭が短い');
  const h = a[0] + 2, level = a[20], nameLen = a[21];
  if (level !== 1) fail('LHA の頭のレベル ' + level);
  if (String.fromCharCode(a[2], a[3], a[4], a[5], a[6]) !== '-lh5-') fail('LHA の方式');
  if (h > a.length || h < 27 + nameLen) fail('LHA の頭の長さ');
  let sum = 0;
  for (let i = 2; i < h; i++) sum = (sum + a[i]) & 255;
  if (sum !== a[1]) fail('LHA の頭の検査値');
  const u16 = (i: number) => a[i] | (a[i + 1] << 8);   // i の位置の 2 バイトの整数
  const u32 = (i: number) => (a[i] | (a[i + 1] << 8) | (a[i + 2] << 16) | (a[i + 3] << 24)) >>> 0;   // i の位置の 4 バイトの整数
  if (u16(h - 2) !== 0) fail('拡張ヘッダー');   // 見た 31 件は拡張ヘッダーの長さが 0
  const packed = u32(7), size = u32(11);
  if (size > MAX_OUT) fail('展開後が大きすぎる');
  // 【追加 0.3411】展開後の大きさが 0 なら、中身は一太郎文書になり得ない。展開の「本文が余る」ではなく、そう伝える (コードレビュー 0.2905 の N-4)
  if (!size) fail('展開後の大きさが 0');
  if (h + packed > a.length) fail('圧縮の本体の長さ');
  const tail = a.subarray(h + packed);
  if (tail.length > 1 || (tail.length === 1 && tail[0] !== 0)) fail('後ろに余り');
  const out = jtdLh5Decode(a.subarray(h, h + packed), size);
  if (crc16(out) !== u16(22 + nameLen)) fail('CRC');
  return out;
}
