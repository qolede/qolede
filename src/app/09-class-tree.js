        // =================================================================================================
        // 【v0.95】分類表示モードのツリーを組み立てる
        //
        // フォルダ表示のツリーをたどり、分類定義を持つフォルダ (PHOTO / DRAWING) に
        // 出会ったら、その配下を「実フォルダ構成」から「分類階層」に差し替える。
        // それ以外のフォルダはそのまま。
        // グループノードは AppState.files にも type:'folder' として登録し、
        // groupMembers に直下の子 id を持たせる。これでグループを選ぶと、その
        // グループの写真だけがサムネイル一覧に出る。
        // =================================================================================================
        const GROUP_ID_SEP = '::g::';   // 実パスには絶対に現れない区切り

        // 【追加 0.104】分類ノードのラベル。
        // 要領は「対象工種」などをコードで記録するので、XML には 001 のような値しか
        // 入っていないことがある。それだけ出しても何の階層か分からないため、
        // 値が数字・英数字だけのコードに見えるときは階層名を前に付ける。
        //   'ボックスカルバート' → そのまま
        //   '001'               → '対象工種 001'
        function labelForGroup(levelName, value) {
          const v = String(value == null ? '' : value).trim();
          if (!v || !levelName) return v;
          // 全角/半角の英数字・記号だけで、日本語(かな・漢字)を含まない短い値をコードとみなす
          const hasJa = /[぀-ヿ㐀-鿿]/.test(v);
          const looksCode = !hasJa && v.length <= 8 && /^[0-9A-Za-z０-９Ａ-Ｚ\-_.]+$/.test(v);
          return looksCode ? levelName + ' ' + v : v;
        }

        // 【追加 0.104】要領・基準に載っているフォルダ名の一覧。
        // 工事完成図書 / 業務成果 / 地質・土質調査 / 測量 の各要領で規定されている
        // フォルダ名を集めたもの。ここに無い名前のフォルダには「要領外」を付ける。
        // ※ 管理ファイル(INDEX_C.XML 等)でフォルダ名が宣言されているものは、
        //    この一覧に無くても要領に沿ったものとして扱う(要領の版・分野違いを拾うため)。
        const SPEC_FOLDER_NAMES = new Set([
          // 工事完成図書
          'DRAWINGS', 'DRAWINGF', 'MEET', 'PLAN', 'PHOTO', 'OTHRS', 'SPEC',
          'ICON', 'REGIST', 'MAINT',
          // 業務成果
          'REPORT', 'DRAWING',
          // 写真の下位
          'PIC', 'DRA',
          // 地質・土質調査
          'BORING', 'BORELOG', 'BOREHOL', 'BORELIST', 'BOREPIC', 'LOG',
          'DATA', 'TEST', 'LOGTEST',
          // 測量
          'SURVEY', 'SUCLT', 'SUEHT', 'SUKHT', 'SUCHM', 'SUOTHRS', 'SUIDX'
        ]);

        // 打合せ簿・その他資料のサブフォルダは ORG001 … のような連番になる。
        const SPEC_FOLDER_PATTERNS = [/^ORG\d{3}$/];

        function isSpecFolder(name, folderOrderMap, nodeId) {
          const n = String(name || '').toUpperCase();
          if (!n) return true;
          if (SPEC_FOLDER_NAMES.has(n)) return true;
          if (SPEC_FOLDER_PATTERNS.some(re => re.test(n))) return true;
          // 管理ファイルでフォルダ名が宣言されていれば、要領に沿ったものとみなす
          if (folderOrderMap && nodeId) {
            const rel = String(nodeId).replace(/^root\/?/, '').toLowerCase().replace(/\/$/, '');
            if (folderOrderMap[rel]) return true;
          }
          return false;
        }

        // フォルダ構成のツリーから、「分類」表示用のツリーを作る。
        //
        // フォルダ表示が実際のフォルダ階層そのままなのに対し、分類表示は
        // 管理 XML の項目 (工種・写真区分・打合せ簿種類など) でまとめ直したもの。
        // 市販の電子納品ソフトの左ツリーと同じ読み方ができるようにするため。
        // 分類に使える項目が 1 つも無い成果品では produced が false のままになり、
        // 呼び出し側が分類表示を諦めてフォルダ表示のままにする。
        function buildClassTreeData(nativeTreeData) {
          let produced = false;

          // 部分木から葉(ファイル)ノードを集める
          const collectFiles = (node, out) => {
            if (!node.children || node.children.length === 0) {
              if (node.icon !== '📁') out.push(node);
              return;
            }
            node.children.forEach(c => collectFiles(c, out));
          };

          const buildGroups = (fileNodes, spec, baseId) => {
            // 各ファイルの分類パス (空は詰める)
            const entries = [];
            for (const fn of fileNodes) {
              const idx = AppState.fileIdMap.get(fn.id);
              const meta = (idx === undefined) ? null : AppState.files[idx];
              const g = meta && meta.group ? meta.group : null;
              // 【v1.00】分類表示では、親のグループノードが既に区分・工種を示しているので、
              // 行のラベルから「[施工状況写真]」のような接頭辞を落として表題だけにする。
              // (フォルダ表示側のラベルは触らない。あちらでは種類が分からないため)
              let node = fn;
              if (meta && meta.title && meta.title !== fn.text) {
                // 【修正 0.152】表題だけに差し替えるとき、行末の印まで落としていた。
                // フォルダ表示には出る 🗺️ (参考図あり) が分類表示では消えており、
                // 0.152 で足した 📷 n (この図を参照している写真の枚数) も同じだった。
                // 印だけ付け直す。ここは buildRefIndex の後に走るので枚数が分かる。
                node = Object.assign({}, fn, { text: meta.title + treeRefMark(meta) });
              }
              entries.push({ node: node, values: g ? g.values.slice() : null });
            }
            // optional の階層は、値が1種類以下なら丸ごと省く
            spec.levels.forEach((lv, li) => {
              if (!lv.optional) return;
              const distinct = new Set();
              entries.forEach(e => { if (e.values && e.values[li]) distinct.add(e.values[li]); });
              if (distinct.size <= 1) entries.forEach(e => { if (e.values) e.values[li] = ''; });
            });

            // 分類情報のないファイルは末尾のバケツへ
            const ungrouped = [];
            const rootBucket = { children: new Map(), files: [] };
            for (const e of entries) {
              if (!e.values) { ungrouped.push(e.node); continue; }
              const path = [];
              spec.levels.forEach((lv, li) => {
                const v = e.values[li];
                if (v) path.push({ level: lv.name, value: v });
              });
              if (path.length === 0) { ungrouped.push(e.node); continue; }
              let cur = rootBucket;
              for (const p of path) {
                if (!cur.children.has(p.value)) {
                  cur.children.set(p.value, { children: new Map(), files: [], level: p.level, value: p.value });
                }
                cur = cur.children.get(p.value);
              }
              cur.files.push(e.node);
            }

            // 【v0.96】showEmpty 指定の階層は、基準の値をすべて並べる (0 件も出す)。
            // 最初に実際に使われている階層に対してだけ適用する。
            const firstLevel = spec.levels.find((lv, li) =>
              entries.some(e => e.values && e.values[li]));
            if (firstLevel && firstLevel.showEmpty && spec.order[firstLevel.name]) {
              for (const v of spec.order[firstLevel.name]) {
                if (!rootBucket.children.has(v)) {
                  rootBucket.children.set(v, {
                    children: new Map(), files: [], level: firstLevel.name, value: v
                  });
                }
              }
            }

            // 並び順: 基準に定義がある階層はその順、無ければ日本語ロケール順
            // 【変更 0.227】「及び」と「および」の表記の揺れは同じものとして照らし合わせる (コードレビュー_0226 の N1)
            const normOrder = v => String(v).replace(/および/g, '及び');
            const sortKeys = (keys, levelName) => {
              const fixed = spec.order[levelName] ? spec.order[levelName].map(normOrder) : null;
              return keys.sort((a, b) => {
                if (fixed) {
                  const ia = fixed.indexOf(normOrder(a)), ib = fixed.indexOf(normOrder(b));
                  if (ia >= 0 && ib >= 0) return ia - ib;
                  if (ia >= 0) return -1;
                  if (ib >= 0) return 1;
                }
                return String(a).localeCompare(String(b), 'ja');
              });
            };

            let total = 0;
            // ここで作った分類ノードの実体 (id → レコード)
            const groupRecs = new Map();
            const emit = (bucket, idPrefix) => {
              const out = [];
              const keys = sortKeys([...bucket.children.keys()],
                bucket.children.size ? bucket.children.values().next().value.level : '');
              for (const k of keys) {
                const b = bucket.children.get(k);
                const gid = idPrefix + GROUP_ID_SEP + k;
                const kids = emit(b, gid);
                // 件数はこのグループ配下のファイル総数
                let n = 0;
                const countFiles = x => { n += x.files.length; x.children.forEach(countFiles); };
                countFiles(b);
                const memberIds = kids.map(c => c.id);
                const groupRec = {
                  id: gid, name: k, type: 'folder', file: null,
                  attrHtml: '<div class="attr-row attr-header">分類: ' + escapeHtml(b.level) + '</div>' +
                    '<div class="attr-row"><span class="attr-tag">' + escapeHtml(b.level) + '</span> ' + escapeHtml(k) + '</div>' +
                    '<div class="attr-row"><span class="attr-tag">件数</span> ' + n + ' 件</div>',
                  tooltip: '', hasRef: false, refFiles: [],
                  smartLabel: k, groupMembers: memberIds
                };
                AppState.files.push(groupRec);
                // 【性能改善 0.104】あとで groupMembers を直すときに
                // AppState.files を線形探索しないよう、ここで控えておく。
                groupRecs.set(gid, groupRec);
                // 0 件の分類は件数を出さない (市販ソフトの見え方に合わせる)
                // 【修正 0.104】値がコードだけ (図面の「対象工種」= 001 など) だと
                // 何の階層か分からず、実在するフォルダと見分けもつかない。
                // コードらしい値のときだけ階層名を前に出す。
                out.push({ id: gid, text: labelForGroup(b.level, k) + (n > 0 ? '  (' + n + ')' : ''),
                  icon: '📁', isGroup: true,
                  state: { collapsed: true }, children: kids.length ? kids : undefined });
                total += 0;
              }
              // このバケツに直接ぶら下がるファイル
              for (const f of bucket.files) out.push(f);
              return out;
            };

            const result = emit(rootBucket, baseId);
            // グループノードの groupMembers に、直下のファイルも足しておく
            const fixMembers = (nodes) => {
              nodes.forEach(nd => {
                if (nd.icon !== '📁') return;
                // 【性能改善 0.104】以前はノードごとに AppState.files を
                // findIndex で線形探索していた (分類ノード数 × 全ファイル数)。
                // fileIdMap → 直前に控えた groupRecs の順で引く。
                const i = AppState.fileIdMap.get(nd.id);
                const rec = (i !== undefined) ? AppState.files[i] : (groupRecs.get(nd.id) || null);
                if (rec && nd.children) rec.groupMembers = nd.children.map(c => c.id);
                if (nd.children) fixMembers(nd.children);
              });
            };
            fixMembers(result);

            if (ungrouped.length) {
              const gid = baseId + GROUP_ID_SEP + '(分類情報なし)';
              AppState.files.push({
                id: gid, name: '(分類情報なし)', type: 'folder', file: null,
                attrHtml: '<div class="attr-row attr-header">分類情報なし</div>' +
                  '<div class="attr-row attr-note">XML に分類項目が見つからなかったファイルです。</div>',
                tooltip: '', hasRef: false, refFiles: [],
                smartLabel: '(分類情報なし)', groupMembers: ungrouped.map(f => f.id)
              });
              result.push({ id: gid, text: '(分類情報なし)  (' + ungrouped.length + ')', icon: '📁',
                state: { collapsed: true }, children: ungrouped });
            }
            return result;
          };

          const transform = (nodes) => nodes.map(n => {
            // フォルダ名 (id の末尾) で分類定義を引く
            const leafName = String(n.id).split('/').pop();
            const hit = (n.icon === '📁') ? groupSpecForFolder(leafName) : null;
            if (hit) {
              const files = [];
              collectFiles(n, files);
              const withGroup = files.filter(f => {
                const i = AppState.fileIdMap.get(f.id);
                return i !== undefined && AppState.files[i] && AppState.files[i].group;
              });
              if (withGroup.length > 0) {
                produced = true;
                return Object.assign({}, n, { state: { collapsed: false }, children: buildGroups(files, hit.spec, n.id) });
              }
            }
            if (n.children && n.children.length) {
              return Object.assign({}, n, { children: transform(n.children) });
            }
            return n;
          });

          const out = transform(nativeTreeData);
          // 分類情報が 1 件も無ければ、分類モードを出さない
          if (!produced) return nativeTreeData;
          // 追加したグループノードを id 索引に登録する
          AppState.files.forEach((f, i) => {
            if (String(f.id).includes(GROUP_ID_SEP)) AppState.fileIdMap.set(f.id, i);
          });
          return out;
        }

        // =================================================================================================
        // 【v0.95】ツリーの表示モード (フォルダ / 分類)
        // =================================================================================================
        const TreeMode = {
          KEY: 'edeliv-viewer-treemode',
          current: 'folder',
          trees: null,
          hasGroups: false,
          init() {
            let m = null;
            try { m = localStorage.getItem(TreeMode.KEY); } catch (e) {}
            // 【v0.96】既定を「分類」にした。電子成果品は要領・基準に沿った分類で
            // 見るのが本来なので、最初からその並びを出す。
            // 利用者が明示的に「フォルダ」を選んでいればそれを尊重する。
            if (m !== 'folder' && m !== 'group') m = 'group';
            if (m === 'group' && !TreeMode.hasGroups) m = 'folder';
            TreeMode._syncButtons();
            TreeMode.apply(m, true);
          },
          // 【v0.97】いま表示しているツリーの「直下の子」を id で持つ。
          // 右ペインの一覧はこれを見るので、ツリーの見え方と必ず一致する。
          childIds: new Map(),
          // 【追加 0.103】「一階層上へ(↑)」用の親 id。以前は id 文字列を
          // 最後の '/' で切って親を求めていたため、分類ツリーのグループ id
          // (…::g::…)やフォルダ名に '/' を含まない構成では実際の親と一致せず、
          // ルート→完成図→001→*.sfc で↑を押すと2階層上の「完成図」へ
          // 飛んでいた。表示中のツリーそのものから親子関係を作る。
          parentIds: new Map(),
          // 【追加 0.104】各ノード配下の「ファイル(葉)」の総数。
          // ステータスバーの「下位合計」に使う。表示のたびに数え直すと
          // ノード数×深さの走査になるので、ツリーを作るときに1回で求める。
          leafCounts: new Map(),
          _indexChildren(nodes) {
            // 戻り値 = そのリスト配下の葉の総数(後順走査で1回だけ数える)
            const walk = (list, parentId) => {
              let leaves = 0;
              for (const n of list) {
                if (parentId !== undefined) TreeMode.parentIds.set(n.id, parentId);
                if (n.children && n.children.length) {
                  TreeMode.childIds.set(n.id, n.children.map(c => c.id));
                  const sub = walk(n.children, n.id);
                  TreeMode.leafCounts.set(n.id, sub);
                  leaves += sub;
                } else {
                  TreeMode.childIds.set(n.id, []);
                  TreeMode.leafCounts.set(n.id, 0);
                  leaves++;
                }
              }
              return leaves;
            };
            TreeMode.childIds = new Map();
            TreeMode.parentIds = new Map();
            TreeMode.leafCounts = new Map();
            walk(nodes || [], undefined);
          },
          apply(mode, silent) {
            if (!TreeMode.trees) return;
            if (mode === 'group' && !TreeMode.hasGroups) mode = 'folder';
            TreeMode.current = mode;
            TreeMode._indexChildren(TreeMode.trees[mode]);
            if (!silent) { try { localStorage.setItem(TreeMode.KEY, mode); } catch (e) {} }
            // 現在の選択を覚えておき、切り替え後も同じファイルを選び直す。
            //
            // 【修正 0.139】切り替え先に無い id のとき、以前は選択を復元せず
            // そのまま放置していた。ファイルの id は両方のツリーで共通なので
            // 大半は無事だが、フォルダ・グループの行は片方にしか無い。
            // 実測 (手元の成果品): 分類表示にしか無い行が 104、フォルダ表示に
            // しか無い行が 3 (root/MEET/ORG, root/PHOTO/PIC, root/PHOTO/DRA)。
            // 放置すると TreeView.selectedId も AppState.currentIndex も
            // 「今のツリーに載っていない行」を指したままになり、
            //   ・ツリーの反転表示が消える
            //   ・treeNeighborIndex() が起点を見つけられず、←/→ が
            //     AppState.files の添字順に落ちる (0.137 で捨てた挙動)
            //   ・↑(一階層上へ) やステータスバーの件数も噛み合わない
            // という状態になっていた。実在する祖先まで寄せて選び直す。
            const keep = TreeView.selectedId;
            initTrees(TreeMode.trees[mode]);
            const target = TreeMode._nearestExisting(keep);
            if (target) {
              const idx = AppState.fileIdMap.has(target) ? AppState.fileIdMap.get(target) : -1;
              // 同じ行なら選択だけ、別の行に寄せたならプレビューも合わせる
              if (target !== keep && idx >= 0) showPreview(idx);
              else TreeView.select(target, true);
            }
            TreeMode._syncButtons();
            if (TreeView.filterText) TreeView.filter(document.getElementById('tb-search').value, { scroll: 'selected' });
            updateNavState();  // 0.230: 同じファイルを維持した分類切替でも送り表示を更新
          },
          // 表示中のツリーに実在する、いちばん近い祖先の id を返す。
          // グループ id (…::g::…) は末尾の区切りから、実パスは末尾の '/' から
          // 1 段ずつ落とす。どこにも当たらなければ null。
          _nearestExisting(id) {
            let t = id;
            for (let i = 0; t && i < 64; i++) {
              if (TreeView.idIndex.has(t)) return t;
              const g = t.lastIndexOf(GROUP_ID_SEP);
              if (g > 0) { t = t.slice(0, g); continue; }
              const s = t.lastIndexOf('/');
              if (s > 0) { t = t.slice(0, s); continue; }
              return null;
            }
            return null;
          },
          _syncButtons() {
            const bf = document.getElementById('tb-mode-folder');
            const bg = document.getElementById('tb-mode-group');
            if (bf) bf.classList.toggle('active', TreeMode.current === 'folder');
            if (bg) {
              bg.classList.toggle('active', TreeMode.current === 'group');
              bg.disabled = !TreeMode.hasGroups;
              bg.title = TreeMode.hasGroups
                ? '写真は 写真区分→工種→種別→細別、図面は 図面種類→工種 でまとめて表示します'
                : 'この成果品には分類情報を持つ XML がありません';
            }
          },
          toggle() { TreeMode.apply(TreeMode.current === 'group' ? 'folder' : 'group'); }
        };

