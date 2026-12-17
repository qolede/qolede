// =================================================================================================
// 【追加 0.3504】MS Project の計画を開く。
// ・.mpp: Project 2010 以降の形式 (MPP14、OLE の中の「   114」) は mppwriter (MIT) で読む。Project 98〜2007 の形式は読めないので
//   版の名前を添えて断る (Project で開くか、XML・2010 以降の形式で保存し直してもらう)。
// ・.xml: Project の XML (MSPDI) は model.ts で読む。
// 文書と同じ kind 'word' (ページを縦に並べる) にして、ガントチャートを描く (render.ts)。
// =================================================================================================
import { MppReadError, readProject } from 'mppwriter';
import { OfficeError, parseXml } from '../prelude';
import type { DocProps } from '../cfb';
import { readTaskExtras } from './extras';
import { fromMpp, fromMspdi } from './model';
import type { PDoc } from './model';
import { renderProject } from './render';

export interface ProjectInfo { tasks: number; resources: number; start: Date | null; finish: Date | null; }
// MS Project の読み取り結果を、文書と同じ口 (render・destroy) を持つものにする
function projectDoc(format: string, info: DocProps, d: PDoc, notes: string[], destroy: () => void) {
  return {
    kind: 'word', format, info, pages: 0, project: { tasks: d.tasks.length, resources: d.resources.length, start: d.start, finish: d.finish } as ProjectInfo, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {
      const out = await renderProject(d, host, notes, o?.stale);
      this.pages = out.length;
      return out;
    }
  };
}
/** OLE の根の名前から、古い Project の版 */
export function oldProjectVersion(has: (n: string) => boolean): string | null {
  if (has('   112')) return 'Project 2007';
  if (has('   19')) return 'Project 2000〜2003';
  if (has('   1') && has('Props')) return 'Project 98';
  return null;
}
/** .mpp (OLE)。has: 根にその名前があるか */
export function openMpp(bytes: Uint8Array, has: (n: string) => boolean, props: DocProps, destroy: () => void) {
  const app = { ...props, application: props.application || 'Microsoft Project' };
  if (!has('   114')) {
    const v = oldProjectVersion(has);
    throw new OfficeError((v ? v + ' の形式の' : '古い形式の') + ' MS Project の計画 (.mpp) です。この形式は読めないため表示できません。Project で開くか、Project 2010 以降の形式か XML 形式で保存し直すと表示できます。');
  }
  let p;
  try { p = readProject(bytes); } catch (e) {
    if (e instanceof MppReadError || e instanceof RangeError) throw new OfficeError('MS Project の計画 (.mpp) として読めませんでした (' + e.message + ')。', { cause: e });
    throw e;
  }
  let extras = new Map();
  const notes: string[] = [];
  try { extras = readTaskExtras(bytes); } catch (e) { notes.push('作業の ID・マイルストーンの印を読めなかったため、並びはファイルの順、マイルストーンは期間 0 のものにしています。'); }
  return projectDoc('mpp', app, fromMpp(p, extras), notes, destroy);
}
/** Project の XML (MSPDI) */
export function openMspdi(text: string, props: DocProps, destroy: () => void) {
  const doc = parseXml(text, 'Project の XML');
  return projectDoc('mspdi', { ...props, application: props.application || 'Microsoft Project (XML)' }, fromMspdi(doc), [], destroy);
}
