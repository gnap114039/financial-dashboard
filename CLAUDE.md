# CLAUDE.md — 開發狀態與架構說明

## 專案簡介

個人退休資產追蹤 Dashboard，詳細需求見 [SPEC.md](SPEC.md)。

---

## 交付前檢查（每次必做，不需使用者提醒）

只要動到計算、數據或畫面呈現，順序固定如下，前一步沒通過就不往下走。做法寫成 skill：檢查用 `check-dashboard`，更新文件與上線用 `release-dashboard`；第 1、2 步的工具是 `src/data/tests/run.sh`（一個指令跑整套，約 80 秒）。

1. **驗證數字**：由試算表原始資料獨立重算、新舊版比對、試算用逐月模擬、異常情境（虧損、缺 PRINCIPAL、抓不到股價、現價不是數字（`Loading...`）、單一來源失敗、重新整理失敗、缺匯率），含所有幣別；隨機操作各種設定，每一步都和「重新打開網頁」的整頁結果比對。
2. **驗證呈現目標**：標籤與說明文字的意思和背後公式一致、拆開的項目加總等於總數、帳面與今日購買力沒有混用、逐條對照使用者的需求、桌機／手機／極端設定實際截圖、公開網址沒有對的密碼就拿不到任何資料（不是只蓋住畫面）。
3. 驗證後又改了程式，整套重跑；驗證的必須是最終版。
4. 全部通過才更新 CLAUDE.md、SPEC.md、`notes/`，並回報核對數量與任何疑慮。
5. commit 與 push 須經使用者同意（push 到 `main` 會自動部署公開網頁）。

完整規則見 [notes/feedback_calc_verification.md](notes/feedback_calc_verification.md)。測試用的真實資產資料不可放進本 repo（公開），所以測試工具放在私人備份 repo 的 `src/data/tests`，說明見該資料夾的 README.md。

---

## 技術架構

給使用者看的白話版（圖與表格）在 [notes/architecture.md](notes/architecture.md)；架構有變動時，該檔與 `notes/architecture.svg` 要一起更新。

```
瀏覽器（Live Preview / GitHub Pages）
  ├── src/index.html        → 唯一頁面（版面），程式在 src/js、樣式在 src/css
  ├── 門房（Apps Script）    → 密碼對了才回傳四張表
  └── http://localhost:8000 → FastAPI（本機限定）

FastAPI（Docker）
  ├── 帶備份鑰匙向門房拿資料
  ├── 存每日快照到 src/data/
  └── 回傳資料給前端
```

### 環境偵測

`js/common.js` 透過 `window.location.hostname` 判斷環境（`IS_LOCAL`），再由 flag `USE_SNAPSHOT_BACKEND` 決定本機資料來源（`USE_BACKEND = IS_LOCAL && USE_SNAPSHOT_BACKEND`）：

- `localhost` / `127.0.0.1` 且 `USE_SNAPSHOT_BACKEND = true` → 走 FastAPI（`localhost:8000`），支援快照與 Finnhub 股價回寫（需 `docker compose up`）
- `localhost` / `127.0.0.1` 且 `USE_SNAPSHOT_BACKEND = false` → **網頁模式**，與 GitHub Pages 相同向門房拿資料，不存快照、不需 Docker（**目前預設**）
- 其他（GitHub Pages）→ 一律向門房拿資料

只有快照模式不用在網頁輸入密碼（後端自己帶 `GATE_BACKUP_KEY`）；網頁模式在本機也要輸入。

### 前端檔案

| 檔案 | 內容 |
|---|---|
| `index.html` | 版面；金錢頁是 `.money-only`、健康頁是 `.health-only` |
| `js/common.js` | 環境、登入與門房、`fetchFeed`、CSV 解析、`showPage`、`toggleAcc` |
| `js/money.js` | 金錢資產的全部計算與畫面，`resetMoney()`／`loadMoney()` |
| `js/health.js` | 健康資產的全部計算與畫面，`loadHealth()` |
| `js/main.js` | `loadAll()` 與啟動，只管順序 |
| `css/common.css`、`money.css`、`health.css` | 同樣的分法 |

- 一般的 `<script src>`，不用打包工具，也不是 module（版面上的 `onclick` 要用得到函式）。依 common → money → health → main 載入，共用全域範圍，所以**新的名稱不可和其他檔案重複**；載入當下就執行的程式只能用前面檔案的東西。
- 樣式也有順序：一條規則同時給兩頁用才放 common，只要有一部分是金錢頁專用、又會被 `money.css` 覆蓋的，就放 money。
- 網址後面的 `?v=dev` 在部署時由 `deploy.yml` 換成版本號，避免瀏覽器混用新舊檔案；**新增檔案時 `index.html` 也要加 `?v=dev` 與 `onerror="fileMissing()"`，並調整 `deploy.yml` 檢查的數量（目前 7）**。
- 任何一個檔案沒載到，整頁換成「網頁沒有完整載入，請重新整理一次」，不留下不完整的畫面。

### 門房與密碼（`apps_script/gate.gs`）

試算表不公開。網頁把密碼 POST 給 Apps Script 網頁應用程式，密碼對才回傳 `{ ok, sheets: { stock, bank, pension, history, health } }`（各為 CSV 文字，讀不到的分頁是 `null`）；錯了只回「密碼錯誤」。

- **兩把鑰匙**，都在 Apps Script 的 Project Settings → Script Properties，太短或沒設定一律拒絕：
  - `GATE_PASSWORD`：使用者登入用，至少 12 個字，**只存在 Google，不可交給 GitHub 或其他地方**。
  - `GATE_BACKUP_KEY`：每日備份用的隨機長字串，至少 32 個字，另存於 private 備份 repo 的 Actions secret。只拿得到 `GATE_BACKUP_TABS` 列出的分頁，新增分頁（例如健康資料）時不會自動包含。
- repo 裡不放任何鑰匙，也不放雜湊（公開的雜湊可以離線慢慢猜）。
- **換密碼**只改 Script Properties 的 `GATE_PASSWORD`；換備份鑰匙要同時改 Script Properties 與 Actions secret 的 `GATE_BACKUP_KEY`。
- **改 `gate.gs` 後**：貼回 Apps Script，到 Deploy → Manage deployments → 編輯 → New version 才生效，網址不變。不要另建 New deployment，那會換網址。
- **部署設定**：Execute as = Me、Who has access = Anyone。
- **沒有密碼就不抓資料**，畫面上沒有東西可看；使用中密碼被換掉時直接重新載入，把已畫出的金額清掉。登入預設只記在該分頁（sessionStorage），勾「記住這台裝置」才存 localStorage，「登出」會清除。
- fetch 不可設 `Content-Type: application/json`，會觸發 Apps Script 不支援的預檢。
- 等待約 2～4 秒（Apps Script 啟動時間）。
- **不可再對試算表使用「發布到網路」**，那會繞過門房。

### 前端載入流程

`loadAll()` 先清空兩頁、向門房拿資料，再同時跑 `loadMoney()` 與 `loadHealth()`，兩頁互不等待。`loadMoney()` 同時下載匯率、解析門房的四張表，股票表一到就用 `fetchQuotes()` 同時抓所有持倉股價；換算與繪製一律等匯率到齊（`fxReady`）才開始，所以回來的先後順序不影響結果。每次載入先清空 `bankState` / `laborState` / `stockViewData`，避免某來源抓取失敗後，切幣別時把舊資料放回來並蓋掉失敗提示。載入中不重算總覽。`history` 抓不到只影響圖左邊那段，不算資料不完整。

現價欄不是數字（`-`、公式還在算的 `Loading...`、`#N/A`）一律當作沒有現價：先試 Finnhub，再不行用成本計算並顯示警告。

### 資產歷史紀錄（`history` 分頁）

圖左邊「過去的線」讀 Google Sheets 的 `history` 分頁，與 `src/data` 的每日快照無關，網頁不讀快照。

- **誰寫入**：綁在試算表上的 Apps Script（`history.gs`），`historyDaily()` 每天 08:00–09:00（台北）讀股票、銀行、勞退三個分頁，加總後更新當月那一列；換月自動新增一列。任何數字讀不到就報錯不寫入，隔天再試。
- **欄位**：`日期`、各幣別的 `總資產 XXX` 與 `投入 XXX`，**一律存原幣**。過去與現在都由前端用今天的匯率換算，差額才會剛好等於「放進去」加「賺到」；若存當天匯率換算後的台幣，匯差會被誤算成投入。
- **投入**＝PRINCIPAL＋銀行存款＋勞退提繳本金（銀行利息與雇主提繳無法分開，算在投入）。
- **與其他腳本共用專案**：同一專案的 `Code.gs`（`updatePrices`）只寫股價那幾格，`history.gs` 只寫 `history` 分頁、函式一律以 `history` 開頭，避免撞名。`gate.gs` 的名稱以 `gate` 開頭（另有 `doGet`、`doPost`）。`appsscript.json` 有手動列出 `oauthScopes`，新增用到新權限的程式時要一併加上（目前為 spreadsheets、script.external_request、script.scriptapp）。
- **用 gid 找分頁**：可以改名、換順序，不可刪掉重建。
- **腳本備份**在 `src/data/history/history_setup.gs`（含個人金額，只能放 private repo）。分頁若遺失：用 `src/data` 的快照重算各月，貼回腳本執行 `historySetup()`，再更新 `gate.gs` 的 `GATE_TABS`。
- 2026 年 8、9 月沒有快照，圖上直接連線。

### 每日快照（GitHub Actions）

快照不再依賴本機開 Docker：private 備份 repo（`src/data` 本身）的 `.github/workflows/snapshot.yml` 每天 08:30（台北）執行，checkout 公開主 repo 後跑 `api/snapshot.py`：

- 沿用 `main.py` 的 `_refresh_feed` 向門房拿四張表並存檔（今日快照已存在則跳過，可重複執行），鑰匙來自 repo secret `GATE_BACKUP_KEY`，再以 `patch_stock_snapshot` 用 Finnhub 補上持倉的 `-` 現價 → 格式與後端快照完全一致
- Finnhub key 優先讀 repo secret `FINNHUB_KEY`，未設定時沿用 `src/js/money.js` 的 key（`snapshot.py` 直接讀這個檔案，搬動 `FINNHUB_KEY` 時要一起改）
- 鑰匙不對、連不到門房、拿到 Google 錯誤頁都會直接失敗，不寫入快照；排程失敗 GitHub 會寄信通知
- 本機要拿到這些快照：執行 `./backup_data.sh`（先 pull 遠端快照，同日重複時以遠端為準，再推本機快照）
- 本機手動補跑：`GATE_BACKUP_KEY=… DATA_DIR=src/data python api/snapshot.py`（需 Python 3.10+ 與 `api/requirements.txt`）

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
├── .claude/skills/           → 固定流程：check-dashboard、release-dashboard、health-report
├── docker-compose.yml
├── .github/
│   └── workflows/
│       └── deploy.yml        → GitHub Pages 自動部署
├── apps_script/
│   └── gate.gs               → 門房（Apps Script；密碼對才給資料）
├── api/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── main.py               → FastAPI endpoints
│   └── snapshot.py           → 每日快照 CLI（不需 FastAPI / Docker，供 Actions 排程呼叫）
├── notes/                    → 開發筆記與慣例（自 Claude memory 同步）；architecture.md 為白話架構說明
└── src/
    ├── index.html             → 版面
    ├── js/、css/              → 程式與樣式（common / money / health，另有 js/main.js）
    └── data/                  → 每日快照（private repo financial_dashboard_csv_backup 的 clone；主 repo 已 .gitignore）
        ├── .github/workflows/snapshot.yml → 每日 08:30 排程抓快照並 commit
        ├── bank/              → bank_YYYY-MM-DD.csv
        ├── stock/             → stock_YYYY-MM-DD.csv
        ├── pension/           → pension_YYYY-MM-DD.csv
        ├── tests/             → 交付前檢查工具（含真實資料，只能放這裡）
        └── history/           → history_YYYY-MM-DD.csv、history_setup.gs（`history` 分頁的 Apps Script 備份）
```

---

## 啟動方式

### 後端（FastAPI）

```bash
docker compose up --build   # 第一次或 main.py 有修改
docker compose up           # 一般啟動
docker compose down         # 停止
```

需先在專案根目錄的 `.env`（已 gitignore）寫入 `GATE_BACKUP_KEY=…`。

### 前端

VS Code Live Preview 開啟 `src/index.html`，或直接用瀏覽器開啟。

---

## Google Sheets 資料來源

| 資料 | 工作表 gid |
|---|---|
| 股票 | `gid=756201628` |
| 銀行現金 | `gid=983098033` |
| 勞工退休金 | `gid=889457991` |
| 資產歷史紀錄 | `gid=574569272`（Apps Script 寫入） |
| 健康資料 | `gid=333711425`（只給登入密碼，不給備份鑰匙） |

gid 只寫在 `apps_script/gate.gs` 的 `GATE_TABS`；前端與後端都用名稱（`stock` / `bank` / `pension` / `history` / `health`）向門房拿資料。

後端設定可由環境變數覆寫：`GATE_BACKUP_KEY`（必填）、`GATE_URL`、`DATA_DIR`（預設 `/app/data`）、`TZ_NAME`（預設 `Asia/Taipei`）、`FETCH_TIMEOUT`。

### 股價來源（`Current Price` 三種填法）

1. **`-`** → 前端透過 Finnhub API 自動取得（美股，免費方案涵蓋）。
2. **手動數字** → 直接在 Sheets 填入現價。
3. **Apps Script + Yahoo Finance 自動填** → 給 Finnhub / GOOGLEFINANCE 抓不到的標的（上櫃 TPEx 股如 `6187.TWO`、LSE 股如 `IB01.L`）。

> **為何需要第 3 種**：Finnhub 免費方案不含上櫃 / LSE；GOOGLEFINANCE 對上櫃（TPEx）覆蓋零散，常回 `#N/A`；重新計算時會短暫變成 `Loading...`，所以 IB01.L 也在 2027-01-01 從公式改為由腳本寫入數字。**`Current Price` 不要用 GOOGLEFINANCE 公式。**
>
> **Apps Script 機制**：綁在 Google Sheets 上（擴充功能 → Apps Script），時間觸發每 15 分鐘執行 `updatePrices()`。它以 gid `756201628` 定位股票分頁、用標題名找 `Ticker` / `Current Price` 欄、用代號值找列，呼叫 Yahoo `query1.finance.yahoo.com/v8/finance/chart/<symbol>` 取 `regularMarketPrice` 寫回 `Current Price`。代號清單在腳本的 `SYMBOLS` 陣列（目前 `['6187.TWO', 'IB01.L']`）。需授權 `script.external_request` scope。Yahoo 為非官方 API，偶有格式 / 限速風險，TPEx 官方 API 為穩定備援。
>
> 此腳本存在 Google Sheets 端，**不在本 repo**。前端對第 2、3 種一視同仁當「已有現價」處理，不會再打 Finnhub。

---

## 退休試算（前端 `src/js/money.js`）

模型與公式見 [notes/retirement-projection-model.md](notes/retirement-projection-model.md)，重點：

- `buildProjection(stock, bond, C, put)` 是唯一的試算來源：股票、債券與現金兩桶各自的年化與每月投入，分開成長後相加，不再平衡；全程以今日購買力計算，帳面 = 實質 × 累積通膨。`put` 是到今天為止真正放進去的錢，只影響「放進去／賺到」的拆分。
- 圖（`renderHill`）：現在是 m = 0，左邊實色是 `pastPoints()` 的實際紀錄，右邊淡色虛線是推估。`chartView` 分「最近」（過去兩年到未來一年）與「到退休」，改任何設定自動切到「到退休」；最近兩年沒有紀錄時只有「到退休」。標籤畫完後量實際大小，撞到才錯開。
- `renderProgress` 的進展句與提示卡都用 `snapTWD` 先進位再相減，拆開的項目才會剛好等於總數。`nextStop`（下一站）是帳面金額的整數關卡，台幣每 100 萬。
- 每個設定有滑桿與輸入框兩個入口（`onRangeChange` / `onConfigChange`），都要更新所有相關的格子；離開輸入框時 `tidyInputs()` 把每格改寫成實際拿來計算的數值。每月投入不可為負，退休金額須大於 0。
- `assetItems()` / `bucketOf()` / `moveAsset()`：資產歸類。`DEFAULT_BOND` 只是初始猜測，以使用者點選為準。
- 黃金交叉（`crossed` / `crossAt`）：最近 12 個月賺到的 ≥ 同期投入的，定義同 compound_interest_calculator。
- 年齡由 `BIRTH`（只寫年月，repo 公開）推算，不寫死。
- 退休金額隨通膨調整：`targetPlan` 記住設定的金額與月份，`targetRealTWD` 一律是換算後「現在的購買力」，其他地方只用它。`targetToday` 只由金額、月份與目前的通膨決定，所以同樣的設定一定得到同樣的數字。改金額（`setTarget`）從當月重新起算；改通膨時整段重算，畫面立即跟著變。預設的 3,000 萬是 `TARGET_MONTH`（2026-01）的購買力；存檔裡自己改過、但沒有月份的舊金額，一律視為 2027-01 設定。
- 手機拖橫軸：`touch-action: none` 讓頁面不捲動；`onRangeChange` 重畫後捲回高度差，讓橫軸留在手指下；抓住圓點後自己依手指左右位置設定數值，因為起手偏直時 Chrome 會整段不理。
- 使用者設定（目標年齡、金額與設定月份、通膨、兩桶年化與投入、歸類）存在 localStorage `retirePlan`，只在同一個瀏覽器與網址有效；預設值為 `PLAN_DEFAULT`。
- 有資料來源抓取失敗時不顯示退休年齡與圖，避免用不完整的總資產估算。

---

## 健康資產（前端 `src/js/health.js`）

- 同一個入口、同一組密碼，`showPage()` 切換「金錢資產／健康資產」，只換畫面不重抓；網址加 `#health` 會直接停在健康頁。
- 資料是門房回傳的 `sheets.health`（CSV，`health` 分頁 `gid=333711425`）。門房沒給或第一列欄位不對時顯示原因。本機也讀真實分頁；假資料只在測試工具裡（`src/data/tests/pages/health_demo.csv`）。
- 2019～2025 年的報告已匯入，和紙本的核對由使用者進行。每年新增的做法見 `health-report` skill。
- 健康分頁**不可**加進 `GATE_BACKUP_TABS`，也不可存到 GitHub；報告照片放在專案外的 `~/Documents/health_reports`，讀取與整理照 `health-report` skill。
- `parseHealth` → `summarizeHealth`（每個項目以自己最近一次為準，判斷狀態）→ `renderHealth`。規則見 SPEC 4.7，門檻是 `NEAR_YEARS`（接近）與 `ROUND_MS`（這次沒驗）。
- 搜尋（`findHealth`）比對名稱、分類與 `HEALTH_WORDS` 的其他說法。報告出現新項目時，在 `HEALTH_WORDS` 加一行「報告上的名稱=其他說法」；沒加也能用名稱找到。
- 健康資料讀取失敗不影響金錢那頁，反過來也是。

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
| GET | `/api/history/refresh`、`/api/history/history` | 資產歷史紀錄，行為同上 |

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
- [x] 密碼保護：由 Apps Script 門房比對，密碼對才給資料，試算表不公開；可記住裝置、登出
- [x] GitHub Actions 自動部署至 GitHub Pages
- [x] 股票 / ETF 四種視圖切換（清單 / 配置 / 比較 / 圓餅），配置視圖支援 hover 高光互動
- [x] Header GitHub icon 連結至專案頁面
- [x] 實際投入本金自動從 Google Sheets PRINCIPAL row 讀取（唯讀，不再手動輸入）
- [x] 勞工退休金 Accordion（雇主提繳 / 個人提繳 / 累積收益，計入總資產）
- [x] 本機資料來源 flag（`USE_SNAPSHOT_BACKEND`，預設網頁模式，不需 Docker）
- [x] 匯率、試算表、股價同時下載（載入約 3.4 秒 → 1.5 秒）
- [x] GitHub Actions 每日快照（private 備份 repo 排程 + `api/snapshot.py`，含 Finnhub 現價、非 CSV 擋下）
- [x] 健康資產頁：不在正常範圍與接近上下限的項目、歷年趨勢圖、關鍵字搜尋（含常見的其他說法）

## 待開發

- [ ] 每月花費統計分頁
