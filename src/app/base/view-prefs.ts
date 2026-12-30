import { devLog, ignored } from '../../common/ignore';   // 【追加 0.562】
import { isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
// 【追加 0.444】表示の設定: 表示の色 (ViewTheme)・ホイールの向き (WheelZoomDir)・ツールバーの大きさ (ToolbarSize)。
// 選んだものは localStorage に覚える (キーは今までどおり)。0.443 までは 00-prelude.ts にあった。中身は変えずに移し、
// 色を変えたときの一覧の描き直しだけを、shell/start が渡す関数 (ViewTheme.onThemeChange) にした。
// =================================================================================================
// 【新設 v0.89 / 0.116 で 2 色に】右ペインの背景テーマ(白/黒)。
// CAD キャンバス・画像・ギャラリー・PDF の下地を一括で切り替える。
// 選択内容は localStorage に保存し、次回起動時も維持する。
export const ViewTheme = {
  current: 'black',   // 実際に使っている色 (white / black)
  pref: 'black',      // 【追加 0.223】選んだもの (white / black / system)
  KEY: 'edeliv-viewer-theme',
  // 【追加 0.444】色が変わったときに呼ぶ (shell/start が一覧の CAD サムネイルの描き直しを入れる)
  onThemeChange: null as ((theme: string) => void) | null,
  // 【追加 0.223】OS のダーク・ライト。「システム」を選んでいる間だけ使う。
  _mq: null as MediaQueryList | null,
  systemTheme() {   // OS のテーマ (明・暗) を調べる
    try {
      if (!ViewTheme._mq && window.matchMedia) ViewTheme._mq = window.matchMedia('(prefers-color-scheme: dark)');
    } catch (e) { ignored('テーマの見張りが作れなくても表示はできる', e); }
    // 判定できないブラウザでは今までの既定の黒にする
    if (!ViewTheme._mq || ViewTheme._mq.media === 'not all') return 'black';
    return ViewTheme._mq.matches ? 'black' : 'white';
  },
  init() {   // 保存したテーマを読んで当てる
    let t = null;
    try { t = localStorage.getItem(ViewTheme.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    // 【変更 0.116】灰を廃止。過去に灰を保存していた人は黒に寄せる。
    // 【変更 0.224】保存が無いときの既定を黒からシステムに (作者の依頼)
    ViewTheme.apply(t === 'white' || t === 'black' || t === 'system' ? t : 'system', true);
    // 【追加 0.223】開いたまま OS の設定を切り替えたとき、「システム」ならすぐ追従する
    ViewTheme.systemTheme();
    const mq = ViewTheme._mq;
    if (mq) {
      const onChange = () => { if (ViewTheme.pref === 'system') ViewTheme.apply('system', true); };   // OS の明暗が変わったら、「自動」のときだけ画面の色を合わせ直す
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  },
  // 画面の色 (黒・白・システムに合わせる) を当てる (silent でなければ覚える)
  apply(choice: string, silent?: boolean) {
    ViewTheme.pref = choice;
    const theme = choice === 'system' ? ViewTheme.systemTheme() : choice;
    const changed = theme !== ViewTheme.current || document.body.getAttribute('data-theme') !== theme;
    ViewTheme.current = theme;
    document.body.setAttribute('data-theme', theme);
    if (!silent) {
      try { localStorage.setItem(ViewTheme.KEY, choice); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    }
    ['white', 'black', 'system'].forEach(t => {
      const b = document.getElementById('tb-bg-' + t);
      if (b) {
        b.classList.toggle('active', t === choice);
        b.setAttribute('aria-pressed', t === choice ? 'true' : 'false');
      }
    });
    if (!silent) window.currentCadRenderer?.userBackground(theme);   // 図面が背景色を指定していても、押した色にする
    // 【追加 0.223】同じ色のままなら図面・サムネイルは描き直さない
    // (「黒」から、OS がダークの「システム」へ移ったときなど)
    if (!changed) return;
    if (window.currentCadRenderer) window.currentCadRenderer.setTheme(theme);
    // 【追加 0.115】一覧に出ている CAD サムネイルも描き直す。
    // 大きさは変わらないので force を付けないと素通りしてしまう。
    // 写真・PDF はテーマの影響を受けない (紙や写真そのものの色なので、
    // 背景テーマで塗り替えるのはかえって誤り) ため、
    // 描き直し対象は CAD だけでよい。
    // 【変更 0.444】描き直しは、起動のとき shell/start が渡す関数 (onThemeChange) で呼ぶ。0.443 まではここで
    // Gallery.rerenderThumbs(true) を直に呼んでいたので、どのファイルも使う prelude が一覧の部品を読んでいた。
    // 起動時にはまだ一覧が無い。それ以外の失敗も表示を妨げないよう、丸ごと try で囲う。
    try {
      if (ViewTheme.onThemeChange) ViewTheme.onThemeChange(theme);
    } catch (e) { devLog('ViewTheme.onThemeChange', e); }   // 起動時にはまだ一覧が無い。それ以外の失敗も表示を妨げない。
  }
};
// =================================================================================================
// 【追加 0.123】ホイールでの拡大縮小の向き。
//
// 図面・写真の拡大縮小はホイールの deltaY < 0 (奥へ回す) を「拡大」と
// 決め打ちにしていたが、この向きをどちらに感じるかは人によって違う
// (マウス/トラックパッドの「スクロール方向を逆にする」設定を入れている
// 人は、通常のスクロールだけでなくホイールでの拡大縮小も逆に感じる)。
// ここを固定にせず、ツールバーのボタンで反転できるようにする。
// 選択内容は ViewTheme と同じく localStorage に保存し、次回起動時も
// 維持する。
export const WheelZoomDir = {
  current: 'normal', // 'normal' = 奥へ回すと拡大 / 'reversed' = 手前へ回すと拡大
  KEY: 'edeliv-viewer-wheel-zoom-dir',
  init() {   // 保存した向きを読んで当てる
    let v = null;
    try { v = localStorage.getItem(WheelZoomDir.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    WheelZoomDir.apply(v === 'reversed' ? 'reversed' : 'normal', true);
  },
  // ホイールで拡大縮小する向きを当てる (silent でなければ覚える)
  apply(dir: string, silent?: boolean) {
    WheelZoomDir.current = dir;
    if (!silent) {
      try { localStorage.setItem(WheelZoomDir.KEY, dir); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    }
    const b = document.getElementById('tb-wheel-zoom-dir');
    if (b) {
      b.classList.toggle('active', dir === 'reversed');
      // 【変更 0.127】.active のハイライトと吹き出しの文言だけでは
      // 状態がひと目で分かりにくいため、アイコン自体も向きに応じて
      // 変える(⇈ = 奥へ回すと拡大 / ⇊ = 手前へ回すと拡大)。
      // 【変更 0.211】設定の中に移したので、向きを文でも書く (UI洗練化提案_0209 の 8)
      b.textContent = dir === 'reversed' ? '⇊ 手前へ回すと拡大' : '⇈ 奥へ回すと拡大';
      b.title = dir === 'reversed'
        ? 'ホイールでの拡大縮小: 手前へ回すと拡大・奥へ回すと縮小 (クリックで元に戻す)'
        : 'ホイールでの拡大縮小: 奥へ回すと拡大・手前へ回すと縮小 (クリックで反転)';
    }
  },
  toggle() {   // ホイールの向きを逆にする
    WheelZoomDir.apply(WheelZoomDir.current === 'reversed' ? 'normal' : 'reversed');
  },
  // deltaY の符号から「今回のホイール操作が拡大方向かどうか」を返す。
  // 向きを反転していれば判定も反転させる。
  isZoomIn(deltaY: number) {
    const wheelAway = deltaY < 0; // 奥へ回す(一般的な意味での「上」)
    return WheelZoomDir.current === 'reversed' ? !wheelAway : wheelAway;
  }
};
// =================================================================================================
// 【追加 0.549】画面の文字の大きさ (改良案 U12)。小・中・大。中が今までの見た目。図面や文書の中身は変えない (それぞれの拡大縮小がある)。
// ツリー・下の状態表示などは CSS の zoom (--ui-text)、ツールバーと操作盤は --tb-scale に掛ける。選んだ値は次回も使う
export const UiText = {
  current: 'mid',
  KEY: 'edeliv-viewer-ui-text',
  SCALES: { small: 0.9, mid: 1, large: 1.15 } as Record<string, number>,
  scale() { return UiText.SCALES[UiText.current] || 1; },   // 文字の倍率
  init() {   // 保存した文字の大きさを読んで当てる
    let v = null;
    try { v = localStorage.getItem(UiText.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    UiText.apply(v || 'mid', true);
  },
  apply(name: string, silent?: boolean) {   // 文字の大きさを替えて保存する
    if (!Object.hasOwn(UiText.SCALES, name)) name = 'mid';
    const changed = name !== UiText.current;
    UiText.current = name;
    document.documentElement.style.setProperty('--ui-text', String(UiText.scale()));
    ToolbarSize.setScale();
    const sel = document.getElementById('set-ui-text') as HTMLSelectElement | null;
    if (sel) sel.value = name;
    if (!silent) {
      try { localStorage.setItem(UiText.KEY, name); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    }
    if (changed && !silent) window.dispatchEvent(new Event('resize'));
  }
};
// 【追加 0.172】上部ツールパレットの大きさ。
//
// ツールパレットの寸法は px で決めているので、高解像度の画面では小さく
// 見える。ブラウザの拡大 (Ctrl + ＋) では画面全体が大きくなり、図面や
// 写真を見る場所が狭くなるので、ツールパレットだけを 80〜250% で大きく
// できるようにする。倍率は CSS 変数 --tb-scale として #toolbar に入れ、
// 寸法の掛け算は CSS 側で行う ([CSS] 1b を参照)。
// 選択内容は ViewTheme と同じく localStorage に保存し、次回起動時も
// 維持する。
export const ToolbarSize = {
  current: 100,
  KEY: 'edeliv-viewer-toolbar-size',
  STEPS: [80, 90, 100, 110, 125, 150, 175, 200, 250], // 選べる大きさ (%)。HTML の #sb-toolbar-size と同じ
  init() {   // 保存したツールバーの大きさを読んで当てる
    let v = null;
    try { v = localStorage.getItem(ToolbarSize.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    // 【変更 0.224】まだ選んでいなければ、指で操作する画面でも 100% から始める
    // (0.194〜0.223 は指の画面だけ 125% にしていた。作者の依頼で既定を揃えた)
    ToolbarSize.apply(ToolbarSize.nearest(v), true);
  },
  // 保存してある値を、いちばん近い選択肢に合わせる。file:// で開くと、
  // 同じ名前で保存する別の版 (Codex 版は 75〜250% を 5% 刻み) と保存先を
  // 分け合うので、選択肢に無い値も入りうる。数でないもの・範囲から大きく
  // 外れたものは 100%。
  nearest(v: string | number | null) {
    const n = (v === null || v === '') ? NaN : Number(v);
    if (!Number.isFinite(n) || n < 50 || n > 300) return 100;
    return ToolbarSize.STEPS.reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a);
  },
  // 【追加 0.549】ボタンの大きさ × 文字の大きさ
  scale() { return ToolbarSize.current / 100 * UiText.scale(); },
  setScale() {   // ツールバーなどの倍率を画面に当てる
    const tb = document.getElementById('toolbar');
    if (tb) tb.style.setProperty('--tb-scale', String(ToolbarSize.scale()));
    // 【追加 0.194】右下の操作盤・設定・パンくずも同じ大きさにする
    document.documentElement.style.setProperty('--tb-scale', String(ToolbarSize.scale()));
  },
  apply(pct: number, silent?: boolean) {   // ツールバーの大きさを替えて保存する
    if (!ToolbarSize.STEPS.includes(pct)) pct = 100;
    const changed = pct !== ToolbarSize.current;
    ToolbarSize.current = pct;
    ToolbarSize.setScale();
    const sel = document.getElementById('sb-toolbar-size') as HTMLSelectElement;
    if (sel) sel.value = String(pct);
    if (!silent) {
      try { localStorage.setItem(ToolbarSize.KEY, String(pct)); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    }
    // ツールパレットの高さが変わると、その下の作業領域の高さも変わる。
    // 図面・ツリー・関連の帯は窓の大きさの変化 (resize) で測り直すので、
    // 同じ合図を送る (窓の大きさそのものは変わらない)。
    if (changed && !silent) window.dispatchEvent(new Event('resize'));
  }
};
// =================================================================================================
// 【追加 0.802】画像は常に自前で表示する (既定はオフ = ブラウザが表示できる形式はブラウザに任せる。formats/image/native-img)。
// オンにすると、JPEG XL・JPEG XR・JPEG 2000・TIFF は判定もせずに今までの自前の道で出す。次に開いた画像から効く
export const ImgSelf = {
  current: false,
  KEY: 'edeliv-viewer-img-self',
  init() {   // 保存した設定を読む
    let v = null;
    try { v = localStorage.getItem(ImgSelf.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    ImgSelf.current = v === '1';
  },
  apply(on: boolean) {   // 設定を替えて保存し、設定の欄も合わせる
    ImgSelf.current = !!on;
    try { localStorage.setItem(ImgSelf.KEY, on ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    const box = document.getElementById('set-img-self') as HTMLInputElement | null;
    if (box) box.checked = ImgSelf.current;
  }
};
// =================================================================================================
// 【追加 0.914】ツリーの行にポインタを乗せたときの属性の吹き出し (shell/start の initTooltip) を出すか。既定は出す (0.913 までと同じ)。
// 出さないにしても、選んだファイルの属性は今までどおり属性の欄で見られる。作者の依頼
// 【変更 0.915】右の一覧のサムネイルにも同じ吹き出しを出すようにし (GalleryTip)、ツリーと別に切り替えられるようにした。
// 作りは同じなので、どちらも tipPref で作る
// 【変更 0.916】既定を、ツリーの行は出さない・右の一覧のサムネイルは出すにした (作者の依頼)。保存してある選択はそのまま使う
// 【変更 0.917】右の一覧のサムネイルも既定は出さないにした (作者の依頼)
export type TipPref = {
  current: boolean; KEY: string; boxId: string;
  onOff: (() => void) | null;   // 出さないにしたとき、いま出ている吹き出しを消す (shell/start が渡す)
  init(): void; apply(on: boolean): void;
};
// オン・オフの設定 1 つ (覚える鍵・設定の欄の箱) を作る
function tipPref(KEY: string, boxId: string, def: boolean): TipPref {
  const p: TipPref = {
    current: def,
    KEY,
    boxId,
    onOff: null,
    init() {   // 保存した設定を読む
      let v = null;
      try { v = localStorage.getItem(p.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
      p.current = v === '1' ? true : v === '0' ? false : def;   // 【変更 0.916】保存が無ければ既定 (def)
    },
    apply(on: boolean) {   // 設定を替えて保存し、設定の欄も合わせる
      p.current = !!on;
      try { localStorage.setItem(p.KEY, on ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
      const box = document.getElementById(p.boxId) as HTMLInputElement | null;
      if (box) box.checked = p.current;
      if (!p.current) {
        try {
          if (p.onOff) p.onOff();
        } catch (e) { devLog(p.KEY + ' onOff', e); }
      }
    }
  };
  return p;
}
export const TreeTip = tipPref('edeliv-viewer-tree-tip', 'set-tree-tip', false);   // 【変更 0.916】既定は出さない
export const GalleryTip = tipPref('edeliv-viewer-gallery-tip', 'set-gallery-tip', false);   // 【追加 0.915】【変更 0.917】既定は出さない
// 【追加 0.929】起動画面の「最近開いた成果品」を残すか (作者の決定で既定はオン)。オフにしたときは onOff で今までの分も消す (shell/recent-open)
export const RecentPref = tipPref('edeliv-viewer-recent', 'set-recent', true);
// 【追加 0.3405】JWW の埋め込み文字 (%f・$J・%SS など) を置き換えて描くか。既定はオフ (Jw_cad の既定と同じに、書いたまま描く)。
//   オンにすると画面と印刷の両方で置き換える (cad-engine/jww-embed.ts)
export const JwwEmbed = tipPref('edeliv-viewer-jww-embed', 'set-jww-embed', false);
// =================================================================================================
// 【追加 0.758】JWW の線の色。既定 (print) は印刷向けの色 (線色 1〜7 は黒、8 は灰、9 は薄灰) で、白い地で読みやすい。
// screen にすると、図面の見出しにある jw_cad の画面表示色 (線色 1 水色・3 緑・5 紫…、ソリッドの任意色) で描く。
// 画面にも印刷にも効く (印刷は同じ描き方を使う。印刷の「白黒」を選べば白黒のまま)。SXF の拡張線色 (100 以上) はどちらでも図面の色。
// 【変更 0.933】既定を screen (jw_cad の画面の色) にした (作者の依頼。0.758〜0.932 は print)。保存してある選択はそのまま使う。
// 「すべて初期値に戻す」で保存を消したときも screen になる
export const JwwColor = {
  current: 'screen',
  KEY: 'edeliv-viewer-jww-color',
  // 変わったときに呼ぶ (shell/start が一覧の CAD サムネイルの描き直しを入れる)
  onChange: null as (() => void) | null,
  init() {   // 保存した JWW の色の設定を読む
    let v = null;
    try { v = localStorage.getItem(JwwColor.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    JwwColor.current = v === 'print' ? 'print' : 'screen';   // 【変更 0.933】保存が無ければ screen
  },
  apply(v: string) {   // JWW の色を画面の色・印刷の色で替える
    const next = v === 'print' ? 'print' : 'screen';
    if (next === JwwColor.current) return;
    JwwColor.current = next;
    try { localStorage.setItem(JwwColor.KEY, next); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    const sel = document.getElementById('set-jww-color') as HTMLSelectElement | null;
    if (sel) sel.value = next;
    if (window.currentCadRenderer) window.currentCadRenderer.setTheme(window.currentCadRenderer.theme);
    try {
      if (JwwColor.onChange) JwwColor.onChange();
    } catch (e) { devLog('JwwColor.onChange', e); }
  }
};
// =================================================================================================
// 【追加 0.10742】図面の描き方 (作者の依頼 2026-12-19「設定で選べるのはいい」)。auto (既定) は使えれば GPU (WebGL2)、無ければ canvas。
// webgl2 は GPU を使う (使えないときは canvas)。canvas は GPU を使わない (表示が崩れる・遅いときの逃げ道)。
// 【追加 0.10743】webgpu は WebGPU で描く (準備ができるまでと、使えないときは WebGL2)。
// 【変更 0.10744】自動も WebGPU → WebGL2 → canvas の順に使える物で描く (作者の決定 2026-12-19「フォールバックができるなら既定は WebGPU」)
export const DrawEngine = {
  current: 'auto' as 'auto' | 'webgpu' | 'webgl2' | 'canvas',
  KEY: 'edeliv-viewer-draw-engine',
  init() {   // 保存した描画の方式を読む
    let v = null;
    try { v = localStorage.getItem(DrawEngine.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    DrawEngine.current = v === 'webgpu' || v === 'webgl2' || v === 'canvas' ? v : 'auto';
  },
  apply(v: string) {   // 描画の方式を替える
    const next = v === 'webgpu' || v === 'webgl2' || v === 'canvas' ? v : 'auto';
    if (next === DrawEngine.current) return;
    DrawEngine.current = next;
    try { localStorage.setItem(DrawEngine.KEY, next); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    const sel = document.getElementById('set-draw-engine') as HTMLSelectElement | null;
    if (sel) sel.value = next;
    if (window.currentCadRenderer) window.currentCadRenderer.setTheme(window.currentCadRenderer.theme);
  }
};
// =================================================================================================
// 【追加 0.918】標準PDF (ブラウザ内蔵の PDF ビューワー) のツールバーを出すか (作者の依頼)。既定は出さない。
// ツールバーには手書き・強調表示・テキストの追加などの書き込みのボタンがある。Qolédé はファイルの写し (blob) を見せているので、
// 書き込んでも元のファイルは変わらず、残すには別のファイルとして保存するしかない。紛らわしいので既定では隠す。
// ページの側から消せるのはツールバー全体 (URL の末尾の #toolbar=0) だけで、倍率・ページ番号・保存・印刷のボタンも一緒に消える。
// Ctrl+ホイールの拡大・Ctrl+F の検索などのキー操作や、ブラウザによっては右クリックからの書き込みは止められない
export const NativePdfBar = {
  current: false,
  KEY: 'edeliv-pdf-native-toolbar',
  boxId: 'set-pdf-toolbar',
  // 変わったときに呼ぶ (shell/touch-ui が、いま出ている標準PDFを読み直す)
  onChange: null as (() => void) | null,
  init() {   // 保存した設定を読む
    let v = null;
    try { v = localStorage.getItem(NativePdfBar.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    NativePdfBar.current = v === '1';
  },
  apply(on: boolean) {   // 設定を替え、設定の欄も合わせる
    const next = !!on;
    const box = document.getElementById(NativePdfBar.boxId) as HTMLInputElement | null;
    if (box) box.checked = next;
    if (next === NativePdfBar.current) return;
    NativePdfBar.current = next;
    try { localStorage.setItem(NativePdfBar.KEY, next ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    try {
      if (NativePdfBar.onChange) NativePdfBar.onChange();
    } catch (e) { devLog('NativePdfBar.onChange', e); }
  },
  // 【追加 0.938】標準PDFのツールバーが実際に出ているか。Firefox の PDF ビューワーは #toolbar=0 を読まないので、設定にかかわらず出る (Fable レビュー B5)
  shown(): boolean { return NativePdfBar.current || InitialFit.isFirefox(); },
  // 標準PDFの iframe に入れる URL。隠すときは末尾に #toolbar=0 を付ける (Chrome・Edge の PDF ビューワーが読む)
  // 【変更 0.921】最初の倍率・合わせ方 (InitialFit) も同じ末尾に & でつなぐ
  // fit は開き方 (呼ぶ側が 1 ページ目の大きさから決めたもの)。省くと、大きさが分からないときの開き方
  url(base: string, fit?: string) {
    if (!base) return base;
    const parts = [NativePdfBar.current ? '' : 'toolbar=0', fit === undefined ? InitialFit.nativeParam() : fit].filter(x => x);
    return parts.length ? base + '#' + parts.join('&') : base;
  }
};
// =================================================================================================
// 【追加 0.921】ファイルを開いたときの最初の倍率・合わせ方 (作者の依頼)。既定は「全体に合わせる」(縦横フィット)。
//   'both' 全体に合わせる / 'width' 幅に合わせる / 'height' 高さに合わせる / '1' 100% (等倍) /
//   'auto' 自動 (0.920 までと同じ: PDF・TIFF は文書なら幅、縦長の画面なら幅、ほかは全体。Word などは 1 ページ全体) /
//   'keep' 前のファイルを引き継ぐ (作者の依頼)。前のファイルが全体・幅・高さに合わせていたら同じ合わせ方で開く。手で拡大縮小していたら、
//          同じ種類 (写真・画像 / TIFF / PDF / 図面 / 文書) のときだけ同じ倍率で開き、種類が違えば全体。最初のファイルも全体。
//          引き継ぐのはこの閲覧の間だけ (開き直すと全体から)。対象外の種類 (表・テキストなど) と標準PDFを見ている間は、その前の倍率を覚えたまま
// 効くのは、写真・画像・TIFF・PDF (PDFium と標準PDF)・図面 (SXF・DXF・DWG・JWW)・用紙のある文書 (Word・PowerPoint・一太郎など)。
// 表 (Excel・CSV)・テキスト・LandXML の図・地図・点群・IFC は対象外 (今までどおり)。図面の 100% は図面の 1 単位を 1 画素で出すだけで
// 意味が無いので全体にする。開いたあとに操作盤や倍率メニューで変えたものは、そのファイルの間だけ (次のファイルはまたこの設定で開く)
export type InitialFitMode = 'kind' | 'both' | 'width' | 'height' | '1' | 'auto' | 'keep';
export const INITIAL_FIT_CHOICES: [InitialFitMode, string][] = [
  // 【追加 0.978】種類で選ぶ (既定)。写真・画像・TIFF・図面は全体、Word・PowerPoint などの文書は幅、PDF は自動と同じ (A4 縦などの文書は幅、図面の PDF は全体)。
  // 0.921〜0.977 の既定の全体では、横長の画面で Word の A4 縦が 6 割ほどに縮み、本文が読めなかった (UIUX改良案 5)
  ['kind', '種類で選ぶ (写真・図面は全体、文書は幅)'],
  ['both', '全体に合わせる (縦横フィット)'], ['width', '幅に合わせる'], ['height', '高さに合わせる'],
  ['1', '100% (等倍)'], ['keep', '前のファイルを引き継ぐ'], ['auto', '自動 (種類と画面の向きで選ぶ)']];
export const InitialFit = {
  current: 'kind' as InitialFitMode,   // 【変更 0.978】既定を全体から「種類で選ぶ」に (保存した選択はそのまま)
  KEY: 'edeliv-view-initial-fit',
  selId: 'set-initial-fit',
  norm(v: string | null): InitialFitMode {   // 知らない値を既定にそろえる
    return v === 'both' || v === 'width' || v === 'height' || v === '1' || v === 'auto' || v === 'keep' ? v : 'kind';
  },
  init() {   // 保存した最初の大きさの設定を読む
    let v = null;
    try { v = localStorage.getItem(InitialFit.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    InitialFit.current = InitialFit.norm(v);
  },
  apply(v: string) {   // 最初の大きさを替え、設定の欄も合わせる
    const next = InitialFit.norm(v);
    const sel = document.getElementById(InitialFit.selId) as HTMLSelectElement | null;
    if (sel) sel.value = next;
    if (next === InitialFit.current) return;
    InitialFit.current = next;
    try { localStorage.setItem(InitialFit.KEY, next); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
  },
  // 【追加 0.921】前のファイルの見え方 (keep のときに使う)。kind は 'image' | 'tiff' | 'pdf' | 'cad' | 'office'。
  // mode は合わせ方 (手で拡大縮小していれば null)、scale は操作盤の倍率 (図面は全体を 1 とした割合)
  last: null as { kind: string; mode: string | null; scale: number } | null,
  // 表示を替える前に呼ぶ (shell/show-preview)。今の見え方を返す関数は shell/start が入れる (shell/touch-ui の zoomState から作る)
  snapshot: null as (() => { kind: string; mode: string | null; scale: number } | null) | null,
  capture() {   // 今の表示の大きさを控える (次のファイルに引き継ぐため)
    if (!InitialFit.snapshot) return;
    let z = null;
    try { z = InitialFit.snapshot(); } catch (e) { devLog('InitialFit.snapshot', e); }
    if (z && Number.isFinite(z.scale) && z.scale > 0) InitialFit.last = z;
  },
  // 【追加 0.938】写真・画像の欄で描くファイルの、引き継ぎの種類。TIFF は同梱の部品 (PDFium) で描くときと同じ 'tiff' にする (923-04)。
  // どちらの描き方も倍率は「画像の 1 画素あたりの画面の画素」(TIFF を包んだ PDF は 1 画素 = 1 pt) なので、そのまま引き継げる
  imageKind(name: string | null | undefined): string {
    return isTiffRouteName(name) ? 'tiff' : 'image';
  },
    // 種類 kind のファイルを開くときの合わせ方。'scale' のときは scale (操作盤の倍率) で開く。keep 以外は選んだものそのまま
  pick(kind: string): { mode: Exclude<InitialFitMode, 'keep' | 'kind'> | 'scale'; scale: number } {
    const m = InitialFit.current;
    // 【追加 0.978】種類で選ぶ: 文書 (office) は幅、PDF は自動 (ページの形と操作のモードで決める)、ほか (写真・画像・TIFF・図面) は全体
    if (m === 'kind') return { mode: kind === 'office' ? 'width' : kind === 'pdf' ? 'auto' : 'both', scale: 1 };
    if (m !== 'keep') return { mode: m, scale: 1 };
    const l = InitialFit.last;
    if (!l) return { mode: 'both', scale: 1 };
    if (l.mode === 'both' || l.mode === 'width' || l.mode === 'height') return { mode: l.mode, scale: 1 };
    // 【修正 0.939】写真 ('image') と TIFF ('tiff') は同じ仲間として引き継ぐ (Fable レビュー C3)。倍率の基準はどちらも「画像の 1 画素あたりの
    // 画面の画素」。0.938 で写真の欄の TIFF を 'tiff' にしたとき、TIFF と JPEG・PNG の間で倍率が引き継がれなくなっていた
    const fam = (k: string) => k === 'tiff' ? 'image' : k;
    if (fam(l.kind) === fam(kind)) return { mode: 'scale', scale: l.scale };
    return { mode: 'both', scale: 1 };
  },
  // 図面に使う合わせ方 (100% と自動は全体)。scale は全体を 1 とした割合 (keep で手で拡大していた図面から図面へ移るとき)
  cad(): { mode: 'both' | 'width' | 'height'; rel: number } {
    const p = InitialFit.pick('cad');
    if (p.mode === 'scale') return { mode: 'both', rel: p.scale };
    return { mode: p.mode === 'width' || p.mode === 'height' ? p.mode : 'both', rel: 1 };
  },
  // 標準PDFの URL の末尾に足す開き方 (Chrome・Edge の PDF ビューワーが読む。自動のときは足さない)
  // 【変更 0.921】Edge は #view=Fit を読まない (作者が実物の Edge で確かめた。FitH・FitV は効く)。そこで「全体」は、
  // 1 ページ目の大きさ (page、pt) と表示の枠の大きさ (frameW・frameH) を比べ、ページの方が横長なら幅 (FitH)、
  // そうでなければ高さ (FitV) に合わせる。どちらかが分からないときは高さ (多くの成果品の文書は A4 縦のため)
  // 【追加 0.921】Firefox の PDF ビューワー (pdf.js) は #view= を読まず、#zoom=page-fit・page-width・page-height・数を読む (作者が実物の Firefox で確かめた。
  // #toolbar=0 も読まない)。Firefox のときはこちらを付ける
  isFirefox: () => { try { return /Firefox\//.test(navigator.userAgent); } catch (e) { ignored('分からなければ Chrome・Edge として扱う', e); return false; } },
  nativeParam(page: { w: number; h: number } | null = null, frameW = 0, frameH = 0): string {
    const p = InitialFit.pick('pdf');
    // 【追加 0.921】keep で前が手で拡大した見え方のときは全体 (標準PDFの倍率は PDFium の倍率と基準が違うため)
    let m: string = p.mode === 'scale' ? 'both' : p.mode;
    // 【追加 0.978】種類で選ぶ: 縦長のページ (A4 縦などの文書) は幅、横長のページ (図面) は全体。大きさが分からなければ幅 (多くの文書は A4 縦)
    if (InitialFit.current === 'kind') m = page && page.w > 0 && page.h > 0 && page.w > page.h ? 'both' : 'width';
    if (InitialFit.isFirefox()) return m === 'both' ? 'zoom=page-fit' : m === 'width' ? 'zoom=page-width' : m === 'height' ? 'zoom=page-height' : m === '1' ? 'zoom=100' : '';
    if (m === 'both') return page && frameW > 0 && frameH > 0 && page.w / page.h > frameW / frameH ? 'view=FitH' : 'view=FitV';
    return m === 'width' ? 'view=FitH' : m === 'height' ? 'view=FitV' : m === '1' ? 'zoom=100' : '';
  }
};
// =================================================================================================
// 【追加 0.978】表示の枠 (pane) のうち、上下に浮かぶ部品 (操作盤・ページの帯・文字の帯・参考図の帯) に覆われている高さ。
// 写真・図面・PDF を「全体」「高さ」で合わせるときは、この分を除いた範囲に合わせる。0.977 までは枠いっぱいに合わせたので、
// 写真の下にある黒板や図面の表題欄が操作盤の裏に隠れた (UIUX改良案 1)。属性・レイヤのパネルは利用者が開け閉めするので数えない。
// 部品の上下の中心が枠の下半分にあれば下から、上半分にあれば上から覆うと見る。どちらも枠の高さの 35% までにする
export const FitInsets = {
  IDS: ['view-dock', 'page-bar', 'text-tools', 'floating-ref-container'],
  GAP: 6,
  of(pane: Element | null | undefined): { top: number; bottom: number } {   // pane の上下で、重なる部品に隠れる高さ
    const z = { top: 0, bottom: 0 };
    if (!pane || typeof document === 'undefined' || typeof pane.getBoundingClientRect !== 'function') return z;
    const pr = pane.getBoundingClientRect();
    if (!(pr.width > 0 && pr.height > 0)) return z;
    for (const id of FitInsets.IDS) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      let cs: CSSStyleDeclaration | null = null;
      try { cs = getComputedStyle(el); } catch (e) { ignored('測れない部品は数えない', e); continue; }
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      if (r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom) continue;
      if ((r.top + r.bottom) / 2 > pr.top + pr.height / 2) z.bottom = Math.max(z.bottom, pr.bottom - r.top + FitInsets.GAP);
      else z.top = Math.max(z.top, r.bottom - pr.top + FitInsets.GAP);
    }
    const cap = pr.height * 0.35;
    z.top = Math.max(0, Math.min(z.top, cap));
    z.bottom = Math.max(0, Math.min(z.bottom, cap));
    return z;
  },
  // 覆う部品の大きさ・位置・出し入れが変わったら cb を呼ぶ (1 コマにまとめる)。写真・図面・PDF が「全体」に合わせ直すのに使う
  _cbs: [] as (() => void)[],
  _on: false,
  _raf: 0,
  watch(cb: () => void) {   // 隠れる高さが変わったときに呼ぶ関数を足す
    FitInsets._cbs.push(cb);
  },
  // 見張りを始める (部品が画面にできてから。ImageView.init が呼ぶ)
  start() {
    if (FitInsets._on || typeof document === 'undefined') return;
    FitInsets._on = true;
    const fire = () => {   // 次の描画の番にまとめて 1 回だけ知らせる
      if (FitInsets._raf) return;
      FitInsets._raf = requestAnimationFrame(() => {
        FitInsets._raf = 0;
        for (const f of FitInsets._cbs) { try { f(); } catch (e) { devLog('FitInsets.watch', e); } }
      });
    };
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fire) : null;
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(fire) : null;
    for (const id of FitInsets.IDS) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (ro) ro.observe(el);
      if (mo) mo.observe(el, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    }
  }
};
// =================================================================================================
// 【追加 0.917】このブラウザに保存した設定を、すべて初期値に戻す (作者の依頼)。⚙ の下端の「すべて初期値に戻す」から呼ぶ。
// Qolédé が localStorage に書くキーは、どれも PREFS_PREFIX で始まる (⚙ の各行のほか、ツリーの幅・一覧の列数・印刷の設定・
// 分類／フォルダ・ファイルの順序・PDF の表示方式など)。それを全部消す。ほかのキーには触らない。消したキーの数を返す。
// 画面への反映は、呼んだ側が開き直して行う (各部品の init が、保存の無い状態の初期値を使う)
const PREFS_PREFIX = 'edeliv-';
// 覚えた設定 (edeliv- で始まるもの) を全部消し、消した数を返す
export function clearSavedPrefs(store: Storage | null = null): number {
  let st: Storage | null = store;
  try { if (!st) st = window.localStorage; } catch (e) { ignored('保存先を開けなければ消すものも無い', e); }
  if (!st) return 0;
  const keys: string[] = [];
  try {
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k.startsWith(PREFS_PREFIX)) keys.push(k);
    }
  } catch (e) { ignored('一覧を読めなければ消せない', e); }
  let n = 0;
  for (const k of keys) {
    try { st.removeItem(k); n++; } catch (e) { ignored('消せないキーは残す', e); }
  }
  return n;
}
