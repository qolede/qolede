# Qolédé 対応拡張子一覧 ― 形式解説と規格・参考URL

Qolédé（電子成果品ビューア）が FileTypeConfig で対応する全拡張子について、形式の簡単な説明・規格・参考URLを中身の種類ごと（大分類 9 と小分類）にまとめたものです。同じ形式の別名拡張子は1行にまとめています。参考URLは原則として Wikipedia（日本語版優先）、無ければ公式仕様・専門解説ページです。その後に、形式の仕様を詳しく知りたい方のために、規格・仕様書の公式の所（標準化団体・官公庁・開発元が公開する仕様書や規格の案内のページ）を空白で区切って続けます（2026-12-17 に開いて確かめたもの。ISO の規格は有料で、リンク先は規格の案内のページ）。仕様が公開されていない形式（一太郎・DynaCAD・DocuWorks・Access・Visio 2010 以前・FBX・3DS など）は、解説のページだけにしています（DWG は開発元の仕様が非公開なので、ODA が公開する解析の資料を載せています）。さらにその後に、Qolédé が使っている・読み取りの参考にしたオープンソースのソフトウェアのリポジトリ（出典は ATTRIBUTION.md）と、そのプロジェクトが公開している形式の解説（XDW-FORMAT.md・JTD-FORMAT.md・DGN の FORMAT_NOTES.md・ezdxf の DXF Internals など）を続けます。

分類の基準は、開き方ではなくファイルに何が入っているかです。両方に当てはまる形式は次のように置きます。PLY は面も持てますが点群、DBF は Shapefile の属性にも使いますが表、SAF は中身が XML ですが SXF の図面の属性なので図面、XML は LandXML や柱状図の入れ物にもなりますが構造化データ、漫画の書庫（cbz など）は中身がページなので電子書籍です。起動画面の欄の分け方はこれとは別で、末尾の「起動画面のまとまり」で決めます。

## 1. 文書

### 固定ページ (紙の形が決まっている)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| pdf | PDF（Portable Document Format） | Adobe が開発したページ記述文書形式。フォントや画像を埋め込み、どの環境でも同じ見た目で表示・印刷できるため、電子納品の成果文書の中心形式。 | ISO 32000-1/-2。長期保存用は PDF/A（ISO 19005） | https://ja.wikipedia.org/wiki/Portable_Document_Format https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf https://www.iso.org/standard/75839.html https://www.iso.org/standard/57229.html https://pdfium.googlesource.com/pdfium/ https://github.com/embedpdf/embed-pdf-viewer |
| dvi | DVI（DeVice Independent） | 組版ソフト TeX・LaTeX の出力の形式。字の番号と位置だけが入り、字の形は入っていない。日本語の pTeX・upTeX（縦組みも）の出力も読む。PostScript で描いた図（TikZ・PSTricks など）と、XeTeX の途中の出力（XDV）は表示できない。 | TeX の作者 Donald E. Knuth・David R. Fuchs の公開仕様（DVItype の文書） | https://ja.wikipedia.org/wiki/DVI_(ファイルフォーマット) https://ctan.org/pkg/dvitype https://www.tug.org/TUGboat/tb03-2/tb06software.pdf https://ctan.org/pkg/amsfonts |
| xdw, xbd | DocuWorks 文書・バインダー | 富士フイルムビジネスイノベーション（旧富士ゼロックス）の文書管理ソフト DocuWorks の文書（xdw）と、文書を束ねたバインダー（xbd）。スキャンした書類や、ほかのソフトから印刷して作った文書が入り、官公庁の配布資料や工事の書類で使われることがある。Qolédé では 1 ページずつ絵にして画像と同じく表示する（読み取りは EZPZ File XDW の部品、MIT）。合言葉・電子証明書で保護された文書は開けない。 | 非公開（EZPZ File XDW が公開の見本から調べた仕様書 docs/spec/XDW-FORMAT.md） | https://ja.wikipedia.org/wiki/DocuWorks https://github.com/ezpzfile/ezpzfile-xdw https://github.com/ezpzfile/ezpzfile-xdw/blob/main/docs/spec/XDW-FORMAT.md |
| djvu, djv | DjVu（デジャヴ） | スキャンした本や書類のための文書形式。文字・線の白黒の層と、紙・写真の色の層を分けて圧縮するので、高い解像度のまま小さくなる。図書館や文書館の電子化で使われ、文字認識の結果を入れられる。Qolédé では 1 ページずつ絵にして画像と同じく表示し、入っている文字は「本文で探す」で探せる（読み取りは自前の Rust）。しおり・リンク・注釈は出さない。ページが別々のファイルに分かれた作り（目次だけの .djvu）は開けない。 | DjVu 3 仕様書（LizardTech、2005 年 11 月） | https://ja.wikipedia.org/wiki/DjVu https://www.djvu.org/ https://djvu.sourceforge.net/ https://djvu.sourceforge.net/specs/djvu3changes.txt |

### ワープロ文書

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| docx, docm, dotx, dotm | Word 文書（OOXML） | Microsoft Word の現行文書形式。XML を ZIP にまとめた構造。docm はマクロ有効文書、dotx/dotm はテンプレート。 | ISO/IEC 29500、ECMA-376（Office Open XML） | https://ja.wikipedia.org/wiki/Office_Open_XML https://ecma-international.org/publications-and-standards/standards/ecma-376/ https://github.com/yukiyokotani/office-open-xml-viewer |
| doc, dot | Word 97-2003 文書（旧バイナリ） | Office 2003 以前の Word のバイナリ形式。dot はテンプレート。 | Microsoft Open Specification [MS-DOC] | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51 https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/ https://github.com/yukiyokotani/office-open-xml-viewer https://github.com/flyfish-dev/file-viewer |
| rtf | RTF（Rich Text Format） | Microsoft が策定した書式付きテキスト形式。ワープロ間で書式を保って文書を交換するために使われる。 | Microsoft が公開する RTF 1.9.1 仕様 | https://ja.wikipedia.org/wiki/Rich_Text_Format https://www.loc.gov/preservation/digital/formats/fdd/fdd000473.shtml |
| odt, ott, fodt | OpenDocument テキスト | LibreOffice Writer 等のワープロ形式。XML を ZIP にまとめた構造で、fodt は ZIP でない単一 XML（フラット形式）。ott はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html https://github.com/yukiyokotani/office-open-xml-viewer https://github.com/Spuds0588/OpenDocument-Engine-Suite https://github.com/GitHubNewbie0/odf-kit |
| odm, otm | OpenDocument マスター文書 | 複数の文書をまとめる LibreOffice Writer のマスター文書形式。otm はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html |
| jtd, jtt, jttc, jtdc | 一太郎文書 | ジャストシステムのワープロ「一太郎」の文書形式。jtt はテンプレート、jtdc/jttc は圧縮形式。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E4%B8%80%E5%A4%AA%E9%83%8E https://github.com/ezpzfile/ezpzfile-jtd https://github.com/ezpzfile/ezpzfile-jtd/blob/main/docs/spec/JTD-FORMAT.md https://github.com/OpenJTD/rjtd https://github.com/OpenJTD/spec https://github.com/omote-masahito/jtdlib https://github.com/KHiyowa/tika-jtd |
| jfw, jvw, jbw, juw, jaw, jtw, jsw, jxw | 一太郎文書（Ver.7 以前） | 一太郎の古い版の文書。jfw/jvw は 7、jbw/juw は 6、jaw/jtw は 5、jsw は 4、jxw は 2・3。7 は今の一太郎と同じ表示。2〜6 は本文・表の罫線（線種・色）・用紙・段組と、文字の大きさ・書体・太字・斜体・色・下線・網掛け・囲み・取消線を出す。4〜6 は貼った図も出す。2・3 の用紙は同じ名前の .ctl があれば使う。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E4%B8%80%E5%A4%AA%E9%83%8E http://www.namazu.org/ |

### 発表・図解

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| pptx, pptm, potx, potm, ppsx, ppsm | PowerPoint プレゼンテーション（OOXML） | Microsoft PowerPoint の現行形式。XML を ZIP にまとめた構造。potx/potm はテンプレート、ppsx/ppsm はスライドショー形式。 | ISO/IEC 29500、ECMA-376（Office Open XML） | https://ja.wikipedia.org/wiki/Office_Open_XML https://ecma-international.org/publications-and-standards/standards/ecma-376/ https://github.com/yukiyokotani/office-open-xml-viewer |
| ppt, pps, pot | PowerPoint 97-2003（旧バイナリ） | Office 2003 以前の PowerPoint のバイナリ形式。pps はスライドショー、pot はテンプレート。 | Microsoft Open Specification [MS-PPT] | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51 https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/ https://github.com/yukiyokotani/office-open-xml-viewer |
| odp, otp, fodp | OpenDocument プレゼンテーション | LibreOffice Impress 等のプレゼンテーション形式。XML を ZIP にまとめた構造で、fodp は ZIP でない単一 XML（フラット形式）。otp はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html https://github.com/yukiyokotani/office-open-xml-viewer https://github.com/Spuds0588/OpenDocument-Engine-Suite |
| odg, otg, fodg | OpenDocument 図形描画 | LibreOffice Draw 等の図形描画形式。XML を ZIP にまとめた構造で、fodg は ZIP でない単一 XML（フラット形式）。otg はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html |
| vsdx, vsdm, vssx, vssm, vstx, vstm | Visio 図面 (2013 以降) | Microsoft Visio の図面・ステンシル・テンプレート。ページごとに図形・線・文字・画像・テーマの色を描く。塗りのグラデーションと模様（斜線など）も描く。テーマの影と 3D の効果は描かない。図形集 (ページに図形が無いステンシル) は、図形の見本を絵と名前の一覧で出す。 | [MS-VSDX] Visio Graphics Service VSDX File Format（Microsoft Open Specifications） | https://learn.microsoft.com/en-us/openspecs/sharepoint_protocols/ms-vsdx/ |
| vsd, vss, vst | Visio 図面 (2010 以前) | Microsoft Visio の古い形式の図面・ステンシル・テンプレート (OLE の入れ物)。Visio 4〜2010 の図面はページごとに図形・線・文字・画像を描く。それより前の図面は、読めなければ中の縮小画像を出す。図形集は、図形の見本を絵と名前の一覧で出す。 | 非公開（OLE の中の Visio の内部形式。読み方は libvisio を参考にした） | https://ja.wikipedia.org/wiki/Microsoft_Visio https://github.com/LibreOffice/libvisio |
| vsx | Visio の図形集 (XML、2003〜2010) | Microsoft Visio の XML 形式のステンシル。図形の見本を絵と名前の一覧で出す (図形を描けないときは、ファイルに入っているアイコン)。図面の .vdx とテンプレートの .vtx は表示できない。 | DatadiagramML (Microsoft の XML for Visio) | https://learn.microsoft.com/en-us/office/client-developer/visio/visio-xml-reference |
| jhd, jhdc, jhtc | 花子の図面 | ジャストシステムの図形ソフト「花子」（9 以降）の図面。頁ごとに図形・文字・貼った画像を出す（文字は色・書体・太字・斜体・下線・囲み線・取消線・網掛け・中抜き・反転・回転・横と縦の倍率まで。影・半透明は出さない。隠してある画層も出さない）。圧縮した図面 (jhdc) とひな形 (jhtc) も同じ。花子 8 までの形式は次の行。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E8%8A%B1%E5%AD%90_%28%E3%82%B0%E3%83%A9%E3%83%95%E3%82%A3%E3%83%83%E3%82%AF%E3%82%BD%E3%83%95%E3%83%88%29 |
| jbh, jah, jsh | 花子の図面（古い形） | 花子 8 までの図面のうち、jbh・jah・jsh。図形と文字を出す（文字の色は jbh だけ。jsh の色は赤と黒だけで、線の太さ・種類は出さない。書体は出さない。画像・複数の頁は扱わない）。dra は表示できない。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E8%8A%B1%E5%AD%90_%28%E3%82%B0%E3%83%A9%E3%83%95%E3%82%A3%E3%83%83%E3%82%AF%E3%82%BD%E3%83%95%E3%83%88%29 |

### 電子書籍

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| epub | EPUB | 電子書籍の形式。XHTML の本文・CSS・画像と、目録（OPF）・目次を ZIP にまとめたもの。文字の大きさに合わせて流し直すリフロー型と、ページの見た目を固定した固定レイアウト型がある。日本語の縦書き・ルビ・図（SVG）・数式（MathML）に対応する。 | EPUB 3.3（W3C 勧告 2023）、ISO/IEC 23736。旧版は IDPF の EPUB 2.0.1 | https://ja.wikipedia.org/wiki/EPUB https://www.w3.org/TR/epub-33/ |
| mobi, prc | Mobipocket | Mobipocket Reader と初めの頃の Kindle の電子書籍。本文は古い書き方の HTML。後ろに KF8 を持つものは、そちらを出す。著作権保護（DRM）のかかったものは開けない。 | 非公開（公開の解析資料あり） | https://ja.wikipedia.org/wiki/Mobipocket https://wiki.mobileread.com/wiki/MOBI |
| azw, azw3 | Kindle の電子書籍（KF8） | Amazon Kindle の電子書籍。AZW3（KF8）は HTML5・CSS で、縦書き・ルビ・固定レイアウトに対応する。購入した本は著作権保護（DRM）がかかっていて開けない。 | 非公開（公開の解析資料あり） | https://ja.wikipedia.org/wiki/Amazon_Kindle https://wiki.mobileread.com/wiki/KF8 |
| cbz, cbr, cb7, cbt | 漫画の書庫（Comic Book Archive） | ページの画像を並べただけの書庫。CBZ は ZIP、CBR は RAR、CB7 は 7z、CBT は tar。画像を名前の順に 1 ページずつ出す。ComicInfo.xml があれば題名・著者・右開き・栞を読む。 | 決まった仕様書は無い（ComicInfo.xml は ComicRack の形） | https://en.wikipedia.org/wiki/Comic_book_archive |

### マークアップ文書・数式

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| html, htm, xhtml, xht | HTML（Web ページ） | Web ページの記述言語。古い成果品の報告書・閲覧用の目次のページなどに使われる。Qolédé では「ページ」でスクリプトを動かさずに表示し（成果品の中の画像・CSS だけを使い、外へは読みに行かない）、「文字」でソースを見る。フレームのページは中のページへのリンクの一覧にする。 | WHATWG HTML Living Standard | https://html.spec.whatwg.org/ |
| tex, ltx, latex | LaTeX 文書 | 組版ソフト TeX・LaTeX の元の文書。文字の中に章・数式・図・表の命令を書く。Qolédé では「ページ」で読みやすい形に直して表示する（組んだ紙とは改行・改ページ・図の位置が違う）。\input のファイルと画像は同じ成果品の中から読む。 | LaTeX Project の公開文書（LaTeX2e） | https://ja.wikipedia.org/wiki/LaTeX https://www.latex-project.org/help/documentation/ https://github.com/tmke8/math-core |
| md, markdown | Markdown | プレーンテキストに簡単な記号で見出しや強調を付ける軽量マークアップ記法。README やドキュメントに広く使われる。 | CommonMark 仕様が事実上の標準 | https://ja.wikipedia.org/wiki/Markdown https://spec.commonmark.org/ https://github.com/markdown-it/markdown-it |
| mml, mathml | MathML | 数式を XML で書く形式。Web ページや Word などとの受け渡しに使われる。Qolédé では数式の形で表示する（意味だけを書いた Content MathML は文字だけ）。 | W3C 勧告 MathML 3.0 = ISO/IEC 40314、MathML Core | https://ja.wikipedia.org/wiki/Mathematical_Markup_Language https://www.w3.org/TR/MathML3/ https://www.w3.org/TR/mathml-core/ |
| odf, fodf | OpenDocument 数式 | LibreOffice Math 等の数式文書形式。数式を MathML で持つ。fodf は ZIP でない単一 XML（フラット形式）。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html |

### メール・保存した Web ページ

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| eml | メール（EML） | 電子メール 1 通をそのまま保存したファイル。件名・差出人・宛先・日付・本文と添付ファイルを含む。署名つきのメール（S/MIME）は署名を確かめずに中身を出す。打合せの記録として納めることがある。 | RFC 5322・MIME (RFC 2045〜2047) | https://ja.wikipedia.org/wiki/MIME https://www.rfc-editor.org/rfc/rfc5322 https://www.rfc-editor.org/rfc/rfc2045 |
| msg, oft | Outlook のメール（MSG） | Microsoft Outlook でメール 1 通（.oft はひな形）を保存したファイル。Qolédé では .eml の形に読み替えて、件名・差出人・宛先・日付・本文と添付ファイルを表示する。 | [MS-OXMSG]・[MS-CFB] (Microsoft の公開仕様) | https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxmsg/ |
| mht, mhtml | Web ページ（MHTML） | Web ページを画像ごと 1 つのファイルに保存したもの (ブラウザーの「名前を付けて保存」の「Web ページ、単一ファイル」)。 | RFC 2557 | https://ja.wikipedia.org/wiki/MHTML https://www.rfc-editor.org/rfc/rfc2557 |

## 2. 表・データ管理

### 表計算・グラフ

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| xlsx, xlsm, xltx, xltm | Excel ブック（OOXML） | Microsoft Excel の現行表計算形式。XML を ZIP にまとめた構造。xlsm はマクロ有効ブック、xltx/xltm はテンプレート。 | ISO/IEC 29500、ECMA-376（Office Open XML） | https://ja.wikipedia.org/wiki/Office_Open_XML https://ecma-international.org/publications-and-standards/standards/ecma-376/ https://github.com/yukiyokotani/office-open-xml-viewer |
| xls, xlt | Excel 97-2003 ブック（旧バイナリ） | Office 2003 以前の Excel のバイナリ形式。xlt はテンプレート。 | Microsoft Open Specification [MS-XLS] | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51 https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/ https://github.com/yukiyokotani/office-open-xml-viewer https://github.com/nolze/msoffcrypto-tool |
| ods, ots, fods | OpenDocument スプレッドシート | LibreOffice Calc 等の表計算形式。XML を ZIP にまとめた構造で、fods は ZIP でない単一 XML（フラット形式）。ots はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html https://github.com/yukiyokotani/office-open-xml-viewer https://github.com/Spuds0588/OpenDocument-Engine-Suite https://github.com/GitHubNewbie0/odf-kit |
| odc, otc, fodc | OpenDocument グラフ | LibreOffice 等のグラフ文書形式。グラフ 1 つとその元の数値を持つ。fodc は ZIP でない単一 XML（フラット形式）、otc はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html |
| jsd, jst | 三四郎のブック | ジャストシステムの表計算ソフト「三四郎」（8 以降）のブックとテンプレート。セルの値・表示形式・列の幅・行の高さ・罫線・書体・塗り・文字の色・結合・線・コメント・縦書き・貼り付けた画像・文字の枠・グラフを出す（式は保存された結果。グラフは種類を置き換えて描くものがある）。圧縮した jsdc は対象外。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E4%B8%89%E5%9B%9B%E9%83%8E_%28%E8%A1%A8%E8%A8%88%E7%AE%97%E3%82%BD%E3%83%95%E3%83%88%29 |
| jac | 三四郎のワークシート（古い形） | 三四郎の古い版のワークシート（一太郎 Ver.4〜6 と同じ入れ物の形と、Multiplan の形の 2 つ）。セルの値・小数の桁・そろえ・列の幅・罫線を出す（式は保存された結果。書体・グラフは出さない）。 | 仕様非公開（ジャストシステム） | https://ja.wikipedia.org/wiki/%E4%B8%89%E5%9B%9B%E9%83%8E_%28%E8%A1%A8%E8%A8%88%E7%AE%97%E3%82%BD%E3%83%95%E3%83%88%29 |
| wk1, wks, wj2, wk3, wj3, wk4, wt4, wj4, 123 | Lotus 1-2-3 ワークシート | 表計算ソフト Lotus 1-2-3 のワークシート。wt4 はひな形、wj2・wj3 は日本語版。セルの値・列の幅・表示形式・罫線を出す。.123・.wk4・.wt4 は行の高さ・地の色・字の色と飾りも出す。.wk4・.wt4 はグラフ（色は既定。シートの後ろのグラフのシートに出す）と、図形の一部（直線・四角・ボタン・文字の箱・枠飾り。ボタンは見た目だけ）も出す。.wk3 は同じフォルダーの同じ名前の .fm3 があれば、書体・大きさ・罫線・行の高さを出す。.123 は図形の直線も出す。式は保存された結果。 | Lotus（リリース 2 までの資料は公開、後の版は非公開） | https://ja.wikipedia.org/wiki/Lotus_1-2-3 https://libwps.sourceforge.net/ |

### データベース・表

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| mdb, accdb, mde, accde, accdr | Access データベース | Microsoft Access のデータベース。テーブルの一覧と中身を表で見る (Access 97〜2019 以降)。フォーム・レポート・クエリの結果は出さない。パスワードで暗号化した accdb は開けない。 | 非公開（Jet・ACE の内部形式。読み取りは mdb-reader による） | https://ja.wikipedia.org/wiki/Microsoft_Access https://github.com/andipaetzold/mdb-reader |
| dbf | DBF（dBASE の表） | dBASE のデータベースの表の形式。シェープファイルの属性（地物ごとの 1 行）を持つ。Qolédé では CSV と同じ表にして表示する。文字コードは .cpg、無ければ言語ドライバ ID、それも無ければ中身から推定（UTF-8 か Shift_JIS）。 | dBASE III+ のファイル構造（シェープファイルの属性は Esri Shapefile Technical Description） | https://en.wikipedia.org/wiki/.dbf https://www.dbase.com/Knowledgebase/INT/db7_file_fmt.htm https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf |

### 区切りテキストの表

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| csv | CSV（Comma-Separated Values） | 表データをカンマ区切り・1行1レコードで表すテキスト形式。表計算ソフトやデータベースとの受け渡しに広く使われる。 | RFC 4180 | https://ja.wikipedia.org/wiki/Comma-Separated_Values https://www.rfc-editor.org/rfc/rfc4180 |
| tsv, tab | TSV（Tab-Separated Values） | CSV の区切り文字をタブに変えたもの。値にカンマを含む表データで扱いやすい。 | CSV（RFC 4180）のタブ区切り版（慣行形式） | https://ja.wikipedia.org/wiki/Comma-Separated_Values https://www.rfc-editor.org/rfc/rfc4180 |

### 工程

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| mpp, mpt | MS Project の計画 | Microsoft Project の計画・テンプレート。作業の表 (ID・作業名・期間・開始日・終了日・先行作業・リソース名。あれば WBS・期限・制約・優先度・カレンダーとメモの印) とガントチャート、リソースの一覧、実績と費用 (値があるもの)、ユーザー設定の列 (値があるもの)、メモ、カレンダーを出す。Project 98 以降の形式を読む。XML (MSPDI) で保存したものも同じく見る。 | 非公開（OLE の中の Project の内部形式。読み方は mppwriter (MIT) と MPXJ (LGPL-2.1 以降) を参考にした）。XML は Microsoft Project XML Schema (MSPDI) | https://learn.microsoft.com/en-us/office-project/xml-data-interchange/project-xml-data-interchange-schema-reference https://github.com/kevinmcaleer/pymppwriter https://github.com/joniles/mpxj |

## 3. 画像

### 画素の画像 (ラスター)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| tif, tiff | TIFF（Tagged Image File Format） | タグで画像の性質を記述する汎用ラスター形式。無圧縮から可逆・非可逆圧縮まで対応し、スキャン図面や写真の保存に広く使われる。Qolédé では、位置の情報を持つもの（GeoTIFF）を国土地理院の地図に重ねられる。 | TIFF 6.0 仕様、JIS X 9205（派生の TIFF/IT は ISO 12639） | https://ja.wikipedia.org/wiki/Tagged_Image_File_Format https://www.itu.int/itudoc/itu-t/com16/tiff-fx/docs/tiff6.pdf https://www.loc.gov/preservation/digital/formats/fdd/fdd000022.shtml https://libtiff.gitlab.io/libtiff/ https://libtiff.gitlab.io/libtiff/specification/bigtiff.html |
| jpg, jpeg, jpe, jfif, jif, pjpeg, pjp | JPEG | 写真向けの非可逆圧縮の画像形式。ファイルの形は JFIF、デジタルカメラの写真は撮影情報を持つ Exif の形が多い。 | ISO/IEC 10918-1 = ITU-T T.81 = JIS X 4301。ファイル形式は ISO/IEC 10918-5 = ITU-T T.871（JFIF） | https://ja.wikipedia.org/wiki/JPEG https://www.w3.org/Graphics/JPEG/itu-t81.pdf https://www.itu.int/rec/T-REC-T.81 https://www.itu.int/rec/T-REC-T.871 https://github.com/libjpeg-turbo/libjpeg-turbo |
| png | PNG（Portable Network Graphics） | 可逆圧縮のラスター画像形式。透過（アルファチャンネル）に対応し、Web 画像の標準形式のひとつ。 | ISO/IEC 15948、W3C 勧告（第3版 2025 で APNG・HDR が正式化） | https://ja.wikipedia.org/wiki/Portable_Network_Graphics https://www.w3.org/TR/png-3/ |
| apng | APNG（Animated PNG） | PNG をアニメーション対応に拡張した形式。PNG の1フレーム目だけ読めるソフトでは静止画として表示される後方互換性を持つ。 | PNG の拡張として策定され、PNG 第3版に取り込まれた | https://ja.wikipedia.org/wiki/APNG https://www.w3.org/TR/png-3/ |
| gif | GIF（Graphics Interchange Format） | 256色までのパレット画像形式。簡易アニメーション（アニメーションGIF）に対応し、Web で長く使われてきた。 | CompuServe GIF89a 仕様 | https://ja.wikipedia.org/wiki/Graphics_Interchange_Format https://www.w3.org/Graphics/GIF/spec-gif89a.txt |
| webp | WebP | Google が開発した画像形式。非可逆・可逆圧縮と透過・アニメーションに対応し、JPEG/PNG より小さいファイルサイズを狙う。 | RFC 9649（IETF） | https://ja.wikipedia.org/wiki/WebP https://www.rfc-editor.org/rfc/rfc9649 |
| bmp | BMP（Windows bitmap） | Windows の標準ラスター画像形式。基本的に無圧縮でファイルサイズが大きい。 | Microsoft（仕様は限定的に公開） | https://ja.wikipedia.org/wiki/Windows_bitmap https://learn.microsoft.com/en-us/windows/win32/gdi/bitmap-storage |
| ico, cur | ICO / CUR | Windows のアイコン（ico）とマウスカーソル（cur）の形式。中身はほぼ同構造で、複数サイズの画像を格納できる。 | Microsoft（仕様は限定的に公開） | https://ja.wikipedia.org/wiki/ICO_(ファイルフォーマット) https://learn.microsoft.com/en-us/previous-versions/ms997538(v=msdn.10) |
| jbg, jbig, bie | JBIG | 白黒の画像を、まわりの画素から次の画素を当てながら可逆で圧縮する形式。粗い絵から順に送る段階表示と、灰色の画像 (ビットの面ごと) にも対応する。ファクスやスキャン図面で使われた。 | ISO/IEC 11544、ITU-T T.82（ファクス向けの使い方は T.85） | https://ja.wikipedia.org/wiki/JBIG https://www.itu.int/rec/T-REC-T.82 https://www.itu.int/rec/T-REC-T.85 https://www.cl.cam.ac.uk/~mgk25/jbigkit/ |
| jb2, jbig2 | JBIG2 | JBIG の後継の白黒画像の圧縮形式。同じ文字の形を 1 度だけ持つので文書のスキャンが小さくなる。複数ページを持てる。PDF の中の白黒画像の圧縮にも使われる。 | ISO/IEC 14492、ITU-T T.88 | https://ja.wikipedia.org/wiki/JBIG2 https://www.itu.int/rec/T-REC-T.88 https://jbig2dec.com/ https://github.com/agl/jbig2enc |
| jxl | JPEG XL | JPEG の後継を狙う次世代画像形式。可逆・非可逆圧縮、HDR、広色域に対応し、既存 JPEG からの可逆移行も可能。 | ISO/IEC 18181 | https://ja.wikipedia.org/wiki/JPEG_XL https://jpeg.org/jpegxl/ https://www.iso.org/standard/85066.html https://github.com/tirr-c/jxl-oxide |
| heic, heif, heifs, heics, avci, avcs, hif | HEIF（High Efficiency Image File Format） | 画像を HEVC 等で符号化して格納するコンテナ形式。スマートフォンの写真の保存形式として普及している。heic は HEVC 符号化、avci・avcs は AVC 符号化、hif はデジタルカメラが使う 10 ビットの HEIF の拡張子。 | ISO/IEC 23008-12。符号化は HEVC（ISO/IEC 23008-2 = ITU-T H.265）、AVC（ISO/IEC 14496-10 = ITU-T H.264）など | https://ja.wikipedia.org/wiki/High_Efficiency_Image_File_Format https://www.itu.int/rec/T-REC-H.265 https://www.itu.int/rec/T-REC-H.264 |
| avif | AVIF（AV1 Image File Format） | 動画符号化 AV1 で静止画を符号化し HEIF コンテナに格納する形式。高圧縮と HDR 対応が特徴。 | AOMedia の AVIF 仕様（コンテナは ISO/IEC 23008-12 ベース） | https://ja.wikipedia.org/wiki/AVIF https://aomediacodec.github.io/av1-avif/ |
| jp2, j2k, j2c, jpx, jpf, jpc | JPEG 2000 | ウェーブレット変換を使う JPEG の後継形式。可逆圧縮や段階的表示に対応する。jp2 が基本のファイル形式、jpx は Part 2 拡張、j2k/j2c/jpc は裸のコードストリーム。 | ISO/IEC 15444-1 = ITU-T T.800 | https://ja.wikipedia.org/wiki/JPEG_2000 https://jpeg.org/jpeg2000/ https://www.itu.int/rec/T-REC-T.800 https://github.com/uclouvain/openjpeg |
| jxr, hdp, wdp | JPEG XR | Microsoft の HD Photo を基に標準化された画像形式。可逆・非可逆圧縮と高ビット深度・HDR に対応する。hdp・wdp は前身の HD Photo / Windows Media Photo の拡張子。 | ISO/IEC 29199-2 = ITU-T T.832 | https://ja.wikipedia.org/wiki/JPEG_XR https://jpeg.org/jpegxr/ https://www.itu.int/rec/T-REC-T.832 https://github.com/4creators/jxrlib |
| odi, oti, fodi | OpenDocument 画像 | OpenDocument の画像文書形式。1 枚の画像を枠に入れて持つ。fodi は ZIP でない単一 XML（フラット形式）、oti はテンプレート。 | ISO/IEC 26300、OASIS OpenDocument | https://ja.wikipedia.org/wiki/OpenDocument https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html |

### 描画命令の画像 (ベクター)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| svg, svgz | SVG（Scalable Vector Graphics） | XML で図形を記述するベクター画像形式。拡大しても劣化しない。svgz は SVG を gzip 圧縮したもの。レイヤー化工事写真（J-COMSIA）もこの形式で、Qolédé はレイヤーの表示に対応する。 | W3C 勧告 SVG 1.1（SVG 2 は勧告候補）、JIS X 4197 | https://ja.wikipedia.org/wiki/Scalable_Vector_Graphics https://www.w3.org/TR/SVG11/ https://www.w3.org/TR/SVG2/ |
| emf, emz | EMF（Enhanced Metafile） | Windows の画面・印刷の描画命令（GDI）を並べたベクター画像形式。Office の図やアプリのコピー・貼り付けで使われる。GDI+ の命令を持つ EMF+ もある。emz は EMF を gzip 圧縮したもの。 | Microsoft の公開仕様書 [MS-EMF]・[MS-EMFPLUS] | https://ja.wikipedia.org/wiki/Windows_Metafile https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emf/91c257d7-c39d-4a36-9b1f-63e3f73d30ca https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emfplus/5f92c789-64f2-46b5-9ed4-15a9bb0946c6 |
| wmf, wmz | WMF（Windows Metafile） | EMF の前の、16 ビットの Windows の描画命令を並べたベクター画像形式。クリップアートなどに広く使われた。wmz は WMF を gzip 圧縮したもの。 | Microsoft の公開仕様書 [MS-WMF] | https://ja.wikipedia.org/wiki/Windows_Metafile https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-wmf/4813e7fd-52d0-4f42-965f-228c8b7488d2 |

## 4. 図面 (2 次元 CAD)

### 電子納品の形式 (SXF)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| p21 | SXF P21形式（STEP物理ファイル） | 国土交通省の CAD データ交換仕様 SXF の国際標準準拠形。STEP のテキスト表現で図面を記述し、電子納品の標準形式。Qolédé では、中身が 3D の STEP（AP203・AP214・AP242 など）の .p21 は 3D で開く。 | ISO 10303-21（STEP Part 21）。SXF Ver.3.1 仕様に基づく | https://ja.wikipedia.org/wiki/SXF https://en.wikipedia.org/wiki/STEP-file https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://www.iso.org/standard/63141.html https://github.com/yumioka/mathacad https://github.com/monozukuri-ai/ezsxf https://github.com/zumen-jp/zumen |
| sfc, sxf | SXF SFC形式（フィーチャコメント形式） | SXF の国内専用の形式。独自に定めたテキストの物理ファイル（フィーチャコメントファイル）で、P21 より小さく扱いやすいが、国際標準ではない。拡張子は SXF Ver.1.0 では .sxf、Ver.2.0（2001 年）から .sfc。 | SXF Ver.3.1 仕様書 附属書 SFC 編（国内専用のテキスト形式）。拡張子の変更は SXF Ver.2.0 の改定 | https://ja.wikipedia.org/wiki/SXF https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://github.com/yumioka/mathacad https://github.com/monozukuri-ai/ezsxf https://github.com/zumen-jp/zumen |
| p2z | SXF P2Z形式 | P21 図面ファイル（属性ファイル SAF やラスタを含む）を ZIP で圧縮したもの。電子納品では P21 の代わりに出せる。 | CAD 製図基準（SXF(P21) 形式を ZIP で圧縮、拡張子 P2Z） | https://ja.wikipedia.org/wiki/SXF https://en.wikipedia.org/wiki/STEP-file https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://github.com/yumioka/mathacad https://github.com/monozukuri-ai/ezsxf |
| sfz | SXF SFZ形式 | SFC 図面ファイル（属性ファイルやラスタを含む）を ZIP で圧縮したもの。 | 国土交通省 CAD データ交換仕様 SXF Ver.3.1 | https://ja.wikipedia.org/wiki/SXF https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://github.com/yumioka/mathacad https://github.com/monozukuri-ai/ezsxf |
| saf | SAF（SXF 属性ファイル） | SXF Ver.3.0 以降で図形に付けた属性を格納するファイル。図面ファイルと同じ名前で拡張子だけが SAF、中身は XML。 | SXF Ver.3.1 仕様書 附属書 属性付加機構編 | https://ja.wikipedia.org/wiki/SXF https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://github.com/monozukuri-ai/ezsxf |

### 交換用

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| dxf | DXF（Drawing Exchange Format） | Autodesk が公開する CAD データ交換形式。テキスト（またはバイナリ）で図面を記述し、多くの CAD が読み書きできる。 | Autodesk が公開する DXF Reference | https://ja.wikipedia.org/wiki/DXF https://images.autodesk.com/adsk/files/autocad_2012_pdf_dxf-reference_enu.pdf https://github.com/yumioka/mathacad https://github.com/mozman/ezdxf https://ezdxf.readthedocs.io/en/stable/dxfinternals/index.html https://github.com/LibreCAD/libdxfrw https://github.com/node-projects/acad-ts |

### 各社の CAD

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| dwg | DWG | AutoCAD のネイティブ図面形式。CAD 図面の事実上の標準だが、仕様は非公開。 | 仕様非公開 | https://ja.wikipedia.org/wiki/DWG https://www.opendesign.com/files/guestdownloads/OpenDesign_Specification_for_.dwg_files.pdf https://github.com/yumioka/mathacad https://github.com/LibreDWG/libredwg https://github.com/LibreDWG/libredwg/blob/master/src/dwg.spec https://github.com/ezpzfile/ezpzfile-cad https://github.com/node-projects/acad-ts https://github.com/DomCR/ACadSharp https://github.com/hakanaktt/acadrust https://github.com/monozukuri-ai/ezdwg https://github.com/LibreCAD/libdxfrw |
| jww, jwc, jws, jwk | Jw_cad 形式（JWW / JWC / JWS / JWK） | フリーの汎用 CAD「Jw_cad」の図面形式。jww が現行形式、jwc が旧（DOS版）形式、jws は図形登録（部品）のファイル、jwk は旧（DOS版）の図形（部品）のファイル。 | 作者がデータ形式の説明（jwdatafmt.txt）を公開（JWW・JWS のみ。JWC・JWK は非公開） | https://ja.wikipedia.org/wiki/Jw_cad https://www.jwcad.net/jwdatafmt.txt https://github.com/monozukuri-ai/ezjww https://github.com/monozukuri-ai/ezjww/blob/main/docs/JWC_FORMAT.md https://github.com/monozukuri-ai/ezjww/blob/main/docs/JWS_FORMAT.md https://github.com/yumioka/mathacad https://github.com/cool0707/cad-viewer-plus https://github.com/tetsuo-m/jwwkit https://github.com/hirakihirayama/soul/tree/main/tools/jww-reader |
| dgn | DGN（MicroStation 形式） | Bentley Systems の MicroStation の図面形式。プラント・インフラ分野で使われる。 | V7 は ISFF として公開、V8 は Bentley 非公開 | https://en.wikipedia.org/wiki/DGN https://github.com/monozukuri-ai/ezdgn https://github.com/monozukuri-ai/ezdgn/blob/main/docs/v8/FORMAT_NOTES.md https://github.com/TNYCL/cadkit/blob/main/docs/dgn/FORMAT_NOTES.md |
| dcz, bcz, pzd | DynaCAD 図面 | CAD「DynaCAD」の図面ファイル（DynaCAD 7 以降）。bcz は同じ形の控え、pzd は部品 1 つのファイル。営繕工事の電子納品では、オリジナル形式として ORG フォルダに入ることがある。形式は公開されていない。Qolédé では見本を読んで確かめた読み方で、線・折れ線・円・円弧・楕円・楕円弧・傾いた長方形・文字・矢印・点の印・部品の配置を描く（色は図面の中の 256 色の表、レイヤーは図面のレイヤー）。寸法・ハッチング（塗りつぶしと模様の線）も描き、閉じた図形の面を塗り、地は図面の用紙の色にする。表示の枠での切り取り・複数の用紙は扱わない参考表示。 | 非公開（作者の手元の見本 DynaCAD7・9・12・16・21 で確かめた） | https://dynacad.jp/products/dynacad/ |

### 配布用

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| dwf | DWF（Design Web Format） | Autodesk の配布用図面形式。DWG より軽く、閲覧・印刷向けに図面を公開するために使われる。 | Autodesk の Design Web Format（DWF Toolkit で仕様公開） | https://en.wikipedia.org/wiki/Design_Web_Format https://github.com/monozukuri-ai/ezdwf |
| dwfx | DWFx | DWF の後継で、XPS（XML Paper Specification）ベースの配布用図面形式。 | Autodesk の Design Web Format（XPS ベース） | https://en.wikipedia.org/wiki/Design_Web_Format https://github.com/monozukuri-ai/ezdwf |
| w2d | W2D | DWF に含まれる 2D ベクター画像ストリームの形式。単独ファイルとして現れることもある。 | Autodesk の Design Web Format の一部 | https://en.wikipedia.org/wiki/Design_Web_Format https://github.com/monozukuri-ai/ezdwf |

## 5. 3 次元

### BIM/CIM

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| ifc | IFC（Industry Foundation Classes） | BIM/CIM のモデル交換用データ形式。建物・土木構造物の形状と属性をベンダ中立に記述する。Qolédé では専用ビューで表示する。 | ISO 16739-1（buildingSMART） | https://ja.wikipedia.org/wiki/Industry_Foundation_Classes https://technical.buildingsmart.org/standards/ifc/ https://www.iso.org/standard/84123.html https://github.com/ThatOpen/engine_web-ifc https://github.com/IfcOpenShell/IfcOpenShell |

### CAD の立体 (面と線の定義)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| stp, step | STEP（3D の製品モデル） | 製品の 3D 形状と組立て構成を交換する国際標準形式。中身は STEP のテキスト表現で、AP203・AP214・AP242 などの応用プロトコルがある。Qolédé では 3D で表示する。 | ISO 10303（ファイルの書き方は ISO 10303-21） | https://en.wikipedia.org/wiki/ISO_10303-21 https://www.iso.org/standard/63141.html https://github.com/kovacsv/occt-import-js https://github.com/Open-Cascade-SAS/OCCT |
| igs, iges | IGES（Initial Graphics Exchange Specification） | CAD 間で 3D・2D の形状を交換する古典的なテキスト形式。80 桁の固定長の行で書く。Qolédé では 3D で表示する。 | ANSI の IGES 5.3（US PRO/IPO-100） | https://ja.wikipedia.org/wiki/IGES https://github.com/kovacsv/occt-import-js https://github.com/Open-Cascade-SAS/OCCT |
| brep, brp | BREP（Open CASCADE の形状形式） | Open CASCADE Technology の境界表現（B-rep）の形状をテキストで書き出した形式。Qolédé では 3D で表示する。 | Open CASCADE Technology の BRep Format | https://dev.opencascade.org/doc/overview/html/specification__brep_format.html https://github.com/Open-Cascade-SAS/OCCT |

### 三角形などの面 (メッシュ)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| gltf, glb | glTF（GL Transmission Format） | 3D の形と材質を軽く受け渡すための形式。gltf は JSON と別ファイルの .bin・画像、glb はそれらを 1 つにまとめたバイナリ。Qolédé では 3D で表示する（同じフォルダの .bin も読む）。 | Khronos Group の glTF 2.0（ISO/IEC 12113） | https://ja.wikipedia.org/wiki/GlTF https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html https://github.com/KhronosGroup/glTF https://github.com/KhronosGroup/glTF/blob/main/extensions/README.md https://github.com/zeux/meshoptimizer https://github.com/google/draco https://github.com/ezpzfile/ezpzfile-cad |
| obj | Wavefront OBJ | Wavefront が公開した 3D 形状のテキスト形式。頂点・法線・テクスチャ座標と面を記述し、3DCG ソフト間の交換に広く使われる。Qolédé では 3D で表示し（同じフォルダの .mtl の色も使う）、点群としても見られる。 | Wavefront の公開形式 | https://ja.wikipedia.org/wiki/Wavefront_.objファイル https://paulbourke.net/dataformats/obj/ https://github.com/ezpzfile/ezpzfile-cad |
| stl | STL（3D の三角形の面） | 3D プリンタや CAD で使われる、形を三角形の面だけで表す形式。ASCII とバイナリがあり、単位や色の決まりは無い。Qolédé では 3D で表示する（単位は大きさから見立てる）。 | 3D Systems が定めた形式（事実上の標準） | https://ja.wikipedia.org/wiki/Standard_Triangulated_Language https://github.com/ezpzfile/ezpzfile-cad |
| fbx | FBX | 3DCG ソフト間で形・材質・階層を受け渡す形式。バイナリと ASCII がある。Qolédé では 3D で形と色と貼った画像を表示する（アニメーションは描かない）。 | Autodesk の形式（仕様は非公開） | https://ja.wikipedia.org/wiki/FBX https://github.com/ezpzfile/ezpzfile-cad https://github.com/assimp/assimp |
| 3ds | 3DS（3D Studio） | 古い 3D Studio のバイナリ形式。形・材質・物の階層を塊（チャンク）で持つ。Qolédé では 3D で表示する。 | Autodesk 3D Studio の形式（仕様は非公開） | https://en.wikipedia.org/wiki/.3ds https://github.com/ezpzfile/ezpzfile-cad |

### 点群

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| las | LAS | LiDAR（レーザ測量）の点群交換用バイナリ形式。座標のほか反射強度・分類・色などを持てる点群の業界標準。 | ASPRS LAS 1.4 仕様 | https://en.wikipedia.org/wiki/LAS_file_format https://lasformat.org/ |
| laz | LAZ | LAS を LASzip で可逆圧縮した形式。中身は LAS と等価で、ファイルサイズが大幅に小さい。 | LASzip による可逆圧縮（LAS 1.4 ベース） | https://en.wikipedia.org/wiki/LAS_file_format https://laszip.org/ https://github.com/tmontaigu/laz-rs |
| ply | PLY（Polygon File Format） | 研究用に作られた 3D 形状形式。頂点・面に色や法線などの属性を持て、ASCII とバイナリの両形式がある。点群の格納にも使われる。 | 公開されている形式（Polygon File Format。正式な規格なし） | https://ja.wikipedia.org/wiki/PLY_(%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB%E5%BD%A2%E5%BC%8F) https://paulbourke.net/dataformats/ply/ |
| pcd | PCD（Point Cloud Data） | Point Cloud Library（PCL）の点群形式。テキストヘッダで各点のフィールドを宣言し、ASCII／バイナリで点列を格納する。 | Point Cloud Library（PCL）の形式仕様 | https://en.wikipedia.org/wiki/Point_Cloud_Library https://pointclouds.org/documentation/tutorials/pcd_file_format.html |
| ptx | PTX | Leica Geosystems の ASCII 点群形式。スキャンごとにスキャナ位置や変換行列のヘッダを持ち、格子状に並んだ点を記録する。 | Leica Geosystems の形式（Cyclone の ASCII 交換形式） | https://en.wikipedia.org/wiki/Point_cloud |
| pts | PTS | Leica Geosystems の ASCII 点群形式。先頭行に点数を置き、各行に X Y Z・反射強度・RGB を並べる。 | Leica Geosystems の形式（Cyclone の ASCII 交換形式） | https://en.wikipedia.org/wiki/Point_cloud |
| e57 | E57 | 3D スキャナの点群交換用標準形式。バイナリ部と XML 部からなり、点群とスキャン画像・姿勢情報をベンダ中立に格納できる。 | ASTM E2807 | http://www.libe57.org/ https://www.astm.org/e2807-11r19e01.html |
| xyz | XYZ（点群テキスト） | 1行に1点の X Y Z 座標（＋色など）を空白区切りで並べただけの単純なテキスト点群。決まった規格はなく、列の意味は出力ソフト依存。 | 慣行形式（正式な規格なし） | https://en.wikipedia.org/wiki/Point_cloud |

### 3D Gaussian Splatting

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| splat | SPLAT（3D Gaussian Splatting） | 3D Gaussian Splatting（3DGS）のガウス（位置・大きさ・回転・色・不透明度）を 1 つ 32 バイトで並べた簡単な 2 進形式。3DGS の学習結果の PLY（圧縮 PLY も）と同じく、半透明の楕円を重ねて描く。 | 慣行形式（正式な規格なし） | https://github.com/antimatter15/splat |
| sog | SOG（Spatially Ordered Gaussians） | PlayCanvas が公開した 3D Gaussian Splatting の圧縮形式。位置・回転・大きさ・色を無劣化の WebP 画像に並べ、メタ情報（meta.json）と一緒に ZIP に収めたもの。 | 公開されている形式（PlayCanvas の SOG 仕様） | https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/ |
| spz | SPZ（Niantic の 3D Gaussian Splatting） | Niantic が公開した 3D Gaussian Splatting の圧縮形式。位置（24 ビットの固定小数）・不透明度・色・大きさ・回転を並べ、全体を gzip で固めたもの。version 2・3 を開く。 | 公開されている形式（Niantic の spz のソース） | https://github.com/nianticlabs/spz |
| ksplat | KSPLAT（GaussianSplats3D の 3D Gaussian Splatting） | GaussianSplats3D（mkkellogg）の圧縮形式。点を区画・桶に分け、中心を桶の中心からの差の 16 ビット、大きさと回転を半精度浮動小数で並べたもの。version 0.1 以上を開く。 | 公開されている形式（GaussianSplats3D のソース） | https://github.com/mkkellogg/GaussianSplats3D |
| lcc | LCC（XGRIDS の 3D Gaussian Splatting） | XGRIDS（LixelKernity）の段階つきの形式。目録の .lcc と、同じフォルダの index.bin・data.bin・shcoef.bin・environment.bin を読む。 | 公開されている形式（XGRIDS の LCC Whitepaper） | https://github.com/xgrids/LCCWhitepaper |
| lcc2 | LCC2（XGRIDS の 3D Gaussian Splatting） | LCC の後の版。目録の .lcc2 が、SOG か SPZ の塊を木の形で参照する。 | 公開されている形式（splat-transform の読み取りを参考） | https://github.com/playcanvas/splat-transform |

## 6. 地図・測量

### 地物 (点・線・面)

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| shp | Shapefile（シェープファイル） | Esri が仕様を公開した GIS のベクター形式。点・線・面の図形（.shp）に、索引（.shx）・属性の表（.dbf）・座標系（.prj）・文字コード（.cpg）の同じ名前のファイルが付く。測量成果の水部・低密度ポリゴンなどで使われる。Qolédé では図形を CAD 図面と同じ画面に描き、同じフォルダの .dbf・.prj・.cpg を読む。図形を押すとその地物の属性を出す。 | Esri Shapefile Technical Description（1998） | https://ja.wikipedia.org/wiki/シェープファイル https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf |
| dm | DM（数値地形図データ・拡張 DM） | 公共測量の数値地形図（国土基本図・都市計画図など）のデータファイル。1 レコード 84 バイトの固定長の文字（多くは Shift_JIS）で、図郭（M）・レイヤー（H）・要素（E1 面・E2 線・E3 円・E4 円弧・E5 点・E6 方向・E7 注記・E8 属性）のレコードと座標のレコードが並ぶ。地物は 4 桁の分類コード（取得分類基準）で分ける。Qolédé では図郭と要素を図にし（レイヤーは分類コードごと）、要素を押すと分類コード・要素識別番号・属性数値などを出す。座標系はインデックスの座標系か国土基本図の図郭番号から決め、地図に重ねられる。 | 作業規程の準則 付録 7 公共測量標準図式「数値地形図データファイル仕様」 | https://www.gsi.go.jp/common/000258819.pdf |
| geojson | GeoJSON | JSON で点・線・面などの地理情報を表す形式。Web 地図でのデータ交換に広く使われる。 | RFC 7946 | https://ja.wikipedia.org/wiki/GeoJSON https://www.rfc-editor.org/rfc/rfc7946 |
| topojson | TopoJSON | GeoJSON の拡張。隣接する図形の共有境界を「弧（arc）」として1回だけ記録し、ファイルサイズを大幅に減らす。 | GeoJSON の拡張（TopoJSON の公開仕様） | https://raw.githubusercontent.com/topojson/topojson-specification/master/README.md |
| kml | KML（Keyhole Markup Language） | Google Earth 系の地理情報 XML 形式。地点・線・面や説明を記述し、地図上に表示する。 | OGC KML 2.2 / 2.3 | https://ja.wikipedia.org/wiki/Keyhole_Markup_Language https://www.ogc.org/standards/kml/ |
| kmz | KMZ | KML ファイル（と参照画像など）を ZIP で1つにまとめた形式。Qolédé では中の KML を取り出して表示する。 | KML（OGC KML 2.2 / 2.3）の ZIP 形 | https://en.wikipedia.org/wiki/KML https://www.ogc.org/standards/kml/ |
| gml | GML（Geography Markup Language） | 地理情報を表す XML 文法の国際標準。基盤地図情報など公的地理データでも使われる。数値標高モデル・測量のグリッドデータ（gml:GridCoverage・RectifiedGridCoverage）は、高さの段彩の図・3D で表示し、地図に重ねられる。 | ISO 19136、OGC Geography Markup Language | https://ja.wikipedia.org/wiki/Geography_Markup_Language https://www.ogc.org/standards/gml/ |

### 測量の成果

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| sim, sima | SIMA（測量データ共通フォーマット） | 日本測量システム工業会（JSIMA）が定めた、測量の成果を測量機・測量の CAD の間で受け渡す文字の形式。1 行が 1 つの記録（A01 座標、D00〜D99 画地、H01 縦断、I01・I02 横断など）で、文字コードは多くが Shift_JIS。Qolédé では座標の点と点名、画地（面積は座標法）、路線、縦断（高さを拡大）、横断を図にし、点や画地を押すと中身を出す。座標系は書かれていないので、地図に重ねるときは平面直角座標系の系を選ぶ。 | 測量データ共通フォーマット（SIMA）。JSIMA の仕様書 | https://www.jsima.or.jp/sima/index.html |

### 高さの格子

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| asc | ESRI ASCII グリッド | 格子の列・行の数、左下の座標、升の大きさ、値なしの値（ncols・nrows・xllcorner・yllcorner・cellsize・NODATA_value）の見出しに続けて、北の行から高さの値を並べた文字の形式。数値標高モデルの受け渡しに広く使われる。Qolédé では高さの段彩の図・3D で表示し、地図に重ねられる（座標系は同じ名前の .prj か、選んだ系）。 | Esri ASCII raster format | https://desktop.arcgis.com/en/arcmap/latest/manage-data/raster-and-images/esri-ascii-raster-format.htm |

### 地図の付随ファイル

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| prj | PRJ（座標系定義ファイル） | シェープファイル等に付随し、座標系・投影法を WKT（Well-Known Text）で記述したテキストファイル。 | ESRI の WKT 表記（シェープファイル付随ファイル） | https://en.wikipedia.org/wiki/Well-known_text_representation_of_coordinate_reference_systems https://www.ogc.org/standards/wkt-crs/ |
| cpg | CPG（文字コードの指定） | シェープファイルの .dbf の文字コード（UTF-8・SJIS・932 など）を 1 行で書いたテキストファイル。 | Esri の慣習（シェープファイル付随ファイル） | https://ja.wikipedia.org/wiki/シェープファイル |
| tfw, tifw, tiffw, jgw, jpgw, pgw, pngw, gfw, bpw, wld | ワールドファイル | 画像（TIFF/JPEG/PNG/GIF/BMP）に地理座標を与えるためのテキストファイル。アフィン変換の6係数を1行ずつ書く。拡張子は対象画像の形式ごとに決まる。wld は形式を問わない汎用名。 | ESRI の慣行形式 | https://en.wikipedia.org/wiki/World_file https://desktop.arcgis.com/en/arcmap/latest/manage-data/raster-and-images/world-files-for-raster-datasets.htm |

## 7. テキスト・構造化データ

### テキスト

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| txt, text, log | プレーンテキスト | 装飾情報を持たない文字だけのファイル。log はプログラムや機器の記録を時系列に書き出したもの。文字コードはファイルごとに様々。Qolédé では、青空文庫の書式のテキストは縦書きの本の形で出す（文字のままにも替えられる）。 | 形式としての規格なし（文字コードは UTF-8、Shift_JIS 等） | https://ja.wikipedia.org/wiki/%E3%83%97%E3%83%AC%E3%83%BC%E3%83%B3%E3%83%86%E3%82%AD%E3%82%B9%E3%83%88 |

### 構造化データと、その定義・変換

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| xml | XML（Extensible Markup Language） | タグで構造を記述する汎用マークアップ言語。電子納品の管理ファイル（INDEX_C.XML 等）の基礎形式でもある。Qolédé では、電子納品の管理ファイルの内容をファイルの属性やツリーの分類に使う。LandXML は平面・縦断・横断の図と 3D、ボーリング交換用データ（BED）は柱状図、土質試験結果のデータは表でも見られる。 | W3C XML 1.0 | https://ja.wikipedia.org/wiki/XML https://www.w3.org/TR/xml/ |
| xsd | XML Schema（XSD） | XML 文書の要素・属性・データ型の構造定義を XML 自身で書くスキーマ言語。 | W3C XML Schema | https://ja.wikipedia.org/wiki/XML_Schema https://www.w3.org/TR/xmlschema11-1/ |
| xsl, xslt | XSLT | XML 文書を別の XML や HTML・テキストに変換するルールを書く言語。xsl はそのスタイルシートの拡張子。 | W3C XSLT（XSL の一部） | https://ja.wikipedia.org/wiki/XSL_Transformations https://www.w3.org/TR/xslt-30/ |
| json | JSON（JavaScript Object Notation） | 名前と値の組と配列でデータを表すテキスト形式。Web API や設定ファイルの標準的なデータ交換形式。 | RFC 8259、ECMA-404、ISO/IEC 21778 | https://en.wikipedia.org/wiki/JSON https://www.rfc-editor.org/rfc/rfc8259 https://ecma-international.org/publications-and-standards/standards/ecma-404/ |
| jsonld | JSON-LD | JSON で Linked Data（意味づけされたデータ）を表す形式。Web ページの構造化データなどに使われる。 | W3C 勧告（JSON-LD 1.1） | https://ja.wikipedia.org/wiki/JSON-LD https://www.w3.org/TR/json-ld11/ |
| ndjson, jsonl | NDJSON / JSON Lines | 1行に1つの JSON を書く形式。ログや大量データの逐次処理に向く。ndjson と jsonl はほぼ同義。 | 1行1 JSON の慣行（ndjson.org の仕様文書） | https://github.com/ndjson/ndjson-spec |
| yaml, yml | YAML | インデントで構造を表す、人間に読みやすいデータ記述形式。設定ファイルによく使われる。 | YAML 1.2 仕様 | https://ja.wikipedia.org/wiki/YAML https://yaml.org/spec/1.2.2/ https://github.com/saphyr-rs/saphyr |

## 8. 音声・動画

### 動画

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| mp4, m4v | MP4（MPEG-4 Part 14） | 映像・音声・字幕を格納するコンテナ形式の代表格。m4v は同じ形式の別の拡張子。 | ISO/IEC 14496-14 | https://ja.wikipedia.org/wiki/MP4 https://www.iso.org/standard/79110.html |
| mov | QuickTime ムービー | Apple の QuickTime のコンテナ形式。MP4 の基礎になった形式で、映像編集の現場でも使われる。 | Apple QuickTime File Format | https://en.wikipedia.org/wiki/.mov https://developer.apple.com/documentation/quicktime-file-format |
| webm | WebM | Google が推進する Web 向けコンテナ形式。Matroska のサブセットで、VP8/VP9/AV1 映像と Vorbis/Opus 音声を格納する。 | Google の WebM 仕様（Matroska のサブセット） | https://ja.wikipedia.org/wiki/WebM https://www.webmproject.org/docs/container/ |
| ogv | Ogg Video（Theora） | Xiph.Org の Ogg コンテナに Theora 映像を格納した形式。オープンでライセンスフリーな動画形式として策定された。 | Xiph.Org の Ogg コンテナ＋Theora 符号化 | https://ja.wikipedia.org/wiki/Theora https://www.theora.org/doc/Theora.pdf https://www.rfc-editor.org/rfc/rfc3533 |
| mkv | Matroska Video | 映像・音声・字幕・チャプターを自由に格納できるオープンコンテナ形式。ほぼ全ての符号化を内包できる。 | Matroska（RFC 9559） | https://ja.wikipedia.org/wiki/Matroska https://www.rfc-editor.org/rfc/rfc9559 |
| 3gp | 3GP | 第3世代携帯電話向けに策定された小型コンテナ形式。MP4 を簡略化し、低帯域・低性能端末向けに設計された。 | 3GPP TS 26.244 | https://en.wikipedia.org/wiki/3GP https://portal.3gpp.org/desktopmodules/Specifications/SpecificationDetails.aspx?specificationId=1441 |
| avi | AVI（Audio Video Interleave） | Microsoft の古典的コンテナ形式。RIFF ベースで映像と音声を交互に格納する。中の符号化は多種多様。Qolédé では、中が Motion JPEG のもの（古いデジタルカメラの動画）は MP4 に作り直して再生する。DivX・Xvid などは再生できない。 | Microsoft RIFF ベースの公開仕様 | https://ja.wikipedia.org/wiki/AVI https://learn.microsoft.com/en-us/windows/win32/directshow/avi-riff-file-reference |
| wmv, asf | ASF / WMV | Microsoft のストリーミング向けコンテナ ASF と、その中の映像符号化 WMV。wmv ファイルの中身は通常 ASF コンテナ。 | Microsoft Advanced Systems Format 仕様 | https://ja.wikipedia.org/wiki/Advanced_Systems_Format https://learn.microsoft.com/en-us/windows/win32/wmformat/overview-of-the-asf-format |
| mpg, mpeg, vob, m2v | MPEG-1 / MPEG-2 プログラムストリーム | DVD などで使われた MPEG のファイル形 (vob は DVD ビデオの中のもの、m2v は映像だけのもの)。映像は MPEG-1 または MPEG-2（H.262）。デジタル放送のトランスポートストリーム（TS）とは別の形。Qolédé では 1 コマずつ復号して MP4 に作り直してから再生する。 | MPEG-1（ISO/IEC 11172-1）、MPEG-2（ISO/IEC 13818-1、映像は ITU-T H.262） | https://en.wikipedia.org/wiki/MPEG_program_stream https://www.iso.org/standard/19180.html https://www.itu.int/rec/T-REC-H.222.0 https://www.itu.int/rec/T-REC-H.262 https://github.com/phoboslab/pl_mpeg https://libmpeg2.sourceforge.io/ |
| mts, m2ts | MPEG-2 TS（AVCHD / BDAV） | ビデオカメラの AVCHD（mts）と Blu-ray の BDAV（m2ts）で使われるトランスポートストリーム。映像は主に H.264。Qolédé では、MP4 に詰め替えて再生する（映像が MPEG-2 のものは復号して作り直す）。 | MPEG-2 TS（ISO/IEC 13818-1 = ITU-T H.222.0）を AVCHD / BDAV で使うもの | https://en.wikipedia.org/wiki/MPEG_transport_stream https://www.itu.int/rec/T-REC-H.222.0 https://ffmpeg.org/ |

### 音声

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| wav, wave | WAVE（WAV） | Microsoft と IBM が策定した RIFF ベースの音声形式。ふつうは無圧縮のリニア PCM を格納する。 | Microsoft / IBM の RIFF WAVE 仕様 | https://ja.wikipedia.org/wiki/WAV https://www.loc.gov/preservation/digital/formats/fdd/fdd000001.shtml |
| mp3 | MP3（MPEG-1 Audio Layer III） | 非可逆圧縮の音声形式の代表格。音楽や録音の配布に広く使われる。 | ISO/IEC 11172-3、ISO/IEC 13818-3 | https://ja.wikipedia.org/wiki/MP3 https://www.iso.org/standard/22412.html |
| m4a, aac | AAC（Advanced Audio Coding） | MP3 の後継の非可逆圧縮の音声符号化。m4a は AAC などの音声を MP4 コンテナに入れたもの、aac は裸のストリーム（ADTS）。 | ISO/IEC 13818-7、ISO/IEC 14496-3 | https://ja.wikipedia.org/wiki/AAC https://www.iso.org/standard/76383.html |
| flac | FLAC（Free Lossless Audio Codec） | 可逆圧縮の音声形式。元の音を損なわずに小さくできる。 | RFC 9639（Xiph.Org） | https://ja.wikipedia.org/wiki/FLAC https://www.rfc-editor.org/rfc/rfc9639 |
| ogg, oga | Ogg 音声（Vorbis など） | Xiph.Org の Ogg コンテナに Vorbis などの音声を格納した形式。oga は音声だけの Ogg の拡張子。 | Xiph.Org の Ogg（RFC 3533）＋Vorbis 符号化 | https://ja.wikipedia.org/wiki/Ogg https://www.rfc-editor.org/rfc/rfc3533 https://xiph.org/vorbis/doc/Vorbis_I_spec.html |
| opus | Opus | 低遅延で音声通話から音楽まで扱える非可逆圧縮の音声符号化。ふつうは Ogg コンテナに入れる。 | RFC 6716（IETF） | https://en.wikipedia.org/wiki/Opus_(audio_format) https://www.rfc-editor.org/rfc/rfc6716 https://www.rfc-editor.org/rfc/rfc7845 |
| weba | WebM 音声 | WebM コンテナに Vorbis / Opus の音声だけを格納したもの。 | Google の WebM 仕様（Matroska のサブセット） | https://ja.wikipedia.org/wiki/WebM https://www.webmproject.org/docs/container/ |

## 9. 書庫・ディスクイメージ

### 書庫・圧縮

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| zip | ZIP | 複数のファイルとフォルダを 1 つにまとめて圧縮する書庫の形式。オンライン電子納品の成果品や、打合せ簿・その他資料の添付をまとめるのに使われる。 | PKWARE の APPNOTE（ZIP File Format Specification）、ISO/IEC 21320-1（文書の入れ物としての ZIP） | https://ja.wikipedia.org/wiki/ZIP_(ファイルフォーマット) https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT |
| ifczip | ifcZIP | IFC のファイルを ZIP で圧縮したもの。中身は ZIP で、IFC（.ifc）が入っている。広げた .ifc は IFC と同じに開く。 | buildingSMART International（IFC の配布形式） | https://technical.buildingsmart.org/standards/ifc/ifc-formats/ |
| lzh, lha | LZH（LHA） | 日本で広く使われた書庫の形式。平成 10 年代の成果品や添付に見られる。-lh0-（無圧縮）・-lh1-・-lh4-・-lh5-・-lh6-・-lh7- を展開する（-lh2-・-lh3- などのごく古い方式は取り出せない）。名前の文字コードは Shift_JIS が多い。 | LHA の公開の仕様（ヘッダーのレベル 0・1・2・3） | https://ja.wikipedia.org/wiki/LHA https://github.com/fragglet/lhasa |
| tar | tar | 複数のファイルとフォルダを圧縮せずに 1 つにまとめる書庫の形式。UNIX 系の環境で使われる。 | POSIX.1（ustar・pax） | https://ja.wikipedia.org/wiki/Tar_(ファイルフォーマット) https://pubs.opengroup.org/onlinepubs/9799919799/utilities/pax.html |
| gz | gzip | 1 つのファイルを圧縮する形式。中のファイルを 1 つ取り出す。 | RFC 1952（IETF） | https://ja.wikipedia.org/wiki/Gzip https://www.rfc-editor.org/rfc/rfc1952 |
| tgz | tar.gz | tar の書庫を gzip で圧縮したもの（拡張子 .tar.gz・.tgz）。 | POSIX.1（tar）＋RFC 1952（gzip） | https://ja.wikipedia.org/wiki/Tar_(ファイルフォーマット) https://pubs.opengroup.org/onlinepubs/9799919799/utilities/pax.html https://www.rfc-editor.org/rfc/rfc1952 |
| 7z | 7z（7-Zip） | 7-Zip の書庫の形式。圧縮率が高く、ソリッド（複数のファイルをまとめて圧縮）にできる。LZMA・LZMA2・PPMd・BZip2・Deflate・Zstandard と BCJ・BCJ2 などの前処理を展開する（暗号化したものは取り出せない）。 | 7-Zip の 7zFormat.txt（Igor Pavlov、公開） | https://ja.wikipedia.org/wiki/7z https://www.7-zip.org/sdk.html https://github.com/hasenbanck/sevenz-rust2 |
| rar | RAR | RARLAB の WinRAR の書庫の形式。RAR 1.5〜4.x と RAR 5.0 を展開する（ソリッド書庫も。暗号化したもの・分割した書庫の 2 つ目以降は取り出せない）。展開は libarchive（BSD-2-Clause）の読み取りで、RARLAB の unrar は使わない。 | RARLAB の RAR 5.0 archive format（公開）、RAR 4.x は公開の technote | https://ja.wikipedia.org/wiki/RAR https://www.rarlab.com/technote.htm https://github.com/libarchive/libarchive |

### ディスクイメージ

| 拡張子 | 形式名 | 簡単な説明 | 規格・仕様 | 参考URL |
|---|---|---|---|---|
| iso, udf | CD・DVD・BD のイメージ | 光ディスクの中身を 1 つのファイルに写したもの。電子納品の媒体の形式の ISO 9660（レベル 1）・Joliet（CD-R）、UDF Bridge（DVD-R）、UDF 2.6（BD-R）と Rock Ridge を読む（UDF 1.02〜2.60。追記のディスクの VAT・スペアリング・メタデータパーティションも）。中身はイメージのその範囲をそのまま使うので、展開せず、大きさの上限が無い。zisofs の圧縮・リンクは取り出せない。 | ECMA-119（ISO 9660）、Joliet Specification、IEEE P1282（Rock Ridge）、ECMA-167・OSTA UDF 2.60 | https://ja.wikipedia.org/wiki/ISOイメージ https://ecma-international.org/publications-and-standards/standards/ecma-119/ https://ecma-international.org/publications-and-standards/standards/ecma-167/ |

## 起動画面のまとまり

起動画面の一覧は、上の分類ではなく、次のまとまり（Qolédé の開き方。FileTypeConfig と同じ）で作ります。tools/format-catalog.mjs が読みます。形式を足すときは、上の表に行を足し、該当する「並び」に行の 1 つ目の拡張子を書きます。

### doc（文書）

Qolédé での扱い: PDF は WEBブラウザの PDF 表示 (標準PDF) か、同梱の部品 (PDFium) で表示する。

並び: pdf

### dvi（TeX の DVI）

Qolédé での扱い: PDF に組み直し、同梱の部品 (PDFium) で表示する。欧文と数式の字体は同梱のもの、日本語はパソコンの書体を使う。

並び: dvi

### image（画像）

Qolédé での扱い: 画像として表示。EMF・WMF は SVG に直して表示する。TIFF・JPEG 2000・JPEG XL・JPEG XR は同梱の部品でも表示できる。JBIG・JBIG2 も自前で復号して TIFF と同じように表示する (JBIG2 は複数ページも。色の付いたものは対象外)。DocuWorks と DjVu の文書は同梱の部品で 1 ページずつ絵にして表示する。HEIC・HEIF は WEBブラウザに任せるので、Safari など対応するものでだけ表示 (Edge・Chrome では表示できない)。

並び: tif, jpg, webp, gif, png, apng, svg, emf, wmf, bmp, ico, jbg, jb2, jxl, heic, avif, jp2, jxr, xdw, djvu

### cad（CAD図面）

Qolédé での扱い: CAD 図面として表示。sfz は SFC の ZIP 圧縮、p2z は P21 の ZIP 圧縮。dcz は DynaCAD の図面を参考として描く（形式は非公開）。

並び: p21, sfc, p2z, sfz, dxf, dwg, jww, dgn, dwf, dwfx, w2d, shp, sim, dm, dcz

### office（オフィス文書）

Qolédé での扱い: 閲覧のみ (簡易表示)。オフィス文書の拡張子どうしで取り違えていても (中身が docx なのに .xlsx など)、中身から形式を見分けて開く。ここに無い拡張子 (.dat など) のファイルは、中身が Office 文書でも開かない (中身がテキストならテキストとして表示する)。

並び: xlsx, docx, pptx, xls, doc, ppt, jtd, jfw, jhd, jbh, jsd, jac, wk1, rtf, ods, odt, odp, odg, odi, odc, odf, odm, mdb, vsdx, vsd, vsx, mpp

### ebook（電子書籍）

Qolédé での扱い: 本文を読む順 (spine) の章ごとに表示し、下端の帯で章を送り、上の「目次」から飛ぶ。縦書き・ルビ・縦中横・本文の画像に対応。固定レイアウトの本はページを画面に合わせて縮める。著作権保護 (DRM) のかかったものは開けない。本の中のスクリプトは動かさず、外へは読みに行かない。

並び: epub, cbz, mobi, azw

### points（3D点群・3D形状）

Qolédé での扱い: 3D 点群・3D 形状として回転して表示。csv・txt の点の並びも、表示の「点群」で見られる。

並び: las, laz, ply, pcd, ptx, e57, xyz, splat, sog, spz, ksplat, lcc, lcc2, pts

### text（テキスト・データ）

Qolédé での扱い: 文字コードは中身から判定。ワールドファイル・prj も中身はテキスト。ここに無い拡張子でも、中身がテキストならテキストとして表示する。kmz は中の KML を出す。saf は SXF の属性ファイル（起動画面では CAD 図面の欄に出す）。xsl・xslt・xsd はツリーと一覧には出さない。

並び: txt, csv, tsv, md, eml, msg, mht, html, tex, mml, json, yaml, prj, dbf, cpg, tfw, geojson, jsonld, topojson, ndjson, xml, xsl, xsd, kml, gml, asc, kmz, saf, ifc, stp, igs, brep, gltf, obj, stl, fbx, 3ds

### video（動画）

Qolédé での扱い: 再生できるかは中身の符号化と WEBブラウザで決まる。再生できないときは理由を案内する。

並び: mp4, mov, webm, ogv, mkv, 3gp, avi, wmv, mpg, mts

### audio（音声）

Qolédé での扱い: 再生できるかは中身の符号化と WEBブラウザで決まる。拡張子で断らずに再生を試す。

並び: wav, mp3, m4a, flac, ogg, opus, weba

### archive（書庫）

Qolédé での扱い: 成果品のフォルダの中の ZIP・LZH・tar・gz・tar.gz・7z・RAR・ifcZIP と CD・DVD・BD のイメージ（ISO・UDF）は、選ぶと目次（中のファイルの名前と大きさ）を出し、「中のファイルをツリーに広げる」でその下に中のフォルダ・ファイルを並べて、ほかのファイルと同じように開ける。中の管理ファイルの属性は付かない。中身が電子成果品の書庫なら「電子成果品として開き直す」で開き直せる。ZIP・LZH・tar・tar.gz・7z・RAR に圧縮した成果品と、成果品を書いたディスクのイメージは、起動画面の「圧縮ファイルを開く」かドラッグ＆ドロップで開く（包んだフォルダの 1 段・PRODUCT の段は外す）。

並び: zip, ifczip, lzh, tar, gz, tgz, 7z, rar, iso

---

出典: 各形式の説明・規格は上記参考URL先および公開仕様に基づく。作成: 2026-11-14。2026-11-21 (0.922)、2026-12-29 (0.13261) に点検して直した。
