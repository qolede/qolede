// =================================================================================================
// 【追加 0.1032】JWW (Jw_cad の図面) の、読み取りで分かったことを属性の欄に出す (JwwInfo)。
//   ・文字コード: Wine の UTF-8 の環境の Jw_cad が保存した図面は、文字列を UTF-8 で読んだと書く (cad-engine/jww/reader の JwwReader.parse が見分ける)。
//   ・【追加 0.1033】用紙の大きさと、図形のあるレイヤグループの名前・縮尺 (グループの番号は Jw_cad の画面と同じ 16 進)。
//   描く前 (preview-strategies) に呼び、SXF の属性の行 (renderer.sxfRows) の後ろに足す。
// =================================================================================================
import type { CadDocument } from '../../../cad-engine/index';
import { escapeHtml } from '../../base/prelude';

// 属性の欄の 1 行の HTML
const row = (tag: string, val: string) => '<div class="attr-row"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';

// 【追加 0.12861】縮尺の欄の無い JWK を開いたときの知らせ
export const JWK_NO_SCALE = '図形に縮尺の記録が無いので、1/1 の実寸で描いています';

export const JwwInfo = {
  // JWW・JWC の情報 (用紙・縮尺・版など) を情報の欄の行 (HTML) にする
  rows(doc: CadDocument): string {
    const h = doc.header();
    if (!h || (h.variable('$JWWVERSION') === undefined && h.variable('$JWCPROFILE') === undefined)) return '';   // 【変更 0.1481】DOS 版の JWC (cad-engine/jwc) も
    let out = '';
    const j = doc._jww;
    if (j?.paper) out += row('用紙', j.paper);
    // 【追加 0.4521】DOS 版の図形 (JWK) の名前・添え書きと、記録の後ろの余り (前に使ったメモリの残りらしいので描かない)
    if (h.variable('$JWKNAME')) out += row('図形の名前', String(h.variable('$JWKNAME')));
    if (h.variable('$JWKNOSCALE')) out += row('図形の縮尺', JWK_NO_SCALE);
    if (h.variable('$JWKNOTE')) out += row('添え書き', String(h.variable('$JWKNOTE')));
    if (h.variable('$JWKTRAILING')) out += row('描かない余り', Number(h.variable('$JWKTRAILING')).toLocaleString('ja-JP') + ' バイト (図形の数の後ろ。Jw_cad も読まない所)');
    // 【追加 0.1035】JWS (図形登録) の挿入の基準点 (用紙の mm)
    if (j?.symbol) out += row('挿入の基準点', j.symbol.x.toLocaleString('ja-JP') + ', ' + j.symbol.y.toLocaleString('ja-JP'));
    // 【追加 0.1033】図形のあるレイヤグループの名前と縮尺 (Jw_cad の縮尺は分母。小数のこともある)
    if (j?.groups.length) {
      const sc = (v: number) => '1/' + (Math.round(v * 1000) / 1000).toLocaleString('ja-JP');   // 縮尺を 1/n の文字にする
      out += row('縮尺', j.groups.map(x => x.g.toString(16).toUpperCase() + (x.name ? ' ' + x.name : '') + ' ' + sc(x.scale)).join('、'));
    }
    // 【追加 0.4302】同じ位置に重なった違う文字 (消し忘れかもしれない所。どちらが正しいかは図面を見て確かめてもらう)
    if (j?.overlaps?.count) {
      const ex = j.overlaps.samples.map(s => s.map(t => '「' + (t.length > 20 ? t.slice(0, 20) + '…' : t) + '」').join('と')).join('、');
      out += row('重なった文字', j.overlaps.count.toLocaleString('ja-JP') + ' か所 (同じ位置に違う文字があります。消し忘れかもしれません): ' + ex + (j.overlaps.count > j.overlaps.samples.length ? ' など' : ''));
    }
    if (h.variable('$JWWTEXTENC') === 'UTF-8') out += row('文字コード', 'UTF-8 (Wine などで動かした Jw_cad の保存。書体名などは Shift_JIS のまま)');
    return out;
  }
};
