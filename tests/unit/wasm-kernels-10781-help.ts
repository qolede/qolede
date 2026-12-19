// 【追加 0.10783】Word の書式の比べ方 (wasm-kernels-10781・10783 が使う)
/** 欄の順・-0・undefined・Map の順まで見える文字にする */
export function canonProps(x: unknown): string {
  return JSON.stringify(x, function (_k, v) {
    if (Object.is(v, -0)) return '-0';
    if (v === undefined) return 'undefined';
    if (v instanceof Map) return { map: [...v.entries()] };
    return v;
  }, 0).replace(/"undefined"/g, 'U');
}
