// @vitest-environment happy-dom
// 【追加 0.963】簡易整合確認 (第 1 段、common/spec-check)
import { describe, expect, test } from 'vitest';
import { isManagementXml, parseDtd, specCheck, specRoots, validDate } from '../../src/common/delivery/spec-check';

const INDEX_DTD = `<!ELEMENT constdata (基礎情報,工事件名,メディア番号,メディア総枚数,予備*)>
<!ATTLIST constdata DTD_version CDATA #FIXED "08">
<!ELEMENT 基礎情報 (適用要領基準,写真フォルダ名?)>
<!ELEMENT 適用要領基準 (#PCDATA)>
<!ELEMENT 写真フォルダ名 (#PCDATA)>
<!ELEMENT 工事件名 (#PCDATA)>
<!ELEMENT メディア番号 (#PCDATA)>
<!ELEMENT メディア総枚数 (#PCDATA)>
<!ELEMENT 予備 (#PCDATA)>`;
const PHOTO_DTD = `<!ELEMENT photodata (写真情報+)>
<!ELEMENT 写真情報 (シリアル番号,写真ファイル名,撮影年月日,写真タイトル,(提出頻度写真|代表写真)?)>
<!ELEMENT シリアル番号 (#PCDATA)><!ELEMENT 写真ファイル名 (#PCDATA)><!ELEMENT 撮影年月日 (#PCDATA)><!ELEMENT 写真タイトル (#PCDATA)>`;
const x = (path: string, body: string, enc = 'Shift_JIS') => ({ path, encoding: enc, text: '<?xml version="1.0" encoding="' + enc + '"?>\n' + body });
const photo = (n: number, file: string, date: string, title: string) =>
  '<写真情報><シリアル番号>' + n + '</シリアル番号><写真ファイル名>' + file + '</写真ファイル名><撮影年月日>' + date + '</撮影年月日><写真タイトル>' + title + '</写真タイトル></写真情報>';

const files = [
  '工事/INDEX_C.XML', '工事/INDE_C08.DTD', '工事/README.TXT',
  '工事/PHOTO/PHOTO.XML', '工事/PHOTO/PHOTO05.DTD', '工事/PHOTO/PIC/P0000001.JPG', '工事/PHOTO/PIC/P0000009.JPG', '工事/PHOTO/PIC/photo1.jpg',
  '工事/WORK/X.TXT', '工事/OTHRS/OTHRS.XML', '工事/OTHRS/ORG001/HOUKOKU1.DOCX', '工事/ICON/ICON_LONGNAME.JPG',
  'よそ/a.txt'
];
const xmls = [
  x('工事/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C08.DTD">\n<constdata DTD_version="08"><基礎情報><適用要領基準>土木202603-01</適用要領基準><写真フォルダ名>PHOTO</写真フォルダ名></基礎情報><工事件名></工事件名><メディア番号>2</メディア番号><メディア総枚数>1</メディア総枚数></constdata>'),
  x('工事/PHOTO/PHOTO.XML', '<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n<photodata>' + photo(1, 'P0000001.JPG', '2026-04-01', '着工前') +
    photo(3, 'P0000002.JPG', '2026/04/02', 'ｶﾞｰﾄﾞﾚｰﾙ①') + '<写真情報><シリアル番号>4</シリアル番号><写真ファイル名>photo1.jpg</写真ファイル名><撮影年月日>2026-02-30</撮影年月日></写真情報></photodata>', 'UTF-8'),
  x('工事/OTHRS/OTHRS.XML', '<!DOCTYPE othrsdata SYSTEM "OTHRS05.DTD">\n<othrsdata><オリジナルファイル名>HOUKOKU1.DOCX</オリジナルファイル名></othrsdata>')
];
const dtds = new Map([['工事/INDE_C08.DTD', INDEX_DTD], ['工事/PHOTO/PHOTO05.DTD', PHOTO_DTD]]);
const known = new Set(['PHOTO', 'PIC', 'OTHRS', 'ICON']);
const run = () => specCheck({ files, xmls, dtds, knownFolders: known });
const at = (path: string) => run().findings.filter(f => f.path === path).map(f => f.level + ' ' + f.msg);

describe('小道具', () => {
  test('管理ファイル・成果品の根・日付', () => {
    expect(isManagementXml('工事/INDEX_C.XML')).toBe(true);
    expect(isManagementXml('工事/PHOTO/PHOTO.XML')).toBe(true);
    expect(isManagementXml('工事/PHOTO/OTHER.XML')).toBe(false);
    expect(specRoots(files)).toEqual(['工事/']);
    expect(validDate('2026-04-01')).toBe(true);
    expect(validDate('2026-02-30')).toBe(false);
    expect(validDate('2026/04/01')).toBe(false);
  });
  test('DTD: 一番外の並びの ? * の付かない子が必須。選択だけの並びは見ない', () => {
    const d = parseDtd(PHOTO_DTD);
    expect(d.get('写真情報')!.required).toEqual(['シリアル番号', '写真ファイル名', '撮影年月日', '写真タイトル']);
    expect(d.get('photodata')!.required).toEqual(['写真情報']);
    expect(d.get('シリアル番号')!.pcdata).toBe(true);
    expect(parseDtd('<!ELEMENT a (b|c)>').get('a')!.required).toEqual([]);
  });
});

describe('管理ファイル', () => {
  test('INDEX_C: 版・必須の空欄・メディア番号', () => {
    const f = at('工事/INDEX_C.XML');
    expect(f).toContain('info 適用要領基準 土木202603-01・DTD_version 08 (工事 R4.3 のフォルダ構成でも見ています)');   // 【変更 0.1109】INDE_C08.DTD は R4.3 として表に入った
    expect(f).toContain('warn 必須の項目 <工事件名> が空です');
    expect(f).toContain('warn メディア番号 2 がメディア総枚数 1 を超えています');
    expect(f.some(s => /予備/.test(s))).toBe(false);   // * の項目は必須でない
  });
  test('PHOTO: 文字コード・書かれたファイルの有無・日付・半角カナ・機種依存文字・連番・必須', () => {
    const f = at('工事/PHOTO/PHOTO.XML');
    expect(f).toContain('warn 文字コードの宣言が Shift_JIS ではありません (UTF-8)');
    expect(f).toContain('error <写真ファイル名> に書かれたファイル P0000002.JPG が、このフォルダの下にありません');
    expect(f.some(s => /P0000001\.JPG/.test(s))).toBe(false);
    expect(f).toContain('warn <撮影年月日> の日付 「2026/04/02」 が CCYY-MM-DD の形ではありません');
    expect(f).toContain('warn <撮影年月日> の日付 「2026-02-30」 が CCYY-MM-DD の形ではありません');
    expect(f.some(s => /半角カナ/.test(s))).toBe(true);
    expect(f.some(s => /機種依存文字.*①/.test(s))).toBe(true);
    expect(f.some(s => /シリアル番号に抜け.*2/.test(s))).toBe(true);
    expect(f).toContain('error 必須の項目 <写真タイトル> がありません (<写真情報> の中)');
  });
  test('DTD が同じフォルダに無い', () => {
    expect(at('工事/OTHRS/OTHRS.XML')).toContain('error DTD のファイル OTHRS05.DTD が同じフォルダにありません');
  });
});

describe('名前と置き場所', () => {
  test('管理ファイルに書かれていないファイル・小文字の名前・根の余計なファイル・要領に無いフォルダ', () => {
    expect(at('工事/PHOTO/PIC/P0000009.JPG')).toContain('warn 管理ファイル (PHOTO.XML) に書かれていないファイルです');
    expect(at('工事/PHOTO/PIC/photo1.jpg')).toContain('warn ファイル名に、半角英大文字・数字・_ 以外の文字があります');
    expect(at('工事/README.TXT')).toContain('warn 成果品の根に、管理ファイル・DTD 以外のファイルがあります');
    expect(at('工事/WORK/')).toContain('warn フォルダ名 WORK は要領に無く、管理ファイルにも書かれていません');
    // 【変更 0.1109】INDE_C08.DTD が工事 R4.3 として表に入ったので、版のフォルダ構成の参考 (info) だけが出る
    expect(at('工事/PHOTO/').filter(m => !m.startsWith('info フォルダ PHOTO は 工事 R4.3 の工事完成図書の要領のフォルダ構成にはありません'))).toEqual([]);
  });
  test('オリジナルファイルは拡張子 4 文字でもよい。ICON は名前を見ない', () => {
    expect(at('工事/OTHRS/ORG001/HOUKOKU1.DOCX')).toEqual([]);
    expect(at('工事/ICON/ICON_LONGNAME.JPG')).toEqual([]);
  });
  test('成果品の外のファイルと、管理ファイルの無いフォルダは見ない', () => {
    expect(at('よそ/a.txt')).toEqual([]);
    expect(specCheck({ files: ['a/b.txt'], xmls: [], dtds: new Map(), knownFolders: known }).findings).toEqual([]);
  });
  test('予約語とパスの長さ', () => {
    const r = specCheck({ files: ['R/INDEX_D.XML', 'R/REPORT/CON.PDF', 'R/REPORT/' + 'A'.repeat(260) + '.PDF'], xmls: [], dtds: new Map(), knownFolders: new Set(['REPORT']) });
    expect(r.findings.some(f => f.level === 'error' && /予約語/.test(f.msg))).toBe(true);
    expect(r.findings.some(f => f.level === 'error' && /255 文字/.test(f.msg))).toBe(true);
  });
});
