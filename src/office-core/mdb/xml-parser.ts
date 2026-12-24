// 【追加 0.3501】mdb-reader の暗号化した .accdb (Office の Agile 暗号) の説明の XML を読む部品 (fast-xml-parser) の代わり。
// 暗号の解除は持たないので (environment.ts)、XML を読む所に来たら「パスワードで保護されています」と断る。
// tools/mdb-shim-plugin.mjs が差し替える (fast-xml-parser を HTML に入れないため)。
import { MdbEncryptedError } from './jet';   // 【変更 0.9824】jet.ts から

export class XMLParser {   // fast-xml-parser の代わり (呼ばれたら断る)
  parse(): never { throw new MdbEncryptedError(); }   // 暗号の説明を読む所に来たら断る
}
