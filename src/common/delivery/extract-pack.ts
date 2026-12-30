// 【追加 0.3471】検査用の書類を抜き出す (見送り・未実装の提案のまとめ_2401 の 2、他の電子納品ビューアにある機能_1011 の A7) の、画面に触らない部分。
//   ・検査の印の一覧・本文で探した結果のファイルを、成果品のフォルダの形のまま 1 つの ZIP にする (画面は delivery/extract-files)。
//   ・ZIP の中の名前は成果品の中の格納パス (一番上のフォルダから)。Windows で展開できない字・「..」は直し、同じ名前は (2) を付けて分ける。
// ほかの分野を import しない (csv だけ)。
import { csvCell } from '../text/csv';

const BAD = /[<>:"|?*\u0000-\u001f]/g;
// 【追加 0.5581】Windows の機器の名前 (CON・PRN・AUX・NUL・COM1〜9・LPT1〜9。拡張子が付いても同じ) はファイル・フォルダの名前にできない
//   (エクスプローラーの展開が「ファイル名が無効です」で止まる)。名前の後ろに _ を付ける (誤り・安定のレビュー 13 巡目の 7 回目 S1)
const DEVICE = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?=\.|$)/i;

/* 格納パスを ZIP の中の名前に (区切りは /、「.」「..」と空の段は捨て、Windows で使えない字は _、段の末尾の空白と . も削る) */
export function extractEntryName(path: string): string {
  const segs = String(path || '').normalize('NFC').replaceAll('\\', '/').split('/')
    .map(s => s.replace(BAD, '_').replace(/[ .]+$/, ''))
    .filter(s => s && s !== '.' && s !== '..')
    .map(s => s.replace(DEVICE, '$1_'));
  return segs.join('/') || 'file';
}

/* 同じ名前 (大文字・小文字の違いも同じと見る) に「 (2)」「 (3)」… を付けて分ける。taken: 先に使った名前 (付けた CSV など) */
// 【変更 0.5581】フォルダの名前とも重ねない。0.5571 までは「A」(ファイル) と「a/b.txt」(フォルダ a の中) をそのまま入れ、Windows で
//   展開すると 2 つ目が「同じ名前のファイルがある」で入らなかった (誤り・安定のレビュー 13 巡目の 7 回目 S2)
export function uniqueEntryNames(names: string[], taken: string[] = []): string[] {
  const used = new Set(taken.map(n => n.toLowerCase()));
  const dirs = new Set<string>();
  for (const n of [...taken, ...names]) for (let i = n.indexOf('/'); i > 0; i = n.indexOf('/', i + 1)) dirs.add(n.slice(0, i).toLowerCase());
  const busy = (k: string) => used.has(k) || dirs.has(k);   // その名前がもうファイルかフォルダで使われているか
  return names.map(n => {
    let name = n;
    if (busy(name.toLowerCase())) {
      const m = /^(.*?)(\.[^./]*)?$/.exec(n)!;
      for (let k = 2; busy(name.toLowerCase()); k++) name = m[1] + ' (' + k + ')' + (m[2] || '');
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/* ZIP のファイル名に使えるように (フォルダ名・工事名など) */
export function extractZipName(head: string, folder: string): string {
  return (head + '_' + (String(folder || '').trim() || '成果品')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') + '.zip';
}

/* 本文で探した結果の一覧の CSV (BOM 付き UTF-8。列は「ファイル・場所・前後の文字・表題」、頭に探した文字) */
export function searchResultCsv(query: string, rows: { path: string; place: string; text: string; title?: string }[]): string {
  const lines = [['探した文字', query].map(csvCell).join(','), ['ファイル', '場所', '前後の文字', '表題'].map(csvCell).join(',')];
  for (const r of rows) lines.push([r.path, r.place, r.text, r.title || ''].map(csvCell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/* 抜き出しの中身の説明 (ZIP の頭に入れる「抜き出しについて.txt」)。CRLF */
export function extractReadme(o: { what: string; project: string; folder: string; when: string; app: string; count: number; missing: string[] }): string {
  const l = [
    'この ZIP は、電子成果品から検査用に書類を抜き出したものです。',
    '',
    '抜き出したもの: ' + o.what,
    '工事・業務: ' + (o.project || '(名前なし)'),
    '電子成果品: ' + (o.folder || ''),
    '抜き出した日時: ' + o.when,
    'ファイルの数: ' + o.count,
    '出力ソフトウェア: ' + o.app,
    '',
    'フォルダの形は電子成果品のままです。管理ファイル (INDEX_*.XML など) は入れていません。',
    '中身は電子成果品のファイルそのもので、何も変えていません。'
  ];
  if (o.missing.length) l.push('', '読めずに入れなかったファイル (' + o.missing.length + ' 件):', ...o.missing.map(p => '  ' + p));
  return l.join('\r\n') + '\r\n';
}
