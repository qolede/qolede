// 【追加 0.1733】地図の図形 (DM・Shapefile・SIMA) を押して選ぶときの小道具。0.1732 までは 3 つの表示 (dm-view・shapefile-view・sima-view) に
//   同じ処理 (押したことを拾う・レイヤの表示を見る・選んだ印の線と塗り) が写してあった。中身はそのまま
/** 今の図面 (CadRenderer) で、そのレイヤが表示されているか */
export function layerShown(r: any): (layer: string) => boolean {
  return (name: string) => { const l = r.doc && r.doc.layers()[name]; return !l || l.visible !== false; };
}
/** キャンバスで図形を押したことを拾い、pick (画面の点。キャンバスの左上から CSS 画素) を呼ぶ。キャンバスは図面ごとに使い回すので、
 *  呼ぶ側が 1 回だけ付ける。has が真の Renderer (その形式の図面) のときだけ動く。測っているあいだ・ドラッグ (図を動かした) は選ばない */
export function installTapPick(canvas: HTMLCanvasElement, has: (r: any) => boolean, pick: (r: any, sx: number, sy: number) => void) {
  let downX = 0, downY = 0, down = false;
  canvas.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; down = true; });
  canvas.addEventListener('click', e => {
    const r: any = window.currentCadRenderer;
    if (!down || !r || !has(r) || r.canvas !== canvas || r.measuring) return;   // 【変更 0.1047】測っているあいだは選ばない
    down = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;   // ドラッグ (図を動かした) は選ばない
    const b = canvas.getBoundingClientRect();
    pick(r, e.clientX - b.left, e.clientY - b.top);
  });
}
/** 選んだ印 (赤い太線と薄い赤の塗り) の描き方を ctx に置く。ctx.save() の後で呼ぶ */
export function selectionStyle(ctx: CanvasRenderingContext2D) {
  ctx.setLineDash([]);
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ff3b30';
  ctx.fillStyle = 'rgba(255,59,48,0.25)';
}
