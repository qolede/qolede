// =================================================================================================
// 【追加 0.3504】MS Project の計画を開く。
// ・.mpp: mpp-read.ts で読む (【変更 0.9825】0.9824 までは mppwriter (MIT))。【変更 0.12321】Project 2010 以降に加えて 2000〜2007 の形式も読む。
//   Project 98 の形式は並びが違うので mpp8-read.ts で読む。それより古い形式は読めないので断る。
// ・.xml: Project の XML (MSPDI) は model.ts で読む。
// 文書と同じ kind 'word' (ページを縦に並べる) にして、ガントチャートを描く (render.ts)。
// =================================================================================================
import { OfficeError, parseXml } from '../common/prelude';
import type { Cfb, DocProps } from '../common/cfb';
import { readMpp } from './mpp-read';
import { readMpp8 } from './mpp8-read';
import { fromMpp, fromMspdi } from './model';
import type { PDoc } from './model';
import { renderProject } from './render';

export interface ProjectInfo { tasks: number; resources: number; start: Date | null; finish: Date | null; }   // 工程表のあらまし
// MS Project の読み取り結果を、文書と同じ口 (render・destroy) を持つものにする
function projectDoc(format: string, info: DocProps, d: PDoc, notes: string[], destroy: () => void) {
  return {
    kind: 'word', format, info, pages: 0, project: { tasks: d.tasks.length, resources: d.resources.length, start: d.start, finish: d.finish } as ProjectInfo, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {   // 工程表を描く
      const out = await renderProject(d, host, notes, o?.stale);
      this.pages = out.length;
      return out;
    }
  };
}
/* OLE の根の名前から、古い Project の版 */
export function oldProjectVersion(has: (n: string) => boolean): string | null {
  if (has('   112')) return 'Project 2007';
  if (has('   19')) return 'Project 2000〜2003';
  if (has('   1') && has('Props')) return 'Project 98';
  return null;
}
/* .mpp (OLE)。【変更 0.9825】バイト列と has に替えて、開いた OLE の器を受ける */
export function openMpp(cfb: Pick<Cfb, 'has' | 'at'>, props: DocProps, destroy: () => void) {
  const app = { ...props, application: props.application || 'Microsoft Project' };
  const has = (n: string) => cfb.has(n);   // その名前の流れがあるか
  const v = oldProjectVersion(has);
  if (!has('   114') && !v) {
    throw new OfficeError('古い形式の MS Project の計画 (.mpp) です。この形式は読めないため表示できません。Project で開くか、新しい形式か XML 形式で保存し直すと表示できます。');
  }
  const { project, extras } = !has('   114') && v === 'Project 98' ? readMpp8(cfb) : readMpp(cfb);
  return projectDoc('mpp', app, fromMpp(project, extras), [], destroy);
}
/* Project の XML (MSPDI) */
export function openMspdi(text: string, props: DocProps, destroy: () => void) {
  const doc = parseXml(text, 'Project の XML');
  return projectDoc('mspdi', { ...props, application: props.application || 'Microsoft Project (XML)' }, fromMspdi(doc), [], destroy);
}
