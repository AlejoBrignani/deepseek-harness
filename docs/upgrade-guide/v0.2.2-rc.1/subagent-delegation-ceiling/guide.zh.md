---
kind: upgrade-guide
description: "会话 preset 不再是委派目标，委派工具移除 `allowedAgentPresets`，选择已无可选目标的会话可以重新选择。"
---

# 委派上限迁移到部署设置

[English](guide.md) | 中文

## 变更

`standard`、`ptc`、`minimal` 和 `cordis` 现在声明 `audience: [user]`。preset 注册表不再向模型提供它们，因此它们从会话启动面板的 Subagents 分区消失，命名其中之一的委派上限或已记录的选择也不再接纳它。

`@deepseek-ai/dsh-tool-subagent` 不再接受 `Config` 中的 `allowedAgentPresets`。它由一个部署设置替代：`@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings`，其 `allowedAgentPresets` 列表就是上限，可在设置中编辑。插件在挂载时采样该列表，因此保存的变更立即作用于新会话，并在下一个进程作用于发布的 `agent_preset` 参数。列表缺省或为空都不限制 roster。同一设置还带 `delegationEnabled`，它是撤回委派的唯一方式：关闭后委派工具完全不发布。撤回不是空列表，所以清空表单不会在没有说明的情况下拿走委派能力。

会话的 `agent-preset/delegation-selection` 若已无可委派的目标，仍保留其委派工具：调用被拒绝时给出排除平面（上限、roster 或选择）和现行 id，而不是让工具消失。记录的选择曾指名 id、而这些 id 都已不在供给中时——供给是已记录的上限按 roster 收窄后的结果——即使第一个回合已过，也可以重新选择，无论最后一个 id 是被上限还是被 roster 移除。记录为空选择的会话是选择委派到空：该决定成立并保持锁定。其余首个回合之后的决定仍以 `agent-preset/locked` 拒绝。

## 迁移

1. 从 profile patch、overlay 和 preset 定义中的每个 `tool-subagent` 行移除 `allowedAgentPresets`。保留该键的 profile 将无法加载：工具拒绝已移除的字段，因为被忽略的上限会把委派放宽到整个 roster，且没有任何报告指出它。`v0.2.1-alpha.1` 的 [`subagent-preset-composition`](../../v0.2.1-alpha.1/subagent-preset-composition/guide.zh.md) 指南仍把该字段当作受支持项，在这一点上已经过时。
2. 在挂载委派工具的合成中，把该列表写入新设置的初始值：

   ```yaml
   - id: subagent-delegation-ceiling-settings
     name: '@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings'
     config:
       allowedAgentPresets: [code-reviewer, architect]
   ```

3. 从每个上限和已记录的选择中删除 `standard`、`ptc`、`minimal` 和 `cordis`，改为命名真正的 subagent preset。

4. 要完全停止委派，在该行设置 `delegationEnabled: false`。不要写 `allowedAgentPresets: []`：空列表不施加任何限制，部署仍会委派给整个 roster。
5. 确认：打开新会话，检查 `agent_preset` 参数列出上限命名的 id。命名一个 roster 拒绝的 id，确认拒绝时报告排除平面；再确认选择中没有任何 roster 提供 preset 的会话可以接受新的选择。
