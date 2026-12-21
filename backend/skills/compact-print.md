# compact-print｜紧凑排版打印

## 目标
只调整版面（字号、行距、页边距、图高），让讲义更省纸；**绝不删除任何知识点、例题、推导内容**。

## 推荐参数（阅读 → 紧凑）
- 正文 12.5pt → 10.5pt
- 行高 1.9 → 1.45
- 上边距约 20–22mm → 12mm，侧边距 → 13mm，下边距 → 15mm
- 段间距减半（spacing 0.5）
- 图高按需调小（figureHeight 90 左右）

## 用法
`export_document` 参数示例：
```json
{"format":"pdf","path":"/docs/demo/讲义.md","layout":{"preset":"紧凑","fontSize":10.5,"lineHeight":1.45,"marginTop":12,"marginSide":13,"marginBottom":15,"spacing":0.5}}
```

## 注意
- 先 `check_document` 再导出；检查返回里的 wideFormulas（过宽公式）与 missingAssets。
- 如果某条公式缩小比例低于 0.8，考虑把它拆成两行再导出。
- PDF 不保留交互式滑块/动画。
