// 【追加 0.2951】表示できないが電子成果品に入ることのある形式 (オリジナルファイルのフォルダ ORG・打合せ簿など) の名前と、開けるソフト。
// 0.2401 までは「このファイル形式のプレビューに対応していません」とだけ出て、何のファイルで、どう開けばよいかが分からなかった。
// 表示の振り分け (shell/preview-strategies の unsupported) が、中身を文字として出せなかったときに使う。
// DocuWorks (.xdw・.xbd) は別に扱う (ここには入れない)。
// 【変更 0.3505】Microsoft Project・Visio・Access は 0.3501〜0.3504 で表示するようになったので、表示しない関わりのファイル
// (Visio の XML 図面・ワークスペース、Project のデータベース、Access のロック ファイル・ワークグループ情報など) をここに足した
import { fileExt } from './file-ext';

interface Foreign { exts: string[]; name: string; open: string; lead?: string; }   // 表示しない形式の案内 (拡張子・名前・開くソフト。lead は「表示できません」の文を差し替える)
const FOREIGN: Foreign[] = [
  { exts: ['pst', 'ost'], name: 'Microsoft Outlook のデータファイル', open: 'Microsoft Outlook で開いてください。' },
  { exts: ['one'], name: 'Microsoft OneNote のノート', open: 'Microsoft OneNote で開いてください。' },
  { exts: ['pub'], name: 'Microsoft Publisher の文書', open: 'Microsoft Publisher で開いてください。' },
  { exts: ['xps', 'oxps'], name: 'XPS 文書', open: 'Windows の XPS ビューアーで開いてください。' },
  // 【追加 0.3505】Visio・Project・Access のうち、表示しないもの
  { exts: ['vdx', 'vsx', 'vtx'], name: 'Microsoft Visio 2003〜2010 の XML 図面', open: 'Microsoft Visio で開いてください。Visio で .vsdx (2013 以降の形式) か .vsd で保存し直すと、このビューワでも表示できます。' },
  { exts: ['vdw'], name: 'Microsoft Visio の Web 図面', open: 'Microsoft Visio で開いてください。.vsdx で保存し直すと、このビューワでも表示できます。' },
  { exts: ['vsw'], name: 'Microsoft Visio のワークスペース (開いていた図面と窓の並びの記録。図面そのものは入っていない)', open: '同じフォルダーの図面 (.vsd・.vsdx) を開いてください。' },
  { exts: ['mpd'], name: 'Microsoft Project のデータベース', open: 'Microsoft Project で開いてください。Project で .mpp か XML で保存し直すと、このビューワでも表示できます。' },
  { exts: ['mpw'], name: 'Microsoft Project のワークスペース (開いていた計画の一覧。計画そのものは入っていない)', open: '同じフォルダーの計画 (.mpp) を開いてください。' },
  { exts: ['ldb', 'laccdb'], name: 'Microsoft Access のロック ファイル (データベースを開いている人の記録。データは入っていない)', open: 'データは同じ名前の .mdb・.accdb にあります。そちらを開いてください。' },
  { exts: ['mdw'], name: 'Microsoft Access のワークグループ情報ファイル (利用者とパスワードの記録。データは入っていない)', open: 'データは .mdb にあります。そちらを開いてください。' },
  { exts: ['adp', 'ade'], name: 'Microsoft Access のプロジェクト (SQL Server に繋ぐ画面のファイル。データは入っていない)', open: 'データは SQL Server にあります。Access 2010 以前で開いてください。' },
  { exts: ['accdt'], name: 'Microsoft Access のテンプレート', open: 'Microsoft Access で開き、データベース (.accdb) を作ってから開いてください。' },
  // 【追加 0.11921】花子・三四郎 (仕様も読める OSS も見つからないので、名前と開き方だけ) と、古い一太郎の付属のファイル
  // 【変更 0.11981】花子は .jhd (花子 9 以降) と圧縮した .jhdc・.jhtc を表示するので、残りは花子 8 までの古い形。.jsh・.dra は表示できない版と出すだけ (作者の決定)
  { exts: ['jsh', 'dra'], name: 'ジャストシステムの「花子」の図面 (古い版の形)', lead: 'この版は表示できません。', open: '' },
  { exts: ['jbh', 'jah', 'drh'], name: 'ジャストシステムの「花子」の図面 (古い版の形)', open: '花子で開いてください。花子で .jhd か PDF で保存し直したものなら、このビューワでも表示できます。' },
  // 【変更 0.11991】三四郎は .jsd・.jst (三四郎 8 以降) を表示するようになった。【変更 0.11992】古い .jac も。残りは圧縮した .jsdc だけ
  { exts: ['jsdc'], name: 'ジャストシステムの表計算「三四郎」のブック (圧縮した形)', open: '三四郎で開いてください。三四郎で .jsd か Excel の形式 (.xls・.xlsx) で保存し直したものなら、このビューワでも表示できます。' },
  { exts: ['atr', 'ctl'], name: '古い一太郎 (Ver.2・3) の文書に付くファイル (文字の飾りや用紙の設定の記録。本文は入っていない)', open: '本文は同じ名前の .jxw にあります。そちらを開いてください (.ctl と .atr が同じフォルダーにあれば、用紙の設定と、罫線・下線の種類に使います)。' },
];
const BY_EXT = new Map<string, Foreign>();
for (const f of FOREIGN) for (const e of f.exts) BY_EXT.set(e, f);

/* 名前から分かる形式なら、案内の文 (形式の名前と開けるソフト)。分からなければ null */
export function foreignFormatMessage(fileName: string): string | null {
  const f = fileName.includes('.') ? BY_EXT.get(fileExt(fileName)) : undefined;
  return f ? '「' + fileName + '」は ' + f.name + ' です。' + (f.lead ?? 'Qolédé では表示できません。') + f.open : null;
}
