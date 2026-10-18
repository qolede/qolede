// 【追加 0.302】CAD レンダラーのグローバルインスタンスの入れ物 (メモリリーク防止用)。0.301 までは HTML の中の小さなスクリプトだった。
(window as any).currentCadRenderer = null;
export {};
