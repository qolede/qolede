// 【追加 0.529】パッチの台帳。同梱ライブラリのソース文字列を書き換える所を、ここに宣言する。
//   ・実行時の書き換えは、このモジュールの関数だけが行う。ほかの場所でライブラリの文字列を書き換えない
//     (tests/unit/lib-patches.test.ts が、台帳の外の書き換えを見張る)。
//   ・ビルド時の書き換え (BUILD_PATCHES) は tools/ooxml-pack.mjs がこの宣言のとおりに行い、数が合わなければ出力せずに止まる。
//   ・置換の結果は 0.528 までと同じ。変えたのは、数が合わないときに無言で進まないことだけ。
// tools/ から node でそのまま読むので、TypeScript にせず .mjs にしている。
// ほかの分野を import しない (Worker のバンドルからも読む)。
//
// 【注記】OoxmlLib.DIR (qolede-ooxml-0.92.2.claudecode/) は、埋め込みが無いときだけ読みに行く先の名前。配る HTML は埋め込み
// (実体は下の OOXML.version) を使うので読まない。【変更 0.762】0.761 までは qolede-ooxml-0.88.0.claudecode/ のままで同梱の版と食い違っていた
// (レビュー指摘 F2) ので、同梱の版に合わせた。0.828 で 0.90.0 に、0.949 で 0.91.0 に、0.976 で 0.91.1 に、0.1166 で 0.91.2 に、0.14241 で 0.92.0 に、その後 0.92.1・0.92.2 に合わせた。その名前のフォルダは電子成果品ビューワーのフォルダには無い (0.88.0 のフォルダだけがある)。

export const OOXML = { name: '@silurus/ooxml', legacy: '@silurus/ooxml-legacy-office', odf: '@silurus/ooxml-opendocument', version: '0.92.2' };   // 【変更 0.1115】odf を足した (版は 3 つとも同じでなければ読めない)
// 【追加 0.14241】グラフを描く部品だけは 0.91.2 のものを使う (tools/ooxml-pack.mjs の --charts)。グラフを Excel に合わせた直し (CHART_CLIP・CHART_TITLE) は
// この版の描き手に当てるもので、0.92.0 は描き手を作り替えたため当たらない。entry は描き手の入口 (名前の頭)、roots は本体が名前で読む部品、
// replaced は今の版のうち使わなくなれば入れない部品 (名前の頭)
export const CHART_ENGINE = { name: '@silurus/ooxml', version: '0.91.2', entry: 'classic-chart-module-', roots: ['chart-ex.mjs', 'three-d.mjs', 'region-map.mjs'], replaced: ['renderer-', 'plot-area-frame-', 'material-color-'] };
// 【追加 0.14291】.ppt の読みだけは 0.91.2 のものを使う (tools/ooxml-pack.mjs の --legacy-prev)。0.92.0 の読みは、0.91.2 が断って
// 予備の読み取りに回していたファイルの一部を受け付け、模様・画像の地や中心から広がる色の変化などが抜けて表示された。.doc と .xls は 0.92.0
export const LEGACY_PREV = { name: '@silurus/ooxml-legacy-office', version: '0.91.2', formats: ['ppt'] };
// 【削除 0.1481】EZJWW (ezjww 0.7.14 の WASM と接続部)。JWC は TypeScript の読み取り (src/cad-engine/jwc.ts) になった
export const WEBIFC = { name: 'web-ifc', version: '0.0.81' };   // 【追加 0.590】
export const JXL_RS = { name: 'jxl', version: '0.8.0' };   // 【変更 0.1018】JPEG XL の復号 (rust/jxl で WASM にする。版は rust/Cargo.lock)。jxl-rs (crate 名は jxl)。公開版の 0.8.0 の後のコミット 468ea68 (rust/jxl/Cargo.toml の rev)。前は jxl-oxide 0.12.6、さらに前は @jsquash/jxl 1.3.0
export const JXRLIB_WASM = { name: '@kreijstal/jxrlib-wasm', version: '1.1.0-build.1' };   // 【追加 0.736】JPEG XR の復号 (jxrlib 1.1)。接続部は書き換えない
// 【削除 0.1503】LIBJPEG_TURBO (@cornerstonejs/codec-libjpeg-turbo-8bit の版)。JPEG の予備は TypeScript の復号 (app/formats/image/jpeg-decode.ts) になった
// 【削除 0.12071】OPENJPEG (@cornerstonejs/codec-openjpeg の版)。大きな JPEG 2000 の縮めた復号は rust/jpx (rusty_jpx) にした
// 【削除 0.10771】MEDIABUNNY_AC3 (@mediabunny/ac3 1.66.8)。AVCHD の音 (AC-3) の復号は FFmpeg の部品 (rust/ffmpeg) に替えた
export const OCCT = { name: '@sunbox/occt-import-js', version: '0.0.29' };   // 【追加 0.756】STEP・IGES・BREP。【変更 0.1127】OCCT 8.0 のフォーク (0.1126 までは本家 occt-import-js 0.0.23)。ES モジュールの形を tools/occt-pack.mjs がクラシックに直す
export const IFCOPENSHELL = { name: '@ifcopenshell/wasm', version: '0.9.0' };   // 【追加 0.1128】web-ifc で形が取れなかった IFC の物だけを取り直す予備 (形の計算は manifold)。ES モジュールの形と new Function を tools/ios-pack.mjs が直す
// 【削除 0.10758】PPTJS (@file-viewer/ppt 1.0.2)・WEBPPT (@web-ppt/core 0.9.0-beta.6)。.ppt の予備の読み取りは自前の rust/ppt になった
export const DOCJS = { name: '@file-viewer/doc', version: '3.4.5' };   // 【変更 oss-update-1230】3.4.3 から。【変更 0.12041】3.4.2 から。【変更 0.5762】3.4.0 から。【変更 0.1695】3.3.7 から。【追加 0.1085】Word 97-2003 (.doc) の 3 番目の予備の読み取り。書き換えない (Vite で 1 つにまとめるだけ)

// ---- 実行時の書き換え ----
// 文書の中のリンクで開いてよい先を絞る (理由は OoxmlLib.guardLinks の注釈)
export const LINK_GUARD = {
  // 【変更 0.828】0.90.0 で対象の関数が hyperlink-*.js に移り、変数の名前も変わった (中身は同じ: スキームが無ければ通す → 許す一覧にあるときだけ通す)
  // 【変更 0.949】0.91.0 で部品の本文が詰めて書かれる (空白なし) ようになり、引数の名前も n から n1 に変わった (中身は同じ)
  id: 'ooxml-link-guard', lib: OOXML, part: 'hyperlink-BOJHX05H.js',
  find: 'return i===null||r.includes(i)?n1:null}',
  replace: 'return i!==null&&r.includes(i)?n1:null}',
  expected: 1,
  onMismatch: '実行時に例外 (部品を読まない)。埋め込みは試験と tools/ooxml-pack.mjs が先に確かめる',
};

// 【追加 0.1106】数式の部品 (math.mjs) が数式の描き手 (mathjax-stix2.js、クラシックなスクリプト) の置き場を、自分の URL からの相対で求める所。
// 部品は Blob URL で読むので相対の URL は作れず (new URL が例外)、読み込んだだけで止まる。同梱の描き手の Blob URL を、使うときに作る形にする
export const MATH_ENGINE_URL = {
  id: 'ooxml-math-engine-url', lib: OOXML, part: 'math.mjs',
  find: 'new URL("mathjax-stix2.js",import.meta.url).href',
  replace: 'self.QdOoxmlUrl("mathjax-stix2.js")',
  expected: 1,
  onMismatch: '実行時に例外 (数式の部品を読まない。文書は数式なしで描く)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13091】描き手の表に無い内蔵の表示形式の番号 (日本語の時刻と日付 32〜36。分数 12・13 は 0.92.0 の表にある) に書式記号を渡す。文書が自分の書式記号を持つ番号はそのまま
export const BUILTIN_NUMFMT = {
  id: 'ooxml-builtin-numfmt', lib: OOXML, part: 'number-format-BJGY5k2j.js',
  find: 'function ve(e,t,n,r,i,o,s){',
  replace: 'function ve(e,t,n,r,i,o,s){n||(n={32:\'h"時"mm"分"\',33:\'h"時"mm"分"ss"秒"\',34:\'yyyy"年"m"月"\',35:\'m"月"d"日"\',36:"[$-411]ge.m.d"}[t]||n);',
  expected: 1,
  onMismatch: '実行時に例外 (Excel の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.14241】下揃えのセルの取り消し線は、下の端から字の大きさの半分の所 (字の中ほど) に引く (元は 0.35 で、下線の高さに見えた)。
// セルの全体の書式と、書式の混ざった字の 2 か所
export const XLSX_STRIKE = {
  id: 'ooxml-xlsx-strike', lib: OOXML, part: 'renderer-IkHqvuGb.js',
  find: '(下の edits の 2 か所)', replace: '(下の edits)',
  edits: [
    { find: 'e==="bottom"?{underline:t+1,strike:t-Math.round(n*.35)}', replace: 'e==="bottom"?{underline:t+1,strike:t-Math.round(n*.5)}' },
    { find: 'c+H-2-Math.round(_*.35))+s', replace: 'c+H-2-Math.round(_*.5))+s' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (Excel の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13191】時刻の「分」と秒の丸めを Excel に合わせる。m・mm は、前の日時の記号が h か、後の日時の記号が s なら分 (間の字は数えない)。
// 元は h"時"mm"分" の mm が月になる (13:36 が「13時03分」)。秒の小数を出さない書式は秒に四捨五入する (元は切り捨て)
// 【変更】分と月の見分けは 0.92.2 が直したので、ここは秒の丸めだけ (グラフの描き手の CHART_TIME_FORMAT は両方を当てる)
export const TIME_FORMAT = {
  id: 'ooxml-time-format', lib: OOXML, part: 'chart-number-format-DugTy9d_.js',
  find: '(下の edits の 2 か所)', replace: '(下の edits)',
  edits: [
    { find: 'f=10**(3-(u||3)),', replace: 'f=10**(3-u),' },
    { find: 'h=c(u&&(!d||o(m,r))?m:e,r)', replace: 'h=c(!d||o(m,r)?m:e,r)' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (Excel の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13231】日付の表示を Excel に合わせる。1900 年起点の 1 未満の値は 1900/1/0 (元は 1899/12/31)。
// 地域の指定の無い書式の mmm・mmmm は Excel と同じ英語の月名 (元は画面の言語で「3月」)。TIME_FORMAT の後に当てる
export const DATE_FORMAT = {
  id: 'ooxml-date-format', lib: OOXML, part: 'chart-number-format-DugTy9d_.js',
  find: '(下の edits の 8 か所)', replace: '(下の edits)',
  edits: [
    { find: '_=h.getUTCFullYear(),v=h.getUTCMonth()+1,y=h.getUTCDate(),b=h.getUTCDay(),',
      replace: 'z1=!r&&d?Math.floor(o(m,r)?m:e):-1,z0=z1===0,_=z0?1900:h.getUTCFullYear(),v=z0?1:h.getUTCMonth()+1,y=z0?0:h.getUTCDate(),b=z1>=0?(z1+6)%7:h.getUTCDay(),' },
    { find: 'e===3?j+=O().shortMonths[v-1]:', replace: 'e===3?j+=T?O().shortMonths[v-1]:"JanFebMarAprMayJunJulAugSepOctNovDec".substr(3*v-3,3):' },
    { find: 'e===4?j+=O().longMonths[v-1]:', replace: 'e===4?j+=T?O().longMonths[v-1]:["January","February","March","April","May","June","July","August","September","October","November","December"][v-1]:' },
    // 【追加 0.13251】地域の指定の無い ddd・dddd は英語の曜日 (aaa・aaaa は変えない)。【変更 0.13261】日本語の地域の指定 (411・ja-…) があれば日本語
    { find: 'e===3?j+=O().shortWeekdays[b]:j+=O().longWeekdays[b]', replace: 'e===3?j+=/\\[\\$[^\\]-]*-(ja(-[\\w-]+)?|[0-9a-f]*411)\\]/i.test(n)?ee[b]:T?O().shortWeekdays[b]:"SunMonTueWedThuFriSat".substr(3*b,3):j+=/\\[\\$[^\\]-]*-(ja(-[\\w-]+)?|[0-9a-f]*411)\\]/i.test(n)?F[b]:T?O().longWeekdays[b]:["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][b]' },
    // 【追加 0.13251】和暦の 1900/1/0 は明治 33 年 (1899 年の日付として数えない)
    { find: 'A=()=>k??=te(h),', replace: 'A=()=>k??=te(z0?new Date(Date.UTC(1900,0,1)):h),' },
    // 【追加 0.13251】[$-F800] の長い日付の 1900/1/0 (1900/1/6 は土曜。日の数だけを 0 にする)
    { find: 'return d?B(T.system,i).format(h):"#"', replace: 'return d?z1>=0&&z1<61&&T.system==="longDate"?B(T.system,i).formatToParts(z0?Date.UTC(1900,0,6):h).map(x=>z0&&x.type==="day"?"0":x.type==="weekday"?B(T.system,i).formatToParts(Date.UTC(2000,0,2+b)).find(y=>y.type==="weekday").value:x.value).join(""):B(T.system,i).format(h):"#"' },
    // 【追加 0.13261】r は和暦の年 (2 桁)、rr は元号と年。日本語か地域の指定の無い書式
    { find: 'if(E){let t=A();j+=(e>=2?t.long:"")', replace: 'if(E||!T||/^ja/i.test(T.tag??"")){let t=A();j+=(e>=2?t.long:"")' },
    // 【追加 0.13251】内蔵の番号 14・22 の 1900/1/0
    { find: 'K.set(i,a)),a.format(c(e,n))}', replace: 'K.set(i,a)),!n&&Math.floor(e)===0?a.formatToParts(Date.UTC(1900,0,1)).map(x=>x.type==="day"?"0":x.value).join(""):a.format(c(e,n))}' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (Excel の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.14241】グラフの描き手 (CHART_ENGINE) が使う 0.91.2 の書式の部品にも、TIME_FORMAT・DATE_FORMAT と同じ直しを当てる
export const CHART_TIME_FORMAT = {
  id: 'ooxml-time-format-chart', lib: OOXML, part: 'chart-number-format-DYP7RY6L.js',
  find: '(下の edits の 3 か所)', replace: '(下の edits)',
  edits: [
    { find: String.raw`let n=t.slice(M).replace(/\[[^\]]*\]/g,"");if(F||/^:s/i.test(n))`,
      replace: String.raw`let n=t.slice(M),qd=q=>q.replace(/"[^"]*"?|[\\_*].|\[(?!(?:h+|m+|s+)\])[^\]]*\]|am\/pm|a\/p/gi,"");if(e<3&&(/h[^ymdhsgera]*$/i.test(qd(t.slice(0,M-e)))||/^[^ymdhsgera]*s/i.test(qd(n))))` },
    { find: 'f=10**(3-(u||3)),', replace: 'f=10**(3-u),' },
    { find: 'h=c(u&&(!d||o(m,r))?m:e,r)', replace: 'h=c(!d||o(m,r)?m:e,r)' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (グラフの書式の部品を読まない)。埋め込みは試験が先に確かめる',
};
export const CHART_DATE_FORMAT = {
  id: 'ooxml-date-format-chart', lib: OOXML, part: 'chart-number-format-DYP7RY6L.js',
  find: '(下の edits の 8 か所)', replace: '(下の edits)',
  edits: [
    { find: '_=h.getUTCFullYear(),v=h.getUTCMonth()+1,y=h.getUTCDate(),b=h.getUTCDay(),',
      replace: 'z1=!r&&d?Math.floor(o(m,r)?m:e):-1,z0=z1===0,_=z0?1900:h.getUTCFullYear(),v=z0?1:h.getUTCMonth()+1,y=z0?0:h.getUTCDate(),b=z1>=0?(z1+6)%7:h.getUTCDay(),' },
    { find: 'e===3?j+=O().shortMonths[v-1]:', replace: 'e===3?j+=T?O().shortMonths[v-1]:"JanFebMarAprMayJunJulAugSepOctNovDec".substr(3*v-3,3):' },
    { find: 'e===4?j+=O().longMonths[v-1]:', replace: 'e===4?j+=T?O().longMonths[v-1]:["January","February","March","April","May","June","July","August","September","October","November","December"][v-1]:' },
    // 【追加 0.13251】地域の指定の無い ddd・dddd は英語の曜日 (aaa・aaaa は変えない)。【変更 0.13261】日本語の地域の指定 (411・ja-…) があれば日本語
    { find: 'e===3?j+=O().shortWeekdays[b]:j+=O().longWeekdays[b]', replace: 'e===3?j+=/\\[\\$[^\\]-]*-(ja(-[\\w-]+)?|[0-9a-f]*411)\\]/i.test(t)?N[b]:T?O().shortWeekdays[b]:"SunMonTueWedThuFriSat".substr(3*b,3):j+=/\\[\\$[^\\]-]*-(ja(-[\\w-]+)?|[0-9a-f]*411)\\]/i.test(t)?P[b]:T?O().longWeekdays[b]:["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][b]' },
    // 【追加 0.13251】和暦の 1900/1/0 は明治 33 年 (1899 年の日付として数えない)
    { find: 'A=()=>k??=ee(h),', replace: 'A=()=>k??=ee(z0?new Date(Date.UTC(1900,0,1)):h),' },
    // 【追加 0.13251】[$-F800] の長い日付の 1900/1/0 (1900/1/6 は土曜。日の数だけを 0 にする)
    { find: 'return d?H(T.system,i).format(h):"#"', replace: 'return d?z1>=0&&z1<61&&T.system==="longDate"?H(T.system,i).formatToParts(z0?Date.UTC(1900,0,6):h).map(x=>z0&&x.type==="day"?"0":x.type==="weekday"?H(T.system,i).formatToParts(Date.UTC(2000,0,2+b)).find(y=>y.type==="weekday").value:x.value).join(""):H(T.system,i).format(h):"#"' },
    // 【追加 0.13261】r は和暦の年 (2 桁)、rr は元号と年。日本語か地域の指定の無い書式
    { find: 'if(E){let t=A();j+=(e>=2?t.long:"")', replace: 'if(E||!T||/^ja/i.test(T.tag??"")){let t=A();j+=(e>=2?t.long:"")' },
    // 【追加 0.13251】内蔵の番号 14・22 の 1900/1/0
    { find: 'q.set(i,a)),a.format(c(e,t))}', replace: 'q.set(i,a)),!t&&Math.floor(e)===0?a.formatToParts(Date.UTC(1900,0,1)).map(x=>x.type==="day"?"0":x.value).join(""):a.format(c(e,t))}' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (グラフの書式の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13631】折れ線・散布図の線は、Excel と同じようにプロットの枠で切る (元は最小・最大の外の値の線が表題や上のグラフに重なる)。
// 端の値の印と太い線が欠けないように、切る枠は 2 pt 広げ、中心が枠の外の値の印は描かない。
// 対象は折れ線・複合グラフの線・面グラフに重ねた線・散布図 (棒・株価・レーダーは変えない)
export const CHART_CLIP = {
  id: 'ooxml-chart-clip', lib: OOXML, part: 'renderer-D0BxVZ_N.js',
  find: '(下の edits の 73 項目)', replace: '(下の edits)',
  edits: [
    // 【追加 0.14581】円・ドーナツの扇を反時計回りに並べる指定 (counterClockwise。ODF の読みが付ける。ODF 1.4 Part 3 19.15.1 の既定) に
    // 従う。0.91.2 の描き手はこの指定を見ないので、扇・系列名などの札・引き出し線の角度を逆向きに進める。Excel などの図には指定が無い
    { find: 'if(!(p>0))continue;let m=yt(t,o,n,f)', replace: 'if(!(p>0))continue;t.counterClockwise&&(d-=p);let m=yt(t,o,n,f)' },
    { find: 'd+=p}}', replace: 't.counterClockwise||(d+=p)}}' },
    { find: 'let j=a[d]/o*Math.PI*2,M=A+j/2;if(A+=j,', replace: 'let j=a[d]/o*Math.PI*2;t.counterClockwise&&(A-=j);let M=A+j/2;if(t.counterClockwise||(A+=j),' },
    { find: 'let v=a[d]/o*Math.PI*2,E=P+v/2;if(P+=v,', replace: 'let v=a[d]/o*Math.PI*2;t.counterClockwise&&(P-=v);let E=P+v/2;if(t.counterClockwise||(P+=v),' },
    // 【追加 0.13821】円グラフのプロットの塗りがグラフの枠の線にかからないように、枠の内側に縮める
    { find: "Kn(e,t,b,S,C,w,i,a);let T=_.center.cx", replace: "Kn(e,t,Math.max(b,o+2*i),Math.max(S,s+2*i),Math.min(b+C,o+c-2*i)-Math.max(b,o+2*i),Math.min(S+w,s+l-2*i)-Math.max(S,s+2*i),i,a);let T=_.center.cx" },
    // 折れ線グラフ: 線と印
    { find: 'Xe(t,c)?ye(e,t,f,D,T,!1,b,Nt,r,k,i):Ut(', replace: 'e.save(),e.beginPath(),e.rect(k.x-2*r,k.y-2*r,k.w+4*r,k.h+4*r),e.clip(),Xe(t,c)?ye(e,t,f,D,T,!1,b,Nt,r,k,i):Ut(' },
    { find: 'E(e,t,T));e.stroke()}});let A=e=>O(c,e);', replace: 'E(e,t,T));e.stroke()}}),e.restore();let A=e=>O(c,e);' },
    { find: 'let a=O(c,n);if(N){let o=y.get(n);', replace: 'let a=O(c,n);if(N&&!(w(a)<k.y-1||w(a)>k.y+k.h+1)){let o=y.get(n);' },
    // 複合グラフの線: 元は日付の軸のときだけ切っていた
    { find: 'g=Er!=null&&!s;g&&(e.save(),e.beginPath(),e.rect(Z,Q,Rr,$),e.clip());', replace: 'g=!0;g&&(e.save(),e.beginPath(),e.rect(Z-2*r,Q-2*r,Rr+4*r,$+4*r),e.clip());' },
    { find: 'c=jn(p,s,"circle",O);if(c!=="none")', replace: 'c=jn(p,s,"circle",O);if(c!=="none"&&!(o<Q-1||o>Q+$+1))' },
    // 散布図: 線と印 (バブルは変えない)
    { find: 'for(let{series:n,seriesIndex:o,fallbackColor:m,cats:h}of S){let g=p==="marker"&&Rn(n)', replace: 'const qd=[s-1,s+l+1,c-1,c+u+1];e.save(),e.beginPath(),e.rect(s-2*d,c-2*d,l+4*d,u+4*d),e.clip();for(let{series:n,seriesIndex:o,fallbackColor:m,cats:h}of S){let g=p==="marker"&&Rn(n)' },
    { find: '}}}for(let{series:n,seriesIndex:o,fallbackColor:s,cats:c,pointOverrides:l}of S){', replace: '}}}e.restore();for(let{series:n,seriesIndex:o,fallbackColor:s,cats:c,pointOverrides:l}of S){' },
    { find: 'let h=la(c,p,r);if(h==null)continue;let g=l.get(p),', replace: 'let h=la(c,p,r);if(h==null)continue;if(!f&&(i(h)<qd[0]||i(h)>qd[1]||a(m)<qd[2]||a(m)>qd[3]))continue;let g=l.get(p),' },
    // 【追加 0.13661】値が枠の外の点の誤差の線は描かない (印が無くなり、線だけが表題や軸の下に残った。Excel は出さない)。枠の中の点は変えない
    { find: 'for(let n of f.errBars??[])fa(e,f,rr(t,n),p,Dt,w,A,b);', replace: 'for(let n of f.errBars??[])fa(e,{...f,values:f.values.map((z,q)=>w(A(q))<k.y-1||w(A(q))>k.y+k.h+1?null:z)},rr(t,n),p,Dt,w,A,b);' },
    { find: 'fa(e,p,rr(t,n),Math.min(c,p.values.length),u,v,y,g)', replace: 'fa(e,{...p,values:p.values.map((z,q)=>v(y(q))<Q-1||v(y(q))>Q+$+1?null:z)},rr(t,n),Math.min(c,p.values.length),u,v,y,g)' },
    { find: 'for(let n of f.errBars??[])fa(e,f,rr(t,n),p,ft,y,b,v);', replace: 'for(let n of f.errBars??[])fa(e,{...f,values:f.values.map((z,q)=>y(b(q))<Y-1||y(b(q))>Y+rt+1?null:z)},rr(t,n),p,ft,y,b,v);' },
    { find: 'for(let n of c.errBars??[])fa(e,c,rr(t,n),p,ft,y,C,_);', replace: 'for(let n of c.errBars??[])fa(e,{...c,values:c.values.map((z,q)=>y(C(q))<Y-1||y(C(q))>Y+rt+1?null:z)},rr(t,n),p,ft,y,C,_);' },
    { find: 'for(let{series:n,fallbackColor:o,cats:s}of S)for(let c of n.errBars??[])da(e,n,rr(t,c),s,r,i,a,o);', replace: 'const qe=[s-1,s+l+1,c-1,c+u+1];for(let{series:n,fallbackColor:o,cats:s}of S)for(let c of n.errBars??[])da(e,{...n,values:n.values.map((z,q)=>{const x=la(s,q,r);return z!=null&&x!=null&&(i(x)<qe[0]||i(x)>qe[1]||a(z)<qe[2]||a(z)>qe[3])?null:z})},rr(t,c),s,r,i,a,o);' },
    // 面グラフに重ねた線
    { find: 'b?ye(e,t,c,S,c.smooth===!0,!1,g,Math.max(1,2.25*r),r,{x:J,y:Y,w:X,h:rt},i):Ut(', replace: 'e.save(),e.beginPath(),e.rect(J-2*r,Y-2*r,X+4*r,rt+4*r),e.clip(),b?ye(e,t,c,S,c.smooth===!0,!1,g,Math.max(1,2.25*r),r,{x:J,y:Y,w:X,h:rt},i):Ut(' },
    { find: 'E(e,t,c.smooth===!0);e.stroke()}});let C=e=>c.values[e]??0;', replace: 'E(e,t,c.smooth===!0);e.stroke()}}),e.restore();let C=e=>c.values[e]??0;' },
    { find: 's=jn(c,o,"circle",w);s!=="none"&&gi(', replace: 's=jn(c,o,"circle",w);s!=="none"&&!(y(a)<Y-1||y(a)>Y+rt+1)&&gi(' },
    // 【追加 0.13701】値が枠の外の点の値の札は出さない (印と線が無くなり、数だけが軸の近くに残った。Excel は出さない)。枠の中の点の札は変えない
    { find: 'ba(e,f,u,p,Dt,w,A,X,r', replace: 'ba(e,{...f,sourceHidden:Array.from({length:p},(z,q)=>f.sourceHidden?.[q]===!0||w(A(q))<k.y-1||w(A(q))>k.y+k.h+1)},u,p,Dt,w,A,X,r' },
    { find: 'f.values[n]==null&&j!=="zero")continue;let r=O(c,n),i=H(', replace: 'f.values[n]==null&&j!=="zero")continue;let r=O(c,n);if(w(r)<k.y-1||w(r)>k.y+k.h+1)continue;let i=H(' },
    { find: 'let c=p.values[s];if(c==null||!pa(t,c,Nr.max))continue;', replace: 'let c=p.values[s];if(c==null||!pa(t,c,(Nr&&H&&ve(p)?Nr:Mr).max))continue;if(v(y(s))<Q-1||v(y(s))>Q+$+1)continue;' },
    // 【追加 0.13731】複合グラフの線の値の札。元は日付の軸で第 2 軸があるときだけ描いていて、ほかの複合グラフの線には札が出なかった (Excel は出す)
    // 【追加 0.13781】値の軸を反転した棒の値の札を、棒の先の側に置く (元は根元の外に出て、項目名に重なった)
    { find: 'p?.manualLayout,R,ga(t,p,r,g,m', replace: 'p?.manualLayout,R!==(Ti(1)<Ti(0)),ga(t,p,r,g,m' },
    { find: 'p?.manualLayout,R,ga(t,p,r,y,h', replace: 'p?.manualLayout,R!==(A(1)>A(0)),ga(t,p,r,y,h' },
    // 【追加 0.13801】項目の軸が 0 の位置に無い図は、0 の目盛線を濃くしない (元は軸を移した後も濃い線が残った。Excel はふつうの目盛線)
    { find: 'let s=Math.abs(n)<bi*1e-9,c=Ot(t,n,Xn);', replace: 'let s=Math.abs(n)<bi*1e-9&&Math.abs(xi)<bi*1e-9,c=Ot(t,n,Xn);' },
    // 【追加 0.13801】縦棒の、目盛りの数字を上端・右端に置く指定 (元は下と左のまま)
    { find: 'e.textAlign=U?"left":"right";let n=i.gapPolicy==="chartex"?Ja(r):t.valAxisFontSizeHpt==null?12:At(Pi);tt(e,c,U?Z+Rr+n:Z-', replace: 'const qdL=t.valAxisTickLabelPos==="high"?t.catAxisOrientation!=="maxMin":t.valAxisTickLabelPos==="low"?t.catAxisOrientation==="maxMin":U;e.textAlign=qdL?"left":"right";let n=i.gapPolicy==="chartex"?Ja(r):t.valAxisFontSizeHpt==null?12:At(Pi);tt(e,c,qdL?Z+Rr+n:Z-' },
    // 【追加 0.13801】値が 0 の棒の札も出す (内側・中央の指定は、大きさ 0 の棒の中に置けず消えた。Excel は軸の上に出す)
    { find: 'negative:p,position:s??"outEnd"}', replace: 'negative:p,position:i===0?"outEnd":s??"outEnd"}' },
    { find: 's&&Nr&&(t.showDataLabels||p.seriesDataLabels||p.dataLabelOverrides?.length)&&h.push(', replace: '(t.showDataLabels||p.seriesDataLabels||p.dataLabelOverrides?.length)&&h.push(' },
    { find: 'i,h?(y(s)-ut(p,s))/g:void 0,H?.displayUnits);', replace: 'i,h?(y(s)-ut(p,s))/g:void 0,H&&ve(p)?H.displayUnits:t.valAxisDisplayUnits);' },
    // 【追加 0.13731】棒の先の外に出す札は描画域で切られ、軸の最大の棒 (と最大に近い棒) の札が見えなかった (Excel は出す)。値が軸の範囲にある棒はグラフの枠で切る
    { find: '{x:Z,y:Q,w:Rr,h:$},{x:o,y:s,w:l,h:d},p?.manualLayout', replace: '!p?.manualLayout&&P>=(f.useSecondaryAxis&&Nr?Nr:Mr).min?{x:o,y:s,w:l,h:d}:{x:Z,y:Q,w:Rr,h:$},{x:o,y:s,w:l,h:d},p?.manualLayout', count: 2 },
    { find: 'ma(e,n,l,r,i,a,u,d,', replace: 'ma(e,f?n:{...n,values:n.values.map((z,q)=>{const x=la(l,q,r);return z!=null&&x!=null&&(i(x)<qd[0]||i(x)>qd[1]||a(z)<qd[2]||a(z)>qd[3])?null:z})},l,r,i,a,u,d,' },
    { find: 'ba(e,c,u,p,ft,y,C,rt,r,t.date1904??!1,!1,', replace: 'ba(e,{...c,sourceHidden:Array.from({length:p},(z,q)=>c.sourceHidden?.[q]===!0||y(C(q))<Y-1||y(C(q))>Y+rt+1)},u,p,ft,y,C,rt,r,t.date1904??!1,!1,' },
    // 【追加 0.13701】.xls の直線の散布図を直線で描く。smooth:0 は XLS_SMOOTH が付ける印 (OOXML の読み手は 0 を出さないので、ほかの形式は変わらない)
    // 元の部品は、マーカーの形の散布図の線を「曲線にする」時にだけ引くので、線を引くかどうかは変えず、曲げるかどうかと、軸の範囲に曲線のふくらみを入れるかどうかだけを変える
    { find: 'b=Oa(n,p,f);if(v||b){', replace: 'b=Oa(n,p,f);if(v||b){n.smooth===0&&(b=!1);' },
    { find: 'Oa(t,a,o)))return null', replace: 't.smooth!==0&&Oa(t,a,o)))return null' },
    // 【追加 0.13741】軸を反転した図は、もう一方の軸と目盛りの数字を反対の側に置く (Excel と同じ。元は元の側に残った)。反転の無い図は変えない
    // 棒・複合 (棒の描く部品)、折れ線、面、散布図の順。値の軸の題名の位置は変えない
    { find: "U=!m&&t.chartexPrimaryAxisRight===!0,", replace: "U=!m&&(t.chartexPrimaryAxisRight===!0||(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null)," },
    { find: "let L=m?{t:0,r:t.valAxisHidden?0:C/2,", replace: "{t.qdTm={v:(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null,c:!1,l:m?F.l:tn+Math.max(_n+E,Kt),b:F.b};let qdN=t.catAxisCrossesAt==null&&(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\")&&(tr>=0||t.catAxisCrosses===\"max\");if(!m&&qdN){t.qdTm.c=!0;let q=t.catAxisTitle?Math.max(0,F.b-10-un):Math.min(F.b-4,Dt*1.6);F.t+=q,F.b-=q}let qdP=t.catAxisTickLabelPos??\"nextTo\";if(!m&&(qdP===\"high\"||qdP===\"low\")&&(qdP===\"high\")!==(t.valAxisOrientation===\"maxMin\")&&!t.catAxisHidden&&!qdN){let q=Math.min(F.b-4,Dt*1.6);F.t+=q,F.b-=q}if(!m&&!U&&!t.valAxisHidden&&(t.valAxisTickLabelPos===\"high\"&&t.catAxisOrientation!==\"maxMin\")){let q=Math.max(0,Math.min(F.l-tn-4,k+14));F.l-=q,F.r+=q}let qdK=qdP===\"nextTo\"?(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\"):(t.valAxisOrientation===\"maxMin\")!==(qdP===\"high\");if(m&&qdK&&!t.catAxisHidden&&(qdP!==\"nextTo\"||qdN)){t.qdTm.c=qdN;let q=Math.max(0,Math.min(F.l-(qdN?tn:_n)-C*(tr<0?3.5:1.5),zn+(qdN?_n:0)));F.l-=q,F.r+=zn+(qdN?_n:0)}if(!m&&(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null)F.l=Math.max(F.l,C);if(m&&(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null){let q=t.valAxisTitle?Math.max(0,F.b-10-un):Math.min(F.b-4,C*1.6);F.t+=q,F.b-=q}}let L=m?{t:0,r:t.valAxisHidden?0:C/2," },
    { find: "R(e,c,r,Q+$+n,ir(Pi))", replace: "R(e,c,r,!H&&(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null?Q-n:Q+$+n,ir(Pi))" },
    { find: "Bi=m?Q+$:Si(xi),Vi=m?Ti(xi):Z,", replace: "Bi=m?Q+$:Si(xi),Vi=m?Ti(xi):Z,qdT=!m&&((t.catAxisTickLabelPos??\"nextTo\")===\"nextTo\"?(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\"):(t.catAxisTickLabelPos===\"high\")!==(t.valAxisOrientation===\"maxMin\")&&t.catAxisTickLabelPos!==\"none\"),qdS=qdT&&(t.catAxisTickLabelPos??\"nextTo\")===\"nextTo\",qdQ=(t.catAxisTickLabelPos??\"nextTo\")===\"nextTo\"?Bi:Q,qdR=m&&(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\")&&Math.abs(Vi-(Z+Rr))<.5,qdH=m&&!H&&(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null," },
    { find: "zi&&gn(e,Z,Q+$,Z+Rr,Q+$,Li,Ri,t.valAxisLineDash)", replace: "zi&&gn(e,Z,qdH?Q:Q+$,Z+Rr,qdH?Q:Q+$,Li,Ri,t.valAxisLineDash)" },
    { find: "We(e,t.valAxisMajorTickMark,\"cat\",Q+$,Ti(n),Li,Ri,!1,", replace: "We(e,t.valAxisMajorTickMark,\"cat\",qdH?Q:Q+$,Ti(n),Li,Ri,qdH," },
    { find: "We(e,t.catAxisMajorTickMark,\"val\",Vi,Q+n*$,yr,xr,!1,", replace: "We(e,t.catAxisMajorTickMark,\"val\",Vi,Q+n*$,yr,xr,qdR," },
    { find: "We(e,t.catAxisMajorTickMark,\"cat\",Bi,Z+n*Rr,yr,xr,!1,", replace: "We(e,t.catAxisMajorTickMark,\"cat\",Bi,Z+n*Rr,yr,xr,qdS," },
    { find: "We(e,t.valAxisMinorTickMark,\"cat\",Q+$,Ti(n),Li,Ri,!1,", replace: "We(e,t.valAxisMinorTickMark,\"cat\",qdH?Q:Q+$,Ti(n),Li,Ri,qdH," },
    { find: "We(e,t.catAxisMinorTickMark,\"val\",Vi,Q+n*$,yr,xr,!1,", replace: "We(e,t.catAxisMinorTickMark,\"val\",Vi,Q+n*$,yr,xr,qdR," },
    { find: "We(e,t.catAxisMinorTickMark,\"cat\",Bi,Z+n*Rr,yr,xr,!1,", replace: "We(e,t.catAxisMinorTickMark,\"cat\",Bi,Z+n*Rr,yr,xr,qdS," },
    { find: "f=d===\"l\"?l:d===\"ctr\"?(l+u)/2:u;e.textAlign=d===\"l\"?\"left\":d===\"ctr\"?\"center\":\"right\",e.textBaseline=\"middle\",tt(e,c,f,i,ir(n),a)", replace: "f=d===\"l\"?l:d===\"ctr\"?(l+u)/2:u,qdP=t.catAxisTickLabelPos??\"nextTo\",qdX=t.valAxisOrientation===\"maxMin\",qdK=qdP===\"nextTo\"?qdX!==(t.catAxisCrosses===\"max\"):qdX!==(qdP===\"high\"),qdA=qdP===\"nextTo\"?Vi:qdP===\"low\"?(qdX?Z+Rr:Z):(qdX?Z:Z+Rr);e.textAlign=qdK?\"left\":d===\"l\"?\"left\":d===\"ctr\"?\"center\":\"right\",e.textBaseline=\"middle\",tt(e,c,qdK?qdA+s:f+(qdA-Z),i,ir(n),qdK?Math.max(a,zn):a)" },
    { find: "{x:o,y:Q,w:l,h:$},f.manualLayout,n,", replace: "n,f.manualLayout,n," },
    { find: "e.textAlign=a.textAlign,e.textBaseline=\"top\";let l=s===0?i:$*.4,", replace: "e.textAlign=a.textAlign,e.textBaseline=qdT?\"bottom\":\"top\";let l=s===0?i:$*.4," },
    { find: ".forEach((t,r)=>{e.fillText(t,o,Hi+u+r*(n+2))}):Tn(e,c,o,Hi+u,s,ir(n),l)", replace: ".forEach((t,r,qdA)=>{e.fillText(t,o,qdT?qdQ-u-(qdA.length-1-r)*(n+2):Hi+u+r*(n+2))}):Tn(e,c,o,qdT?qdQ-u:Hi+u,s,ir(n),l)" },
    // 【追加 0.13801】折れ線・面の目盛りの文字の「上端」「下端」: 項目名は図の上 (下) の外に、値は右 (左) に書く (Excel と同じ) (下の行に含める)
    { find: "let $e={t:Le,r:Ye,b:Re,l:Je}", replace: "let qdR=(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null&&!F&&!t.valAxisHidden,qdT=(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\")&&t.catAxisCrossesAt==null&&!t.catAxisHidden&&!F&&(Ze.min>=0||t.catAxisCrosses===\"max\"),qdU=(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\"&&t.catAxisCrossesAt==null),qdW=qdR?t.valAxisTitle?Math.max(0,Je-Te-ge):Te*2.2+10:0,qdK=(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?!t.catAxisHidden&&!F&&((t.catAxisTickLabelPos===\"high\")!==(t.valAxisOrientation===\"maxMin\")):qdT,qdX=!t.valAxisHidden&&!qdR&&(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?Math.min(Te*2.2+10,Je):0,qdV=qdK?t.catAxisTitle&&!(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?Math.max(0,Re-Te-U):Pt(we,t.catAxisLabelOffsetPercent):0,qdTm=t.qdTm={v:qdR,c:(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?!1:qdT,l:Je,b:Re},$e={t:Le+qdV,r:Ye+qdW+qdX,b:qdK?Math.max(Re-qdV,Te):Re,l:qdR?Math.max(Je-qdW,Te):Math.max(Je-qdX,Te)}" },
    { find: "Le=pe+ve+Te/2+2+G,$e.t=Le,", replace: "Le=pe+ve+Te/2+2+G,$e.t=Le+qdV," },
    { find: "We(e,t.valAxisMajorTickMark,\"val\",q,s,Ct,wt,!1,", replace: "We(e,t.valAxisMajorTickMark,\"val\",qdR?q+Y:q,s,Ct,wt,qdR," },
    { find: "e.textAlign=\"right\";let n=t.valAxisFontSizeHpt==null?6:At(Te);tt(e,Ot(t,i,A),q-n,s,ir(Te))", replace: "e.textAlign=(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?\"left\":\"right\";let n=t.valAxisFontSizeHpt==null?6:At(Te);tt(e,Ot(t,i,A),(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?q+Y+n:q-n,s,ir(Te))" },
    { find: "\"val\",q,ut(n),Ct,wt,!1,", replace: "\"val\",qdR?q+Y:q,ut(n),Ct,wt,qdR," },
    { find: "gn(e,q,J,q,J+X,yt.color", replace: "gn(e,qdR?q+Y:q,J,qdR?q+Y:q,J+X,yt.color" },
    { find: "e.textAlign=\"center\",e.textBaseline=\"top\",e.font=te(we,I(t,t.catAxisFontFace", replace: "e.textAlign=\"center\",e.textBaseline=((t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?((t.catAxisTickLabelPos===\"high\")!==(t.valAxisOrientation===\"maxMin\")):(t.catAxisTickLabelPos??\"nextTo\")===\"nextTo\"?qdU:qdT)?\"bottom\":\"top\",e.font=te(we,I(t,t.catAxisFontFace" },
    { find: "\"cat\",mt,n,xt,St,!1,", replace: "\"cat\",mt,n,xt,St,qdU," },
    { find: "\"cat\",mt,q+n.fraction*Y,xt,St,!1,", replace: "\"cat\",mt,q+n.fraction*Y,xt,St,qdU," },
    { find: "Tn(e,s,a,(u===\"nextTo\"?mt:u===\"high\"?J:J+X)+c,l,ir(we))", replace: "Tn(e,s,a,(u===\"nextTo\"?qdU:(u===\"high\")!==(t.valAxisOrientation===\"maxMin\"))?(u===\"nextTo\"?mt:J)-c:(u===\"nextTo\"?mt:J+X)+c,l,ir(we))" },
    { find: ",nt={t:Ie+et,r:ge+s*.05+Ke+Je,b:Le,l:_e+Math.max(s*.12+W,Fe)}", replace: ",qdR=(t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null&&!V&&!t.valAxisHidden,qdT=(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\")&&t.catAxisCrossesAt==null&&!t.catAxisHidden&&!V&&(Qe.min>=0||t.catAxisCrosses===\"max\"),qdU=(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\"&&t.catAxisCrossesAt==null),qdW=qdR?t.valAxisTitle?Math.max(0,Math.max(s*.12+W,Fe)):Math.max(0,Math.min(G*2.2+10,Math.max(s*.12+W,Fe)-W)):0,qdK=(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?!t.catAxisHidden&&!V&&((t.catAxisTickLabelPos===\"high\")!==(t.valAxisOrientation===\"maxMin\")):qdT,qdX=!t.valAxisHidden&&!qdR&&(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?Math.max(0,Math.min(G*2.2+10,Math.max(s*.12+W,Fe)-W)):0,qdV=qdK?t.catAxisTitle&&!(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?Math.max(0,Le-G-H):Pt(pe,t.catAxisLabelOffsetPercent):0,qdTm=t.qdTm={v:qdR,c:(t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?!1:qdT,l:_e+Math.max(s*.12+W,Fe),b:Le},nt={t:Ie+et+qdV,r:ge+s*.05+Ke+Je+qdW+qdX,b:qdK?Math.max(Le-qdV,G):Le,l:qdR?Math.max(_e+Math.max(s*.12+W,Fe)-qdW,G):Math.max(_e+Math.max(s*.12+W,Fe)-qdX,G)}" },
    { find: "We(e,t.valAxisMajorTickMark,\"val\",J,a,Ct,wt,!1,", replace: "We(e,t.valAxisMajorTickMark,\"val\",qdR?J+X:J,a,Ct,wt,qdR," },
    { find: "e.textAlign=\"right\";let o=t.valAxisFontSizeHpt==null?6:At(n);tt(e,Ot(t,i,F),J-o,a,ir(n))", replace: "e.textAlign=(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?\"left\":\"right\";let o=t.valAxisFontSizeHpt==null?6:At(n);tt(e,Ot(t,i,F),(t.valAxisTickLabelPos===\"high\"||t.valAxisTickLabelPos===\"low\"?(t.valAxisTickLabelPos===\"high\")!==(t.catAxisOrientation===\"maxMin\"):qdR)?J+X+o:J-o,a,ir(n))" },
    { find: "\"val\",J,mt(n),Ct,wt,!1,", replace: "\"val\",qdR?J+X:J,mt(n),Ct,wt,qdR," },
    { find: "gn(e,J,Y,J,Y+rt,Ct", replace: "gn(e,qdR?J+X:J,Y,qdR?J+X:J,Y+rt,Ct" },
    { find: "\"cat\",vt,J+n.fraction*X,xt,St,!1,", replace: "\"cat\",vt,J+n.fraction*X,xt,St,qdU,", count: 2 },
    { find: "\"cat\",vt,J+i/p*X,xt,St,!1,", replace: "\"cat\",vt,J+i/p*X,xt,St,qdU," },
    { find: "\"cat\",vt,ft(i),xt,St,!1,", replace: "\"cat\",vt,ft(i),xt,St,qdU," },
    { find: "e.textAlign=\"center\",e.textBaseline=\"top\",e.font=te(n,I(t,t.catAxisFontFace", replace: "e.textAlign=\"center\",e.textBaseline=((t.catAxisTickLabelPos===\"high\"||t.catAxisTickLabelPos===\"low\")?((t.catAxisTickLabelPos===\"high\")!==(t.valAxisOrientation===\"maxMin\")):(t.catAxisTickLabelPos??\"nextTo\")===\"nextTo\"?qdU:qdT)?\"bottom\":\"top\",e.font=te(n,I(t,t.catAxisFontFace" },
    { find: "c=s===\"nextTo\"?vt:s===\"high\"?Y:Y+rt;tt(e,i,a?J+a.fraction*X:r.x,c+o,ir(n))", replace: "qdH=(s===\"high\")!==(t.valAxisOrientation===\"maxMin\"),c=s===\"nextTo\"?vt:qdH?Y:Y+rt;tt(e,i,a?J+a.fraction*X:r.x,(s===\"nextTo\"?qdU:qdH)?c-o:c+o,ir(n))" },
    { find: "pad:{t:k.bandH+ee+N/2+2+ue+ve,r:L+s*.05+le,b:(t.catAxisHidden?c*.04:Pt(M)+ye)+ae+ne,l:(t.valAxisHidden?s*.04:s*.12)+oe+R}", replace: "pad:((qdR,qdT)=>(t.qdTm={v:qdR,c:qdT,l:s*.12+oe+R,b:Pt(M)+ye+ae+ne},{t:k.bandH+ee+N/2+2+ue+ve+(qdT?Pt(M)+ye+ae:0),r:L+s*(qdR?.12:.05)+le+(qdR?oe:0),b:(t.catAxisHidden||qdT?c*.04:Pt(M)+ye)+(qdT?0:ae)+ne,l:(t.valAxisHidden||qdR?s*.04:s*.12)+(qdR?0:oe)+R}))((t.catAxisOrientation===\"maxMin\")!==(t.valAxisCrosses===\"max\")&&t.valAxisCrossesAt==null&&!t.valAxisHidden&&!x&&(t.catAxisMin??D.x.min)>=0,(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\")&&t.catAxisCrossesAt==null&&!t.catAxisHidden&&!S&&((t.valMin??D.y.min)>=0||t.catAxisCrosses===\"max\"))" },
    { find: "let Ge=qt(t,r);if(!t.valAxisHidden){let n=t.valAxisFontSizeHpt==null?Math.max(8,Math.min(11,Ce/20))", replace: "if(t.catAxisOrientation===\"maxMin\"&&t.valAxisCrossesAt==null)Ue=cn(Ne(t.valAxisCrosses===\"max\"?Te:t.valAxisCrosses===\"min\"?we:cn(0,we,Te)),H,H+xe);if(t.valAxisOrientation===\"maxMin\"&&t.catAxisCrossesAt==null)He=cn(Pe(t.catAxisCrosses===\"max\"?De:t.catAxisCrosses===\"min\"?Ee:cn(0,Ee,De)),U,U+Ce);let qdR=t.catAxisOrientation===\"maxMin\"&&Math.abs(Ue-(H+xe))<.5,qdT=(t.valAxisOrientation===\"maxMin\")!==(t.catAxisCrosses===\"max\"&&t.catAxisCrossesAt==null),Ge=qt(t,r);if(!t.valAxisHidden){let n=t.valAxisFontSizeHpt==null?Math.max(8,Math.min(11,Ce/20))" },
    { find: ":(e.textAlign=\"right\",a=Ue-s-i),", replace: ":qdR?(e.textAlign=\"left\",a=Ue+s+i):(e.textAlign=\"right\",a=Ue-s-i)," },
    { find: "\"val\",Ue,l,a,o,!1,", replace: "\"val\",Ue,l,a,o,qdR," },
    { find: "\"val\",Ue,Pe(n),a,o,!1,", replace: "\"val\",Ue,Pe(n),a,o,qdR," },
    { find: "u=a===\"low\"?U+Ce+i:a===\"high\"?U-i:He+l+i;e.textBaseline=a===\"high\"?\"bottom\":\"top\"", replace: "u=a===\"low\"?U+Ce+i:a===\"high\"?U-i:qdT?He-l-i:He+l+i;e.textBaseline=a===\"high\"||qdT&&a!==\"low\"?\"bottom\":\"top\"" },
    { find: "\"cat\",He,c,s,o,!1,", replace: "\"cat\",He,c,s,o,qdT," },
    { find: "\"cat\",He,Ne(n),s,o,!1,", replace: "\"cat\",He,Ne(n),s,o,qdT," },
    // 【追加 0.13771】面の塗りは、描画域の下ではなく項目の軸の位置から (値の軸を反転した図は上から。Excel と同じ)
    { find: 'u=Y+rt,d=gt(a),', replace: 'u=bt(a),d=gt(a),' },
    // 【追加 0.13761】値の軸の交わる位置を値・最大・最小で指定した棒は、棒の根元をその位置にする (元は 0 のまま)
    { find: 'j=h?Mi:Ei,', replace: 'j=h?Mi:t.catAxisCrossesAt!=null||t.catAxisCrosses==="max"||t.catAxisCrosses==="min"?Si(xi):Ei,' },
    { find: 'p=v?Ti(R?C:S):Di,', replace: 'p=v?Ti(R?C:S):t.catAxisCrossesAt!=null||t.catAxisCrosses==="max"||t.catAxisCrosses==="min"?Ti(xi):Di,' },
    // 【追加 0.13751】第 2 軸のある複合グラフ (縦棒と線) で軸を反転すると「Unsupported chart」になった。元の部品は軸の第 1・第 2 を軸の置き場所で見分けるので、
    // 反転で置き場所が変わると取り違える。取り違えた時は、棒を第 1 軸、線を第 2 軸にする。削除された第 2 の項目軸の系列は、第 1 の項目軸の反転を受けない (Excel と同じ)
    { find: 'T=tn(t);', replace: 'T=(t=(t=>{let g=t.plotGroups,c=t.secondaryCatAxis;if(t.chartType.endsWith("H")||g?.length!==2||g[0].kind!=="bar"||g[1].kind!=="line"||!c||!t.secondaryValAxis)return t;let[a,b]=g,u=g.some(e=>e.categoryAxis==="unresolved"||e.valueAxis==="unresolved"),w=a.categoryAxis==="secondary"&&b.categoryAxis==="primary";if(!u&&!w)return t;if(c.hidden!==!0&&t.catAxisHidden===!0)t={...t,catAxisHidden:!1,catAxisOrientation:c.orientation??"minMax",secondaryCatAxis:{...c,hidden:!0,orientation:"minMax"}};return{...t,plotGroups:[{...a,categoryAxis:"primary",valueAxis:"primary"},{...b,categoryAxis:"secondary",valueAxis:"secondary"}],series:t.series.map((e,n)=>({...e,useSecondaryAxis:n>=b.seriesStart&&n<b.seriesStart+b.seriesCount}))}})(t),tn(t.secondaryCatAxis?.hidden===!0&&t.catAxisOrientation==="maxMin"?{...t,catAxisOrientation:"minMax"}:t));' },
    { find: 'u=s?e=>Z+s.center(e)*Rr:ia,', replace: 'u=s?e=>Z+s.center(e)*Rr:H&&t.secondaryCatAxis?.hidden===!0&&t.catAxisOrientation==="maxMin"&&ae.every(ve)?e=>2*Z+Rr-ia(e):ia,' },
    // 【追加 0.13751】項目軸を反転すると、第 1 の値軸は右の内側、第 2 の値軸は右の外側に並ぶ (Excel と同じ)
    { find: 'r:en+l*.03+(U?E+_n:O+N),', replace: 'r:en+l*.03+(U?E+_n+(H&&t.catAxisOrientation==="maxMin"?O+N:0):O+N),' },
    { find: 'tn+Math.max(U?O+N:_n+E,Kt)', replace: 'tn+Math.max(U?H&&t.catAxisOrientation==="maxMin"?0:O+N:_n+E,Kt)' },
    { find: 'z(e,t,H,Nr,ki,n,Z,Q,Rr,$,r,ni,ri,Ii,t.date1904,ur,U?"left":"right")', replace: 'z(e,t,H,Nr,ki,n,Z,Q,Rr+(U&&t.catAxisOrientation==="maxMin"?jr.qdE:0),$,r,ni,ri,Ii,t.date1904,ur,U&&t.catAxisOrientation!=="maxMin"?"left":"right")' },
    { find: 'secLabelBandW:O}}', replace: 'secLabelBandW:O,qdE:E+_n}}' },
    // 【追加 0.13751】凡例の順。Excel は、項目軸を反転していない集合の横棒と、凡例が右・左の積み上げの縦棒では、系列を後ろから並べる (元は前から)。棒だけのグラフに限る
    { find: 'function Pi(e,t,n,r=!1,i=[],a=[],o=!0,s=[],c,l){', replace: 'function Pi(...qa){let q=qdPi(...qa),c=qa[9];if(c&&c.series.length>1&&c.series.every(e=>e.seriesType==null||/bar/i.test(e.seriesType))&&(c.chartType==="clusteredBarH"&&c.catAxisOrientation!=="maxMin"||(c.chartType==="stackedBar"||c.chartType==="stackedBarPct")&&c.legendPos!=="t"&&c.legendPos!=="b"))return q.slice().reverse();if(c&&c.series.length>1&&/^stacked(Area|Line)/.test(c.chartType)&&c.series.every(e=>e.seriesType==null||/area|line/i.test(e.seriesType))&&c.legendPos!=="t"&&c.legendPos!=="b")return q.slice().reverse();return q}function qdPi(e,t,n,r=!1,i=[],a=[],o=!0,s=[],c,l){' },
    // 【追加 0.13751】集合の棒の群の中の順。Excel は、横棒では系列 1 が下、項目軸を反転した縦棒では系列 1 が右になる (元は逆)
    { find: 'w=Math.max(0,g.indexOf(f)),', replace: 'w=Math.max(0,p!==Yi?g.length-1-g.indexOf(f):g.indexOf(f)),' },
    { find: 'r=Math.max(0,n.indexOf(e)),i=O(e),', replace: 'i=O(e),r=Math.max(0,i!==Yi?n.length-1-n.indexOf(e):n.indexOf(e)),', count: 2 },
    // 【追加 0.13811】折れ線・面も、項目の軸が 0 の位置に無い図は 0 の目盛線を濃くしない
    { find: "er(e,q,Y,s,i===0,n)", replace: "er(e,q,Y,s,i===0&&t.catAxisCrosses!==\"max\"&&!t.catAxisCrossesAt,n)" },
    { find: "er(e,Ge,Je,s,i===0,n)", replace: "er(e,Ge,Je,s,i===0&&t.catAxisCrosses!==\"max\"&&!t.catAxisCrossesAt,n)" },
    { find: "if(Bn(t))for(let t of lt.majorLines)er(e,J,X,mt(t),t===0,n)", replace: "if(Bn(t)){let qdZ=t.catAxisCrosses!==\"max\"&&!t.catAxisCrossesAt;for(let t of lt.majorLines)er(e,J,X,mt(t),t===0&&qdZ,n)}" },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (グラフの描画の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13701】.xls の読みの部品は、平滑線でない散布図の系列に smooth を付けず、描く側は散布図を曲線にする。
// 読みの結果 (シートの最後の塊の JSON) の平滑線でない散布図の系列に smooth:0 を付ける (描く側は CHART_CLIP の書き換え)。
// 【追加 0.13711】読みが返さない散布図の横軸の指定は、office-core/excel/axes.ts の控え ("QDXA") から入れる
// 【追加 0.13791】軸を反対の側に置いた図は、軸の題も同じ側に置く (CHART_CLIP が t.qdTm に印と元の帯の大きさを置く。置かない図は元のまま)
export const CHART_TITLE = {
  id: 'ooxml-chart-title', lib: OOXML, part: 'plot-area-frame-6PNvOArX.js',
  find: 'h=(f,p,m,h,g,_,v,y,b,x,S)=>{',
  edits: [
    // 【追加 0.13821】横の値の軸の自動の目盛りの幅は、軸が短い時に Excel と同じく粗くする (目盛りの数の上限は軸の長さ (pt) ÷ 38、5〜10)
    { find: 'function ua(e){', replace: 'function ua(e){let qdN=e.axisOrientation==="horizontal"&&e.axisLenPt>0?Math.min(10,Math.max(5,Math.round(e.axisLenPt/38))):10;' },
    { find: 'a=ia(f/10-d/10),r=Math.floor(d/a)*a', replace: 'a=ia((f-d)/qdN),r=Math.floor(d/a)*a' },
    { find: 'h=(f,p,m,h,g,_,v,y,b,x,S)=>{', replace: 'h=(f,p,m,h,g,_,v,y,b,x,S,qdV)=>{let qdM=t.qdTm,qdF=qdM&&(qdV?qdM.v:qdM.c);' },
    { find: 'Po(e,f,n+u+Qe(i)+m/2+w,s+l/2,', replace: 'Po(e,f,qdF?o+c+qdM.l-(u+Qe(i)+m/2+w):n+u+Qe(i)+m/2+w,s+l/2,' },
    { find: 'Po(e,f,o+c/2,r+a-d-Qe(a)-m/2-w,', replace: 'Po(e,f,o+c/2,qdF?s-qdM.b+(d+Qe(a)+m/2+w):r+a-d-Qe(a)-m/2-w,' },
    { find: 't.valAxisTitleManualLayout,t.valAxisTitleStyle)', replace: 't.valAxisTitleManualLayout,t.valAxisTitleStyle,1)' },
  ],
  expected: 1,
  onMismatch: '実行時に例外 (グラフを描く部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.14241】0.92.0 の読みは日付の横軸に catAxisIsDate を付けるが、グラフの描き手 (CHART_ENGINE) では日付の札が 1 つも出なくなるので外す (0.91.2 と同じ項目の軸)
export const XLS_SMOOTH = {
  id: 'ooxml-xls-smooth', lib: OOXML, part: 'legacy-xls-source-module.mjs',
  find: 'let a=await K.open(e,r,n);return Object.freeze({archive:a.archive,close:()=>a.closeArchive()})',
  replace: 'let q=qdAxes(e);let a=await K.open(q?q.bytes:e,r,n);return Object.freeze({archive:qdSmooth(a.archive,q&&q.axes),close:()=>a.closeArchive()})',
  helpers: `function qdAxes(e){try{let u=e instanceof Uint8Array?e:new Uint8Array(e),L=u.length;if(L<8||u[L-4]!==81||u[L-3]!==68||u[L-2]!==88||u[L-1]!==65)return null;let n=new DataView(u.buffer,u.byteOffset+L-8,4).getUint32(0,!0);if(n>L-8)return null;return{bytes:u.slice(0,L-8-n),axes:JSON.parse(new TextDecoder().decode(u.subarray(L-8-n,L-8)))}}catch{return null}}
function qdMarkSmooth(b,max,axes){try{let t=new TextDecoder().decode(b);if(!t.startsWith('{"kind":"finished"')||!t.includes('"chartType"')&&!(axes&&axes["*w"]))return b;let j=JSON.parse(t),hit=!1,list=j.worksheet?.charts??[],ax=axes&&Object.hasOwn(axes,j.worksheet?.name)?axes[j.worksheet.name]:null;if(ax&&ax.length!==list.length)ax=null;let ws=j.worksheet,cw=ws&&axes?.["*w"]&&Object.hasOwn(axes["*w"],ws.name)?axes["*w"][ws.name]:null;if(cw){if(cw.std!=null){ws.defaultColWidth=cw.std;delete ws.baseColWidth;delete ws.defaultColWidthIsUi;hit=!0}else if(cw.base!=null){ws.baseColWidth=cw.base;hit=!0}for(let[a,z,v]of cw.cols??[])for(let k=a;k<=z;k++){ws.colWidths??={};if(!Object.hasOwn(ws.colWidths,k)){ws.colWidths[k]=v;hit=!0}}}list.forEach((c,i)=>{if(c.chart?.catAxisIsDate){delete c.chart.catAxisIsDate;hit=!0}for(let s of c.chart?.series??[])if((s.seriesType??c.chart.chartType)==="scatter"&&s.smooth!==!0){s.smooth=0;hit=!0}let x=ax&&ax[i];if(x&&(c.chart.chartType==="scatter"||c.chart.chartType==="bubble")){if(x.min!=null)c.chart.catAxisMin=x.min;if(x.max!=null)c.chart.catAxisMax=x.max;if(x.major!=null)c.chart.catAxisMajorUnit=x.major;if(x.rev)c.chart.catAxisOrientation="maxMin";if(x.xCrossAt!=null)c.chart.valAxisCrossesAt=x.xCrossAt;hit=!0}if(x&&(x.catRev||x.xMaxCross||x.yMaxCross||x.yCrossAt!=null)){if(x.yCrossAt!=null)c.chart.catAxisCrossesAt=x.yCrossAt;if(x.catRev)c.chart.catAxisOrientation="maxMin";if(x.xMaxCross)c.chart.valAxisCrosses="max";if(x.yMaxCross)c.chart.catAxisCrosses="max";hit=!0}if(x&&x.labelPos&&/bar/i.test(c.chart.chartType)){let ss=c.chart.series??[],ps=new Set;for(let[k,v]of x.labelPos)if(ss[k]){ss[k].seriesDataLabels&&(ss[k].seriesDataLabels.position=v);ps.add(v)}if(ps.size===1)c.chart.dataLabelPosition=[...ps][0];hit=!0}if(x&&x.legend){c.chart.legendPos=x.legend;hit=!0}if(x&&(x.catPos||x.valPos)){if(x.catPos)c.chart.catAxisTickLabelPos=x.catPos;if(x.valPos)c.chart.valAxisTickLabelPos=x.valPos;hit=!0}if(x&&x.sec&&c.chart.chartType!=="scatter"&&c.chart.chartType!=="bubble"&&!c.chart.chartType.endsWith("H")){let ss=c.chart.series??[],ty=k=>ss[k]?.seriesType??c.chart.chartType;if(x.sec.every(k=>ty(k)==="line")&&ss.every((s,k)=>x.sec.includes(k)||ty(k)!=="line")){let v=x.y2??{};for(let k of x.sec)ss[k].useSecondaryAxis=!0;c.chart.secondaryValAxis={min:v.min??null,max:v.max??null,majorUnit:v.major??null,title:null,hidden:!1,orientation:v.rev?"maxMin":"minMax",tickLabelPos:"nextTo",majorTickMark:c.chart.valAxisMajorTickMark??"out",minorTickMark:"none",crosses:"max",crossBetween:"between",lineHidden:!1};c.chart.secondaryCatAxis={hidden:!0,orientation:"minMax",title:null};hit=!0}}});if(!hit)return b;let o=new TextEncoder().encode(JSON.stringify(j));return typeof max==="number"&&b.length<=max&&o.length>max?b:o}catch{return b}}
function qdSmooth(x,axes){return new Proxy(x,{get(t,k){let v=Reflect.get(t,k);if(typeof v!=="function")return v;return k==="pull_sheet_cursor"?(...a)=>qdMarkSmooth(v.apply(t,a),a[0],axes):v.bind(t)}})}
`,
  expected: 1,
  onMismatch: '実行時に例外 (Excel 97〜2003 の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.13281】.ppt の上付き・下付き。変換 (WASM) が落とすので、rust/ppt の repair が文書の後ろに付けた控え
// ([JSON][長さ u32]"QDPS") を外してから変換に渡し、返るスライドの型 (JSON) の段落を、文字が同じ所で分けて baseline を付ける
export const PPT_SCRIPT = {
  id: 'ooxml-ppt-script', lib: OOXML, part: 'legacy-ppt-source-module.mjs',
  find: 'let a=await W.open(e,r,n);return Object.freeze({archive:a.archive,',
  replace: 'let q=qdMarks(e);let a=await W.open(q?q.bytes:e,r,n);return Object.freeze({archive:q?qdWrap(a.archive,q.map):a.archive,',
  helpers: `function qdMarks(e){try{let u=e instanceof Uint8Array?e:new Uint8Array(e),L=u.length;if(L<8||u[L-4]!==81||u[L-3]!==68||u[L-2]!==80||u[L-1]!==83)return null;let n=new DataView(u.buffer,u.byteOffset+L-8,4).getUint32(0,!0);if(n>L-8)return null;let map=new Map(Object.entries(JSON.parse(new TextDecoder().decode(u.subarray(L-8-n,L-8))))),b=u.subarray(0,L-8-n);return{bytes:e instanceof Uint8Array?b:b.slice().buffer,map}}catch{return null}}
function qdSplit(p,map){let t=p.runs.map(r=>r.type===\`text\`?r.text:\`\`).join(\`\`),v=map.get(t);if(!v)return!1;let at=0,out=[];for(let r of p.runs){if(r.type!==\`text\`){out.push(r);continue}let a=at,z=a+r.text.length,i=a;at=z;for(let[s,e,pos]of v){if(e<=i||s>=z)continue;if(s>i)out.push({...r,text:r.text.slice(i-a,s-a)}),i=s;let m=Math.min(e,z);out.push({...r,text:r.text.slice(i-a,m-a),baseline:pos*1000}),i=m}if(i<z)out.push({...r,text:r.text.slice(i-a)})}p.runs=out;return!0}
function qdWalk(o,map){let hit=!1;if(Array.isArray(o))for(let v of o)hit=qdWalk(v,map)||hit;else if(o&&typeof o===\`object\`){if(Array.isArray(o.runs))return qdSplit(o,map);for(let k in o)hit=qdWalk(o[k],map)||hit}return hit}
function qdSlide(b,map,max){try{let j=JSON.parse(new TextDecoder().decode(b));if(!qdWalk(j,map))return b;let o=new TextEncoder().encode(JSON.stringify(j));return o.length<=max?o:b}catch{return b}}
function qdWrap(x,map){return new Proxy(x,{get(t,k){let v=Reflect.get(t,k);return k===\`pull_slide\`&&typeof v===\`function\`?(...a)=>qdSlide(v(...a),map,a[3]):v}})}
`,
  expected: 1,
  onMismatch: '実行時に例外 (PowerPoint 97〜2003 の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.1112】web-ifc の geokernel の即時関数は globalThis.geokernel に置く。グローバルを汚さないよう、置き場を渡す引数だけを差し替えて export する
export const GEOKERNEL_EXPORT = {
  id: 'webifc-geokernel-export', lib: WEBIFC,
  find: '})(typeof globalThis !== "undefined" ? globalThis : self);', replace: '})(__qdGk);export default __qdGk.geokernel;', expected: 1,
  onMismatch: '見つからなければ例外にし、geokernel なしで形を取り出す (0.1111 までと同じ)',
};

// 実行時の書き換えの一覧 (報告と試験のため)。関数は下にある
// 【追加 0.14361】PowerPoint で東アジアの書体の指定が無い日本語の字は、0.91.2 と同じく MS ゴシック (明朝系の字なら MS 明朝) で描く。
// 0.92.0 はこの指定を外して Noto などに回すので、太字だった日本語の題が細く見えることがあった。日本語の書体の指定 (latin) はそのまま使う
export const PPTX_EA_FONT = {
  id: 'ooxml-pptx-ea-font', lib: OOXML, part: 'slide-pull-client-Bki59IA0.js',
  find: 'N=u.fontFamilyEa?Ri(u.fontFamilyEa,d):O,P=',
  replace: 'N=u.fontFamilyEa?Ri(u.fontFamilyEa,d):qdEaFont(O,M,u.lang),P=',
  helpers: `function qdEaFont(f,t,lang){if(/^(ko|zh)/i.test(lang||""))return f;if(!/[\\u3000-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef]/.test(t)||/[\\u1100-\\u11ff\\u3130-\\u318f\\uac00-\\ud7af]/.test(t))return f;if(/[^ -~]|gothic|mincho|meiryo|^ms |^ud |^biz |^hg/i.test(f))return f;return/times|century|georgia|cambria|garamond|book|roman|^serif$/i.test(f)?"MS Mincho":"MS Gothic"}
`,
  expected: 1,
  onMismatch: '実行時に例外 (PowerPoint の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.14641】ODP の番号の形 (①・ア・一 など)。office-core/odf/lib-slide が番号の前に付けた印 (U+E000 と形の 1 字) を見て、
// 描くときに数字をその形の字に直す。印の無い箇条書き (PPTX と、ほかの ODP) は変えない
export const PPTX_NUM_MARK = {
  id: 'ooxml-pptx-odf-numbers', lib: OOXML, part: 'slide-pull-client-Bki59IA0.js',
  find: 'd=No(t,o);let v=Pr(t.bullet);',
  replace: 'd=qdNumMark(No(t,o));let v=Pr(t.bullet);',
  helpers: `function qdNumMark(l){if(typeof l!=="string"||l.charCodeAt(0)!==57344)return l;const k=l.charAt(1),s={a:"アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン",h:"ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ",i:"イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス",j:"ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ",s:"甲乙丙丁戊己庚辛壬癸",e:"子丑寅卯辰巳午未申酉戌亥"},kanji=(n,d,t)=>n>99||n<1?String(n):(n>=20?d[Math.floor(n/10)]:"")+(n>=10?t:"")+(n%10?d[n%10]:""),f=n=>k==="c"?n>=1&&n<=20?String.fromCharCode(9311+n):n>=21&&n<=35?String.fromCharCode(12860+n):n>=36&&n<=50?String.fromCharCode(12941+n):String(n):k==="f"?String(n).replace(/[0-9]/g,c=>String.fromCharCode(c.charCodeAt(0)+65248)):k==="k"?kanji(n,"〇一二三四五六七八九","十"):k==="d"?kanji(n,"零壹貳參肆伍陸柒捌玖","拾"):s[k]&&n>=1?s[k][(n-1)%s[k].length]:String(n);return l.slice(2).replace(/[0-9]+/,d=>f(Number(d)))}
`,
  expected: 1,
  onMismatch: '実行時に例外 (PowerPoint の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加 0.18401】PowerPoint の小型英大文字 (ECMA-376 の ST_TextCapsType の small)。描き手は all と同じに全部を大文字にするので、
// 小文字の並びを分けて、大文字にした上で字を 0.8 倍にする (元から大文字の字はそのまま)。数式の代わりの絵がある段落は、並びの番号がずれるので直さない
export const PPTX_SMALL_CAPS = {
  id: 'ooxml-pptx-small-caps', lib: OOXML, part: 'slide-pull-client-Bki59IA0.js',
  find: 'function Ua(e,t,n,a,o,c,l,u,d,f=!1,p){let m=[],',
  replace: 'function Ua(e,t,n,a,o,c,l,u,d,f=!1,p){e=qdSmallCaps(e);let m=[],',
  find2: 'let b=u.fontSize==null?t:u.fontSize*Y*a*l,x=ja(',
  replace2: 'let b=(u.fontSize==null?t:u.fontSize*Y*a*l)*(u.qdScale||1),x=ja(',
  helpers: `function qdSmallCaps(e){const q=r=>r.type==="text"&&r.caps==="small"&&!r.fieldType&&/\\p{Ll}/u.test(r.text);if(e.mathFallbacks?.length||!e.runs.some(q))return e;return{...e,runs:e.runs.flatMap(r=>q(r)?r.text.match(/\\p{Ll}+|\\P{Ll}+/gu).map(s=>/\\p{Ll}/u.test(s)?{...r,text:s,qdScale:.8}:{...r,text:s}):[r])}}
`,
  expected: 1,
  onMismatch: '実行時に例外 (PowerPoint の部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加】書体の種類 (明朝系・等幅) の情報がファイルに無い時は、0.91.2 と同じく書体の名前から決める。0.92.0 は情報が
// 無ければ全部ゴシック系にするので、端末に無い明朝系の書体 (ODF はいつも) がゴシック系で出た。ファイルの情報があればそちらを使う。
// ODF の書体の種類の指定 (office-core/odf/lib-fonts が作る QdOdfFontClass) は、名前より先に使う
export const FONT_NAME_CLASS = {
  id: 'ooxml-font-name-class', lib: OOXML, part: 'font-plan-egzsu5cP.js',
  find: 'f=S({familyClass:Cd(t,e),pitch:Cd(n,e),panose:Cd(a,e)})',
  replace: 'f=S({familyClass:Cd(t,e),pitch:Cd(n,e),panose:Cd(a,e)})??qdNameClass(e)',
  find2: 'b(S({familyClass:Cd(t,e),pitch:Cd(n,e),panose:Cd(r,e)}))',   // 縦書きなどのもう 1 つの所
  replace2: 'b(S({familyClass:Cd(t,e),pitch:Cd(n,e),panose:Cd(r,e)})??qdNameClass(e))',
  helpers: `function qdNameClass(e){const t=String(e||"").toLowerCase(),c=globalThis.QdOdfFontClass?.get(t.split(",")[0].trim().replace(/^['"]+|['"]+$/g,"").trim());if(c)return c;return/mono|courier|consolas|等幅|gothic_m/.test(t)?"mono":/roman|times|cambria|caladea|georgia|garamond|century(?!\\s*gothic)|palatino|antiqua|didot|bodoni|playfair|source serif|noto serif|min\\s*cho|明朝|song|sung|simsun|batang|gungsuh|ming\\s*liu|fang\\s*song|kai\\s*ti|kaiti|simkai|simfang|stsong|stkaiti|stfangsong|stzhongsong|新細明|細明|宋体|楷体|楷體|仿宋|標楷/.test(t)?"serif":null}
`,
  expected: 1,
  onMismatch: '実行時に例外 (書体の並びを作る部品を読まない)。埋め込みは試験が先に確かめる',
};

// 同じ直しの Excel の所 (ODS・XLSX)
export const FONT_NAME_CLASS_XLSX = { ...FONT_NAME_CLASS,
  id: 'ooxml-font-name-class-xlsx', part: 'renderer-IkHqvuGb.js',
  find: 'c=o?m(i?.family):null', replace: 'c=o?m(i?.family)??qdNameClass(o):null', find2: undefined, replace2: undefined,
};
// 同じ直しの PowerPoint の所 (ODP・PPTX)
export const FONT_NAME_CLASS_PPTX = { ...FONT_NAME_CLASS,
  id: 'ooxml-font-name-class-pptx', part: 'slide-pull-client-Bki59IA0.js',
  find: 'function Vi(e){return u(f(e?{pitchFamily:Rn(e.pitchFamily),panose:e.panose}:void 0))}',
  replace: 'function Vi(e,n){return u(f(e?{pitchFamily:Rn(e.pitchFamily),panose:e.panose}:void 0)??qdNameClass(n))}',
  find2: 'let l=Vi(a),u=_(r)', replace2: 'let l=Vi(a,e),u=_(r)',
};

// 【追加】EMF の窓・表示域の大きさ (EMR_SETWINDOWEXTEX など) は、写像の方式が MM_ISOTROPIC・MM_ANISOTROPIC のときだけ
// 効く (Windows GDI の SetWindowExtEx の説明)。ライブラリは既定の MM_TEXT でも使うので、SETMAPMODE の無い EMF の図が
// 1/1000 などの大きさになり、空白に見える
export const EMF_TEXT_EXT = {
  id: 'ooxml-emf-text-extent', lib: OOXML, part: 'emf-JA_bWXLY.js',
  find: 'try{switch(s){case N.HEADER:',
  replace: 'try{switch((s===N.SETWINDOWEXTEX||s===N.SETVIEWPORTEXTEX||s===N.SCALEWINDOWEXTEX||s===N.SCALEVIEWPORTEXTEX)&&e.mapMode!==z.ISOTROPIC&&e.mapMode!==z.ANISOTROPIC?N.GDICOMMENT:s){case N.HEADER:',
  expected: 1,
  onMismatch: '実行時に例外 (EMF を描く部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加】表計算の行番号・列の記号の書体。0.92.0 は「Noto Sans」を先に指定する (0.91.2 は Calibri・Arial)。「Noto Sans」の
// 斜体だけが入っている PC では斜体になるので、0.91.2 と同じく Calibri・Arial を先にする
export const XLSX_HEADER_FONT = {
  id: 'ooxml-xlsx-header-font', lib: OOXML, part: 'renderer-IkHqvuGb.js',
  find: '11*x))}px ${Us(e,Ss)}',
  replace: '11*x))}px Calibri, Arial, ${Us(e,Ss)}',
  expected: 1,
  onMismatch: '実行時に例外 (表を描く部品を読まない)。埋め込みは試験が先に確かめる',
};

// 【追加】グラフの描き手 (CHART_ENGINE の 0.91.2) に、0.92.2 の安全性の直しと同じ上限を入れる。細工したファイルで画面が長く固まらないようにする。
// 札の前後の改行は 1 回の走査で取り、1,024 文字を超える表示形式は General とする (ふつうのファイルの表示は変わらない)
export const CHART_LABEL_BREAKS = {
  id: 'ooxml-chart-label-breaks', lib: OOXML, part: 'plot-area-frame-6PNvOArX.js',
  find: String.raw`/^(?:\r\n|\r|\n)+|(?:\r\n|\r|\n)+$/g`,
  replace: String.raw`/^[\r\n]+|(?<![\r\n])[\r\n]+$/g`,
  expected: 1,
  onMismatch: '実行時に例外 (グラフを描く部品を読まない)。埋め込みは試験が先に確かめる',
};
export const CHART_FORMAT_LENGTH = {
  id: 'ooxml-chart-format-length', lib: OOXML, part: 'chart-number-format-DYP7RY6L.js',
  find: 'function D(e){let t=[],n="",r=0;',
  replace: 'function D(e){if(e.length>1024)return["General"];let t=[],n="",r=0;',
  expected: 1,
  onMismatch: '実行時に例外 (グラフを描く部品を読まない)。埋め込みは試験が先に確かめる',
};

export const RUNTIME_PATCHES = [
  CHART_LABEL_BREAKS,
  CHART_FORMAT_LENGTH,
  XLSX_HEADER_FONT,
  EMF_TEXT_EXT,
  PPTX_EA_FONT,
  PPTX_SMALL_CAPS,
  FONT_NAME_CLASS, FONT_NAME_CLASS_XLSX, FONT_NAME_CLASS_PPTX,
  PPTX_NUM_MARK,
  PPT_SCRIPT,
  XLS_SMOOTH,
  LINK_GUARD,
  MATH_ENGINE_URL,
  BUILTIN_NUMFMT,
  TIME_FORMAT,
  DATE_FORMAT,
  CHART_TIME_FORMAT,
  CHART_DATE_FORMAT,
  XLSX_STRIKE,
  CHART_CLIP,
  CHART_TITLE,
  { id: 'ooxml-dynamic-import', lib: OOXML, find: 'import("@@QD:名前@@")', replace: 'import(self.QdOoxmlUrl("名前"))', expected: '部品ごとに違う (BUILD_PATCHES の ooxml-refs の中)', onMismatch: '同梱していない部品は OoxmlLib.url が例外を投げる小さなモジュールにする' },
  { id: 'ooxml-ref-url', lib: OOXML, find: '@@QD:名前@@', replace: 'Blob URL・data: URL', expected: '部品ごとに違う (BUILD_PATCHES の ooxml-refs の中)', onMismatch: '同上' },
  { id: 'webifc-export', lib: WEBIFC, find: '(末尾に付け足す)', replace: ';export default WebIFCWasm2;', expected: 1, onMismatch: 'WebIFCWasm2 が無ければ読み込みの例外。試験で確かめる' },
  // 【追加 0.1112】geokernel の即時関数は globalThis.geokernel に置く。グローバルを汚さないよう、置き場を渡す引数だけを差し替えて export する
  GEOKERNEL_EXPORT,
  { id: 'occt-eval', lib: OCCT, find: '(末尾に付け足す)', replace: ';occtimportjs;', expected: 1, onMismatch: 'occtimportjs が無ければ実行の例外。STEP の表示の Worker が失敗を知らせる' },   // 【追加 0.756】
];

/**
 * リンクの制限を入れる。ほとんどの部品には対象が無いので、対象の部品 (LINK_GUARD.part) 以外で 0 か所なら何もしない。
 * 対象の部品で 1 か所でないとき、どの部品でも 2 か所以上あるときは例外にする。
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyLinkGuard(src, name) {
  const n = src.split(LINK_GUARD.find).length - 1;
  if (n > LINK_GUARD.expected || (name === LINK_GUARD.part && n !== LINK_GUARD.expected)) {
    throw new Error('ライブラリのリンクの制限を入れる所が ' + n + ' か所あります (部品 ' + name + ')。');
  }
  return n ? src.replace(LINK_GUARD.find, () => LINK_GUARD.replace) : src;
}
/**
 * 【追加 0.1106】数式の部品 (MATH_ENGINE_URL.part) の描き手の置き場を、同梱の描き手の URL にする。ほかの部品は元のまま。
 * 対象の部品で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyMathEngineUrl(src, name) {
  if (name !== MATH_ENGINE_URL.part) return src;
  const n = src.split(MATH_ENGINE_URL.find).length - 1;
  if (n !== MATH_ENGINE_URL.expected) throw new Error('数式の描き手の置き場を書き換える所が ' + n + ' か所あります (部品 ' + name + ')。');
  return src.replace(MATH_ENGINE_URL.find, () => MATH_ENGINE_URL.replace);
}
/**
 * 部品の中の「@@QD:名前@@」を実際の URL にする。import() は、動いたときに URL を作るよう self.QdOoxmlUrl を呼ぶ形にする
 * @param {string} src
 * @param {(name: string) => string} urlOf
 * @returns {string}
 */
export function resolveOoxmlRefs(src, urlOf) {
  const s = src.replace(/\bimport\(\s*"@@QD:([^@"'`]+)@@"\s*\)/g, (_m, n) => 'import(self.QdOoxmlUrl(' + JSON.stringify(n) + '))');
  return s.replace(/@@QD:([^@"'`]+)@@/g, (_m, n) => urlOf(n));
}
/** 【追加 0.590】web-ifc の接続部を、data: URL で読めるモジュールの本文にする
 * @param {string} glue
 * @returns {string} */
export function webIfcGlueModule(glue) { return glue + '\n;export default WebIFCWasm2;'; }
/** 【追加 0.1112】geokernel の即時関数を、geokernel の API を export する module にする
 * @param {string} src
 * @returns {string} */
export function webIfcGeokernelModule(src) {
  const p = GEOKERNEL_EXPORT;
  const n = src.split(p.find).length - 1;
  if (n !== p.expected) throw new Error('geokernel の書き換え先が ' + n + ' か所 (' + p.expected + ' か所のはず)');
  return 'const __qdGk = {};\n' + src.replace(p.find, p.replace);
}
/* 【変更 0.1016】runBundledScript が受け取る名前。スクリプトの最後で、取り出したい値をここに置く */
export const BUNDLED_RESULT = 'QdBundledResult';
/* 【追加 0.1016】occt-import-js 0.0.23 の接続部 (Emscripten の embind) は、JS と C++ の間で呼び合う関数を
 * 文字で組み立てて new Function で作る所が 2 つある。CSP から 'unsafe-eval' を外したので、同じ動きを
 * 文字を使わない関数 (Emscripten の DYNAMIC_EXECUTION=0 のときと同じ考え方) に置き換える。
 *   invoker: JS から C++ の関数を呼ぶ (craftInvokerFunction)。生成される本文 (createJsInvoker) と同じく、引数を toWireType で
 *            C++ の形にし、呼んで、後片付け (destructors) をし、戻り値を fromWireType で JS の形にする。
 *   method-caller: C++ から JS の関数・メソッドを呼ぶ (__emval_get_method_caller)。引数を readValueFromPointer で読み、
 *            kind 0 は func.call(obj, ...)、1 は new func(...)、ほかは func.call(...) で呼び、戻り値を emval_returnValue で返す。 */
export const OCCT_NO_EVAL = [
  { id: 'invoker',
    find: 'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);',
    replace: 'var invokerFn=function(...a){var destructors=needsDestructorStack?[]:null;var wired=[cppTargetFunc];' +
      'if(isClassMethodFunc)wired.push(argTypes[1]["toWireType"](destructors,this));' +
      'for(var i=0;i<argCount-2;++i)wired.push(argTypes[i+2]["toWireType"](destructors,a[i]));' +
      'var rv=cppInvokerFunc(...wired);' +
      'if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){' +
      'if(argTypes[i].destructorFunction!==null)argTypes[i].destructorFunction(wired[isClassMethodFunc?i:i-1])}}' +
      'if(returns)return argTypes[0]["fromWireType"](rv)};' },
  { id: 'method-caller',
    find: 'var functionBody=`return function (obj, func, destructorsRef, args) {\\n`;var offset=0;var argsList=[];if(kind===0){argsList.push("obj")}var params=["retType"];var args=[retType];for(var i=0;i<argCount;++i){argsList.push("arg"+i);params.push("argType"+i);args.push(types[i]);functionBody+=`  var arg${i} = argType${i}.readValueFromPointer(args${offset?"+"+offset:""});\\n`;offset+=types[i].argPackAdvance}var invoker=kind===1?"new func":"func.call";functionBody+=`  var rv = ${invoker}(${argsList.join(", ")});\\n`;if(!retType.isVoid){params.push("emval_returnValue");args.push(emval_returnValue);functionBody+="  return emval_returnValue(retType, destructorsRef, rv);\\n"}functionBody+="};\\n";params.push(functionBody);var invokerFunction=newFunc(Function,params)(...args);',
    replace: 'var invokerFunction=function(obj,func,destructorsRef,args){var off=0,vals=kind===0?[obj]:[];' +
      'for(var i=0;i<argCount;++i){vals.push(types[i].readValueFromPointer(args+off));off+=types[i].argPackAdvance}' +
      'var rv=kind===1?new func(...vals):func.call(...vals);' +
      'if(!retType.isVoid)return emval_returnValue(retType,destructorsRef,rv)};' },
];
/* 【追加 0.1128】IfcOpenShell 0.9.0 の接続部 (Emscripten、詰めて書かれた ES モジュール) にも、embind が new Function で関数を
 * 組み立てる所が 2 つある (OCCT_NO_EVAL と同じ役目。変数の名前は詰めた後の 1 字)。CSP に 'unsafe-eval' が無いので、tools/ios-pack.mjs が
 * 同梱の前に文字を使わない関数に置き換える。見つからない・2 つ以上あれば pack を止める (版を上げたときに気付くように)。
 *   invoker: craftInvokerFunction(e 名前, _ 引数の型, t クラス, E 呼び出し口, S 本体, r 非同期) の中。o = this を渡すか、N = 後片付けの積み、
 *            n = 戻り値あり、l = 引数の数、c = 戻り値の型、g = this の型。生成される本文 (createJsInvoker) と同じ順に呼ぶ。
 *   emval-invoker: __emval_create_invoker(e, _, t 種類) の中。o = 引数を読む関数、E = 引数 1 つの幅 (8)、a = 戻り値を C++ に渡す関数、S = 戻り値の型。
 *            種類 0 は関数を呼ぶ、1 はメソッド、2 は new、3 は (引数, …) の式 (最後の引数の値)。 */
export const IOS_NO_EVAL = [
  { id: 'invoker',
    find: 'var d=createJsInvoker(_,o,n,r)(...p);return createNamedFunction(e,d)}',
    replace: 'var d=function(...A){var D=N?[]:null,w=[S];o&&w.push(g.toWireType(D,this));for(var k=0;k<l;++k)w.push(_[k+2].toWireType(D,A[k]));' +
      'var rv=E(...w);if(N)runDestructors(D);else for(var q=o?1:2;q<_.length;++q)_[q].destructorFunction!==null&&_[q].destructorFunction(w[q===1?1:o?q:q-1]);' +
      'return n?c.fromWireType(rv):void 0};return createNamedFunction(e,d)}' },
  { id: 'emval-invoker',
    find: 'var c=new ' + 'Function(Object.keys(N),l)(...Object.values(N))',   // 2 つに分けるのは、src に new Function の文字を置かない決まり (code-gen.test) のため
    replace: 'var c=function(h,mn,dr,args){var v=o.map((f,k)=>f(args+k*E)),tv=Emval.toValue,rv;' +
      'switch(t){case 0:rv=tv(h)(...v);break;case 1:{var ob=tv(h);rv=ob[getStringOrSymbol(mn)](...v)}break;case 2:rv=new(tv(h))(...v);break;case 3:rv=v[v.length-1];break}' +
      'return S.isVoid?void 0:emval_returnValue(a,dr,rv)}' },
];
/** 【追加 0.1128】IfcOpenShell の接続部 (ES モジュールのまま) の new Function を使う所 (IOS_NO_EVAL) を置き換える。
 * 見つからない・2 つ以上あるときは止める
 * @param {string} glue
 * @returns {string} */
export function iosGlueSource(glue) {
  for (const p of IOS_NO_EVAL) {
    const at = glue.indexOf(p.find);
    if (at < 0 || glue.includes(p.find, at + 1)) throw new Error('IfcOpenShell の接続部の置き換え先が見つかりません: ' + p.id);
    glue = glue.slice(0, at) + p.replace + glue.slice(at + p.find.length);
  }
  return glue;
}
/** 【追加 0.756】occt-import-js の接続部 (UMD) を、読み込むと factory (occtimportjs) を self.QdBundledResult に置く本文にする。
 * 【変更 0.1016】new Function を使う所 (OCCT_NO_EVAL) を置き換える。見つからない・2 つ以上あるときは止める (版を上げたときに気付くように)
 * @param {string} glue
 * @returns {string} */
export function occtScriptSource(glue) {
  for (const p of OCCT_NO_EVAL) {
    const at = glue.indexOf(p.find);
    if (at < 0 || glue.includes(p.find, at + 1)) throw new Error('occt-import-js の接続部の置き換え先が見つかりません: ' + p.id);
    glue = glue.slice(0, at) + p.replace + glue.slice(at + p.find.length);
  }
  return glue + '\n;self.' + BUNDLED_RESULT + ' = occtimportjs;';
}

// ---- ビルド時の書き換え (tools/ooxml-pack.mjs。出来上がりは src/vendor/packs/qd-ooxml-pack.b64 に入っている) ----
// find: 探す形。replacer(have): 置き換えの関数を返す (have は同梱する部品の名前。null を返した所は元のままで、数えない)。
// when: これに合う部品だけ置き換える。group: 同じ印を作るものは合計で数える。
// expected: 埋め込み全体での数 (after に合う数)。gone: 埋め込みに残っていてはいけない形。合わなければ pack は出力せずに止まり、試験も落ちる。
// 旧形式 Office 用の検査の緩和は、これまで「9 か所」と言っていたが、数えると文字数の上限 4 + data: の許可 6 = 10 か所。
// 【変更 0.949】0.91.0 で部品の多くが詰めて書かれる (空白なし) ようになり、変数の名前も変わったので、空白と名前を問わない形にした
const CONFIG_CHECK = /config string is too long|moduleUrl:\s*(?:\/\*[^*]*\*\/\s*)?new Set/;   // 【変更 0.1115】OpenDocument の部品は「moduleUrl: /* @__PURE__ */ new Set」
// 【変更 0.14241】グラフの描き手を 0.91.2 のまま足して 873
// 【変更 0.14291】.ppt の読みを 0.91.2 にして 874 (補助の部品 legacy-source が 2 つになる)
// 【変更 0.1115】ooxml-refs は 778 → 788 (OpenDocument の odt・ods・odp.mjs が 3 つずつ、odf-source が companion を 1 つ)
export const BUILD_GROUPS = {
  'ooxml-refs': { after: /@@QD:[^@"'`]+@@/g, expected: 875, gone: [/(\bfrom\s*|\bimport\s*\(\s*)"\.\/[^"]+"/g, /"@silurus\/ooxml\/internal\/companion"/g] },
};
export const BUILD_PATCHES = [
  { id: 'ooxml-legacy-prev-version', lib: OOXML, expected: 1, onMismatch: 'pack を止める',   // 【追加 0.14291】LEGACY_PREV の読みが名乗る版を本体の版にする (窓口の形はどちらも ooxml-model-source-module/v2)
    find: /var b = "0\.91\.2";/g,
    after: /var b = "0\.92\.2";/g,
    replacer: () => () => `var b = "${OOXML.version}";` },
  { id: 'ooxml-ref-module', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)"\.\/([^"\/]+)"/g,
    replacer: () => (/** @type {string} */ _m, /** @type {string} */ pre, /** @type {string} */ n) => pre + '"@@QD:' + n + '@@"' },
  // 【0.485】旧形式の読み手は、本体との共通部分を裸の名前で import する
  { id: 'ooxml-ref-companion', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /(\bfrom\s*)"@silurus\/ooxml\/internal\/companion"/g,
    replacer: () => (/** @type {string} */ _m, /** @type {string} */ pre) => pre + '"@@QD:internal-companion.mjs@@"' },
  // new URL("x", import.meta.url).href で指す wasm と Worker のモジュール (0.89 から)。数式の mathjax-stix2.js・assets/ の下は元のまま
  { id: 'ooxml-ref-url', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /new URL\("(?:\.\/)?([^"\/]+)",\s*import\.meta\.url\)\.href/g,
    replacer: (/** @type {Set<string>} */ have) => (/** @type {string} */ _m, /** @type {string} */ n) => (
      have.has(n) && /\.wasm$|-worker\.mjs$|^legacy-[a-z]+-source-module\.mjs$|^od[tps]-source-module\.mjs$/.test(n) ? '"@@QD:' + n + '@@"' : null) },   // 【変更 0.1115】od?-source-module (OpenDocument の読み手の本体) を足した
  // Vite の ?worker&inline が作る「Blob URL で Worker を起こし、だめなら data: URL」の前半を file:// で飛ばす (file:// のページから作った Worker は Blob URL を読めない)
  { id: 'ooxml-worker-file', lib: OOXML, expected: 7, onMismatch: 'pack を止める',
    find: /if\s*\(([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*&&\s*\(self\.URL\s*\|\|\s*self\.webkitURL\)\.createObjectURL\(\2\),\s*!\1\)\s*throw\s*"";/g,
    after: /location\.protocol !== "file:" && [A-Za-z_$][\w$]* && \(self\.URL/g,
    replacer: () => (/** @type {string} */ _m, /** @type {string} */ r, /** @type {string} */ t) => `if (${r} = location.protocol !== "file:" && ${t} && (self.URL || self.webkitURL).createObjectURL(${t}), !${r}) throw "";` },
  // 【追加 0.3491】描き手の書式の計算 (number-format の「値, 書式, 1904 年起点, 区画ごとの割る数, 区画の言語, 地域」を受ける関数) の入口に、
  // 本体の計算 (self.QdNumFmt = office-core/odf/lib-numfmt の odfLibFormat) への口を 1 つ足す。描き手は [DBNum1]〜[DBNum3]・午前/午後 を知らず、
  // 変換の部品は ODS の漢数字・元号の略記・日本語の午前/午後を落とす (本体が渡す前の ODS に印を付ける)。口が undefined を返せば元の計算のまま
  { id: 'ooxml-numfmt-hook', lib: OOXML, expected: 1, onMismatch: 'pack を止める',
    find: /function ([\w$]+)\(([\w$]+),([\w$]+),([\w$]+),([\w$]+),([\w$]+),([\w$]+)\)\{let ([\w$]+)=\2,([\w$]+)=[\w$]+\(\8,\3\);if\(\9===null\)/g,
    after: /\{let __qdNf=typeof self<"u"&&self\.QdNumFmt\?\.\([\w$]+,[\w$]+,[\w$]+,[\w$]+\);if\(__qdNf\)return __qdNf;/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ _f, /** @type {string} */ v, /** @type {string} */ code, /** @type {string} */ d1904, /** @type {string} */ div) =>
      m.replace('{', '{let __qdNf=typeof self<"u"&&self.QdNumFmt?.(' + v + ',' + code + ',' + d1904 + ',' + div + ');if(__qdNf)return __qdNf;') },
  // 【0.485】旧形式の部品は data: URL で渡すので、読み手の設定の検査 (文字列 8192 字まで・moduleUrl の頭は http・https・file・blob) を、検査を持つ部品だけ緩める (wasm は 1 MB を超える)
  { id: 'ooxml-config-length', lib: OOXML, expected: 4, when: CONFIG_CHECK, onMismatch: 'pack を止める',
    find: /\b([A-Za-z_$][\w$]*)\s*=\s*8192,(\s*)([A-Za-z_$][\w$]*)\s*=\s*32,(\s*)([A-Za-z_$][\w$]*)\s*=\s*8192\b/,
    after: /\b[A-Za-z_$][\w$]*\s*=\s*4194304,\s*[A-Za-z_$][\w$]*\s*=\s*32,\s*[A-Za-z_$][\w$]*\s*=\s*4194304\b/g,
    replacer: () => (/** @type {string} */ _m, /** @type {string} */ a, /** @type {string} */ s1, /** @type {string} */ b, /** @type {string} */ s2, /** @type {string} */ c) => a + ' = 4194304,' + s1 + b + ' = 32,' + s2 + c + ' = 4194304' },
  { id: 'ooxml-config-data', lib: OOXML, expected: 10, when: CONFIG_CHECK,   // 【変更 0.1115】6 → 8 (OpenDocument の部品の moduleUrl を緩めた 1 と、wasmUrl が元から data: を許す 1)。【変更 0.14291】.ppt の 0.91.2 の読みの補助の部品で 10
    onMismatch: 'pack を止める',
    find: /"file:",(\s*)"blob:"(\s*)\]/g,
    after: /"file:",\s*"blob:",\s*"data:"\s*\]/g,
    replacer: () => (/** @type {string} */ _m, /** @type {string} */ a, /** @type {string} */ b) => '"file:",' + a + '"blob:",' + a + '"data:"' + b + ']' },
];

/**
 * 【追加 0.13091】描き手の表に無い内蔵の表示形式を足す。対象の部品 (BUILTIN_NUMFMT.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyBuiltinNumFmt(src, name) {
  if (name !== BUILTIN_NUMFMT.part) return src;
  const n = src.split(BUILTIN_NUMFMT.find).length - 1;
  if (n !== BUILTIN_NUMFMT.expected) throw new Error('内蔵の表示形式を足す所が ' + n + ' か所あります (部品 ' + name + ')。');
  return src.replace(BUILTIN_NUMFMT.find, () => BUILTIN_NUMFMT.replace);
}

/**
 * 【追加 0.13191】時刻の「分」と秒の丸めを直す。対象の部品 (TIME_FORMAT.part) で、各所が 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyTimeFormat(src, name) {
  const p = [TIME_FORMAT, CHART_TIME_FORMAT].find((x) => x.part === name);   // 【変更 0.14241】グラフの描き手が使う 0.91.2 の書式の部品にも
  if (!p) return src;
  for (const e of p.edits) {
    const n = src.split(e.find).length - 1;
    if (n !== p.expected) throw new Error('時刻の書式を直す所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(e.find, () => e.replace);
  }
  return src;
}

/**
 * 【追加 0.14241】下揃えのセルの取り消し線の高さを直す。対象の部品 (XLSX_STRIKE.part) で、各所が 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyXlsxStrike(src, name) {
  if (name !== XLSX_STRIKE.part) return src;
  for (const e of XLSX_STRIKE.edits) {
    const n = src.split(e.find).length - 1;
    if (n !== XLSX_STRIKE.expected) throw new Error('取り消し線の高さを直す所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(e.find, () => e.replace);
  }
  return src;
}
/**
 * 【追加】書体の種類の情報が無い時に名前から決める (FONT_NAME_CLASS)。
 * @param {string} src 部品の中身 @param {string} name 部品の名前
 */
export function applyFontNameClass(src, name) {
  for (const p of [FONT_NAME_CLASS, FONT_NAME_CLASS_XLSX, FONT_NAME_CLASS_PPTX]) {
    if (name !== p.part) continue;
    for (const [from, to] of [[p.find, p.replace], [p.find2, p.replace2]]) {
      if (from === undefined) continue;
      const n = src.split(from).length - 1;
      if (n !== p.expected) throw new Error('書体の種類を決める所が ' + n + ' か所あります (部品 ' + name + ')。');
      src = src.replace(from, () => String(to));
    }
    return p.helpers + src;
  }
  return src;
}

/**
 * 【追加 0.14361】東アジアの書体の指定が無い日本語の字の書体を 0.91.2 と同じにする。対象の部品 (PPTX_EA_FONT.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyPptxEaFont(src, name) {
  if (name !== PPTX_EA_FONT.part) return src;
  const n = src.split(PPTX_EA_FONT.find).length - 1;
  if (n !== PPTX_EA_FONT.expected) throw new Error('東アジアの書体を決める所が ' + n + ' か所あります (部品 ' + name + ')。');
  return PPTX_EA_FONT.helpers + src.replace(PPTX_EA_FONT.find, () => PPTX_EA_FONT.replace);
}

/**
 * 【追加 0.14641】ODP の番号の形。対象の部品 (PPTX_NUM_MARK.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyPptxNumMark(src, name) {
  if (name !== PPTX_NUM_MARK.part) return src;
  const n = src.split(PPTX_NUM_MARK.find).length - 1;
  if (n !== PPTX_NUM_MARK.expected) throw new Error('番号の字を直す所が ' + n + ' か所あります (部品 ' + name + ')。');
  return PPTX_NUM_MARK.helpers + src.replace(PPTX_NUM_MARK.find, () => PPTX_NUM_MARK.replace);
}

/**
 * 【追加 0.18401】PowerPoint の小型英大文字。対象の部品 (PPTX_SMALL_CAPS.part) の 2 か所がそれぞれ 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyPptxSmallCaps(src, name) {
  if (name !== PPTX_SMALL_CAPS.part) return src;
  for (const [from, to] of [[PPTX_SMALL_CAPS.find, PPTX_SMALL_CAPS.replace], [PPTX_SMALL_CAPS.find2, PPTX_SMALL_CAPS.replace2]]) {
    const n = src.split(from).length - 1;
    if (n !== PPTX_SMALL_CAPS.expected) throw new Error('小型英大文字を直す所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(from, () => to);
  }
  return PPTX_SMALL_CAPS.helpers + src;
}

/**
 * 【追加 0.13281】.ppt の上付き・下付きの控えを読む所を足す。対象の部品 (PPT_SCRIPT.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyPptScript(src, name) {
  if (name !== PPT_SCRIPT.part) return src;
  const n = src.split(PPT_SCRIPT.find).length - 1;
  if (n !== PPT_SCRIPT.expected) throw new Error('.ppt の控えを読む所が ' + n + ' か所あります (部品 ' + name + ')。');
  return PPT_SCRIPT.helpers + src.replace(PPT_SCRIPT.find, () => PPT_SCRIPT.replace);
}

/**
 * 【追加 0.13701】.xls の平滑線でない散布図に印を付ける所を足す。対象の部品 (XLS_SMOOTH.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyXlsSmooth(src, name) {
  if (name !== XLS_SMOOTH.part) return src;
  const n = src.split(XLS_SMOOTH.find).length - 1;
  if (n !== XLS_SMOOTH.expected) throw new Error('.xls の散布図に印を付ける所が ' + n + ' か所あります (部品 ' + name + ')。');
  return XLS_SMOOTH.helpers + src.replace(XLS_SMOOTH.find, () => XLS_SMOOTH.replace);
}

/**
 * 【追加 0.13231】日付の表示を直す。対象の部品 (DATE_FORMAT.part) で、各所が 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyDateFormat(src, name) {
  const p = [DATE_FORMAT, CHART_DATE_FORMAT].find((x) => x.part === name);   // 【変更 0.14241】グラフの描き手が使う 0.91.2 の書式の部品にも
  if (!p) return src;
  for (const e of p.edits) {
    const n = src.split(e.find).length - 1;
    if (n !== p.expected) throw new Error('日付の書式を直す所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(e.find, () => e.replace);
  }
  return src;
}

/**
 * 【追加 0.13791】グラフの軸の題を、軸を置いた側に置く。対象の部品 (CHART_TITLE.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyChartTitle(src, name) {
  if (name !== CHART_TITLE.part) return src;
  for (const e of CHART_TITLE.edits) {
    const n = src.split(e.find).length - 1;
    if (n !== CHART_TITLE.expected) throw new Error('グラフの軸の題を置く所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(e.find, () => e.replace);
  }
  return src;
}
/**
 * 【追加 0.13631】グラフの線と印をプロットの枠で切る。対象の部品 (CHART_CLIP.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyChartClip(src, name) {
  if (name !== CHART_CLIP.part) return src;
  for (const e of CHART_CLIP.edits) {
    const n = src.split(e.find).length - 1;
    if (n !== (e.count ?? CHART_CLIP.expected)) throw new Error('グラフの線を枠で切る所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.split(e.find).join(e.replace);
  }
  return src;
}

/**
 * 【追加】MM_TEXT の EMF では窓・表示域の大きさの記録を読み飛ばす。対象の部品 (EMF_TEXT_EXT.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} name 部品の名前
 */
export function applyEmfTextExtent(src, name) {
  if (name !== EMF_TEXT_EXT.part) return src;
  const n = src.split(EMF_TEXT_EXT.find).length - 1;
  if (n !== EMF_TEXT_EXT.expected) throw new Error('EMF の記録を読む所が ' + n + ' か所あります (部品 ' + name + ')。');
  return src.replace(EMF_TEXT_EXT.find, () => EMF_TEXT_EXT.replace);
}

/**
 * 【追加】行番号・列の記号の書体。対象の部品 (XLSX_HEADER_FONT.part) で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} name 部品の名前
 */
export function applyXlsxHeaderFont(src, name) {
  if (name !== XLSX_HEADER_FONT.part) return src;
  const n = src.split(XLSX_HEADER_FONT.find).length - 1;
  if (n !== XLSX_HEADER_FONT.expected) throw new Error('行番号の書体を決める所が ' + n + ' か所あります (部品 ' + name + ')。');
  return src.replace(XLSX_HEADER_FONT.find, () => XLSX_HEADER_FONT.replace);
}

/**
 * 【追加】グラフの描き手の札の改行と表示形式の長さの上限。対象の部品で 1 か所でないときは例外にする
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyChartLimits(src, name) {
  for (const p of [CHART_LABEL_BREAKS, CHART_FORMAT_LENGTH]) {
    if (name !== p.part) continue;
    const n = src.split(p.find).length - 1;
    if (n !== p.expected) throw new Error('グラフの上限を入れる所が ' + n + ' か所あります (部品 ' + name + ')。');
    src = src.replace(p.find, () => p.replace);
  }
  return src;
}
