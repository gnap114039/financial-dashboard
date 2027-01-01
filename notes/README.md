# 開發筆記

本資料夾收錄專案的開發筆記與慣例（自 Claude Code 記憶同步而來，納入版本控制以便保存與分享）。

| 筆記 | 摘要 |
|---|---|
| [架構說明（白話版）](architecture.md) | 一張圖加表格：資料從哪裡來、密碼放哪裡、要改東西去哪裡、出問題怎麼查 |
| [專案概觀](project_overview.md) | 退休資產追蹤，FastAPI + Google Sheets + GitHub Pages，設計優先簡單直覺 |
| [Commit 檢查清單](feedback_commit_checklist.md) | 每次 commit 前先完成計算與呈現驗證，再更新 CLAUDE.md 和 SPEC.md |
| [計算驗證規則](feedback_calc_verification.md) | 動到計算、數據或畫面，都要主動驗證數字與呈現目標，通過才更新文件、commit |
| [持倉成本價慣例](cost-basis-convention.md) | 股票用「持倉成本價」(買−賣)/股數，`Average` 可為負；清倉損益 = −Average |
| [總投資收益會計](total-return-accounting.md) | 總投資收益 = (券商現金 + 持倉市值) − 實際投入本金；券商現金自動含已實現損益 |
| [退休試算模型](retirement-projection-model.md) | 股票／債券兩桶各自年化、實質(今日購買力)基準、4% 法則、所需月投入、實質≡名目等價 |
