# TF AI

*一个强大的网页 AI 助手，辅助学习与知识管理，提升学习效率与知识积累*

## 快速开始

后端：

```bash
cd backend
.venv/Scripts/python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

打开 <http://127.0.0.1:8000> 即可（后端直接托管已构建的 `frontend/dist`）。

## 笔记本与记忆空间

- 划线：保存文本 + 前后文快照
- 批注（≤500 字）
- 标签（≤20 字、每项 ≤10 个、≤100 个）
- 加入记忆 / 移出记忆
- 笔记：Markdown 正文（≤5000 字）、标签、出处、`整理` 标记、版本冲突提示。
- 记忆卡片：挖空卡（`{{...}}`，1–16 处）与提问卡。
- 每日复习：按遗忘曲线的分级调度。
- AI 通过 `marks` 工具读写以上全部数据。

## 模型与计费

- 管理员配置：
  - **接口（API）**：OpenAI 兼容（`/chat/completions`）、Anthropic（`/v1/messages`，含扩展思考与 prompt caching 回传）。
  - **模型**：显示名、模型 ID、上游模型名、启用开关、推理、默认/固定推理强度、单价。
  - **全局**：售价倍率、默认模型与默认推理、开放注册、强制邀请码、**初始余额（元）**、**联网搜索与会话标题（DeepSeek）**。
- DeepSeek 联网支持：
  - 模型接口为 DeepSeek 官方接口时，对话请求里直接声明服务端工具 `deepseek_web_search` / `deepseek_read_url`（联网搜索、深度思考搜索、阅读链接，由模型自行决定），并在会话第一次请求附带 `title: {enabled: true}` 由服务端生成会话标题。
  - 其他模型接口下，`web_search` 优先调用 DeepSeek Search API，`open_url` 优先调用 DeepSeek Fetch API。
  - 工具名全部为 `[A-Za-z0-9_]`
  - 关闭思考：不思考时，DeepSeek 接口发送 `thinking: {type: "disabled"}`，Anthropic 不启用 extended thinking，其他 OpenAI 兼容接口不发送 `reasoning_effort`
- 流式解析：OpenAI 兼容与 Anthropic。
- 计费：统一按余额扣费。
- 可在余额与明细按天 / 按会话查看扣除与成本，点进会话查看**每条回答**的 token 明细（含缓存命中与未命中）。
- 管理员可在用户表调整余额（充值/调整）、重置密码、**设为管理员 / 取消管理员**、停用/恢复、添加账号（添加时可设初始余额）。

## 工具系统

所有工具在服务端真实执行，通过 Function Calling 强力驱动：

- 文件：`read`、`write`、`edit`、`list`、`find`、`grep`、`delete`、`view_image`
- 数学：`verify_math`、`render_figure`
- 文档：`check_document`、`export_document`、`count_words`
- `bash`：受限虚拟 Bash（ls/cat/head/tail/wc/grep/find/cp/mv/rm/tree/管道/重定向）
- 联网：`web_search`（优先走DeepSeek Search API）、`open_url`（优先 DeepSeek Fetch API，PDF/图片/Office 下载到工作区）。DeepSeek 官方接口（`deepseek-flash`）可直接启用服务端联网工具与会话标题
- 笔记本与记忆：`marks`，历史对话：`chats`、`rename_chat`、`praise_question`（消息显示问得好）、`report_risk`
- 回复语法：折叠 / 独立页面 / 嵌套 / 锚点与按需生成 / `visualize` / `smiles` / 文件卡片（`PDF: /output/...（N 页）` 等）

