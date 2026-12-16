# DWG／DGN 本機預覽

在含 CAD 預覽工具的 Windows 版本，使用「開啟模型」、拖曳，或將一個圖檔路徑傳給 Viewer。深藍灰背景適合檢查白色線條。使用「頂視」可查看平面圖，按 F 回到完整框景。

- 轉檔在本機執行，原檔不會被改寫。Viewer 讀取暫存的內嵌 GLB 與圖元統計，再清理暫存目錄。CAD 輸入上限為 256 MiB，預覽上限為 1,200 萬個頂點，統計檔上限 64 MiB，每次轉檔限時兩分鐘。
- DWG 讀取模型空間，展開支援的內嵌圖塊，優先採用圖元顏色或繼承圖層顏色。圖塊內部計數以展開後的圖元為準。網格可顯示三角面。
- ACIS 支援裁切平面、圓柱、圓錐、環面與部分樣條面。完整的實體預設只顯示著色表面，曲面使用平滑法線。若著色超過頂點上限，會以實體邊界線重試整張 DWG，並標示部分預覽。原圖已含的網格仍保留。
- Viewer 逐一判斷 DWG 和 DGN 的實體。能產生三角面的實體標示「實體著色」，只有邊線的標示「實體線框」。同一張圖若有兩種實體，狀態列會同時列出。著色表示能繪出部分或全部表面，仍須核對曲面與孔洞是否完整。
- DGN 僅讀 V8，合併相同單位的模型，依圖元或圖層色號套用近似色。未知色號以灰色顯示。支援部分封閉圓柱、矩形擠出、Smart Solid 中的 ACIS 及 Parasolid，以及有名稱的共享元件。重複元件共用定義，分別套用位置與方向。外部參照、未知曲面和不完整資料流可能缺漏。
- 顯示工具能解析的線段與三角面。保留轉檔器提供的頂點顏色，原始材質不套用場景曝光。DGN 採近似配色。檔名與檔案大小來自原圖，線段及三角面數量來自轉檔結果。
- 圖檔採局部座標。模型資訊顯示已繪製與總圖元數，另列隱藏、未支援與「部分幾何」的圖元數。部分幾何指已畫出但只還原部分表面或邊線的圖元，計入已繪製數。遇到未支援或部分幾何時，狀態列會顯示「部分預覽」。圖元計數無法證明圖面完整，外部參照、字型、標註、實體及地理定位須另行核對。

用同一個轉檔器的 cad-tiles 子命令產生本機 3D Tiles 1.1，開啟輸出目錄的 tileset.json 可檢視整組圖磚。此模式使用局部公尺座標，未設定地理定位。Viewer 仍限制整組 256 MiB 及 128 個內容檔案，大型輸出可從 tiles/zone_000/tileset.json 等分區載入。單一物件超大時可能仍超限。各分區共用同一份 GLB，圖元明細見轉檔目錄的 cad_report.json 及分片報表。

## 開發與封裝

在相鄰的 `rvt_to_glb/ifc_to_3dtiles` checkout 建置含 `cad-preview` 子命令的 Release 執行檔。開發版只讀取 `../rvt_to_glb/ifc_to_3dtiles/target/release/ifc_to_3dtiles.exe`，目錄以 Viewer 專案根目錄為準。執行 `npm run build` 後可用 `npm start -- "D:\drawings\bridge.dwg"` 測試。

封裝預設不帶 CAD 工具。建置後可用 `node scripts/package.cjs --preview=cad01 --include-cad` 產生獨立預覽版，每次改用未使用過的英數標籤。原封裝流程也可在 PowerShell 設定 `$env:VIEWER_INCLUDE_CAD='1'` 後執行。請先確認工具版本與下方授權對應，對外發行前須核對完整相依清單與原始碼提供方式。封裝版只使用 `resources/cad/ifc_to_3dtiles.exe`，並隨附本說明與授權文字。沒有工具時不列出 CAD 關聯選項。

## 第三方授權

- Parasolid 讀取使用 [parasolid-core 0.4.2](https://crates.io/crates/parasolid-core/0.4.2)，隨附套件的 `parasolid-core-MIT.txt` 與 `parasolid-core-Apache-2.0.txt`。

- DWG 解析使用 [acadrust 0.6.9 原始碼](https://crates.io/api/v1/crates/acadrust/0.6.9/download)，適用 [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/)。隨附授權文字檔為 `MPL-2.0.txt`。
- DGN 解析使用 [ezdgn-core 0.3.2 原始碼](https://github.com/monozukuri-ai/ezdgn/tree/088e6449503f4be3b724b122fac4d9826bea80bf)，以下為其 MIT 授權。

```text
MIT License

Copyright (c) 2026 neka-nat

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

曲面裁切區域使用 [Spade 2.15.1](https://crates.io/crates/spade/2.15.1) 三角化，採用 MIT 授權。

```text
Copyright (c) 2017 The Spade Developers

Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```
