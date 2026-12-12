// 【追加 0.2962】?worker&inline の Worker の中身を本体のスクリプトの前に出す所 (tools/pack-plugin.mjs の moveWorkerCode)
import { describe, expect, test } from 'vitest';
// @ts-expect-error 型の無い .mjs
import { moveWorkerCode } from '../../tools/pack-plugin.mjs';

const wrapper = (n: string, lit: string) => `
var jsContent${n} = ${lit};
var blob${n} = typeof self !== "undefined" && self.Blob && new Blob(["(self.URL || self.webkitURL).revokeObjectURL(self.location.href);", jsContent${n}], { type: "text/javascript;charset=utf-8" });
function WorkerWrapper${n}(options) {
	return jsContent${n};
}
window.W${n || '0'} = WorkerWrapper${n};`;

describe('Worker の中身を外に出す', () => {
  const code = 'if (a < b) x = "</script><!--";\n\tconst t = `\\u3042`;';
  const script = '<script type="module" async>' + wrapper('', JSON.stringify(code)) + wrapper('$1', '"y = 1;\\n"');
  const r = moveWorkerCode(script);
  test('文字は外に出て、< は書かない', () => {
    expect(r.script).not.toMatch(/jsContent(\$\d+)? = "/);
    expect(r.blocks.match(/<script type="application\/octet-stream" id="qd-worker-\d">/g)).toHaveLength(2);
    expect(r.blocks.replace(/<\/?script[^>]*>/g, '')).not.toContain('<');
  });
  test('初めて作るときに読み、同じ文字になる', () => {
    const els: Record<string, { textContent: string; remove(): void }> = {};
    for (const m of r.blocks.matchAll(/id="(qd-worker-\d)">([^<]*)<\/script>/g)) els[m[1]] = { textContent: m[2], remove() { delete els[m[1]]; } };
    const win: Record<string, () => string> = {};
    const doc = { getElementById: (id: string) => els[id] || null };
    new Function('window', 'document', 'self', r.script.slice('<script type="module" async>'.length))(win, doc, {});
    expect(Object.keys(els)).toHaveLength(2);   // 起動しただけでは読まない
    expect(win.W0()).toBe(code);
    expect(win.W0()).toBe(code);   // 2 回目も同じ (要素は 1 回目に外した)
    expect(win['W$1']()).toBe('y = 1;\n');
    expect(Object.keys(els)).toHaveLength(0);
  });
  test('Worker が無ければそのまま', () => {
    expect(moveWorkerCode('<script type="module" async>let a = 1;')).toEqual({ script: '<script type="module" async>let a = 1;', blocks: '' });
  });
});
