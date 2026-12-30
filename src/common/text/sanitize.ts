// 【変更 0.302】サニタイザは、HTML の中のクラシックなスクリプトから、本体の入口が読むモジュールにした。中身 (window に窓口を作る即時実行関数) は変えていない。

// =================================================================================================
// 内蔵 HTML サニタイザ (DOMPurify 置き換え)
//
// 【変更 0.188】消毒の本体を DOMPurify (直前の qd-dompurify) に戻した。下の許可リストと
// URL_OK はそのまま DOMPurify の設定とフックに使う。cleanNode() は DOMPurify が使えない
// ときの予備として残し、名前空間の確認などを足した。
//
// 本アプリが innerHTML に渡すのは、すべて自前で escapeHtml() 済みの
// 文字列テンプレート(属性表示・XML構造表示・ツールチップ)であり、
// 外部由来の生 HTML を流し込む経路は無い。とはいえ管理XMLは第三者が
// 作成したデータなので、二重の安全策として許可リスト方式で通す。
//
// ・許可タグ以外は「取り除いてテキストだけ残す」(unwrap)
// ・許可属性以外は削除。on* は常に削除
// ・href はページ内アンカー(#)/相対パスのみ許可 (javascript: data: vbscript: は
//   もちろん、http(s): mailto: tel: も 0.110 で外部通信を避けるため排除した。
//   詳細は下記【変更 0.110】を参照)。src はそもそも許可属性に無い。
// ・<script> <style> 等、中身が文字列として意味を持つ要素は中身ごと捨てる
// ・style 属性は一切許可しない (下記 0.108 の経緯)
//
// 【修正 0.108】style 属性を許可リストから外した。
// 0.107 までは style を許可したうえで /(expression|behavior|javascript:|@import|url\s*\()/i
// という文字列マッチで危険な値だけを弾いていた。しかし CSS のエスケープ記法を通した
//     style="background:\75 rl(https://example.invalid/x.png)"    (\75 は 'u' の CSS エスケープ)
//     style="background:\000075rl(https://example.invalid/x.png)"
// はこの正規表現に一致しないまま、CSS パーサ側では url() として解釈される。
// 実測したところ、この 2 パターンは style 属性が残り、ブラウザが実際に外部へ
// HTTPS リクエストを 1 件送出した。本アプリの「外部通信を一切行わない」という
// 前提そのものを崩すため、文字列マッチを足すのではなく、
// 「style 属性を通さない」という形で経路ごと塞いだ。
// (アプリ自身が出していたインライン style は .attr-note クラスへ移した)
//
// BUTTON タグは許可のまま残す。属性パネルの「参照図面へジャンプ」ボタンが
// この経路を通るため、外すと機能が失われる。
// =================================================================================================
(() => {
  // 【性能改善 0.120】許可リストは cleanNode() が要素・属性ごとに毎回
  // 引く(ツリーのツールチップ等でホバーのたびに走る)。配列の indexOf は
  // 線形探索なので Set にして O(1) にする。中身(許可する値の集合)は
  // 変えていない。
  const ALLOWED_TAGS = new Set(['DIV', 'SPAN', 'P', 'BR', 'HR', 'B', 'STRONG', 'I', 'EM', 'U', 'SMALL',
    'SUP', 'SUB', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'TABLE', 'THEAD', 'TBODY', 'TFOOT',
    'TR', 'TH', 'TD', 'DETAILS', 'SUMMARY', 'CODE', 'PRE', 'A', 'BUTTON', 'H1', 'H2', 'H3',
    'H4', 'H5', 'H6', 'BLOCKQUOTE', 'ABBR', 'TIME', 'MARK', 'S', 'DEL', 'INS']);
  const ALLOWED_ATTR = new Set(['class', 'id', 'title', 'colspan', 'rowspan', 'href', 'target',
    'rel', 'lang', 'dir', 'datetime', 'open']);
  const ALLOWED_DATA_PREFIX = 'data-';
  // 【追加 0.109】中身ごと捨てる要素。unwrap すると中の CSS/JS が
  // そのまま文字列として表示に残ってしまうため。
  const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'TITLE', 'NOSCRIPT',
    'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'TEMPLATE', 'XMP',
    // 【追加 0.188】中身を文字として読む要素。外すと中のタグが文字として見えていた。
    'NOEMBED', 'NOFRAMES', 'PLAINTEXT']);
  // 【変更 0.110】href の許可を「ページ内アンカー(#)と相対パス」だけに絞った。
  //
  // 0.109 までは https: / http: / mailto: / tel: も通していた。これ自体は
  // XSS ではない (javascript: は元から弾いている) が、本アプリは
  // 「成果品を開いても外部通信を一切発生させない」ことを前提にしており、
  // 第三者が作った管理 XML 由来の内容から外部サイトへのリンクが生えうる
  // 状態は、その前提と食い違う。
  //
  // 実際に確認したところ、サニタイザを通る HTML (属性パネル・ツールチップ)
  // には <a> を出す経路が 1 つも無く、絞っても失われる機能は無い。
  // 起動画面と About にある国土交通省・GPLv3・mathacad への外部リンクは
  // HTML に直接書かれた静的なマークアップで、サニタイザを通らないので
  // 影響を受けない。
  // 【バグ修正】素の正規表現 /^(?:#|\.{0,2}\/|[A-Za-z0-9_\-.%]+$)/ は、
  // "\.{0,2}\/" に「その先がさらに / でない」ことの確認が無く、
  // "//evil.example/x" のような先頭が "//" のネットワークパス参照
  // (プロトコル相対 URL) まで許可してしまっていた。こうした値はブラウザが
  // 現在のスキームのまま別ホストへ解決するため、「外部通信を一切行わない」
  // という前提を崩す。file:/http(s): などの特別スキームでは "\" も "/" と
  // 同じ区切りとして正規化されるため、"\" 混じりの類似パターン
  // (例 "/\evil.example") も併せて弾く。
  const URL_OK = (v: string) => {
    // 【追加 0.209】ブラウザは URL のタブ・改行を取り除いてから読むので、先に同じようにする ("/\t/evil" を弾く)
    v = String(v).replace(/[\u0000-\u001F]/g, '');
    if (/^#/.test(v)) return true;
    if (/^\/\//.test(v.replaceAll('\\', '/'))) return false;
    if (/^\.{0,2}\//.test(v)) return true;
    return /^[A-Za-z0-9_\-.%]+$/.test(v);
  };

  // 【追加 0.542】Markdown の出力の許可の一覧。上の一覧は属性パネル向けで、http(s) のリンク・チェックボックス・脚注・表の寄せを落とすので分ける。
  // リンクは http・https・mailto・ページ内 (#) だけ、input は checkbox だけ、style は text-align だけ。
  const MD_TAGS = new Set(Array.from(ALLOWED_TAGS).concat(['SECTION', 'INPUT', 'LABEL']));
  const MD_ATTR = new Set(Array.from(ALLOWED_ATTR).concat(['style', 'type', 'checked', 'disabled', 'start', 'for']));
  const MD_URL_OK = (v: string) => /^(https?:|mailto:|#)/i.test(String(v).replace(/[\u0000-\u0020]/g, ''));   // Markdown で許すリンク先か
  const MD_STYLE_OK = (v: string) => /^\s*text-align\s*:\s*(left|right|center)\s*;?\s*$/i.test(String(v));   // Markdown で許す style か (文字の寄せだけ)
  let mdMode = false;   // sanitizeMarkdown の間だけ true

  // 【追加 0.1140】EPUB の本文の許可の一覧 (formats/ebook/epub-view)。本文は影の木 (shadow DOM) の中に入れるので、本の CSS はアプリの画面に効かない。
  // 画像 (img) は通すが、src は書庫の中を指す相対の参照だけ (表示の側で書庫から取り出した blob: に替える)。リンクは書庫の中・http・https・mailto。
  // style 属性は、ブラウザーに一度読ませて整えた値に url( などが無いときだけ通す (CSS の \75 rl( のような書き方も、整えた後は url( になる)。
  // ルビ (ruby・rt・rp・rb・rtc) と HTML5 の区分けの要素を足す。SVG・フォームは通さない (SVG は表示の側で img にしてから通す)
  // 【変更 0.12325】数式 (MathML の表示の要素) は通す。リンクになる href・動きを持つ maction・HTML を中に入れる annotation-xml は通さない
  const EPUB_TAGS = new Set(Array.from(ALLOWED_TAGS).filter((t) => t !== 'BUTTON').concat(['SECTION', 'ARTICLE', 'ASIDE', 'NAV', 'HEADER', 'FOOTER',
    'MAIN', 'FIGURE', 'FIGCAPTION', 'IMG', 'RUBY', 'RT', 'RP', 'RB', 'RTC', 'CAPTION', 'COLGROUP', 'COL', 'Q', 'CITE', 'DFN', 'KBD', 'SAMP', 'VAR',
    'BDI', 'BDO', 'WBR', 'ADDRESS', 'BIG', 'CENTER', 'HGROUP', 'PICTURE',
    'MATH', 'SEMANTICS', 'MI', 'MN', 'MO', 'MS', 'MTEXT', 'MSPACE', 'MROW', 'MFRAC', 'MSQRT', 'MROOT', 'MSTYLE', 'MERROR', 'MPADDED', 'MPHANTOM', 'MENCLOSE',
    'MSUB', 'MSUP', 'MSUBSUP', 'MUNDER', 'MOVER', 'MUNDEROVER', 'MMULTISCRIPTS', 'MPRESCRIPTS', 'NONE', 'MTABLE', 'MTR', 'MLABELEDTR', 'MTD']));
  const EPUB_ATTR = new Set(Array.from(ALLOWED_ATTR).filter((a) => a !== 'target' && a !== 'rel').concat(['src', 'alt', 'width', 'height', 'style',
    'span', 'start', 'reversed', 'type', 'value', 'abbr', 'scope', 'headers', 'cite', 'align', 'valign',
    'display', 'displaystyle', 'scriptlevel', 'mathvariant', 'mathsize', 'mathcolor', 'mathbackground', 'form', 'fence', 'separator', 'stretchy', 'symmetric',
    'largeop', 'movablelimits', 'accent', 'accentunder', 'lspace', 'rspace', 'minsize', 'maxsize', 'linethickness', 'depth', 'voffset',
    'columnspan', 'columnalign', 'rowalign', 'columnspacing', 'rowspacing', 'columnlines', 'rowlines', 'frame', 'notation']));
  let epubMode = false;   // sanitizeEpub の間だけ true
  const EPUB_URL_OK = (name: string, v: string) => {   // EPUB で許す URL か
    v = String(v).replace(/[\u0000-\u0020]/g, '');
    if (name === 'href' && /^(https?:|mailto:)/i.test(v)) return true;
    if (/^[a-z][a-z0-9+.\-]*:/i.test(v)) return false;   // ほかの種類 (javascript: data: file: など)
    if (/^[\/\\]{2}/.test(v)) return false;           // "//host" (別のホスト)
    return true;
  };
  // style 属性: ブラウザーに読ませて整えた文字にし、外を読みに行く値 (url( image-set( image( var( expression) があれば捨てる
  const EPUB_STYLE = (v: string): string | null => {
    const probe = document.createElement('span');
    probe.style.cssText = String(v);
    const t = probe.style.cssText;
    if (/url\(|image-set\(|image\(|var\(|expression|@import|\\/i.test(t)) return null;
    return t;
  };

  // 要素の中を消毒する (注釈・許さない要素・on で始まる属性・危ない URL を外す)
  function cleanNode(node: Element, doc: Document) {
    let i;
    for (i = node.childNodes.length - 1; i >= 0; i--) {
      const child = node.childNodes[i] as Element;   // 要素でないもの (コメント・文字) は下で nodeType を見て分ける
      if (child.nodeType === 8) { node.removeChild(child); continue; }   // コメント
      if (child.nodeType !== 1) continue;                                 // テキストはそのまま
      const tag = child.tagName.toUpperCase();
      // 【追加 0.188】SVG・MathML の要素 (svg の中の a など) を同じ名前の HTML 要素として
      // 通さない。HTML 以外の名前空間の要素は許可リストに無いものとして扱う。
      const isHtml = child.namespaceURI === 'http://www.w3.org/1999/xhtml';
      // 【追加 0.109】中身がそのままテキストとして意味を持つ要素は、
      // 「タグを外して中身を残す」ではなく丸ごと捨てる。
      // 0.108 までは <style> を unwrap していたため、
      //   <style>body{background:url(…)}</style>
      // が属性パネルに CSS のソースそのままの文字列として表示されていた
      // (テキストノードなので実行も外部通信もされないが、明らかに誤り)。
      // <script> も同じく中身が文字列として残っていた。
      if (DROP_WITH_CONTENT.has(tag)) {
        node.removeChild(child);
        continue;
      }
      if (mdMode && tag === 'INPUT' && String(child.getAttribute('type')).toLowerCase() !== 'checkbox') { node.removeChild(child); continue; }
      if (!isHtml || !(mdMode ? MD_TAGS : ALLOWED_TAGS).has(tag)) {
        // 許可外タグは中身のテキストだけを残して自身を取り除く
        cleanNode(child, doc);
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        node.replaceChild(frag, child);
        continue;
      }
      for (let a = child.attributes.length - 1; a >= 0; a--) {
        const at = child.attributes[a];
        const nm = at.name.toLowerCase();
        const val = at.value == null ? '' : String(at.value);
        let ok = (mdMode ? MD_ATTR : ALLOWED_ATTR).has(nm) || nm.startsWith(ALLOWED_DATA_PREFIX);
        if (ok && nm.startsWith('on')) ok = false;
        if (ok && (nm === 'href' || nm === 'src')) ok = mdMode ? nm === 'href' && MD_URL_OK(val) : URL_OK(val.trim());
        if (ok && nm === 'style') ok = MD_STYLE_OK(val);
        if (!ok) child.removeAttribute(at.name);
      }
      // 【修正 0.939】target の値は大文字・小文字を問わないので (_BLANK など)、target があれば rel を付ける (R-03)
      if (tag === 'A' && child.hasAttribute('target')) {
        child.setAttribute('rel', 'noopener noreferrer');
      }
      cleanNode(child, doc);
    }
  }

  // 【修正 0.108】以前は window.HtmlSanitizer と window.safeSanitize の
  // 2 つをグローバルに置いていた。ファイル冒頭に書いた「グローバル空間に
  // 出るのは EDelivViewer だけ」という方針と食い違っていたので、
  // EDelivViewer 名前空間の下へ移した。
  // (このサニタイザは独立した <script> ブロックなので、本体スクリプトから
  //  参照するには何らかのグローバルが要る。その口を 1 つに絞る。)
  // 【追加 0.188】DOMPurify の設定。許可するタグ・属性は上の一覧と同じにする
  // (DOMPurify の既定のままだと img の src や style の url() で外部へ通信してしまう)。
  // 許可外のタグは中身を残して外し、DROP_WITH_CONTENT の要素は中身ごと捨てる (従来と同じ)。
  const PURIFY_CFG = {
    ALLOWED_TAGS: Array.from(ALLOWED_TAGS, (t) => t.toLowerCase()),
    ALLOWED_ATTR: Array.from(ALLOWED_ATTR),
    ALLOW_DATA_ATTR: true,
    ALLOW_ARIA_ATTR: false,
    ADD_FORBID_CONTENTS: Array.from(DROP_WITH_CONTENT, (t) => t.toLowerCase())
  };
  const MD_PURIFY_CFG = {
    ALLOWED_TAGS: Array.from(MD_TAGS, (t) => t.toLowerCase()),
    ALLOWED_ATTR: Array.from(MD_ATTR),
    ALLOW_DATA_ATTR: true,
    ALLOW_ARIA_ATTR: false,
    ADD_FORBID_CONTENTS: PURIFY_CFG.ADD_FORBID_CONTENTS
  };
  const EPUB_PURIFY_CFG = {
    ALLOWED_TAGS: Array.from(EPUB_TAGS, (t) => t.toLowerCase()),
    ALLOWED_ATTR: Array.from(EPUB_ATTR),
    ALLOW_DATA_ATTR: true,
    ALLOW_ARIA_ATTR: true,
    ADD_FORBID_CONTENTS: PURIFY_CFG.ADD_FORBID_CONTENTS,
    IN_PLACE: true
  };
  let purifier: typeof import('dompurify').default | false | null = null;   // null: まだ調べていない / false: 使えない
  // DOMPurify が使えれば、許す URL の決まりを付けて用意する (使えなければ false)
  function getPurifier() {
    if (purifier !== null) return purifier;
    purifier = false;
    const DP = window.EDelivViewer && window.EDelivViewer.DOMPurify;
    if (!DP || !DP.isSupported || typeof DP.sanitize !== 'function') return purifier;
    // href は従来と同じ URL_OK で判定する (DOMPurify の既定は http(s): や "//" を通す)
    DP.addHook('uponSanitizeAttribute', (_node: Element, data: { attrName: string; attrValue: string; keepAttr: boolean }) => {
      if (epubMode) {   // 【追加 0.1140】EPUB の本文
        if (data.attrName === 'href' || data.attrName === 'src') { if (!EPUB_URL_OK(data.attrName, String(data.attrValue == null ? '' : data.attrValue))) data.keepAttr = false; }
        else if (data.attrName === 'style') {
          const st = EPUB_STYLE(String(data.attrValue == null ? '' : data.attrValue));
          if (st === null) data.keepAttr = false; else data.attrValue = st;
        }
        return;
      }
      if (data.attrName === 'href' || data.attrName === 'src') {
        const v = String(data.attrValue == null ? '' : data.attrValue);
        if (!(mdMode ? data.attrName === 'href' && MD_URL_OK(v) : URL_OK(v.trim()))) data.keepAttr = false;
      }
      if (data.attrName === 'style' && !MD_STYLE_OK(String(data.attrValue))) data.keepAttr = false;
    });
    DP.addHook('afterSanitizeAttributes', (node: Element) => {
      if (node.tagName === 'A' && node.hasAttribute('target')) {   // 【修正 0.939】_BLANK や名前付きの窓でも付ける (R-03)
        node.setAttribute('rel', 'noopener noreferrer');
      }
      if (mdMode && node.tagName === 'INPUT' && String(node.getAttribute('type')).toLowerCase() !== 'checkbox' && node.parentNode) node.parentNode.removeChild(node);
    });
    purifier = DP;
    return purifier;
  }
  // 予備 (DOMPurify が使えないとき): 従来の cleanNode で消毒する
  function sanitizeBuiltin(html: string) {
    const doc = new DOMParser().parseFromString('<body><div id="__root">' + html + '</div></body>', 'text/html');
    const root = doc.getElementById('__root');
    if (!root) return '';
    cleanNode(root, doc);
    return root.innerHTML;
  }
  // 最後の砦: 全部を文字として出す (タグとして解釈させない)
  function escapeAll(html: unknown) {
    return String(html).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;').replaceAll('\'', '&#39;');
  }

  window.EDelivViewer = window.EDelivViewer || {};
  window.EDelivViewer.HtmlSanitizer = {
    sanitize: (html: string | number | null | undefined) => {
      if (html == null) return '';
      html = String(html);
      try {
        const DP = getPurifier();
        if (DP) return String(DP.sanitize(html, PURIFY_CFG));
        return sanitizeBuiltin(html);
      } catch {
        try { return sanitizeBuiltin(html); } catch { return escapeAll(html); }
      }
    },
    // 【追加 0.542】markdown-it の出力を入れる前に通す。許可の一覧だけが sanitize と違う
    sanitizeMarkdown: (html: string | number | null | undefined) => {
      if (html == null) return '';
      html = String(html);
      mdMode = true;
      try {
        const DP = getPurifier();
        if (DP) return String(DP.sanitize(html, MD_PURIFY_CFG));
        return sanitizeBuiltin(html);
      } catch {
        try { return sanitizeBuiltin(html); } catch { return escapeAll(html); }
      } finally { mdMode = false; }
    },
    // 【追加 0.1140】EPUB の本文 (要素の木) をその場で消毒する。DOMPurify が使えないときは、文字だけを残す (タグを全部外す)
    sanitizeEpub: (root: Element) => {
      if (!root) return;
      epubMode = true;
      try {
        const DP = getPurifier();
        if (!DP) { root.textContent = root.textContent || ''; return; }
        DP.sanitize(root, EPUB_PURIFY_CFG);
      } catch {
        root.textContent = root.textContent || '';
      } finally { epubMode = false; }
    },
    // 試験用: どちらで消毒しているか
    engine: () => getPurifier() ? 'DOMPurify ' + (getPurifier() as typeof import('dompurify').default).version : 'builtin'
  };
  window.EDelivViewer.sanitize = window.EDelivViewer.HtmlSanitizer.sanitize;
  window.EDelivViewer.sanitizeMarkdown = window.EDelivViewer.HtmlSanitizer.sanitizeMarkdown;
  window.EDelivViewer.sanitizeEpub = window.EDelivViewer.HtmlSanitizer.sanitizeEpub;
})();
export {};
