// 【変更 0.558】24-data-tree.ts から分けた (中身は同じ)。
// -------------------------------------------------------------------------------------------------
// 【追加 0.390】XML をツリーに出すか (⚙ の設定)。0.389 までは XML・DTD・XSL などをツリーに出していなかった
// (HIDDEN_EXTENSIONS)。木の形で見られるようになったので、既定で XML (管理ファイルを含む) を出す。
// DTD・XSL・HTML などは今までどおり隠す。切り替えは次にフォルダを開いたときから効く。
// -------------------------------------------------------------------------------------------------
export const XmlInTree = {
  KEY: 'edeliv-viewer-xml-in-tree',
  show: true,
  init() {
    try { const v = localStorage.getItem(XmlInTree.KEY); if (v === '0' || v === '1') XmlInTree.show = v === '1'; } catch (e) {}
    const pop = document.getElementById('settings-pop');
    if (!pop) return;
    const r = document.createElement('div');
    r.className = 'set-row';
    r.innerHTML = '<span class="set-label">XML のファイル</span><div class="set-value">' +
      '<label><input type="checkbox" id="xml-in-tree"> 管理ファイルなどの XML もツリーと一覧に出す</label>' +
      '<span class="set-note">XML は木の形で見られます。切り替えは、次にフォルダを開いたときから効きます。DTD・XSL は出しません</span></div>';
    pop.appendChild(r);
    const c = r.querySelector('#xml-in-tree') as HTMLInputElement | null;
    if (!c) return;
    c.checked = XmlInTree.show;
    c.addEventListener('change', () => {
      XmlInTree.show = c.checked;
      try { localStorage.setItem(XmlInTree.KEY, c.checked ? '1' : '0'); } catch (e) {}
    });
  },
  // ツリーに出さない拡張子か
  hides(ext: string, hidden: string[]) { return hidden.includes(ext) && !(ext === 'xml' && XmlInTree.show); }
};
