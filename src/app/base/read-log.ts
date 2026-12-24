// 【追加 0.861】読み取り結果の記録 (改良案 U16)。読み取りのときに分かったこと (表示の欄の注記・読み飛ばし・読めなかったファイル) を
// ファイルごとに覚えておき、後から一覧 (shell/read-log-view の ReadLogView) で確かめられるようにする。
// 記録するだけで、ほかの部品は読まない (どこからでも書けるように)。成果品を読み直すと消す (shell/dataset-reset)。
// 同じファイル・同じ出どころは上書きする (開き直すたびに増えない)。
import { ignored } from '../../common/ignore';
export interface ReadLogEntry {   // 読み込みの知らせの一覧の、ファイル 1 つ分
  path: string;                 // 格納パス (並べ替えと、ファイルを開くときの鍵)
  name: string;                 // ファイル名
  id: string | null;            // ツリーの id (開けないもの = 読めなかったファイルは null)
  items: Map<string, { texts: string[]; problem: boolean }>;   // 出どころ → 文と、問題か (読み飛ばし・読めない) ただの知らせか
}

export const ReadLog = {
  entries: new Map<string, ReadLogEntry>(),
  listeners: [] as (() => void)[],
  // source: 'text'・'cad'・'office'・'scan' など。texts が空なら、その出どころの記録を消す
  put(path: string, name: string, id: string | null, source: string, texts: string[], problem: boolean) {
    let e = ReadLog.entries.get(path);
    const list = texts.map(t => String(t).trim()).filter(Boolean);
    if (!list.length) {
      if (!e || !e.items.delete(source)) return;
      if (!e.items.size) ReadLog.entries.delete(path);
    } else {
      if (!e) ReadLog.entries.set(path, e = { path, name, id, items: new Map() });
      const old = e.items.get(source);
      if (old && old.problem === problem && old.texts.join('\n') === list.join('\n')) return;
      e.items.set(source, { texts: list, problem });
    }
    ReadLog.changed();
  },
  clear() {   // 知らせをすべて消す
    if (!ReadLog.entries.size) return;
    ReadLog.entries.clear();
    ReadLog.changed();
  },
  counts() {   // 知らせのあるファイルの数と、問題のある数
    let files = 0, problems = 0;
    for (const e of ReadLog.entries.values()) {
      // 【追加 0.867】形式の照合 (format) で問題でないもの (対象外・未確認) だけの記録は数えない。形式の集計の側で見る
      const items = e.items.entries().filter(([k, it]) => k !== 'spec' && (k !== 'format' || it.problem)).toArray();   // 【変更 0.963】簡易整合確認は別に数える (SpecCheck)
      if (!items.length) continue;
      files++;
      if (items.some(([, it]) => it.problem)) problems++;
    }
    return { files, problems };
  },
  changed() { for (const f of ReadLog.listeners) { try { f(); } catch (e) { ignored('一覧の描き直しの失敗は記録に影響しない', e); } } }   // 変わったことを知らせる
};
