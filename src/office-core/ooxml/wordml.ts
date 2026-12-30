// =================================================================================================
// 【追加 0.1138】Word 2003 の「XML 文書」(WordprocessingML 2003。<w:wordDocument>、拡張子 .xml) を docx に組み直して開く
//
// Word 2003 の XML は、Word 2007 以降の docx (WordprocessingML) の元になった形で、要素の名前の大半が同じ
// (w:p・w:r・w:t・w:pPr・w:rPr・w:tbl・w:styles など)。違う所だけを直して docx の部品を作り、ZIP (圧縮しない) に入れて
// docx と同じ表示 (表示用ライブラリ、使えなければ内蔵の読み取り) で開く。
//   ・名前空間 http://schemas.microsoft.com/office/word/2003/wordml → …/wordprocessingml/2006/main
//   ・本文は wx:sect・wx:sub-section で包まれる (外す)。wx: (表示のための補助の情報。番号の文字など) は捨てる
//   ・属性の名前の書き方 (w:h-ansi → w:hAnsi、w:line-rule → w:lineRule、w:fareast → w:eastAsia)、w:vmerge → w:vMerge など
//   ・箇条書き: w:lists の w:listDef → numbering.xml の w:abstractNum、w:list (w:ilst) → w:num、段落の w:listPr → w:numPr。
//     番号の種類は数 (w:nfc) → 名前 (w:numFmt)
//   ・画像: w:pict の w:binData (base64) → word/media の部品。v:imagedata の src (wordml://…) → r:id
//   ・リンク: w:hlink (w:dest) → w:hyperlink (r:id。外への関係)
//   ・脚注・文末脚注は本文の中に書かれる (w:footnote) → footnotes.xml・endnotes.xml と w:footnoteReference
//   ・ヘッダー・フッターは w:sectPr の中に書かれる (w:hdr・w:ftr) → header*.xml・footer*.xml と w:headerReference
//   ・変更履歴 (aml:annotation): 挿入は中身を残し、削除・コメント・ブックマークは捨てる
//   ・文書のプロパティ (o:DocumentProperties) → docProps/core.xml
// 0.1137 までは、ただの XML として木で出していた。
// 【変更 0.9840】組み直し (XML の読み・名前の直し・部品の文字を作る所) は rust/kernels/src/wordml.rs に移した。ここは部品の文字を
// バイトにし、画像の base64 をバイトにする (ブラウザー内蔵の fromBase64) だけ。0.9839 までの TS は tests/unit/ref/wordml-ts.ts。
// =================================================================================================
import { OfficeError } from '../common/prelude';
import { decodeXmlBytes } from '../../common/text/encoding';   // 【変更 0.1563】0.1562 までは prelude の (BOM だけを見て宣言の encoding を見ない) もの
import { base64ToBytes } from '../../common/wasm/base64';   // 【追加 0.1821】
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9840】
import { partsToZip } from './flat-opc';
import type { FlatPart } from './flat-opc';

/* Word 2003 の XML 文書の文字を、docx の部品にする */
export function wordMlParts(text: string): FlatPart[] {
  return withKernels((k, put) => {
    const u16 = new Uint16Array(text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    const rc = k.wordml_parts(w.ptr, text.length);
    if (rc === -1) throw new OfficeError('Word 2003 XML を読めませんでした (XML として壊れています)。');
    if (rc === -2) throw new OfficeError('Word 2003 の XML 文書として読めませんでした。');
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    const blob = takeResult(k), dec = new TextDecoder();
    const parts: FlatPart[] = [];
    for (let n = 0, i = 1; n < v[0]; n++, i += 7) {
      const name = dec.decode(blob.subarray(v[i + 1], v[i + 1] + v[i + 2])), type = dec.decode(blob.subarray(v[i + 3], v[i + 3] + v[i + 4]));
      const data = blob.slice(v[i + 5], v[i + 5] + v[i + 6]);
      parts.push({ name, type, data: v[i] === 1 ? base64ToBytes(dec.decode(data)) : data });   // 画像は base64 でない字を除いた文字
    }
    return parts;
  });
}

/* Word 2003 の XML 文書 (バイト列) を docx の ZIP にする */
export function wordMlToZip(u8: Uint8Array): Uint8Array {
  return partsToZip(wordMlParts(decodeXmlBytes(u8)));
}
