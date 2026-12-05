// =================================================================================================
// 【追加 0.1032】JWW (Jw_cad の図面) の、読み取りで分かったことを属性の欄に出す (JwwInfo)。
//   ・文字コード: Wine の UTF-8 の環境の Jw_cad が保存した図面は、文字列を UTF-8 で読んだと書く (cad-engine/jww の JwwReader.parse が見分ける)。
//   描く前 (preview-strategies) に呼び、SXF の属性の行 (renderer.sxfRows) の後ろに足す。
// =================================================================================================
import type { CadDocument } from '../../../cad-engine/index';
import { escapeHtml } from '../../base/prelude';

const row = (tag: string, val: string) => '<div class="attr-row"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';

export const JwwInfo = {
  rows(doc: CadDocument): string {
    const h = doc.header();
    if (!h || h.variable('$JWWVERSION') === undefined) return '';
    let out = '';
    if (h.variable('$JWWTEXTENC') === 'UTF-8') out += row('文字コード', 'UTF-8 (Wine などで動かした Jw_cad の保存。書体名などは Shift_JIS のまま)');
    return out;
  }
};
