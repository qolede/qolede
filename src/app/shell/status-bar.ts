// 【追加 0.451】下の状態表示 (StatusBar)。0.450 までは 18-nav-status.ts にあった (中身は変えずに移した)。
// 状態表示のためだけに shell/history-nav (移動・状態の更新) を読んでいた表示の部品は、ここだけを読む。
import { ignored } from '../../common/ignore';
import { isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { html, raw, setHtml } from '../../common/text/html';   // 【追加 0.547】
import { escapeHtml } from '../base/prelude';
import { AppState } from '../base/app-state';
import { fileOf } from '../base/file-rec';
import type { FileRec } from '../base/file-rec';
import { OfficeView } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { VideoView } from '../formats/media/video-view';   // 【追加 0.525】
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { TreeMode } from '../delivery/class-tree';
import { Icons } from '../delivery/file-kinds';
import { TreeView } from './tree-view';
import { Exif } from '../formats/image/exif';
import { FormatId } from '../delivery/format-id';   // 【追加 0.842】
import { FileInfo } from './file-info';
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// =================================================================================================
// 【新設 0.104】ステータスバー
//   左 : 選択中のノードの件数 (フォルダなら 直下/下位合計、ファイルなら 何件中の何件目)
//   右 : 選択中のファイルの諸元 (種類・画素数・サイズ・撮影日(Exif))
//   市販ソフトの下端表示に合わせたもの。閲覧の邪魔にならないよう1行に収める。
// =================================================================================================
export const StatusBar = {
  // ファイルを読み直さないよう、諸元はファイルごとに控えておく。
  // 【修正 0.948】控えはファイル (File) で引く。0.946 までは木の id (root/PHOTO/PIC/P0000001.JPG。成果品の名前を含まない) で引き、
  // 別の成果品・直した成果品を開いても、同じパスのファイルに前の成果品の種類・画素数・サイズ・撮影日が出た
  _cache: new WeakMap<Blob, string>(),
  // 【追加 0.839】PDF の表示の経路 (formats/pdf/pdf-view の PdfDisplay.route)。読み合いが回り込まないよう shell/start が渡す
  pdfRoute: null as null | ((f: FileRec) => { label: string; warn: boolean; title: string; copy?: boolean } | null),   // 【変更 0.918】copy: 写しである旨を添える
  _seq: 0,
  KIND: {
    jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jfif: 'JPEG',
    png: 'PNG', gif: 'GIF', bmp: 'BMP', tif: 'TIFF', tiff: 'TIFF',
    svg: 'SVG', svgz: 'SVGZ (圧縮した SVG)',   // 【追加 0.250】
    emf: 'EMF', wmf: 'WMF', emz: 'EMZ (圧縮した EMF)', wmz: 'WMZ (圧縮した WMF)',   // 【追加 0.12401】
    jp2: 'JPEG 2000', j2k: 'JPEG 2000', j2c: 'JPEG 2000', jpx: 'JPEG 2000', jpf: 'JPEG 2000', jpc: 'JPEG 2000',   // 【追加 0.606】
    jxl: 'JPEG XL', jxr: 'JPEG XR', hdp: 'JPEG XR (HD Photo)', wdp: 'JPEG XR (HD Photo)',   // 【追加 0.736】
    pdf: 'PDF', sfc: 'SXF(SFC)', p21: 'SXF(P21)', sxf: 'SXF',
    sfz: 'SXF(SFZ)', p2z: 'SXF(P2Z)',
    dxf: 'DXF', dwg: 'DWG', jww: 'JWW', jwc: 'JWC', jws: 'JWS', jwk: 'JWK', dgn: 'DGN', dwf: 'DWF', dwfx: 'DWFx', w2d: 'W2D',
    sim: 'SIMA', sima: 'SIMA',   // 【追加 0.956】
    dm: 'DM (数値地形図データ)',   // 【追加 0.957】
    shp: 'Shapefile', dbf: 'dBASE の表 (DBF)', cpg: '文字コードの指定 (CPG)',   // 【追加 0.947】
    xml: 'XML', txt: 'テキスト', csv: 'CSV', htm: 'HTML', html: 'HTML',
    epub: 'EPUB (電子書籍)',   // 【追加 0.1140】
    cbz: '漫画の書庫 (CBZ)', cbr: '漫画の書庫 (CBR)', cb7: '漫画の書庫 (CB7)', cbt: '漫画の書庫 (CBT)',   // 【追加 0.12391】
    mobi: 'Mobipocket (電子書籍)', prc: 'Mobipocket (電子書籍)', azw: 'Kindle (AZW)', azw3: 'Kindle (AZW3)',   // 【追加 0.12391】
    // 【追加 0.179】
    text: 'テキスト', log: 'テキスト (ログ)', tsv: 'TSV', tab: 'TSV', md: 'Markdown', markdown: 'Markdown',
    json: 'JSON', yaml: 'YAML', yml: 'YAML', prj: '座標系の定義 (PRJ)', tfw: 'ワールドファイル', tifw: 'ワールドファイル',
    tiffw: 'ワールドファイル', jgw: 'ワールドファイル', jpgw: 'ワールドファイル', pgw: 'ワールドファイル', pngw: 'ワールドファイル',
    gfw: 'ワールドファイル', bpw: 'ワールドファイル', wld: 'ワールドファイル',
    // 【追加 0.390】木の形で見る形式
    geojson: 'GeoJSON', jsonld: 'JSON-LD', topojson: 'TopoJSON', ndjson: 'NDJSON (1 行 1 件の JSON)', jsonl: 'JSON Lines',
    xsl: 'XSL (XML の様式)', xslt: 'XSLT (XML の様式)', xsd: 'XML スキーマ', kml: 'KML (地理の XML)', gml: 'GML (地理の XML)', kmz: 'KMZ (KML の ZIP)', saf: 'SXF 属性ファイル (SAF)',
    // 【追加 0.178】
    xlsx: 'Excel', xlsm: 'Excel (マクロ有効)', xltx: 'Excel テンプレート', xltm: 'Excel テンプレート',
    xls: 'Excel 97-2003', xlt: 'Excel 97-2003 テンプレート', docx: 'Word', docm: 'Word (マクロ有効)',
    dotx: 'Word テンプレート', dotm: 'Word テンプレート', doc: 'Word 97-2003', dot: 'Word 97-2003 テンプレート',
    pptx: 'PowerPoint', pptm: 'PowerPoint (マクロ有効)', potx: 'PowerPoint テンプレート', potm: 'PowerPoint テンプレート',
    ppsx: 'PowerPoint スライド ショー', ppsm: 'PowerPoint スライド ショー', ppt: 'PowerPoint 97-2003', pps: 'PowerPoint 97-2003', pot: 'PowerPoint 97-2003',
    jtd: '一太郎', jtt: '一太郎テンプレート', jttc: '一太郎テンプレート (圧縮)', jtdc: '一太郎 (圧縮)',
    jfw: '一太郎 7', jvw: '一太郎 7 テンプレート', jxw: '一太郎 Ver.2・3', jsw: '一太郎 Ver.4', jaw: '一太郎 Ver.5', jtw: '一太郎 Ver.5 テンプレート', jbw: '一太郎 Ver.6', juw: '一太郎 Ver.6 テンプレート',   // 【追加 0.11921】
    jhd: '花子', jhdc: '花子 (圧縮)', jhtc: '花子ひな形 (圧縮)', jbh: '花子', jah: '花子', jsh: '花子',   // 【追加 0.11981】
    jsd: '三四郎',   // 【追加 0.11991】
    jac: '三四郎',   // 【追加 0.11992】
    wk1: 'Lotus 1-2-3', wks: 'Lotus 1-2-3', wj2: 'Lotus 1-2-3 (日本語版)', wk3: 'Lotus 1-2-3', wj3: 'Lotus 1-2-3 (日本語版)', wk4: 'Lotus 1-2-3', wt4: 'Lotus 1-2-3 (ひな形)', wj4: 'Lotus 1-2-3 (日本語版)', '123': 'Lotus 1-2-3',   // 【追加 0.11921】
    rtf: 'リッチテキスト (RTF)',   // 【追加 0.405】
    ods: 'OpenDocument 表計算', ots: 'OpenDocument 表計算テンプレート', fods: 'OpenDocument 表計算 (フラット XML)',
    odt: 'OpenDocument テキスト', ott: 'OpenDocument テキストテンプレート', fodt: 'OpenDocument テキスト (フラット XML)',   // 【追加 0.684】   // 【追加 0.614】
    odp: 'OpenDocument プレゼンテーション', otp: 'OpenDocument プレゼンテーションテンプレート', fodp: 'OpenDocument プレゼンテーション (フラット XML)',
    odg: 'OpenDocument 図形描画', otg: 'OpenDocument 図形描画テンプレート', fodg: 'OpenDocument 図形描画 (フラット XML)',
    odi: 'OpenDocument 画像', oti: 'OpenDocument 画像テンプレート', fodi: 'OpenDocument 画像 (フラット XML)',
    odc: 'OpenDocument グラフ', otc: 'OpenDocument グラフテンプレート', fodc: 'OpenDocument グラフ (フラット XML)',   // 【追加 0.854】
    odf: 'OpenDocument 数式', fodf: 'OpenDocument 数式 (フラット XML)',   // 【追加 0.855】
    odm: 'OpenDocument マスター文書', otm: 'OpenDocument マスター文書テンプレート',
    mdb: 'Access データベース', accdb: 'Access データベース', mde: 'Access データベース (実行専用)', accde: 'Access データベース (実行専用)', accdr: 'Access データベース (ランタイム)',   // 【追加 0.3501】
    vsdx: 'Visio 図面', vsdm: 'Visio 図面 (マクロ有効)', vssx: 'Visio ステンシル', vssm: 'Visio ステンシル (マクロ有効)', vstx: 'Visio テンプレート', vstm: 'Visio テンプレート (マクロ有効)',
    mpp: 'MS Project の計画', mpt: 'MS Project のテンプレート',   // 【追加 0.3504】
    vsd: 'Visio 図面 (2000〜2010)', vss: 'Visio ステンシル (2000〜2010)', vst: 'Visio テンプレート (2000〜2010)', vsx: 'Visio ステンシル (XML)',   // 【追加 0.3502】   // 【追加 0.856】   // 【追加 0.824】
    mp4: '動画 (MP4)', m4v: '動画 (M4V)', mov: '動画 (MOV)', webm: '動画 (WebM)', ogv: '動画 (Ogg)', mkv: '動画 (MKV)', '3gp': '動画 (3GP)', avi: '動画 (AVI)', wmv: '動画 (WMV)', asf: '動画 (ASF)', mpg: '動画 (MPEG)', mpeg: '動画 (MPEG)', mts: '動画 (AVCHD)', m2ts: '動画 (AVCHD)',   // 【追加 0.525】
    wav: '音声 (WAVE)', wave: '音声 (WAVE)', mp3: '音声 (MP3)', m4a: '音声 (AAC・m4a)', aac: '音声 (AAC)', flac: '音声 (FLAC)', ogg: '音声 (Ogg)', oga: '音声 (Ogg)', opus: '音声 (Opus)', weba: '音声 (WebM)'   // 【追加 0.740】
  } as Record<string, string>,
  update() {   // 下の状態表示を今のファイルに合わせる
    const f = AppState.files[AppState.currentIndex];
    StatusBar._count(f);
    StatusBar._detail(f);
  },
  _label(id: string) {   // ツリーの行の字 (無ければ null)
    const n = TreeView.nodeAt ? TreeView.nodeAt(id) : null;
    return n?.text ? n.text : null;
  },
  // 左の欄 (名前と、フォルダの中で何件目か) を書く
  _count(f: FileRec) {
    const el = document.getElementById('sb-count');
    if (!el) return;
    if (!f) { el.textContent = ''; return; }
    const name = StatusBar._label(f.id) || f.name || '';
    if (f.type === 'folder') {
      const kids = TreeMode.childIds.get(f.id);
      const total = TreeMode.leafCounts.get(f.id);
      setHtml(el, html`<span>${raw(Icons.html('folder'))} ${name}</span>${
        kids ? html`<span class="sb-sep">│</span>直下 ${kids.length} 件` : ''}${
        total !== undefined ? html`<span class="sb-sep">／</span>下位合計 ${total} 件` : ''}`);   // 【変更 0.210】
      return;
    }
    const pid = TreeMode.parentIds.get(f.id);
    const sibs = pid ? (TreeMode.childIds.get(pid) || []) : [];
    const i = sibs.indexOf(f.id);
    const pname = pid ? StatusBar._label(pid) : null;
    setHtml(el, html`<span>${raw(Icons.html(Icons.kindOf(f.name)))} ${name}</span>${
      pname ? html`<span class="sb-sep">│</span>${pname}` : ''}${
      pid && i >= 0 ? html`<span class="sb-sep">│</span>${sibs.length} 件中 ${i + 1} 件目` : ''}`);   // 【変更 0.210】
  },
  // 右の欄 (種類・大きさ・撮影日など) を書く。読み終える前に別のファイルへ移ったら書かない
  _detail(f: FileRec) {
    const el = document.getElementById('sb-detail');
    if (!el) return;
    // 【変更 0.697】ファイルの無いもの (フォルダ) へ移ったときも世代を進め、前のファイルの詳細が後から戻らないようにする。
    // 0.680 までは世代を進める前に戻ったので、読み終えた前の写真の種類・画素数がフォルダの詳細に出た (0.653 のレビューの X27)
    const seq = ++StatusBar._seq;
    if (!f || !f.file) { el.textContent = ''; el.removeAttribute('title'); return; }
    const cached = StatusBar._cache.get(fileOf(f));
    if (cached !== undefined) { el.innerHTML = StatusBar._live(f, cached); StatusBar._title(el); return; }
    el.textContent = '';
    el.removeAttribute('title');
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
    try {
      const s = await StatusBar._build(f);
      // 【修正 0.948】TIFF の画素数は絵を読み終えてから分かる。分からないうちの諸元は控えない (0.946 までは控えて、画素数が出ないままだった)
      if (!(isTiffRouteName(f.name) && !s.includes('画素数'))) StatusBar._cache.set(fileOf(f), s);
      // 読んでいるあいだに別のファイルへ移っていたら書き換えない。
      if (seq === StatusBar._seq) { el.innerHTML = StatusBar._live(f, s); StatusBar._title(el); }
    } catch (e) { ignored('諸元は作れなければ出さない (0.1246 までの .catch(() => {}) と同じ)', e); }
    })();
  },
  // 【追加 0.866】TIFF の表示の経路。shell/start が渡す (読み合いを回り込ませないため)
  tiffRoute: null as null | ((f: FileRec) => { label: string; title: string } | null),
  // 【追加 0.902】諸元の区切り
  SEP: '<span class="sb-sep">│</span>',
  // 【追加 0.902】警告 (sb-warn の付く項目) を、種類のすぐ後ろへ寄せる。諸元は幅が足りないと右から切れるので、0.901 までは
  // 末尾に付く「表示できる図形がありません」「読み飛ばし n」が最初に見えなくなった (0.877 のレビューの U3)。ほかの項目の順は変えない
  warnFirst(s: string) {
    const parts = s.split(StatusBar.SEP);
    if (parts.length < 3) return s;
    const rest = parts.slice(1);
    const warn = rest.filter(p => p.includes('sb-warn'));
    if (!warn.length) return s;
    return [parts[0], ...warn, ...rest.filter(p => !p.includes('sb-warn'))].join(StatusBar.SEP);
  },
  // 【追加 0.902】切れた分も読めるよう、諸元の全文をツールチップに入れる (項目ごとのツールチップがあれば、その上ではそちらが出る)
  _title(el: HTMLElement) {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) el.title = t; else el.removeAttribute('title');
  },
  // ファイル自身から決まらない情報(表示中の図面の要素数など)は都度足す。
  _live(f: FileRec, base: string) { return StatusBar.warnFirst(StatusBar._liveRaw(f, base)); },
  // 表示中の情報 (表示の経路・ページ・倍率など) を足す
  _liveRaw(f: FileRec, base: string) {
    const tr = StatusBar.tiffRoute && isTiffRouteName(f.name) ? StatusBar.tiffRoute(f) : null;
    if (tr) base += '<span class="sb-sep">│</span><span class="sb-k sb-route" title="' + escapeHtml(tr.title) + '">表示 ' + escapeHtml(tr.label) + '</span>';
    if (f.type === 'office') return base + OfficeView.statusText(f);
    // 【追加 0.839】PDF の表示の経路 (PDFium か標準PDF か。自動で切り替えたときは理由をツールチップに)
    const pr = StatusBar.pdfRoute ? StatusBar.pdfRoute(f) : null;
    if (pr) base += '<span class="sb-sep">│</span><span class="sb-k sb-route' + (pr.warn ? ' sb-warn' : '') + '" title="' + escapeHtml(pr.title) + '">' + (/^表示/.test(pr.label) ? '' : '表示 ') + escapeHtml(pr.label) + '</span>';   // 【修正 0.902】「表示 表示できませんでした」と同じ語が続かないようにする (U11)   // 【追加 0.178】シート・用紙の枚数
    // 【追加 0.918】標準PDFのツールバーを出しているときは、書き込んでも元のファイルが変わらないことを添える (作者の依頼)
    if (pr?.copy) base += '<span class="sb-sep">│</span><span class="sb-k sb-copy" title="表示しているのはファイルの写しです。標準PDFのツールバーで手書き・強調表示などを書き込んでも、元のファイルは変わりません。残したいときは、別のファイルとして保存してください">写し (書き込んでも元のファイルは変わりません)</span>';
    if (f.type === 'video') return base + VideoView.statusText(f.file);   // 【追加 0.525】長さと映像の大きさ
    if (f.type === 'audio') return base + AudioView.statusText(f.file);   // 【追加 0.740】長さ
    if (f.type === 'ebook' || EpubView.showsText(f.file)) return base + EpubView.statusText(f.file);   // 【追加 0.1140】章・縦書き
    if (TextView.active && TextView.file === f.file) return base + TextView.statusText(f);   // 【追加 0.179】文字コード・行数
    if (f.type === 'cad') {
      const R = window.currentCadRenderer;
      if (R?.doc && R.fileData === f) {
        try {
          // doc.entities() は部分図・ブロックを展開する前の数なので、
          // SFC では「2」のような実感と合わない値になる。実際に描いている
          // 図形はレイヤ別キャッシュに入っているので、そちらを数える。
          const n = R.drawableCount();
          if (n > 0) {
            base += '<span class="sb-sep">│</span><span class="sb-k">図形</span> ' + n.toLocaleString('ja-JP');
          } else {
            // 【追加 0.131】0 件のときは「図形 0」とだけ出していた。
            // 画面が真っ白なのに理由が分からない、という状態になるので、
            // 読み飛ばしと同じ警告色ではっきり書く。解析自体は済んでいて
            // 要素も取れているのに描けていない場合は、その件数も添える。
            const raw = R.doc.entities().length;
            base += '<span class="sb-sep">│</span><span class="sb-k sb-warn">表示できる図形がありません</span>' +
              (raw > 0 ? '<span class="sb-sep">│</span><span class="sb-k">解析済み</span> ' + raw.toLocaleString('ja-JP') : '');
            // 【追加 0.647】3D のソリッド・サーフェス・メッシュだけの図面は、描けない個数を添える
            const sol = R.doc.parseWarn && R.doc.parseWarn.solids;
            if (sol > 0) base += '<span class="sb-sep">│</span><span class="sb-k sb-warn">3D 図形(未対応)</span> ' + sol.toLocaleString('ja-JP');
          }
          const lyr = R.layerInfo().length;
          if (lyr) base += '<span class="sb-sep">│</span><span class="sb-k">レイヤ</span> ' + lyr;
          // 【追加 0.109】解析中に読み飛ばした要素があれば件数を出す。
          // 「線が足りない気がする」ときに、黙って捨てられたものが
          // あったのかどうかを利用者自身が確かめられるようにする。
          const w = R.doc.parseWarn;
          if (w && w.count > 0) {
            base += '<span class="sb-sep">│</span><span class="sb-k sb-warn">読み飛ばし</span> ' +
              w.count.toLocaleString('ja-JP');
          }
          // 【追加 0.952】部分図 (ブロック) の展開を上限で省いたとき (図形が足りない理由が分かるように)
          if (R.expandCut) base += '<span class="sb-sep">│</span><span class="sb-k sb-warn" title="部分図 (ブロック) を展開した図形が上限を超えたため、残りは描いていません">展開を省略</span>';
        } catch (e) {
          console.debug('StatusBar: CAD情報の取得に失敗', e);
        }
      }
    }
    return base;
  },
  // 種類・大きさ・更新日時の欄を作る (種類は中身から見分けたものを先に)
  async _build(f: FileRec) {
    const ext = fileExt(f.name);
    const parts: string[] = [];
    // 【変更 0.842】中身から判定できたら、その名前を出す (詳しくはファイル情報)。【変更 0.912】形式の区分の札は無くした
    const fr = await FormatId.detect(f);   // 読めないときは中で null にする
    parts.push('<span class="sb-k">種類</span> ' + escapeHtml((fr && fr.label) || StatusBar.KIND[ext] || ext.toUpperCase()) +
      (fr?.mismatch ? ' <span class="sb-k sb-warn" title="' + escapeHtml(fr.mismatch) + '">⚠ 拡張子と中身が違う</span>' : ''));
    const px = await FileInfo.pixelSize(f);
    if (px?.w && px.h) {
      parts.push('<span class="sb-k">画素数</span> ' + FileInfo.megaPixels(px.w, px.h) +
        ' (' + px.w + '×' + px.h + ')');
    }
    parts.push('<span class="sb-k">サイズ</span> ' + FileInfo.fmt(fileOf(f).size));
    const shot = await StatusBar._shotDate(f, ext);
    if (shot) parts.push('<span class="sb-k">' + (shot.edit ? '更新日(Exif)' : '撮影日(Exif)') + '</span> ' + escapeHtml(shot.date));
    else if (fileOf(f).lastModified) {
      parts.push('<span class="sb-k">更新日</span> ' +
        new Date(fileOf(f).lastModified).toLocaleDateString('ja-JP'));
    }
    return parts.join('<span class="sb-sep">│</span>');
  },
  // JPEG・TIFF の撮影日時を Exif から読む
  async _shotDate(f: FileRec, ext: string) {
    const isJpeg = ['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext);
    const isTiff = ['tif', 'tiff'].includes(ext);
    if (!isJpeg && !isTiff) return null;
    try {
      const buf = await Exif.headOf(fileOf(f), isTiff);   // 【変更 0.948】TIFF の後ろの IFD も読む
      const tags: Record<string, unknown> | null = isJpeg ? Exif.fromJpeg(buf) : Exif.fromTiff(buf);
      const shot = tags && (tags['撮影日時'] || tags['デジタル化日時']);
      // 【変更 0.952】撮影日時が無く更新日時 (IFD0 の DateTime。編集したソフトが書く) だけのときは「更新日(Exif)」と出す (撮影日として出していた)
      const v = shot || (tags && tags['更新日時']);
      if (!v) return null;
      // EXIF は "2023:09:13 15:14:53" 形式。日付だけを出す。
      const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})/.exec(String(v));
      return { date: m ? m[1] + '-' + m[2] + '-' + m[3] : String(v), edit: !shot };
    } catch {
      return null;
    }
  }
};

