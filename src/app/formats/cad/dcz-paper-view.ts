/* 図面が地の色を指定しているとき (DynaCAD の用紙の色、SXF の背景色) の切り替え (図面どおり・白・黒)。
   開いた時はいつも図面どおり。DynaCAD は選んだ色の用紙の図面として読み直して差し替え、印刷も図面どおりの図面から作る。
   SXF は地の色を替えて描き直すだけ (印刷はもともと白い紙)。 */
import { fileOf } from '../../base/file-rec';
import { showToast } from '../../base/prelude';
import type { CadDocument } from '../../../cad-engine/common/model';
import { parseCadInWorker } from './cad-worker-pool';
import type { CadRenderer } from './cad-renderer';

type State = { r: CadRenderer; file: File; own: CadDocument; seq: number };

export const DczPaper = {
  state: null as State | null,
  attach(r: CadRenderer, fileData: Parameters<typeof fileOf>[0], shown: CadDocument) {
    DczPaper.detach();
    const doc = shown as CadDocument & { _dcz?: { background?: string }; _sxfBg?: string };
    const group = document.getElementById('tb-paper-group');
    const sel = document.getElementById('tb-paper') as HTMLSelectElement | null;
    if (!(doc._dcz?.background || doc._sxfBg) || !group || !sel) return;
    DczPaper.state = { r, file: fileOf(fileData), own: doc, seq: 0 };
    sel.value = '';
    sel.onchange = () => { void DczPaper.choose(sel.value || null); sel.blur(); };
    group.hidden = false;
  },
  detach() {
    DczPaper.state = null;
    const group = document.getElementById('tb-paper-group');
    if (group) group.hidden = true;
  },
  async choose(paper: string | null) {
    const s = DczPaper.state;
    if (!s) return;
    if ((s.own as { _sxfBg?: string })._sxfBg) { s.r.paperChoice = paper; s.r._queueDraw(); return; }
    const seq = ++s.seq;
    let doc: CadDocument;
    try { doc = paper ? await parseCadInWorker(s.file, 30000, 'paper', null, s.file.size, null, paper) : s.own; }
    catch (e) {
      if ((e as Error).name !== 'AbortError') { console.error(e); showToast('用紙の色を替えられませんでした', 'warning'); }
      return;
    }
    if (DczPaper.state !== s || seq !== s.seq) return;
    DczPaper.swap(s.r, doc);
  },
  // 表示の位置・倍率とレイヤの表示を保ったまま図面を差し替える
  swap(r: CadRenderer, doc: CadDocument) {
    const from = r.doc!.layers(), to = doc.layers();
    for (const name of Object.keys(to)) if (from[name]) to[name].visible = from[name].visible;
    const view = { ...r.view };
    r.render(doc);
    Object.assign(r.view, view);
    r._queueDraw();
  },
  // 図面どおりの色の図面に戻して fn を呼び、選んでいた色に戻す (印刷)
  asDrawn<T>(r: CadRenderer, fn: () => T): T {
    const s = DczPaper.state;
    const shown = r.doc;
    if (!s || s.r !== r || !shown || shown === s.own) return fn();
    DczPaper.swap(r, s.own);
    try { return fn(); } finally { DczPaper.swap(r, shown); }
  }
};
