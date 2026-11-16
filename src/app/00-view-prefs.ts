import { devLog, ignored } from '../common/ignore';   // 【追加 0.562】
// 【追加 0.444】表示の設定: 表示の色 (ViewTheme)・ホイールの向き (WheelZoomDir)・ツールバーの大きさ (ToolbarSize)。
// 選んだものは localStorage に覚える (キーは今までどおり)。0.443 までは 00-prelude.ts にあった。中身は変えずに移し、
// 色を変えたときの一覧の描き直しだけを、23-start が渡す関数 (ViewTheme.onThemeChange) にした。
// =================================================================================================
// 【新設 v0.89 / 0.116 で 2 色に】右ペインの背景テーマ(白/黒)。
// CAD キャンバス・画像・ギャラリー・PDF の下地を一括で切り替える。
// 選択内容は localStorage に保存し、次回起動時も維持する。
export const ViewTheme = {
  current: 'black',   // 実際に使っている色 (white / black)
  pref: 'black',      // 【追加 0.223】選んだもの (white / black / system)
  KEY: 'edeliv-viewer-theme',
  // 【追加 0.444】色が変わったときに呼ぶ (23-start が一覧の CAD サムネイルの描き直しを入れる)
  onThemeChange: null as ((theme: string) => void) | null,
  // 【追加 0.223】OS のダーク・ライト。「システム」を選んでいる間だけ使う。
  _mq: null as MediaQueryList | null,
  systemTheme() {
    try {
      if (!ViewTheme._mq && window.matchMedia) ViewTheme._mq = window.matchMedia('(prefers-color-scheme: dark)');
    } catch (e) { ignored('テーマの見張りが作れなくても表示はできる', e); }
    // 判定できないブラウザでは今までの既定の黒にする
    if (!ViewTheme._mq || ViewTheme._mq.media === 'not all') return 'black';
    return ViewTheme._mq.matches ? 'black' : 'white';
  },
  init() {
    let t = null;
    try { t = localStorage.getItem(ViewTheme.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    // 【変更 0.116】灰を廃止。過去に灰を保存していた人は黒に寄せる。
    // 【変更 0.224】保存が無いときの既定を黒からシステムに (作者の依頼)
    ViewTheme.apply(t === 'white' || t === 'black' || t === 'system' ? t : 'system', true);
    // 【追加 0.223】開いたまま OS の設定を切り替えたとき、「システム」ならすぐ追従する
    ViewTheme.systemTheme();
    const mq = ViewTheme._mq;
    if (mq) {
      const onChange = () => { if (ViewTheme.pref === 'system') ViewTheme.apply('system', true); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  },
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
    // 【追加 0.223】同じ色のままなら図面・サムネイルは描き直さない
    // (「黒」から、OS がダークの「システム」へ移ったときなど)
    if (!changed) return;
    if (window.currentCadRenderer) window.currentCadRenderer.setTheme(theme);
    // 【追加 0.115】一覧に出ている CAD サムネイルも描き直す。
    // 大きさは変わらないので force を付けないと素通りしてしまう。
    // 写真・PDF はテーマの影響を受けない (紙や写真そのものの色なので、
    // 背景テーマで塗り替えるのはかえって誤り) ため、
    // 描き直し対象は CAD だけでよい。
    // 【変更 0.444】描き直しは、起動のとき 23-start が渡す関数 (onThemeChange) で呼ぶ。0.443 まではここで
    // Gallery.rerenderThumbs(true) を直に呼んでいたので、どのファイルも使う 00-prelude が一覧の部品を読んでいた。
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
  init() {
    let v = null;
    try { v = localStorage.getItem(WheelZoomDir.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    WheelZoomDir.apply(v === 'reversed' ? 'reversed' : 'normal', true);
  },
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
  toggle() {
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
// 【追加 0.172】上部ツールパレットの大きさ。
//
// ツールパレットの寸法は px で決めているので、高解像度の画面では小さく
// 見える。ブラウザの拡大 (Ctrl + ＋) では画面全体が大きくなり、図面や
// 写真を見る場所が狭くなるので、ツールパレットだけを 80〜250% で大きく
// できるようにする。倍率は CSS 変数 --tb-scale として #toolbar に入れ、
// 寸法の掛け算は CSS 側で行う ([CSS] 1b を参照)。
// 選択内容は ViewTheme と同じく localStorage に保存し、次回起動時も
// 維持する。
// 【追加 0.549】画面の文字の大きさ (改良案 U12)。小・中・大。中が今までの見た目。図面や文書の中身は変えない (それぞれの拡大縮小がある)。
// ツリー・下の状態表示などは CSS の zoom (--ui-text)、ツールバーと操作盤は --tb-scale に掛ける。選んだ値は次回も使う
export const UiText = {
  current: 'mid',
  KEY: 'edeliv-viewer-ui-text',
  SCALES: <Record<string, number>>{ small: 0.9, mid: 1, large: 1.15 },
  scale() { return UiText.SCALES[UiText.current] || 1; },
  init() {
    let v = null;
    try { v = localStorage.getItem(UiText.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    UiText.apply(v || 'mid', true);
  },
  apply(name: string, silent?: boolean) {
    if (!Object.prototype.hasOwnProperty.call(UiText.SCALES, name)) name = 'mid';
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
export const ToolbarSize = {
  current: 100,
  KEY: 'edeliv-viewer-toolbar-size',
  STEPS: [80, 90, 100, 110, 125, 150, 175, 200, 250], // 選べる大きさ (%)。HTML の #sb-toolbar-size と同じ
  init() {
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
    if (!isFinite(n) || n < 50 || n > 300) return 100;
    return ToolbarSize.STEPS.reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a);
  },
  // 【追加 0.549】ボタンの大きさ × 文字の大きさ
  scale() { return ToolbarSize.current / 100 * UiText.scale(); },
  setScale() {
    const tb = document.getElementById('toolbar');
    if (tb) tb.style.setProperty('--tb-scale', String(ToolbarSize.scale()));
    // 【追加 0.194】右下の操作盤・設定・パンくずも同じ大きさにする
    document.documentElement.style.setProperty('--tb-scale', String(ToolbarSize.scale()));
  },
  apply(pct: number, silent?: boolean) {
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
// 【追加 0.802】画像は常に自前で表示する (既定はオフ = ブラウザが表示できる形式はブラウザに任せる。44-native-img)。
// オンにすると、JPEG XL・JPEG XR・JPEG 2000・TIFF は判定もせずに今までの自前の道で出す。次に開いた画像から効く
export const ImgSelf = {
  current: false,
  KEY: 'edeliv-viewer-img-self',
  init() {
    let v = null;
    try { v = localStorage.getItem(ImgSelf.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    ImgSelf.current = v === '1';
  },
  apply(on: boolean) {
    ImgSelf.current = !!on;
    try { localStorage.setItem(ImgSelf.KEY, on ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    const box = document.getElementById('set-img-self') as HTMLInputElement | null;
    if (box) box.checked = ImgSelf.current;
  }
};
// =================================================================================================
// 【追加 0.758】JWW の線の色。既定 (print) は印刷向けの色 (線色 1〜7 は黒、8 は灰、9 は薄灰) で、白い地で読みやすい。
// screen にすると、図面の見出しにある jw_cad の画面表示色 (線色 1 水色・3 緑・5 紫…、ソリッドの任意色) で描く。
// 画面にも印刷にも効く (印刷は同じ描き方を使う。印刷の「白黒」を選べば白黒のまま)。SXF の拡張線色 (100 以上) はどちらでも図面の色。
export const JwwColor = {
  current: 'print',
  KEY: 'edeliv-viewer-jww-color',
  // 変わったときに呼ぶ (23-start が一覧の CAD サムネイルの描き直しを入れる)
  onChange: null as (() => void) | null,
  init() {
    let v = null;
    try { v = localStorage.getItem(JwwColor.KEY); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    JwwColor.current = v === 'screen' ? 'screen' : 'print';
  },
  apply(v: string) {
    const next = v === 'screen' ? 'screen' : 'print';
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
