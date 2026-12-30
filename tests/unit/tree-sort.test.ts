// @vitest-environment happy-dom
// 【追加 0.768】左ツリーのファイルの並べ替え (左ツリーソート_実装仕様書（統合版）_20261115 の 7 節 T01〜T14)。
// 管理 XML は実際の読み取り (detectXmlProfile・createXmlOrderCollector) に読ませ、期待の順はファイルの id で比べる。
import { describe, expect, test } from 'vitest';
import {
  dateKeyOf, dateSourceOf, exifTimeOfDay, fileIdsInOrder, missingCount, modeAvailable, sortFolderFileChildren
} from '../../src/app/shell/tree-sort';
// 【変更 0.11231】管理ファイルの順・管理番号・日付を集める所は rust/kernels に移した。0.11092 までの控えで試す (突き合わせは wasm-kernels-order)
import { createXmlOrderCollector, normalizeSerial, parseXmlDate, readRecordKeys } from './ref/folder-scan-ts/order';
import type { FileOrderMode, SortMeta } from '../../src/app/shell/tree-sort';
import type { TreeDataNode } from '../../src/app/shell/tree-view';

const parse = (xml: string) => new DOMParser().parseFromString(xml, 'text/xml');
const file = (id: string, text = id.split('/').pop()!): TreeDataNode => ({ id, text, icon: '📄' });
const folder = (id: string, children: TreeDataNode[], isGroup = false): TreeDataNode => ({ id, text: id, icon: '📁', isGroup, children });
/** XML の葉を文書の順にたどり、ファイル名の要素を実ファイル (xmlDir + 値) に結び付ける (delivery/folder-scan の流れを縮めたもの) */
function collect(xmls: { path: string; text: string }[], col = createXmlOrderCollector(), target?: (v: string, dir: string) => string) {
  for (const x of xmls) {
    const doc = parse(x.text);
    const p = detectXmlProfile(doc);
    if (!p) continue;
    const dir = x.path.toLowerCase().replace(/[^/]*$/, '');
    for (const el of Array.from(doc.querySelectorAll('*'))) {
      if (el.children.length) continue;
      const v = (el.textContent || '').trim();
      if (!v.includes('.')) continue;
      col.note(p, el, x.path.toLowerCase(), dir, target ? target(v, dir) : dir + v.toLowerCase());
    }
  }
  return col;
}
function metaFrom(col: ReturnType<typeof createXmlOrderCollector>, files: { id: string; path: string; mtime?: number }[]) {
  const m = new Map<string, SortMeta>();
  files.forEach((f, i) => {
    const oi = col.info.get(f.path.toLowerCase());
    m.set(f.id, {
      name: f.id.split('/').pop()!, scanOrder: i, mtime: f.mtime ?? null,
      xml: oi ? { xml: oi.xml, rec: oi.rec, child: oi.child } : null, serial: oi ? oi.serial : null,
      day: oi ? oi.day : null, profile: oi ? oi.profile : '', dup: !!(oi && oi.dup)
    });
  });
  return m;
}
const order = (tree: TreeDataNode[], mode: FileOrderMode, meta: Map<string, SortMeta>) =>
  fileIdsInOrder(sortFolderFileChildren(tree, mode, id => meta.get(id)));
const photoXml = (recs: { serial?: string; name: string; date?: string; nested?: boolean; extra?: string }[], dtd = true) =>
  '<?xml version="1.0"?>' + (dtd ? '<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">' : '') + '<photodata DTD_version="05"><基礎情報><写真フォルダ名>PIC</写真フォルダ名></基礎情報>' +
  recs.map(r => r.nested
    ? '<写真情報><写真ファイル情報>' + (r.serial !== undefined ? '<シリアル番号>' + r.serial + '</シリアル番号>' : '') + '<写真ファイル名>' + r.name + '</写真ファイル名></写真ファイル情報>' +
      (r.date ? '<撮影情報><撮影年月日>' + r.date + '</撮影年月日></撮影情報>' : '') + (r.extra || '') + '</写真情報>'
    : '<写真情報>' + (r.serial !== undefined ? '<シリアル番号>' + r.serial + '</シリアル番号>' : '') + '<写真ファイル名>' + r.name + '</写真ファイル名>' +
      (r.date ? '<撮影年月日>' + r.date + '</撮影年月日>' : '') + (r.extra || '') + '</写真情報>').join('') + '</photodata>';

describe('数と日付の正規化', () => {
  test('管理番号: 全角数字を直し、空・負数・数字以外は欠損', () => {
    expect(normalizeSerial('１２')).toBe(12);
    expect(normalizeSerial(' 007 ')).toBe(7);
    expect(normalizeSerial('')).toBeNull();
    expect(normalizeSerial('-3')).toBeNull();
    expect(normalizeSerial('1a')).toBeNull();
    expect(normalizeSerial('1.5')).toBeNull();
  });
  test('日付: 許す形だけを実在する日として読む', () => {
    expect(parseXmlDate('2026-11-05')).toBe(Date.UTC(2026, 10, 5));
    expect(parseXmlDate('2026/1/9')).toBe(Date.UTC(2026, 0, 9));
    expect(parseXmlDate('20261105')).toBe(Date.UTC(2026, 10, 5));
    expect(parseXmlDate('２０２６－１１－０５')).toBe(Date.UTC(2026, 10, 5));
    expect(parseXmlDate('2026年2月3日')).toBe(Date.UTC(2026, 1, 3));
    expect(parseXmlDate('2026-02-30')).toBeNull();
    expect(parseXmlDate('2026-13-01')).toBeNull();
    expect(parseXmlDate('Nov 5 2026')).toBeNull();
    expect(parseXmlDate('2026-11')).toBeNull();
    expect(parseXmlDate('')).toBeNull();
  });
  test('EXIF の撮影日時は時刻だけを秒にする', () => {
    expect(exifTimeOfDay('2026:11:05 13:04:05')).toBe(13 * 3600 + 4 * 60 + 5);
    expect(exifTimeOfDay('1999:01:01 00:00:00')).toBe(0);
    expect(exifTimeOfDay('2026:11:05 25:00:00')).toBeNull();
    expect(exifTimeOfDay('    :  :     :  :  ')).toBeNull();
  });
});

describe('管理 XML の種類', () => {
  test('ルート要素と DTD で見分け、対応表に無いものは null', () => {
    expect(detectXmlProfile(parse(photoXml([{ name: 'a.jpg' }])))!.key).toBe('photo');
    expect(detectXmlProfile(parse('<meetdata/>'))!.key).toBe('meet');
    expect(detectXmlProfile(parse('<!DOCTYPE drawingdata SYSTEM "DRAW04.DTD"><drawingdata/>'))!.key).toBe('drawings');
    expect(detectXmlProfile(parse('<othrsdata/>'))!.key).toBe('othrs');
    expect(detectXmlProfile(parse('<plandata/>'))!.key).toBe('plan');
    expect(detectXmlProfile(parse('<constdata/>'))).toBeNull();                                         // INDEX_C.XML
    expect(detectXmlProfile(parse('<!DOCTYPE photodata SYSTEM "MEET04.DTD"><photodata/>'))).toBeNull(); // DTD が合わない
  });
});

describe('受入試験 (仕様書 7 節)', () => {
  test('T01 読み込み順・XML 順・番号順が別々に正しく出る', () => {
    const col = collect([{ path: 'r/PHOTO/PHOTO.XML', text: photoXml([{ serial: '10', name: 'B.JPG' }, { serial: '20', name: 'C.JPG' }, { serial: '30', name: 'A.JPG' }]) }]);
    // XML の順と番号の順を分けるため、番号を入れ替えた 2 本目も試す
    const col2 = collect([{ path: 'r/PHOTO/PHOTO.XML', text: photoXml([{ serial: '30', name: 'B.JPG' }, { serial: '10', name: 'C.JPG' }, { serial: '20', name: 'A.JPG' }]) }]);
    const tree = [folder('root', [folder('root/PHOTO', [file('root/PHOTO/C.JPG'), file('root/PHOTO/A.JPG'), file('root/PHOTO/B.JPG')])])];
    const fl = ['C', 'A', 'B'].map(n => ({ id: 'root/PHOTO/' + n + '.JPG', path: 'r/photo/' + n + '.jpg' }));
    const meta = metaFrom(col, fl), meta2 = metaFrom(col2, fl);
    const ids = (s: string) => s.split('').map(n => 'root/PHOTO/' + n + '.JPG');
    expect(order(tree, 'scan', meta)).toEqual(ids('CAB'));
    expect(order(tree, 'xml', meta)).toEqual(ids('BCA'));
    expect(order(tree, 'serial', meta)).toEqual(ids('BCA'));
    expect(order(tree, 'name', meta)).toEqual(ids('ABC'));
    expect(order(tree, 'xml', meta2)).toEqual(ids('BCA'));
    expect(order(tree, 'serial', meta2)).toEqual(ids('CAB'));
  });
  // 【変更 0.951】実ファイル名順 (name) は実名の自然順で表示名に左右されない (0.949 までと同じ)。見えている名前の順は表題（図面名）順 (title)
  test('T02 実ファイル名順は実名の自然順で、表示名に左右されない。表題順は見えている名前の順', () => {
    const tree = [folder('root', [file('root/い.jpg', '表題 2'), file('root/file10.jpg', '表題 10'), file('root/あ.jpg', '表題 1'), file('root/file2.jpg', 'file2.jpg')])];
    const meta = new Map<string, SortMeta>(['い.jpg', 'file10.jpg', 'あ.jpg', 'file2.jpg'].map((n, i) => ['root/' + n, { name: n, scanOrder: i }]));
    expect(order(tree, 'name', meta)).toEqual(['root/file2.jpg', 'root/file10.jpg', 'root/あ.jpg', 'root/い.jpg']);
    expect(order(tree, 'title', meta)).toEqual(['root/file2.jpg', 'root/あ.jpg', 'root/い.jpg', 'root/file10.jpg']);
  });
  test('T03 XML の日付を優先し、更新日時へのフォールバックと欠損を区別する', () => {
    const col = collect([{ path: 'r/PHOTO/PHOTO.XML', text: photoXml([{ serial: '1', name: 'A.JPG', date: '2026-01-01' }, { serial: '2', name: 'B.JPG', date: '2026-02-01' }]) }]);
    const tree = [folder('root', [file('root/D.TXT'), file('root/C.PDF'), file('root/B.JPG'), file('root/A.JPG')])];
    const meta = metaFrom(col, [
      { id: 'root/A.JPG', path: 'r/photo/a.jpg', mtime: Date.UTC(2026, 5, 1) },   // 更新日時は B より新しい
      { id: 'root/B.JPG', path: 'r/photo/b.jpg', mtime: Date.UTC(2025, 0, 1) },
      { id: 'root/C.PDF', path: 'r/x/c.pdf', mtime: Date.UTC(2026, 0, 15) },      // XML の日付なし → 更新日時
      { id: 'root/D.TXT', path: 'r/x/d.txt' }]);                                  // どちらも無い → 欠損
    expect(order(tree, 'date-asc', meta)).toEqual(['root/A.JPG', 'root/C.PDF', 'root/B.JPG', 'root/D.TXT']);
    expect(order(tree, 'date-desc', meta)).toEqual(['root/B.JPG', 'root/C.PDF', 'root/A.JPG', 'root/D.TXT']);
    expect(dateSourceOf(meta.get('root/A.JPG'))).toBe('xml');
    expect(dateSourceOf(meta.get('root/C.PDF'))).toBe('mtime');
    expect(dateSourceOf(meta.get('root/D.TXT'))).toBe('');
    expect(missingCount('date-asc', meta.values())).toBe(1);
  });
  test('T04 番号の欠損は末尾、同値は安定、全角数字は数に直す、不正な数字は欠損', () => {
    const col = collect([{ path: 'r/P/PHOTO.XML', text: photoXml([
      { serial: '５', name: 'E.JPG' }, { serial: '1a', name: 'X.JPG' }, { serial: '3', name: 'C2.JPG' }, { serial: '3', name: 'C1.JPG' },
      { name: 'N.JPG' }, { serial: '-1', name: 'M.JPG' }, { serial: '10', name: 'T.JPG' }]) }]);
    const names = ['N', 'T', 'M', 'C1', 'X', 'C2', 'E'];
    const tree = [folder('root', names.map(n => file('root/' + n + '.JPG')))];
    const meta = metaFrom(col, names.map(n => ({ id: 'root/' + n + '.JPG', path: 'r/p/' + n.toLowerCase() + '.jpg' })));
    // 3 が 2 件 (XML の記載の順 C2 → C1)、5 (全角)、10。欠損 (空・1a・-1) は XML の順で末尾
    expect(order(tree, 'serial', meta)).toEqual(['C2', 'C1', 'E', 'T', 'X', 'N', 'M'].map(n => 'root/' + n + '.JPG'));
    expect(missingCount('serial', meta.values())).toBe(3);
  });
  test('T05 同名のファイルを別フォルダ・別成果品に置いても XML の順序情報を取り違えない', () => {
    const a = photoXml([{ serial: '2', name: 'P1.JPG' }, { serial: '1', name: 'P2.JPG' }]);
    const b = photoXml([{ serial: '1', name: 'P1.JPG' }, { serial: '2', name: 'P2.JPG' }]);
    const col = collect([{ path: 'A/PHOTO/PHOTO.XML', text: a }, { path: 'B/PHOTO/PHOTO.XML', text: b }]);
    expect(col.info.get('a/photo/p1.jpg')!.serial).toBe(2);
    expect(col.info.get('b/photo/p1.jpg')!.serial).toBe(1);
    expect(col.info.get('a/photo/p2.jpg')!.serial).toBe(1);
    // 同じ実ファイルが、正式な管理 XML を決められない 2 つの XML に書かれていれば重複 (後の記録で上書きしない)
    const d = collect([{ path: 'C/X1.XML', text: photoXml([{ serial: '5', name: 'Q.JPG' }]) }, { path: 'C/X2.XML', text: photoXml([{ serial: '9', name: 'Q.JPG' }]) }],
      undefined, () => 'c/pic/q.jpg');
    expect(d.info.get('c/pic/q.jpg')!.dup).toBe(true);
    expect(d.info.get('c/pic/q.jpg')!.serial).toBe(5);
    // ファイルの上のフォルダにある XML (近いほう) が正式な管理 XML
    const e = collect([{ path: 'C/X1.XML', text: photoXml([{ serial: '5', name: 'Q.JPG' }]) }, { path: 'C/PIC/X2.XML', text: photoXml([{ serial: '9', name: 'Q.JPG' }]) }],
      undefined, () => 'c/pic/q.jpg');
    expect(e.info.get('c/pic/q.jpg')!.dup).toBeFalsy();
    expect(e.info.get('c/pic/q.jpg')!.serial).toBe(9);
    const m = new Map<string, SortMeta>([['q', { name: 'Q.JPG', scanOrder: 0, serial: 5, xml: { xml: 'x', rec: 0, child: 0 }, dup: true }]]);
    expect(modeAvailable('serial', m.values())).toBe(false);
  });
  test('T06 1 レコードに複数ファイルの MEET.XML: 番号が同じでも子ファイルの出現順を保つ', () => {
    const meet = '<meetdata><打合せ簿情報><シリアル番号>2</シリアル番号><発行日付>2026-03-01</発行日付>' +
      '<オリジナルファイル情報><打合せ簿オリジナルファイル名>M2_Z.PDF</打合せ簿オリジナルファイル名></オリジナルファイル情報>' +
      '<オリジナルファイル情報><打合せ簿オリジナルファイル名>M2_A.PDF</打合せ簿オリジナルファイル名></オリジナルファイル情報></打合せ簿情報>' +
      '<打合せ簿情報><シリアル番号>1</シリアル番号><発行日付>2026-02-01</発行日付>' +
      '<オリジナルファイル情報><打合せ簿オリジナルファイル名>M1.PDF</打合せ簿オリジナルファイル名></オリジナルファイル情報></打合せ簿情報></meetdata>';
    const col = collect([{ path: 'r/MEET/MEET.XML', text: meet }], undefined, v => 'r/meet/org001/' + v.toLowerCase());
    const names = ['M2_A', 'M1', 'M2_Z'];
    const tree = [folder('root/MEET/ORG001', names.map(n => file('root/MEET/ORG001/' + n + '.PDF')))];
    const meta = metaFrom(col, names.map(n => ({ id: 'root/MEET/ORG001/' + n + '.PDF', path: 'r/meet/org001/' + n.toLowerCase() + '.pdf' })));
    const ids = (l: string[]) => l.map(n => 'root/MEET/ORG001/' + n + '.PDF');
    expect(order(tree, 'serial', meta)).toEqual(ids(['M1', 'M2_Z', 'M2_A']));
    expect(order(tree, 'xml', meta)).toEqual(ids(['M2_Z', 'M2_A', 'M1']));
    expect(order(tree, 'date-desc', meta)).toEqual(ids(['M2_Z', 'M2_A', 'M1']));   // 同じ発行日付の中は子の順
  });
  test('T07 XML なし・パース失敗・上限超過では XML 方式が使えず、ファイル名順などは動く', () => {
    const meta = new Map<string, SortMeta>([['root/b.txt', { name: 'b.txt', scanOrder: 0, mtime: 5 }], ['root/a.txt', { name: 'a.txt', scanOrder: 1, mtime: 9 }]]);
    expect(modeAvailable('xml', meta.values())).toBe(false);
    expect(modeAvailable('serial', meta.values())).toBe(false);
    expect(modeAvailable('name', meta.values())).toBe(true);
    expect(modeAvailable('date-asc', meta.values())).toBe(true);
    expect(order([folder('root', [file('root/b.txt'), file('root/a.txt')])], 'name', meta)).toEqual(['root/a.txt', 'root/b.txt']);
    // 壊れた XML は種類を見分けない (読み込み側は parsererror で飛ばし、上限超過は読まない)
    // 【変更 0.1931】本当に壊れた XML で確かめる。0.1911 までは名前空間の無い <parsererror> の要素で代わりにしていたが、それは正しい XML の
    // データの要素で、ブラウザーの入れた誤りではない (common/text/xml-error が名前空間で見分ける。36 回目のレビュー RF1)
    expect(detectXmlProfile(parse('<photodata><写真情報></photodata>'))).toBeNull();
  });
  test('T08 各フォルダの直下だけを並べ、フォルダの位置は変えない', () => {
    const tree = [folder('root', [
      file('root/z.txt'),
      folder('root/F1', [file('root/F1/b.jpg'), folder('root/F1/SUB', [file('root/F1/SUB/x.jpg')]), file('root/F1/a.jpg')]),
      folder('root/F2', [file('root/F2/d.jpg'), file('root/F2/c.jpg')]),
      file('root/y.txt')])];
    const meta = new Map<string, SortMeta>();
    for (const id of fileIdsInOrder(tree)) meta.set(id, { name: id.split('/').pop()!, scanOrder: meta.size });
    const before = JSON.stringify(tree);
    const out = sortFolderFileChildren(tree, 'name', id => meta.get(id));
    expect(JSON.stringify(tree)).toBe(before);   // 元の木は変えない
    expect(out[0].children!.map(n => n.id)).toEqual(['root/y.txt', 'root/F1', 'root/F2', 'root/z.txt']);
    expect(out[0].children![1].children!.map(n => n.id)).toEqual(['root/F1/a.jpg', 'root/F1/SUB', 'root/F1/b.jpg']);
    expect(out[0].children![2].children!.map(n => n.id)).toEqual(['root/F2/c.jpg', 'root/F2/d.jpg']);
    expect(new Set(fileIdsInOrder(out))).toEqual(new Set(fileIdsInOrder(tree)));
  });
  test('T11 実ディレクトリの違う 3 ファイルが入った分類の仮想フォルダは、その直下だけが期待の順になる', () => {
    const col = collect([
      { path: 'r/PHOTO/PHOTO.XML', text: photoXml([{ serial: '3', name: 'K.JPG', date: '2026-05-03', nested: true }, { serial: '1', name: 'L.JPG', date: '2026-05-01', nested: true }]) },
      { path: 'r/PHOTO2/PHOTO.XML', text: photoXml([{ serial: '2', name: 'J.JPG', date: '2026-05-02', nested: true }]) }]);
    const g = 'root/PHOTO::g::施工状況写真';
    const tree = [folder('root/PHOTO', [folder(g, [file('root/PHOTO/PIC/L.JPG'), file('root/PHOTO2/PIC/J.JPG'), file('root/PHOTO/PIC/K.JPG')], true),
      folder('root/PHOTO::g::品質管理写真', [], true)])];
    const meta = metaFrom(col, [
      { id: 'root/PHOTO/PIC/L.JPG', path: 'r/photo/l.jpg' }, { id: 'root/PHOTO2/PIC/J.JPG', path: 'r/photo2/j.jpg' }, { id: 'root/PHOTO/PIC/K.JPG', path: 'r/photo/k.jpg' }]);
    const ids = (s: string) => s.split('').map(n => ({ L: 'root/PHOTO/PIC/L.JPG', J: 'root/PHOTO2/PIC/J.JPG', K: 'root/PHOTO/PIC/K.JPG' } as any)[n]);
    expect(order(tree, 'xml', meta)).toEqual(ids('KLJ'));   // XML の相対パスの順 (PHOTO → PHOTO2)、その中は記載の順
    expect(order(tree, 'serial', meta)).toEqual(ids('LJK'));
    expect(order(tree, 'name', meta)).toEqual(ids('JKL'));
    expect(order(tree, 'date-desc', meta)).toEqual(ids('KJL'));
    const out = sortFolderFileChildren(tree, 'serial', id => meta.get(id));
    expect(out[0].children!.map(n => n.id)).toEqual([g, 'root/PHOTO::g::品質管理写真']);   // 分類の並びは変えない
  });
  test('T12 読み込み順は元の木そのもの (片方のソート結果を引き継がない)', () => {
    const tree = [folder('root', [file('root/b'), file('root/a')])];
    const meta = new Map<string, SortMeta>([['root/a', { name: 'a', scanOrder: 1 }], ['root/b', { name: 'b', scanOrder: 0 }]]);
    sortFolderFileChildren(tree, 'name', id => meta.get(id));
    expect(sortFolderFileChildren(tree, 'scan', id => meta.get(id))).toBe(tree);
    expect(fileIdsInOrder(tree)).toEqual(['root/b', 'root/a']);
  });
  test('T13 写真の同日複数件: XML の日付が主、同じ日の中は EXIF の時刻、EXIF なしはシリアルで安定', () => {
    const d = '2026-07-07';
    const col = collect([{ path: 'r/P/PHOTO.XML', text: photoXml([
      { serial: '1', name: 'A.JPG', date: d, nested: true }, { serial: '2', name: 'B.JPG', date: d, nested: true },
      { serial: '3', name: 'C.JPG', date: d, nested: true }, { serial: '4', name: 'D.JPG', date: d, nested: true },
      { serial: '5', name: 'E.JPG', date: '2026-07-06', nested: true }]) }]);
    const names = ['D', 'C', 'B', 'A', 'E'];
    const meta = metaFrom(col, names.map(n => ({ id: n, path: 'r/p/' + n.toLowerCase() + '.jpg' })));
    meta.get('A')!.exifTime = 10 * 3600; meta.get('C')!.exifTime = 9 * 3600; meta.get('B')!.exifTime = null; meta.get('D')!.exifTime = null;
    const tree = [folder('root', names.map(n => file(n)))];
    expect(order(tree, 'date-asc', meta)).toEqual(['E', 'B', 'D', 'C', 'A']);
    expect(order(tree, 'date-desc', meta)).toEqual(['A', 'C', 'B', 'D', 'E']);
    expect(dateKeyOf(meta.get('A'))).toBe(new Date(2026, 6, 7, 10).getTime());   // 【変更 0.939】この PC の時刻帯の 7 月 7 日 10 時 (938-02)
  });
  test('T14 MEET の 関連資料/シリアル番号 は拾わず、レコード直下のシリアル番号で並ぶ', () => {
    const rec = (own: string, rel: string, name: string) => '<打合せ簿情報><関連資料><シリアル番号>' + rel + '</シリアル番号></関連資料>' +
      '<シリアル番号>' + own + '</シリアル番号><オリジナルファイル情報><打合せ簿オリジナルファイル名>' + name + '</打合せ簿オリジナルファイル名></オリジナルファイル情報></打合せ簿情報>';
    const xml = '<meetdata>' + rec('2', '1', 'X.PDF') + rec('1', '99', 'Y.PDF') + '</meetdata>';
    const doc = parse(xml);
    const p = detectXmlProfile(doc)!;
    expect(readRecordKeys(doc.getElementsByTagName('打合せ簿情報')[0], p).serial).toBe(2);
    const col = collect([{ path: 'r/MEET/MEET.XML', text: xml }]);
    const meta = metaFrom(col, [{ id: 'X', path: 'r/meet/x.pdf' }, { id: 'Y', path: 'r/meet/y.pdf' }]);
    expect(order([folder('root', [file('X'), file('Y')])], 'serial', meta)).toEqual(['Y', 'X']);
  });
  test('その他資料: シリアル番号はファイルごと (サブフォルダをまたいで連番)', () => {
    const xml = '<!DOCTYPE othrsdata SYSTEM "OTHRS04.DTD"><othrsdata>' +
      '<サブフォルダ情報><その他サブフォルダ名>ORG001</その他サブフォルダ名><その他資料情報><シリアル番号>2</シリアル番号><オリジナルファイル名>B.PDF</オリジナルファイル名></その他資料情報>' +
      '<その他資料情報><シリアル番号>1</シリアル番号><オリジナルファイル名>A.PDF</オリジナルファイル名></その他資料情報></サブフォルダ情報>' +
      '<サブフォルダ情報><その他サブフォルダ名>ORG002</その他サブフォルダ名><その他資料情報><シリアル番号>3</シリアル番号><オリジナルファイル名>C.PDF</オリジナルファイル名></その他資料情報></サブフォルダ情報></othrsdata>';
    const col = collect([{ path: 'r/OTHRS/OTHRS.XML', text: xml }]);
    expect(['a', 'b', 'c'].map(n => col.info.get('r/othrs/' + n + '.pdf')!.serial)).toEqual([1, 2, 3]);
    expect(['a', 'b', 'c'].map(n => col.info.get('r/othrs/' + n + '.pdf')!.rec)).toEqual([1, 0, 2]);
  });
  test('図面: 図面番号を番号に使い、日付は無い (更新日時へ)', () => {
    const xml = '<drawingdata><図面情報><図面ファイル名>D2.P21</図面ファイル名><図面番号>2</図面番号></図面情報>' +
      '<図面情報><図面ファイル名>D1.P21</図面ファイル名><図面番号>1</図面番号></図面情報><図面情報><図面ファイル名>R.TIF</図面ファイル名></図面情報></drawingdata>';
    const col = collect([{ path: 'r/DRAWINGF/DRAWINGF.XML', text: xml }]);
    const meta = metaFrom(col, ['R', 'D1', 'D2'].map((n, i) => ({ id: n, path: 'r/drawingf/' + n.toLowerCase() + (n === 'R' ? '.tif' : '.p21'), mtime: 1000 * (3 - i) })));
    expect(order([folder('root', ['R', 'D1', 'D2'].map(n => file(n)))], 'serial', meta)).toEqual(['D1', 'D2', 'R']);
    expect(dateSourceOf(meta.get('D1'))).toBe('mtime');
  });
});

describe('比較の一貫性 (レビュー指摘: 同値の比較が循環しない)', () => {
  test('どの並べ方でも、順序が全順序になる (推移律・反対称)', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const meta = new Map<string, SortMeta>();
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      const id = 'f' + i; ids.push(id);
      meta.set(id, {
        name: 'n' + rnd(6), scanOrder: i, mtime: rnd(3) ? 1000 * rnd(3) : null,
        xml: rnd(4) ? { xml: 'x' + rnd(2), rec: rnd(3), child: rnd(2) } : null,
        serial: rnd(3) ? rnd(4) : null, day: rnd(3) ? Date.UTC(2026, 0, 1 + rnd(2)) : null, dup: rnd(8) === 0
      });
    }
    const tree = [folder('root', ids.map(i => file(i)))];
    for (const mode of ['xml', 'serial', 'name', 'date-desc', 'date-asc'] as FileOrderMode[]) {
      const base = order(tree, mode, meta);
      for (let t = 0; t < 5; t++) {
        const shuffled = ids.slice().sort(() => rnd(3) - 1);
        expect(order([folder('root', shuffled.map(i => file(i)))], mode, meta)).toEqual(base);   // 入力の順によらず同じ結果
      }
    }
  });
});

// 【追加 0.992】台帳 (REGISTER.XML)
import { groupSpecForFolder } from '../../src/app/delivery/file-kinds';
import { extractGroupPath } from './ref/folder-scan-ts/records';
import { detectXmlProfile } from './ref/folder-scan-ts/items';   // 【変更 0.11072】フォルダの項目・XML の種類は rust/kernels に移した。0.11071 までの控えで試す (突き合わせは wasm-kernels-scan)
describe('台帳 (REGISTER.XML、0.992)', () => {
  const reg = (root: string) => '<?xml version="1.0"?>\n<!DOCTYPE ' + root + ' SYSTEM "REGIST06.DTD">\n<' + root + '><台帳情報><資料名>舗装台帳</資料名>' +
    '<台帳管理区分-大分類>道路</台帳管理区分-大分類><台帳管理区分-小分類>舗装</台帳管理区分-小分類>' +
    '<オリジナルファイル情報><シリアル番号>2</シリアル番号><オリジナルファイル名>HOSOU.PDF</オリジナルファイル名></オリジナルファイル情報></台帳情報></' + root + '>';
  test('ルート要素の名前が違っても DTD の名前で見分け、番号を読む', () => {
    for (const root of ['registerdata', 'regdata']) {
      const doc = parse(reg(root));
      const p = detectXmlProfile(doc)!;
      expect(p.key).toBe('register');
      const leaf = doc.getElementsByTagName('オリジナルファイル名')[0];
      const c = createXmlOrderCollector();
      expect(c.note(p, leaf, 'register/register.xml', 'register/', 'register/hosou.pdf')).toBe(true);
      expect(c.info.get('register/hosou.pdf')!.serial).toBe(2);
    }
    expect(detectXmlProfile(parse('<?xml version="1.0"?>\n<!DOCTYPE regdata SYSTEM "OTHER.DTD">\n<regdata/>'))).toBeNull();
  });
  test('分類は台帳管理区分の大分類 → 小分類', () => {
    expect(groupSpecForFolder('REGISTER')!.key).toBe('register');
    const doc = parse(reg('registerdata'));
    const g = extractGroupPath(doc.getElementsByTagName('台帳情報')[0], 'REGISTER');
    expect(g).toEqual({ key: 'register', values: ['道路', '舗装'] });
  });
});
