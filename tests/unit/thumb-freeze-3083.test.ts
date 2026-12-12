// @vitest-environment happy-dom
// 【追加 0.3083】縮小画像を画像に替える所 (ThumbFreeze) は、汚れた canvas (SVG の foreignObject で描いたもの) の toBlob の例外を受ける
import { expect, test } from 'vitest';
import { ThumbFreeze } from '../../src/app/shell/thumbnails';

test('toBlob が例外を投げても止まらず、canvas のまま残す', () => {
  const cv = document.createElement('canvas');
  cv.width = 100; cv.height = 80;
  document.body.appendChild(cv);
  (cv as unknown as { toBlob: () => void }).toBlob = () => { throw new DOMException('Tainted canvases may not be exported.', 'SecurityError'); };
  expect(() => ThumbFreeze.freeze(cv)).not.toThrow();
  expect(cv.width).toBe(100);
  expect(cv.classList.contains('qd-thumb-frozen')).toBe(false);
});
