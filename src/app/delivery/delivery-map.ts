// 【追加 0.1066】成果品の地図 (他の電子納品ビューアにある機能_1011 の F1、通しの実装計画の #43d)。
//   ・ツールバー (幅が足りなければ「…」) の「成果品の地図」で開く。管理ファイル (INDEX_C・INDEX_D) の境界座標の枠と、写真の撮影位置
//     (Exif の GPS) を、国土地理院の地図に 1 枚で出す。枠の外の写真は赤い点にし、数を上に出す (国交省の電子納品チェックシステムの
//     「境界座標・位置の地図表示」と同じ観点)。点を押すと写真の名前と「開く」を出す。
//   ・写真は頭の 128 KB (この下の HEAD) だけ読む (読み取りは formats/image/exif)。DMAP_PHOTOS 枚まで。
//   ・背景の地図の画像だけをインターネットから読む (formats/geo/geo-map と同じ)。座標・写真はどこへも送らない。
//   ・ボーリングの位置・施設の位置は、まだ出さない (管理ファイルの版ごとに項目が違い、見本が無いため)。
import * as L from 'leaflet';
import { IndexBoxes, boxesFromIndex, gpsOf, insideAny } from '../../common/delivery/geo';   // 【変更 0.7901】IndexBoxes
import type { GeoBox } from '../../common/delivery/geo';
import { DMAP_PHOTOS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { initModal, modalHide, modalShow, pageEl } from '../base/prelude';
import { AppState } from '../base/app-state';
import { Exif } from '../formats/image/exif';
import { ATTR, TILES, ensureLeafletCss, leafletCredit } from '../formats/geo/geo-map';   // 【変更 0.1675】leafletCredit
import { showPreview } from '../shell/show-preview';
import { detectEncodingAndReadText } from './file-kinds';
import { SpecCheck } from './spec-check-view';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

const EXIF_BATCH = 8;
const HEAD = 131072;
interface Spot { idx: number; name: string; lat: number; lon: number; inside: boolean | null; datum: string; }   // 地図に出す点 1 つ (写真などの位置)

export const DeliveryMap = {
  el: null as HTMLElement | null,
  map: null as L.Map | null,
  tile: null as L.TileLayer | null,
  base: 'photo' as keyof typeof TILES,
  layer: null as L.LayerGroup | null,
  gen: 0,
  bounds: null as L.LatLngBounds | null,
  backFocus: null as HTMLElement | null,
  isOpen() { return !!DeliveryMap.el && !DeliveryMap.el.hidden; },   // 成果品の地図が開いているか
  async open() {   // 成果品の地図を開く
    if (!DeliveryMap.el) return;
    DeliveryMap.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    DeliveryMap.el.hidden = false;
    modalShow(DeliveryMap.el);   // 【追加 0.1245】<dialog> を最前面に
    pageEl('dmap-close').focus();
    DeliveryMap.ensureMap();
    await DeliveryMap.load();
  },
  close() {   // 成果品の地図を閉じる
    if (!DeliveryMap.el) return;
    DeliveryMap.el.hidden = true;
    modalHide(DeliveryMap.el);   // 【追加 0.1245】
    DeliveryMap.gen++;
    const b = DeliveryMap.backFocus;
    DeliveryMap.backFocus = null;
    if (b?.isConnected) b.focus();
  },
  ensureMap() {   // 地図を用意する (1 度だけ作る)
    if (DeliveryMap.map) { setTimeout(() => DeliveryMap.map && DeliveryMap.map.invalidateSize(), 0); return; }
    ensureLeafletCss();
    const map = L.map(pageEl('dmap-map'), { keyboard: true, zoomControl: true, attributionControl: false, preferCanvas: true, maxZoom: 20 });
    leafletCredit(map);   // 【変更 0.1675】geo-map の 1 つ
    map.setView([36, 138], 5);
    DeliveryMap.map = map;
    DeliveryMap.setBase(DeliveryMap.base);
    DeliveryMap.layer = L.layerGroup().addTo(map);
    new ResizeObserver(() => map.invalidateSize()).observe(pageEl('dmap-map'));
  },
  setBase(k: keyof typeof TILES) {   // 背景の地図を替える
    if (!DeliveryMap.map) return;
    DeliveryMap.base = k;
    if (DeliveryMap.tile) DeliveryMap.tile.remove();
    DeliveryMap.tile = L.tileLayer(TILES[k].url, { maxNativeZoom: TILES[k].max, maxZoom: 20, attribution: ATTR }).addTo(DeliveryMap.map);
    pageEl('dmap-base').textContent = '背景: ' + TILES[k].label;
  },
  async boxes(): Promise<GeoBox[]> {   // 成果品の管理ファイルから、場所の範囲を集める
    const out: GeoBox[] = [];
    for (const f of SpecCheck.scanned) {
      const p = String(f.customPath || f.name);
      if (!/(^|\/)INDEX_(?:[CD]|[A-Z]C)\.XML$/i.test(p)) continue;   // 【変更 0.2951】農林水産省の INDEX_MC・INDEX_EC も
      try { out.push(...boxesFromIndex(await detectEncodingAndReadText(f))); } catch (e) { ignored('読めない管理ファイルは簡易整合確認が知らせる', e); }
    }
    return out;
  },
  // 成果品の位置の分かるもの (管理ファイルの境界座標の枠・JPEG の撮影位置) を地図に置く
  async load() {
    const g = ++DeliveryMap.gen;
    const layer = DeliveryMap.layer!;
    layer.clearLayers();
    const sum = pageEl('dmap-summary');
    sum.textContent = '読んでいます…';
    const boxes = await DeliveryMap.boxes();
    if (g !== DeliveryMap.gen) return;
    const bb = L.latLngBounds([]);
    for (const b of boxes) {
      const r = L.rectangle([[b.south, b.west], [b.north, b.east]], { color: '#2e7d32', weight: 2, fillOpacity: 0.06 });
      const tip = document.createElement('span');   // 名前は管理ファイルの文字なので、要素に textContent で入れる (文字列を渡すと HTML として入る)
      tip.textContent = '境界座標の枠' + (b.label ? ': ' + b.label : '');
      r.bindTooltip(tip);
      r.addTo(layer);
      bb.extend(r.getBounds());
    }
    // 写真 (JPEG) の撮影位置
    const photos = AppState.files.map((fd, idx) => ({ fd, idx })).filter(x => x.fd?.file && x.fd.type !== 'folder' && /\.(jpe?g)$/i.test(x.fd.name));
    let none = 0, outside = 0, tokyo = 0;
    const skipped = Math.max(0, photos.length - DMAP_PHOTOS), target = photos.slice(0, DMAP_PHOTOS);
    const spots: Spot[] = [];
    const readExif = async ({ fd }: typeof photos[number]): Promise<Record<string, any> | null> => {
      try { return Exif.fromJpeg(await fd.file!.slice(0, HEAD).arrayBuffer()); } catch (e) { ignored('Exif の読めない写真は位置なし', e); return null; }
    };
    let exifs: (Record<string, any> | null)[] = [];
    for (const [i, { fd, idx }] of target.entries()) {
      if (i % EXIF_BATCH === 0) {   // 頭の読み取りは EXIF_BATCH 枚ずつ同時に
        if (i) sum.textContent = '写真の撮影位置を読んでいます… ' + i + ' / ' + target.length;
        exifs = await Promise.all(target.slice(i, i + EXIF_BATCH).map(readExif));
        await yieldToMain();
        if (g !== DeliveryMap.gen) return;
      }
      const ex = exifs[i % EXIF_BATCH]!;
      const gp = gpsOf(ex);
      if (!gp) { none++; continue; }
      const ins = insideAny(boxes, gp.lat, gp.lon);
      if (ins === false) outside++;
      if (/tokyo/i.test(gp.datum)) tokyo++;
      spots.push({ idx, name: fd.title ? fd.title + ' (' + fd.name + ')' : fd.name, lat: gp.lat, lon: gp.lon, inside: ins, datum: gp.datum });
    }
    if (g !== DeliveryMap.gen) return;
    for (const s of spots) {
      const m = L.circleMarker([s.lat, s.lon], { radius: 6, weight: 2, color: s.inside === false ? '#c62828' : '#1565c0', fillColor: s.inside === false ? '#ef5350' : '#42a5f5', fillOpacity: 0.85 });
      const box = document.createElement('div');
      box.className = 'dmap-pop';
      const t = document.createElement('div'); t.textContent = s.name; box.appendChild(t);
      if (s.inside === false) { const w = document.createElement('div'); w.textContent = '境界座標の枠の外'; w.style.color = '#c62828'; box.appendChild(w); }
      if (s.datum) { const d = document.createElement('div'); d.textContent = '測地系: ' + s.datum; box.appendChild(d); }
      const b = document.createElement('button'); b.type = 'button'; b.textContent = '開く';
      b.addEventListener('click', () => { DeliveryMap.close(); void showPreview(s.idx); });
      box.appendChild(b);
      m.bindPopup(box);
      m.addTo(layer);
      bb.extend([s.lat, s.lon]);
    }
    DeliveryMap.bounds = bb.isValid() ? bb : null;
    DeliveryMap.fit();
    const parts = ['境界の枠 ' + boxes.length, '位置のある写真 ' + spots.length + ' 枚' + (boxes.length ? ' (枠の外 ' + outside + ' 枚)' : ''), '位置の無い写真 ' + none + ' 枚'];
    if (skipped) parts.push(skipped + ' 枚は数が多いので読んでいません');
    if (tokyo) parts.push('日本測地系 (TOKYO) の写真 ' + tokyo + ' 枚は 400 m ほどずれて見えます');
    if (!boxes.length && !spots.length) parts.push('地図に出せるものがありません');
    sum.textContent = parts.join(' ・ ');
    sum.classList.toggle('readlog-problem', outside > 0);
    if (!navigator.onLine) sum.textContent += ' ・ インターネットに繋がっていないので背景の地図は出ません';
  },
  fit() {   // すべての範囲が入るように地図を合わせる
    const map = DeliveryMap.map;
    if (!map) return;
    map.invalidateSize();
    if (DeliveryMap.bounds) map.fitBounds(DeliveryMap.bounds.pad(0.15), { maxZoom: 18 });
  },
  reset() { DeliveryMap.close(); if (DeliveryMap.layer) DeliveryMap.layer.clearLayers(); DeliveryMap.bounds = null; },   // 別の成果品を開くとき、地図を初めに戻す
  init() {   // 地図の操作を用意する
    DeliveryMap.el = document.getElementById('overlay-dmap');
    document.getElementById('tb-dmap')?.addEventListener('click', () => void DeliveryMap.open());
    if (!DeliveryMap.el) return;
    pageEl('dmap-close').addEventListener('click', () => DeliveryMap.close());
    pageEl('dmap-fit').addEventListener('click', () => DeliveryMap.fit());
    pageEl('dmap-base').addEventListener('click', () => DeliveryMap.setBase(DeliveryMap.base === 'photo' ? 'std' : 'photo'));
    DeliveryMap.el.addEventListener('click', e => { if (e.target === DeliveryMap.el) DeliveryMap.close(); });
    initModal(DeliveryMap.el, () => DeliveryMap.isOpen(), () => DeliveryMap.close());   // 【追加 0.1245】<dialog>
  }
};
IndexBoxes.provider = () => DeliveryMap.boxes();   // 【追加 0.7901】SXF の測地座標系の部分図の系を決めるのに使う (geo-overlay)
