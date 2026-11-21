// 【変更 0.558】24-data-tree.ts から分けた (中身は同じ)。
// -------------------------------------------------------------------------------------------------
// 【追加 0.390】XML をツリーに出すか (⚙ の設定)。0.389 までは XML・DTD・XSL などをツリーに出していなかった
// (HIDDEN_EXTENSIONS)。木の形で見られるようになったので、既定で XML (管理ファイルを含む) を出す。
// DTD・XSL・HTML などは今までどおり隠す。切り替えは次にフォルダを開いたときから効く。
// 【変更 0.916】既定を出さないにした (作者の依頼)。出したいときは ⚙ でオンにする。保存してある選択はそのまま使う。
// 【変更 0.922】設定で隠すのは管理ファイル (isManagementXml) だけにした (作者の依頼)。0.916〜0.921 は .xml をすべて隠し、
// LandXML・ボーリング交換用データ (BEDnnnn.XML)・土質試験の XML など成果品そのものまで、既定ではツリーと一覧に出なかった。
// -------------------------------------------------------------------------------------------------
export const XmlInTree = {
  KEY: 'edeliv-viewer-xml-in-tree',
  show: false,   // 【変更 0.916】既定は出さない (0.390〜0.915 は出す)
  init() {
    try { const v = localStorage.getItem(XmlInTree.KEY); if (v === '0' || v === '1') XmlInTree.show = v === '1'; } catch (e) {}
    const pop = document.getElementById('settings-pop');
    if (!pop) return;
    const r = document.createElement('div');
    r.className = 'set-row';
    r.innerHTML = '<span class="set-label">XML のファイル</span><div class="set-value">' +
      '<label><input type="checkbox" id="xml-in-tree"> 管理ファイル (INDEX_C.XML・PHOTO.XML など) もツリーと一覧に出す</label>' +
      '<span class="set-note">XML は木の形で見られます。LandXML・ボーリング交換用データなど、管理ファイルでない XML はいつも出します。切り替えは、次にフォルダを開いたときから効きます。DTD・XSL は出しません</span></div>';
    pop.appendChild(r);
    const c = r.querySelector('#xml-in-tree') as HTMLInputElement | null;
    if (!c) return;
    c.checked = XmlInTree.show;
    c.addEventListener('change', () => {
      XmlInTree.show = c.checked;
      try { localStorage.setItem(XmlInTree.KEY, c.checked ? '1' : '0'); } catch (e) {}
    });
  },
  // ツリーに出さないファイルか。path はフォルダの道筋つきの名前 (customPath。無ければ名前だけ)
  // 【変更 0.922】XML は管理ファイルだけを設定で隠す。それ以外の XML はいつも出す
  hides(ext: string, hidden: string[], path = '') {
    if (!hidden.includes(ext)) return false;
    if (ext !== 'xml') return true;
    return !XmlInTree.show && isManagementXml(path);
  }
};
// 【追加 0.922】電子納品の管理ファイルか (名前だけで見分ける)。INDEX_C.XML などの INDEX_*.XML と、
// フォルダと同じ名前の XML (PHOTO/PHOTO.XML・DRAWINGF/DRAWINGF.XML・BORING/BORING.XML・OTHRS/OTHRS.XML など。
// 要領・基準の管理ファイルはこの名付け)。LandXML・BEDnnnn.XML・土質試験の XML などは当たらない
export function isManagementXml(path: string): boolean {
  const parts = String(path || '').split(/[\\/]/).filter(p => p !== '');
  const name = (parts.pop() || '').toUpperCase();
  if (!/\.XML$/.test(name)) return false;
  if (/^INDEX_/.test(name)) return true;
  const dir = (parts.pop() || '').toUpperCase();
  return dir !== '' && name === dir + '.XML';
}
