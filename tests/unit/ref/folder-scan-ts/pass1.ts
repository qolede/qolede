// 【追加 0.11071】0.11344 までの TypeScript の控え (src/app/delivery/folder-scan.ts の buildDirectoryAndMetadata の 1 回目のなめと、その小道具。
// file-kinds.ts の scopedFolderKey・namesDeliveredFile)。rust/kernels の scan_meta.rs と突き合わせる (tests/unit/wasm-kernels-scan.test.ts)。
// 書き換えたのは import と、ループの本体を metaPass1 に包んだ所だけ
import { xmlErrorText, xmlParserError } from '../../../../src/common/text/xml-error';
type ScanFile = { name: string; customPath?: string; parsedDoc?: Document; xmlRoot?: string };
// 【追加 0.693】XML 宣言の中の encoding だけを消す (X38)。DOMParser には文字にした後で渡すので、宣言の encoding は要らない
export function stripXmlDeclEncoding(text: string) {
  return text.replace(/^(\s*<\?xml\b[^?]*?)\s*\bencoding\s*=\s*['"][^'"]+['"]/i, '$1');
}

// 【追加 0.904】管理ファイルでない XML の DOM を早く放すための見分け (0.877 のレビューの P10)。後の走査 (ファイル情報の構築) が XML の DOM を使うのは次のとき:
//   (1) INDEX_ で始まる (全体情報)・成果品のいちばん上の段にある (INDEX が無いときの全体情報の元 = pickIndexXml)
//   (2) そのフォルダーで最初に読む XML と、フォルダーと同じ名前の XML (フォルダ情報)
//   (3) 葉の値が、成果品の中のファイルの名前に当たる (属性・表題・分類を付ける) か、ファイル名の項目である (実体の無いファイルを数える)
// ここは (1)(2)。seenFolders は、もう XML を読めたフォルダーの控え (呼ぶ側が持ち、ここで足す。読めなかった XML では呼ばない)
export function xmlKeptByPlace(f: ScanFile, seenFolders: Set<string>): boolean {
  const kept = xmlPlaceKept(f, seenFolders);
  if (!/^INDEX_/i.test(f.name)) seenFolders.add(xmlFolderOf(f));
  return kept;
}
function xmlFolderOf(f: ScanFile): string {
  return (f.customPath || f.name).split('/').filter(p => p !== '').slice(0, -1).join('/');
}
/** 【追加 0.5491】xmlKeptByPlace と同じ答え。ただし seenFolders に足さない (DOM にする前に見るため) */
export function xmlPlaceKept(f: ScanFile, seenFolders: Set<string>): boolean {
  if (/^INDEX_/i.test(f.name)) return true;
  const parts = (f.customPath || f.name).split('/').filter(p => p !== '');
  const folderName = parts.length > 1 ? parts[parts.length - 2] : 'root';
  return !seenFolders.has(parts.slice(0, -1).join('/')) || parts.length === 2 || f.name.toUpperCase() === folderName.toUpperCase() + '.XML';
}
/**
 * 【追加 0.5491】DOM にしなくても、後で使わない (xmlKeptByPlace でも xmlLeafNamesFile でも残らず、フォルダ名の項目も無い) と文字だけで
 * 言える XML なら、根の要素の名前 (localName) を返す。言えなければ null (今までどおり DOM にする)。速さ 8 回目。
 * 0.5481 までは、管理ファイルでないデータの XML (施工履歴・測量のデータなど、16 MB まで) も 1 つずつ DOM にして葉を全部見てから捨て、
 * 1.5 MB の XML 40 個のフォルダを開くときの止まりが合計 12.8〜14.5 秒あった (→ 1.8〜2.3 秒)。
 * 確かめ方: 葉の値の最後の「/」「\」より後ろは、文字では閉じタグ「</」の直前から「/」「\」「>」まで。そこがファイルの名前に当たるかを見る。
 *   「>」が値の中にあると短く切れるが、名前に「<」「>」を含むファイルが無ければ、当たらない答えは同じ (当たれば DOM にするだけ)。
 *   見分けられない形 (注釈・CDATA・DOCTYPE・処理命令・実体参照の & を含む値) と、項目の名前に「フォルダ名」「ディレクトリ名」「ファイル名」
 *   「DIR_NAME」がある XML は DOM にする。壊れた XML の知らせは、DOM にした XML だけに出る (使わないデータの XML は開くときに知らせる)
 */
export function xmlSkimUnused(text: string, fileNameMap: Map<string, unknown[]>): string | null {
  if (text.includes('<!') || text.includes('フォルダ名') || text.includes('ディレクトリ名') || text.includes('ファイル名') || /dir_name/i.test(text)) return null;
  let s = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const skipWs = () => { while (s < text.length && /\s/.test(text[s])) s++; };
  skipWs();
  if (text.startsWith('<?', s)) { const e = text.indexOf('?>', s + 2); if (e < 0) return null; s = e + 2; skipWs(); }
  if (text.includes('<?', s) || text.charCodeAt(s) !== 60) return null;
  const m = /^<([^\s/>]+)/.exec(text.slice(s, s + 512));
  if (!m) return null;
  for (let p = text.indexOf('</', s); p >= 0; p = text.indexOf('</', p + 2)) {
    let q = p;
    while (q > s) { const c = text.charCodeAt(q - 1); if (c === 62 || c === 60 || c === 47 || c === 92) break; q--; }
    if (q === p) continue;
    const raw = text.slice(q, p);
    if (raw.includes('&')) return null;
    const c = text.charCodeAt(q - 1);
    const v = (c === 47 || c === 92 ? raw.trimEnd() : raw.trim()).replaceAll('\u00a0', ' ');
    if (v && fileNameMap.get(v.toLowerCase())?.length) return null;
  }
  const colon = m[1].indexOf(':');
  return colon >= 0 ? m[1].slice(colon + 1) : m[1];
}
/** 【追加 0.5491】xmlSkimUnused を使ってよいか (ファイルの名前に「<」「>」が無い。ふつうの成果品はいつも当たる) */
export function fileNamesSkimSafe(fileNameMap: Map<string, unknown[]>): boolean {
  for (const k of fileNameMap.keys()) if (k.includes('<') || k.includes('>')) return false;
  return true;
}
// 【追加 0.904】(3) 葉の値 (「.」を含むもの) が、後の走査で使われるか。後の走査と同じ読み方 (最後の / ・\ より後ろを、小文字にして名前で引く)
export function xmlLeafNamesFile(tag: string, value: string, fileNameMap: Map<string, unknown[]>): boolean {
  const same = fileNameMap.get((value.split(/[/\\]/).pop() || '').toLowerCase());
  return !!same?.length || namesDeliveredFile(tag, value);
}

const LANDXML_HEAD = /<(?:[\w.-]+:)?LandXML[\s>/]/;   // 【追加 0.4001】先頭 4 KB にこの形があれば LandXML (headIsLandXml と同じ)
/** 【追加 0.4001】根の要素が LandXML か (前の XML 宣言・注釈・処理命令・DOCTYPE・空白は飛ばす。先頭 4 KB の中で決まらなければ違うとする) */
export function rootIsLandXml(text: string): boolean {
  const head = text.slice(0, 4096).replace(/^\uFEFF/, '').replace(/^(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?\s*>)*/i, '');
  return /^<(?:[\w.-]+:)?LandXML[\s>/]/.test(head);
}

// 【追加 0.1042】管理ファイルに書かれたフォルダ名を、開いたフォルダからの道筋 (小文字、/ 区切り) にする (#14)。
//   xmlPath は管理ファイルの customPath (先頭は開いたフォルダの名前)。name は書かれた値を小文字にしたもの
export function scopedFolderKey(xmlPath: string, name: string): string {
  const dir = xmlPath.split('/').filter(p => p !== '').slice(1, -1).map(p => p.toLowerCase());
  const n = name.replace(/^\.?\/+/, '').replace(/\/+$/, '');
  if (!dir.length) return n;
  const own = dir[dir.length - 1];
  if (n === own || n.startsWith(own + '/')) return dir.slice(0, -1).concat(n).join('/');
  return dir.concat(n).join('/');
}

// 【追加 0.557】管理ファイルの葉が、成果品の中のファイルを指すものか (図面ファイル名・写真ファイル名・打合せ簿オリジナルファイル名など)。
// 日本語名は除く。参考図は参考図の知らせ (refMissing) が数えるので除く
export function namesDeliveredFile(tag: string, value: string) {
  return /ファイル名$/.test(tag) && !/日本語名|参考/.test(tag) && /\.[A-Za-z0-9]{1,5}$/.test(value);
}

/** 1 回目のなめ (XML の大きさの上限・文字の読みは呼ぶ側)。結果: XML ごとの [xmlRoot, DOM を残すか, 読めなかった理由]、フォルダ名の表 */
export function metaPass1(names: string[], xmls: { path: string; name: string; text: string }[], skimChars: number) {
  const fileNameMap = new Map<string, unknown[]>();
  for (const n of names) { const k = n.toLowerCase(); let a = fileNameMap.get(k); if (!a) fileNameMap.set(k, a = []); a.push(n); }
  const skimSafe = fileNamesSkimSafe(fileNameMap);
  const xmlSeenFolders = new Set<string>();
  const folderOrderMap: Record<string, { order: number; jpName: string }> = {};
  let folderOrderCounter = 1;
  const out: [string | undefined, boolean, string][] = [];
  for (const x of xmls) {
    const xmlFile: ScanFile = { name: x.name, customPath: x.path };
    const text = x.text;
    try {
      if (rootIsLandXml(text)) { xmlFile.xmlRoot = 'LandXML'; out.push([xmlFile.xmlRoot, false, '']); continue; }
      if (skimSafe && text.length >= skimChars && !xmlPlaceKept(xmlFile, xmlSeenFolders)) {
        const root = xmlSkimUnused(text, fileNameMap);
        if (root !== null) { xmlFile.xmlRoot = root; out.push([root, false, '']); continue; }
      }
        // 【修正 0.185】消すのは既定の名前空間 (xmlns="…") だけにする。xmlns:xsi="…" まで消すと、
        // xsi:noNamespaceSchemaLocation のような接頭辞付きの属性が宙に浮いて構文エラーになり、
        // その XML の項目がすべて読めなくなっていた。
        // 【変更 0.693】encoding を消すのは先頭の XML 宣言の中だけにする。0.653 までは本文の「encoding="…"」の形まで消し、工事名称などが変わっていた (X38)
        let cleanText = stripXmlDeclEncoding(text).replace(/\bxmlns="[^"]*"/gi, '');
        const doc = new DOMParser().parseFromString(cleanText, "text/xml");
        // DOMParser固有の構文エラー検知
        const parserError = xmlParserError(doc);
        if (parserError) {
          throw new Error('XML構文エラー: ' + xmlErrorText(parserError));   // 【変更 0.1931】英語の前置きを外す
        }
        xmlFile.parsedDoc = doc;
        xmlFile.xmlRoot = doc.documentElement ? doc.documentElement.localName || doc.documentElement.nodeName : '';   // 【追加 0.938】ツリーに出すかの判定に使う (923-01)
        // 【追加 0.904】この XML を後の走査 (ファイル情報の構築) で使うか (0.877 のレビューの P10)。使わないと分かった DOM は、下ですぐ放す
        let usedLater = xmlKeptByPlace(xmlFile, xmlSeenFolders);
        const allElements = Array.from(doc.querySelectorAll('*'));
        for (let el of allElements) {
          if (el.firstElementChild) continue;   // 【変更 0.2141】子の有無は firstElementChild で (children を作らない。写真 3 万枚で 0.4 秒)
          let tagName = el.nodeName;
          let upperTagName = tagName.toUpperCase();
          let textVal = el.textContent.trim().replaceAll(' ', ' ');
          if (!usedLater && textVal.includes('.') && xmlLeafNamesFile(tagName, textVal, fileNameMap)) usedLater = true;   // 【追加 0.904】
          if (!textVal || textVal.includes('.')) continue;
          if (upperTagName.includes('フォルダ名') || upperTagName.includes('ディレクトリ名') || upperTagName === 'DIR_NAME') {
            let dirPathLower = textVal.toLowerCase().replaceAll('\\', '/');
            // 【修正 0.1042】フォルダ名は、それを書いた管理ファイルのフォルダからの道筋として控える (OTHRS.XML の ORG001 は othrs/org001)。
            //   0.1041 までは書いてある名前のまま (org001) 控え、ツリーでは道筋で見つからないとフォルダの名前だけで引いたので、
            //   REGISTER/ORG001 にも OTHRS/ORG001 の日本語名「出来形管理資料」が付いた (使う人の目で通しで使った確認_1011 の #14)。
            //   自分のフォルダの名前 (OTHRS.XML の その他フォルダ名 OTHRS) と、自分のフォルダから書いた道筋 (PHOTO/PIC) は、そのフォルダの親から数える
            dirPathLower = scopedFolderKey(xmlFile.customPath || xmlFile.name, dirPathLower);
            let jpName = "";
            let parent = el.parentNode;
            // 【v0.96 バグ修正】以前は「日本語名を含む最初の兄弟」を無条件に採用していた。
            // OTHRS.XML のように 1 レコードに 1 組しか無い場合は正しく動くが、
            // INDEX_C.XML のようにフォルダ名と日本語名の組が同じ親の下へ平らに
            // 並ぶ構成では、全フォルダが最初の 1 件(例:「発注図」)の名前になってしまい、
            // 「発注図 <PHOTO>」「発注図 <OTHRS>」のような表示になっていた。
            // タグ名の接頭辞(写真フォルダ名 → 写真)が一致する兄弟を優先して拾う。
            const stripFolderSuffix = (t: string) => t
              .replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '')
              .replace(/ディレクトリ名$/, '').replace(/フォルダ$/, '');
            const tagPrefix = stripFolderSuffix(tagName);
            if (parent) {
              const jpSibs = [];
              for (let sibling of parent.children) {
                let sibUpper = sibling.nodeName.toUpperCase();
                if (sibling !== el && (sibUpper.includes('日本語名') || sibUpper.includes('JPN'))) {
                  jpSibs.push(sibling);
                }
              }
              let picked = null;
              if (tagPrefix) {
                picked = jpSibs.find(sb => sb.nodeName.startsWith(tagPrefix));
              }
              // 接頭辞一致が無く、日本語名が 1 つしか無いなら従来どおりそれを使う
              if (!picked && jpSibs.length === 1) picked = jpSibs[0];
              if (picked) jpName = picked.textContent.trim().replaceAll(' ', ' ');
            }
            if (!jpName) {
              jpName = tagName.replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '').replace(/ディレクトリ名$/, '');
              if (jpName.toUpperCase() === 'DIR_NAME') jpName = "";
            }
            if (!folderOrderMap[dirPathLower]) {
              folderOrderMap[dirPathLower] = {
                order: folderOrderCounter++,
                jpName: jpName
              };
            }
          }
        }
      if (!usedLater) delete xmlFile.parsedDoc;
      out.push([xmlFile.xmlRoot, !!xmlFile.parsedDoc, '']);
    } catch (e) {
      out.push([undefined, false, String((e as Error).message)]);
    }
  }
  return { out, folders: folderOrderMap };
}
