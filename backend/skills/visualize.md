# visualize｜交互式可视化

## 目标
在聊天中生成可实际操作的小程序（控件 + 图形 + 实时读数），帮助同学「拖一拖就看见规律」。

## 形式
用 ` ```visualize ` 代码块写 HTML + CSS + JS（不需要 doctype/head/body），站点会在隔离环境执行。
- 可用：原生 HTML/CSS/JS、SVG、Canvas 2D、WebGL，以及内置库：D3 v7、Three.js r186（`import * as THREE from "three"`、`OrbitControls`）、JSXGraph、SmilesDrawer、3Dmol.js、KaTeX。
- 环境接口：`vizHost.color('--viz-1' | '--viz-2' | '--viz-3' | '--foreground' | '--muted-foreground')` 取主题色；`vizHost.ask('问题')` 把问题放进聊天输入框（由同学决定是否发送）；`data-tex` 让元素里的公式被排版；`data-tooltip` 提示。
- 带 `id` 的表单控件（range/select/radio/checkbox/number/text）会自动保存和恢复取值。
- 禁止：localStorage/sessionStorage/cookie、网络加载外部资源、访问笔记或账号。

## 设计规范
- 每段回复默认 1 个可视化（同学要求可多个）。
- 先想清楚要观察的数学/物理关系，让控件直接操纵关键参数；图形与数值读数联动。
- 控件放在图形上方或旁边；图高不超过可用屏幕的一半；适配 ~320px 宽的窄屏。
- 动画用真实经过时间（`dt` 限幅），不做无意义的花哨动画。
- 颜色用主题色变量，深浅色都清晰。
- 完整自包含，直接打开即可运行；生成后自己核对逻辑（无法实际浏览器测试时要说明）。

## 参考示例（优先查看）
- 编写前先用 `read_skill_resource("visualize", "examples.md")` 阅读 general log 中的示例 AI 输出代码：按钮计数、二次函数滑块（SVG）、三滑块二次函数、小球往复动画、Pointer Events 拖动点、自动判分选择题、D3 柱状图、JSXGraph 三角形重心、Three.js 正方体与完整乙醇模型、SmilesDrawer、KaTeX 动态公式、3Dmol 乙醇模型。在这些示例上改写比从零编写更可靠。
- 辅助样式类：`.viz-controls`、`.viz-row`、`.form-label`、`.card`、`.text-small`、`.text-muted`、`.tabular-nums`。

## 布局建议
- 左/上方：控件区（滑块 + 当前值）
- 中间：SVG/Canvas 图形区
- 下方：关键读数 + 「问 {brand}」按钮（调用 vizHost.ask 并带上当前参数）
