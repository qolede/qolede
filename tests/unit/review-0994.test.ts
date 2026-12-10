// @vitest-environment happy-dom
// 【追加 0.994】9 回目のコード全体レビュー (0.978〜0.993 の UI・UX・簡易整合確認・納品の比べ合わせが重点) の直しの試験
import { afterEach, describe, expect, test, vi } from 'vitest';

const view = vi.hoisted(() => ({ kind: 'image' }));
vi.mock('../../src/app/shell/layer-page-bars', async (orig) => ({ ...(await orig<any>()), currentViewKind: () => view.kind }));

import { FitInsets } from '../../src/app/base/view-prefs';
import { ViewMode } from '../../src/app/base/view-mode';
import { AppState } from '../../src/app/base/app-state';
import { photoGroupsOf } from '../../src/app/delivery/record-table';
import { PdfPane } from '../../src/app/formats/pdf/pdf-view';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { SpecCheck } from '../../src/app/delivery/spec-check-view';
import { ImageView } from '../../src/app/shell/gallery';
import { TouchUi } from '../../src/app/shell/touch-ui';
import { DeliveryCompare } from '../../src/app/delivery/delivery-compare';
import { pairFiles } from '../../src/common/delivery-diff';

const keep = { files: AppState.files, map: AppState.fileIdMap, kids: TreeMode.childIds, img: AppState.imgState };
afterEach(() => {
  vi.restoreAllMocks();
  (AppState as any).files = keep.files; AppState.fileIdMap = keep.map; TreeMode.childIds = keep.kids; AppState.imgState = keep.img;
  PdfPane.session = null;
  document.body.innerHTML = '';
});

// 写真の枠 (1000×800) と画像の大きさ
function photo(nw: number, nh: number) {
  const box = document.createElement('div');
  const img = document.createElement('img'); img.id = 'view-image'; img.setAttribute('src', 'blob:x');
  box.appendChild(img); document.body.appendChild(box);
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 800], ['naturalWidth', nw], ['naturalHeight', nh]] as [string, number][]) {
    Object.defineProperty(img, k, { configurable: true, get: () => v });
  }
  return img;
}
const insets = (v: { top: number; bottom: number }) => vi.spyOn(FitInsets, 'of').mockImplementation(() => ({ ...v }));

describe('R1 写真: 合わせ直しても、縦に動かした位置を保つ', () => {
  test('幅に合わせて縦に送った写真は、窓の大きさが変わっても中央へ戻らない', () => {
    view.kind = 'image';
    photo(400, 3000);
    insets({ top: 0, bottom: 0 });
    ImageView.fit('width');
    AppState.imgState.ty = -300;   // 指で上へ送った
    ImageView.refit();
    expect(AppState.imgState.ty).toBe(-300);   // 0.978〜0.993 は 0 に戻った
  });
  test('全体のときは、覆う部品が変わった分だけ動かす (動かした分は残す)', () => {
    view.kind = 'image';
    photo(800, 600);
    const spy = insets({ top: 0, bottom: 60 });
    ImageView.fit('both');
    expect(AppState.imgState.ty).toBe(-30);
    AppState.imgState.ty = -130;   // 100 上へ送った
    spy.mockImplementation(() => ({ top: 60, bottom: 0 }));   // 操作盤を上へ動かした
    ImageView.refit();
    expect(AppState.imgState.ty).toBe(-70);   // 新しい中央 30 から、送った 100 だけ上
    spy.mockImplementation(() => ({ top: 0, bottom: 60 }));
    ImageView.refit();
    expect(AppState.imgState.ty).toBe(-130);
  });
});

describe('R5 PDF: 覆う部品が変わっても、縦に動かした位置を保つ', () => {
  const run = (s: any, ins: { top: number; bottom: number }) => {
    const st = document.createElement('div'); st.id = 'pdf-stage'; document.body.appendChild(st);
    Object.defineProperty(st, 'offsetParent', { configurable: true, get: () => document.body });
    PdfPane.session = s;
    insets(ins);
    vi.spyOn(PdfPane, 'current').mockReturnValue(false);
    for (const f of (FitInsets as any)._cbs) f();
  };
  test('動かしていなければ置き直す・動かしていれば置き直さない', () => {
    const a: any = { pdf: {}, fitMode: 'both', tx: 0, ty: -30, fitTy: -30 };
    run(a, { top: 60, bottom: 0 });
    expect(a.ty).toBe(30);
    const b: any = { pdf: {}, fitMode: 'both', tx: 0, ty: -130, fitTy: -30 };
    run(b, { top: 61, bottom: 0 });
    expect(b.ty).toBe(-130);   // 0.978〜0.993 は 30.5 に戻った
  });
});

describe('R2 ⚙ の説明は最初の「。」で切る', () => {
  test('括弧の後の「。」を続きに回さない・括弧の中で切らない', () => {
    const t1 = 'ファイルを開いたときの倍率です (次に開いたファイルから)。写真・画像・TIFF・PDF・図面・Word などの用紙のある文書に効きます。';
    expect(TouchUi.NOTE_HEAD.exec(t1)![1]).toBe('ファイルを開いたときの倍率です (次に開いたファイルから)。');
    const t2 = '操作盤・属性・レイヤは、左上のつまみ (6 つの点) をドラッグすると、6 か所のどこかに置けます。置き場は保存されます。ここで初期値に戻せます。';
    expect(TouchUi.NOTE_HEAD.exec(t2)![1]).toBe('操作盤・属性・レイヤは、左上のつまみ (6 つの点) をドラッグすると、6 か所のどこかに置けます。');
  });
});

describe('R6 見出し付きの写真の一覧に、写真でないファイルも並べる', () => {
  test('PDF も置かれた分類の見出しの下に出る', () => {
    const files: any[] = [
      { id: 'c', name: '施工状況', type: 'folder' }, { id: 'c/a', name: '掘削', type: 'folder' },
      { id: 'p1', name: 'P1.JPG', type: 'image' }, { id: 'p2', name: 'P2.JPG', type: 'image' }, { id: 'x', name: '説明.PDF', type: 'pdf' }
    ];
    (AppState as any).files = files;
    AppState.fileIdMap = new Map(files.map((f, i) => [f.id, i]));
    TreeMode.childIds = new Map([['c', ['c/a']], ['c/a', ['p1', 'p2', 'x']]]);
    const g = photoGroupsOf('c', [files[1]]);
    expect(g!.map(x => x.items.map(r => r.f.name))).toEqual([['P1.JPG', 'P2.JPG', '説明.PDF']]);   // 0.981〜0.993 は PDF が消えた
  });
});

describe('R3・R4 納品の比べ合わせ', () => {
  test('根の外にあって比べなかったファイルを数える', () => {
    const a = ['DISK1/INDEX_C.XML', 'DISK1/PHOTO/P.JPG', 'DISK2/INDEX_C.XML', 'DISK2/DRAWINGF/D.P21'].map(path => ({ path, item: path }));
    const b = ['新/INDEX_C.XML', 'メモ.TXT'].map(path => ({ path, item: path }));
    const p = pairFiles(a, b);
    expect(p.baseA).toBe('DISK1/');
    expect([p.outA, p.outB]).toEqual([2, 1]);
  });
  test('相手だけのファイルは、大文字にした鍵でなく実際の名前で出す・根の外の数を知らせる', async () => {
    const f = (p: string, body = 'x') => Object.assign(new File([body], p.split('/').pop()!), { customPath: p });
    SpecCheck.scanned = [f('A/INDEX_C.XML')];
    DeliveryCompare.show('B');
    const g = ++DeliveryCompare.gen;
    await DeliveryCompare.run([f('B/INDEX_C.XML'), f('B/Doc/readme.txt'), f('memo.txt')], g);
    const r = DeliveryCompare.rows.find(x => x.kind === '相手だけ' && /readme/.test(x.other))!;
    expect(r.path).toBe('Doc/readme.txt');   // 0.993 は DOC/README.TXT
    expect(document.getElementById('compare-summary')!.textContent).toMatch(/根の外のファイル \(こちら 0・相手 1 個\) は比べていません/);
    DeliveryCompare.hide();
    SpecCheck.scanned = [];
  });
});

describe('R7 「自動に戻す」を押しても、キーボードの選択が外れない', () => {
  test('選択はモードのボタンへ移る', () => {
    view.kind = 'text';
    const dock = document.createElement('div'); dock.id = 'view-dock'; document.body.appendChild(dock);
    TouchUi.initMode();
    ViewMode.set('doc');
    const auto = document.getElementById('mode-auto') as HTMLButtonElement;
    auto.hidden = false;
    auto.focus();
    auto.click();
    expect(ViewMode.pref).toBe('auto');
    expect(document.activeElement && document.activeElement.id).toBe('mode-draw');
  });
});
