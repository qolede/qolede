// 【追加 0.9972】0.9971 までの書庫の中の名前の文字コードの決め方を凍結した (rust/kernels/src/text_encoding.rs の te_names に移した前の版)。
// src/common/archive/zip.ts の cp437・ZipReader._nameAll・_decodeName と src/common/archive/archive.ts の nameText・archiveNameMode をそのまま写した。
// 文字コードの見分けは凍結した ./text-encoding-ts を使う。import の位置と、クラスの静的な関数を外に出した所だけ直した。直さない。
import { decodeShortText, sjisStrict, textDecoder, utf8LooksLikeSjisKana } from './text-encoding-ts';
function ignored(_why: string, _e: unknown) { /* 前の ignored と同じく、読めないときは 1 バイトずつ */ }
export interface ZipEntryName { name: string }

// 【追加 0.692】CP437 (ZIP の決まりで、UTF-8 の印の無い名前の既定の文字コード) の 0x80〜0xFF
const CP437_HI = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
export function cp437(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i] < 0x80 ? String.fromCharCode(b[i]) : CP437_HI[b[i] - 0x80];
  return s;
}
export const ZipReader = {
  _nameAll(raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[], out: ZipEntryName[]) {
    const legacy = raws.filter(r => !r.utf8 && !r.uni && r.bytes.some(b => b >= 0x80));
    const allOk = (label: string) => legacy.every(r => { try { textDecoder(label, true).decode(r.bytes); return true; } catch { return false; } });   // 【変更 0.5631】読み手は使い回す
    // 【変更 0.2501】どれも UTF-8 として読めても、どれも Shift_JIS の半角カナの見間違いらしい (「ﾃｽ」C3 BD →「ý」、common/text-encoding の
    // utf8LooksLikeSjisKana) ときは Shift_JIS (文字コード判別の OSS との突き合わせの P7)
    const sjisAll = legacy.length > 0 && legacy.every(r => sjisStrict(r.bytes) !== null);
    const kanaLike = sjisAll && legacy.every(r => utf8LooksLikeSjisKana(textDecoder('utf-8').decode(r.bytes)));
    const utf8 = legacy.length > 0 && allOk('utf-8') && !kanaLike;
    const sjis = !utf8 && allOk('shift_jis');
    raws.forEach((r, i) => { out[i].name = r.uni ?? (r.utf8 || utf8 ? ZipReader._decodeName(r.bytes, true) : sjis ? ZipReader._decodeName(r.bytes, false) : cp437(r.bytes)); });
  },
  _decodeName(bytes: Uint8Array, isUtf8: boolean) {
    try {
      return textDecoder(isUtf8 ? 'utf-8' : 'shift_jis').decode(bytes);   // 【変更 0.5631】名前ごとに作らない
    } catch {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
  }
};

let sjis: TextDecoder | null = null;
/** 名前のバイト列を文字にする (1 つずつ)。UTF-8 か Shift_JIS (短い文字列の見方。common/text/encoding の decodeShortText) */
export function nameText(b: Uint8Array): string {
  let ascii = true;
  for (let i = 0; i < b.length; i++) if (b[i] >= 0x80) { ascii = false; break; }
  if (ascii) return String.fromCharCode(...b);
  const t = decodeShortText(b);
  if (t !== null) return t;
  try { return (sjis || (sjis = new TextDecoder('shift_jis'))).decode(b); } catch (e) { ignored('Shift_JIS を読めない環境では 1 バイトずつ', e); return String.fromCharCode(...b); }
}
/**
 * 【追加 0.2501】書庫の中の名前の文字コードを、書庫ごとにまとめて決める (ZIP の 0.692・0.948 と同じ考え。P7)。0.2500 までの LZH・tar は
 * 名前 1 つずつ UTF-8 か見たので、半角カナだけの短い名前 (「ﾃｽ」) が UTF-8 の欧文字になり、同じ書庫の中で読み方が揃わないことがあった。
 * どれも UTF-8 として正しく、Shift_JIS の半角カナの見間違いらしくないなら UTF-8、どれも Shift_JIS として正しければ Shift_JIS、
 * どちらでもなければ 1 つずつ (nameText)
 */
export function archiveNameMode(names: Uint8Array[]): (b: Uint8Array) => string {
  const legacy = names.filter(b => b.some(c => c >= 0x80));
  if (!legacy.length) return nameText;
  const u8s = legacy.map(b => { try { return textDecoder('utf-8', true).decode(b); } catch { return null; } });   // 【変更 0.5631】読み手は使い回す
  const sjs = legacy.map(sjisStrict);
  const allU = u8s.every(t => t !== null), allS = sjs.every(t => t !== null);
  if (allU && !(allS && u8s.every(t => utf8LooksLikeSjisKana(t as string)))) { const u8 = new TextDecoder('utf-8'); return b => u8.decode(b); }   // 【変更 0.4961】読み手は 1 つ
  if (allS) return b => (sjis || (sjis = new TextDecoder('shift_jis'))).decode(b);
  return nameText;
}

