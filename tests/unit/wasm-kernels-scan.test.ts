// @vitest-environment happy-dom
// 【追加 0.11071】フォルダを開いたときの 1 回目のなめ (管理ファイルの根の名前・後で使う XML の見分け・フォルダ名と日本語名) を
// rust/kernels の scan_meta.rs に移した。0.11344 までの TypeScript (ref/folder-scan-ts/pass1.ts。DOMParser の木をなめる) と、
// XML ごとの [根の名前, DOM を残すか, 読めなかった理由] とフォルダ名の表が同じかを、乱数で作った成果品で比べる。
// KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { metaScan, type MetaXmlFile } from '../../src/app/delivery/meta-scan';
import * as Ref from './ref/folder-scan-ts/pass1';
import { detectXmlProfileRef, extractFolderItems } from './ref/folder-scan-ts/items';
import { extractSmartLabel as refSmart } from './ref/folder-scan-ts/smart';
import { projectInfoRef } from './ref/folder-scan-ts/info';
import { extractGroupPath, extractRecordItems, findRecordNode, recordLeaves } from '../../src/app/delivery/file-kinds';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 11345) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];

const WS = ['', '', '', ' ', '\n  ', '\u00a0', '\t', '\u3000'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const FILES = ['P0001.JPG', 'p0002.jpg', 'DRAW001.P21', 'MEET.PDF', 'ORG001.DOCX', 'a b.txt', 'データ.csv', 'PHOTO.XML', 'INDEX_C.XML', 'X.SAF'];
const DIRS = ['PHOTO', 'photo', 'PIC', 'DRAWINGF', 'MEET', 'OTHRS', 'ORG001', 'OTHRS/ORG001', 'PHOTO/PIC', './PHOTO/', '/PHOTO', '///PIC/', './/PHOTO', 'Sub\\Dir', 'constructor', '__proto__', 'toString', 'ICON', 'ﾌｫﾙﾀﾞ', '', 'A.B'];
const TAGS = ['工事写真フォルダ名', '写真フォルダ名', '図面フォルダ名', 'その他フォルダ名', 'オリジナルファイルフォルダ名', 'ディレクトリ名', 'DIR_NAME', 'dir_name', 'フォルダ', 'サブフォルダ名'];
const JPT = ['工事写真フォルダ日本語名', '写真フォルダ日本語名', '図面フォルダ日本語名', 'その他フォルダ日本語名', '日本語名', 'JPN_NAME', 'jpn', '名称'];
const LEAF = () => pick(['工事名称', '写真ファイル名', '図面ファイル名', '打合せ簿オリジナルファイル名', '参考図ファイル名', '日本語名ファイル名', 'シリアル番号', 'value', 'a:b', 'ファイル', '写真区分', '工種', '種別', '細別', '写真-大分類', '打合せ簿種類', '管理区分', '図面種類', '対象工種', '台帳管理区分-大分類', '台帳管理区分-小分類', '工種名', 'koshu', 'photo-class', '撮影工種区分', '追加図面種類', 'ファイル参考図名', '参考図ファイル名', '報告書副題', '内容', '説明', '被写体', '工事件名', '図面名', 'FILE_NAME', 'DIR_NAME', '参考図日本語名', '写真ファイル日本語名', '報告書オリジナルファイル日本語名', '報告書名', '報告書オリジナルファイル名', 'CLASS', 'desc', '工事番号', '発注年度', '工期開始日', '工期終了日', '住所', '住所', '受注者名', '請負者名', '発注者-大分類', '発注者-中分類', '発注者-小分類', '発注者機関名', '発注者名', 'KOUJI_NAME', '業務名称', 'GYOUMU_NAME', '受注者-名称', 'タイトル', '図面タイトル', 'TITLE', '参考図タイトル', 'ref', '日本語名']);
const VAL = (names: string[]) => pick([...names, ...names.map(n => n.toUpperCase()), '..\\PIC\\' + pick(names), 'PIC/' + pick(names), 'NONE.JPG', '1.5', 'abc', '工事', '', 'x.toolong', 'P0003.JPG', 'A&amp;B.JPG', 'x.gif', 'a.DWFX', 'b.dwg', 'jwc', '図面 1', 'ＡＢＣ', 'Title', 'ｔ', 'a\u00a0b.txt', 'PIC/a\u00a0b.txt']);   // 名前の中の NBSP は空白と同じに引く (skim の道)
const el = (n: string, b: string) => '<' + n + '>' + b + '</' + n + '>';
const v = (s: string) => pick(WS) + s + pick(WS);

function mgmt(names: string[]): string {
  const parts: string[] = [];
  for (let i = rnd(6); i > 0; i--) {
    const r = rnd(5);
    if (r < 2) {
      const t = pick(TAGS);
      const sibs = [el(t, v(esc(pick(DIRS))))];
      for (let j = rnd(3); j > 0; j--) sibs.push(el(pick(JPT), v(esc(pick(['写真', '図面', 'その他', '出来形管理資料', ''])))));
      if (rnd(3) === 0) sibs.push(el(pick(TAGS), esc(pick(DIRS))));
      for (let j = sibs.length - 1; j > 0; j--) { const k = rnd(j + 1); [sibs[j], sibs[k]] = [sibs[k], sibs[j]]; }
      parts.push(rnd(2) ? el(pick(['フォルダ情報', 'record', 'その他情報']), sibs.join('')) : sibs.join(''));
    } else if (r < 4) parts.push(el(LEAF(), v(esc(VAL(names)))));
    else {
      let inner = el(LEAF(), esc(VAL(names))) + (rnd(2) ? '<empty/>' : '') + el(LEAF(), esc(VAL(names)));
      for (let d = 1 + rnd(8); d > 0; d--) inner = pick(['', '', '']) + el(pick(['情報', '写真情報', 'REC_X', 'rec', 'File', 'FILE', 'サブフォルダ情報', 'ファイル情報', 'g', 'g', 'g', 'PHOTO', 'photo', 'DATA', 'ORG', 'pic', '写真ファイル情報', '報告書ファイル情報', 'x', 'y', 'MEET', '参考図情報', 'REF_X', 'ref']), inner + (rnd(3) === 0 ? el(LEAF(), esc(VAL(names))) : '') + (rnd(3) === 0 ? el(pick(['フォルダ名', 'DIR', 'サブフォルダ名', 'folder', 'dir_x']), esc(pick(['PIC', 'ORG', 'photo', 'a/b', 'x.y']))) : ''));
      const reps = 1 + rnd(3);   // 同じ名前のまとまりが並ぶ (group に (1)・(2) が付く)
      if (reps > 1 && rnd(2)) parts.push(el(pick(['top', 'データ', 'REC']), inner.repeat(reps))); else for (let k = 0; k < reps; k++) parts.push(inner);
    }
  }
  return parts.join(pick(['', '\n', ' ']));
}
function wrap(root: string, body: string): string {
  let head = pick(['', '<?xml version="1.0" encoding="Shift_JIS"?>', '<?xml version="1.0"?>\n', '\uFEFF<?xml version="1.0" encoding=\'UTF-8\' standalone="yes"?>', '<?xml version="1.0" ENCODING="x"?>', '<?xml  version="1.0"  encoding = "UTF-8" ?>', '  ']);
  if (rnd(4) === 0) head += pick(['<!DOCTYPE ' + root + ' SYSTEM "' + pick(['x.dtd', 'PHOTO05.DTD', 'MEET04.DTD', 'DRAW04.DTD', 'a/REGIST06.DTD', '..\\OTHRS.DTD', 'REGIST.DTD', 'REGISTx.DTD', 'REGIST06.DTDx', 'Regist06.dtd.bak', 'plan1.dtd', 'c:\\z\\Regist07.dtd']) + '">', '<!-- 注釈 -->', '<!DOCTYPE ' + root + ' PUBLIC "-//x//" "PHOTO.DTD">']);
  const ns = pick(['', '', ' xmlns="http://x/y"', ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="a.xsd"', ' xmlns="a" xmlns:p="b"', ' DTD_version="4.0"', ' fooxmlns="a"', ' xmlns ="a"']);
  const pre = rnd(6) === 0 && !root.includes(':') ? 'p:' : '';   // 「p:q:data」(ブラウザーでは壊れた XML) は作らない
  const pns = pre && !ns.includes('xmlns:p') ? ' xmlns:p="urn:p"' : '';   // 同じ属性が 2 つ (ブラウザーでは壊れた XML、happy-dom は通す) は作らない
  let s = head + '<' + pre + root + ns + pns + '>' + body + '</' + pre + root + '>';
  if (rnd(25) === 0) s = s.replace(/<\/[^>]*>$/, '');   // 壊れた XML
  if (rnd(40) === 0) s += '<extra/>';
  if (rnd(40) === 0) s = s.replace('<', '<<');
  if (rnd(30) === 0) s = s.replace('>', ' encoding="Shift_JIS">');
  return s;
}
function landXml(): string {
  const pre = pick(['', '', 'lx:']);
  return pick(['', '<?xml version="1.0"?>', '\uFEFF', '<!-- c -->\n', '<!DOCTYPE LandXML [ <!ENTITY a "b"> ]>', '<!DOCTYPE LandXML [ <!ENTITY a "]x"> ]>', ' ']) + '<' + pre + pick(['LandXML', 'LandXML', 'LandXMLx', 'landxml']) + pick([' ', '>', '/>', ' xmlns="http://www.landxml.org/schema/LandXML-1.2">']) + (pre ? ' xmlns:lx="u">' : '') + '<Units/></' + pre + 'LandXML>';
}
// CDATA・処理命令は入れない (happy-dom の DOMParser は CDATA を読めず、処理命令で投げる)
function dataXml(names: string[]): string {
  const rows: string[] = [];
  const refs = rnd(3) === 0 ? 8 : 400;   // 成果品のファイルの名前を書くか (書けば後で使う XML)
  for (let i = 20 + rnd(60); i > 0; i--) rows.push(el('row', el(pick(refs === 8 ? ['t', 'n', 'path', 'ファイル名', 'file'] : ['t', 'n', 'path', 'file']), v(rnd(refs) ? String(rnd(1000)) + '.' + rnd(10) : esc(VAL(names)))) + (rnd(30) === 0 ? pick(['<!-- c -->', 'a&amp;b', 'DIR_NAME']) : '')));
  return wrap(pick(['data', 'q:data', '施工履歴', 'Survey']), rows.join('\n'));
}
function caseOf() {
  const top = pick(['ROOT', 'r', '成果品']);
  const names = FILES.filter(() => rnd(3) > 0);
  if (rnd(20) === 0) names.push(pick(['a<b.jpg', 'x>y.txt']));
  const xmls: { path: string; name: string; text: string }[] = [];
  for (let i = 1 + rnd(8); i > 0; i--) {
    const dir = pick(['', '', 'PHOTO/', 'photo/', 'DRAWINGF/', 'OTHRS/', 'OTHRS/ORG001/', 'PHOTO/PIC/', 'MEET/']);
    const r = rnd(10);
    const name = r < 2 ? pick(['INDEX_C.XML', 'index_d.xml', 'INDEX_C.xml']) : r < 4 ? (dir ? dir.split('/').slice(-2, -1)[0] + pick(['.XML', '.xml']) : 'TOP.XML') : pick(['DATA.XML', 'A.XML', 'PHOTO.XML', 'X.xml']);
    const kind = rnd(10);
    const text = kind < 6 ? wrap(pick(['photodata', 'drawingdata', 'othrsdata', 'constdata', 'p:x', 'meetdata', 'plandata', 'registerdata', 'PhotoData', 'othrsdata']), mgmt(names)) : kind < 7 ? landXml() : kind < 9 ? dataXml(names) : pick(['', ' ', 'not xml', '<a>', '<a></b>', '<?xml version="1.0"?>', '<a/>', '<!-- only -->']);   // 知らない実体参照・同じ属性 2 つはブラウザーでは壊れた XML (happy-dom は通すので入れない)
    xmls.push({ path: top + '/' + dir + name, name, text });
    if (!names.includes(name)) names.push(name);
    if (rnd(2)) { const n2 = pick(['D1.XML', 'D2.xml', 'LOG.XML']); xmls.push({ path: top + '/' + dir + n2, name: n2, text: dataXml(names) }); }   // 同じフォルダの 2 つ目 (読み飛ばしの道)
  }
  const k = pick([1, 50, 300, 2000, 1e9, -1]);
  return { names, xmls, skim: k < 0 ? xmls[rnd(xmls.length)].text.length : k };   // -1: ちょうどその長さ (以上か超えるかの境目)
}
const FOLDERS = ['photo', 'meet', 'drawingf', 'register', 'other', 'root', 'pic', 'org', 'ドロー', 'othrs', 'log'];
const ACTUAL = (text: string, no: number) => no % 3 === 0 ? text.split(/[/\\]/).pop()! : no % 3 === 1 ? 'P0001.JPG' : text.toUpperCase();
function newPass(names: string[], xmls: { path: string; name: string; text: string }[], skim: number) {
  const s = metaScan(names, skim);
  const out: [string | undefined, boolean, string][] = [];
  const fs: MetaXmlFile[] = [];
  try {
    for (const x of xmls) {
      const f: MetaXmlFile = { name: x.name, customPath: x.path };
      fs.push(f);
      try { s.xml(f, x.text); out.push([f.xmlRoot, f.scanIdx !== undefined, '']); } catch (e) { out.push([undefined, false, String((e as Error).message)]); }
    }
    // 後の走査が使う XML (DOM を残したもの) の項目と種類 (extractFolderItems・detectXmlProfile)
    const used: unknown[] = [];
    xmls.forEach((x, i) => {
      if (!out[i][1]) return;
      const f = fs[i];
      used.push([f.xmlProfile, s.items(f, false), s.items(f, true), s.leaves(f).map(l => {
        const folder = FOLDERS[(l.no * 7 + i) % FOLDERS.length], actual = ACTUAL(l.text, l.no);
        const r = s.record(f, l.no, folder, actual);
        return [l.no, l.tag, l.text, r.n, r.items, r.group, s.hints(f, r.rec), s.smart(f, r.rec, actual)];
      }), s.info(f)]);
    });
    return { out, folders: s.folders(), used };
  } finally { s.end(); }
}

/** 前の TypeScript の、葉ごとの記録 (findRecordNode・extractRecordItems・extractGroupPath・pickXmlTarget の手掛かり) */
function refLeaves(d: Document, xi: number) {
  const all = Array.from(d.querySelectorAll('*')).filter(el => !el.firstElementChild);
  const out: unknown[] = [];
  all.forEach((leaf, no) => {
    const text = (leaf.textContent || '').trim();
    if (!text.includes('.')) return;
    const folder = FOLDERS[(no * 7 + xi) % FOLDERS.length], actual = ACTUAL(text, no);
    const rn = findRecordNode(leaf, folder);
    const hints: string[] = [];
    const hint = (l: Element) => { const v = l.textContent!.trim(); if (v && !v.includes('.') && !/[\/\\]/.test(v) && /フォルダ|FOLDER|DIR/i.test(l.nodeName)) hints.push('/' + v.toLowerCase() + '/'); };
    for (const l of recordLeaves(rn)) hint(l);
    if (!hints.length && rn) { for (let p = rn.parentNode; p && p.nodeType === 1; p = p.parentNode) { for (const c of (p as Element).children) if (!c.firstElementChild) hint(c); if (hints.length) break; } }
    out.push([no, leaf.nodeName, text, rn!.querySelectorAll('*').length, extractRecordItems(rn, actual), extractGroupPath(rn, folder), hints, refSmart(rn, actual)]);
  });
  return out;
}

describe('1 回目のなめ (scan_meta.rs) が 0.11344 の TypeScript と同じ', () => {
  test('乱数の成果品 ' + N + ' 個', () => {
    let land = 0, skimmed = 0, kept = 0, broken = 0, folders = 0, shallow = 0, deepItems = 0, grouped = 0, numbered = 0;
    const profiles = new Set<number>();
    let infoN = 0, infoPl = 0, infoRoot = 0, leafN = 0, grp = 0, refs = 0, hintN = 0, multi = 0, smT = 0, smY = 0, smJ = 0, smC = 0;
    for (let i = 0; i < N; i++) {
      const c = caseOf();
      const want: any = Ref.metaPass1(c.names, c.xmls, c.skim);
      want.used = c.xmls.filter((_, k) => want.out[k][1]).map(x => { const d = new DOMParser().parseFromString(Ref.stripXmlDeclEncoding(x.text).replace(/\bxmlns="[^"]*"/gi, ''), 'text/xml'); return [detectXmlProfileRef(d), extractFolderItems(d), extractFolderItems(d, true), refLeaves(d, c.xmls.indexOf(x)), projectInfoRef(d)]; });
      const got = newPass(c.names, c.xmls, c.skim);
      if (JSON.stringify(got) !== JSON.stringify(want) && process.env.KERNELS_DUMP) require("fs").writeFileSync(process.env.KERNELS_DUMP, JSON.stringify({ c, got, want }, null, 1));
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ i, c, got }).toEqual({ i, c, got: want });
      for (const o of want.out) { if (o[0] === 'LandXML') land++; else if (o[2]) broken++; else if (o[1]) kept++; }
      folders += Object.keys(want.folders).length;
      for (const u of want.used as [number, { group?: string }[], { group?: string }[], [number, string, string, number, { isRef: boolean }[], unknown, string[], { type: string; title: string; full: string }][], { name: string; place: string; orderer: string; rootName: string | null }][]) {
        if (u[4].name) infoN++; if (u[4].place.includes('、')) infoPl++; if (u[4].rootName) infoRoot++;
        for (const l of u[3]) { leafN++; if (l[5]) grp++; if (l[4].some(x => x.isRef)) refs++; if (l[6].length) hintN++; if (l[4].length > 1) multi++; if (l[7]?.title) smT++; if (l[7]?.type) smY++; if (l[7]?.title.includes('：')) smJ++; if (l[7]?.title.split('：').length > 2) smC++; }
        if (u[0] >= 0) profiles.add(u[0]);
        shallow += u[1].length; deepItems += u[2].length; grouped += u[2].filter(x => x.group).length; numbered += u[2].filter(x => x.group?.includes(' (')).length;
      }
      skimmed += want.out.filter((o, k) => !o[1] && !o[2] && o[0] !== 'LandXML' && c.xmls[k].text.length >= c.skim).length;
    }
    expect(land).toBeGreaterThan(N / 10);
    expect(broken).toBeGreaterThan(N / 20);
    expect(kept).toBeGreaterThan(N);
    expect(skimmed).toBeGreaterThan(N / 5);
    expect(folders).toBeGreaterThan(N / 2);
    process.stderr.write(JSON.stringify({ leafN, grp, refs, hintN, multi, smT, smY, smJ, smC }) + '\n');
    process.stderr.write(JSON.stringify({ infoN, infoPl, infoRoot }) + '\n');
    expect(infoN).toBeGreaterThan(N / 4);
    expect(infoPl).toBeGreaterThan(N / 150);
    expect(infoRoot).toBeGreaterThan(N / 4);
    expect(smT).toBeGreaterThan(leafN / 40);   // 表題・種類・「：」で 2 つ・3 つつなぐ形がそれぞれ当たる
    expect(smY).toBeGreaterThan(leafN / 60);
    expect(smJ).toBeGreaterThan(leafN / 150);
    expect(smC).toBeGreaterThan(leafN / 2000);
    expect(profiles.size).toBe(6);   // 6 種類とも当たる
    expect(shallow).toBeGreaterThan(N);
    expect(deepItems).toBeGreaterThan(shallow);
    expect(grouped).toBeGreaterThan(N / 2);
    expect(numbered).toBeGreaterThan(N / 20);
  }, 120_000);
  test('前の試験の例 (0.904 の置き場所・0.4001 の LandXML・0.693 の宣言の encoding・0.1042 のフォルダの道筋)', () => {
    // 宣言の値を ' で囲むと happy-dom の DOMParser は壊れた宣言とする (ブラウザーは読む) ので、version は " で
    const same = (names: string[], xmls: { path: string; name: string; text: string }[], skim = 1e9) => { const g = newPass(names, xmls, skim); expect({ out: g.out, folders: g.folders }).toEqual(Ref.metaPass1(names, xmls, skim)); }
    const x = (path: string, text = '<r><a>1.5</a></r>') => ({ path, name: path.split('/').pop()!, text });
    same([], ['ROOT/INDEX_C.XML', 'ROOT/OTHER.XML', 'ROOT/ICON/DATA/S0001.xml', 'ROOT/ICON/DATA/S0002.xml', 'ROOT/ICON/DATA/S0003.xml', 'ROOT/ICON/DATA/DATA.XML',
      'ROOT/PHOTO/PHOTO.XML', 'ROOT/SUB/INDEX_D.XML', 'ROOT/SUB/A.XML', 'ROOT/SUB/B.XML', 'ROOT/SUB/b.xml'].map(p => x(p)));
    same(['p0000001.jpg', 'd0001.dxf'], ['<r><写真ファイル名>P0000001.JPG</写真ファイル名></r>', '<r><備考>PIC/P0000001.JPG</備考></r>', '<r><備考>DRAWINGF\\D0001.DXF</備考></r>',
      '<r><図面ファイル名>NAI.P21</図面ファイル名></r>', '<r><CgPoint>100000.370 50000.910 10.010</CgPoint></r>', '<r><備考>1.5 m</備考></r>'].map((t, i) => x('ROOT/D/' + i + '.XML', t)));
    // 名前の中の NBSP は空白と同じに引く (後で使う XML かを文字だけで決める道)
    same(['a b.txt'], [x('R/D/A.XML'), x('R/D/B.XML', '<r><n>a\u00a0b.txt</n></r>'), x('R/D/C.XML', '<r><n>PIC\\a\u00a0B.TXT\u00a0</n></r>'), x('R/D/E.XML', '<r><n>a b.txt</n></r>')], 1);
    same([], ['<?xml version="1.0" encoding="UTF-8"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">',
      '\uFEFF<!-- J-LandXML Ver.1.6 -->\r\n<?xml-stylesheet href="a.xsl"?><!DOCTYPE LandXML [<!ENTITY a "b">]>\n<lx:LandXML xmlns:lx="x">', '<LandXML/>',
      '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE constdata SYSTEM "INDE_C05.DTD">\n<constdata DTD_version="05"><!-- <LandXML> --></constdata>',
      '<ICONDATA><LandXML>a.xml</LandXML></ICONDATA>', '<LandXMLx/>', ' '.repeat(5000) + '<LandXML/>',
      '<?xml version="1.0" encoding="UTF-8"?><工事名称>本体 encoding="UTF-8" 更新</工事名称>', '<?xml version="1.0" encoding=\'Shift_JIS\' standalone="yes"?><a/>', '<a encoding="x"/>'].map((t, i) => x('R/' + i + '.XML', t)));
    same([], [x('工事/INDEX_C.XML', '<r><フォルダ名>meet</フォルダ名></r>'), x('工事/CD_R1/INDEX_C.XML', '<r><フォルダ名>meet</フォルダ名></r>'),
      x('工事/OTHRS/OTHRS.XML', '<r><その他フォルダ名>org001</その他フォルダ名><x><その他フォルダ名>othrs</その他フォルダ名></x></r>'), x('工事/PHOTO/PHOTO.XML', '<r><写真フォルダ名>photo/pic</写真フォルダ名></r>')]);
  });
  test('表題・種類の選び方 (手書きの例。乱数で当たりにくい形)', () => {
    // 同じ名前の葉が 2 つ・自分の塊の日本語名が 2 つ・記録の直下に別のファイルの名前・同じ名前の塊が並ぶ・拡張子で終わる値
    const xmls = [
      '<r><REC><タイトル>x</タイトル><x><写真ファイル名>A.JPG</写真ファイル名><日本語名>一</日本語名><日本語名>二</日本語名><TITLE>表題</TITLE></x></REC></r>',
      '<r><REC><図面ファイル名>B.JPG</図面ファイル名><g><写真ファイル名>A.JPG</写真ファイル名><内容>中身</内容><種類>種</種類></g></REC></r>',
      '<r><REC><g><写真ファイル名>A.JPG</写真ファイル名><名称>甲</名称></g><g><写真ファイル名>B.JPG</写真ファイル名><名称>乙</名称></g></REC></r>',
      '<r><REC><g><参考図ファイル名>Z.JPG</参考図ファイル名><名称>丙</名称></g><写真ファイル名>A.JPG</写真ファイル名><写真ファイル名>A.JPG</写真ファイル名><副題>副</副題><CLASS>k.gif</CLASS><DESC>d</DESC></REC></r>',
      '<r><REC><s><写真ファイル名>A.JPG</写真ファイル名><写真ファイル日本語名>参考 no</写真ファイル日本語名></s><s><写真ファイル名>A.JPG</写真ファイル名><日本語名>後</日本語名></s><s><REF日本語名>r</REF日本語名><日本語名>b</日本語名></s></REC></r>',
    ];
    const names = ['a.jpg', 'b.jpg'];
    let nonEmpty = 0;
    for (const text of xmls) {
      const sc = metaScan(names, 1e9);
      try {
        const f: MetaXmlFile = { name: 'X.XML', customPath: 'R/PHOTO/X.XML' };
        sc.xml(f, text);
        expect(f.scanIdx).toBeDefined();
        const d = new DOMParser().parseFromString(text, 'text/xml');
        for (const l of sc.leaves(f)) for (const actual of ['A.JPG', 'B.JPG', 'Z.JPG']) {
          const r = sc.record(f, l.no, 'photo', actual);
          const leaf = Array.from(d.querySelectorAll('*')).filter(el => !el.firstElementChild)[l.no];
          const want = refSmart(findRecordNode(leaf, 'photo'), actual);
          expect(sc.smart(f, r.rec, actual)).toEqual(want);
          if (want?.full) nonEmpty++;
        }
      } finally { sc.end(); }
    }
    expect(nonEmpty).toBeGreaterThan(10);
  });
  test('工事名称・発注者などの取り方 (手書きの例。乱数で当たりにくい形)', () => {
    const xmls = [
      '<r><工事名称> </工事名称><x><工事名称>第 1\u00a0工区\n 道路</工事名称></x><発注者-大分類>国</発注者-大分類><発注者-中分類>国</発注者-中分類><発注者-小分類>事務所</発注者-小分類><発注者機関事務所名>使われない</発注者機関事務所名></r>',
      '<r><業務名称>調査</業務名称><発注者機関事務所名>A\u3000事務所</発注者機関事務所名><受注者名>  B  </受注者名><住所>新潟</住所><住所> 新潟 </住所><住所>長岡</住所><住所></住所></r>',
      '<r><KOUJI_NAME></KOUJI_NAME><工事名称>後</工事名称><GYOUMU_NAME>無視</GYOUMU_NAME></r>',
      '<r><x/></r>',
    ];
    let seen = 0;
    for (const text of xmls) {
      const sc = metaScan(['a.jpg'], 1e9);
      try {
        const f: MetaXmlFile = { name: 'INDEX_C.XML', customPath: 'R/INDEX_C.XML' };
        sc.xml(f, text);
        if (f.scanIdx === undefined) continue;
        const want = projectInfoRef(new DOMParser().parseFromString(text, 'text/xml'));
        expect(sc.info(f)).toEqual(want);
        if (want.name) seen++;
      } finally { sc.end(); }
    }
    expect(seen).toBeGreaterThan(2);
  });
  test('会は別々 (2 つ同時に開いても混ざらない)', () => {
    const a = metaScan(['A.JPG'], 1e9), b = metaScan(['B.JPG'], 1e9);
    const fa: MetaXmlFile = { name: 'X.XML', customPath: 'R/X.XML' }, fb: MetaXmlFile = { name: 'X.XML', customPath: 'R/X.XML' };
    a.xml(fa, '<r><写真フォルダ名>PHOTO</写真フォルダ名></r>');
    b.xml(fb, '<r><図面フォルダ名>DRAWINGF</図面フォルダ名></r>');
    expect(a.folders()).toEqual({ photo: { order: 1, jpName: '写真' } });
    expect(b.folders()).toEqual({ drawingf: { order: 1, jpName: '図面' } });
    a.end(); b.end();
  });
});
