// 【追加 0.963】要領に沿っているかの下見 (第 1 段)。中身の判定は common/spec-check。ここは、成果品を開いた後の手の空いたときに管理ファイルと
// DTD を読み、指摘をファイルごとに読み取り結果の記録 (ReadLog の 'spec') に書き、下の状態表示に「要領の下見: 誤り n・注意 n」を出す。
// 押すと、読み取り結果の一覧を下見だけの表示で開く。管理ファイル (INDEX_C.XML・INDEX_D.XML) の無いフォルダでは何もしない。
// 公式の電子納品チェックシステムの代わりではない (一覧の説明にも書く)。
import { ignored } from '../../common/ignore';
import { SPEC_XML_BYTES } from '../../common/limits';
import { indexTypos, isManagementXml, specCheck, specRoots } from '../../common/spec-check';
import type { SpecFinding, SpecXml } from '../../common/spec-check';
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
    const per = new Map<string, SpecFinding[]>();
    for (const f of res.findings) { let a = per.get(f.path); if (!a) per.set(f.path, a = []); a.push(f); }
    const c = SpecCheck.counts = { error: 0, warn: 0, files: 0, running: false, ran: true };
    for (const [p, list] of per) {
      const name = p.endsWith('/') ? p.slice(0, -1).split('/').pop() + '/' : p.split('/').pop() || p;
      const err = list.some(f => f.level === 'error');
      if (list.some(f => f.level !== 'info')) c.files++;
      c.error += list.filter(f => f.level === 'error').length;
      c.warn += list.filter(f => f.level === 'warn').length;
      // 【変更 0.989】直し方のある指摘は、次の行に「直し方: 」を付けて置く (一覧では字下げして出し、CSV では同じ行の別の列にする)
      const texts: string[] = [];
      for (const f of list) { texts.push((f.level === 'error' ? '誤り: ' : f.level === 'warn' ? '注意: ' : '') + f.msg); if (f.fix) texts.push(SpecCheck.FIX + f.fix); }
      ReadLog.put(p, name, ids.get(p) || null, 'spec', texts, err);
    }
    SpecCheck.update();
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
