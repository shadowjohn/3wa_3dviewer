# Blender 原生檔案預覽（.blend）與 Live Sync

本機開發候選版 20270101.002。Windows Portable 不附 Blender；現有本機 Blender 3.6 以上是相容性目標，實測版本及證據見下方。本功能不依賴 MCP Blender、也不必先開 Blender GUI。

## 使用方式

1. 拖曳 .blend、Ctrl+O、使用命令列 `3wa_3dviewer.exe "D:\模型 資料夾\NSR.blend"`，或於「設定 · 檔案關聯」將 .blend 加入 Windows「開啟方式」候選（不改 Blender 預設應用程式）。
2. 自動偵測本機 Blender；設定可填 Blender 執行檔或目錄、瀏覽選擇、測試、偵測顯示版本。優先已設定路徑，再 `BLENDER_PATH`（檔案或資料夾）；其餘自動偵測 PATH、Windows Blender Foundation、Linux 常見安裝位置並選支援的較新版本。指定路徑失敗時提示，不默默換版本。
3. 開啟第一個檔案後，左側 Blender 編輯、右側 Viewer。模型資訊保留 .blend 檔名與原始大小、GLB 大小、Blender 版本、轉檔耗時、快取命中與兼容性警告。
4. 右側「Blender Live Sync」勾選自動同步（預設關閉）。Blender 存檔後，Viewer 等待寫入穩定才自動轉換；監聽父資料夾並輪詢補償，以支援原檔被原子替換。只監聽目前來源及已記錄外部資源，忽略 .blend1、.blend2 備份。轉檔期間原畫面留著，候選通過 GLB 檢查及 Three.js 載入才替換；失敗保留原畫面。保持鏡頭、OrbitControls 目標、FOV/Zoom、背景、曝光、格線/燈光、材質顯示、手動方向，動畫維持相容的 clip 狀態；不重跑 Fit Camera。錄影期間凍結資料，結束後才套用待更新模型。
5. 可隨時「立即重新載入」（仍可命中快取）、「強制重新轉換」、取消轉檔、「使用 Blender 編輯原始檔」、「另存 GLB」，或由設定清除轉換快取。編輯本身會開啟正常 Blender 視窗；背景轉檔不會。
6. 旋轉 MP4/GIF、截圖與原有 GLB 操作仍可用；比較錄影可選 GLB 或 .blend。導演、Camera Path、Camera Preset 及 MCP 接受 .blend 來源，由同一轉換模組產生渲染資料。錄影 job 只使用自己的唯讀 GLB 快照，快取清除或 Blender 後續存檔不會改變本次影格。開啟導演腳本或錄影 MCP 使用現有 capture-policy 本機根目錄白名單，不放行系統暫存目錄。

## 離線架構與快取

`src/blend-preview.cjs` 呼叫本機 Blender，以 `spawn`、argv 陣列、`shell:false`、Windows 隱藏命令列方式執行。只使用專案可信任的 `scripts/blender/export_glb.py`，`--background --factory-startup --disable-autoexec --python-exit-code 1 --python ... -- 本機輸入 本機輸出 報表`；腳本透過 `bpy.ops.wm.open_mainfile(..., use_scripts=False)` 開啟，再使用內建 glTF exporter。支援的 Blender 版本另加 `--offline-mode`。未自行解析 .blend 二進位；不把原始 .blend 讀進 Node.js 記憶體、不改寫、不上傳、不開 Blender 視窗。

正常資料目錄是既有 portable-data，唯讀時使用使用者資料目錄；快取轉檔檔案放在專用 `blend-v1` 子目錄，不在模型來源目錄留下 GLB。可攜版與 MCP 在同一 portable 目錄共用設定及快取。Cache key 包含 canonical source path、Blender 執行檔指紋與版本、可信任匯出腳本 SHA256、匯出設定；metadata 驗證檔案大小、mtime/ctime/inode、可追蹤依賴指紋並驗證 GLB 完整性與 SHA，不必對未異動 .blend 做全檔雜湊。暫存輸出驗證後以新 immutable generation 與 atomic JSON index 發布。多個同一模型的轉檔共享工作或由 per-key lock 排隊；第二次未異動命中不啟 Blender（包括 version probe）。損毀會重轉；強制轉換要求新 generation。

清除快取只清自有命名的 GLB/index/version 記錄；遇轉檔中的 lock 先提示。快取自動清理目標 2 GiB 或 120 個 GLB，且清理 30 天未使用項目；本次有效輸出例外保留。Viewer 為實際顯示中的 generation 暫時保存獨立 session GLB；錄影 job 也會 pin 並建立私有快照，避免被 LRU 或清除快取影響。正常關閉移除自有 session 與目前轉檔；異常強制退出可能留下孤立 session/cache job，確認沒有 Viewer/MCP process 使用後可手動清理該專用資料。

## Blender / glTF 支援與限制

- 保留可轉換 Mesh、UV、Normal、Vertex Color、原始名稱、父子階層、Object Transform、PBR、外部/內嵌圖片材質、骨架/skin、Shape Keys 與 Actions。Z-up 只轉一次至 glTF Y-up；啟用 Blender 單位系統時按場景單位比例轉成公尺。第一版以目前活動場景預覽。
- 普通 Modifier 儘可能在隔離的記憶體場景套用；有 Shape Keys 不強制套用可能破壞變形的其他 Modifier；Armature 由 exporter 處理。靜態 Geometry Nodes 直接產生 Mesh 的情形，在無 Shape Keys/Armature 的網格隔離記憶體場景套用以保留可轉換結果；與 Shape Keys/Armature 混用、GN 動態動畫、非網格或 instance 結果會警告或跳過不相容節點，保留骨架/形變優先。
- 離線支援限本機模型所在目錄及其子目錄內的可追蹤外部資源（相對路徑推薦）；跨目錄、UNC、URL、逃逸 symlink 等拒絕輸出。可追蹤常見 image、linked .blend library 等；缺失、UDIM、動態序列/影片、程序化材質、節點群與特殊 Shader、粒子、煙霧、流體、布料/其他模擬可能不完整，會提供警告。不自動昂貴材質烘焙，不保證跨 Blender 版本輸出完全相同。
- Blender 活動場景以 glTF exporter 規範轉換；多 Blender Scene、渲染 compositor、自訂 Python、模擬快取以及原生 Blender 材質/燈光語義非保真工作流程。若模型必須完整保持這些效果，請改用 Blender 渲染或自行烘焙。
- 主流程目前限制輸入 .blend、外部資源合計、GLB 各 1 GiB，外部依賴 4096、Blender 物件/網格頂點限額（10 萬 / 1000 萬）、背景工作 180 秒及 stdout/stderr 上限；錄影/導演保留原功能較小的 GLB/總量限制。大規模 Geometry Nodes、subdivision 仍可能耗用很多記憶體；未宣稱具有作業系統硬 RAM 上限。

## 安全界線

Electron renderer 保留 sandbox、contextIsolation、Node integration 關閉；外部 HTTP、WebSocket 與 GLB 外部 URI 被拒。來源根白名單必須先解析 realpath，才允許 MCP/導演轉檔；錄影只給該次私有 job 資料，不新增全域暫存白名單。Blender 子程序清理外掛/Python 啟動環境，指定可信腳本，不執行模型內嵌 Python，不導入用戶外掛；Linux 以子程序群組、Windows 以指定子程序 PID tree 取消。原始 .blend 只讀取，不保存。正常工作不需要網路。

**這不是完整的 OS 級安全沙箱。** Blender 解析 .blend 時可能在 Python 能檢查依賴前載入 linked libraries、記憶體中解析資料；第三方檔案可能觸發 Blender/C/C++ 解析器漏洞。--disable-autoexec 並不隔離本機讀取或作業系統呼叫，舊版 Blender 也可能沒有 --offline-mode。第一版請只開啟自己製作或可信來源的檔案；對不受信任來源應使用低權限隔離帳號、Windows Sandbox/VM 或 Linux namespace/bubblewrap，僅唯讀掛入核准模型目錄、只寫專用快取、阻斷網路並限制 CPU/RAM，再執行 Blender。這種 OS 沙箱部署與設定因主機版本及 GPU/套件而異，本版未自動建立、未驗證強制隔離；不聲稱已阻止任意惡意檔案的所有資源存取。

## MCP / Linux Headless / Web 匯出

既有 `node scripts/mcp-server.cjs <核准來源根目錄>` 使用 portable 或使用者設定，不需 Electron UI；可用 `BLENDER_PATH`。既有 `record_model_turntable`、`record_model_camera_path`、`record_director_scene`、`record_model_camera_preset`及 `capture_model_views`、`inspect_model` 接受允許範圍內的 .blend。MCP 證據及錄影收據的 SHA256 指實際使用的 GLB 快照，不是 .blend 檔案 SHA256；來源名稱及可用轉檔資料另列。具體參數/既有 schemas 見原文件。

導演 `objects[].file` 可為 JSON 腳本目錄內相對路徑，如 `models/NSR150.blend` 或 `models/CBR1000RR.blend`。Web 匯出時 `scripts/export-director-web.cjs` 產生對應 GLB，而非讓瀏覽器執行 Blender/Python；同一來源重用一份 snapshot。Linux Electron 截圖/錄影仍需原有圖形環境/Xvfb、FFmpeg 及依賴，不必 GUI 設定視窗；本次 Windows 測試不能取代 Linux 真機驗收。

## 測試與封裝

- `npm test`：可執行的 unit/regression 測試；本機存在 Blender 時會產生 synthetic fixture，測 Unicode、外部/packed PBR、父子、modifier、骨架/動畫、morph、快取/依賴/取消及資料源安全。
- `npm run build`；`node scripts/test-blend-capture.cjs`：MCP 真實 Blender、Electron WebGL、FFmpeg 截圖/錄影、Director、Preset、Web export 與 GLB 回歸。
- `node scripts/test-blend-sync.cjs`：單獨產生合成 .blend，開啟實際 Viewer，由背景 Blender 以存檔操作修改同一份檔案，檢查真實 Live Sync、拒壞檔、保持鏡頭和材質/格線、重載 GPU 資源、取消、固定錄影 snapshot，保存報告及截圖。
- 本機隔離候選封裝：`node scripts/package.cjs --preview=blend20270101b`，不覆蓋正式版。封裝後腳本在 `resources/app/scripts/blender/export_glb.py`，Blender 可直接從本機檔案讀取。 `node scripts/test-blend-sync.cjs "<候選資料夾>\3wa_3dviewer.exe" --packaged` 可重跑 Portable smoke。


### .001 開發候選真實驗收（2027-01-01）

Windows 11、Blender 5.3.1、Electron WebGL、FFmpeg；Synthetic fixtures，不接觸使用者模型或既有 Blender GUI。

- Backend 測試：實際 Unicode/空白/特殊字元、外部及內嵌貼圖、linked .blend、骨架、Shape Keys/Actions、Modifier、場景 0.01 公尺單位、快取第一次約 2.09 秒 / 第二次 23 ms；另起 Node process 禁止 spawn 後仍能命中快取。真實轉檔取消後，獨立工作資料與 lock 已清除。
- 開發版 Live Sync：`qa/blend-sync-JBq8FU/summary.json`，首次轉檔 2.067 秒；真實 Blender save 轉檔 1.804 秒、Mesh 4→5 / 三角面 121→241。保留原相機/Zoom/FOV/曝光/模型方向、燈光、格線。損毀原檔／renderer 拒絕均保留舊畫面，兩次快取重載均命中，GPU 記憶體計數 6 geometries / 4 textures 無累積；1 秒 30 幀錄影的 GLB SHA 固定且存檔等錄影後才重新轉換，快速切換也解除舊監聽。前後 source hashes 證明 Viewer 不寫原檔（僅測試程式刻意變更合成檔）。
- MCP 開發版驗收：`qa/blend-capture-gnpAir/result.json`，inspect/capture/turntable 30 幀/Camera Path 30 幀/雙模型 Director 30 幀/Preset 108 幀及 Web GLB 匯出、GLB 參考圖層回歸、白名單拒絕與原檔 SHA 不變全部通過。
- 選用既有 DWG/DGN helper 此家機未安裝，CAD 單元回歸可執行但未真實實檔轉換；實際 Blender 只驗 5.3.1，其他版本及 Linux 真機仍需獨立確認。沒有 GUI Blender MCP 的依賴。

### .002 Geometry Nodes 修正

額外實際 fixture 證實 Blender 5.3.1 原生 exporter 在 export_apply=False 且 base mesh 空時可能漏掉 Geometry Nodes 產生的 Mesh；本修訂針對非 rig/morph 靜態 GN 在隔離記憶體生成網格，保留 Vertex Color、Normal，並略過會讓 glTF 遺漏 skin 的不相容 GN。實測 evaluated GN cube 索引至少 36、Vertex COLOR_0、NORMAL、morph targets、skin 和警告皆正確。


### 最終 .002 候選真實驗收

| 項目 | 已驗收 | 限制／未驗 |
| --- | --- | --- |
| 本機 Blender 偵測／候選 | Windows Portable 無 BLENDER_PATH 自動找出 5.3.1；明確指定路徑、錯誤路徑測試 | 3.6 至其他 5.x 版本為支援目標，未各版本實機驗證；非已安裝的 Blender 不打包 |
| Mesh / UV / Normal / Vertex Color、PBR、圖檔 | 合成模型、外部貼圖、packed texture、linked library、Vertex COLOR_0 與 Normal 均實際 GLB 讀回 | 程序化、UDIM、序列圖、影片、特殊 Shader、貼圖不存在或跨目錄不能保證保真 |
| 階層／Transform／單位／動畫 | 合成 parent、骨架 skin、Actions、Shape Keys、鏡像／Subdivision、場景比例 0.01、Y-up 已實測 | 僅作用中 Scene；原生 Blender 特效、材質動畫、自訂設定非通用 glTF 能力 |
| Geometry Nodes | 實測空 base mesh GN 產生 cube；相容靜態網格在記憶體套用；與 rig／morph 混用時略 GN 保留 skin/morph，警告存在 | GN 動態、非 Mesh、粒子、煙霧、布料／流體及場景模擬不保真；未烘焙 |
| 快取 | 最終測試第一次 1980 ms／命中 17 ms；另程序禁止 spawn 仍命中；貼圖／linked／原檔變更失效、強制／損毀／取消均通過 | 合成小檔測時，不代表大型 NSR 或複雜場景；無 Blender 作業系統層級硬記憶體上限 |
| Live Sync | 封裝版首次轉檔 2473 ms、真實 save 更新 2031 ms、錄影中改檔待錄完更新 2024 ms（轉檔耗時，另有 debounce/loading）。4→5 網格、121→241 三角面；相機、方向、燈光、曝光、材質及格線未變；連續重載 6 geometries/4 textures 保持、壞檔保留舊圖、取消及快切通過 | 使用 Blender 實際 save_as_mainfile 模擬 Ctrl+S 的存檔/替換，非真人操作 GUI 鍵盤；合成場景非大型用戶資產，未測長時間/大規模 GPU 壓力 |
| 錄影、MCP、Web | 封裝版 1秒30幀 MP4 的 GLB hash 固定；MCP capture、turntable/camera path/director（各30幀）、preset（108幀）、GLB reference 回歸及開發版 web GLB export 實際通過 | 無 Linux native 真機/Xvfb 驗收；Linux 路徑共享既有 headless 架構。Web CLI 沿用開發 repo |
| 檔案開啟、關聯與封裝 | Windows Portable CLI 實際讀取 Unicode .blend；既有開啟入口、拖放支援和註冊候選程式及單元測試；封裝內 exporter script SHA 與開發來源一致 | 本次沒有修改 Windows 的實際 registry/defaults；未人工點擊 Open With、Ctrl+O 或實際拖曳；CAD helper 在此家機未安裝 |
| OS 安全隔離 | 禁用 autoexec、factory startup、隔離設定與資源驗證、白名單和取消後清理已實測；嵌入腳本 sentinel 未執行 | 不是完整 OS 沙箱；未驗 Windows AppContainer／Windows Sandbox／Linux namespace，請勿開啟不可信來源 .blend |

最終 `npm test` 187 項，186 通過／0 失敗／1 舊的選用 SnapCase 3MF sample 無實檔略過（`qa/blend-npm-test-002-20270101.log`）。`npm run build` 成功。

- 封裝 EXE：`release/3wa_3dviewer-preview-blend20270101b-win-x64/3wa_3dviewer.exe`（ProductVersion 20270101.002）；先前 .001 及正式/working 版不更動。
- 封裝 Live Sync 完整 JSON、截圖、影片：`qa/blend-sync-whIj96/summary.json`、`sync-result.json.png`、`sync-result.json.mp4`，執行 `node scripts/test-blend-sync.cjs "<EXE>" --packaged --auto-detect`。
- 封裝 MCP（Web export 仍走既有開發 CLI）：`qa/blend-capture-pAiIS1/result.json`；`node scripts/test-blend-capture.cjs --packaged "<Portable 資料夾>"`。實際 inspect 2284ms、capture 2981ms、turntable 3258ms、camera path 3375ms、director 3282ms、preset 4102ms（含實際渲染與編碼）。
- 封裝可信任匯出腳本 SHA256：`03dca2d6eaae9879bea5757634faed0e525a2a3624db212f305cda3b2b8a4cb6`。
- 以上皆合成 fixture，原模型 SHA 在 Viewer/MCP 工作中不變；只有測試程式指定的 Blender 存檔才改變測試檔。未使用使用者的 NSR/其他原始模型，未提交、push、合併、發表 Release。
- .002 封裝版既有格式 Smoke：實際 12/12 案例符合預期（GLB、Draco、Meshopt、外部 glTF、b3dm、KTX2 glTF/GLB、Unicode GLB、VRM0/VRM1 正常；損毀 GLB 和未知必要擴充正確拒絕）。報告 `qa/blend-legacy-packaged-002-20270101/`。用 `node scripts/smoke.cjs "<EXE>" --packaged --output=qa/<新目錄>` 重跑。原 OBJ/STL/PLY/DAE/3MF/tileset/CAD 相關單元回歸也在 186 通過項目內。
- 完成後唯讀檢查無本次 Viewer 專案背景 Blender 留存；清除新候選內僅本次 synthetic MCP fixture 的已核對快取，QA 原證據保留。
