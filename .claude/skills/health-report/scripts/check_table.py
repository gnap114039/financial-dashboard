#!/usr/bin/env python3
"""檢查健檢表格。用法：check_table.py 讀1.csv [讀2.csv]
有第二個檔案時先比對兩次讀取是否相同。只列出要回頭看照片的地方，不會修改檔案。"""
import csv
import re
import sys
from collections import defaultdict
from datetime import date

COLUMNS = ["日期", "分類", "項目", "數值", "單位", "下限", "上限"]


def number(text):
    return float(text.replace(",", "")) if re.fullmatch(r"-?(\d[\d,]*(\.\d+)?|\.\d+)", text) else None


def load(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames != COLUMNS:
            sys.exit(f"{path} 的欄位要是：{','.join(COLUMNS)}；目前是：{','.join(reader.fieldnames or [])}")
        return [{k: (row[k] or "").strip() for k in COLUMNS} for row in reader]


def show(title, lines):
    if lines:
        print(f"\n{title}（{len(lines)}）")
        for line in lines:
            print("  •", line)
    return len(lines)


def compare(a, b):
    key = lambda r: (r["日期"], r["分類"], r["項目"])
    left, right = {key(r): r for r in a}, {key(r): r for r in b}
    out = [f"{' '.join(k)}：只有第 {1 if k in left else 2} 次讀到" for k in sorted(left.keys() ^ right.keys())]
    for k in sorted(left.keys() & right.keys()):
        out += [f"{' '.join(k)} 的{c}：第 1 次「{left[k][c]}」、第 2 次「{right[k][c]}」" for c in COLUMNS[3:] if left[k][c] != right[k][c]]
    return out


def check(rows):
    wrong, look, seen, items = [], [], set(), defaultdict(list)
    for r in rows:
        name = f"{r['日期']} {r['項目']}"
        try:
            if date.fromisoformat(r["日期"]) > date.today():
                wrong.append(f"{name}：日期在未來")
        except ValueError:
            wrong.append(f"{name}：日期要寫成 2026-03-10")
        for c in ("分類", "項目", "數值"):
            if not r[c]:
                wrong.append(f"{name}：沒有填{c}")
        low, high, value = (number(r[c]) for c in ("下限", "上限", "數值"))
        wrong += [f"{name}：{c}「{r[c]}」不是數字" for c, n in (("下限", low), ("上限", high)) if r[c] and n is None]
        if low is not None and high is not None and low > high:
            wrong.append(f"{name}：下限比上限大")
        if value is None and r["數值"] and re.match(r"\d", r["數值"]):
            look.append(f"{name}：數值「{r['數值']}」不是單純的數字，是不是抄到標記，或應該拆成兩列？")
        if value is not None and value in (low, high):
            look.append(f"{name}：{r['數值']} 剛好等於上下限，確認報告寫的是「<」還是「≤」")
        if (r["日期"], r["分類"], r["項目"]) in seen:
            wrong.append(f"{name}：同一天重複")
        seen.add((r["日期"], r["分類"], r["項目"]))
        items[(r["分類"], r["項目"])].append((r, value))

    change, lonely, dates = [], [], {r["日期"] for r in rows}
    for (cat, item), recs in items.items():
        recs.sort(key=lambda x: x[0]["日期"])
        for (a, x), (b, y) in zip(recs, recs[1:]):
            when = f"{item}：{a['日期']} → {b['日期']}"
            if x and y and (max(x, y) / min(x, y) >= 1.5 if min(x, y) > 0 else True):
                look.append(f"{when} 從 {a['數值']} 變成 {b['數值']}，差很多，確認小數點與數字")
            if a["單位"] != b["單位"]:
                change.append(f"{when} 單位「{a['單位']}」變成「{b['單位']}」")
            if (a["下限"], a["上限"]) != (b["下限"], b["上限"]):
                change.append(f"{when} 標準從 {a['下限'] or '—'}～{a['上限'] or '—'} 變成 {b['下限'] or '—'}～{b['上限'] or '—'}")
        if len(recs) == 1 and len(dates) > 1:
            lonely.append(f"{cat}／{item}（{recs[0][0]['日期']}）")
    return wrong, look, change, lonely, items, dates


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    rows = load(sys.argv[1])
    total = show("兩次讀取不同，回去看照片", compare(rows, load(sys.argv[2]))) if len(sys.argv) == 3 else 0
    wrong, look, change, lonely, items, dates = check(rows)
    total += show("一定要修正", wrong)
    show("請再看一次照片", look)
    show("單位或標準改變（可能是真的，也可能抄錯）", change)
    show("只出現一次的項目（可能是那年加做，也可能是名稱沒統一）", lonely)
    print(f"\n共 {len(dates)} 次檢查、{len(items)} 個項目、{len(rows)} 列。" + ("" if total else "兩次讀取相同，格式正確。" if len(sys.argv) == 3 else "格式正確。"))
    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
