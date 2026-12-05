// =================================================================================================
// 【追加 0.389】JSON・YAML・XML を木の形で見る (DataTree)
//
// TextView の「整形」で使う。読み取りは JSON.parse・js-yaml (同梱)・DOMParser (application/xml)。
//   ・木はすべて textContent で作る (中身を HTML として読まない)。DOMParser は外部の DTD・XSL・実体を読みに行かない。
//   ・開いた枝の子だけを作る (遅延)。子が多い枝は CHUNK 件ずつ出し、「続き」のボタンを置く。
//   ・検索は画面ではなく読み取った中身を辿り、当たった所の枝を開いて印を付ける (閉じた枝は Ctrl+F では見つからないため)。
//   ・読み取れないときは parse が投げる。TextView が文字の表示に切り替えて理由を出す。
// =================================================================================================
import { DATA_TREE_BYTES, DATA_TREE_YAML_BYTES } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { DataParse } from './data-parse';   // 【変更 0.559】型と読み取りは formats/data/data-parse.ts
import type { Fmt } from './data-parse';
import { DataOpen } from './data-open';   // 【変更 0.560】行・開閉・検索・状態は別のファイルに分けた
import { DataRows } from './data-rows';
import { DataSearch } from './data-search';
import { DataShow } from './data-show';   // 【変更 0.561】画面の組み立ては formats/data/data-show.ts。ここは窓口だけ
import { St } from './data-state';
import { LandXml } from '../landxml/landxml-summary';   // 【変更 0.558】0.560 まではこのファイルにあった
import { XmlInTree } from '../../delivery/xml-in-tree';

export { LandXml, XmlInTree };

export const DataTree = {
  ...DataParse,
  ...DataRows,
  ...DataOpen,
  ...DataSearch,
  ...DataShow,
  CHUNK: St.CHUNK,
  OPEN_ALL_MAX: St.OPEN_ALL_MAX,
  SMALL: St.SMALL,
  WALK_MAX: St.WALK_MAX,
  OPEN_FIRST_MAX: St.OPEN_FIRST_MAX,
  HIT_MAX: St.HIT_MAX,
  entOf: St.entOf,
  note: St.note,
  // 状態は St に持つ。試験と外の部品は今までどおりここから読める
  get cur() { return St.cur; },
  set cur(v) { St.cur = v; },
  get host() { return St.host; },
  set host(v) { St.host = v; },
  get body() { return St.body; },
  set body(v) { St.body = v; },
  get sel() { return St.sel; },
  set sel(v) { St.sel = v; },
  get q() { return St.q; },
  set q(v) { St.q = v; },
  get hits() { return St.hits; },
  set hits(v) { St.hits = v; },
  get hitAt() { return St.hitAt; },
  set hitAt(v) { St.hitAt = v; },
  get hitCut() { return St.hitCut; },
  set hitCut(v) { St.hitCut = v; },
  get timer() { return St.timer; },
  set timer(v) { St.timer = v; },
  get root() { return St.root; },
  set root(v) { St.root = v; },
  get ents() { return St.ents; },
  set ents(v) { St.ents = v; },
  LIMIT: <Record<Fmt, number>>{ json: DATA_TREE_BYTES, ndjson: DATA_TREE_BYTES, xml: DATA_TREE_BYTES, yaml: DATA_TREE_YAML_BYTES },
};
