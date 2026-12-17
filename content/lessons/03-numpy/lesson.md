<p class="lesson-meta">第 3 课 · 50 分钟 · NumPy / 布尔掩码 / 样本标准差 / Cpk</p>

# NumPy：轴承套圈内径的 Cpk

## 1. 本节目标

学完能用 NumPy 数组和布尔掩码，计算一批轴承套圈内径的均值、样本标准差、超差值与 Cpk，并判断过程能力是否达到常见参考线 1.33。

## 2. 前置知识

- 会写简单的 Python：变量赋值、基本算术和 `print`。
- 知道“公差上下限（规格限）”以及“合格或超差”的含义。
- 有高中数学基础：平均数、平方和开方；不要求已经学过 NumPy。

## 3. 最小必要知识点

1. **数组与整体运算**

   用 `np.array([...])` 把一列数字变成 NumPy 数组。数组可以直接整体减去一个数、整体做比较，不必写 `for` 循环。

2. **布尔掩码**

   比较会产生布尔数组，用它做下标即可筛选数据。多个条件用 `&`（且）或 `|`（或）连接，**每个比较都要加括号**：

   ```python
   out_of_spec = diameters[(diameters < lsl) | (diameters > usl)]
   ```

3. **均值与样本标准差**

   ```python
   mean_mm = diameters.mean()
   std_mm = diameters.std(ddof=1)
   ```

   `std()` 默认除以 `N`；`ddof=1` 除以 `N-1`，得到样本标准差。本课统一用 `ddof=1`。

4. **Cpk 的计算与含义**

   ```text
   Cpk = min(USL - μ, μ - LSL) / (3σ)
   ```

   - `USL` 是上规格限，`LSL` 是下规格限；
   - `μ` 是样本均值，`σ` 是样本标准差；
   - `min(...)` 取均值到两个规格限中**更近**的一侧；
   - Cpk 越大，说明过程中心离规格界限越远、波动相对公差带越小。很多场景把 1.33 作为参考线，但实际是否可接受还要结合过程稳定性和客户要求。

## 4. 机械场景例子

某批轴承套圈内径的图纸要求为：

- 下规格限 `LSL = 30.000 mm`
- 上规格限 `USL = 30.025 mm`

抽检 20 件，测得内径如下（单位：mm）：

```python
import numpy as np

# 20 个轴承套圈内径测量值（mm），规格：30.000 ~ 30.025 mm
diameters = np.array([
    30.011, 30.006, 30.018, 29.997, 30.022,
    30.009, 30.015, 30.004, 30.027, 30.012,
    30.000, 30.019, 30.008, 30.024, 29.991,
    30.013, 30.005, 30.021, 30.016, 30.010,
])

lsl = 30.000   # 下规格限
usl = 30.025   # 上规格限

mean_mm = diameters.mean()
std_mm = diameters.std(ddof=1)

out_of_spec = diameters[(diameters < lsl) | (diameters > usl)]

cpk = min(usl - mean_mm, mean_mm - lsl) / (3 * std_mm)

print(f"样本数: {len(diameters)}")
print(f"均值: {mean_mm:.4f} mm")
print(f"样本标准差: {std_mm:.4f} mm")
print(f"超差数: {len(out_of_spec)} 件，超差值: {out_of_spec}")
print(f"Cpk: {cpk:.3f}")
```

运行结果：

```text
样本数: 20
均值: 30.0114 mm
样本标准差: 0.0093 mm
超差数: 3 件，超差值: [29.997 30.027 29.991]
Cpk: 0.409
```

从结果看，这批套圈的均值接近公差中心，但仍有 3 件超差；Cpk 只有 0.409，远低于常见的 1.33 参考线，说明当前过程能力不足。工程上不能只看“平均值看起来居中”，还要看波动和超差情况。

## 5. 逐行解释

- `diameters = np.array([...])`

  把 Python 列表变成 NumPy 数组。之后 `diameters * 1000`、`diameters < lsl` 都是对整个数组逐个元素进行的。

- `std_mm = diameters.std(ddof=1)`

  这里最容易漏掉 `ddof=1`。默认不写时得到的是总体标准差，和本课使用的样本标准差口径不同，数值会略有差异。

- `out_of_spec = diameters[(diameters < lsl) | (diameters > usl)]`

  拆开看：`diameters < lsl` 得到“低于下限”的布尔数组，`diameters > usl` 得到“高于上限”的布尔数组；中间用 `|` 连接，表示“或”。两个比较都必须保留括号。

- `cpk = min(usl - mean_mm, mean_mm - lsl) / (3 * std_mm)`

  `usl - mean_mm` 是均值到上限的距离，`mean_mm - lsl` 是均值到下限的距离，`min` 取较近的一侧。分母是 `3 * std_mm`，不是 `6 * std_mm`；`6σ` 通常出现在 Cp 的公式里。

- `print(f"超差值: {out_of_spec}")`

  NumPy 数组打印时元素之间通常用空格分隔，看起来像 `[29.997 30.027 29.991]`，不是 Python 列表的逗号格式。这不影响数组本身，也不影响后续计算。

- `print(f"Cpk: {cpk:.3f}")`

  `:.3f` 只是控制显示为 3 位小数，不会改变变量 `cpk` 的真实值。

## 6. 随堂练习

### 练习 1：16 个齿轮轴轴颈的 Cpk

某批齿轮轴轴颈的规格为 **25.000～25.030 mm**，抽检 16 件：

```python
import numpy as np

# 16 个齿轮轴轴颈直径测量值（mm），规格要求 25.000 ~ 25.030 mm
shaft_diameters = np.array([
    25.012, 25.018, 25.006, 25.021, 25.015, 24.996, 25.009, 25.024,
    25.031, 25.014, 25.002, 25.019, 25.008, 25.027, 25.016, 25.011,
])
lsl = 25.000
usl = 25.030

# TODO：把结果保存到下面四个变量，然后打印
# mean_mm、std_mm（ddof=1）、out_of_spec、cpk
```

要求：使用数组运算完成，不写 `for` 循环逐个数；把结果保存为 `mean_mm`、`std_mm`、`out_of_spec`、`cpk`，并打印结果。本课右侧实验区会自动验收练习 1。

### 练习 2：在示例数据上统计合格数与合格率

接在“机械场景例子”的代码后面运行：用一条 NumPy 布尔表达式统计 20 个套圈中有多少件合格，并按下面格式打印：

```text
合格数: __ 件，合格率: __%
```

合格率用百分数、保留 1 位小数；规格上下限本身算合格。不要使用 `for` 循环。

> 练习答案放在本页末尾的折叠区。建议先自己运行、核对后再展开；右侧参考解只覆盖练习 1。

## 7. 验收标准

**练习 1**

- 程序能正常运行，没有 `NameError`、`ValueError`、`IndexError`。
- 使用了 NumPy 数组运算，没有用 `for` 循环逐点计算。
- 样本标准差使用 `ddof=1`；超差数组只包含真正超出 25.000～25.030 mm 的数据，边界值不会被误判。
- 变量 `mean_mm`、`std_mm`、`out_of_spec`、`cpk` 都存在且数值正确；右侧逐项验收全部通过。
- 能用自己的话说清楚：为什么 Cpk 的分子要取 `min`，为什么分母是 `3 * std_mm`。

**练习 2**

- 使用布尔掩码和 `&` 连接条件，没有使用 `and` 或 `or`。
- 上下限本身被计入合格范围。
- 打印格式正确，合格率保留 1 位小数。
- 结果与本页折叠区参考答案一致。

## 8. 常见错误

| 典型报错 | 常见原因 | 处理方式 |
| --- | --- | --- |
| `ValueError: The truth value of an array with more than one element is ambiguous` | 对 NumPy 数组使用了 `and` / `or`，或者写了 `if diameters > lsl:` 这种对数组整体求真假的判断 | 多条件时改用 `&` / `|`，每个比较加括号；统计数量时用 `(...).sum()`，不要用 `if` 直接判断整个数组 |
| `NameError: name 'np' is not defined` | 忘记写 `import numpy as np`，或者把别名写成了 `Np`、`np.` 拼错；Python 区分大小写 | 在文件开头写 `import numpy as np`，并统一使用小写 `np` |
| `IndexError: index 20 is out of bounds for axis 0 with size 20` | 想取第 20 个数据却写了 `diameters[20]`；数组下标从 0 开始，20 个元素的最后一个下标是 19 | 使用 `diameters[19]` 或 `diameters[-1]`；本课的统计优先用均值、标准差和布尔掩码完成，不需要手写下标 |

> 不是报错但结果会错：`diameters.std()` 不写 `ddof=1` 会得到总体标准差；本课实验统一要求样本标准差。

## 9. 选修延伸

计算 `Cp = (USL - LSL) / (6 * std_mm)`，和 Cpk 比较一下：两者的差值有多大？这说明当前过程能力不足主要是**过程波动过大**，还是**过程中心偏离**？不强制完成，也不计入随堂验收。

---

<details>
<summary>随堂练习参考答案（先做完再展开）</summary>

### 练习 1 参考答案

```python
import numpy as np

shaft_diameters = np.array([
    25.012, 25.018, 25.006, 25.021, 25.015, 24.996, 25.009, 25.024,
    25.031, 25.014, 25.002, 25.019, 25.008, 25.027, 25.016, 25.011,
])
lsl = 25.000
usl = 25.030

mean_mm = shaft_diameters.mean()
std_mm = shaft_diameters.std(ddof=1)
out_of_spec = shaft_diameters[(shaft_diameters < lsl) | (shaft_diameters > usl)]
cpk = min(usl - mean_mm, mean_mm - lsl) / (3 * std_mm)

print(f"均值: {mean_mm:.4f} mm")
print(f"样本标准差: {std_mm:.4f} mm")
print(f"超差值: {out_of_spec}")
print(f"Cpk: {cpk:.3f}")
```

运行结果：

```text
均值: 25.0143 mm
样本标准差: 0.0092 mm
超差值: [24.996 25.031]
Cpk: 0.521
```

### 练习 2 参考答案

接在示例代码后运行：

```python
ok_count = int(((diameters >= lsl) & (diameters <= usl)).sum())
pass_rate = ok_count / len(diameters) * 100
print(f"合格数: {ok_count} 件，合格率: {pass_rate:.1f}%")
```

运行结果：

```text
合格数: 17 件，合格率: 85.0%
```

</details>
