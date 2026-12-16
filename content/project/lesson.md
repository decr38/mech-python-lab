<p class="lesson-meta">综合项目 · 60–90 分钟 · merge / 工程应力-应变 / E / Rp0.2 / 多图导出</p>

# 拉伸试验：从 CSV 到工程报告

实验员把拉伸机的原始记录发给你：一张长表（试样、力、位移）和一张试样信息表（材料、直径、标距）。你现在要交付的不是“几张图”，而是一条能重复运行的流水线：

**读取两份数据 → 合并 → 算工程应力/应变 → 提取 E、Rp0.2、Rm、A → 画图 → 导出 CSV 和 Excel。**

这就是机械专业里最常见的 Python 工作：不是做算法题，而是把试验数据变成可复核的结果。

> **数据说明**
> 本项目的拉伸曲线、材料指标和检验记录都是为教学合成的示例数据，不代表任何真实牌号、批次或产品的性能，不能用于工程设计、材料验收或安全评估。换成自己的数据时，请重新检查列名、单位、采样点和拟合区间。

## 输入文件

| 文件 | 工作表 / 列 | 内容 |
| --- | --- | --- |
| `tensile_curves.csv` | `specimen, force_kN, displacement_mm` | 4 个试样，每个 82 个加载点 |
| `specimen_meta.xlsx` | `specimens` 工作表：`specimen, material, diameter_mm, gauge_length_mm` | 试样材料与原始尺寸 |

试样信息表在 Excel 里，曲线数据在 CSV 里。合并键是 `specimen`，两个文件里必须使用同一套试样编号。

## 第一步：合并，再算工程应力与应变

```python
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

curves_raw = pd.read_csv("data/tensile_curves.csv")
meta = pd.read_excel("data/specimen_meta.xlsx", sheet_name="specimens")

curves = curves_raw.merge(meta, on="specimen", how="left")

curves["area_mm2"] = np.pi * (curves["diameter_mm"] / 2) ** 2
curves["stress_MPa"] = curves["force_kN"] * 1000 / curves["area_mm2"]
curves["strain"] = curves["displacement_mm"] / curves["gauge_length_mm"]

curves = curves.sort_values(["specimen", "strain"]).reset_index(drop=True)
```

单位链条要特别小心：

- 力从 kN 换成 N：乘 1000；
- 面积用原始直径算：`A0 = π × d0² / 4`，单位 mm²；
- 应力 `σ = F / A0`，单位 N/mm²，也就是 MPa；
- 应变 `ε = ΔL / L0`，无量纲，**这里用小数形式**（例如 0.16 而不是 16）。

合并后应该得到 328 行、9 列。先做一次质量检查，再继续：

```python
print(curves.shape)  # (328, 9)

key_columns = ["area_mm2", "stress_MPa", "strain"]
print(curves[key_columns].isna().sum())
```

如果某个试样在信息表里找不到，`merge(..., how="left")` 会让它的材料和直径变成缺失值。此时不要继续算下去，先核对 `specimen` 编号。

## 第二步：从线弹性段拟合 E

弹性模量 E 是应力-应变曲线初始直线段的斜率。为了不让屈服后的数据把拟合带偏，本项目约定：**只用 `strain <= 0.002` 的点做一次线性拟合。**

```python
group = curves[curves["specimen"] == "S1"].sort_values("strain")
linear = group[group["strain"] <= 0.002]

slope, intercept = np.polyfit(linear["strain"], linear["stress_MPa"], 1)
E_GPa = slope / 1000
```

说明：

- `np.polyfit(x, y, 1)` 返回 `[斜率, 截距]`，单位跟 y/x 一致，这里斜率是 MPa；
- 除以 1000 才能得到 GPa；
- **不要把应变先乘以 100 再去拟合**。`E` 的定义是 `Δσ / Δε`，ε 必须是无量纲小数；如果用了百分数，斜率会小 100 倍；
- 只看拟合优度或截距不是本项目的验收项；本项目的检查点是用约定窗口内的点算出的 E 值；
- 真实数据中还需要判断线性段范围。这里给定 `strain <= 0.002` 只是教学约定，不代表所有材料都适用。

## 第三步：Rp0.2、Rm 和 A

### 条件屈服强度 Rp0.2

Rp0.2 是“规定塑性延伸强度”：在应力-应变曲线上，作一条与弹性直线平行、在横轴上偏移 0.002 的直线，它与曲线的交点对应的应力就是 Rp0.2。偏移线的方程是：

```text
σ_offset = E × (ε − 0.002)
```

因此交点的判据是“试样应力曲线与偏移线的差由正变负”。对相邻两个数据点做线性插值，可以得到比直接取整点更精确的结果。下面这个辅助函数已经写好了，直接使用即可，但请读一遍它每一步在做什么：

```python
def find_rp02(strain, stress, E_MPa, offset=0.002):
    """用偏移线交点求 Rp0.2，返回 MPa。"""
    diff = stress - E_MPa * (strain - offset)
    for i in range(len(diff) - 1):
        if diff[i] > 0 and diff[i + 1] <= 0:
            w = diff[i] / (diff[i] - diff[i + 1])
            return float(stress[i] + w * (stress[i + 1] - stress[i]))
    return float("nan")
```

调用时 `E_MPa` 用拟合出来的斜率（单位 MPa），不是 E_GPa：

```python
rp02 = find_rp02(group["strain"].to_numpy(), group["stress_MPa"].to_numpy(), slope)
```

> **提示**
> 如果返回 `nan`，先检查有没有找到交点。常见原因是应变没有按升序排列，或者把 E 的 GPa 值当成 MPa 传进去，导致偏移线斜率太小。

### 抗拉强度 Rm 和断后伸长率 A

```python
rm = float(group["stress_MPa"].max())
a_pct = float(group["strain"].max() * 100)
```

- `Rm` 是工程应力-应变曲线的最大值，单位 MPa；
- `A_pct` 是断裂时的工程应变百分比，不是 0.2% 条件屈服应变，也不是面积；
- 这里的曲线是**工程应力-应变**，不涉及颈缩后的真实应力/真实应变换算。

## 第四步：组装汇总表

对每个试样做同样的计算，结果放进 `summary`：

```python
rows = []

for specimen, group in curves.groupby("specimen", sort=True):
    group = group.sort_values("strain").reset_index(drop=True)
    linear = group.loc[group["strain"] <= 0.002]
    slope, _ = np.polyfit(linear["strain"], linear["stress_MPa"], 1)

    rp02 = find_rp02(
        group["strain"].to_numpy(),
        group["stress_MPa"].to_numpy(),
        slope,
    )

    rows.append(
        {
            "specimen": specimen,
            "material": group["material"].iloc[0],
            "E_GPa": round(slope / 1000, 2),
            "Rp02_MPa": round(rp02, 2),
            "Rm_MPa": round(float(group["stress_MPa"].max()), 2),
            "A_pct": round(float(group["strain"].max() * 100), 2),
        }
    )

summary = (
    pd.DataFrame(
        rows,
        columns=["specimen", "material", "E_GPa", "Rp02_MPa", "Rm_MPa", "A_pct"],
    )
    .sort_values("specimen")
    .reset_index(drop=True)
)
```

`summary` 列顺序是：`specimen, material, E_GPa, Rp02_MPa, Rm_MPa, A_pct`；按 `specimen` 升序排列，行号重新从 0 开始。

## 第五步：画两张能读的图

用 `fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))` 得到左右两个坐标系：

```python
fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))

for specimen, group in curves.groupby("specimen", sort=True):
    axes[0].plot(group["strain"] * 100, group["stress_MPa"], label=specimen)

axes[0].set_title("Engineering stress-strain curves")
axes[0].set_xlabel("Engineering strain (%)")
axes[0].set_ylabel("Engineering stress (MPa)")
axes[0].legend(title="Specimen")
axes[0].grid(True, alpha=0.3)

axes[1].bar(summary["specimen"], summary["Rm_MPa"])
axes[1].set_title("Ultimate tensile strength")
axes[1].set_xlabel("Specimen")
axes[1].set_ylabel("Rm (MPa)")
axes[1].grid(True, axis="y", alpha=0.3)

fig.tight_layout()
fig.savefig("outputs/tensile_report.png", dpi=140)
```

验收时检查两幅子图是否都存在、标题和轴标签是否正确、左图是否有 4 条曲线、右图是否有 4 根柱。图例、网格和颜色可以自己调整，但不要为了“好看”删掉单位和必要的标注。

## 第六步：导出并核对

```python
summary.to_csv("outputs/summary.csv", index=False)
summary.to_excel("outputs/summary.xlsx", index=False)

print(summary)
```

`index=False` 同样适用于 CSV 和 Excel。导出后可以重新读回来检查：

```python
check_csv = pd.read_csv("outputs/summary.csv")
check_excel = pd.read_excel("outputs/summary.xlsx")
print(check_csv.shape, check_excel.shape)  # (4, 6) (4, 6)
```

用当前数据跑完后，`summary` 应该长这样（数值允许在合理误差内）：

| specimen | material | E_GPa | Rp02_MPa | Rm_MPa | A_pct |
| --- | --- | ---: | ---: | ---: | ---: |
| AL1 | 6061-T6 铝合金 | 68.96 | 263.31 | 310.09 | 13.00 |
| AL2 | 6061-T6 铝合金 | 70.32 | 267.98 | 315.88 | 14.00 |
| S1 | 45钢 | 205.05 | 379.76 | 580.23 | 24.00 |
| S2 | 45钢 | 208.26 | 388.44 | 592.24 | 25.00 |

如果你算出的 E 是 0.2 左右、而表里是 200 左右，八成是把百分数应变拿去拟合了；如果 Rp0.2 是 200 多、明显低于屈服平台，检查偏移线用的是 MPa 还是 GPa。把这些数量级校对清楚，比多写十个检查点更有用。

## AI 结对规则

这个阶段允许用 AI，但要遵守三条：

1. **先让它解释，再让它给代码**。例如：“offset 线为什么是 `E × (ε − 0.002)`？请用钢的 E=205 GPa 和 ε=0.004 举一个数值例子。”
2. **要求它说明单位和输入输出**。只给一段代码、不解释 `kN → N`、`MPa = N/mm²`、`strain` 是小数还是百分数的回答，不要直接用。
3. **用本站的逐项验收反查**。AI 代码可能把 `np.argmax`、`merge`、列名或单位写对，也可能把单位混在一起；逐项验收失败时，先看它定位的行，再回到代码核对。

可以这样问 AI：“请帮我检查下面这段拉伸数据处理代码的单位和列名，不要直接重写；先指出可能出错的行和原因。”这比“帮我写完整个项目”更有助于你以后独立改代码。

## 常见坑

| 现象 | 常见原因 | 怎么修 |
| --- | --- | --- |
| `summary` 为空 / 列缺失 | `rows` 没 append 或列名写错 | 先打印 `rows[0]` 和 `summary.columns` |
| E 约为 200 而不是 200 000 | 用了 GPa 当作 MPa | `polyfit` 的斜率是 MPa，再除以 1000 才是 GPa |
| E 只有 2 左右 | 应变乘了 100 再拟合 | 拟合用小数应变，画图才乘 100 |
| Rp0.2 是 `nan` | 没找到偏移线交点，或传了 GPa | 传 `slope`（MPa），确认应变升序 |
| 右图没有 4 根柱 | 传了 `summary` 的 Series 但索引错，或用了 `plot` | 用 `axes[1].bar(summary["specimen"], summary["Rm_MPa"])` |
| Excel 导出报引擎错误 | 浏览器环境没装 openpyxl | 本网站已内置；本地运行时执行 `pip install openpyxl` |
| 图片/表格找不到 | 文件名或目录不一致 | 统一写到 `outputs/` 下 |

## 随堂任务

右侧 starter 已经准备了读取数据和 `find_rp02` 辅助函数。请完成四个 TODO：

1. 合并并计算 `area_mm2`、`stress_MPa`、`strain`，按试样和应变排序；
2. 逐试样完成拟合和指标计算，组装 `summary`；
3. 画两幅子图并保存 `outputs/tensile_report.png`；
4. 导出 `outputs/summary.csv`、`outputs/summary.xlsx`，并打印 `summary`。

**验收要求**（右侧会逐项批改）：

- `curves` 有 328 行，含三个新列，关键列没有缺失；
- `summary` 的列名、试样顺序和四个指标都正确；
- 图有两个子图，左图四条曲线，右图四根柱，标题和轴标签符合约定；
- PNG、CSV、Excel 三个文件存在，CSV/Excel 读回后数值正确；
- 输出中包含 `summary` 的列名。

> **提示**
> 按顺序一次只推进一个阶段：先读、合并、打印形状；再只算一个试样（比如 S1）的 E 和 Rm；确认数值量级正确后，再写循环。遇到 NaN 先停下来查数据，不要直接填 0。

## 选学：把项目再往前走一步

- 在左图上为每个试样画一条偏移线，并把 Rp0.2 交点标出来；
- 在右图的柱子上标数值，比较 45 钢和 6061-T6 铝合金的强度与塑性差异；
- 把绘图和导出封装成函数 `analyze_tensile(curves_path, meta_path)`，换一个文件路径就能复用；
- 把导出 Excel 做成两个工作表：`summary` 和 `curves`。这属于 pandas/Excel 的进阶用法，当前版本不验收。

> **最后**
> 做到这里，你已经走完了“读数据 → 算指标 → 画图 → 导出”的闭环。下一次拿到新的试验数据，不要从零开始写：回到这个项目，替换数据文件、检查列名和单位，再运行一遍。真正的自动化，不是一次写完，而是每次都从同一个可靠的脚本出发。
