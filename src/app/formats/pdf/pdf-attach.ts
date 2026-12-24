// =================================================================================================
// 【追加 0.3341】PDF に添付されたファイル (/EmbeddedFiles) の一覧と取り出し (PdfAttach)。作者の依頼 (他に改良すべき項目の 5)。
//   打合せ簿・報告書の PDF に Excel・CSV・図面などが添付されていることがある。0.2640 までは「埋め込みファイル (/EmbeddedFile) が
//   見つかった」とファイル情報の「動作・スクリプト」に出すだけで、中身は Acrobat などで開かないと取り出せなかった。
//   ・PDFium で開いた後に裏で目次 (名前・大きさ・更新日時) を 1 回読む。添付が無ければ何も出さない。
//   ・ページの右上に「📎 添付ファイル n 件」を出し、押すと一覧 (details)。行の「保存」で、その 1 件の中身を読んで保存させる
//     (中身は押したときだけ読む。PDF_ATTACH_BYTES を超えるものは読まずに知らせる)。
//   ・ページに貼った注釈の添付 (/FileAttachment 注釈) は数えない (ページを全部読むことになるため。0.3341 の見送り)。
//   ・中身の場所が分からない添付 (PDFium が中身を読めない。名前に /UF があるのに中身は /EF の /F にしか無い PDF など) は「中身を読めません」とし、保存を押せなくする。
//   ・保存する名前は、パスの区切り・Windows で使えない文字を「_」にしたもの (添付の名前に「..\」などがあっても、保存先は利用者が決める)。
// 画面に触らない部分 (attachName・attachRows) は試験 (tests/unit/pdf-attach-3341.test.ts) から直に呼ぶ。
// =================================================================================================
import { devLog } from '../../../common/ignore';
import { bytesText } from '../../../common/size-text';
import { downloadBlob } from '../../../common/dispose';
import { failText } from '../../../common/errors';
import { showToast } from '../../base/prelude';

export interface PdfAttachItem { index: number; name: string; size: number; mod: string }   // PDF の添付ファイル 1 つ
/** PdfiumDocument の添付の窓口 (pdf.js の窓口には無い) */
interface AttachDoc {
  getAttachmentsQd(): Promise<{ items: PdfAttachItem[]; total: number }>;   // 添付ファイルの並び
  getAttachmentQd(index: number): Promise<{ name: string; data?: ArrayBuffer; tooBig?: number }>;   // 添付ファイル 1 つの中身
}

/** 保存する名前。パスの区切り・制御文字・Windows で使えない文字を「_」に、前後の空白と末尾の点を外す。空なら「添付ファイル_n」 */
export function attachName(name: string, index: number): string {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  // eslint-disable-next-line no-control-regex
  const t = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim().replace(/[. ]+$/, '');
  return t && !/^\.+$/.test(t) ? t : '添付ファイル_' + (index + 1);
}

/** /ModDate (D:20240102030405+09'00') を「2024-01-02 03:04」に。読めなければ空 */
export function attachDate(mod: string): string {
  const m = /^(?:D:)?(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2}))?/.exec(String(mod || '').trim());
  return m ? m[1] + '-' + m[2] + '-' + m[3] + (m[4] ? ' ' + m[4] + ':' + m[5] : '') : '';
}

/** 一覧の行の文 (名前・大きさ・日時) */
export function attachRows(items: PdfAttachItem[]): { index: number; name: string; note: string; ok: boolean }[] {
  return items.map(it => ({
    index: it.index,
    name: attachName(it.name, it.index),
    note: [it.size >= 0 ? bytesText(it.size) : '中身を読めません', attachDate(it.mod)].filter(Boolean).join('・'),
    ok: it.size >= 0
  }));
}

export const PdfAttach = {
  /** 今出している一覧 (PDF を閉じる・切り替えると消す) */
  box: null as HTMLDetailsElement | null,
  token: 0,
  /** PDF を開いた後に裏で呼ぶ。host は #view-pdf、stale は表示が切り替わったか */
  async show(pdf: unknown, host: HTMLElement, stale: () => boolean) {
    PdfAttach.drop();
    const doc = pdf as Partial<AttachDoc> | null;
    if (!doc || typeof doc.getAttachmentsQd !== 'function') return;
    const token = ++PdfAttach.token;
    let r: { items: PdfAttachItem[]; total: number };
    try { r = await doc.getAttachmentsQd(); }
    catch (e) { devLog('PDF の添付ファイル', e); return; }
    if (stale() || token !== PdfAttach.token || !r.items.length) return;
    const box = document.createElement('details');
    box.className = 'pdf-attach';
    const sum = document.createElement('summary');
    sum.textContent = '📎 添付ファイル ' + r.total.toLocaleString('ja-JP') + ' 件';
    sum.title = 'この PDF に添付されたファイルの一覧を開きます (保存して、ほかのソフトで開けます)';
    box.appendChild(sum);
    const ul = document.createElement('ul');
    for (const row of attachRows(r.items)) {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.className = 'pa-name';
      n.textContent = row.name;
      n.title = row.name;
      const z = document.createElement('span');
      z.className = 'pa-note';
      z.textContent = row.note;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '保存';
      b.title = row.ok ? '「' + row.name + '」を取り出して保存します' : '中身の場所が分からないため取り出せません (名前の欄と中身の欄の名前が食い違った PDF など)';
      b.disabled = !row.ok;
      b.addEventListener('click', () => { void PdfAttach.save(doc as AttachDoc, row.index, row.name, b); });
      li.append(n, z, b);
      ul.appendChild(li);
    }
    box.appendChild(ul);
    if (r.total > r.items.length) {
      const p = document.createElement('p');
      p.textContent = 'ほか ' + (r.total - r.items.length).toLocaleString('ja-JP') + ' 件は読めませんでした (多すぎるか、壊れています)。';
      box.appendChild(p);
    }
    // 一覧の中の操作は、PDF の表示 (ドラッグ・ホイール・キー) に渡さない
    for (const t of ['pointerdown', 'wheel', 'keydown', 'dblclick']) box.addEventListener(t, e => e.stopPropagation());
    host.appendChild(box);
    PdfAttach.box = box;
  },
  async save(doc: AttachDoc, index: number, name: string, btn: HTMLButtonElement) {   // 添付ファイルを保存する
    btn.disabled = true;
    try {
      const r = await doc.getAttachmentQd(index);
      if (r.tooBig != null) { showToast('「' + name + '」は ' + bytesText(r.tooBig) + ' あり、大きすぎるので取り出せません', 'warning'); return; }
      if (!r.data) throw new Error('中身がありません。');
      downloadBlob(new Blob([r.data], { type: 'application/octet-stream' }), name);
    } catch (e) {
      showToast(failText('添付ファイル「' + name + '」', e, '取り出し'), 'error');
    } finally { btn.disabled = false; }
  },
  drop() {   // 添付ファイルの欄を捨てる
    PdfAttach.token++;
    if (PdfAttach.box) { PdfAttach.box.remove(); PdfAttach.box = null; }
  }
};
