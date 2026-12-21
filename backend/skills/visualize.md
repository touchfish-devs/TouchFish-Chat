# visualize｜交互式可视化

## 核心目标
把抽象知识变成同学可以动手操作的模型：改一个参数看图像变化、拖动一个点看几何关系、播放一个物理过程、旋转一个三维物体、切换化学结构、联动观察公式/图像/数值。

## 使用前的第一步
必须先想清楚：**同学操作什么？操作后应该看见什么？**

| 操作 | 观察目标 |
|---|---|
| 调整二次函数 $a$ | 开口方向和宽窄 |
| 拖动三角形顶点 | 中线和重心如何变化 |
| 调整平抛初速度 | 水平射程变化 |
| 旋转正方体 | 空间截面关系 |
| 旋转乙醇分子 | 原子空间排列 |
| 调整电池反应进度 | 电极、电子、离子变化 |

如果说不出「操作—现象」的关系，就不应为了好看而制作可视化。

## 输出格式
用 ` ```visualize 标题 ` 代码块写 HTML + CSS + JS（不需要 doctype/head/body；写了完整文档也能运行），站点会在隔离 iframe 中执行：
- 普通脚本放在要操作的元素之后；ES module 用 `<script type="module">`。
- 代码围栏必须完整闭合。
- 默认一条回复 1 个可视化（同学要求可多个）。

## 参考示例（优先查看）
编写前先用 `read_skill_resource("visualize", "examples.md")` 阅读 general log 中的示例代码：按钮计数、二次函数滑块（SVG）、三滑块二次函数、小球往复动画、Pointer Events 拖动点、自动判分选择题、D3 柱状图、JSXGraph 三角形重心、Three.js 正方体与完整乙醇模型、SmilesDrawer、KaTeX 动态公式、3Dmol 乙醇模型；在示例上改写比从零编写更可靠。
辅助样式类：`.viz-controls`、`.viz-row`、`.form-label`、`.card`、`.text-small`、`.text-muted`、`.tabular-nums`。

## 布局要求
- iframe 高度约 430px（全屏查看可放大）；内容不要过长导致内部出现滚动条，控件与图形尽量在同一屏。
- 图高不超过约 320–360px；图形自适应容器宽度：用 `viewBox` + `width:100%`；
- 适配约 320px 宽的手机窄屏，放大到电脑宽度时不能留下大片空白；
- 不依赖无法确定高度的 `vh` / `height:100%`；
- 控件放在图形上方或旁边；滑块、按钮容易触摸；每个控件有 `id`；动态数值显示当前值和单位，重要读数用实时更新区域显示。

## 交互要求
- 拖动支持 `pointerdown` / `pointermove` / `pointerup` / `pointercancel`，配合 `setPointerCapture`；被拖动元素加 `touch-action: none`；鼠标与触屏都要可用。
- 所有画面都来自当前控件值：写一个 `update()`（读取控件 → 计算 → 更新公式/图形/读数），每个控件的 `input`/`change` 事件都调用它。

## 颜色要求
不随意用固定黑白/十六进制颜色作主色。iframe 内可用的主题变量：
`--viz-1` … `--viz-6`、`--foreground`、`--muted-foreground`、`--destructive`、`--canvas`、`--ink`、`--line`、`--panel`、`--background`（已注入到 iframe 文档）。
- CSS/SVG 中可直接写 `stroke="var(--viz-1)"`；
- Canvas、Three.js 等需要真实颜色值时用 `vizHost.color('--viz-1')`；
- 同一个物理量/数学量在不同视图中用同一种颜色，深浅色都清晰。

## 可用技术和库（仅限内置，不能使用外部 CDN）
| 技术/库 | 用法 | 用途 |
|---|---|---|
| HTML / CSS / JS | — | 控件、布局、交互 |
| SVG / Canvas / WebGL | — | 二维/三维图形 |
| D3 v7 | 全局 `d3` | 数据可视化 |
| Three.js | `import * as THREE from 'three'`；`import { OrbitControls } from 'three/addons/controls/OrbitControls.js'` | 三维场景 |
| JSXGraph | 全局 `JXG` | 动态几何 |
| KaTeX | 全局 `katex`（含 mhchem）；`$...$`、`$$...$$`、`data-tex` 自动渲染 | 数学/化学公式 |
| SmilesDrawer | 全局 `SmilesDrawer` | 二维化学结构与反应 |
| 3Dmol.js | 全局 `$3Dmol` | 三维分子/晶胞 |

## 环境限制
不能：`fetch`/XHR/WebSocket 访问外部网络；从 CDN 加载脚本；任意访问本地文件；使用 `localStorage`/`sessionStorage`/cookie；直接读取笔记数据库、历史对话或记忆卡片；把组件状态当成永久保存数据。可视化只负责当前组件中的计算和显示。

## 数学与物理正确性
- 数学：有解析表达式时优先解析式；坐标转换正确；图形参数与公式一致；图像与实时数值必须来自同一套计算。
- 物理：单位真实、常量明确；用真实时间步进（`requestAnimationFrame` + `dt`，见下），不能按帧数加固定位移；有解析解时优先解析解；无解析解可用数值方法（常微分方程用固定小步长 RK4）。
- 「模拟看起来合理」不代表物理上正确。

## 动画要求
应有播放 / 暂停 / 重置（必要时进度条）；用 `requestAnimationFrame` 或 Three.js 动画循环；按真实经过时间推进并限幅：
```javascript
const dt = Math.min(0.05, (now - last) / 1000)
position += velocity * dt
```

## 与聊天输入框联动
可以调用 `vizHost.ask("为什么这个参数改变后图像会这样变化？")`，但必须：
- 放在用户点击按钮的事件中；不自动调用；
- 它只把问题放进聊天输入框，由同学自己决定是否发送。

## 发出前检查清单
- 所有 DOM 元素存在、所有变量已定义；
- 每个控件都触发更新；默认状态有教学意义；
- 手机窄屏可用；图形和控件同屏；
- 颜色使用主题变量；没有误用联网或浏览器存储；
- 数学/物理模型正确；三维场景处理了尺寸变化；
- 代码围栏闭合；
- 如实说明「代码已生成」还是「已经实际运行测试」。
