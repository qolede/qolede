// @vitest-environment happy-dom
// 【追加 0.4001】60 回目のコード全体レビュー (速さ 2/2)。R1 作っている途中の縮小画像を、列の数の作り直しで二重に作らない /
// R2 LandXML を管理ファイルとして DOM にしない (rootIsLandXml)
import { describe, expect, test, vi } from 'vitest';

vi.hoisted(() => {
  document.body.innerHTML = ['attr-toggle-btn', 'overlay-attr', 'layer-toggle-btn', 'fullscreen-btn', 'tb-search-clear', 'nav-prev', 'nav-next', 'custom-tooltip', 'overlay-help', 'loading-status']
    .map(id => '<div id="' + id + '"></div>').join('') + '<input id="tb-search">';
});
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: vi.fn(), Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));

import { AppState } from '../../src/app/base/app-state';
import { Gallery } from '../../src/app/shell/gallery';
import { rootIsLandXml } from './ref/folder-scan-ts/pass1';   // 【変更 0.11071】1 回目のなめは rust/kernels の scan_meta.rs に移した。ここは 0.11344 までの控えで試す (突き合わせは wasm-kernels-scan)

describe('R1 作っている途中の縮小画像', () => {
  const setup = () => {
    const c = document.createElement('div');
    c.id = 'gallery-container';
    const cv = document.createElement('canvas') as any;
    cv.__fileIndex = 0;
    c.appendChild(cv);
    document.body.appendChild(c);
    AppState.files = [{ id: 'a', name: 'a.dxf', type: 'cad', file: new File(['x'], 'a.dxf') } as any];
    AppState.thumbQueue = [];
    AppState.isThumbProcessing = true;   // 列は進めない
    return { c, cv };
  };
  test('同じ大きさで作っている途中なら、作り直しを予約しない', () => {
    const { c, cv } = setup();
    const px = vi.spyOn(Gallery, 'thumbPx').mockReturnValue(239);
    try {
      cv.__making = { px: 239 };
      Gallery.rerenderThumbs();
      expect(AppState.thumbQueue.length).toBe(0);
      cv.__making = undefined;   // 0.3981 まで: 途中のタイルは描いた大きさが 0 なので積んだ
      Gallery.rerenderThumbs();
      expect(AppState.thumbQueue.length).toBe(1);
    } finally { px.mockRestore(); c.remove(); AppState.thumbQueue = []; AppState.isThumbProcessing = false; }
  });
  test('大きさが 1.25 倍以上変わったら、途中でも作り直す。色を変えたとき (force) も作り直す', () => {
    const { c, cv } = setup();
    const px = vi.spyOn(Gallery, 'thumbPx').mockReturnValue(400);
    try {
      cv.__making = { px: 239 };
      Gallery.rerenderThumbs();
      expect(AppState.thumbQueue.length).toBe(1);
      expect(AppState.thumbQueue[0].px).toBe(400);
      AppState.thumbQueue = [];
      px.mockReturnValue(239);
      Gallery.rerenderThumbs(true);
      expect(AppState.thumbQueue.length).toBe(1);
    } finally { px.mockRestore(); c.remove(); AppState.thumbQueue = []; AppState.isThumbProcessing = false; }
  });
});

describe('R2 LandXML を管理ファイルとして読まない', () => {
  test('根の要素が LandXML (接頭辞・宣言・注釈・DOCTYPE・BOM の後も)', () => {
    expect(rootIsLandXml('<?xml version="1.0" encoding="UTF-8"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">')).toBe(true);
    expect(rootIsLandXml('﻿<!-- J-LandXML Ver.1.6 -->\r\n<?xml-stylesheet href="a.xsl"?><!DOCTYPE LandXML [<!ENTITY a "b">]>\n<lx:LandXML xmlns:lx="x">')).toBe(true);
    expect(rootIsLandXml('<LandXML/>')).toBe(true);
  });
  test('管理ファイル・中に LandXML の字があるだけのもの・LandXMLx は違う', () => {
    expect(rootIsLandXml('<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE constdata SYSTEM "INDE_C05.DTD">\n<constdata DTD_version="05"><!-- <LandXML> -->')).toBe(false);
    expect(rootIsLandXml('<ICONDATA><LandXML>a.xml</LandXML></ICONDATA>')).toBe(false);
    expect(rootIsLandXml('<LandXMLx>')).toBe(false);
    expect(rootIsLandXml(' '.repeat(5000) + '<LandXML>')).toBe(false);   // 先頭 4 KB で決まらなければ違う (管理ファイルとして読む)
  });
});
