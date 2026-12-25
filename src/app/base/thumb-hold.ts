// 【追加 0.14755】縮小画像づくりを休ませる印 (作者の求め「検索中に縮小画像作成を止める」)。
//   本文で探している間、一覧の縮小画像 (図面・文書・3D・大きな図面・TIFF) は次の 1 枚に取りかからない。作り始めていた 1 枚は作り終える
//   (大きな図面だけは止めて後でやり直す)。探し終える・中止する・欄を閉じると続きから作る。
//   AppState.isThumbPaused (成果品の切り替え中) と分けたのは、あちらは主表示や一覧の予約で下ろされるため。
type Listener = (on: boolean) => void;
export const ThumbHold = {
  on: false,
  listeners: [] as Listener[],
  listen(f: Listener) { ThumbHold.listeners.push(f); },   // 休む・再び始めるときに呼ぶもの (縮小画像の列ごとに 1 つ)
  /** 休ませる (true)・再び始める (false)。続きは、成果品の切り替えの途中で呼ばれても古い列を動かさないよう、今の処理が済んでから始める */
  set(on: boolean) {
    if (ThumbHold.on === on) return;
    ThumbHold.on = on;
    if (on) for (const f of ThumbHold.listeners) f(true);
    else queueMicrotask(() => { if (!ThumbHold.on) for (const f of ThumbHold.listeners) f(false); });
  },
};
