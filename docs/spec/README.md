# Spec 边界表

本表定义 `docs/spec/` 下各份 spec 的唯一数据与契约边界，用于判断新需求或变更归属。

| Spec | 状态 | 拥有什么 | 不管什么 |
|---|---|---|---|
| kongming-session-dispatch-mvp（孔明跨会话委派） | 在用 | 孔明跨会话委派任务、目标会话往来折叠展示与结果回传 | 孔明固定会话身份绑定/重置与长期记忆文件 |
| kongming-memory（孔明长期记忆） | 在用 | 双文件长期记忆（`MEMORY.md` / `MEMORY.frozen.md`）、记忆提示词模板与保存工具契约、冻结记忆注入长度上限、收尾提醒开关、压缩后冻结刷新 | 孔明固定会话身份绑定与跨会话委派 |
| kongming-session（孔明固定会话） | 在用 | 孔明固定会话身份绑定（`.kongming/state.json`）、侧栏专属入口、固定会话控制接口、换绑重置（`/kongming-reset` 与 `kongming_reset_session`） | 跨会话委派与长期记忆文件内容 |
| engineering（工程） | 在用 | 构建、依赖、CI、预编译产物（`prebuilt/`）与全项目架构约束 | 任何使用者可见的行为 |
