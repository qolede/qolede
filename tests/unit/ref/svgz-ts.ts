// 【追加 0.9815】0.9814 までの SVG らしいかの見分けと下見の文字を凍結した (rust/kernels/src/svgz.rs の svg_looks・svg_skim に移した前の版)。
// src/app/formats/image/svgz.ts の Svgz.looksSvg と SvgParse.skimText をそのまま写した。オブジェクトのメソッドを外の関数にした所と import の位置だけ直した。直さない。
import { SVG_SKIM_VALUE_CHARS } from '../../../src/common/limits';
const HEAD_BYTES = 65536;
export function looksSvg(u8: Uint8Array) {
  const head = u8.subarray(0, HEAD_BYTES);
  let enc = 'utf-8';
  if (head.length >= 2 && head[0] === 0xFF && head[1] === 0xFE) enc = 'utf-16le';
  else if (head.length >= 2 && head[0] === 0xFE && head[1] === 0xFF) enc = 'utf-16be';
  // 【変更 0.769】根の要素の接頭辞が svg 以外 (<p:svg xmlns:p="http://www.w3.org/2000/svg">) でも、SVG の名前空間の svg なら SVG とする。
  // 0.766 までは <svg の文字だけを見て、別の接頭辞の SVG を断った (0.701 のレビューの SVGZ 名前空間接頭辞)
  const t = new TextDecoder(enc).decode(head);
  if (/<svg[\s>:]/i.test(t)) return true;
  const m = /<([A-Za-z_][\w.-]*):svg[\s>/]/.exec(t);
  // 【修正 0.857】逆斜線を重ねる。0.769 の式は普通の文字列の中に \s・\. を書いたので s・. になり、「=」の前後に空白や改行のある宣言
  // (xmlns:p = "…") を SVG と認めなかった (0.802 のレビューの A4)
  return !!m && new RegExp('xmlns:' + m[1].replace(/[.]/g, '\\.') + '\\s*=\\s*["\']http://www\\.w3\\.org/2000/svg["\']').test(t);
}
export function skimText(text: string): string | null {
  let n = 0;
  const re = new RegExp('([\\w:.-]+)(\\s*=\\s*)(["\'])([^"\'<>&\\0-\\x08\\x0b\\x0c\\x0e-\\x1f\\ud800-\\udfff\\ufffe\\uffff]{' + SVG_SKIM_VALUE_CHARS + ',})\\3', 'g');
  const out = text.replace(re, (m, name: string, eq: string, q: string, v: string) => {
    if (name.startsWith('xmlns')) return m;
    if (/href$/i.test(name)) { if (!/^\s*data:/i.test(v)) return m; n++; return name + eq + q + 'data:,' + q; }
    n++;
    return name + eq + q + q;
  });
  return n ? out : null;
}
