// Office・一太郎の読み取り (OfficeCore) の入口。【追加 0.291】
// 0.290 までは script#office-core のクラシックなスクリプトで、const OfficeCore を作っていた。
// 本体 (OfficeView・サムネイル・テキストの表) は今までどおり名前で使うので、window.OfficeCore に載せる。
// 本体の側は、使う前に typeof OfficeCore === 'undefined' を確かめている所がある。
import { OfficeCore } from 'virtual:qd-office-core';

globalThis.OfficeCore = OfficeCore;
