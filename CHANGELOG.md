# 變更紀錄

## 20270101.002 (local preview)

- Preserve static evaluated Geometry Nodes mesh and compatible skin/morph by skipping incompatible GN in the isolated in-memory preview. Actual Blender Vertex Color / evaluated GN regression added.

## 20270101.001 (local preview)

- Offline native Blender .blend conversion using installed Blender, immutable validated GLB cache, local settings and Open With candidate.
- Optional Live Sync preserves the camera, orientation, display and compatible animation state; failed updates retain the prior scene.
- Shared private GLB snapshots for MCP, Director, camera paths/presets, turntable recording and web export.
- Packaged trusted exporter script, security boundaries, and reproducible Blender smoke tests. No release published.

## 未發布（開發版）

- 3MF Core 本機載入，保留複數物件與排版、單位轉 mm；可開關真實格距／三軸外框尺規、兩點直線量距，PNG 截圖保留標記。
- 既有 STL 不猜測實際單位。3MF 匯入限制、錯誤回饋及驗收見 README。

## 20261129.001

- **擺拍寶**新增全物件展示、正側後驗收、指定特寫及同尺度前後並排。MCP `record_model_camera_preset` 以本機 GLB 與用途輸出 MP4，並記錄來源 SHA-256、鏡位、退回原因與特寫可見性。
- 場景導演新增流向軌道，可編排流動、停流、反向、粒子與線跡。
- 原始碼另提供互動 Web 播放器匯出、嵌入版面及本機 E8 烏日站載客場景示例。

## 20261119.003

- 場景導演可讀取本機宣告式 JSON，讓最多四個 GLB 共用時間軸：獨立移動、自轉、內建動畫、定時 3D 部位註記與字幕、方向光投影，以及鏡頭硬切／短疊化。
- 桌面可載入腳本預覽、播放與拖曳時間軸；MCP `record_director_scene` 只接收核准本機的 `scenePath`，以同一套流程錄製無聲 H.264 MP4（640×480、30 fps、1–20 秒）。
- 模型必須是腳本目錄內的相對 GLB 檔案；不接受 URL、任意程式碼或外部模型資源。MP4 需自備含 libx264 的 FFmpeg，下載包不內附。

## 20261119.002

- 新增 GLB 水平／垂直一圈與左右同尺度比較，輸出 MP4 或循環 GIF。
- 新增模型表面註記、遮擋判定與獨立定時字幕；MCP 支援單一 GLB 關鍵影格運鏡。
- 新增核准的 E8 頁面截圖與錄影：ICC 大樓與地下坡道；桌面及 MCP 共用清單，隔離瀏覽工作階段。
- 整合本機參考媒體圖層、MCP 模型檢視及有限的本機 3D Tiles 預覽。
- 錄影需自備 FFmpeg；MP4 需 libx264。

## 20261111.001

- 首個 Windows x64 portable 正式版，提供 GLB 2.0、glTF 2.0 與標準 b3dm v1 模型檢視。
