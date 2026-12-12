// 【追加 0.1083】Excel 5.0 / 95 (BIFF5) と Word 6.0 / 95 の試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/poi-old-fetch.mjs      (tests/fixtures/poi-old/ に置く。もうあれば何もしない)
// 見本は Apache POI (https://github.com/apache/poi、Apache-2.0) のコミット dfa0854 の test-data/spreadsheet・document。
// SHA-256 が違えば置かない。取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'poi-old');
const BASE = 'https://raw.githubusercontent.com/apache/poi/dfa08541f18c3d11c0202d6f5887060329b55330/test-data/';
const FILES = {
  'spreadsheet/testEXCEL_95.xls': 'ac0ce3a2eff43e32e56d6b789df6aaa1645ae846d22fa3a2fe3057391d0f1cae',   // BIFF5 (流れ Book)
  'spreadsheet/BOOK_in_capitals.xls': '26f541119e88b4f97433b5c1581ba67ccd7d55f3ece1361c8ec14b8a62b6ea17',   // BIFF8 だが流れの名前が BOOK
  'spreadsheet/SimpleWithComments.xls': 'e3f2cc5b39c78c27fc6ab9dcc7a68ab61c5d63e1f2d2bb7fa5bd41e466e34639',   // 【追加 0.3534】セルのメモ
  'spreadsheet/comments.xls': '85353e137ed884d4789fd81dee28ca60ad86238bb3a0c0587012e4c904ad8c51',   // 【追加 0.3534】セルのメモ (本文に作者なし)
  'spreadsheet/60284.xls': '2f96ebb78c473cff7db826f4a3659368d3f874bf446af468b846f3f715360573',   // BIFF5 で暗号化
  'spreadsheet/WrongFormulaRecordType.xls': '3e6fb4bc9d5133a98645b6c728a0148ffc75fbd3a321329954bc2b5ecce9415a',   // 【追加 0.3523】BIFF8 だが FORMULA を 0x0406 で書いた
  'document/Word6.doc': '58ea3347378e85e7c8d19ad64e74ad533b2f51b30f047594b434f380712f8b50',
  'document/Word95.doc': 'a7b9557e917daf29cfee6baaa90226fbfa7900ffa05cc35bdc03aafdefef5789',
  'document/Word6_sections.doc': '2786192392dbd409db0ad80a955960e762f98d939608c282106cf8b8ec951a55',
  'document/Bug50955.doc': '59e1c7117b8038e570ee12589abcf9b9a9652819ca201b95be7e0aeaf2a9d19f',   // 【追加 0.3522】Word 6.0 / 95 の表 (罫線) と WMF の図
  'document/Bug60942.doc': '6455da23aa1cdece9a7416b934a4d193290d028b3fcae62056dbb60cda3131da',   // 【追加 0.3522】Word 6.0 / 95 の 2 列の表
  'document/61586.doc': 'cac827159b7dd515a6d55a3a8c453f7fe0b3e722ef8a8fb7c5cf58c83f01db7c',   // 【追加 0.3524】Word 97 の記号 (Symbol の μ)
  'document/Bug44603.doc': 'b85a58c766c852de3b0e7bb33b4852e3465c3a901f492db2c908fc6bc27488f3',   // 【追加 0.3526】罫線が表全体の指定だけの表
  'document/Bug51890.doc': '3117015717ef6a2817007c2f3e5a18d88feeda6899a858383ee7d3c353d26795',   // 【追加 0.3526】中央に揃えた表
  'document/MarkAuthorsTable.doc': '42491fab86a86a7f67f4673c2d777a4c1eb5d8817e75da49e303a8a719b07d8d',   // 【追加 0.3527】変更履歴 (削除と書き足し)
  'document/word_with_embeded.doc': '206acf1f7eb7b7d7d2075e04015d005ae9bb56f025560f2583ad3878257bc4c7',   // 【追加 0.3528】EMF の図
  'document/Bug50936_1.doc': '9169e7a5f5aa865579ceb803bd91bd840134e9292c8a56e81c35913b47e218c7',   // 【追加 0.3528】WMF の図
  'document/Lists.doc': '82b235ece31662a9b1b414f32a556d203261296e22689470a79007f0b29c37fa',   // 【追加 0.3529】箇条書き・段落番号 (多段)
  'document/Bug51944.doc': '9e9ba722afe708c936f20252525fea0817f6b1026c008ea9786a242f69a7ca19',   // 【追加 0.3530】アジア版の Word 95 (fExtChar の 2 バイトの文字)
  'document/DiffFirstPageHeadFoot.doc': '674285298712213a7e0141182a2efc9d7f3ad6ebf4f5520b8405774ec3e5def0',   // 【追加 0.3531】先頭ページだけ別のヘッダー・フッター
  'document/FancyFoot.doc': '709fe8b695a9b12be35c7e81d93beb95afc8dc36422dfc0cbd605a3057d4ddc2',   // 【追加 0.3531】フッターのページ番号
  'document/FloatingPictures.doc': '41cc0cd8f2d7390266f844f5bddbcd29d08ac5338abc33832d9c9a6ed5d0f85d',   // 【追加 0.3532】文字間隔・二重取り消し線・囲み線 (0.3533 浮動する図、0.3534 コメント)
  'document/WithArtShapes.doc': '7ea17063facd200d340f2d076727e819f557d307f506c640896e968d9bcab5c0',   // 【追加 0.3533】浮動する図形 (四角・楕円・グループ)
  'document/hyperlink.doc': '090c1e410cf91552c91e50585031900c48c659fbb9efe54bf12a35137b86b7e6',   // 【追加 0.1085】Word 97 (リンク入り。予備の読み取りの試験)
};

export async function fetchPoiOld() {
  for (const [name, sum] of Object.entries(FILES)) {
    const to = path.join(OUT, path.basename(name));
    if (fs.existsSync(to)) continue;
    const res = await fetch(BASE + name, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + name);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== sum) throw new Error('SHA-256 が違う: ' + name + ' ' + got);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(to, buf);
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchPoiOld().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
