# 架構說明（白話版）

> 一句話：試算表只有你能看。網頁帶密碼去找「門房」，門房用**你的 Google 身分**讀試算表，再把資料交給網頁。

![架構圖](architecture.svg)

## 兩道關卡

| | 從哪裡到哪裡 | 靠什麼通過 | 沒通過會怎樣 |
|---|---|---|---|
| ① | 網頁 → 門房 | **密碼** | 只回「密碼錯誤」，不給任何資料 |
| ② | 門房 → 試算表 | **你的 Google 身分**（部署時選的 Execute as: Me） | 讀不到試算表 |

密碼不是用來開試算表的，是用來說服門房的。能打開試算表的，一直都只有你的 Google 帳號。

## 誰在做什麼

| 角色 | 在哪裡 | 做什麼 | 什麼時候 |
|---|---|---|---|
| 試算表 ShareHolder | Google Sheets | 存放所有資料：`STOCK_CASH`、`BANK_CASH`、`PENSION`、`history`、`health` | 前三張由你手動更新，`health` 每年健檢後更新 |
| 門房 `gate` | Apps Script | 比對密碼，對了才交出資料 | 有人打開網頁或備份時 |
| 股價更新 `updatePrices` | Apps Script | 寫入 6187.TWO、IB01.L 的現價 | 每 15 分鐘 |
| 總資產紀錄 `historyDaily` | Apps Script | 把當月總資產寫進 `history` | 每天早上 8～9 點 |
| 網頁 | GitHub Pages（公開 repo） | 拿到資料後計算、畫圖；另外抓匯率與美股股價 | 你打開時 |
| 每日備份 | GitHub Actions（私人 repo） | 用備份鑰匙向門房拿資料，存成檔案（不含健康資料） | 每天早上 8:30 左右 |

三個 Apps Script 都在同一個專案裡，從試算表的 Extensions（擴充功能）→ Apps Script 打開。

## 密碼和鑰匙

| | 誰用 | 存在哪裡 | 怎麼換 |
|---|---|---|---|
| `GATE_PASSWORD` 你的密碼 | 你登入網頁 | 只在 Google：Apps Script → Project Settings → Script Properties | 改那裡就好 |
| `GATE_BACKUP_KEY` 備份鑰匙 | 每日備份 | 同上，加上私人備份 repo 的 Settings → Secrets → Actions | 兩處都要改成一樣 |

- 忘記密碼：到 Script Properties 看。能看到的只有能編輯試算表的人，所以試算表不要分享給別人編輯。
- 密碼和鑰匙都不可以寫進程式或這個公開 repo。

## 以前和現在

| | 以前 | 現在 |
|---|---|---|
| 試算表 | 發布到網路，有連結就能看 | 只有你 |
| 密碼在哪裡比對 | 瀏覽器，繞得過去 | Google，繞不過去 |
| 沒密碼打開網頁 | 資料已經載入，只是被遮住 | 完全沒有資料 |
| 為什麼 | 網頁沒有你的身分，只能讀公開的東西 | 門房有你的身分，所以試算表可以保持私人 |

## 我想……要去哪裡

| 想做的事 | 去哪裡 |
|---|---|
| 更新持股、存款、勞退 | 試算表，改完在網頁按「重新整理」 |
| 加新的健檢報告 | 把 PDF 放進 `~/Documents/health_reports`，請 Claude 整理 |
| 換密碼 | Script Properties 的 `GATE_PASSWORD` |
| 在某台裝置登出 | 網頁最下面的「登出」 |
| 修改門房程式 | 改 [gate.gs](../apps_script/gate.gs)，貼回 Apps Script，再到 Deploy → Manage deployments → 鉛筆 → New version |
| 增加自動更新股價的標的 | Apps Script 的 `Code.gs`，加進 `SYMBOLS` |
| 看每天的紀錄有沒有成功 | Apps Script → Executions，看 `historyDaily` |
| 把備份抓到自己的電腦 | 執行 `./backup_data.sh` |
| 緊急關掉，誰都拿不到資料 | Apps Script → Deploy → Manage deployments → 封存（Archive） |

## 改程式的時候

| 檔案 | 放什麼 |
|---|---|
| `src/index.html` | 版面 |
| `money` 開頭的檔案 | 金錢資產的計算與樣式 |
| `health` 開頭的檔案 | 健康資產的計算與樣式 |
| `common` 開頭的檔案 | 兩頁都會用到的：登入、拿資料、按鈕樣式 |

固定的流程寫成 skill（給 AI 照著做的步驟），每個新的 session 都會照同樣的標準：

| Skill | 什麼時候用 | 做什麼 |
|---|---|---|
| `check-dashboard` | 改完程式，交給你看之前 | 一個指令跑完整套檢查，再看截圖 |
| `release-dashboard` | 你同意存檔或上線時 | 更新文件、確認沒有私人資料、上線後核對公開網頁 |
| `health-report` | 你放好健檢照片時 | 讀兩遍互相核對，整理成表格，列出要你確認的 |

檢查工具裡有真實資料，所以放在私人備份 repo（`src/data/tests`），不在公開 repo。

## 出問題時

| 看到什麼 | 可能的原因 |
|---|---|
| 網頁沒有完整載入 | 網路不穩，有檔案沒下載到，重新整理就好 |
| 密碼錯誤 | 打錯，或 `GATE_PASSWORD` 改過 |
| 密碼已經換過，請重新輸入 | 這台裝置記的是舊密碼 |
| 連不到資料來源 | 網路或 Google 暫時有問題，稍後再試；一直這樣就檢查門房的部署是否還在 |
| 過去的紀錄這次沒抓到 | `history` 分頁讀不到，其他數字不受影響 |
| GitHub 寄信說備份失敗 | 多半是備份鑰匙兩處不一樣，或門房暫時沒回應 |

**不要再按試算表的「發布到網路」**，那會多出一個不用密碼就能讀的連結，等於繞過門房。

技術細節（程式怎麼寫、為什麼這樣做）在 [CLAUDE.md](../CLAUDE.md)。
