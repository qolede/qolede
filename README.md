# Qolédé - Digital Deliverables Viewer

国土交通省などの電子納品要領・基準・ガイドラインなどに基づく電子成果品(電子納品物)を、円滑・迅速に簡易閲覧するビューワ。単一HTMLファイル、インストール不要、オフライン動作可能。PDF・CAD(SXF/DXF/DWG/JWW)・TIFF・Office・LandXML・IFC などに対応。

A single-file, offline, no-install viewer for Japanese public-works electronic deliverables (MLIT standards). Opens PDF, CAD, TIFF, Office, LandXML, IFC and more in the browser.

## 使い方 Usage

[Releases](https://github.com/qolede/qolede/releases) から `Qolede12831.html` のような名前の HTML (数字は版。0.12831 なら 12831) を入手し、ブラウザで開く。成果品のフォルダまたは ZIP を選ぶ。

- 動作環境: Microsoft Edge・Google Chrome の 134 (2025 年 3 月) 以降 (JavaScript・WebAssembly)。Firefox 141 以降・Safari 27.3 以降などでも動作可能性あり
- オフラインで動く。オンラインのときは PDF の再現性が上がる場合があり、地図も表示できる。
- 簡易表示であり、完全な表示ではない。ファイルの種類や情報量によっては遅くなる場合がある。
- 対応ファイル形式: [docs/format-catalog.md](docs/format-catalog.md) (形式によっては簡易・不完全な対応)

## 入手と確かめ

- 配布元は GitHub の [Releases](https://github.com/qolede/qolede/releases)。各版の説明に、HTML の SHA-256 の値を載せる。入手した HTML の値 (Windows の PowerShell で `Get-FileHash` に HTML のファイル名を付けて実行する) が同じなら、配布したものと同じファイル。
- 組織の網で github.com が見られないときは、受注者から成果品と一緒に受け取る、組織の共有フォルダーに置いてもらうなどの方法で入手する。メールに付けるには大きい (約 46 MB)。
- ダウンロードのときに、ブラウザが「一般的ではない」「疑わしい」などと出すことがある。上の SHA-256 で確かめてから保存する。
- まれに、ウイルス対策ソフトが誤って警告することがある (1 つの HTML に、PDF・Office・CAD を読む部品を圧縮して入れているため)。誤検知と思われるときは、ソフトの会社に届け出る。作者にも知らせてほしい。

## 組織のパソコンで使うとき

- インターネットから来たファイルを「無害化」する仕組みがあると、HTML の中のスクリプトが取り除かれて動かないことがある。情報担当の方に相談する。
- 管理者の設定でフォルダを選ぶ画面が使えないときは、その旨を出す。もう一度押すと別の方法で選べる。フォルダを画面にドラッグ＆ドロップしても開ける。
- デスクトップ・ドキュメント・ダウンロードのフォルダそのものは、ブラウザの決まりで選べない。その中の成果品のフォルダを選ぶ。メールの ZIP は保存してから「ZIP を開く」で開く。
- Edge の「Web 上のセキュリティを強化する」(厳格) や、JavaScript の最適化 (JIT) を止める設定があると、PDF・Office・CAD の表示が遅くなる。
- 3D・点群・大きな LandXML は WebGL2 を使う。グラフィックスの部品が使えない環境 (一部の仮想デスクトップなど) では描けない。
- 同じことは、Qolédé の画面の「? ヘルプ」の「困ったとき」にも書いてある。

## 組み立て Build

ソースから組み立てる手順・ソースの見取り図・試験は [BUILD.md](BUILD.md)。

## 免責事項 Disclaimer

本ソフトウェアは「現状のまま(現状有姿)」提供され、明示または黙示を問わず、商品性、特定の目的への適合性、および権利非侵害の保証を含むがこれらに限定されない、いかなる種類の保証もありません。本ソフトウェアの使用またはその他の扱いによって生じたあらゆる申し立て、損害、その他の責任に対して、作者または著作権保持者は一切の責任を負いません。利用はすべて自己責任で行ってください。

## 著作権と使用許諾 License

Copyright (c) 2026 Osamu Sato

[GNU General Public License v3.0 (GPLv3)](https://www.gnu.org/licenses/gpl-3.0.html) の下で提供する。全文は [LICENSE](LICENSE)。同梱している部品の一覧は [ATTRIBUTION.md](ATTRIBUTION.md)、使用許諾の全文は起動画面下部の「ライセンス License」と `src/html/*-license*.html`・`*-note.html` にある。

ソースコードと配布物 (Releases): https://github.com/qolede/qolede

## 謝辞 Attribution

AIのナビゲーションのもと、オープンソースの広大な智慧によって命を吹き込まれました。AIの手を借りて開発された本ソフトウェアですが、その土台はすべて先人たちの偉大な成果の上に成り立っています。この挑戦を可能にしてくれたすべての作者、貢献者、そしてデータ提供者の皆様に心より感謝申し上げます。

Brought to life with AI, grounded in open-source wisdom. While AI guided our hands, this software stands entirely on the shoulders of giants. Our heartfelt gratitude goes out to the creators, contributors, and data providers whose open-source work made this entire journey possible.

使わせてもらった仕様書・ライブラリ・コード・データの出典と使用許諾の一覧は [ATTRIBUTION.md](ATTRIBUTION.md)。起動画面下部の「使用ソフトウェアと謝辞 Attribution」にもある。

See [ATTRIBUTION.md](ATTRIBUTION.md) for specifications, libraries, code references and data used.
