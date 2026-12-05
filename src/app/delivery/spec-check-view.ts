// 【追加 0.963】要領に沿っているかの下見 (第 1 段)。中身の判定は common/spec-check。ここは、成果品を開いた後の手の空いたときに管理ファイルと
// DTD を読み、指摘をファイルごとに読み取り結果の記録 (ReadLog の 'spec') に書き、下の状態表示に「要領の下見: 誤り n・注意 n」を出す。
// 押すと、読み取り結果の一覧を下見だけの表示で開く。管理ファイル (INDEX_C.XML・INDEX_D.XML) の無いフォルダでは何もしない。
// 公式の電子納品チェックシステムの代わりではない (一覧の説明にも書く)。
import { ignored } from '../../common/ignore';
import { SPEC_PDF_BYTES, SPEC_PDF_FILES, SPEC_XML_BYTES } from '../../common/limits';
import { indexTypos, isManagementXml, pdfFindings, pdfSpecFindings, photoDates, photoFindings, specCheck, specRoots, workPeriod } from '../../common/spec-check';
import type { PdfFact, PhotoFact, SpecFinding, SpecPdfInfo, SpecXml } from '../../common/spec-check';
import { Exif } from '../formats/image/exif';
import { PdfFacts } from '../formats/pdf/pdf-facts';
import { bomEncoding, xmlDeclEncoding } from '../../common/text-encoding';
import { AppState } from '../base/app-state';
import { ReadLog } from '../base/read-log';
import { SPEC_FOLDER_NAMES } from './class-tree';
import { detectEncodingAndReadText } from './file-kinds';


export const SpecCheck = {
  FIX: '直し方: ',   // 【追加 0.989】読み取り結果の記録で、直し方の行の頭
  gen: 0,
  scanned: [] as (File & { customPath?: string })[],   // 【追加 0.993】成果品の全ファイル (納品の比べ合わせで使う)
  counts: { error: 0, warn: 0, files: 0, running: false, ran: false },
  // scanned: フォルダの読み込みで集めた全ファイル (管理ファイルはツリー (AppState.files) に出ないことがあるので、こちらを見る)
  async start(scanned: (File & { customPath?: string })[]) {
    const g = ++SpecCheck.gen, ds = AppState.datasetGeneration;
    SpecCheck.scanned = scanned;   // 【追加 0.993】
    const alive = () => g === SpecCheck.gen && ds === AppState.datasetGeneration;
    const recs = scanned.map(f => ({ file: f, path: String(f.customPath || f.name) }));
    const files = recs.map(r => r.path);
    const ids = new Map<string, string>();   // 格納パス → ツリーの id (一覧の「開く」)
    for (const fd of AppState.files) if (fd && fd.file && fd.id) ids.set(String(fd.file.customPath || fd.name), fd.id);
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
      // 【変更 0.967】大きすぎて読まない管理ファイルは、下見の一覧に知らせる (0.966 までは黙って飛ばした)
      if (file.size > SPEC_XML_BYTES) { if (isXml) unread.push({ path: p, why: Math.round(file.size / 1048576) + ' MB。' + Math.round(SPEC_XML_BYTES / 1048576) + ' MB までを読みます' }); continue; }
      await new Promise(r => setTimeout(r, 0));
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
    try { res = specCheck({ files, xmls, dtds, knownFolders: SPEC_FOLDER_NAMES, unread }); }
    catch (e) { ignored('下見が失敗しても表示は続ける', e); SpecCheck.counts.running = false; SpecCheck.update(); return; }
    // 【追加 0.1044】写真の中身 (#6) と PDF (#21) の下見。ファイルの先頭を読むので、管理ファイルの下見の後に続けて行う
    try { res.findings.push(...await SpecCheck.contentChecks(recs, xmls, alive)); }
    catch (e) { ignored('中身の下見が失敗しても、管理ファイルの下見は出す', e); }
    if (!alive()) return;
    const per = new Map<string, SpecFinding[]>();
    for (const f of res.findings) { let a = per.get(f.path); if (!a) per.set(f.path, a = []); a.push(f); }
    SpecCheck.write(per, ids);
    // 【追加 0.1061】続けて PDF を確かめる (パスワード・セキュリティ・報告書のしおり)。管理ファイルの指摘は先に出しておき、PDF の分は 1 本ずつ足す
    //   見るのは、管理ファイルのある根の下の PDF だけ (根の外の PDF は成果品ではない)
    const roots = specRoots(files).map(d => d.toUpperCase());   // 根のフォルダ (終わりに / が付いている。成果品の一番上なら '')
    const pdfs = recs.filter(r => /\.pdf$/i.test(r.path) && roots.some(d => r.path.toUpperCase().startsWith(d)));
    if (pdfs.length && window.pdfjsLib) {
      SpecCheck.counts.running = true;
      SpecCheck.update();
      await SpecCheck.checkPdfs(pdfs, per, ids, alive);
      if (!alive()) return;
      SpecCheck.counts.running = false;
    }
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
    const add = (p: string, list: SpecFinding[]) => {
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
      add(top, [{ path: top, level: 'info', msg: 'PDF ' + skipped + ' 本は大きい (' + Math.round(SPEC_PDF_BYTES / 1048576) + ' MB 超) か数が多い (' + SPEC_PDF_FILES + ' 本超) ので、パスワード・セキュリティ・しおりを確かめていません' }]);
    }
  },
  /** 【追加 0.1061】PDF 1 本の、パスワード・セキュリティ・しおり・ページ数。開けない (壊れているなど) ときは null (読み取り結果の方で知らせる) */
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
      if (e && (e as any).code === 4) return { needPassword: true };
      ignored('開けない PDF は、開いたときの読み取り結果で知らせる', e);
      return null;
    } finally {
      if (task) { try { await task.destroy(); } catch (e) { ignored('閉じる失敗は次の PDF に影響しない', e); } }
    }
  },
  // 【追加 0.1044】写真 (PHOTO.XML の撮影年月日と工期・Exif の撮影日時・画素数) と PDF (保護・フォントの埋め込み・報告書のしおり) を見る。
  //   多すぎる成果品では、写真は PHOTO_MAX 枚、PDF は PDF_MAX 個までにする
  PHOTO_MAX: 5000, PDF_MAX: 500,
  async contentChecks(recs: { file: File; path: string }[], xmls: SpecXml[], alive: () => boolean): Promise<SpecFinding[]> {
    const out: SpecFinding[] = [];
    const byPath = new Map(recs.map(r => [r.path.toUpperCase(), r]));
    let n = 0;
    const tick = async () => { if (++n % 20 === 0) await new Promise(r => setTimeout(r, 0)); return alive(); };
    for (const x of xmls) {
      const m = /^(.*?)PHOTO\/PHOTO\.XML$/i.exec(x.path);
      if (!m) continue;
      const root = m[1];
      const idx = xmls.find(y => y.path.toUpperCase() === (root + 'INDEX_C.XML').toUpperCase());
      const period = idx ? workPeriod(idx.text) : null;
      const facts: PhotoFact[] = [];
      for (const d of photoDates(x.text).slice(0, SpecCheck.PHOTO_MAX)) {
        const r = byPath.get((root + 'PHOTO/PIC/' + d.name).toUpperCase());
        if (!r) continue;
        if (!await tick()) return out;
        const f: PhotoFact = { path: r.path, date: d.date };
        try {
          const buf = await r.file.slice(0, 131072).arrayBuffer();
          const ex = Exif.fromJpeg(buf);
          if (ex && ex['撮影日時']) f.exifDate = String(ex['撮影日時']);
          const sz = jpegSize(new DataView(buf));
          if (sz) { f.w = sz.w; f.h = sz.h; }
        } catch (e) { ignored('読めない写真は日付だけ見る', e); }
        facts.push(f);
      }
      out.push(...photoFindings(facts, period ? period.start : '', period ? period.end : ''));
    }
    const pdfs: PdfFact[] = [];
    for (const r of recs.filter(r => /\.PDF$/i.test(r.path)).slice(0, SpecCheck.PDF_MAX)) {
      if (!await tick()) return out;
      const pf = await PdfFacts.inspect(r.file);
      if (pf) pdfs.push({ path: r.path, encrypted: pf.encrypted, fonts: pf.fonts, fontFiles: pf.fontFiles, outlines: pf.outlines, compressed: pf.compressed || !pf.whole });
    }
    out.push(...pdfFindings(pdfs));
    return out;
  },
  update() {
    const b = document.getElementById('sb-spec');
    if (!b) return;
    const c = SpecCheck.counts;
    b.hidden = !c.running && !c.ran;
    if (b.hidden) return;
    const t = c.running ? '要領の下見: 調べています' : (c.error || c.warn ? (c.error ? '⚠ ' : '') + '要領の下見: 誤り ' + c.error + '・注意 ' + c.warn : '要領の下見: 気になる所なし');
    if (b.textContent !== t) b.textContent = t;
    b.classList.toggle('sb-spec-bad', c.error > 0);
    b.title = '要領に沿っているかを、管理ファイル・DTD・ファイル名から軽く確かめた結果です (公式の電子納品チェックシステムの代わりではありません)。押すと一覧を開きます';
  },
  init(open: () => void) {
    const b = document.getElementById('sb-spec');
    if (!b) return;
    b.addEventListener('click', open);
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  },
  reset() {
    SpecCheck.gen++;
    SpecCheck.scanned = [];   // 【追加 0.993】
    SpecCheck.counts = { error: 0, warn: 0, files: 0, running: false, ran: false };
    SpecCheck.update();
  }
};
// 【追加 0.1044】JPEG の幅・高さ (SOF の印から)。先頭の読んだ範囲に無ければ null
function jpegSize(dv: DataView): { w: number; h: number } | null {
  if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
  let off = 2;
  while (off + 9 < dv.byteLength) {
    if (dv.getUint8(off) !== 0xFF) return null;
    const mk = dv.getUint8(off + 1);
    if (mk === 0xFF) { off++; continue; }
    if (mk === 0x01 || (mk >= 0xD0 && mk <= 0xD7)) { off += 2; continue; }
    if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) return { h: dv.getUint16(off + 5), w: dv.getUint16(off + 7) };
    if (mk === 0xDA) return null;
    off += 2 + dv.getUint16(off + 2);
  }
  return null;
}
