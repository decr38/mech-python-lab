<p class="lesson-meta">第 5 课 · 35 分钟 · fig, ax / plot / scatter / 标题与单位 / savefig</p>

# 振动信号：matplotlib 画一张能读的图

一张好的工程图，应该让人不看正文也能回答三个问题：**画的是什么？横轴和纵轴各是什么、单位是什么？最值得注意的点在哪里？**

这一课读一段轴承座的振动加速度信号，画时域波形，标出峰值，并保存成 PNG。图不是“跑出来就行”，坐标轴、单位、图例都是结论的一部分。

## 先认坐标轴，再选画法

数据来自 `data/vibration.csv`，有两列：`time_s`（秒）和 `accel_g`（以 g 为单位的加速度）。时域波形用折线图：

```python
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

vib = pd.read_csv("data/vibration.csv")
time_s = vib["time_s"].to_numpy()
accel_g = vib["accel_g"].to_numpy()

fig, ax = plt.subplots(figsize=(8, 4))
ax.plot(time_s, accel_g, linewidth=1.2, label="Acceleration")
ax.set_title("Bearing Housing Vibration")
ax.set_xlabel("Time (s)")
ax.set_ylabel("Acceleration (g)")
ax.grid(True, alpha=0.3)
ax.legend()

fig.savefig("outputs/vibration.png", dpi=130)
```

这里有两种常见写法：

- `plt.plot(...)`：直接在当前图上画，适合快速尝试；
- `fig, ax = plt.subplots(...)` 再 `ax.plot(...)`：把“整张图”和“一个坐标系”分开，适合多子图和正式报告。

本课统一用第二种。`fig` 是整张画布，`ax` 是里面的坐标系。后面读写坐标轴标签时，都是对 `ax` 操作。

> **本网站的约定**
> 不需要写 `plt.show()`。代码运行结束后，本网站会把当前还打开的所有图自动收集并显示在“图表”区域。`fig.savefig(...)` 才会真正写出文件；在报告里要用的是这个文件。

## 找峰值：注意绝对值

振动信号的峰值可能是负的。要找“偏离 0 最远”的位置，应该对绝对值取最大：

```python
peak_idx = int(np.argmax(np.abs(accel_g)))
peak_time_s = float(time_s[peak_idx])
peak_accel_g = float(accel_g[peak_idx])
```

如果你写的是 `np.argmax(accel_g)`，找到的是最大的正峰，不一定是最大的振动幅值。这份数据里，绝对值的最大值恰好是一个负峰——这是一个很容易被 AI 代码忽略的细节。

把峰值点标出来：

```python
ax.scatter([peak_time_s], [peak_accel_g], color="tab:red", label="Peak", zorder=3)
```

`scatter` 画点，`zorder` 让这个点盖在折线上方。`label` 会和前面的 `label="Acceleration"` 一起出现在图例里。

## 图上的字：标题、轴标签、图例

```python
ax.set_title("Bearing Housing Vibration")
ax.set_xlabel("Time (s)")
ax.set_ylabel("Acceleration (g)")
ax.legend()
```

- 标题说明这张图在讲什么；
- 轴标签同时写**物理量**和**单位**，比如 `Time (s)`，不要只写 `Time`；
- 图例只在图上有两条以上曲线或标记时才有意义；
- `ax.grid(True, alpha=0.3)` 加网格，alpha 让网格不要太抢眼。

> **浏览器里的中文字体**
> Pyodide 的绘图环境默认没有完整的中文字体，图上写中文可能显示成方框。这不是你代码写错了，而是字体缺失。本站练习统一要求用英文标题和标签；如果必须出中文报告图，可以在自己的电脑上用已安装的中文字体，或把图导出后在报告里写中文图题。

## 保存和检查

```python
fig.savefig("outputs/vibration.png", dpi=130)
```

- `outputs/` 是本网站的运行环境预建的输出目录；
- `dpi` 控制像素密度，130～200 对报告足够了；
- 保存的是当前 `fig` 的内容，所以在 `savefig` 之前把要加的点、文字和图例都加好。
- 如果你在 `savefig` 之后又给 `ax` 加东西，那个文件不会自动更新，除非再保存一次。

## 读图与读代码

看一张别人给的图，先看：横纵轴标签和单位、数据范围、图例、峰值或异常点。看一段画图代码，先找同样五件事：

1. 数据从哪个文件、哪些列来？
2. `fig, ax` 创建了几张子图？
3. `plot` / `scatter` 用了哪些变量？
4. 标题、轴标签、图例是否设置？
5. 最后有没有 `savefig`，路径是什么？

> **AI 代码拆解**
> 如果 AI 给的图“看起来有，但读不懂”，优先检查：有没有漏掉 `abs`、有没有漏设单位、图例是否覆盖、`savefig` 是否在加标注之前就被调用。这些是画图代码里最常见的四类问题。

## 常见报错与现象

| 现象 | 常见原因 | 怎么修 |
| --- | --- | --- |
| 图是空白 / 没有图 | 只创建了 `fig`，没有 `plot`；或代码在保存前把图关了 | 确认 `ax.plot(...)` 和 `fig.savefig(...)` 都在 |
| 找不到文件 | 保存路径或文件名不一致 | 必须是 `outputs/vibration.png` |
| 中文显示为方框 | 浏览器内缺少中文字体 | 图中标签用英文，报告正文写中文 |
| 图例为空 | 画图时没有给 `label`，或最后没调用 `ax.legend()` | 给曲线/散点加 `label`，再调用 `legend()` |
| 峰值标错位置 | 用了 `np.argmax(accel_g)` 而不是绝对值 | 用 `np.argmax(np.abs(accel_g))` |

## 随堂任务：振动时域波形

右侧已给出读取框架。请完成：

1. 读取 `data/vibration.csv`，得到 `time_s`、`accel_g` 两个 NumPy 数组；
2. 找到绝对值最大的点，保存索引 `peak_idx`、时间 `peak_time_s` 和有符号的加速度 `peak_accel_g`；
3. 用 `fig, ax = plt.subplots(figsize=(8, 4))` 画一张图：波形用 `ax.plot`，峰值用 `ax.scatter`；
4. 标题写 `Bearing Housing Vibration`，横轴 `Time (s)`，纵轴 `Acceleration (g)`，加网格和图例；
5. 保存到 `outputs/vibration.png`，`dpi=130`。

**验收要求**：峰值索引、时间和加速度正确；图的标题、轴标签、曲线、峰值散点和图例都存在；PNG 已生成。右侧会逐项批改，失败项会指出检查位置。

> **提示**
> 先只写 `plot`，运行确认能看到波形；再加上 `scatter` 标峰值；最后补标签、图例和 `savefig`。每加一步就运行一次，出错时更容易知道是哪一步引入的。

## 选学：从时域图还能再看出什么？

时域波形能看出峰值和冲击时刻；如果还想看主要振动频率，可以对信号做频谱分析。那会用到更多信号处理知识，本版本不展开。先把**时域图的三要素**（物理量、单位、峰值标记）做扎实，已经足够支撑很多现场和实验报告。

> **下一站**
> 你已经会读表、算指标、画图了。综合项目会把它们串起来：读拉伸试验数据，算出 E、Rp0.2、Rm、A，画出两条曲线的对比，再导出 CSV 和 Excel。那才是“从原始数据到一份能交的报告”的完整闭环。

