// 【追加 0.10791】命令の束の試験 (cad-draw-10741・cad-print-10791) の乱数の DXF (0.10741 の試験から移した)
/** 乱数 (種から決まる) */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** 試しの DXF: 破線の線種・線の太さ・レイヤの色、つながった破線の線と円弧、ふくらみのある折れ線、SOLID、文字・楕円 (JS で描く図形) */
export function makeDxf(seed: number, n: number): string {
  const R = rng(seed);
  const o: string[] = [];
  const g = (c: number, v: string | number) => { o.push(String(c), String(v)); };
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1015'); g(9, '$LWDISPLAY'); g(290, 1); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE');
  g(0, 'LTYPE'); g(2, 'DASHED'); g(70, 0); g(3, '__ __'); g(72, 65); g(73, 2); g(40, 0.75); g(49, 0.5); g(49, -0.25);
  g(0, 'LTYPE'); g(2, 'DOT'); g(70, 0); g(3, '. .'); g(72, 65); g(73, 2); g(40, 0.25); g(49, 0); g(49, -0.25);
  g(0, 'LTYPE'); g(2, 'CENTER'); g(70, 0); g(3, '_ . _'); g(72, 65); g(73, 4); g(40, 2); g(49, 1.25); g(49, -0.25); g(49, 0.25); g(49, -0.25);
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER');
  const layers = [['0', 7, 'CONTINUOUS', 25], ['A', 1, 'DASHED', 50], ['B', 3, 'CONTINUOUS', 35], ['C', 5, 'CENTER', 18], ['HID', 2, 'DOT', 13]];
  for (const [nm, col, lt, lw] of layers) { g(0, 'LAYER'); g(2, nm); g(70, 0); g(62, nm === 'HID' ? -2 : col); g(6, lt); g(370, lw); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  // 【追加 0.10844】寸法のブロック (*D0〜*D5): 寸法線・補助線 (BYBLOCK の色・線種も)・矢印の SOLID・端の印のブロック (入れ子の INSERT)・文字・複数行の文字・点
  g(0, 'SECTION'); g(2, 'BLOCKS');
  g(0, 'BLOCK'); g(8, '0'); g(2, '_TICK'); g(70, 0); g(10, 0); g(20, 0); g(3, '_TICK');
  g(0, 'LINE'); g(8, '0'); g(62, 0); g(10, -0.5); g(20, -0.5); g(11, 0.5); g(21, 0.5);
  g(0, 'SOLID'); g(8, '0'); g(10, 0); g(20, 0); g(11, -1); g(21, 0.2); g(12, -1); g(22, -0.2);
  g(0, 'ENDBLK'); g(8, '0');
  for (let d = 0; d < 6; d++) {
    g(0, 'BLOCK'); g(8, '0'); g(2, '*D' + d); g(70, 1); g(10, 0); g(20, 0); g(3, '*D' + d);
    const x0 = R() * 1600 - 800, y0 = R() * 1600 - 800, len = 20 + R() * 300, ang = R() < 0.5 ? 0 : R() * Math.PI;
    const cx = Math.cos(ang), cy = Math.sin(ang), x1 = x0 + cx * len, y1 = y0 + cy * len;
    const byb = R() < 0.5;
    g(0, 'LINE'); g(8, '0'); if (byb) { g(62, 0); g(6, 'BYBLOCK'); } g(10, x0); g(20, y0); g(11, x1); g(21, y1);
    g(0, 'LINE'); g(8, '0'); g(62, 1 + d); g(10, x0); g(20, y0 - 30); g(11, x0); g(21, y0 + 5);
    g(0, 'LINE'); g(8, 'A'); g(6, 'DASHED'); g(10, x1); g(20, y1 - 30); g(11, x1); g(21, y1 + 5);
    if (R() < 0.5) { g(0, 'SOLID'); g(8, '0'); g(62, 0); g(10, x0); g(20, y0); g(11, x0 + 8); g(21, y0 + 2); g(12, x0 + 8); g(22, y0 - 2); }
    else { g(0, 'INSERT'); g(8, '0'); g(2, '_TICK'); g(10, x0); g(20, y0); g(41, 3); g(42, 3); g(50, ang * 180 / Math.PI); }
    g(0, 'INSERT'); g(8, '0'); g(2, '_TICK'); g(10, x1); g(20, y1); g(41, 3); g(42, 3);
    if (d % 2) { g(0, 'MTEXT'); g(8, '0'); g(62, 0); g(10, (x0 + x1) / 2); g(20, (y0 + y1) / 2 + 3); g(40, 2.5 + d); g(71, 8); g(50, ang * 180 / Math.PI); g(1, '\\A1;' + len.toFixed(1) + (d === 3 ? '\\P\\C1;+0.5' : '')); }
    else { g(0, 'TEXT'); g(8, '0'); g(10, (x0 + x1) / 2); g(20, (y0 + y1) / 2 + 3); g(40, 2.5 + d); g(1, len.toFixed(2)); g(72, 1); g(11, (x0 + x1) / 2); g(21, (y0 + y1) / 2 + 3); }
    if (d === 4) { g(0, 'POINT'); g(8, 'DEFPOINTS'); g(10, x0); g(20, y0); }
    if (d === 5) { g(0, 'INSERT'); g(8, '0'); g(2, 'NO_SUCH_BLOCK'); g(10, x1); g(20, y1); }
    g(0, 'ENDBLK'); g(8, '0');
  }
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const lay = () => layers[Math.floor(R() * layers.length)][0];
  const lts = ['BYLAYER', 'BYLAYER', 'DASHED', 'DOT', 'CENTER', 'CONTINUOUS', ''];
  const common = () => {
    g(8, lay());
    const lt = lts[Math.floor(R() * lts.length)]; if (lt) g(6, lt);
    if (R() < 0.3) g(62, 1 + Math.floor(R() * 7));
    if (R() < 0.3) g(370, [0, 13, 25, 50, 100, 211, -1, -3][Math.floor(R() * 8)]);
    if (R() < 0.2) g(48, [0.5, 2, 10][Math.floor(R() * 3)]);
    if (R() < 0.1) g(440, 0x02000000 + Math.floor(R() * 255));
  };
  const P = () => (R() * 2000 - 1000).toFixed(3);
  for (let i = 0; i < n; i++) {
    const t = R();
    if (t < 0.25) {   // つながった線 (破線の位相が続く)
      const len = 2 + Math.floor(R() * 6);
      let x = R() * 2000 - 1000, y = R() * 2000 - 1000;
      const lt = R() < 0.5 ? 'DASHED' : 'BYLAYER', ln = lay();
      for (let j = 0; j < len; j++) {
        const nx = x + (R() * 40 - 20), ny = y + (R() * 40 - 20);
        g(0, 'LINE'); g(8, ln); g(6, lt); g(10, x); g(20, y); g(11, nx); g(21, ny);
        x = nx; y = ny;
      }
    } else if (t < 0.35) { g(0, 'LINE'); common(); g(10, P()); g(20, P()); g(11, P()); g(21, P()); }
    else if (t < 0.45) { g(0, 'CIRCLE'); common(); g(10, P()); g(20, P()); g(40, (R() * 100).toFixed(3)); }
    else if (t < 0.6) {
      g(0, 'ARC'); common(); g(10, P()); g(20, P()); g(40, (R() * 100).toFixed(3)); g(50, (R() * 720 - 360).toFixed(2)); g(51, (R() * 720 - 360).toFixed(2));
      if (R() < 0.2) { g(210, 0); g(220, 0); g(230, -1); }
    } else if (t < 0.75) {
      g(0, 'LWPOLYLINE'); common();
      const m = 2 + Math.floor(R() * 12), closed = R() < 0.4;
      g(90, m); g(70, (closed ? 1 : 0) | (R() < 0.5 ? 128 : 0));
      let x = R() * 2000 - 1000, y = R() * 2000 - 1000;
      const tiny = R() < 0.3;
      for (let j = 0; j < m; j++) {
        g(10, x.toFixed(4)); g(20, y.toFixed(4));
        if (R() < 0.3) g(42, (R() * 4 - 2).toFixed(3));
        const step = tiny ? 0.05 : 60;
        x += R() * step - step / 2; y += R() * step - step / 2;
      }
    } else if (t < 0.82) {
      g(0, 'SOLID'); common();
      g(10, P()); g(20, P()); g(11, P()); g(21, P()); g(12, P()); g(22, P()); if (R() < 0.7) { g(13, P()); g(23, P()); }
    } else if (t < 0.9) {
      // 【変更 0.10842】文字: 回転・幅の比・斜体・揃え (両端揃え・フィットも)・鏡像・全角の字・下線 (%%u)
      g(0, 'TEXT'); common(); g(10, P()); g(20, P()); g(40, (1 + R() * 20).toFixed(2));
      const words = ['T' + i, '測点 No.' + i, 'ＡＢＣ　' + i, '%%uUL' + i, 'Ø' + i + '𠮷'];
      g(1, words[Math.floor(R() * words.length)]);
      if (R() < 0.4) g(50, (R() * 360).toFixed(2));
      if (R() < 0.3) g(41, (0.5 + R()).toFixed(2));
      if (R() < 0.2) g(51, (R() * 30 - 15).toFixed(1));
      if (R() < 0.15) g(71, [2, 4, 6][Math.floor(R() * 3)]);
      if (R() < 0.5) { g(72, Math.floor(R() * 6)); g(73, Math.floor(R() * 4)); g(11, P()); g(21, P()); }
    }
    else if (t < 0.93) {
      // 【変更 0.10841】楕円の一部 (媒介変数の始め・終わり) も
      const part = R() < 0.4;
      g(0, 'ELLIPSE'); common(); g(10, P()); g(20, P()); g(11, (R() * 100 - 50).toFixed(2)); g(21, (R() * 100 - 50).toFixed(2)); g(40, (0.1 + R() * 0.9).toFixed(3));
      g(41, part ? (R() * 6).toFixed(3) : 0); g(42, part ? (R() * 12 - 3).toFixed(3) : 6.283185307179586);
    } else if (t < 0.955) {
      // 【追加 0.10841】スプライン (3 次・制御点とノット、閉じたものも)
      const m = 4 + Math.floor(R() * 6), closed = R() < 0.3;
      g(0, 'SPLINE'); common(); g(70, closed ? 1 : 0); g(71, 3); g(72, m + 4); g(73, m);
      for (let j = 0; j < m + 4; j++) g(40, j < 4 ? 0 : j >= m ? m - 3 : j - 3);
      let x = R() * 2000 - 1000, y = R() * 2000 - 1000;
      for (let j = 0; j < m; j++) { g(10, x.toFixed(3)); g(20, y.toFixed(3)); x += R() * 80 - 40; y += R() * 80 - 40; }
    } else if (t < 0.965) {
      // 【追加 0.10841】XLINE・RAY
      g(0, R() < 0.5 ? 'XLINE' : 'RAY'); common(); g(10, P()); g(20, P()); g(11, (R() * 2 - 1).toFixed(3)); g(21, (R() * 2 - 1).toFixed(3));
    }
    else if (t < 0.96) { g(0, 'POINT'); common(); g(10, P()); g(20, P()); }
    else if (t < 0.97) {
      // 【追加 0.10845】ハッチング: 塗り (SOLID)・1 組の実線の模様・島のある輪・方式 (75)・2 組で破線の模様 (JS で描く)
      const kind = Math.floor(R() * 4), solid = kind === 0;
      const x = R() * 1600 - 800, y = R() * 1600 - 800, w = 20 + R() * 300, h = 20 + R() * 300, isl = R() < 0.5;
      g(0, 'HATCH'); common(); g(10, 0); g(20, 0); g(30, 0); g(210, 0); g(220, 0); g(230, 1); g(2, solid ? 'SOLID' : 'ANSI31'); g(70, solid ? 1 : 0); g(71, 0);
      g(91, isl ? 2 : 1);
      const tbox = isl && R() < 0.4, grad = solid && R() < 0.6;   // 【追加 0.12201】文字の枠の島 (92 の 8、75 = 0)・グラデーション
      const loop = (a: number, b: number, c: number, d: number, fl = 2) => { g(92, fl); g(72, 0); g(73, 1); g(93, 4); g(10, a); g(20, b); g(10, c); g(20, b); g(10, c); g(20, d); g(10, a); g(20, d); g(97, 0); };
      loop(x, y, x + w, y + h);
      if (isl) loop(x + w * 0.3, y + h * 0.3, x + w * 0.6, y + h * 0.6, tbox ? 2 | 8 : 2);
      g(75, tbox ? 0 : Math.floor(R() * 3)); g(76, 1);
      if (!solid) {
        const ang = (R() * 180).toFixed(1), sp = (R() < 0.2 ? 0.01 : 1 + R() * 20).toFixed(3);
        g(52, ang); g(41, sp); g(77, 0);
        if (kind === 3) { g(78, 2); g(53, ang); g(43, 0); g(44, 0); g(45, 0); g(46, sp); g(79, 2); g(49, 3); g(49, -1); g(53, 90); g(43, 0); g(44, 0); g(45, 0); g(46, sp); g(79, 0); }
        else { g(78, 1); g(53, ang); g(43, 0); g(44, 0); g(45, 0); g(46, sp); g(79, 0); }
      }
      g(98, 0);
      if (grad) {
        const names = ['LINEAR', 'CYLINDER', 'SPHERICAL', 'HEMISPHERICAL', 'CURVED', 'INVLINEAR', 'INVCYLINDER'];
        g(450, 1); g(451, 0); g(452, R() < 0.5 ? 0 : 1); g(460, (R() * 6.28).toFixed(3)); g(461, R() < 0.5 ? 0 : 1); g(462, 1); g(463, 0); g(470, names[Math.floor(R() * names.length)]);
        g(453, 2); g(463, 0); g(63, 5); g(421, 0xff0000); g(463, 1); g(63, 3); g(421, 0x00ff00);
      }
    }
    else if (t < 0.98) {
      // 【追加 0.10844】寸法 (*D0〜*D5 はブロック、*D6・*D7 は無いので測った点から描く)
      // 【変更 0.11022】ブロックの無い寸法の種類 (直線・平行・直径・半径・角度)・向き・文字・文字の角度も
      g(0, 'DIMENSION'); common(); g(2, '*D' + Math.floor(R() * 8)); g(10, P()); g(20, P()); g(11, P()); g(21, P()); g(70, 32 + [0, 1, 2, 3, 4][Math.floor(R() * 5)]);
      g(1, R() < 0.6 ? (R() * 1000).toFixed(1) : '');
      if (R() < 0.4) g(50, (R() * 360).toFixed(1));
      if (R() < 0.4) g(53, (R() * 400 - 200).toFixed(1));
      g(13, P()); g(23, P()); g(14, P()); g(24, P());
    }
    else {
      // 【追加 0.10843】複数行の文字: 字ごとの色・高さ・幅・斜体・書体・太字・斜字・下線・上線・取り消し線・タブ・折り返し・付け位置・回転
      //   (積み上げ \\S と字間 \\T は JS で描く)
      const parts = ['\\C1;赤い字', '\\H2x;大きな字', '\\Lunder\\l', '\\Oover\\o', '\\Kstrike\\k', '\\fArial|b1|i1;bold italic', '\\Q15;oblique',
        '\\W0.7;narrow', '\\c16711680;rgb', '\\C256;bylayer', '\\fMS Gothic|b0|i0;ゴシック', 'tab\tafter', '長い文の折り返しを試す長い文の折り返し', '\\T1.5;track', '\\S1/2;'];
      let txt = 'M' + i;
      const m = 1 + Math.floor(R() * 5);
      for (let j = 0; j < m; j++) txt += (R() < 0.4 ? '\\P' : ' ') + parts[Math.floor(R() * parts.length)];
      g(0, 'MTEXT'); common(); g(10, P()); g(20, P()); g(40, (1 + R() * 20).toFixed(2));
      if (R() < 0.6) g(41, (20 + R() * 200).toFixed(2));
      g(71, 1 + Math.floor(R() * 9));
      if (R() < 0.4) g(50, (R() * 360).toFixed(2));
      if (R() < 0.15) g(230, -1);
      g(1, txt);
    }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return o.join('\n') + '\n';
}

