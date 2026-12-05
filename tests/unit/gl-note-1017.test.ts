// @vitest-environment happy-dom
// 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ (src/app/shell/gl-note.ts)
import fs from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import { GlNote } from '../../src/app/shell/gl-note';
import { Reopen } from '../../src/app/shell/unsupported';

afterEach(() => { document.body.innerHTML = ''; Reopen.run = null; });

describe('WebGL2 が使えないときの文', () => {
  test('何が描けないかと、何をすればよいかを書く', () => {
    const t = GlNote.unavailable('点群');
    expect(t).toContain('WebGL2 (画面の描画部品) が使えないため、点群を描けません。');
    expect(t).toContain('グラフィック アクセラレーション');
    expect(t).toContain('「困ったとき」');
    expect(GlNote.unavailable('3D', 'shader')).toContain('3Dを描けません (shader)。');
    expect(GlNote.short('面')).toContain('面を描けません (ヘルプの「困ったとき」)');
  });
  test('形式ごとの文は GlNote にそろえた (古い言い方が残っていない)', () => {
    const files = ['points/point-view.ts', 'landxml/landxml-gl.ts', 'landxml/landxml-draw.ts', 'geo/grid-view.ts', 'geo/shapefile-view.ts', 'ifc/ifc-view.ts', 'step/step-view.ts'];
    for (const f of files) {
      const s = fs.readFileSync('src/app/formats/' + f, 'utf8');
      expect(s, f).toContain('GlNote.');
      const code = s.split('\n').map(l => l.replace(/^\s*\/\/.*$|\s\/\/ .*$/, ''));
      expect(code.filter(l => /'[^']*WebGL2 が使えな[^']*'/.test(l)), f).toEqual([]);
    }
  });
  test('WebGL2 を使う所は、どれも止まったときの見張りを付ける', () => {
    const gl = fs.readFileSync('src/app/formats/landxml/landxml-gl.ts', 'utf8');
    expect(gl.match(/getContext\('webgl2'/g)!.length).toBe(2);
    expect(gl.match(/GlNote\.watch\(/g)!.length).toBe(2);
    expect(fs.readFileSync('src/app/formats/points/point-view.ts', 'utf8')).toContain('GlNote.watch(canvas)');
  });
});

describe('描画部品が止まったとき', () => {
  test('絵の上に知らせと「読み直す」を出し、押すと表示中のファイルを読み直す', () => {
    const host = document.createElement('div'), cv = document.createElement('canvas');
    host.appendChild(cv);
    document.body.appendChild(host);
    GlNote.watch(cv);
    let reopened = 0;
    Reopen.run = () => { reopened++; };
    const ev = new Event('webglcontextlost', { cancelable: true });
    cv.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    const box = host.querySelector('.qd-gl-lost')!;
    expect(box.textContent).toContain('絵が消えました');
    expect(box.getAttribute('role')).toBe('alert');
    (box.querySelector('button.qd-reopen') as HTMLButtonElement).click();
    expect(reopened).toBe(1);
    cv.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(host.querySelectorAll('.qd-gl-lost').length).toBe(1);   // 何度止まっても 1 つだけ
  });
  test('ヘルプの「困ったとき」に、絵が消えたときの読み直しを書いた', () => {
    expect(fs.readFileSync('src/html/04-app-screen.html', 'utf8')).toMatch(/絵が消えたときは、出てくる「読み直す」を押すと描き直します/);
  });
});
