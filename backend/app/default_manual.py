"""Default manual content (admin-editable via /api/admin/site).

Block schema:
  {"type": "para", "text": "..."}                          Markdown paragraph
  {"type": "card", "title": "...", "text": "..."}           single card
  {"type": "cards", "items": [{"title": "...", "text": "..."}]}  grid of cards
A manual is {"tabs": [{"title": "...", "blocks": [block, ...]}]}.
"""

DEFAULT_MANUAL = {
    "tabs": [
        {
            "title": "介绍",
            "blocks": [
                {"type": "para", "text": "## 欢迎使用TouchFish AI Chat"},
                {
                    "type": "para",
                    "text": "TouchFish Chat 是一个 AI 助手：讲题、答疑、整理笔记，还能做数学验证、绘图、交互演示与文档导出。",
                },
                {
                    "type": "cards",
                    "items": [
                        {"title": "讲题答疑", "text": "各科题目（文化课，OI）、概念和学习方法都可以问，也可上传照片和 PDF。讲题先讲通法，还能先想再看。"},
                        {"title": "动手验证", "text": "精确数学验证、专业数学绘图、交互式可视化演示与化学结构式。"},
                        {"title": "笔记与记忆", "text": "划线与笔记整理成记忆卡，按遗忘规律安排每日复习。"},
                        {"title": "讲义与导出", "text": "文档校验后导出为 PDF 或 ZIP，可设为紧凑排版。"},
                    ],
                },
                {"type": "card", "title": "怎么开始", "text": "在空对话页选择任务或直接在输入框输入问题。"},
                {"type": "card", "title": "数据保存在哪", "text": "所有数据保存在服务器，支持多设备同步。"},
            ],
        },
        {
            "title": "模型",
            "blocks": [
                {"type": "para", "text": "## 模型"},
                {
                    "type": "para",
                    "text": "TouchFish Chat 支持对接（OpenAI 兼容 / Anthropic）各种模型。你可在输入框左下角选择模型与推理强度。",
                },
                {"type": "card", "title": "默认模型", "text": "可使用各种模式的默认模型，大部分模式可调整。"},
                {
                    "type": "card",
                    "title": "费用与缓存",
                    "text": "按实际用量扣费，可查看 token 消耗。",
                },
            ],
        },
        {
            "title": "理科",
            "blocks": [
                {"type": "para", "text": "## 理科工具"},
                {"type": "card", "title": "精确数学验证", "text": "用精确分数或 64 位高精度逐点验证等式、不等式与恒等式，也能找反例。"},
                {"type": "card", "title": "专业数学绘图", "text": "按数学表达式和坐标绘制可打印的 SVG 插图：函数曲线、直线、交点、向量、阴影区域、数列蛛网图、气泡批注等。"},
                {"type": "card", "title": "交互式可视化", "text": "回复出现可以直接拖动的小程序（滑块、动画、3D 模型、自动判分等）。全屏查看可以放大。"},
                {"type": "card", "title": "化学结构", "text": "二维结构式与有机反应路线可画成结构图。"},
                {"type": "card", "title": "折叠与独立页面", "text": "支持折叠块、独立页面、点击生成内容。"},
                {"type": "card", "title": "文档校验与导出", "text": "检查公式、图片与结构式，再导出为 PDF（可设紧凑排版）或 ZIP。"},
            ],
        },
        {
            "title": "通用",
            "blocks": [
                {"type": "para", "text": "## 通用功能"},
                {
                    "type": "cards",
                    "items": [
                        {"title": "引用和评论", "text": "在回答里选中文字可进行划线、引用和评论，引用会出现在输入框上方，随消息一起发送。"},
                        {"title": "修改与分支", "text": "参考 DeepSeek Web 设计，支持对消息进行修改与创建分支，方便管理不同版本的内容。"},
                        {"title": "文件", "text": "输入框左下的回形针可以上传图片、PDF、TXT、MD，顶栏文件可以查看、下载、导出和删除。"},
                        {"title": "整理对话", "text": "折叠（details）与独立页面（page）把长内容分层展示，先思考再看答案。"},
                        {"title": "笔记本", "text": "划下的线会保存在笔记本，可以写笔记（支持 Markdown 和公式）、加批注和标签、回到原文。"},
                        {"title": "记忆空间", "text": "加入记忆成为卡片，安排每日复习；也可以让TF AI把要点做成挖空卡和提问卡。"},
                        {"title": "@ 其他对话", "text": "在输入框打「@」并选一个以前的对话，可以让 AI 查看，AI 也可直接搜索。"},
                        {"title": "搜索与分组", "text": "搜索标题和正文，支持重命名、分组、删除。"},
                        {"title": "补充消息", "text": "回答过程中也可以打字发消息，排队自动接着处理。"},
                        {"title": "分享与添加到桌面", "text": "分享对话时可设置有效期（1 天、7 天、30 天或永久），到期后链接自动失效；账号菜单里可「添加到桌面」，像应用一样从主屏幕打开。"},
                        {"title": "外观与布局", "text": "切换深浅色，切换全屏，收起侧栏；侧栏对话的「⋯」或输入框「更多」里可选「长截图」，整段对话排成一整页，便于浏览器整页截图或手机长截屏。"},
                        {"title": "余额与用量", "text": "侧栏和会话支持查看使用明细，全程透明。"},
                        {"title": "命令行", "text": "受限虚拟 Bash 可以运行文件操作与内置脚本，不能运行任意程序或访问系统。"},
                    ],
                },
            ],
        },
    ]
}
