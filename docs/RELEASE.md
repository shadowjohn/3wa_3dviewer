# 3WA 3D Viewer 20270101.002 — Blender Live Sync

## 這版的新功能

- **原生 .blend**：拖曳 Blender 檔案，使用本機已安裝的 Blender 背景轉換 GLB；原始模型不變、更不必手動匯出。智慧快取避免重複轉檔。
- **Live Sync**：在 Viewer 啟用自動同步，Blender Ctrl+S 後保持攝影機、燈光、背景及模型方向；轉換失敗不清空舊畫面。
- **擺拍寶與 MCP**：原生 .blend 也能用於自動旋轉、鏡頭路徑、Camera Preset、多物件導演、截圖及 Web 匯出。錄影以固定 GLB 快照執行，結束再同步。
- **3MF Core**：列印模型、毫米格距和三軸尺規、兩點直線量測。
- 原始碼提供 Linux Headless 錄影及選用 CAD 工具的 DWG／DGN 預覽；標準 Windows 包不附 CAD 工具。

## 使用與限制

下載 Windows x64 ZIP，完整解壓後執行 `3wa_3dviewer.exe`，設定可自動偵測或指定 Blender 路徑。Blender 3.6 以上為相容目標，本機 Windows 11／Blender 5.3.1 已實測。錄製 MP4 另需含 libx264 的 FFmpeg。此包未內附 Blender、FFmpeg 或 CAD helper。

本機合成模型的首次轉換約 2 秒、快取約 17 毫秒；封裝版實際 Blender Live Sync 更新轉換約 2.03 秒（不含等待檔案寫入穩定與載入，速度依模型與硬體而異）。Windows 本機 186 項測試通過、1 項選用 3MF 樣本略過；Linux 真機和其他 Blender 版本尚未實測。

僅開啟可信任 .blend。禁止內嵌 Python 不代表完整作業系統安全沙箱；程序化 Shader、部分 Geometry Nodes、模擬等不能保證保真。詳見 [docs/BLEND.md](https://github.com/shadowjohn/3wa_3dviewer/blob/20270101.002/docs/BLEND.md)。

使用同頁 SHA-256 檔核對 ZIP。原有發行版保留。
