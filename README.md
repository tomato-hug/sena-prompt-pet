# 靈感白狐娘・星奈（Sena Prompt Pet）

基於 **Tauri v2 + Rust + React + TypeScript** 建構的跨平台陪伴型提示詞優化桌面寵物。

## 專案結構與雙視窗入口

- `pet.html` / `src/windows/pet/PetWindowApp.tsx`：`180 × 220` 透明無邊框置頂桌寵視窗（支援待機呼吸、摸頭害羞、打字全息鍵盤陪伴、雙星棒應援熱舞與六大編輯師配件變身）。
- `optimizer.html` / `src/windows/optimizer/OptimizerWindowApp.tsx`：`444 × 516` 獨立懸浮提示詞優化對話框（奶霜白毛玻璃 + 深海藍主色 + 琥珀金 `{{變數}}` 互動填空膠囊 + 隨編輯師變色的動態呼吸光框）。
- `index.html` / `src/windows/workbench/WorkbenchApp.tsx`：瀏覽器雙視窗互動預覽工作台（無需等待編譯 Rust 即可直接在網頁中測試即時鍵盤 KPM 偵測、狀態切換與提示詞串流優化）。
- `src-tauri/`：Tauri v2 Rust 核心層（含無痕 `AtomicU32` KPM 頻率感知器、`32 × 32` Alpha 點陣穿透遮罩、螢幕邊界自動鏡像氣泡定位與無 CORS 多模型 SSE 串流引擎）。

## 快速啟動指令

### 1. 安裝前端相依套件（已相容外接 ExFAT 磁碟）
```bash
npm install
```

### 2. 啟動雙視窗互動預覽工作台（立即可測）
```bash
npm run dev
```
啟動後開啟 `http://localhost:1420` 即可體驗星奈即時鍵盤陪伴與四區提示詞優化對話框。

### 3. 啟動原生 Tauri v2 雙透明視窗桌面應用
若本機尚未安裝 Rust 工具鏈，請先執行 `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` 安裝 `rustc` 與 `cargo`，接著執行：
```bash
npm run tauri dev
```
