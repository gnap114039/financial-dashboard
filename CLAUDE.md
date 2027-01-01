# CLAUDE.md — 開發狀態與架構說明

## 專案簡介

個人退休資產追蹤 Dashboard，詳細需求見 [SPEC.md](SPEC.md)。

---

## 交付前檢查（每次必做，不需使用者提醒）

只要動到計算、數據或畫面呈現，順序固定如下，前一步沒通過就不往下走：

1. **驗證數字**：由試算表原始資料獨立重算、新舊版比對、試算用逐月模擬、異常情境（虧損、缺 PRINCIPAL、抓不到股價、現價不是數字（`Loading...`）、單一來源失敗、重新整理失敗、缺匯率），含所有幣別。
2. **驗證呈現目標**：標籤與說明文字的意思和背後公式一致、拆開的項目加總等於總數、帳面與今日購買力沒有混用、逐條對照使用者的需求、桌機／手機／極端設定實際截圖、公開網址的密碼頁仍有效。
3. 驗證後又改了程式，整套重跑；驗證的必須是最終版。
4. 全部通過才更新 CLAUDE.md、SPEC.md、`notes/`，並回報核對數量與任何疑慮。
5. commit 與 push 須經使用者同意（push 到 `main` 會自動部署公開網頁）。

完整規則見 [notes/feedback_calc_verification.md](notes/feedback_calc_verification.md)。測試用的真實資產資料不可放進本 repo（公開）。

---

## 技術架構

```
瀏覽器（Live Preview / GitHub Pages）
  ├── src/index.html        → 唯一前端頁面
  └── http://localhost:8000 → FastAPI（本機限定）

FastAPI（Docker）
  ├── 從 Google Sheets 抓取 CSV 資料
  ├── 存每日快照到 src/data/
  └── 回傳資料給前端
```

### 環境偵測

`index.html` 透過 `window.location.hostname` 判斷環境（`IS_LOCAL`），再由 flag `USE_SNAPSHOT_BACKEND` 決定本機資料來源（`USE_BACKEND = IS_LOCAL && USE_SNAPSHOT_BACKEND`）：

- `localhost` / `127.0.0.1` 且 `USE_SNAPSHOT_BACKEND = true` → 走 FastAPI（`localhost:8000`），支援快照與 Finnhub 股價回寫（需 `docker compose up`）
- `localhost` / `127.0.0.1` 且 `USE_SNAPSHOT_BACKEND = false` → **網頁模式**，與 GitHub Pages 相同直接 fetch Google Sheets，不存快照、不需 Docker（**目前預設**）
- 其他（GitHub Pages）→ 一律直接 fetch Google Sheets 公開 CSV

密碼閘只看 `IS_LOCAL`（本機兩種模式都免密碼），不受 flag 影響。

### 前端載入流程

`loadAll()` 同時下載匯率、三張表與 `history` 分頁，股票表一到就用 `fetchQuotes()` 同時抓所有持倉股價；換算與繪製一律等匯率到齊（`fxReady`）才開始，所以回來的先後順序不影響結果。每次載入先清空 `bankState` / `laborState` / `stockViewData`，避免某來源抓取失敗後，切幣別時把舊資料放回來並蓋掉失敗提示。載入中不重算總覽。`history` 抓不到只影響圖左邊那段，不算資料不完整。

現價欄不是數字（`-`、公式還在算的 `Loading...`、`#N/A`）一律當作沒有現價：先試 Finnhub，再不行用成本計算並顯示警告。

### 資產歷史紀錄（`history` 分頁）

圖左邊「過去的線」讀 Google Sheets 的 `history` 分頁，與 `src/data` 的每日快照無關，網頁不讀快照。

- **誰寫入**：綁在試算表上的 Apps Script（`history.gs`），`historyDaily()` 每天 08:00–09:00（台北）讀股票、銀行、勞退三個分頁，加總後更新當月那一列；換月自動新增一列。任何數字讀不到就報錯不寫入，隔天再試。
- **欄位**：`日期`、各幣別的 `總資產 XXX` 與 `投入 XXX`，**一律存原幣**。過去與現在都由前端用今天的匯率換算，差額才會剛好等於「放進去」加「賺到」；若存當天匯率換算後的台幣，匯差會被誤算成投入。
- **投入**＝PRINCIPAL＋銀行存款＋勞退提繳本金（銀行利息與雇主提繳無法分開，算在投入）。
- **與其他腳本共用專案**：同一專案的 `Code.gs`（`updatePrices`）只寫股價那幾格，`history.gs` 只寫 `history` 分頁、函式一律以 `history` 開頭，避免撞名。`appsscript.json` 有手動列出 `oauthScopes`，新增用到新權限的程式時要一併加上（目前為 spreadsheets、script.external_request、script.scriptapp）。
- **用 gid 找分頁**：可以改名、換順序，不可刪掉重建。
- **腳本備份**在 `src/data/history/history_setup.gs`（含個人金額，只能放 private repo）。分頁若遺失：用 `src/data` 的快照重算各月，貼回腳本執行 `historySetup()`，再更新 `HISTORY_SHEET_URL` 的 gid。
- 2026 年 8、9 月沒有快照，圖上直接連線。

### 每日快照（GitHub Actions）

快照不再依賴本機開 Docker：private 備份 repo（`src/data` 本身）的 `.github/workflows/snapshot.yml` 每天 08:30（台北）執行，checkout 公開主 repo 後跑 `api/snapshot.py`：

- 沿用 `main.py` 的 `_refresh_feed` 存三張表（今日快照已存在則跳過，可重複執行），再以 `patch_stock_snapshot` 用 Finnhub 補上持倉的 `-` 現價 → 格式與後端快照完全一致
- Finnhub key 優先讀 repo secret `FINNHUB_KEY`，未設定時沿用 `src/index.html` 的 key
- 抓回非 CSV（Google HTML 錯誤頁）會直接失敗，不寫入快照；排程失敗 GitHub 會寄信通知
- 本機要拿到這些快照：執行 `./backup_data.sh`（先 pull 遠端快照，同日重複時以遠端為準，再推本機快照）
- 本機手動補跑：`DATA_DIR=src/data python api/snapshot.py`（需 Python 3.10+ 與 `api/requirements.txt`）

快照用途：備份每日完整明細；`history` 分頁遺失時可用來重算。網頁不讀快照。

---

## 資料夾結構

```
financial_dashboard/
├── CLAUDE.md
├── SPEC.md
├── README.md
├── OPTIMIZATION.md           → 優化待辦清單
├── backup_data.sh            → 同步 src/data 與備份 repo（拉下 Actions 每日快照 + 推本機快照）
├── .gitignore
├── docker-compose.yml
├── .github/
│   └── workflows/
│       └── deploy.yml        → GitHub Pages 自動部署
├── api/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── main.py               → FastAPI endpoints
│   └── snapshot.py           → 每日快照 CLI（不需 FastAPI / Docker，供 Actions 排程呼叫）
├── notes/                    → 開發筆記與慣例（自 Claude memory 同步）
└── src/
    ├── index.html             → 前端主頁面
    └── data/                  → 每日快照（private repo financial_dashboard_csv_backup 的 clone；主 repo 已 .gitignore）
        ├── .github/workflows/snapshot.yml → 每日 08:30 排程抓快照並 commit
        ├── bank/              → bank_YYYY-MM-DD.csv
        ├── stock/             → stock_YYYY-MM-DD.csv
        ├── pension/           → pension_YYYY-MM-DD.csv
        └── history/           → history_setup.gs（`history` 分頁的 Apps Script 備份）
```

---

## 啟動方式

### 後端（FastAPI）

```bash
docker compose up --build   # 第一次或 main.py 有修改
docker compose up           # 一般啟動
docker compose down         # 停止
```

### 前端

VS Code Live Preview 開啟 `src/index.html`，或直接用瀏覽器開啟。

---

## Google Sheets 資料來源

| 資料 | 工作表 gid |
|---|---|
| 股票 | `gid=756201628` |
| 銀行現金 | `gid=983098033` |
| 勞工退休金 | `gid=889457991` |
| 資產歷史紀錄 | `gid=574569272`（Apps Script 寫入，只有前端讀取） |

後端 `api/main.py` 以 `FEEDS` 註冊表（feed → gid + 快照目錄）+ `sheet_url(gid)` 組出 URL；前端 `src/index.html` 則有對應的 `STOCK_SHEET_URL` / `BANK_SHEET_URL` / `LABOR_SHEET_URL` / `HISTORY_SHEET_URL` 常數。

後端設定可由環境變數覆寫（預設維持現值）：`SHEET_DOC_ID`、`DATA_DIR`（預設 `/app/data`）、`TZ_NAME`（預設 `Asia/Taipei`）、`FETCH_TIMEOUT`、`STOCK_GID` / `BANK_GID` / `PENSION_GID`。

### 股價來源（`Current Price` 三種填法）

1. **`-`** → 前端透過 Finnhub API 自動取得（美股，免費方案涵蓋）。
2. **手動數字** → 直接在 Sheets 填入現價。
3. **Apps Script + Yahoo Finance 自動填** → 給 Finnhub / GOOGLEFINANCE 抓不到的標的（上櫃 TPEx 股如 `6187.TWO`、LSE 股如 `IB01.L`）。

> **為何需要第 3 種**：Finnhub 免費方案不含上櫃 / LSE；GOOGLEFINANCE 對上櫃（TPEx）覆蓋零散，常回 `#N/A`；重新計算時公開 CSV 會短暫變成 `Loading...`，所以 IB01.L 也在 2027-01-01 從公式改為由腳本寫入數字。**`Current Price` 不要用 GOOGLEFINANCE 公式。**
>
> **Apps Script 機制**：綁在 Google Sheets 上（擴充功能 → Apps Script），時間觸發每 15 分鐘執行 `updatePrices()`。它以 gid `756201628` 定位股票分頁、用標題名找 `Ticker` / `Current Price` 欄、用代號值找列，呼叫 Yahoo `query1.finance.yahoo.com/v8/finance/chart/<symbol>` 取 `regularMarketPrice` 寫回 `Current Price`。代號清單在腳本的 `SYMBOLS` 陣列（目前 `['6187.TWO', 'IB01.L']`）。需授權 `script.external_request` scope。Yahoo 為非官方 API，偶有格式 / 限速風險，TPEx 官方 API 為穩定備援。
>
> 此腳本存在 Google Sheets 端，**不在本 repo**。前端對第 2、3 種一視同仁當「已有現價」處理，不會再打 Finnhub。

---

## 退休試算（前端 `src/index.html`）

模型與公式見 [notes/retirement-projection-model.md](notes/retirement-projection-model.md)，重點：

- `buildProjection(stock, bond, C, put)` 是唯一的試算來源：股票、債券與現金兩桶各自的年化與每月投入，分開成長後相加，不再平衡；全程以今日購買力計算，帳面 = 實質 × 累積通膨。`put` 是到今天為止真正放進去的錢，只影響「放進去／賺到」的拆分。
- 圖（`renderHill`）：現在是 m = 0，左邊實色是 `pastPoints()` 的實際紀錄，右邊淡色虛線是推估。`chartView` 分「最近」（過去兩年到未來一年）與「到退休」，改任何設定自動切到「到退休」；最近兩年沒有紀錄時只有「到退休」。標籤畫完後量實際大小，撞到才錯開。
- `renderProgress` 的進展句與提示卡都用 `snapTWD` 先進位再相減，拆開的項目才會剛好等於總數。`nextStop`（下一站）是帳面金額的整數關卡，台幣每 100 萬。
- `assetItems()` / `bucketOf()` / `moveAsset()`：資產歸類。`DEFAULT_BOND` 只是初始猜測，以使用者點選為準。
- 黃金交叉（`crossed` / `crossAt`）：最近 12 個月賺到的 ≥ 同期投入的，定義同 compound_interest_calculator。
- 年齡由 `BIRTH`（只寫年月，repo 公開）推算，不寫死。
- 退休金額隨通膨調整：`targetPlan` 記住設定的金額與月份，`targetRealTWD` 一律是換算後「現在的購買力」，其他地方只用它。改金額（`setTarget`）從當月重新起算；改通膨（`applyTargetRate`）先結算已調整的部分，只影響之後。預設的 3,000 萬是 `TARGET_MONTH`（2026-01）的購買力；存檔裡自己改過、但沒有月份的舊金額，一律視為 2027-01 設定。
- 手機拖橫軸：`touch-action: none` 讓頁面不捲動；`onRangeChange` 重畫後捲回高度差，讓橫軸留在手指下；抓住圓點後自己依手指左右位置設定數值，因為起手偏直時 Chrome 會整段不理。
- 使用者設定（目標年齡、金額與設定月份、通膨、兩桶年化與投入、歸類）存在 localStorage `retirePlan`，只在同一個瀏覽器與網址有效；預設值為 `PLAN_DEFAULT`。
- 有資料來源抓取失敗時不顯示退休年齡與圖，避免用不完整的總資產估算。

---

## API Endpoints

| Method | Path | 說明 |
|---|---|---|
| GET | `/api/stock/refresh` | 回傳股票 CSV，今日快照存在則用快照 |
| GET | `/api/stock/refresh?force=true` | 強制重新抓取 Google Sheets |
| GET | `/api/stock/history` | 列出所有股票快照檔名 |
| PATCH | `/api/stock/snapshot` | 將 Finnhub 即時股價回寫今日快照（僅更新 `-` 的列） |
| GET | `/api/bank/refresh` | 回傳銀行 CSV，今日快照存在則用快照 |
| GET | `/api/bank/refresh?force=true` | 強制重新抓取 Google Sheets |
| GET | `/api/bank/history` | 列出所有銀行快照檔名 |
| GET | `/api/pension/refresh` | 回傳勞退 CSV，今日快照存在則用快照 |
| GET | `/api/pension/refresh?force=true` | 強制重新抓取 Google Sheets |
| GET | `/api/pension/history` | 列出所有勞退快照檔名 |

Response header `X-Data-Source: cache | fresh` 標示資料來源。

---

## 股票資料欄位說明

| 欄位 | 說明 |
|---|---|
| `Ticker` | 股票代號，`CASH` 為券商現金 |
| `Total Share` | 持股數，0 = 已清倉 |
| `Average` | 每股持倉成本價＝`(買入資金−賣出資金)/可用股數`（非買入均價，可為負）。前端在股票明細顯示「每股持倉成本」；已清倉列則改放已實現損益（負值=賺）。詳見 `notes/cost-basis-convention.md` |
| `Total Price` | 持倉成本（USD）＝`Average × 股數`＝該檔淨投入；負值代表已淨回收超過本金（已實現獲利） |
| `Current Price` | 現價，三種來源：`-` → 前端由 Finnhub 自動取得（美股）；數字 → 手動或由 Google Sheets Apps Script 自動填入（見下方） |
| `Currency` | 選填，填 `TWD` 時前端自動將 `Current Price` 與 `Total Price` 除以匯率換算為 USD |
| `PRINCIPAL` | 特殊 ticker，`Total Price` 填入歷史累積投入本金（USD），前端自動讀取，不計入持倉 |

---

## 已完成功能

- [x] 總覽（結論標題：幾歲可退休、比目標早晚多久、想準時每月要投多少並可一鍵套用；總資產、退休進度與組成條）
- [x] 多幣別切換（動態偵測 CSV 幣別欄位）
- [x] 銀行現金 Accordion（三層：總覽 → 各銀行 → 幣別）
- [x] 股票 Accordion（持倉中 / 券商現金 / 已清倉）
- [x] Finnhub 即時股價 + 手動填價格備援（`Current Price` 欄位）
- [x] Finnhub 抓到的股價自動回寫今日快照（本機限定，不覆蓋手動填價）
- [x] 退休目標與計畫可調（退休年齡、退休金額、通膨；股票／債券各自的年化與每月投入），設定記在瀏覽器，可恢復預設
- [x] 退休金額每月自動隨通膨調整，並註明原本設定的金額與月份
- [x] 手機拖橫軸時畫面不會上下捲動或跳動
- [x] 股票／債券兩桶試算，點標的即可換桶
- [x] 我的進展：這段時間多了多少（放進去／賺到）、下一站與預計月份；圖左邊是過去的實際紀錄、右邊是推估，可切換「最近／到退休」
- [x] 資產歷史紀錄：Apps Script 每天寫入 `history` 分頁，網頁直接讀取
- [x] 資產成長圖（自製 SVG）：放進去的／賺到的、實際購買力虛線、退休目標（4% 法則）線、黃金交叉線、滑過顯示每月明細（手機按住顯示、放開消失）
- [x] 投資報酬明細（投入本金、利息股息與已清倉價差、目前持倉的價差、總收益），收在股票 / ETF 內
- [x] Google Sheets 資料來源
- [x] FastAPI 每日快照機制
- [x] 本機 / GitHub Pages 環境自動切換
- [x] GitHub Pages 密碼保護（SHA-256 hash 驗證，sessionStorage 記住登入狀態）
- [x] GitHub Actions 自動部署至 GitHub Pages
- [x] 股票 / ETF 四種視圖切換（清單 / 配置 / 比較 / 圓餅），配置視圖支援 hover 高光互動
- [x] Header GitHub icon 連結至專案頁面
- [x] 實際投入本金自動從 Google Sheets PRINCIPAL row 讀取（唯讀，不再手動輸入）
- [x] 勞工退休金 Accordion（雇主提繳 / 個人提繳 / 累積收益，計入總資產）
- [x] 本機資料來源 flag（`USE_SNAPSHOT_BACKEND`，預設網頁模式，不需 Docker）
- [x] 匯率、試算表、股價同時下載（載入約 3.4 秒 → 1.5 秒）
- [x] GitHub Actions 每日快照（private 備份 repo 排程 + `api/snapshot.py`，含 Finnhub 現價、非 CSV 擋下）

## 待開發

- [ ] 每月花費統計分頁
