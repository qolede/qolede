// 【変更 0.560】24-data-tree.ts から分けた: 木の画面の状態と決まりの数 (中身は同じ)。
import { DATA_TREE_HITS, DATA_TREE_OPEN_ALL_ROWS, DATA_TREE_OPEN_FIRST_ROWS, DATA_TREE_WALK_NODES } from '../../../common/limits';
import type { Ent, Parsed } from './data-parse';

export const St = {
  CHUNK: 1000,              // 1 つの枝で一度に出す子の数
  OPEN_ALL_MAX: DATA_TREE_OPEN_ALL_ROWS,      // 「すべて開く」で作る行の上限
  SMALL: 400,               // これより節が少なければ最初からすべて開く
  WALK_MAX: DATA_TREE_WALK_NODES,         // 検索で辿る節の上限 (YAML の別名で膨らむもの対策)
  OPEN_FIRST_MAX: DATA_TREE_OPEN_FIRST_ROWS,     // 【追加 0.407】最初に上の段の枝を開くとき、作る行の上限
  HIT_MAX: DATA_TREE_HITS,
  cur: null as Parsed | null,
  host: null as HTMLElement | null,
  body: null as HTMLElement | null,
  sel: null as Ent | null,
  q: '',
  target: 'both' as 'both' | 'key' | 'value',   // 【追加 0.862】探す所 (名前と値・名前だけ・値だけ)
  hits: [] as Ent[][],
  hitAt: -1,
  hitCut: false,
  timer: 0,
  root: null as Ent | null,   // 【追加 0.407】上の段を子に持つ見えない根 (上の段も CHUNK 件ずつ出すため)
  ents: new WeakMap<HTMLElement, Ent>(),
  entOf(el: HTMLElement) { return St.ents.get(el) || null; },
  note(t: string) {
    const c = St.host && St.host.querySelector('.dt-count');
    if (c) c.textContent = t;
  },
};
