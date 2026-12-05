# Qolédé - Digital Deliverables Viewer

国土交通省などの電子納品要領・基準・ガイドラインなどに基づく電子成果品(電子納品物)を、円滑・迅速に簡易閲覧するビューワ。単一HTMLファイル、インストール不要、オフライン動作可能。PDF・CAD(SXF/DXF/DWG/JWW)・TIFF・Office・LandXML・IFC などに対応。

A single-file, offline, no-install viewer for Japanese public-works electronic deliverables (MLIT standards). Opens PDF, CAD, TIFF, Office, LandXML, IFC and more in the browser.

## 使い方 Usage

[Releases](https://github.com/qolede/qolede/releases) から `Qolede0NNN.html` を入手し、ブラウザで開く。成果品のフォルダまたは ZIP を選ぶ。

- 動作環境: Microsoft Edge・Google Chrome などの新しいブラウザ (JavaScript・WebAssembly)
- オフラインで動く。オンラインのときは PDF の再現性が上がる場合があり、地図も表示できる。
- 簡易表示であり、完全な表示ではない。ファイルの種類や情報量によっては遅くなる場合がある。
- 対応ファイル形式: [docs/format-catalog.md](docs/format-catalog.md) (形式によっては簡易・不完全な対応)

## 組み立て Build

ソースから組み立てる手順・ソースの見取り図・試験は [BUILD.md](BUILD.md)。

## 免責事項 Disclaimer

本ソフトウェアは「現状のまま(現状有姿)」提供され、明示または黙示を問わず、商品性、特定の目的への適合性、および権利非侵害の保証を含むがこれらに限定されない、いかなる種類の保証もありません。本ソフトウェアの使用またはその他の扱いによって生じたあらゆる申し立て、損害、その他の責任に対して、作者または著作権保持者は一切の責任を負いません。利用はすべて自己責任で行ってください。

## 著作権と使用許諾 License

Copyright (c) 2026 Osamu Sato

[GNU General Public License v3.0 (GPLv3)](https://www.gnu.org/licenses/gpl-3.0.html) の下で提供する。全文は [LICENSE](LICENSE)。同梱している部品の使用許諾は、起動画面下部の「ライセンス License」と `src/html/*-license*.html`・`*-note.html` にある。

ソースコードと配布物 (Releases): https://github.com/qolede/qolede

## 謝辞 Attribution

AIのナビゲーションのもと、オープンソースの広大な智慧によって命を吹き込まれました。AIの手を借りて開発された本ソフトウェアですが、その土台はすべて先人たちの偉大な成果の上に成り立っています。この挑戦を可能にしてくれたすべての作者、貢献者、そしてデータ提供者の皆様に心より感謝申し上げます。

Brought to life with AI, grounded in open-source wisdom. While AI guided our hands, this software stands entirely on the shoulders of giants. Our heartfelt gratitude goes out to the creators, contributors, and data providers whose open-source work made this entire journey possible.

詳細は、起動画面下部「使用ソフトウェアと謝辞 Attribution」参照。
