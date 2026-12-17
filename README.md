# 机械生 Python 实验室

> 不学完整个 Python，只学机械现场够用的那部分。

面向机械专业本科生的纯前端 Python 自学网站：**5 节核心课 + 1 个拉伸试验综合项目**，外加 **11 节课程大纲**与 **6 道可自动判题的练习题库**。打开浏览器就能读课、写代码、运行、看图表、拿到逐项反馈；不写后端，不需要账号，不使用构建工具。

![首页预览](docs/screenshots/home-desktop.png)

## 一分钟看懂

- **浏览器内运行 Python**：Pyodide 0.28.0 运行在 Web Worker 中，不阻塞页面；当前环境支持 `numpy`、`pandas`、`matplotlib`、`openpyxl`。
- **机械场景贯穿始终**：圆钢质量与搬运判断、一批孔径的合格率、20 个孔径的 Cpk、来料检验 Excel、振动时域波形、拉伸试验全流程。
- **逐项批改 + 行号反馈**：不只返回“通过 / 不通过”，而是检查变量、表达式、输出、图表属性和输出文件；语法错误、运行时错误和逻辑检查失败都尽量定位到行。
- **课程路线图**：`课程大纲` 页给出 11 节、540 分钟的完整学习路线，并标出当前已上线的 5 节核心课 + 1 个综合项目；其余规划课程作为后续扩展，不阻塞现有学习闭环。
- **机械练习题库**：6 道全代码题覆盖读 CSV/Excel、统计、筛选超差、分组汇总、画图、批量文件处理；每题带提示、常见错误、逐项验收和折叠参考解。
- **本地学习记录**：进度、练习通过记录、代码、运行结果、笔记、代码片段、上次位置都存在 `localStorage`；再次打开可回到上次模块和滚动位置。
- **纯静态站点**：HTML + CSS + 原生 ES Modules，可直接部署 GitHub Pages；首次运行需要联网加载 Pyodide。
- **刻意收窄范围**：面向对象、装饰器、多线程、算法竞赛、后端和数据库不在主路径里。

## 课程地图

| # | 模块 | 机械问题 | 学员要交付什么 | 自动检查 |
| --- | --- | --- | --- | ---: |
| 01 | 公式变代码：变量、运算与判断 | 45 钢圆棒质量与搬运判断 | `volume_cm3`、`mass_kg`、`decision`、规定格式输出 | 4 |
| 02 | 一批孔径：列表、循环与函数 | 8 个轴承座孔径的合格率 | `is_ok` 函数、合格数量、百分数合格率、超差清单 | 8 |
| 03 | NumPy：轴承套圈内径的 Cpk（9 段式升级） | 20 个轴承套圈内径的例子 + 16 个齿轮轴轴颈的随堂练习 | 均值、样本标准差、超差数组、Cpk、逐项验收 | 5 |
| 04 | 来料检验：pandas 读表、筛选与分组 | 18 行 Excel 检验记录 | 偏差/合格标记、超差表、供应商汇总、CSV 文件 | 13 |
| 05 | 振动信号：matplotlib 画一张能读的图 | 轴承座振动加速度 | 峰值变量、波形/散点/标题/轴标签/图例、PNG | 10 |
| 06 | 拉伸试验：从 CSV 到工程报告（综合项目） | 4 个试样的拉伸曲线与试样信息 | `curves`、`summary`、双子图、CSV + Excel 导出 | 24 |

主课合计 **64 个自动验收项**；练习题库另有 **6 道题、39 个自动验收点**：

| 难度 | 练习 | 自动验收点数 |
| --- | --- | ---: |
| 入门 | `ex-csv-basic-stats` · 拉伸数据读表与基本统计 | 5 |
| 基础 | `ex-filter-incoming` · 来料尺寸检验筛选超差 | 4 |
| 基础 | `ex-group-specimen` · 按试样分组统计 | 5 |
| 基础 | `ex-plot-vibration` · 轴承座振动峰值与时域图 | 12 |
| 进阶 | `ex-merge-tensile-summary` · 拉伸试验合并汇总 | 5 |
| 进阶 | `ex-batch-export-specimen` · 按试样批量导出文件 | 8 |

### 课程大纲与练习题库

| 课程大纲：11 节、540 分钟 | 练习题库：6 道可自动判题代码题 |
| --- | --- |
| ![课程大纲](docs/screenshots/outline-desktop.png) | ![练习题库](docs/screenshots/practice-bank.png) |

## 快速开始

需要：较新的 Chrome / Edge / Firefox / Safari，以及首次加载时访问 `cdn.jsdelivr.net` 的网络。

**必须通过 HTTP 服务打开网站，不能直接双击 `index.html`**（ES Modules、Web Worker、`fetch` 在 `file://` 下会被浏览器拦截）。

```bash
cd mech-python-lab

# 方式一：Python 自带静态服务器
python -m http.server 8000

# 方式二：Node
npx serve .
```

打开终端提示的地址（例如 `http://localhost:8000`）。

第一次打开会下载 Pyodide 内核，随后按使用到课程的需要下载 `numpy` / `pandas` / `matplotlib`。正常网络通常需要几十秒；慢网可能等 1–2 分钟，超时上限是 5 分钟。下载完成后浏览器会缓存这些文件，后续打开会快很多。右上角状态胶囊会显示“加载中 / 就绪 / 加载失败 · 重试”，失败时点击即可重试。

## 部署到 GitHub Pages

仓库已包含 `.github/workflows/pages.yml` 和 `.nojekyll`，且所有站点路径都是相对路径，因此可以部署在 `https://<user>.github.io/<repo>/` 这样的子路径下。

1. 把本目录推到 GitHub 仓库的 `main` 分支。
2. 打开仓库 **Settings → Pages → Build and deployment**。
3. **Source** 选择 **GitHub Actions**。
4. 推送到 `main` 后，`Deploy static site to GitHub Pages` 工作流会部署整个静态站点。

如果不想用 Actions，也可以在 Pages 设置中选择 **Deploy from a branch**，选择 `main` / `/(root)`。站点没有构建步骤，整个目录就是站点。

### Pyodide 镜像

默认配置在 [`js/config.js`](js/config.js)：

```js
PYODIDE_INDEX_URL: "https://cdn.jsdelivr.net/pyodide/v0.28.0/full/"
```

如果所在网络访问默认 CDN 很慢，可把它替换为可访问的 Pyodide 0.28.0 完整发行目录（必须以 `/` 结尾）；如果希望完全自托管，可把对应版本的 Pyodide 文件放到本站目录并改成相对地址。修改后重新部署即可。

## 信息架构

```text
首页（学习路径）
├─ 进度概览 / 继续学习 / 上次位置
├─ 6 个模块卡片
├─ 快捷入口：11 节课程大纲 / 6 道自动判题练习
├─ 能力边界说明（主路径 vs 刻意不教）
└─ 使用方式

课程大纲页
├─ 11 节、540 分钟；必修 10 节 + 选修 1 节
├─ 每节：目标 / 核心知识点 / 机械例子 / 练习 / 验收
└─ 当前已上线模块的直达链接

练习题库页
├─ 6 张练习卡：入门 1、基础 3、进阶 2
├─ 判题规则：数值容差、行号反馈、文件与图表检查
└─ 每题：场景 → 任务 → 判题要求 → 提示 → 常见错误

模块页（课程 / 综合项目）
├─ Markdown 正文（左栏，桌面端）
│   ├─ 机械问题 → 最小语法 → 代码示例
│   ├─ 常见错误与 AI 代码拆解
│   ├─ 随堂任务说明
│   └─ 选学与下一站
└─ 随堂任务实验区（右栏，桌面端吸顶）
    ├─ 代码编辑器（行号、缩进、跳到指定行）
    ├─ 运行 / 重置 / 存为片段
    ├─ 输出与批改（stdout、图表、逐项验收）
    ├─ 本课笔记（自动保存）
    └─ 参考解（折叠，默认不展开）

练习页（题库中的一道题）
├─ 左侧：场景、任务、自动验收变量要求、判题点、提示、常见错误
└─ 右侧：同一套编辑器与批改引擎；通过后写入 practiceProgress，不占主课进度

全局抽屉
├─ 代码本（跨课程保存、插入、复制、删除）
├─ 我的笔记（按课程聚合）
└─ 图片大图 / 下载
```

数据流：

```text
main thread (js/app.js)
  ├─ 读取 content/course.json、lesson.md、exercise.json
  ├─ 读取 content/outline/outline.md
  ├─ 读取 content/practice/{bank.json,grading.json,rules.md}
  ├─ js/runner.js ──postMessage──▶ Web Worker (js/py-worker.js)
  │                                  └─ Pyodide + js/harness.py
  │◀──────── result: stdout / figures / checks / error ────────┘
  ├─ localStorage: 进度、练习通过记录、代码、最近结果、笔记、代码片段、上次位置
  └─ 渲染：首页 / 课程页 / 大纲页 / 题库页 / 对话框 / Toast
```

## 文件目录

```text
mech-python-lab/
├─ index.html                    站点外壳、图标 sprite、对话框
├─ README.md
├─ package.json                  Node 测试脚本；无运行时依赖
├─ .nojekyll
├─ .gitignore
├─ .github/workflows/pages.yml   GitHub Pages 部署
├─ assets/
│  └─ favicon.svg
├─ styles/
│  └─ main.css                   纸张 / 蓝图 / 工程笔记视觉系统，含响应式
├─ js/
│  ├─ app.js                     路由、视图、事件、状态协调
│  ├─ config.js                  Pyodide 地址、超时、localStorage key
│  ├─ state.js                   localStorage 数据模型与容错读取
│  ├─ editor.js                  无依赖行号编辑器
│  ├─ runner.js                  主线程运行控制器 / 超时 / 重启
│  ├─ py-worker.js               Web Worker：Pyodide、包加载、数据准备
│  ├─ harness.py                 批改引擎：执行、输出、图表、行号反馈
│  ├─ markdown.js                marked 渲染 + 代码块复制 + 表格包装
│  └─ utils.js                   图标、复制、哈希、格式化等小工具
├─ vendor/
│  ├─ marked.esm.js              v15.0.7，MIT，本地托管
│  └─ wheels/
│     ├─ et_xmlfile-2.0.0-py3-none-any.whl
│     └─ openpyxl-3.1.5-py2.py3-none-any.whl
├─ content/
│  ├─ course.json                课程清单与元数据（页面不写死课程）
│  ├─ outline/
│  │  └─ outline.md             11 节课程规划（540 分钟）
│  ├─ practice/
│  │  ├─ bank.json              6 道练习：场景、starter、测试点、提示、常见错误、参考解
│  │  ├─ grading.json           6 道练习的站内判分配置（变量/表达式/输出/文件检查）
│  │  └─ rules.md               判题规则与反馈口径
│  ├─ lessons/
│  │  ├─ 01-basics/{lesson.md,exercise.json}
│  │  ├─ 02-lists-functions/{lesson.md,exercise.json}
│  │  ├─ 03-numpy/{lesson.md,exercise.json}
│  │  ├─ 04-pandas/{lesson.md,exercise.json}
│  │  └─ 05-matplotlib/{lesson.md,exercise.json}
│  └─ project/
│     └─ {lesson.md,exercise.json}
├─ data/
│  ├─ incoming_inspection.xlsx   第 4 课：来料检验记录
│  ├─ vibration.csv              第 5 课：振动加速度
│  ├─ tensile_curves.csv         项目：原始载荷-位移长表
│  └─ specimen_meta.xlsx         项目：试样材料与尺寸
├─ tools/
│  └─ generate_data.py           可复现地重新生成全部数据集
├─ docs/
│  ├─ acceptance.md              详细验收标准与测试记录
│  └─ screenshots/               README 预览图
└─ tests/
   ├─ test_harness.py            原生 Python 批改引擎测试
   ├─ check_syntax.mjs           JS 语法 / JSON / 清单路径检查
   └─ browser_smoke.mjs          真实浏览器端到端验收
```

## 技术选型

| 层 | 选择 | 理由 |
| --- | --- | --- |
| 页面 | 原生 HTML + CSS + ES Modules | 首版不需要框架和构建链；GitHub Pages 直接托管；改一个文件即可上线 |
| Python | Pyodide 0.28.0（Python 3.13.2） | 浏览器内运行真实 CPython 环境和 wheel；numpy / pandas / matplotlib 均在官方发行包内 |
| 隔离 | Module Web Worker | 运行代码不阻塞页面；超时后 `terminate()` 是真正的硬停止，而不只是“提示超时” |
| Excel | openpyxl 3.1.5 + et_xmlfile 2.0.0 | Pyodide 官方包列表里没有 openpyxl；把两个纯 Python wheel 放本站，由 `micropip` 本地安装，避免运行时再去 PyPI |
| 画图 | Pyodide 内置 matplotlib（Agg 后端） | 执行后自动把打开的图像保存成 base64 PNG 回传主线程展示；用户不需要写 `plt.show()` |
| Markdown | 本地 vendored `marked` 15.0.7 | 内容与页面分离；避免运行时再依赖一个 CDN |
| 存储 | 单个 `localStorage` key | 无账号、无后端；键为 `mech-python-lab.v1`，结构见下 |
| 测试 | `unittest` + Node 22 原生 WebSocket 驱动 CDP | Python 侧验证批改逻辑；浏览器侧用真实 Chrome 验证 Pyodide、Worker、页面交互和移动端 |

## 关键实现思路

### 1. 浏览器内 Python 运行

`js/app.js` 创建 `PythonRunner`；`runner.js` 启动 `js/py-worker.js` 并通过 `postMessage` 发送代码、检查项与所需包名：

- 初始加载：`pyodide.mjs` → `loadPyodide({ indexURL })` → 装载 `harness.py` → 把 `data/` 下的数据文件写入 Pyodide 虚拟文件系统 `/work/data/`。
- 按需加载：根据 `exercise.json` 的 `packages` 以及代码里的 import / `read_excel` 等关键字调用 `loadPackage()`。包加载时间和代码执行时间分开计时；包加载默认上限 300 秒，执行上限 12 秒（可在 `config.js` 调整）。
- 资源限制：执行超时由主线程直接终止 Worker，并自动启动一个干净的新 Worker；每次运行前清空 `/work/outputs`，不继承上一次的变量命名空间；stdout / stderr 分别有大小上限；最多回传前 4 张图。
- 错误显示：`harness.py` 把用户代码编译为 `<submission>`，剥离内部栈帧，只保留用户代码的 traceback，并附上常见错误的中文提示。

### 2. 行号级反馈

`harness.py` 做了两件事：

1. 用 `ast` 按行索引赋值语句、`def`、导入语句以及方法调用；
2. 用 `sys.settrace` 记录实际执行过的用户代码行（不追踪库内部代码）。

检查失败时，按 `targets` 找到最近一次执行过的对应赋值/调用行。例如 `volume_cm3` 检查失败会定位到 `volume_cm3 = ...` 这一行；`ax.set_xlabel` 检查失败会优先定位到这一次调用，找不到时回退到 `ax` 的创建行。批改结果再交给 UI 渲染成可点击的“第 N 行”按钮，点击后在编辑器里选中该行。

支持的检查类型：

| `type` | 用途 | 示例字段 |
| --- | --- | --- |
| `var` | 检查一个变量 | `name`, `op`, `expected`, `tol` |
| `expr` | 在用户命名空间里求值后检查 | `expr`, `op`, `expected`, `tol` |
| `stdout` | 检查标准输出 | `op`, `expected`（通常 `contains`） |
| `file` | 检查输出文件存在且大小足够 | `path`, `min_bytes` |

比较方式：`close`（标量或数组，按绝对误差）、`equal`、`contains`、`regex`、`truthy`、`length`。文件回读校验用 `expr` 完成，例如 `pd.read_csv("outputs/summary.csv")["Rm_MPa"].tolist()`。图中的子图数、轴标签、曲线数、柱数也直接用 `expr` 在用户命名空间中检查真实的 matplotlib 对象。

![逐项反馈与行号定位](docs/screenshots/lesson1-feedback.png)

### 3. 本地状态与断点续学

`localStorage` key：`mech-python-lab.v1`

```json
{
  "version": 1,
  "progress": { "01-basics": { "completed": true, "completedAt": "..." } },
  "practiceProgress": {
    "ex-csv-basic-stats": { "completed": true, "completedAt": "..." }
  },
  "submissions": {
    "01-basics": {
      "code": "...",
      "codeHash": "...",
      "lastRunAt": "...",
      "passedCount": 4,
      "total": 4,
      "checks": [],
      "lastResult": { "status": "success", "stdout": "...", "checks": [], "codeHash": "..." }
    }
  },
  "notes": { "01-basics": { "text": "...", "updatedAt": "..." } },
  "snippets": [{ "id": "...", "title": "...", "code": "...", "moduleId": "01-basics", "createdAt": "..." }],
  "lastLocation": { "moduleId": "01-basics", "scrollY": 460, "updatedAt": "..." }
}
```

要点：

- **完成条件**：某模块的全部检查项在同一次运行中通过，才写入 `progress`；一旦完成不会因为后来改坏代码而撤销。
- **练习记录**：练习题的全部验收点通过后写入单独的 `practiceProgress`，不改变主课进度数字；题目的代码、运行结果和笔记仍按题目 id 存在 `submissions` / `notes`。
- **代码自动保存**：输入时延迟保存，切换模块 / 页面隐藏 / `pagehide` 时强制落盘；运行前也会保存当前代码。
- **结果缓存**：保存 stdout、stderr、错误对象和检查项，但不保存图表 base64（避免撑爆 localStorage）。重新打开会显示上次结果，图表需重新运行生成，并有提示。
- **过期提醒**：`lastResult.codeHash` 与实际代码哈希不一致时，结果区显示“代码在运行后有修改”的提醒。
- **断点续学**：当前模块 / 练习题与页面滚动位置随滚动去抖保存。打开站点时没有 hash 时，自动进入上次模块或练习并恢复滚动位置；模块/首页都显式写 hash，因此“学习总览”刷新不会强行跳回课程。
- **容错**：读取到损坏或不兼容的 localStorage 数据时回退到空状态，并给出一次提示；写入失败（配额、隐私模式）也会提示。

### 4. 内容与页面分离

- `content/course.json` 只放导航元数据：id、label、title、shortTitle、summary、outcome、duration、topics、Markdown 路径、exercise 路径、`dataFiles`。
- `lesson.md` 只放正文；`exercise.json` 只放 starter code、参考解、所需包和检查配置。加课通常不需要改 JS。
- 课程大纲是 `content/outline/outline.md` 一份静态 Markdown；`course.json` 用 `outline` 字段指向它。
- 练习题库分成三层：`content/practice/bank.json` 存题目（场景、任务、starter、test_cases、提示、常见错误、参考解），`grading.json` 把每道题映射成站内判分配置，`rules.md` 是题库页展示的通用判题规则。练习页正文由 `app.js` 读取 bank 字段动态生成，不另存一份重复的 Markdown。
- 练习题的「自动验收变量」写在 `grading.json` 的 `note` 中，例如 `rows`、`stats`、`summary`、`ax`；这些变量只服务于自动判题，不会提前泄露期望值。`solution` 在实验区底部折叠，`bank.json` 的 `test_cases` 用于记录验收点与错误反馈，不直接展示期望输出。
- 页面每次导航按需 `fetch`，同一会话内缓存，刷新后重新读取。不需要重新构建。
- Markdown 里的代码块会得到复制按钮；GFM 表格自动加横向滚动容器。

### 5. 样式与交互

- 设计语言：暖色纸张 + 深墨蓝侧栏 + 安全橙强调 + 蓝图线稿；课程正文与深色编辑器形成对照。
- 桌面端课程页双栏，实验区吸顶，左栏阅读时右栏常驻；≤1000px 自动改为单栏。
- ≤1180px 侧栏变成抽屉；≤760px 顶栏按钮只留图标；≤560px 编辑器、按钮和卡片进一步适配。
- 键盘：编辑器中 `Tab` 缩进、`Shift+Tab` 反缩进、`Enter` 自动缩进、`Ctrl/⌘ + Enter` 运行、`Esc` 后按 `Tab` 可把焦点移出编辑器。所有图标按钮有 `aria-label`，主要区域有 ARIA 角色与焦点样式。

## 模块验收标准

以下为每个模块的验收摘要；完整检查清单和测试记录见 [`docs/acceptance.md`](docs/acceptance.md)。

| 模块 | 通过条件摘要 | 检查数 |
| --- | --- | ---: |
| 01 公式变代码 | `volume_cm3` ≈ 314.159、`mass_kg` ≈ 2.466、`decision` 为“需要两人搬运”、输出包含规定的体积/质量/判断 | 4 |
| 02 列表与函数 | `is_ok` 在 40.012 / 40.025 返回 True，在 40.026 / 39.999 返回 False；`ok_count` = 4；`ok_rate` = 50.0；`out_of_spec` 顺序与值正确；汇总输出正确 | 8 |
| 03 NumPy 与 Cpk | 16 个齿轮轴轴颈：`mean_mm` ≈ 25.0143；`std_mm`（`ddof=1`）≈ 0.0092；`out_of_spec` = [24.996, 25.031]；`cpk` ≈ 0.521；输出含 Cpk 三位小数 | 5 |
| 04 pandas 读表 | 读取 18 行并新增两列；通过 12 件；超差 6 件的编号、列顺序、偏差全对；3 家供应商各 6 件，合格率约 0.833 / 0.667 / 0.5；`outputs/failed_parts.csv` 存在且读回 6 条；打印供应商汇总与超差件数 | 13 |
| 05 matplotlib | 峰值索引 691、时间 1.15167 s、加速度 -2.249917 g；波形 1201 点；存在峰值散点；标题、轴标签、图例正确；`outputs/vibration.png` 存在 | 10 |
| 06 综合项目 | `curves` 328 行且含三个计算列、无缺失；`summary` 列顺序/排序正确；E / Rp0.2 / Rm / A 四组指标正确；两个子图结构、标题、轴标签、曲线和柱数正确；PNG、CSV、Excel 存在且读回数值正确；打印 `summary` | 24 |

系统级验收（全部通过才能算“可交付”）：

- 首页可进入 6 个模块；浏览器内 Pyodide 能加载并就绪。
- 首页侧栏与快捷入口可进入「课程大纲」和「练习题库」；大纲页含 11 节规划，题库页含 6 张练习卡与判题规则。
- 错误代码能给出具体错误和行号；“定位”按钮能选中编辑器对应行。
- 6 个参考解全部通过各自的检查项，进度写入 localStorage。
- 6 道练习题的参考解全部通过各自的验收点，通过记录写入 `practiceProgress`，且不改变主课进度 6/6。
- 死循环被 12 秒强制停止；运行器能在后台重启并继续运行参考解。
- 结束页面再打开，能回到上次模块和滚动位置；代码、进度、笔记和代码片段仍在。
- 390px 宽度下首页与课程页无横向滚动，移动端菜单可打开和关闭。
- `python tests/test_harness.py`、`node tests/check_syntax.mjs`、`node tests/browser_smoke.mjs` 均通过。

## 扩展课程

### 加一节课

1. 在 `content/lessons/<id>/` 放 `lesson.md` 和 `exercise.json`。
2. 在 `content/course.json` 的 `modules` 里追加一项（`file` 与 `exercise` 是相对 `content/` 的路径），并按需要把数据文件加入 `dataFiles`。
3. 如果用到新的 Pyodide 包，需在 `js/py-worker.js` 的包白名单与 `loadPackage()` 逻辑里扩展；目前直接支持的是 `numpy`、`pandas`、`matplotlib`、`openpyxl`。
4. 把参考解写入 `exercise.json`，运行原生测试与浏览器验收，确认新模块也全部通过。

### exercise.json 的最小结构

```json
{
  "id": "ex-example",
  "title": "随堂任务：示例",
  "summary": "实验区顶部的一句话任务说明。",
  "packages": ["numpy"],
  "starterCode": "x = 0\n",
  "solution": "x = 1\nprint('ok')\n",
  "checks": [
    {
      "id": "x",
      "label": "x 等于 1",
      "type": "var",
      "name": "x",
      "op": "equal",
      "expected": 1,
      "targets": ["x"],
      "hint": "把 x 改成 1。"
    },
    {
      "id": "out",
      "label": "输出包含 ok",
      "type": "stdout",
      "op": "contains",
      "expected": "ok",
      "hint": "打印出 ok。"
    }
  ]
}
```

`targets` 可写变量名、函数名、完整的调用形式（如 `axes[0].set_xlabel`、`summary.to_csv`），引擎会优先使用实际执行过的最晚一行。

### 加一道练习题

1. 在 `content/practice/bank.json` 追加一道题，保持 `id`、`title`、`difficulty`、`scene`、`task`、`starter_code`、`test_cases`、`hints`、`common_errors`、`solution` 这些字段。
2. 在 `content/practice/grading.json` 用同一个 `id` 添加 `packages`、`minutes`、`summary`、`note`、`checks`；需要时可用 `solution` 覆盖题目里的参考解（例如让参考解保留自动验收变量）。
3. 练习页会自动出现在「练习题库」中，无需改 JS 或重建。运行 `node tests/check_syntax.mjs`、`python tests/test_harness.py`，并重新跑浏览器端到端测试。
4. 检查标签尽量只写“正确 / 在容差内”，把具体期望值留给失败时的反馈；`note` 只写需要保留的变量名，不要写答案数值。

### 重新生成数据

`data/` 已提交。如果修改了生成逻辑：

```bash
python tools/generate_data.py
```

需要 `numpy` 与 `openpyxl`。生成后请重新运行测试，必要时同步更新各 `exercise.json` 里的期望值。所有数据均为合成教学数据，不代表任何真实材料或产品性能，不能用于工程设计、验收或安全评估。

## 测试

```bash
# 1) JS 语法、JSON 合法性、清单路径检查（无第三方依赖）
node tests/check_syntax.mjs

# 2) Python 批改引擎测试（unittest）
python tests/test_harness.py

# 3) 真实浏览器端到端验收（需要本机 Chrome/Chromium/Edge + 网络）
node tests/browser_smoke.mjs
```

说明：

- 原生测试会在参考解、语法错误、运行时错误、行号映射、输出截断、文件检查、输出清理等场景上运行批改器，并额外跑练习题库中不依赖 matplotlib 的 5 道参考解。若本地 Python 没装 matplotlib，会跳过 05、综合项目和题库第 4 题等依赖 matplotlib 的项；此时以浏览器验收为准。
- 浏览器测试需要 Node 22+、本机 Chrome/Chromium/Edge 和 Chrome DevTools 可用。可用 `CHROME_PATH` 指定浏览器路径。某些受限终端里 Chrome 无法启动，请在本机普通终端运行。
- 浏览器测试会启动一个临时静态服务器和无头 Chrome，完成：全部 6 个模块参考解、课程大纲页与练习题库页、全部 6 道练习题参考解、初学模板的错误反馈与行号跳转、图表生成、代码本与笔记、12 秒超时与恢复、无 hash 重载断点续学、390px 移动端布局，并生成 `tests/screenshots/` 截图。首次运行受 CDN 速度影响，可能需要几分钟。

本次交付的实测结果：原生批改引擎测试 **13 项通过**；真实 Chrome（headless）端到端 **6/6 模块、64/64 主课检查项通过；6/6 练习、39/39 题库验收点通过**，共 **103/103** 个自动验收点；另外通过超时恢复、断点续学和移动端检查。

## 已知边界与安全说明

- **不是安全沙箱**：Web Worker 让页面不卡、让超时能硬停止，但 Pyodide 里的代码仍运行在你的浏览器里，并不是为执行不可信第三方代码设计的多租户隔离环境。只运行自己的练习代码或信任的代码。
- **首次加载依赖网络**：Pyodide 内核和 `numpy` / `pandas` / `matplotlib` 默认从 jsDelivr 下载。完全离线使用需要自行托管 Pyodide 发行文件并修改 `config.js`；首版没有 Service Worker 离线缓存。
- **慢网体验**：首次加载受 CDN 吞吐影响；状态栏会显示加载中 / 失败。超时阈值可调大，但不会加快下载。Openpyxl 两个 wheel 已本地托管，不依赖运行时访问 PyPI。
- **资源限制**：执行时间、输出字符数、图数量和包加载时间有明确上限；没有单独的 WASM 内存上限，极端内存消耗依赖浏览器回收；超时通过终止整个 Worker 实现。
- **数据仍是本地的**：进度、笔记、代码片段在浏览器 `localStorage` 中，不跨设备同步；清理站点数据会删除它们；多标签页同时编辑时以最后一次写入为准。
- **图片缓存策略**：为节省 localStorage，图表不随历史结果持久化，只保留最近一次的检查项和 stdout；重新运行即可恢复图表。
- **图表中文**：Pyodide 环境默认无完整中文字体，图中文字用英文；报告正文可用中文。
- **支持的库是有限的**：当前只加载白名单中的包。扩展其他纯 Python 包需要自行提供 wheel 和 `micropip` 安装逻辑；含二进制扩展的包需使用 Pyodide 对应发行版。
- **教学数据**：所有数据是合成示例，特别是拉伸曲线不代表真实 45 钢或 6061-T6 的性能；真实工程任务必须换成实测数据并重新检查单位、列名、采样和拟合区间。
- **不覆盖的内容**：账号系统、后端执行、多人协作、随机出题 / 自动生成新题、面向对象 / 装饰器 / 多线程 / 算法竞赛；题库目前是 6 道固定题，这些其余内容不在首版目标内。
