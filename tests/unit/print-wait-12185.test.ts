// @vitest-environment happy-dom
// 【追加 0.12185】速さと安定のレビュー 3 巡目の 5 セット目。まだ描けていない画像を印刷しようとしたら、壊れた画像ではなく「読み込み中」と知らせること
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PrintUi } from '../../src/app/shell/print';
import { ImageHold } from '../../src/app/shell/image-hold';
import { PdfPane } from '../../src/app/formats/pdf/pdf-view';

const fd = { name: 'A.TIF' } as any;
const held = { shown: PrintUi.shown, current: PdfPane.current, session: PdfPane.session };
beforeEach(() => { document.body.innerHTML = '<img id="view-image"><div id="view-pdf"></div>'; ImageHold.holding = 0; });
afterEach(() => { PrintUi.shown = held.shown; PdfPane.current = held.current; PdfPane.session = held.session; ImageHold.holding = 0; });

describe('画像の印刷を始めてよいか', () => {
  test('空の <img> は読み込み中、絵が入れば印刷してよい', () => {
    PdfPane.session = null as any;
    expect(PrintUi.imageWaitNote(fd)).toBe(PrintUi.NOT_YET_MSG);
    expect(() => PrintUi.checkImageReady(fd)).toThrow(PrintUi.NOT_YET_MSG);
    ImageHold.el.setAttribute('src', 'data:image/png;base64,AAAA');
    expect(PrintUi.imageWaitNote(fd)).toBe('');
    expect(() => PrintUi.checkImageReady(fd)).not.toThrow();
  });
  test('窓で描く TIFF は、ページの大きさが決まるまで読み込み中', () => {
    PrintUi.shown = () => true; PdfPane.current = () => true;
    PdfPane.session = { tiff: true, pdf: {}, fileData: fd, base: null } as any;
    expect(PrintUi.imageWaitNote(fd)).toBe(PrintUi.NOT_YET_MSG);
    (PdfPane.session as any).base = { width: 10, height: 10 };
    expect(PrintUi.imageWaitNote(fd)).toBe('');
  });
  test('前の写真を残している間は、これまでどおりの案内', () => {
    ImageHold.el.setAttribute('src', 'data:image/png;base64,AAAA');
    ImageHold.holding = 5;
    expect(PrintUi.imageWaitNote(fd)).toBe(PrintUi.HOLD_MSG);
  });
});
