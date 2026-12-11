# AI Builder Lesson 2 任务记录

## 2026-12-11 配置校验与固定发送区

用户实测 CHAT_NOT_CONFIGURED 及 HTTP503：这表示聊天在调用模型之前被配置校验阻止。诊断现返回六个固定环境变量名中的 missingFields/invalidFields，前端只展示经过白名单校验的变量名，绝不展示值。地址、模型和 API 密钥清理两端空白，聊天密码保留原始值。当前宿主 Vercel CLI 未登录，Chrome 控制读取环境变量页两次超时，实际缺失变量需通过新版响应确定，不能声称已经修好线上配置。

聊天面板改为弹性布局，历史、密码设置和欢迎内容在独立区域滚动，输入与发送按钮固定保留在底部；小高度视口收紧输入高度并隐藏装饰页脚，错误信息单独限高滚动。

VS Code iframe 已允许 scripts/same-origin；当前没有证据表明应禁用 CSP。针对跨域错误页面无法从 iframe load 事件判断成功的问题，编辑器持续提供重新连接刷新临时地址、真实新窗口链接和加载排查帮助，不以 load 事件宣称工作台正常；不自动停止沙箱、删除文件或关闭安全策略。真实加载失败仍需失败请求 URL/状态或上游日志定位。

## 2026-12-11 沙箱面板与编辑器交互

Sandbox 管理器改为挂载到所属 document.body 的独立、不透明浮层，层级高于 iframe；打开时暂时隐藏助教，关闭后保留并恢复助教状态。支持 Escape 和外部点击关闭，手机端保持视口内显示。未知状态显示中性检查状态，只有确认停止才变红；刷新请求串行，并阻止旧请求覆盖停止后的状态。

停止接口先读取状态，已停止或正在停止时直接返回，不再消耗停止配额；合并同实例并发请求。前端防重复提交，限流时重新查询实际状态，不盲目重复停止。停止保留画布元素，编辑器连接关闭后显示可重连占位卡片。

工具栏重复点击改为选中并定位现有 VS Code，而非不断创建新窗口；不删除用户已有的重复元素。固定 vscode.openlabs.local 标记不再作为外部地址打开；已连接窗口提供使用临时预览 URL 的“新窗口打开”，不把 URL 持久化。助教标题移除 Lesson 2。

使用本地模拟沙箱的真实 iframe 检查：连续点击三次仅一个窗口；白色管理面板在覆盖整个视口的 iframe 之上；手机端面板不越界，助教正确让位和恢复；一次停止只提交一次请求。生产构建通过。全量回归中两项既有加载等待超时需单独复测；Node 原生测试已从 Vitest 收集范围移除并分别运行，不修改失败快照来掩盖超时。

## 2026-12-11 聊天故障诊断与推广移除

用户解锁后仍收到统一的聊天失败提示，当前宿主未登录 Vercel CLI，无法读取线上私有日志，尚不能确定真实根因。聊天服务增加分阶段安全诊断：区分 MCP 与模型 HTTP 状态、连接失败、返回格式、缺失配置、超时和工具次数限制；日志及页面均不返回原始上游响应、凭据、URL 或用户输入。UI 对模型余额不足、密钥失效、部署保护、接口地址等给出对应提示和错误码。新增后端回归覆盖错误分类及敏感信息隔离。需要用户在新版部署后重试，以实际错误码确定下一步修复。

按用户要求移除右上角 Try Excalidraw+ 推广按钮，保留分享、主题、沙箱等功能。

## 2026-12-11 助教界面与访问恢复

用户实测聊天出现 Access required，原因是尚未建立 APP_ACCESS_CODE 对应的签名会话；原面板仅提供 CHAT_PASSWORD 输入，缺少独立解锁入口。新增面板内访问码验证，调用现有 /api/access，不创建或启动沙箱；对话密码仍单独验证。会话过期重新显示解锁页并保留问题，密码错误留在聊天页，失败请求不再追加重复消息。访问码、聊天密码不写入持久存储。

重做紫色聊天侧栏，增加收起、空状态、消息气泡、工具标签、发送状态和中文错误。统一输入控件样式及深色配色；修复编辑器手机规则隐藏 aside、原生 textarea 样式覆盖和窄屏布局问题。16 项相关回归、前端类型检查及构建通过；使用本地模拟接口进行桌面、375px 手机、深色模式截图检查，不将模拟对话当作真实 DeepSeek 验收。

## 2026-12-10 部署修复

首次 Vercel 日志显示前端构建成功、在发布产物阶段失败。排查发现无框架 API 目录中有 23 个非下划线 TypeScript 入口，包含测试及四个辅助模块，超过 Hobby 的 12 个函数限制。新增 .vercelignore 排除 API 测试，四个辅助模块改用下划线前缀并同步所有导入。实际公开 handler 减为 9 个，API 路径不变。新增 Node 回归检查，修复前确认 23 入口失败、修复后 9 入口通过；生产发布结果另行核验。

## 起点与目标

2026-12-09，仓库 https://github.com/phpsxg/excalidraw ，分支 ai-builder-l1，起点 3d17c9b，工作区初始干净。上级 D:\AI\openlabs 不是 Git 仓库。Lesson 1 已有可重连 VS Code、访问保护、沙箱状态/停止与主题；线上手动验收未证实完成。本课作业来源为用户附件 AI-Builder-L2-Project-Brief.pdf。OpenLabs 课程目录检索未找到对应条目，因此以附件和仓库记录为依据。

目标是七项验收：MCP+聊天、三客户端与同学安装、文件写入并打开、终端可见运行、五会话手机实验、CPU hook+夜间日报、字体双 Agent 协作。设计和实施计划见同目录 superpowers 下 2026-12-09 文件。

## 实现与决策

- 新增带 Bearer 鉴权的 JSON-RPC MCP HTTP 入口；Upstash CAS 保存语义白板，服务端 document/grid/flow 排版。审计预写成功后才执行工具。
- 浏览器沿用 L1 签名访问会话，轮询主白板，仅替换 mcp\_ 元素。聊天密码另验，服务端调用模型与同一 MCP，最多 12 轮、24 次工具调用。
- 云端写入检查相对路径与软链接；共享 tmux main 终端 tee 日志、退出码与 runId；运行前测 cgroup CPU，忙时拒绝。
- 提供五种手机布局入口、三块固定样例和可复现截图脚本。确定性四组可本地运行；Jev 按内容哈希缓存 score 判断，不可用时明确拒绝。
- 字体服务器发一次性十分钟二进制上传令牌，原子分配稳定编号和不可变版本。当前 Excalidraw 字体系统已有 provider 接口，浏览器使用 com.openlabs.board:<name> 稳定标识，数字 code 保留在发布注册表。
- Claude 插件市场配置、Codex/Kimi 安装说明和北京时间 23:00 GitHub Actions 日报。共享日志保留最近一万条事件，日报明确声明有界采样，不能用于完整审计保证。
- 新增 tsconfig.api.json 将原本未覆盖的 API 也纳入类型检查；修正 L1 authorizeSandboxRequest 返回联合类型推断。

## 验证记录

- 最后审查后：API 与 BoardAgent 共 14 文件、80 测试通过；字体发布幂等性 Node 测试 2 项通过。
- 全量回归：178 文件通过，3,057 测试通过，47 跳过，1 个既有 todo；之后对最终审查修复重新运行上述聚焦回归。
- 最终前端/API TypeScript、改动范围 ESLint 零警告、git diff --check 均通过；生产构建再次通过。
- 最终审查修正：审计使用独立上海日期桶保留八天，浏览器轮询不计为 MCP 调用；轮询串行并拒绝旧 revision；字体发布重跑不再查错历史版本，且收发均使用 inbox.md。

- 首轮 L1+L2 聚焦回归：17 文件、108 测试通过；之后继续加入回归用例。
- 前端 TypeScript、API TypeScript 通过。
- yarn build 通过，生成 excalidraw-app/build/index.html；存在上游大 chunk、Browserslist 数据陈旧、Assistant 字体路径及 sourcemap 警告。
- 375px 四策略 × 三板共 12 张截图，水平溢出检查全部 false；截图和机器结果在 phone-lab/。
- 两个原始 WOFF2 版本通过 fontTools cmap 检查，覆盖 A–Z/a–z/0–9。
- 没有使用本地模拟测试声称生产环境或课程七项验收已通过。

## 部署与手动验收

1. Vercel 设置现有 OPENLABS_TOKEN、APP_ACCESS_CODE、APP_SESSION_SECRET；新增配置参照根目录 .env.lesson2.example。Upstash REST URL/TOKEN 必需，MCP_KEY 随机长密钥，BOARD_MCP_URL 填实际 HTTPS /api/mcp。CHAT_API_URL 是完整 chat/completions 地址；CHAT_PASSWORD、CHAT_API_KEY、CHAT_MODEL 留在服务端。TYPESAFE_API_KEY 供 Jev 使用。
2. 部署后先用 APP_ACCESS_CODE 解锁沙箱，再打开 VS Code；验证 MCP 无密钥 401，聊天密码错误 401，手绘内容保留，聊天写板并排版。
3. 用 editor_setup 配置 tmux，code_write 写 fib.py，code_open 打开，code_run 运行；确认 VS Code 可见输出与 MCP 返回值一致。超时用 runId 继续查询。CPU 忙/指标不可用时必须拒绝。中断后遗留 active 标记需在终端确认进程已停止后手动清理 .openlabs-runs/active，勿自动接管运行中的命令。
4. 按 plugin/README.md 连接 Claude Code、Codex、Kimi；请同学在其电脑安装并保存 board_read 截图。
5. GitHub 设置 MCP_URL/MCP_KEY secrets，把 workflow 放默认分支并启用 Actions；手动触发并保存成功链接和 reports 日报提交。代码准备好不代表 Actions 已运行。
6. 按 phone-lab/README.md 进行五个独立并行会话和 Jev 实测，提交未编辑 notes.txt。现有四策略截图不替代该协作要求。
7. fontlab 目录已有字体脚本和版本；配置 MCP_URL/MCP_KEY 后让独立发布 Agent 运行 publish.mjs，生成真实 inbox，再由字体 Agent 下一轮读取并 ack，保存白板更新前后截图；重复发布应无新上传、无新消息。

尚未完成的外部证据：线上地址与真实沙箱验收、三客户端及同学安装截图、五独立会话互学记录和 Jev 截图、Actions 成功链接及提交日报、双 Agent 真实上线与回应记录。当前环境未提供对应账户配置；不能标成整课验收完成。
