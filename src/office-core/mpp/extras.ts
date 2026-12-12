// 【追加 0.3504】mppwriter の readProject が返さない作業の値 (行の番号 ID・マイルストーン・サマリーの印) を、
// 同じファイルの作業の表 (   114/TBkndTask) から読む。読み方は mppwriter (MIT) の reader.js の Klass・classMap と同じ
// (フィールドの位置はファイル自身の Props の表で引く)。mppwriter が書き出している部品 (blocks) だけを使う。
import { NATIVE, PRJ, PROPS_TASK_FIELD_MAP, TASK_META2_SIZE, TASK_META_SIZE, metaBit, parseFieldMap, parseFixedMetaAuto, parseProps, readCfb, splitFixedData } from 'mppwriter';

export interface TaskExtra { id: number; milestone: boolean; summary: boolean; }

/** 作業の固有の番号 (UID) → 行の番号・印 */
export function readTaskExtras(bytes: Uint8Array): Map<number, TaskExtra> {
  const out = new Map<number, TaskExtra>();
  const root = readCfb(bytes);
  const props = root.get(PRJ + '/Props');
  if (!props) return out;
  const fmRaw = parseProps(props).values.get(PROPS_TASK_FIELD_MAP);
  if (!fmRaw) return out;
  const fm = new Map<number, { offset: number; block: number }>(), bit = new Map<number, number>();
  parseFieldMap(fmRaw).forEach((it, i) => {
    if (it.inFixed && !fm.has(it.fieldId)) fm.set(it.fieldId, it);
    if (!bit.has(it.fieldId)) bit.set(it.fieldId, i);
  });
  const meta = root.get(PRJ + '/TBkndTask/FixedMeta'), data = root.get(PRJ + '/TBkndTask/FixedData');
  if (!meta || !data) return out;
  const pm = parseFixedMetaAuto(meta, TASK_META_SIZE);
  const recs = splitFixedData(data, pm.items);
  const meta2 = root.get(PRJ + '/TBkndTask/Fixed2Meta'), data2 = root.get(PRJ + '/TBkndTask/Fixed2Data');
  let metas2: Uint8Array[] = [], recs2: Uint8Array[] = [];
  if (meta2 && data2) { const p2 = parseFixedMetaAuto(meta2, TASK_META2_SIZE); metas2 = p2.items; recs2 = splitFixedData(data2, p2.items); }
  const u32 = (i: number, id: number) => {
    const it = fm.get(id);
    if (!it) return null;
    const src = (it.block === 0 ? recs[i] : recs2[i]) ?? new Uint8Array(0);
    if (it.offset + 4 > src.length) return null;
    return new DataView(src.buffer, src.byteOffset, src.byteLength).getUint32(it.offset, true);
  };
  const flag = (i: number, id: number) => {
    const ix = bit.get(id);
    if (ix === undefined || i >= pm.items.length) return false;
    return !!metaBit(pm.items[i], metas2[i] ?? new Uint8Array(0), ix);
  };
  recs.forEach((rec, i) => {
    if (rec.length <= 100) return;
    const uid = u32(i, NATIVE.UNIQUE_ID);
    if (!uid) return;
    out.set(uid, { id: u32(i, NATIVE.ID) ?? 0, milestone: flag(i, NATIVE.MILESTONE), summary: flag(i, NATIVE.SUMMARY) });
  });
  return out;
}
