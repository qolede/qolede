        // -------------------------------------------------------------------------------------------------
        // 【新設 0.137】← / → (と ◀ ▶ の帯) の移動先を、いま画面に出ている
        // ツリーの並び順で決める。
        //
        // AppState.files は読み込みの最後に「フォルダ表示のツリー順」へ
        // 並べ替えている (buildDirectoryAndMetadata の sortedTreeIds)。
        // そのためフォルダ表示のときは配列の並び = 画面の並びで、
        // 添字を ±1 する従来のやり方でも隣の行に移れていた。
        //
        // ところが v0.96 で既定を分類表示にしたあと、この前提が崩れていた。
        // 分類表示は管理 XML の分類項目 (打合せ簿種類・写真区分など) で
        // ファイルを並べ直した別の木で、AppState.files の並びとは一致しない。
        // 実測 (手元の成果品 / ファイル 757 件) では、
        // 画面の並びと配列の並びが同じ位置にあるのは 306 件だけで、
        // 「→ で次の行に移れる」のは 756 回中 699 回。残り 57 回は
        // 関係のない行へ飛んでいた (例: 打合せ簿の最後の SFC から → を
        // 押すと、画面では次が M0004_01.PDF なのに M0001_01.PDF へ跳ぶ)。
        //
        // そこで TreeView.nodes (画面の木を行きがけ順に並べたもの) をたどる。
        //   ・折りたたまれている枝の中も対象にする。移動先を選ぶと
        //     TreeView.select(id, true) が祖先を自動で開いてくれるので、
        //     「見えていない行に飛んだ」ことにはならない。
        //   ・検索で絞り込んでいるときは、隠れている行 (match=false) を飛ばす。
        //   ・【変更 0.138】フォルダ (分類表示のグループ行を含む) も移動先にする。
        //     0.137 まではファイルだけを移動先にしていたので、ツリーで隣に
        //     見えているフォルダを飛び越していた。フォルダを選んだときは
        //     右ペインにその配下の一覧が出るので、行を 1 つずつ順に見ていく
        //     ぶんには飛ばす理由がない。
        // ツリーがまだ無いときだけ、従来の AppState.files 順に落とす。
        function treeNeighborIndex(dir) {
          const nodes = TreeView.nodes;
          if (!nodes || !nodes.length || !TreeView.idIndex.size) return undefined;
          // 【修正 0.139】起点の決め方と、見つからなかったときの戻り値を直した。
          //  ・プレビュー中の行を第一候補、ツリーの選択を第二候補にする。
          //    (表示モードを切り替えた直後など、片方だけ今のツリーに載って
          //     いないことがある)
          //  ・どちらも載っていないときは undefined ではなく -1 を返す。
          //    undefined は呼び出し側で「ツリーが無い」の合図として使われ、
          //    AppState.files の添字順へ落ちてしまうため。配列の並びは
          //    分類表示の画面の並びと一致しないので、そこへ落ちると
          //    0.137 で直した「関係のない行へ飛ぶ」が再発する。
          const cur = AppState.files[AppState.currentIndex];
          let curId = null;
          if (cur && TreeView.idIndex.has(cur.id)) curId = cur.id;
          else if (TreeView.selectedId != null && TreeView.idIndex.has(TreeView.selectedId)) curId = TreeView.selectedId;
          if (curId == null) return -1;
          for (let k = TreeView.idIndex.get(curId) + dir; k >= 0 && k < nodes.length; k += dir) {
            const n = nodes[k];
            if (!n.match) continue;
            const idx = AppState.fileIdMap.has(n.id) ? AppState.fileIdMap.get(n.id) : -1;
            if (idx < 0) continue;
            return idx;
          }
          return -1;   // ツリーはあるが、この向きにはもう行が無い
        }
        // -------------------------------------------------------------------------------------------------
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.202】ファイル送りの範囲 (NavScope)。UI改善提案_0199 の 6.2。
        //   'folder' (既定) … 今のファイルと同じフォルダ (分類表示では同じ分類) のファイルだけを、
        //                     ツリーの並びで送る。端では止まる。写真を続けて見ている途中で、
        //                     隣のフォルダの一覧へ飛ばないようにするため。
        //   'tree'          … 0.201 までと同じ。ツリーの並びで、フォルダも含めて送る。
        // フォルダ (一覧) を表示しているときは、どちらでもツリーの並びで送る。
        // 検索で絞り込んでいるときは、隠れているファイルを飛ばす。
        const NavScope = {
          KEY: 'edeliv-viewer-nav-scope',
          mode: 'tree',   // 【変更 0.224】既定をツリーの順に (作者の依頼)
          init() {
            try { const v = localStorage.getItem(NavScope.KEY); if (v === 'folder' || v === 'tree') NavScope.mode = v; } catch (e) {}
          },
          set(mode) {
            NavScope.mode = mode === 'tree' ? 'tree' : 'folder';
            try { localStorage.setItem(NavScope.KEY, NavScope.mode); } catch (e) {}
            try { updateNavState(); } catch (e) {}
          },
          // 今のファイルと同じフォルダのファイルの id (ツリーの並び)。範囲を作れないときは null。
          files() {
            const f = AppState.files[AppState.currentIndex];
            if (!f || f.type === 'folder' || !TreeMode.parentIds) return null;
            const pid = TreeMode.parentIds.get(f.id);
            if (!pid) return null;
            const kids = (TreeMode.childIds && TreeMode.childIds.get(pid)) || [];
            return kids.filter(id => {
              if (!AppState.fileIdMap.has(id)) return false;
              const d = AppState.files[AppState.fileIdMap.get(id)];
              if (!d || d.type === 'folder') return false;
              if (TreeView.idIndex && TreeView.idIndex.has(id)) {
                const n = TreeView.nodes[TreeView.idIndex.get(id)];
                if (n && !n.match) return false;
              }
              return true;
            });
          },
          // 【変更 0.230】表示と移動で、実際に適用される範囲を共有する。
          effective() {
            if (NavScope.mode !== 'folder') return { mode: 'tree' };
            const l = NavScope.files();
            const f = AppState.files[AppState.currentIndex];
            if (!l || !f) return { mode: 'tree' };
            const i = l.indexOf(f.id);
            return i < 0 ? { mode: 'tree' } : { mode: 'folder', ids: l, index: i };
          },
          // 同一範囲で送る場合だけ位置を返す (ツリー順に局所件数を混ぜない)。
          position() {
            const scope = NavScope.effective();
            return scope.mode === 'folder' ? { i: scope.index + 1, n: scope.ids.length } : null;
          },
          // 隣の添字。範囲を使わないときは undefined、端なら -1。
          neighbor(dir) {
            const scope = NavScope.effective();
            if (scope.mode !== 'folder') return undefined;
            const j = scope.index + dir;
            if (j < 0 || j >= scope.ids.length) return -1;
            return AppState.fileIdMap.get(scope.ids[j]);
          }
        };
        NavScope.init();
        // -------------------------------------------------------------------------------------------------
        // ツリーがまだ無いときの保険。ここも 0.138 でフォルダを飛ばさなくした。
        // 【変更 0.202】送る範囲が「同じフォルダ」のときは NavScope に従い、端では知らせて止まる。
        function navPrev() {
          const sc = NavScope.neighbor(-1);
          if (sc !== undefined) { if (sc >= 0) showPreview(sc); else showToast('この一覧の最初のファイルです', 'warn'); return; }
          const t = treeNeighborIndex(-1);
          if (t !== undefined) { if (t >= 0) showPreview(t); return; }
          if (AppState.currentIndex - 1 >= 0) showPreview(AppState.currentIndex - 1);
        }
        // -------------------------------------------------------------------------------------------------
        function navNext() {
          const sc = NavScope.neighbor(1);
          if (sc !== undefined) { if (sc >= 0) showPreview(sc); else showToast('この一覧の最後のファイルです', 'warn'); return; }
          const t = treeNeighborIndex(1);
          if (t !== undefined) { if (t >= 0) showPreview(t); return; }
          if (AppState.currentIndex + 1 < AppState.files.length) showPreview(AppState.currentIndex + 1);
        }
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【追加 0.148】参考図の逆引き索引
        //
        // 管理XMLには「この写真の参考図は ○○.jpg」という向きしか書かれていない。
        // 画面で出したいのは逆向き —— 参考図を開いたときの「この図を参照している
        // 写真」—— なので、全ファイルを 1 回走査して逆引きの Map を作る。
        //
        // ● ファイル名の正規化について
        //   XML の参考図ファイル名は、フォルダ付き (PHOTO/REF/位置図.JPG) で
        //   書かれていることがある。一方 AppState.fileNameMap の鍵はファイル名
        //   だけ (位置図.jpg) なので、そのままでは一致せず「参考図が見つかりま
        //   せん」になる。区切り (/ と \) より後ろだけを取り出し、前後の空白を
        //   落として小文字に揃える。全角空白は refFiles を作る時点 (XML 解析)
        //   で半角にしてあるので、ここでは触らない。
        //
        // ● 索引の値を添字にした理由
        //   ファイルの id ではなく AppState.files の添字 (Index) にした。画面側の
        //   showPreview() が添字を受け取るので、そのまま渡せる。添字は files を
        //   並べ替えた後に確定し、それ以降に files へ増えるのは分類ツリー用の
        //   擬似フォルダ (末尾へ push) だけなので、既存の添字はずれない。
        // =================================================================================================
        function normRefName(name) {
          if (!name) return '';
          let t = String(name).trim();
          // フォルダ付きで書かれていたら、ファイル名だけにする
          const cut = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
          if (cut >= 0) t = t.slice(cut + 1);
          return t.trim().toLowerCase();
        }
        // -------------------------------------------------------------------------------------------------
        // AppState.files の並べ替えと fileIdMap / fileNameMap の構築が終わった後に
        // 1 回だけ呼ぶ。走査量は (ファイル数 + 参考図の記載数) で O(n)。
        // 【追加 0.279】名前 (normRefName の形) からファイルの添字を引く (コードレビュー_0277 の R1)。
        // 成果品が 1 つのときは今までどおり AppState.fileNameMap。INDEX_*.XML のある成果品を 2 つ以上開いたときは、
        // from (参照元の添字) と同じ成果品の中のものだけを返す (別の成果品の同じ名前の図を指さない)。無ければ -1
        // 【追加 0.280】ファイルのパス (customPath) から成果品の根 (deliveryOf と同じ形) を引く。ツリーの id を作る前に使う
        function deliveryOfPath(customPath) {
          return deliveryOf(['root'].concat(String(customPath || '').split('/').filter(p => p !== '').slice(1)).join('/'));
        }
        function deliveryOf(id) {
          const s = String(id || '');
          let d = AppState.deliveryCache.get(s);
          if (d !== undefined) return d;
          d = 'root/';
          for (const r of AppState.deliveryRoots) if (s.startsWith(r) && r.length > d.length) d = r;
          AppState.deliveryCache.set(s, d);
          return d;
        }
        function refIndexOf(key, from) {
          if (!key || !AppState.fileNameMap.has(key)) return -1;
          const f = AppState.files[from];
          if (AppState.deliveryRoots.length < 2 || !f) return AppState.fileNameMap.get(key);
          const d = deliveryOf(f.id);
          const hit = (AppState.fileNameAll.get(key) || []).find(i => AppState.files[i] && deliveryOf(AppState.files[i].id) === d);
          return hit === undefined ? -1 : hit;
        }
        function buildRefIndex() {
          AppState.refByMap.clear();
          AppState.refMissing = [];
          // 正規化した名前 → 管理XMLに書かれていたとおりの綴り。欠落を知らせる
          // ときはこちらを出す。小文字に均した名前を見せても、利用者は XML や
          // フォルダの中でそれを探せない。
          const rawOf = new Map();
          AppState.files.forEach((f, index) => {
            if (!f || !f.refFiles || f.refFiles.length === 0) return;
            // 同じ写真が同じ図を 2 回挙げていても 1 回だけ数える
            const seen = new Set();
            f.refFiles.forEach(raw => {
              const key = normRefName(raw);
              if (!key || seen.has(key)) return;
              seen.add(key);
              if (!rawOf.has(key)) rawOf.set(key, String(raw).trim());
              let list = AppState.refByMap.get(key);
              if (!list) { list = []; AppState.refByMap.set(key, list); }
              list.push(index);
            });
          });
          // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図を
          // 数える。これは成果品の不備なので、読み込みが終わった時点で 1 度だけ
          // 知らせる。押してみるまで分からない、という状態を避ける。
          // 【変更 0.280】成果品を 2 つ以上開いたときは、写真ごとに同じ成果品の中で引けるかを見る (コードレビュー_0279 の
          // C4・Codex R5)。0.279 は全体の名前で見ていたので、A に無い参考図でも B に同じ名前の図があると数えなかった
          // (開こうとすると「見つかりませんでした」になる)。数えるのは成果品ごとに 1 回で、名前に成果品のフォルダ名を添える
          AppState.refByMap.forEach((list, key) => {
            const raw = rawOf.get(key) || key;
            if (AppState.deliveryRoots.length < 2) {
              if (!AppState.fileNameMap.has(key)) AppState.refMissing.push(raw);
              return;
            }
            const seen = new Set();
            for (const i of list) {
              if (refIndexOf(key, i) >= 0) continue;
              const d = deliveryOf(AppState.files[i].id);
              if (seen.has(d)) continue;
              seen.add(d);
              const dn = d === 'root/' ? ((AppState.projectInfo && AppState.projectInfo.folder) || '成果品') : d.replace(/\/$/, '').split('/').pop();
              AppState.refMissing.push(dn + ' の ' + raw);
            }
          });
        }
        // -------------------------------------------------------------------------------------------------
        // 参考図 → その図を参照している写真。Index の配列を返す (無ければ空配列)。
        // 呼び出し側が並べ替えても索引が壊れないよう、控えを返す。
        function refSourcesOf(fileObj) {
          if (!fileObj || !fileObj.name) return [];
          const key = normRefName(fileObj.name);
          const list = AppState.refByMap.get(key);
          if (!list) return [];
          // 【変更 0.279】成果品が複数あるときは、この図を引き当てる写真 (同じ成果品のもの) だけ (コードレビュー_0277 の R1)
          const me = AppState.fileIdMap.get(fileObj.id);
          if (AppState.deliveryRoots.length < 2 || me === undefined) return list.slice();
          return list.filter(i => refIndexOf(key, i) === me);
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.152】ツリーの行末に付ける参考図の印。
        //   🗺️     この写真は参考図を持つ
        //   📷 n   この図を n 枚の写真が参照している
        // 逆引き索引 (buildRefIndex) が出来た後でないと枚数が分からないので、
        // 呼べるのはツリーを組み終えた後だけ。
        //
        // 【重要】素の文字列を返す。ツリーのノードの text は HTML ではない。
        // buildNativeTreeData が jsTreeNode.text から
        //   rawText = text.replace(/<[^>]*>?/gm, '')
        // でタグを落として作っており、描画側もその素の文字列を出す。ここで
        // <span> を返すと、行に生のタグがそのまま並ぶ (実測で確認)。
        function treeRefMark(f) {
          if (!f) return '';
          if (f.hasRef) return '  🗺️';
          const n = refSourcesOf(f).length;
          return n > 0 ? '  📷' + n : '';
        }
        // -------------------------------------------------------------------------------------------------
        window.jumpToFileName = function(fileName) {
          // 【修正 0.148】参考図ファイル名はフォルダ付きで書かれていることが
          // あるので、ファイル名だけに正規化してから索引を引く。
          // これまでは PHOTO/REF/位置図.JPG のような値がそのまま鍵にされ、
          // ファイルが同梱されていても「見つかりません」になっていた。
          const lowerName = normRefName(fileName);
          // 【修正後】Mapからの高速取得
          const index = refIndexOf(lowerName, AppState.currentIndex);   // 【変更 0.279】見ている写真と同じ成果品の中の図 (R1)
          if (index !== -1) {
            // 【追加 0.149】飛ぶ前に見ていた写真を控える。飛び先で「写真に戻る」
            // を出すのに使う。同じファイルへの空振りは控えない。
            // 【変更 0.245】控え方と基準の決め方を帯の札と同じにする (RefStrip.openRef)。
            // 右下の参考図ボタンと属性の「開く」がここを通る。
            RefStrip.openRef(index);
          } else {
            // 【修正 v0.89】ここは fileName を出すべき箇所だが、スコープに存在しない
            // xmlFile を参照していたため ReferenceError になり、
            // 「参考図が見つからない」ときに何も通知されず無反応に見えていた。
            showToast(`指定された参考図ファイル (${fileName}) が見つかりませんでした。電子成果品フォルダ内にファイルが存在するか確認してください。`, 'warning');
            //            alert("指定された参考図ファイル (" + fileName + ") が見つかりませんでした。\n電子成果品フォルダ内にファイルが存在するか確認してください。");
          }
        };
