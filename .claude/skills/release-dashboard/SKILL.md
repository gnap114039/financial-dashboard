---
name: release-dashboard
description: 這個 dashboard 專案的更新文件、commit、push 與上線流程。使用者說「commit 並 push」「上線」「進版」「更新文件」「合併到 main」，或改動已經通過檢查準備存檔時使用。push 到 main 會立刻更新公開網頁，所以每次都要照這個順序。
---

# 存檔與上線

push 到 `main` 會自動部署公開網頁；推到其他分支不會，但 repo 是公開的，推上去的內容任何人都看得到。

## 1. 確認檢查過的是最終版

`check-dashboard` 全部通過之後如果又改了 `src/`、`api/` 或 `apps_script/`，先重跑。

## 2. 更新文件

只改和這次有關的部分：

| 檔案 | 什麼時候要改 |
|---|---|
| `SPEC.md` | 功能或規則改變；標題的版本號與最後的版本紀錄加一版 |
| `CLAUDE.md` | 架構、檔案位置、開發規則改變 |
| `notes/architecture.md` 與 `.svg` | 資料怎麼流動、密碼放哪裡改變時，兩個一起改 |
| `notes/` 其他筆記 | 計算模型或使用者的偏好改變；記憶目錄裡有同一份的要同步 |

## 3. 確認沒有私人資料

看過 `git diff --cached` 的每個檔案，不可包含：真實的金額或持股、健康數字、報告照片、密碼或備份鑰匙、完整生日、email。`src/data/`（含 `tests/`）是另一個私人 repo，不屬於這個 repo。

## 4. 取得同意再 commit、push

使用者說「可以，commit 並 push」才算同意；只同意 commit 時不要 push。請求同意時說清楚會推到哪個分支、公開網頁會不會跟著變。

- commit 訊息用英文，`feat:`／`fix:`／`docs:` 開頭，說明改了什麼、為什麼。
- 每條線都從最新的 `main` 切分支，不另設 `dev`；兩邊都會用到的改動（共用檔案、檢查工具、說明書）先單獨上 `main`，其他分支再跟上。
- 從分支合併到 `main`：先把 `main` 最新版併進分支，整套檢查重跑，再合併。另一條線還在開發時，一次只上線一邊。

## 5. 上線後確認

部署約 1～2 分鐘。在 `main` 上執行：

```bash
~/Documents/financial_dashboard/src/data/tests/run.sh public
```

它會比對公開網頁的每個檔案和本機是否相同，並確認沒有密碼、密碼錯誤、硬把密碼頁拿掉時都看不到任何金額。沒有通過就立刻告訴使用者，並說明要不要退回上一版。

## 只有使用者能做的部分

- **改了 `apps_script/gate.gs`**：請使用者貼到 Apps Script，再到 Deploy → Manage deployments → 鉛筆 → New version。選 New deployment 會換網址，網頁就連不上。新的網頁需要新的門房時，先更新門房再 push。
- **密碼與鑰匙**由使用者自己輸入到 Google 與 GitHub；不要請使用者貼到對話裡，要截圖時提醒避開。
- **`src/data` 的備份**用 `./backup_data.sh`，會推到私人 repo，同樣先取得同意。
