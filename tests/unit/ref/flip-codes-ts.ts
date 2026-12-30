// 【凍結 0.11531】0.11521 の src/cad-engine/dxf.ts の flipByCodes の写し (押し出しと高さを引数にした関数にし、名前に Ts を付けた。
//   裏返し・行列・写しは凍結した ocs-ts.ts の関数)。本体からは使わず、直さない。計算は rust/kernels の cad_geom.rs (cad_ocs の 3)
import type { CadEntity } from '../../../src/cad-engine/common/model';
import { flipOcsTs, ocsApplyTs, ocsMatrixTs } from './ocs-ts';

export function flipByCodesTs(e: CadEntity, nx0: number, ny0: number, nz0: number, elev: number): CadEntity {
  const len = Math.hypot(nx0, ny0, nz0);
  if (!(len > 0)) return e;
  const nx = nx0 / len, ny = ny0 / len, nz = nz0 / len;
  if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9) {
    if (nz < 0) flipOcsTs(e, [0, 0, -1]);
    return e;
  }
  const m = ocsMatrixTs(nx, ny, nz);
  return ocsApplyTs(e, m.a, m.b, m.c, m.d, elev * nx, elev * ny);
}
