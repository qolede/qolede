// 【追加 0.963】簡易整合確認 (第 1 段)。中身の判定は common/spec-check。ここは、成果品を開いた後の手の空いたときに管理ファイルと
// DTD を読み、指摘をファイルごとに読み取り結果の記録 (ReadLog の 'spec') に書き、下の状態表示に「簡易整合確認: 誤り n・注意 n」を出す。
// 【追加 0.1044〜0.13451】続けて写真・PDF・地質データの確かめもする。押すと、読み取り結果の一覧を簡易整合確認だけの表示で開く。管理ファイル (INDEX_C.XML・INDEX_D.XML) の無いフォルダでは何もしない。
// 公式の電子納品チェックシステムの代わりではない (一覧の説明にも書く)。
import { errProp } from '../../common/errors';   // 【追加 0.3751】
import { ignored } from '../../common/ignore';
import { SPEC_PDF_BYTES, SPEC_PDF_FILES, SPEC_PHOTO_FILES, SPEC_PHOTO_HEAD, SPEC_XML_BYTES } from '../../common/limits';
import { jpegFacts, photoPlan, photoSpecFindings } from '../../common/delivery/photo-check';
import type { SpecPhoto } from '../../common/delivery/photo-check';
import { indexTypos, isManagementXml, pdfFindings, pdfSpecFindings, specCheckSteps, specRoots } from '../../common/delivery/spec-check';
import type { PdfFact, SpecFinding, SpecPdfInfo, SpecXml } from '../../common/delivery/spec-check';
import { PdfFacts } from '../formats/pdf/pdf-facts';
import { bomEncoding, xmlDeclEncoding } from '../../common/text/encoding';
import { AppState } from '../base/app-state';
import { ReadLog } from '../base/read-log';
import { SPEC_FOLDER_NAMES } from './class-tree';
import { geoCheck } from './geo-check';
import { withoutFoundBeds } from '../../common/delivery/geo-data-check';
import { detectEncodingAndReadText } from './file-kinds';
import { PhotoAuth } from './photo-auth';
import { mbText } from '../../common/size-text';   // 【追加 0.1991】
import { keepOwnKeys } from '../../common/text/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

// パスのフォルダの部分 (最後の / まで)
const dirOfPath = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const SPEC_SLICE_MS = 40;   // 【追加 0.2141】簡易整合確認を続けて回す長さ (これを超えたら次のタスクへ)


export const SpecCheck = {
  FIX: '直し方: ',   // 【追加 0.989】読み取り結果の記録で、直し方の行の頭
  gen: 0,
  scanned: [] as (File & { customPath?: string })[],   // 【追加 0.993】成果品の全ファイル (納品の比べ合わせで使う)
  counts: { error: 0, warn: 0, files: 0, running: false, ran: false },
  // scanned: フォルダの読み込みで集めた全ファイル (管理ファイルはツリー (AppState.files) に出ないことがあるので、こちらを見る)
  async start(scanned: (File & { customPath?: string })[]) {
    const g = ++SpecCheck.gen, ds = AppState.datasetGeneration;
    SpecCheck.scanned = scanned;   // 【追加 0.993】
    // この確認が古くなっていないか (後から確認を始め直した、または別の納品物を開いた)
    const alive = () => g === SpecCheck.gen && ds === AppState.datasetGeneration;
    const recs = scanned.map(f => ({ file: f, path: String(f.customPath || f.name) }));
    const files = recs.map(r => r.path);
    const ids = new Map<string, string>();   // 格納パス → ツリーの id (一覧の「開く」)
    for (const fd of AppState.files) if (fd?.file && fd.id) ids.set(String(fd.file.customPath || fd.name), fd.id);
    if (!specRoots(files).length && !indexTypos(files).length) {   // 【変更 0.989】管理ファイルの名前の打ち間違いだけでも出す
      SpecCheck.counts = { error: 0, warn: 0, files: 0, running: false, ran: false }; SpecCheck.update(); return; }
    SpecCheck.counts = { error: 0, warn: 0, files: 0, running: true, ran: false };
    SpecCheck.update();
    const xmls: SpecXml[] = [];
    const dtds = new Map<string, string>();
    const unread: { path: string; why: string }[] = [];
    for (const r of recs) {
      const p = r.path, file = r.file;
      const isXml = isManagementXml(p), isDtd = /\.DTD$/i.test(p);
      if (!isXml && !isDtd) continue;
      // 【変更 0.967】大きすぎて読まない管理ファイルは、簡易整合確認の一覧に知らせる (0.966 までは黙って飛ばした)
      if (file.size > SPEC_XML_BYTES) { if (isXml) unread.push({ path: p, why: mbText(file.size) + '。' + mbText(SPEC_XML_BYTES) + ' までを読みます' }); continue; }
      await yieldToMain();
      if (!alive()) return;
      try {
        const text = await detectEncodingAndReadText(file);
        if (isDtd) dtds.set(p.toUpperCase(), text);
        else {
          const h8 = new Uint8Array(await file.slice(0, 512).arrayBuffer());
          const head = new TextDecoder('utf-8').decode(h8);
          xmls.push({ path: p, text, encoding: xmlDeclEncoding(head), bom: bomEncoding(h8) });   // 【変更 0.967】BOM も渡す
        }
      } catch (e) { ignored('読めない管理ファイルは読み取り結果の方で知らせる', e); }
    }
    if (!alive()) return;
    let res;
    // 【変更 0.2141】区切って進め、SPEC_SLICE_MS ごとに手を離す (44 回目のレビュー、速さ)。0.2140 までは 1 つのタスクで全部を見て、
    //   写真 3 万枚の成果品では開いた直後に画面が 3〜4 秒止まった。
    try {
      const it = specCheckSteps({ files, xmls, dtds, knownFolders: SPEC_FOLDER_NAMES, unread });
      for (let t0 = performance.now(); ; t0 = performance.now()) {
        let r = it.next();
        while (!r.done && performance.now() - t0 < SPEC_SLICE_MS) r = it.next();
        if (r.done) { res = r.value; break; }
        await yieldToMain();
        if (!alive()) return;
      }
    }
    catch (e) { ignored('簡易整合確認が失敗しても表示は続ける', e); SpecCheck.counts.running = false; SpecCheck.update(); return; }
    // 【変更 0.2141】写真の確かめの段取り (PHOTO.XML から写真の並び) は、解析した管理ファイルを持っているうちに作り、控えを放す
    //   (中身の確かめ・写真・PDF の確かめの間は持たない)。段取りが失敗しても、管理ファイルの指摘は出す
    await yieldToMain();
    if (!alive()) return;
    let plan: SpecPhoto[] = [];
    try { plan = photoPlan(files, xmls); } catch (e) { ignored('写真の確かめの段取りが失敗しても、管理ファイルの指摘は出す', e); }
    // 【追加 0.1044】PDF (#21) の簡易整合確認。ファイルを読むので、管理ファイルの簡易整合確認の後に続けて行う (写真の #6 は 0.1062 から checkPhotos)
    try { res.findings.push(...await SpecCheck.contentChecks(recs, alive)); }
    catch (e) { ignored('中身の簡易整合確認が失敗しても、管理ファイルの簡易整合確認は出す', e); }
    res.findings = withoutFoundBeds(res.findings, files);   // 【追加 0.13451】土質試験の管理ファイルの交換用データは DATA にある
    try { res.findings.push(...await geoCheck(recs, xmls, alive)); }   // 【追加 0.13451】地質データの項目の確かめ
    catch (e) { ignored('地質データの確かめが失敗しても、ほかの指摘は出す', e); }
    if (!alive()) return;
    const per = new Map<string, SpecFinding[]>();
    for (const f of res.findings) { let a = per.get(f.path); if (!a) per.set(f.path, a = []); a.push(f); }
    SpecCheck.write(per, ids);
    // 【追加 0.1061】続けて PDF を確かめる (パスワード・セキュリティ・報告書のしおり)。管理ファイルの指摘は先に出しておき、PDF の分は 1 本ずつ足す
    //   見るのは、管理ファイルのある根の下の PDF だけ (根の外の PDF は成果品ではない)
    const roots = specRoots(files).map(d => d.toUpperCase());   // 根のフォルダ (終わりに / が付いている。成果品の一番上なら '')
    const pdfs = recs.filter(r => /\.pdf$/i.test(r.path) && roots.some(d => r.path.toUpperCase().startsWith(d)));
    // 【追加 0.1062】写真の確かめ (撮影年月日と Exif・工期・画素数・中身の同じ写真・写真区分)。PDF より先に (軽いので)
    if (plan.length) {
      SpecCheck.counts.running = true;
      SpecCheck.update();
      const byPath = new Map(recs.map(r => [r.path, r.file] as [string, File]));
      await SpecCheck.checkPhotos(plan, byPath, per, ids, alive);
      if (!alive()) return;
      SpecCheck.counts.running = false;
    }
    if (pdfs.length && window.pdfjsLib) {
      SpecCheck.counts.running = true;
      SpecCheck.update();
      await SpecCheck.checkPdfs(pdfs, per, ids, alive);
      if (!alive()) return;
      SpecCheck.counts.running = false;
    }
    SpecCheck.counts.running = false;   // 【修正 0.13451】写真も PDF も無い成果品では「調べています」のまま残った
    SpecCheck.update();
  },
  // 【変更 0.1061】start から分けた: 指摘をファイルごとに読み取り結果の記録へ書き、数を数え直す (PDF の分を足すたびに呼ぶ)
  write(per: Map<string, SpecFinding[]>, ids: Map<string, string>, only?: string) {
    const c = SpecCheck.counts;
    c.error = c.warn = c.files = 0;
    c.ran = true;
    for (const [p, list] of per) {
      if (list.some(f => f.level !== 'info')) c.files++;
      c.error += list.filter(f => f.level === 'error').length;
      c.warn += list.filter(f => f.level === 'warn').length;
      if (only !== undefined && p !== only) continue;
      const name = p.endsWith('/') ? p.slice(0, -1).split('/').pop() + '/' : p.split('/').pop() || p;
      const err = list.some(f => f.level === 'error');
      // 【変更 0.989】直し方のある指摘は、次の行に「直し方: 」を付けて置く (一覧では字下げして出し、CSV では同じ行の別の列にする)
      const texts: string[] = [];
      for (const f of list) { texts.push((f.level === 'error' ? '誤り: ' : f.level === 'warn' ? '注意: ' : '') + f.msg); if (f.fix) texts.push(SpecCheck.FIX + f.fix); }
      ReadLog.put(p, name, ids.get(p) || null, 'spec', texts, err);
    }
  },
  // 【追加 0.1061】PDF を 1 本ずつ PDFium で開き、パスワード・セキュリティ・しおりの数を読んで指摘にする (common/spec-check の pdfSpecFindings)。
  //   大きすぎる PDF (SPEC_PDF_BYTES) と、数の上限 (SPEC_PDF_FILES) を超えた分は開かず、まとめて 1 件の「知らせ」にする。
  //   別の成果品を開いたら (alive が偽) やめる。描画の Worker は表示と共用なので、1 本ずつ開いて閉じる
  async checkPdfs(pdfs: { file: File; path: string }[], per: Map<string, SpecFinding[]>, ids: Map<string, string>, alive: () => boolean) {
    const add = (p: string, list: SpecFinding[]) => {   // 見つかった指摘を、ファイルのパスごとにまとめる
      if (!list.length) return;
      let a = per.get(p);
      if (!a) per.set(p, a = []);
      a.push(...list);
      SpecCheck.write(per, ids, p);
      SpecCheck.update();
    };
    let skipped = 0, n = 0;
    for (const r of pdfs) {
      if (!alive()) return;
      if (r.file.size > SPEC_PDF_BYTES || ++n > SPEC_PDF_FILES) { skipped++; continue; }
      const info = await SpecCheck.readPdf(r.file);
      if (!alive()) return;
      if (info) add(r.path, pdfSpecFindings(r.path, info));
    }
    if (skipped) {
      const top = (pdfs[0].path.split('/')[0] || '') + '/';
      add(top, [{ path: top, level: 'info', msg: 'PDF ' + skipped + ' 本は大きい (' + mbText(SPEC_PDF_BYTES) + ' 超) か数が多い (' + SPEC_PDF_FILES + ' 本超) ので、パスワード・セキュリティ・しおりを確かめていません' }]);
    }
  },
  // 【追加 0.1062】PHOTO.XML に書かれた写真の頭を読み (Exif の撮影日時・画素数)、大きさの同じ写真どうしは SHA-256 を比べて、
  //   common/delivery/photo-check の photoSpecFindings で指摘にする。数の上限 (SPEC_PHOTO_FILES) を超えた分は読まず、1 件の「知らせ」にする
  async checkPhotos(plan: SpecPhoto[], byPath: Map<string, File>, per: Map<string, SpecFinding[]>, ids: Map<string, string>, alive: () => boolean) {
    let n = 0, skipped = 0;
    const done = new Map<string, SpecPhoto>();
    for (const p of plan) {
      const file = p.path ? byPath.get(p.path) : undefined;
      if (!file || !/\.(jpe?g|jpe)$/i.test(p.path as string)) continue;
      const prev = done.get(p.path as string);
      if (prev) { Object.assign(p, { exifDate: prev.exifDate, w: prev.w, h: prev.h, size: prev.size, board: prev.board }); continue; }
      if (++n > SPEC_PHOTO_FILES) { skipped++; continue; }
      if (n % 25 === 0) { await yieldToMain(); if (!alive()) return; }
      try {
        let f = jpegFacts(new Uint8Array(await file.slice(0, SPEC_PHOTO_HEAD).arrayBuffer()));
        if (f?.more && file.size > SPEC_PHOTO_HEAD) f = jpegFacts(new Uint8Array(await file.slice(0, 1048576).arrayBuffer()));
        p.size = file.size;
        if (f) { p.exifDate = f.exifDate; p.w = f.w; p.h = f.h; p.board = f.board; }   // 【変更 0.1070】小黒板の記入内容も
        done.set(p.path as string, p);
      } catch (e) { ignored('読めない写真は、開いたときの読み取り結果で知らせる', e); }
    }
    if (!alive()) return;
    // 大きさの同じ写真だけ、中身全体の SHA-256 を比べる
    const bySize = new Map<number, SpecPhoto[]>();
    for (const p of done.values()) if (p.size) { let a = bySize.get(p.size); if (!a) bySize.set(p.size, a = []); a.push(p); }
    const hashes = new Map<string, string>();
    for (const list of bySize.values()) {
      if (list.length < 2) continue;
      for (const p of list) {
        await yieldToMain();
        if (!alive()) return;
        try { hashes.set(p.path as string, await PhotoAuth.sha256(new Uint8Array(await (byPath.get(p.path as string) as File).arrayBuffer()))); }
        catch (e) { ignored('読めない写真は比べない', e); }
      }
    }
    for (const p of plan) if (p.path && hashes.has(p.path)) p.hash = hashes.get(p.path);
    const list = photoSpecFindings(plan);
    if (skipped) {
      const top = dirOfPath(plan[0].xml);
      list.push({ path: top, level: 'info', msg: '写真 ' + skipped + ' 枚は数が多い (' + SPEC_PHOTO_FILES + ' 枚超) ので、撮影日時・画素数・中身の重なりを確かめていません' });
    }
    for (const f of list) { let a = per.get(f.path); if (!a) per.set(f.path, a = []); a.push(f); }
    SpecCheck.write(per, ids);
    SpecCheck.update();
  },
  /* 【追加 0.1061】PDF 1 本の、パスワード・セキュリティ・しおり・ページ数。開けない (壊れているなど) ときは null (読み取り結果の方で知らせる) */
  async readPdf(file: File): Promise<SpecPdfInfo | null> {
    let task: any = null;
    try {
      const data = await file.arrayBuffer();
      task = window.pdfjsLib.getDocument({ data });
      const doc = await task.promise;
      const info: SpecPdfInfo = { pages: doc.numPages };
      if (typeof doc.getSecurityQd === 'function') Object.assign(info, await doc.getSecurityQd());
      if (typeof doc.getOutlineQd === 'function') info.outline = (await doc.getOutlineQd()).items.length;
      return info;
    } catch (e) {
      if (errProp(e, 'code') === 4) return { needPassword: true };   // 【変更 0.1564】as any を外した
      ignored('開けない PDF は、開いたときの読み取り結果で知らせる', e);
      return null;
    } finally {
      if (task) { try { await task.destroy(); } catch (e) { ignored('閉じる失敗は次の PDF に影響しない', e); } }
    }
  },
  // 【追加 0.1044】PDF のフォントの埋め込みを見る (PdfFacts)。多すぎる成果品では PDF_MAX 個までにする。
  // 【変更 0.1062】0.1044 の写真の簡易整合確認 (撮影年月日と工期・Exif・画素数) は、この版の写真の確かめ (checkPhotos、common/photo-check) にまとめた。
  //   保護・しおりは 0.1061 から PDFium で確かめる (checkPdfs)
  PDF_MAX: 500,
  async contentChecks(recs: { file: File; path: string }[], alive: () => boolean): Promise<SpecFinding[]> {
    const out: SpecFinding[] = [];
    let n = 0;
    const tick = async () => { if (++n % 20 === 0) await yieldToMain(); return alive(); };   // 20 件ごとに画面へ処理を譲り、まだ続けてよいかを返す
    const pdfs: PdfFact[] = [];
    for (const r of recs.filter(r => /\.PDF$/i.test(r.path)).slice(0, SpecCheck.PDF_MAX)) {
      if (!await tick()) return out;
      const pf = await PdfFacts.inspect(r.file);
      if (pf) pdfs.push({ path: r.path, encrypted: pf.encrypted, fonts: pf.fonts, fontFiles: pf.fontFiles, fontsMissing: pf.fontsMissing, outlines: pf.outlines, compressed: pf.compressed || !pf.whole });
    }
    out.push(...pdfFindings(pdfs));
    return out;
  },
  update() {   // 簡易整合確認のボタンを書き直す
    const b = document.getElementById('sb-spec');
    if (!b) return;
    const c = SpecCheck.counts;
    b.hidden = !c.running && !c.ran;
    if (b.hidden) return;
    // 【変更 0.1812】呼び名を「要領の下見」から「簡易整合確認」に
    const t = c.running ? '簡易整合確認: 調べています' : (c.error || c.warn ? (c.error ? '⚠ ' : '') + '簡易整合確認: 誤り ' + c.error + '・注意 ' + c.warn : '簡易整合確認: 気になる所なし');
    if (b.textContent !== t) b.textContent = t;
    b.classList.toggle('sb-spec-bad', c.error > 0);
    b.title = '電子納品要領に沿っているかを、管理ファイル・DTD・ファイル名から軽く確かめた結果です (公式の電子納品チェックシステムの代わりではありません)。押すと一覧を開きます';
  },
  init(open: () => void) {   // 簡易整合確認のボタンを用意する
    const b = document.getElementById('sb-spec');
    if (!b) return;
    b.addEventListener('click', open);
    keepOwnKeys(b);
  },
  reset() {   // 別の成果品を開くとき、結果を消す
    SpecCheck.gen++;
    SpecCheck.scanned = [];   // 【追加 0.993】
    SpecCheck.counts = { error: 0, warn: 0, files: 0, running: false, ran: false };
    SpecCheck.update();
  }
};
