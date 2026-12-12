// 【追加 0.2951】表示できないが電子成果品に入ることのある形式 (オリジナルファイルのフォルダ ORG・打合せ簿など) の名前と、開けるソフト。
// 0.2401 までは「このファイル形式のプレビューに対応していません」とだけ出て、何のファイルで、どう開けばよいかが分からなかった。
// 表示の振り分け (shell/preview-strategies の unsupported) が、中身を文字として出せなかったときに使う。
// DocuWorks (.xdw・.xbd) と、Microsoft Project・Visio・Access は別に扱う (ここには入れない)。
import { fileExt } from './file-ext';

interface Foreign { exts: string[]; name: string; open: string; }
const FOREIGN: Foreign[] = [
  { exts: ['msg', 'oft'], name: 'Microsoft Outlook のメール', open: 'Microsoft Outlook で開いてください。メールを .eml で保存したものなら、このビューワでも表示できます。' },
  { exts: ['pst', 'ost'], name: 'Microsoft Outlook のデータファイル', open: 'Microsoft Outlook で開いてください。' },
  { exts: ['one'], name: 'Microsoft OneNote のノート', open: 'Microsoft OneNote で開いてください。' },
  { exts: ['pub'], name: 'Microsoft Publisher の文書', open: 'Microsoft Publisher で開いてください。' },
  { exts: ['xps', 'oxps'], name: 'XPS 文書', open: 'Windows の XPS ビューアーで開いてください。' },
];
const BY_EXT = new Map<string, Foreign>();
for (const f of FOREIGN) for (const e of f.exts) BY_EXT.set(e, f);

/** 名前から分かる形式なら、案内の文 (形式の名前と開けるソフト)。分からなければ null */
export function foreignFormatMessage(fileName: string): string | null {
  const f = fileName.includes('.') ? BY_EXT.get(fileExt(fileName)) : undefined;
  return f ? '「' + fileName + '」は ' + f.name + ' です。電子成果品ビューワでは表示できません。' + f.open : null;
}
