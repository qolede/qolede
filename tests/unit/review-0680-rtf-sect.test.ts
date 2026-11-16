// @vitest-environment happy-dom
// 【追加 0.803】0.680 のレビューの RTF 段区切りと節冒頭の表。レビューの台本は 0.762 からの組み立てでは中を取り出せないので、
// 同じ形の RTF (1 節目は段落、\sbkpage の 2 節目は別の用紙幅で表から始まる。\cols2 の段区切り) をここで作る
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';

async function render(rtf: string) {
  const doc: any = await OfficeCore.open(new File([rtf], 'a.rtf'));
  const host = document.createElement('div');
  document.body.appendChild(host);
  await doc.render(host);
  return { doc, host };
}
const pagesText = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('.ofd-page')).map(p => (p.textContent || '').replace(/\s+/g, ' ').trim());

describe('RTF の節の先頭の表', () => {
  const row = '\\trowd\\cellx2000\\cellx4000 T1\\cell T2\\cell\\row ';
  test('新しい節が表で始まれば、表はその節の用紙に描く', async () => {
    const { doc, host } = await render('{\\rtf1\\ansi\\paperw12240 First section\\par\\sect\\sectd\\sbkpage\\pgwsxn16000 ' + row + 'Second section\\par}');
    try {
      const pages = pagesText(host);
      expect(pages.length).toBe(2);
      expect(pages[0]).toContain('First section');
      expect(pages[0]).not.toContain('T1');
      expect(pages[1]).toContain('T1');
      expect(pages[1]).toContain('Second section');
    } finally { doc.destroy?.(); host.remove(); }
  });
  test('段落から始まる節 (対照) は今までどおり', async () => {
    const { doc, host } = await render('{\\rtf1\\ansi First section\\par\\sect\\sectd\\sbkpage Second section\\par ' + row + '}');
    try {
      const pages = pagesText(host);
      expect(pages.length).toBe(2);
      expect(pages[1]).toContain('Second section');
      expect(pages[1]).toContain('T1');
    } finally { doc.destroy?.(); host.remove(); }
  });
});

describe('RTF の段区切り', () => {
  test('\\column の後ろは、次の段の頭から置く (break-before: column)', async () => {
    const { doc, host } = await render('{\\rtf1\\ansi\\cols2 Left side\\column Right side\\par}');
    try {
      const ps = Array.from(host.querySelectorAll<HTMLElement>('p.ofd-p'));
      const right = ps.find(p => (p.textContent || '').includes('Right side'));
      expect(right).toBeTruthy();
      expect(right?.style.breakBefore).toBe('column');
      expect(right?.textContent).not.toContain('Left side');
    } finally { doc.destroy?.(); host.remove(); }
  });
  test('\\line は今までどおり同じ段落の中の改行', async () => {
    const { doc, host } = await render('{\\rtf1\\ansi\\cols2 Left side\\line Right side\\par}');
    try {
      const p = Array.from(host.querySelectorAll<HTMLElement>('p.ofd-p')).find(x => (x.textContent || '').includes('Right side'));
      expect(p?.textContent).toContain('Left side');
      expect(p?.querySelector('br')).toBeTruthy();
    } finally { doc.destroy?.(); host.remove(); }
  });
});

// 【追加 0.803】0.723 のレビューの RTF 画像の切り抜き (希望の幅 1,440 twip・高さ 480 twip = 96×32 px の図)
describe('RTF の図の切り抜き', () => {
  const PNG = '89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c63f8cfc0f01f0005000201' + 'e5f0b7c20000000049454e44ae426082';
  const pict = (crop: string) => '{\\rtf1\\ansi {\\pict\\pngblip\\picw1\\pich1\\picwgoal1440\\pichgoal480' + crop + ' ' + PNG + '}\\par}';
  const box = async (crop: string) => {
    const { doc, host } = await render(pict(crop));
    try {
      const img = host.querySelector<HTMLImageElement>('img.ofd-docimg');
      const wrap = host.querySelector<HTMLElement>('.ofd-docimg-crop');
      return { w: wrap?.style.width ?? null, h: wrap?.style.height ?? null, ml: img?.style.marginLeft ?? null, iw: img?.style.width ?? null };
    } finally { doc.destroy?.(); host.remove(); }
  };
  test('切り抜きが無ければ今までどおり (枠を作らない)', async () => {
    expect(await box('')).toEqual({ w: null, h: null, ml: '', iw: '96px' });
  });
  test('左を 480 twip (32 px) 切ると、幅 64 px の枠に左へずらして入れる', async () => {
    expect(await box('\\piccropl480')).toEqual({ w: '64px', h: '32px', ml: '-32px', iw: '96px' });
  });
  test('左右を切ると真ん中の 32 px だけ', async () => {
    expect(await box('\\piccropl480\\piccropr480')).toEqual({ w: '32px', h: '32px', ml: '-32px', iw: '96px' });
  });
});
