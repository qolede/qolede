// 【追加 0.1017】WebGL2 (画面の描画部品) が使えないとき・途中で止まったときの知らせ (配布時の警告とブラウザの変更の調べ 0.1011 のお勧め 6)。
// 点群・LandXML (3D・平面の面・地図に重ねる面)・グリッド・Shapefile の 3D・IFC・STEP で文をそろえる。
// 0.1016 までは形式ごとに「WebGL2 が使えません」の言い方が違い、何をすればよいかを書いていなかった。
// また、描いている途中で描画部品が止まる (webglcontextlost: GPU のドライバの更新・リセット、ソフトの描画への切り替え、
// リモート接続の切り替えなど) と、黒い四角や消えた絵のまま何も出なかった。止まったら絵の上に知らせと「読み直す」を出す。
import { Reopen } from './unsupported';

export const GlNote = {
  /** 何をすればよいかの案内 (ヘルプの「困ったとき」と同じ中身) */
  HELP: 'ブラウザの設定でグラフィック アクセラレーション (ハードウェア アクセラレーション) が切られているか、' +
    'リモート接続・仮想デスクトップでグラフィックスの部品が使えないことがあります。ヘルプ (?) の「困ったとき」も見てください。',
  /** 主な表示の場所に出す文。what は「点群」「3D」「形状」など。err は部品の作り損ねの理由 */
  unavailable(what: string, err = ''): string {
    return 'この環境では WebGL2 (画面の描画部品) が使えないため、' + what + 'を描けません' + (err ? ' (' + err + ')' : '') + '。' + GlNote.HELP;
  },
  /** 情報の行などに添える短い文 */
  short(what: string): string {
    return 'この環境では WebGL2 (画面の描画部品) が使えないため、' + what + 'を描けません (ヘルプの「困ったとき」)';
  },
  LOST: '画面の描画部品 (WebGL2) が止まったため、絵が消えました。「読み直す」で描き直します。',
  /** canvas の描画部品が止まったら、絵の上に知らせと「読み直す」を出す。止まった後に戻せるよう preventDefault する */
  watch(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      const host = canvas.parentElement;
      if (!host || host.querySelector(':scope > .qd-gl-lost')) return;
      const box = document.createElement('div');
      box.className = 'qd-gl-lost';
      box.setAttribute('role', 'alert');
      const p = document.createElement('div');
      p.textContent = GlNote.LOST;
      box.append(p, Reopen.button());
      host.appendChild(box);
    });
  },
};
