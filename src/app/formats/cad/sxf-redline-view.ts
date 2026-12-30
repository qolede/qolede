// SXF の朱書きファイルを開いたときに、同じフォルダの関連図面を下に重ねて表示する (実装規約 3 章)。
import { SxfRedline } from '../../../cad-engine/index';
import type { CadDocument } from '../../../cad-engine/index';
import { escapeHtml, showToast } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import { fileOf, type FileRec } from '../../base/file-rec';
import { parseCadInWorker } from './cad-worker-pool';
import { SxfSaf } from './sxf-saf';

const row = (val: string) => '<div class="attr-row"><span class="attr-tag">朱書き</span> ' + escapeHtml(val) + '</div>';

export const SxfRedlineView = {
  /** 同じフォルダの関連図面 (大文字小文字は問わない) */
  findBase(fileData: FileRec): FileRec | null {
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    for (const nm of SxfRedline.baseNames(fileData.name)) {
      for (const i of AppState.fileNameAll.get(nm) || []) {
        const r = AppState.files[i];
        if (r?.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
      }
    }
    return null;
  },
  /**
   * doc が朱書きファイルなら、関連図面を重ねた図面を返す。朱書きでなければ null。
   * 関連図面が無い・読めないときは doc のままで、そのことを知らせる行 (rows) を返す。
   */
  async open(fileData: FileRec, doc: CadDocument): Promise<{ doc: CadDocument; rows: string } | null> {
    const stem = SxfRedline.baseStem(fileData.name);
    if (stem === null) return null;
    const alone = (why: string) => {
      showToast('朱書きの元の図面' + why + '。朱書きだけを表示します', 'warning');
      return { doc, rows: row('元の図面' + why + '。朱書きだけを表示しています') };
    };
    const baseFile = SxfRedlineView.findBase(fileData);
    if (!baseFile) return alone(' (' + stem + ') が同じフォルダにありません');
    let base: CadDocument;
    try {
      const f = fileOf(baseFile);
      base = await parseCadInWorker(f, 30000, 'redline-base', null, f.size);
      await SxfSaf.prepare(baseFile, base);   // 関連図面のラスタ (SAF の「画像」) を結び付ける
    } catch (e) {
      if ((e as Error).name === 'AbortError') return { doc, rows: '' };
      console.warn(e);
      return alone(' (' + baseFile.name + ') を読めません');
    }
    const merged = SxfRedline.overlay(base, doc), saf = SxfSaf.byDoc.get(doc);
    if (saf) SxfSaf.byDoc.set(merged, saf);
    return { doc: merged, rows: row('元の図面 ' + baseFile.name + ' を下に重ねて表示しています (表示だけで、ファイルは変えません。元の図面のレイヤは名前の頭に「元図:」)') };
  }
};
