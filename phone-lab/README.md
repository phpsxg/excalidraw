# 手机排版实验

三块固定样例见 boards.json：文章与回路、代码讲解、头脑风暴。 `node phone-lab/screenshots.mjs` 在 375px 生成四种确定性策略的十二张截图及水平溢出检测。安装浏览器：`node node_modules/playwright/cli.js install chromium`。

第五种策略使用 `/api/phone-plan?boardId=main&strategy=jev`，需要 TYPESAFE_API_KEY；按白板内容哈希缓存判断，score 从 0–2 归一化为 0–1。接口来自 https://docs.typesafe.ai/introduction/quickstart 。未配置时返回不可用，不以规则结果冒充 Jev。

目前策略共用一个排版实现，未完成题目要求的五个独立会话同时探索，也没有生成虚假的 notes.txt。完整实验应把五个策略分别拆到独立文件和 worktree，固定样例与服务，使用 worktree 外的绝对 notes.txt 路径。

每个会话必须：每轮先读新增记录；单次追加最多八行 finding；记录真实 UTC 时间及连续编号；至少借用另一会话一条发现并写 borrowed Sx#n；最后追加三板结果。禁止覆盖他人记录、改样例或重启共享服务。

当前建议采用 cards 阅读视图：折行代码、将回路转为来源 → 目标引用，无需在窄屏缩放。此建议仅为实现选择，完整五会话对照及 Jev 实测后再作课程结论。
