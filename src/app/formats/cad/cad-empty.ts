// 【移動 0.1011】図形の無い図面の案内 (CadEmpty)。0.1010 までは shell/unsupported.ts にあった (中身は同じ)。
// 案内の文は shell/unsupported の showUnsupported で出す (向こうも案内を出すときに CadEmpty.shown を下ろすので、お互いを読む)。
import { showUnsupported } from '../../shell/unsupported';

// 【追加 0.902】図形が 1 つも無い図面の案内 (0.877 のレビューの U9)。0.901 までは 4 秒で消えるトーストだけで、後には白い (背景色の) 図面の
// 画面が残った。読み込みの失敗の案内 (0.901 の R2) と同じ見た目の文を残す。図面そのものは開いているので (レイヤ・シートの切り替えは使える)、
// キャンバスは隠さず、その上に重ねる (vu-over)。SXF のラスタだけの図面は、後からラスタが描かれるので出さない
/** 図面の表示のうち、案内が見るもの (CadRenderer が満たす) */
export interface CadEmptySource {
  doc: { entities(): unknown[]; parseWarn?: { count?: number; solids?: number; xrefs?: string[] } | null; _sxfRasters?: { file?: string }[] } | null;
  drawableCount(): number;
}
export const CadEmpty = {
  shown: false,
  /** 案内の出し入れが変わったときに呼ぶ (shell/history-nav が操作盤の拡大・縮小の出し入れを入れる) */
  onChange: null as (() => void) | null,
  /** 描ける図形もラスタも無いか */
  isEmpty(R: CadEmptySource | null | undefined): boolean {
    if (!R || !R.doc) return false;
    if ((R.doc._sxfRasters || []).some(r => !!r.file)) return false;
    return R.drawableCount() === 0;
  },
  /** 案内の文。parsed は解析できた要素の数、skipped は読み飛ばした数、solids は描けない 3D の数、xrefs は外部参照 (【追加 0.1087】) */
  text(parsed: number, skipped: number, solids: number, xrefs: string[] = []): string {
    // 【追加 0.1087】図形が外部参照 (別のファイルの図面を重ねる) だけで描けるものが無いときは、そのファイルを開くよう案内する
    if (xrefs.length && solids === 0) return 'この図面は、別のファイルの図面を重ねる外部参照 (' + xrefs.join('、') + ') だけでできています。重ねる図面は入っていないので、そのファイルを開いてください。' +
      (skipped > 0 ? '解析中に ' + skipped.toLocaleString('ja-JP') + ' 件を読み飛ばしています。' : '');
    if (parsed === 0 && skipped === 0 && solids === 0) return 'この図面には図形が 1 つもありません (空の図面か、壊れている可能性があります)。';
    return 'この図面には表示できる図形がありません。' +
      (solids > 0 ? '3D のソリッド・サーフェス・メッシュが ' + solids.toLocaleString('ja-JP') + ' 個あり、本ビューワは描けません。' : '') +
      (skipped > 0 ? '解析中に ' + skipped.toLocaleString('ja-JP') + ' 件を読み飛ばしています。' : '') +
      (solids > 0 ? '' : '3D 主体の図面など、本ビューワが対応していない要素だけで構成されている可能性があります。');
  },
  /** 今の図面 (シート) に合わせて、案内を出す・消す */
  sync(R: CadEmptySource | null | undefined) {
    const host = document.getElementById('view-unsupported'), main = document.getElementById('unsupported-main');
    if (!host || !main) return;
    const on = CadEmpty.isEmpty(R), was = CadEmpty.shown;
    if (on && R && R.doc) {
      const w = R.doc.parseWarn;
      showUnsupported(CadEmpty.text(R.doc.entities().length, (w && w.count) || 0, (w && w.solids) || 0, (w && w.xrefs) || []));
      host.classList.add('vu-over');
    } else if (CadEmpty.shown) {
      host.classList.remove('vu-over');
      host.style.display = 'none';
    }
    CadEmpty.shown = on;
    if (was !== on && CadEmpty.onChange) CadEmpty.onChange();
  }
};
