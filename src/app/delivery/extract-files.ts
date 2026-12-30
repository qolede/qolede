// 【追加 0.3471】検査用の書類を抜き出す (見送り・未実装の提案のまとめ_2401 の 2、他の電子納品ビューアにある機能_1011 の A7)。
//   ・検査の印の一覧 (delivery/inspect-panel) の「ZIP に抜き出す」と、本文で探す (delivery/fulltext-search) の「当たったファイルを ZIP に」から呼ぶ。
//   ・成果品のフォルダの形のまま、圧縮しない ZIP にして保存する。頭に「抜き出しについて.txt」と一覧の CSV を入れる。
//   ・ファイルの中身は写さず Blob の部品としてつなぐ (写真の多い成果品でもメモリーを使わない)。CRC だけ先に読んで計算する。
//   ・どこへも送らない。読めなかったファイル (消えた・動かした) は入れず、「抜き出しについて.txt」に名前を書く。
import { downloadBlob } from '../../common/dispose';
import { extractEntryName, extractReadme, extractZipName, uniqueEntryNames } from '../../common/delivery/extract-pack';
import { zipCrcOf, zipFits, zipParts } from '../../common/archive/write';
import { crc32 } from '../../common/archive/crc32';
import type { ZipWriteEntry } from '../../common/archive/write';
import { localStamp } from '../../common/date-text';
import { devLog } from '../../common/ignore';
import { showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { isMissingScanFile } from '../base/file-rec';

export interface ExtractItem { path: string; file: File | null | undefined; }   // 取り出すファイル 1 つ
export interface ExtractJob {   // 取り出し 1 回分の内容
  /* 「検査の印 (指摘あり)」など。ZIP の名前と説明に使う */
  what: string;
  zipHead: string;
  items: ExtractItem[];
  /* 一緒に入れる一覧 (名前と中身の文字) */
  extras: { name: string; text: string }[];
  /* 進み具合を出す所 */
  tell: (s: string) => void;
}

export const ExtractFiles = {
  running: false,
  gen: 0,
  /* 止める (成果品の切り替え・窓を閉じたとき) */
  stop() { if (ExtractFiles.running) { ExtractFiles.gen++; ExtractFiles.running = false; } },
  // 選んだファイルを ZIP にまとめて保存する (重ねて出さず、見つからないものは一覧に書く)
  async run(job: ExtractJob): Promise<boolean> {
    if (ExtractFiles.running) { showToast('前の抜き出しがまだ終わっていません', 'warning'); return false; }
    const seen = new Set<string>();
    const items = job.items.filter(t => t.path && !seen.has(t.path) && (seen.add(t.path), true));
    if (!items.length) { showToast('抜き出すファイルがありません', 'warning'); return false; }
    const ok: { path: string; file: File }[] = [], missing: string[] = [];
    for (const t of items) (t.file && !isMissingScanFile(t.file) ? ok.push({ path: t.path, file: t.file }) : missing.push(t.path));
    const total = ok.reduce((s, t) => s + t.file.size, 0);
    if (!zipFits(ok.length + job.extras.length + 1, total)) {
      showToast('多すぎて 1 つの ZIP にできません (4 GB・65,535 件まで)。「指摘ありだけ」や言葉を足して絞ってください', 'warning');
      return false;
    }
    const g = ++ExtractFiles.gen;
    ExtractFiles.running = true;
    const enc = new TextEncoder();
    const pi: { name?: string; folder?: string } = Reflect.get(AppState, 'projectInfo') || {};   // 型の無い成果品の情報 (as any を増やさない)
    const when = Date.now();
    try {
      let read = 0, last = 0;
      const mb = (n: number) => (n / 1048576).toFixed(1);   // バイト数を MB の文字にする (小数 1 桁)
      const entries: ZipWriteEntry[] = [];
      const fixed = ['抜き出しについて.txt', ...job.extras.map(e => e.name)];
      const names = uniqueEntryNames(ok.map(t => extractEntryName(t.path)), fixed);
      for (let k = 0; k < ok.length; k++) {
        const f = ok[k].file;
        let crc: number | null = null;
        try {
          crc = await zipCrcOf(f, n => {
            read += n;
            const now = performance.now();
            if (now - last > 150) { last = now; job.tell('ZIP にしています… ' + (k + 1) + ' / ' + ok.length + ' ファイル (' + mb(read) + ' / ' + mb(total) + ' MB)'); }
          }, () => g !== ExtractFiles.gen);
        } catch (e) { devLog('抜き出しで読めないファイル', e); missing.push(ok[k].path); continue; }
        if (g !== ExtractFiles.gen || crc === null) return false;
        entries.push({ name: names[k], data: f, crc, mtime: f.lastModified });
      }
      const readme = extractReadme({ what: job.what, project: String(pi.name || ''), folder: String(pi.folder || ''), when: localStamp(when, true), app: 'Qolédé ' + APP_VERSION, count: entries.length, missing });
      const head: ZipWriteEntry[] = [];
      for (const x of [{ name: fixed[0], text: readme }, ...job.extras]) {
        const data = enc.encode(x.text);
        head.push({ name: x.name, data, crc: crc32(data), mtime: when });
      }
      const blob = new Blob(zipParts([...head, ...entries]) as BlobPart[], { type: 'application/zip' });
      downloadBlob(blob, extractZipName(job.zipHead, String(pi.folder || '')));
      const msg = entries.length + ' ファイル (' + mb(blob.size) + ' MB) を ZIP にしました' + (missing.length ? '。読めなかった ' + missing.length + ' ファイルは入れていません' : '');
      job.tell(msg);
      showToast(msg, missing.length ? 'warning' : 'info');
      return true;
    } finally {
      if (g === ExtractFiles.gen) ExtractFiles.running = false;
    }
  }
};
