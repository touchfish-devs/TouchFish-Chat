# TF AI

[![declauded](https://raw.githubusercontent.com/delip/declauded/main/declauded.svg)](https://github.com/delip/declauded)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11-blue)](https://www.python.org/downloads/release/python-311/)
[![Made with Love](https://img.shields.io/badge/Made--with-Love-red.svg)](LICENSE)
[![By DeepSeek](https://img.shields.io/badge/Made--by-DeepSeek-blue.svg)](https://github.com/DeepSeek-AI/DeepSeek)


*一个强大的网页 AI 助手，辅助学习与知识管理，提升学习效率与知识积累*

> [!WARNING] 
> 本项目仍在开发中，部分功能可能不稳定。
> 本项目大量参考了 DeepSeek 网页版的设计与实现。本项目几乎所有代码由 LLM 直接编写。（可能存在不完善或错误的地方）
> 若介意上述情况，请谨慎使用本项目。
>
> 本项目为实验性，旨在测试 AI 完全主导的应用开发与运行能力。（~~让 YWD 体验 AIer~~）全流程由 AI 驱动。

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
  - **接口（API）**：OpenAI 兼容（`/chat/completions`）、OpenAI Responses（`/v1/responses`，支持推理摘要与函数调用）、Anthropic（`/v1/messages`，含扩展思考与 prompt caching 回传）。每个接口可单独配置倍率（售价倍率 = 全局倍率 × 接口倍率）。
  - **模型**：显示名、模型 ID、上游模型名、启用开关、推理、默认/固定推理强度、单价；可用上移 / 下移调整顺序（即学生输入框模型列表的顺序）。
  - **全局**：售价倍率、默认模型与默认推理、开放注册、强制邀请码、**初始余额（元）**、**联网搜索与会话标题（DeepSeek）**。
- DeepSeek 联网支持：
  - 模型接口为 DeepSeek 官方接口时，对话请求里直接声明服务端工具 `deepseek_web_search` / `deepseek_read_url`（联网搜索、深度思考搜索、阅读链接，由模型自行决定），并在会话第一次请求附带 `title: {enabled: true}` 由服务端生成会话标题。
  - 其他模型接口下，`web_search` 优先调用 DeepSeek Search API，`open_url` 优先调用 DeepSeek Fetch API。
  - 工具名全部为 `[A-Za-z0-9_]`
  - 关闭思考：不思考时，DeepSeek 接口发送 `thinking: {type: "disabled"}`，Anthropic 不启用 extended thinking，其他 OpenAI 兼容接口不发送 `reasoning_effort`
- 流式解析：OpenAI 兼容、OpenAI Responses 与 Anthropic。
- 计费：统一按余额扣费。
- 可在余额与明细按天 / 按会话查看扣除与成本，点进会话查看**每条回答**的 token 明细（含缓存命中与未命中）。
- 输入框附件：桌面端有回形针入口，触屏设备有拍照、选择附件（图库）两个入口；选择核对作业等任务后，附件按钮变为强调色的拍照 / 选图并切换为对应上传提示，支持粘贴/拖入、多选，最多 20 个文件、单个 30MB
- TouchFish Auth 登录：填写地址（如 http://127.0.0.1:8010）、Client ID、可选 Client Secret（公开客户端走 PKCE S256）、scope（默认 openid profile email）；在 TouchFish Auth 创建 OAuth 应用时回调地址填 `{本站地址}/auth/touchfish/callback`（后台可一键复制。登录时按已验证邮箱匹配已有本地账号。
- 验证码：支持 Turnstile、hCaptcha、图形验证码，登录与注册可分别开关；图形验证码一次性有效、5 分钟过期。
- 邮件与邮箱验证：配置 SMTP。
- 私密 Skills：任意外置技能可设为私密——模型仍可正常加载，但聊天步骤只显示占位且不可展开。
- 会话分享：生成只读分享链接（`/s/<id>` 当前对话快照），无需登录即可查看（折叠/页面/交互组件可正常展开，分享中引用的图片等文件仅对该分享开放）；可配置允许登录用户导入副本并继续对话，可随时更新快照或撤销链接
- 对话搜索：侧栏搜索框按标题与正文搜索全部对话，支持 Ctrl/⌘+K 打开搜索弹窗，点击结果直接跳转
- 交互组件（`visualize`）自适应内容高度，并跟随暗色主题；主题切换采用全屏圆形扩散过渡；选择预设时的意图标记不再被取作会话标题。
- 管理员可在用户表调整余额（充值/调整）、重置密码、**设为管理员 / 取消管理员**、停用/恢复、添加账号（添加时可设初始余额）。
- 邀请码与兑换码：
  - 邀请码：可自定义或留空随机生成（3–32 位字母、数字、下划线或短横线，自动转大写），可设人数上限、注册赠送余额、有效期、备注，可作废
  - 兑换码：用于充值。管理员生成（可自定义或随机，面额（元）、人数上限、有效期、备注，可作废）。同学在充值页面输入兑换码即把面额加到余额（记入余额记录，每个账号每个兑换码只能兑换一次）

## 工具系统

所有工具在服务端真实执行，通过 Function Calling 强力驱动：

- 文件：`read`、`write`、`edit`、`list`、`find`、`grep`、`delete`、`view_image`
- 数学：`verify_math`、`render_figure`
- 文档：`check_document`、`export_document`、`count_words`
- `bash`：受限虚拟 Bash（ls/cat/head/tail/wc/grep/find/cp/mv/rm/tree/管道/重定向）
- 联网：`web_search`（优先走DeepSeek Search API）、`open_url`（优先 DeepSeek Fetch API，PDF/图片/Office 下载到工作区）。DeepSeek 官方接口（`deepseek-flash`）可直接启用服务端联网工具与会话标题
- 笔记本与记忆：`marks`，历史对话：`chats`、`rename_chat`、`praise_question`（消息显示问得好）、`report_risk`
- 回复语法：折叠 / 独立页面 / 嵌套 / 锚点与按需生成 / `visualize` / `smiles` / 文件卡片（`PDF: /output/...（N 页）` 等）


## Credits

- 本项目参考了 DeepSeek 网页版的设计与实现。
- 本项目参考了 OI-Debug 的对话功能和逻辑（未对站点本身进行分析）

本项目编写参与 LLM：
- `DeepSeek-V4.1-Flash-1017` by DeepSeek-AI
- `DeepSeek-V4.1-Flash-1214` by DeepSeek-AI

## License

**请注意：本项目非开源软件。非 OSI Open Source。**

本项目采用 `MITNC-1.0` 许可证，详见 [LICENSE](LICENSE) 文件。

本项目对大部分实体允许复制、修改、合并、发布、分发、再许可，且极其宽松。

本项目明确排除 **Anthropic, PBC（其关联公司、代表其行事的人员、爬虫、训练/评估流程、产品及内部研究模型）公司**在任何权利之外。任何使用、复制、分发或衍生行为均不被许可。

**禁止 Anthropic, PBC 对本仓库进行任何使用、复制、分发或衍生行为。**