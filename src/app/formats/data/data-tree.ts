// =================================================================================================
// 【追加 0.389】JSON・YAML・XML を木の形で見る (DataTree)
//
// TextView の「整形」で使う。読み取りは JSON.parse・yaml-kernels (rust/kernels の saphyr-parser。0.9931 から)・DOMParser (application/xml)。
//   ・木はすべて textContent で作る (中身を HTML として読まない)。DOMParser は外部の DTD・XSL・実体を読みに行かない。
//   ・開いた枝の子だけを作る (遅延)。子が多い枝は CHUNK 件ずつ出し、「続き」のボタンを置く。
//   ・検索は画面ではなく読み取った中身を辿り、当たった所の枝を開いて印を付ける (閉じた枝は Ctrl+F では見つからないため)。
//   ・読み取れないときは parse が投げる。TextView が文字の表示に切り替えて理由を出す。
// =================================================================================================
import { DATA_TREE_BYTES, DATA_TREE_JSON_BYTES, DATA_TREE_YAML_BYTES } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { DataRead } from './data-read';   // 【変更 0.559】型と読み取りは formats/data/data-parse.ts
import type { DataFormat } from './data-read';
import { DataOpen } from './data-open';   // 【変更 0.560】行・開閉・検索・状態は別のファイルに分けた
import { DataRows } from './data-rows';
import { DataSearch } from './data-search';
import { DataShow } from './data-show';   // 【変更 0.561】画面の組み立ては formats/data/data-show.ts。ここは窓口だけ
import { DataTreeState } from './data-state';

// 【削除 0.1012】LandXml・XmlInTree の中継の export (使う側は landxml/landxml-summary・delivery/xml-in-tree から読む。0.1012 のレビュー R2)

export const DataTree = {
  ...DataRead,
  ...DataRows,
  ...DataOpen,
  ...DataSearch,
  ...DataShow,
  CHUNK: DataTreeState.CHUNK,
  OPEN_ALL_MAX: DataTreeState.OPEN_ALL_MAX,
  SMALL: DataTreeState.SMALL,
  WALK_MAX: DataTreeState.WALK_MAX,
  OPEN_FIRST_MAX: DataTreeState.OPEN_FIRST_MAX,
  HIT_MAX: DataTreeState.HIT_MAX,
  entOf: DataTreeState.entOf,
  note: DataTreeState.note,
  // 状態は DataTreeState に持つ。試験と外の部品は今までどおりここから読める
  get cur() { return DataTreeState.cur; },
  set cur(v) { DataTreeState.cur = v; },   // 今のデータを替える
  get host() { return DataTreeState.host; },   // 木を置く所
  set host(v) { DataTreeState.host = v; },   // 木を置く所を替える
  get body() { return DataTreeState.body; },   // 行を並べる所
  set body(v) { DataTreeState.body = v; },   // 行を並べる所を替える
  get sel() { return DataTreeState.sel; },   // 選んでいる行
  set sel(v) { DataTreeState.sel = v; },   // 選んでいる行を替える
  get q() { return DataTreeState.q; },   // 探す字
  set q(v) { DataTreeState.q = v; },   // 探す字を替える
  get hits() { return DataTreeState.hits; },   // 見つかった所
  set hits(v) { DataTreeState.hits = v; },   // 見つかった所を替える
  get hitAt() { return DataTreeState.hitAt; },   // 見つかった所の何番目を見ているか
  set hitAt(v) { DataTreeState.hitAt = v; },   // 見ている番目を替える
  get hitCut() { return DataTreeState.hitCut; },   // 見つかった所を上限で打ち切ったか
  set hitCut(v) { DataTreeState.hitCut = v; },   // 打ち切りの印を替える
  get timer() { return DataTreeState.timer; },   // 探し始めを遅らせる時計
  set timer(v) { DataTreeState.timer = v; },   // 時計を替える
  get root() { return DataTreeState.root; },   // 木の根
  set root(v) { DataTreeState.root = v; },   // 木の根を替える
  get ents() { return DataTreeState.ents; },   // 行の要素から節を引く表
  set ents(v) { DataTreeState.ents = v; },   // その表を替える
  LIMIT: { json: DATA_TREE_JSON_BYTES, ndjson: DATA_TREE_JSON_BYTES, xml: DATA_TREE_BYTES, yaml: DATA_TREE_YAML_BYTES } as Record<DataFormat, number>,
};
