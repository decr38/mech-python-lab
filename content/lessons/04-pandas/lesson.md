<p class="lesson-meta">第 4 课 · 40 分钟 · read_excel / 布尔筛选 / groupby / to_csv</p>

# 来料检验：pandas 读表、筛选与分组

本轮供应商送来了 18 件零件。检验单记录在 Excel 里：零件号、供应商、名义尺寸和实测尺寸。名义尺寸都是 30.000 mm，图纸要求偏差在 ±0.05 mm 以内。

如果只有 18 行，逐行看也可以；但如果每天都有几百行、来自多个供应商，就需要一条能重复运行的脚本。pandas 把“表”变成程序里的对象，读表、加列、筛选、分组、导出，几步就能完成。

## 先读进来，再看形状

```python
import pandas as pd

inspection = pd.read_excel(
    "data/incoming_inspection.xlsx",
    sheet_name="inspection",
)

print(inspection.shape)       # (18, 4)：18 行，4 列
print(inspection.columns.tolist())
print(inspection.head(3))
```

数据长这样：

| part_id | supplier | nominal_mm | measured_mm |
| --- | --- | --- | --- |
| DY-001 | 东岳精密 | 30.000 | 30.012 |
| DY-002 | 东岳精密 | 30.000 | 30.024 |
| DY-003 | 东岳精密 | 30.000 | 29.947 |

如果是 CSV 文件，只需要换成：

```python
inspection = pd.read_csv("data/incoming_inspection.csv")
```

读表之后，**先查形状和列名，再开始计算**。这一步能提前发现三类常见问题：列名拼写不一致、少了几行、多了一个空列。`DataFrame` 的每一列是一个 `Series`，比如 `inspection["measured_mm"]`；整个表是 `inspection`。

## 加一列：偏差和是否合格

偏差 = 实测值 - 名义值；是否合格 = 偏差的绝对值不超过 0.05：

```python
inspection["deviation_mm"] = inspection["measured_mm"] - inspection["nominal_mm"]
inspection["passed"] = inspection["deviation_mm"].abs() <= 0.05
```

`.abs()` 对整列取绝对值，`<= 0.05` 对整列做比较，得到布尔列。注意上下偏差不用手写两个 `if`：偏差是带符号的，绝对值已经覆盖了“太正”和“太负”两侧。

> **工程师视角**
> “合格”的定义一定要先落到纸面上：这里是 `|偏差| <= 0.05`。如果是单边公差、非对称公差，或者还要看圆度、粗糙度，公式就要改。不要直接沿用别人脚本里的 `0.05`。

## 筛选：把不合格的行单独拿出来

```python
columns = ["part_id", "supplier", "measured_mm", "deviation_mm"]
failed = inspection.loc[~inspection["passed"], columns]
failed = failed.sort_values("part_id").reset_index(drop=True)
```

逐段读：

- `inspection["passed"]` 是一列 True / False；
- `~inspection["passed"]` 把 True / False 反过来，得到“不合格”的行；
- `.loc[行条件, 列清单]` 按条件取行，并按你指定的顺序取列；
- `.sort_values("part_id")` 按零件号排序；
- `.reset_index(drop=True)` 把排序后的行号重新编号为 0、1、2……，不把旧行号变成新列。

为什么用 `.loc` 而不是先筛选再改列？因为先筛选得到的可能是原表的一个“视图”，在上面直接赋值会产生警告，甚至改不到原表。**要选出并修改，用 `.loc`；本课先把需要的列都算好，再筛选。**

## 分组：按供应商算合格率

```python
by_supplier = (
    inspection.groupby("supplier")
    .agg(
        inspected=("part_id", "count"),
        pass_rate=("passed", "mean"),
    )
    .reset_index()
)
```

这段代码的意思是：

1. 按 `supplier` 分组；
2. 对每组，数一数 `part_id` 的个数，命名为 `inspected`；
3. 对每组，求 `passed` 的均值，命名为 `pass_rate`；
4. `.reset_index()` 把分组键变回普通列。

`passed` 是布尔值，`True` 当作 1、`False` 当作 0，所以 `.mean()` 得到的是 0 到 1 之间的合格率，不是百分数。`0.833` 表示 83.3%，报告里要标清口径。

## 导出：让下一步能直接用

```python
failed.to_csv("outputs/failed_parts.csv", index=False)

print(by_supplier)
print(f"超差零件：{len(failed)} 件")
```

`index=False` 表示不要把 DataFrame 的行号写进 CSV；否则文件会多出一列没有意义的数字。导出前先确认 `outputs/` 目录存在——本网站的运行环境已经建好它，在你自己电脑上则需要用 `pathlib` 或 `os.makedirs` 创建。

> **AI 代码拆解**
> pandas 代码经常被 AI 写成一条很长的链式调用。看不懂时，把它拆成一行一步，在每一步后面 `print(df.shape)` 或 `print(df.head())`，看看行数和列名有没有变化。特别要核对：筛选用的列名对不对？`~` 有没有漏？`pass_rate` 是 0.833 还是 83.3？这些地方错了往往不报错，但结论会变。

## 常见报错与检查顺序

| 现象 | 常见原因 | 先查什么 |
| --- | --- | --- |
| `KeyError: 'passed'` | 列名拼错，或还没创建这一列 | `inspection.columns.tolist()` |
| `ValueError: Unable to parse...` | 读了不对的 sheet，或 Excel 不是表格结构 | `sheet_name` 和数据源 |
| 结果行数不对 | 布尔条件写反、漏了绝对值、边界写错 | 先打印条件列和 `.sum()` |
| CSV 多一列 | `to_csv` 忘了 `index=False` | 读回来 `.columns` |

## 随堂任务：来料检验汇总

右侧任务已经给出读取和打印的框架。请完成：

1. 读取 `data/incoming_inspection.xlsx` 的 `inspection` 工作表，保存为 `inspection`；
2. 新增 `deviation_mm` 列（实测 - 名义）和 `passed` 列（偏差绝对值不超过 0.05）；
3. 按零件号排序，得到只包含 `part_id, supplier, measured_mm, deviation_mm` 四列的 `failed`，并重置行号；
4. 按供应商分组得到 `by_supplier`，列依次为 `supplier, inspected, pass_rate`，其中 `pass_rate` 用 0 到 1 的比例；
5. 把 `failed` 导出到 `outputs/failed_parts.csv`（不写行号）；
6. 打印 `by_supplier` 和“超差零件：N 件”。

**验收要求**：18 行数据读取正确；`passed` 标记正确；`failed` 的零件、列和偏差正确；`by_supplier` 的三组数量与合格率正确；CSV 文件存在且读回来包含 6 条超差记录。右侧会逐项批改。

> **提示**
> 先读表并打印 `inspection.shape` 和列名，确认是 18 行。其次只做 `deviation_mm` 和 `passed`，数一数合格数（应该是 12）。最后再做筛选、分组和导出。不要一次性把所有代码写完再运行。

## 选学：读 Excel 时发生了什么？

`.xlsx` 不是纯文本，pandas 需要借助 `openpyxl` 这样的引擎来解析工作表。本网站已经把 `openpyxl` 预先放在本地，第一次用到 Excel 时会自动装入浏览器内的 Python 环境；因此第一次运行可能比后续慢几秒。把数据导出成 `.xlsx` 也是同样的道理。

> **下一站**
> 表收拾好了，指标也算出来了，但报告里最抓眼球的往往是一张图。下一课用 matplotlib 把振动信号画成能读的时域波形。

