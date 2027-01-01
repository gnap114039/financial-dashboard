---
name: feedback-commit-checklist
description: 每次 commit 前先完成計算與呈現驗證，再同步 CLAUDE.md 和 SPEC.md
metadata: 
  node_type: memory
  type: feedback
  originSessionId: a9d1c587-1187-451d-a1c5-146b1f9cf5b1
---

每次 commit 前，先主動完成 [[feedback-calc-verification]] 的整套驗證（數字與呈現目標），通過後再確認 CLAUDE.md 和 SPEC.md 的內容是否反映目前的開發進度。若有落差，先更新文件再 commit。

**Why:** 使用者希望文件隨時與程式碼同步，避免文件落後於實作。

**How to apply:** 驗證沒過就不更新文件、不 commit。commit 前主動 check 兩份文件的「已完成功能」和版本紀錄，有缺漏就補上後一起納入同一個 commit。
